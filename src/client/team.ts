/**
 * Claude Code's native Agent Team, read off what the sidecar already holds.
 *
 * Every subagent is a member: an `in_process_teammate`, or any `Agent` call
 * running as a `local_agent` task, named or not. Only a named one is
 * addressable through SendMessage, but an anonymous search agent is still work
 * the user wants to see and open; it goes by its description. The shared task list comes through the
 * TaskCreate / TaskUpdate tools and mail through SendMessage. The task board
 * carries the spawning call id and the activity log every call's input, so
 * roster, board, and mailbox are derived here without a server-side projection.
 */
import { isWorkflowAgentParent, WORKFLOW_AGENT_PARENT_PREFIX, type ClaudeActivityEvent, type ClaudeTaskInfo, type ClaudeTaskStatus, type ClaudeTaskUsage } from '../events.ts'
import { createdTaskId } from '../todo-bridge.ts'

export const TEAMMATE_TASK_TYPE = 'in_process_teammate'
export const SUBAGENT_TASK_TYPE = 'local_agent'
export const LEAD_NAME = 'lead'

/** `ended`: the Claude process that ran the member is gone, and no
 *  settlement for it was recorded. */
export type ClaudeTeamMemberStatus = ClaudeTaskStatus | 'ended'

export interface ClaudeTeamMember {
  taskId: string
  name: string
  role: 'lead' | 'teammate'
  status: ClaudeTeamMemberStatus
  description: string
  /** The Agent call that spawned the teammate; its nested calls carry it as parent. */
  toolUseId?: string
  /** What the Lead asked it to do, from the spawning call. */
  prompt?: string
  /** What it reported back when it settled. */
  summary?: string
  lastToolName?: string
  usage?: ClaudeTaskUsage
  /** Ordinal of the member's newest row; orders the roster by recency. */
  lastActive?: number
  /** A Workflow agent: the Workflow call that ran it, and its phase. */
  workflowCall?: string
  workflowPhase?: string
}

export type ClaudeTeamTaskStatus = 'pending' | 'in_progress' | 'completed'

export interface ClaudeTeamTask {
  id: string
  subject: string
  description?: string
  status: ClaudeTeamTaskStatus
  owner?: string
  blockedBy: readonly string[]
}

export interface ClaudeTeamMessage {
  ordinal: number
  from: string
  to: string
  summary?: string
  message: string
}

export interface ClaudeTeamView {
  members: readonly ClaudeTeamMember[]
  tasks: readonly ClaudeTeamTask[]
  messages: readonly ClaudeTeamMessage[]
  /** The agents of Workflow runs. The Workflows tab lists them by run; a
   *  teammate tab opens one the same way it opens a member. */
  workflowAgents: readonly ClaudeTeamMember[]
}

export const EMPTY_TEAM: ClaudeTeamView = { members: [], tasks: [], messages: [], workflowAgents: [] }

/** A member or a Workflow agent, by task id: what a teammate tab shows. */
export function teamMember(team: ClaudeTeamView, taskId: string): ClaudeTeamMember | undefined {
  return team.members.find(member => member.taskId === taskId) ?? team.workflowAgents.find(member => member.taskId === taskId)
}

function parseRecord(detail: string | undefined): Record<string, unknown> | undefined {
  if (detail === undefined) return undefined
  try {
    const value: unknown = JSON.parse(detail)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export { createdTaskId }

function taskStatus(value: unknown): ClaudeTeamTaskStatus | undefined {
  return value === 'pending' || value === 'in_progress' || value === 'completed' ? value : undefined
}

const SPAWN_TOOLS = new Set(['Agent', 'Task'])
/** Every call the team view reads the input of. */
const TEAM_TOOLS = new Set([...SPAWN_TOOLS, 'TaskCreate', 'TaskUpdate', 'SendMessage'])

function byPosition(left: ClaudeActivityEvent, right: ClaudeActivityEvent): number {
  return left.turn - right.turn || left.step - right.step || left.ordinal - right.ordinal
}

function inOrder(activities: readonly ClaudeActivityEvent[]): boolean {
  for (let index = 1; index < activities.length; index += 1) {
    if (byPosition(activities[index - 1]!, activities[index]!) > 0) return false
  }
  return true
}

/** What the activity log knows about one subagent, keyed by its spawning call. */
interface SpawnRecord {
  input: Record<string, unknown>
  taskId?: string
  settled?: ClaudeTaskStatus | undefined
  summary?: string
  /** Each report the subagent sent back when it settled. */
  reports: { ordinal: number; message: string }[]
  /** The newest call the subagent made, and the newest row it wrote. */
  lastTool?: string
  lastActive: number
}

/** The agents of Workflow runs. The plugin writes a start and an end row for
 *  each under its own parent key, and its work under the same key (see
 *  workflow-transcripts.ts); a running run's progress list gives the live
 *  state. */
function workflowMembers(
  ordered: readonly ClaudeActivityEvent[],
  at: (activity: ClaudeActivityEvent) => number,
  tasks: readonly ClaudeTaskInfo[],
): ClaudeTeamMember[] {
  const found = new Map<string, ClaudeTeamMember>()
  for (const activity of ordered) {
    const parent = activity.parentToolUseId
    if (parent === undefined || !isWorkflowAgentParent(parent)) continue
    const lifecycle = activity.kind === 'subagent' && activity.toolUseId === undefined && activity.taskId !== undefined
    let member = found.get(parent)
    if (member === undefined) {
      // Any row makes the member: trimming can drop its start row.
      const agentId = parent.slice(WORKFLOW_AGENT_PARENT_PREFIX.length)
      member = { taskId: agentId, name: agentId, role: 'teammate', status: 'running', description: agentId, toolUseId: parent }
      found.set(parent, member)
    }
    if (lifecycle && activity.title !== undefined) {
      member.name = activity.title
      member.description = activity.title
    }
    if (lifecycle && activity.phase === 'started') {
      const detail = parseRecord(activity.detail)
      const prompt = text(detail?.prompt)
      if (prompt !== undefined) member.prompt = prompt
      const call = text(detail?.workflowCall)
      if (call !== undefined) member.workflowCall = call
      const phase = text(detail?.phase)
      if (phase !== undefined) member.workflowPhase = phase
    }
    member.lastActive = at(activity)
    if (lifecycle && (activity.phase === 'completed' || activity.phase === 'failed')) member.status = activity.phase
    else if (activity.toolName !== undefined && activity.phase === 'started') member.lastToolName = activity.toolName
  }
  // A run that still works says how far each agent is. Without one, an agent
  // with no end row ended with the process that ran it.
  const live = new Map<string, string>()
  for (const task of tasks) {
    if (task.status !== 'running') continue
    for (const agent of task.workflow?.agents ?? []) if (agent.agentId !== undefined) live.set(agent.agentId, agent.state)
  }
  for (const member of found.values()) {
    if (member.status !== 'running') continue
    const state = live.get(member.taskId)
    if (state === undefined) member.status = 'ended'
    else if (state === 'done') member.status = 'completed'
  }
  return [...found.values()]
}

/** Fold the sidecar into the team.
 *
 *  The roster comes from the Agent calls in the activity log. The task board
 *  only holds the tasks of the Claude process that runs now: a DSH restart,
 *  a plugin reload or the idle timeout replaces the process and empties the
 *  board, and every earlier subagent fell out of the team. The board still
 *  gives the live status where it has the task. */
export function deriveTeam(activities: readonly ClaudeActivityEvent[], tasks: readonly ClaudeTaskInfo[]): ClaudeTeamView {
  // An ordinal counts within one step, so the order is turn, step, ordinal;
  // by ordinal alone the turns of a long session interleaved. The projection
  // hands the rows over in that order already, so sorting is the rare path.
  const ordered = inOrder(activities) ? activities : [...activities].sort(byPosition)
  // A row's place in that order: what "newest" and the mail order go by.
  const seq = new Map<ClaudeActivityEvent, number>()
  ordered.forEach((activity, index) => { seq.set(activity, index) })
  const at = (activity: ClaudeActivityEvent): number => seq.get(activity) ?? 0
  const spawnInputs = new Map<string, Record<string, unknown>>()
  const spawns = new Map<string, SpawnRecord>()
  for (const activity of ordered) {
    // Only the calls the team is built from are parsed. Parsing every call's
    // input (thousands of subagent calls in a long session) on each new row
    // took about 100 ms per update and made the page stutter.
    if (activity.toolUseId !== undefined && activity.toolName !== undefined && activity.phase === 'started' && TEAM_TOOLS.has(activity.toolName)) {
      const input = parseRecord(activity.detail)
      if (input !== undefined) spawnInputs.set(activity.toolUseId, input)
      if (activity.kind === 'tool-call' && SPAWN_TOOLS.has(activity.toolName) && !spawns.has(activity.toolUseId)) {
        spawns.set(activity.toolUseId, { input: input ?? {}, reports: [], lastActive: at(activity) })
      }
    }
  }
  // The Agent call's result names the task id (`agentId`); newer lifecycle
  // rows also carry the spawning call id. Either links a lifecycle row, which
  // tells how the subagent ended, to its member.
  const spawnOfTask = new Map<string, SpawnRecord>()
  for (const activity of ordered) {
    if (activity.kind !== 'tool-result' || activity.toolUseId === undefined) continue
    const spawn = spawns.get(activity.toolUseId)
    if (spawn === undefined) continue
    const result = parseRecord(activity.detail)
    const agentId = text(result?.agentId)
    if (agentId !== undefined) {
      spawn.taskId ??= agentId
      spawnOfTask.set(agentId, spawn)
    }
    // A foreground Agent call has ended when its result arrives; a background
    // one only reports that it launched.
    if (result?.status !== 'async_launched') {
      spawn.settled = activity.isError === true || activity.phase === 'failed' ? 'failed' : 'completed'
    }
  }
  for (const activity of ordered) {
    if (activity.kind !== 'subagent' || activity.parentToolUseId !== undefined) continue
    const spawn = (activity.toolUseId === undefined ? undefined : spawns.get(activity.toolUseId))
      ?? (activity.taskId === undefined ? undefined : spawnOfTask.get(activity.taskId))
    if (spawn === undefined) continue
    if (activity.taskId !== undefined) spawn.taskId ??= activity.taskId
    if (activity.phase === 'started' || activity.phase === 'updated') {
      // A task resumed by SendMessage starts again after it settled.
      if (activity.title !== 'Claude subagent update') spawn.settled = undefined
    } else if (activity.phase === 'completed' && activity.title !== 'Claude subagent update') {
      spawn.settled = 'completed'
      if (activity.summary !== undefined) {
        spawn.summary = activity.summary
        spawn.reports.push({ ordinal: at(activity), message: activity.summary })
      }
    } else if (activity.phase === 'failed') {
      spawn.settled = 'failed'
      if (activity.summary !== undefined) {
        spawn.summary = activity.summary
        spawn.reports.push({ ordinal: at(activity), message: activity.summary })
      }
    }
  }
  // A subagent's own calls name it by the spawning call.
  for (const activity of ordered) {
    const spawn = activity.parentToolUseId === undefined ? undefined : spawns.get(activity.parentToolUseId)
    if (spawn === undefined) continue
    spawn.lastActive = Math.max(spawn.lastActive, at(activity))
    if (activity.toolName !== undefined && activity.phase === 'started') spawn.lastTool = activity.toolName
  }
  const boardByCall = new Map(tasks.flatMap(task => task.toolUseId === undefined ? [] : [[task.toolUseId, task] as const]))
  // A subagent resumed by SendMessage is re-registered under the SendMessage
  // call, so the board's call id no longer names its spawn: match by task id.
  const boardByTask = new Map(tasks.map(task => [task.taskId, task] as const))
  const matchedTasks = new Set<string>()
  const teammates = tasks.filter(task => task.taskType === TEAMMATE_TASK_TYPE || task.taskType === SUBAGENT_TASK_TYPE)
  const workflowAgents = workflowMembers(ordered, at, tasks)
  if (spawns.size === 0 && teammates.length === 0 && !ordered.some(activity => activity.toolName === 'TaskCreate' || activity.toolName === 'SendMessage')) {
    return workflowAgents.length === 0 ? EMPTY_TEAM : { ...EMPTY_TEAM, workflowAgents }
  }
  const members: ClaudeTeamMember[] = []
  for (const [toolUseId, spawn] of spawns) {
    const task = boardByCall.get(toolUseId) ?? (spawn.taskId === undefined ? undefined : boardByTask.get(spawn.taskId))
    if (task !== undefined) matchedTasks.add(task.taskId)
    const lastToolName = task?.lastToolName ?? spawn.lastTool
    const prompt = text(spawn.input.prompt)
    const description = text(spawn.input.description) ?? task?.description ?? toolUseId
    const summary = task?.summary ?? spawn.summary
    members.push({
      taskId: task?.taskId ?? spawn.taskId ?? toolUseId,
      name: text(spawn.input.name) ?? description,
      role: 'teammate',
      status: task?.status ?? spawn.settled ?? 'ended',
      description,
      toolUseId,
      ...(prompt === undefined ? {} : { prompt }),
      ...(summary === undefined ? {} : { summary }),
      ...(lastToolName === undefined ? {} : { lastToolName }),
      ...(task?.usage === undefined ? {} : { usage: task.usage }),
      lastActive: spawn.lastActive,
    })
  }
  // A teammate the board knows but whose spawning call the log no longer
  // holds (the log keeps the newest rows only).
  for (const task of teammates) {
    if (matchedTasks.has(task.taskId) || (task.toolUseId !== undefined && spawns.has(task.toolUseId))) continue
    const spawn = task.toolUseId === undefined ? undefined : spawnInputs.get(task.toolUseId)
    const prompt = text(spawn?.prompt)
    members.push({
      taskId: task.taskId,
      name: text(spawn?.name) ?? task.description,
      role: 'teammate',
      status: task.status,
      description: text(spawn?.description) ?? task.description,
      ...(task.toolUseId === undefined ? {} : { toolUseId: task.toolUseId }),
      ...(prompt === undefined ? {} : { prompt }),
      ...(task.summary === undefined ? {} : { summary: task.summary }),
      ...(task.lastToolName === undefined ? {} : { lastToolName: task.lastToolName }),
      ...(task.usage === undefined ? {} : { usage: task.usage }),
    })
  }
  const nameOfParent = new Map(members.flatMap(member => member.toolUseId === undefined ? [] : [[member.toolUseId, member.name] as const]))
  // SendMessage addresses a subagent by its name or by its task id.
  const nameOfTask = new Map(members.map(member => [member.taskId, member.name] as const))
  const recipient = (to: string): string => to.split(', ').map(part => nameOfTask.get(part) ?? part).join(', ')
  const senderOf = (activity: ClaudeActivityEvent): string =>
    activity.parentToolUseId === undefined ? LEAD_NAME : nameOfParent.get(activity.parentToolUseId) ?? LEAD_NAME

  const board = new Map<string, ClaudeTeamTask>()
  const pendingCreates = new Map<string, ClaudeTeamTask>()
  const messages: ClaudeTeamMessage[] = []
  const upsert = (id: string, patch: Partial<ClaudeTeamTask>): void => {
    const previous = board.get(id) ?? { id, subject: `#${id}`, status: 'pending' as const, blockedBy: [] }
    board.set(id, { ...previous, ...patch })
  }
  for (const activity of ordered) {
    const toolUseId = activity.toolUseId
    if (toolUseId === undefined) continue
    if (activity.toolName === undefined) {
      // A result: the only one that matters is the id TaskCreate hands back.
      const created = pendingCreates.get(toolUseId)
      if (created === undefined) continue
      pendingCreates.delete(toolUseId)
      if (activity.isError === true || activity.phase === 'failed') continue
      const id = createdTaskId(activity.detail) ?? toolUseId
      upsert(id, { ...created, id })
      continue
    }
    if (activity.phase !== 'started' || !TEAM_TOOLS.has(activity.toolName)) continue
    const input = spawnInputs.get(toolUseId) ?? {}
    if (activity.toolName === 'TaskCreate') {
      const subject = text(input.subject)
      if (subject === undefined) continue
      const description = text(input.description)
      pendingCreates.set(toolUseId, {
        id: toolUseId,
        subject,
        status: 'pending',
        blockedBy: [],
        ...(description === undefined ? {} : { description }),
      })
    } else if (activity.toolName === 'TaskUpdate') {
      const id = text(input.taskId) ?? (typeof input.taskId === 'number' ? String(input.taskId) : undefined)
      if (id === undefined) continue
      const status = taskStatus(input.status)
      const owner = text(input.owner)
      const subject = text(input.subject)
      const description = text(input.description)
      const blockedBy = strings(input.addBlockedBy)
      const previous = board.get(id)
      upsert(id, {
        ...(status === undefined ? {} : { status }),
        ...(owner === undefined ? {} : { owner }),
        ...(subject === undefined ? {} : { subject }),
        ...(description === undefined ? {} : { description }),
        ...(blockedBy.length === 0 ? {} : { blockedBy: [...new Set([...(previous?.blockedBy ?? []), ...blockedBy])] }),
      })
    } else if (activity.toolName === 'SendMessage') {
      const message = text(input.message) ?? text(input.content)
      if (message === undefined) continue
      const to = text(input.to) ?? strings(input.to).join(', ')
      const summary = text(input.summary)
      messages.push({
        ordinal: at(activity),
        from: senderOf(activity),
        to: to.length === 0 ? LEAD_NAME : recipient(to),
        message,
        ...(summary === undefined ? {} : { summary }),
      })
    }
  }
  // A subagent answers the lead with its final report, not with SendMessage.
  for (const [toolUseId, spawn] of spawns) {
    const from = nameOfParent.get(toolUseId) ?? LEAD_NAME
    for (const report of spawn.reports) messages.push({ ordinal: report.ordinal, from, to: LEAD_NAME, message: report.message })
  }
  messages.sort((left, right) => left.ordinal - right.ordinal)
  // A create whose result never came is still a task the model asked for.
  for (const created of pendingCreates.values()) upsert(created.id, created)
  return { members, tasks: [...board.values()], messages, workflowAgents }
}

/** A member row's status word, from the task board's vocabulary. */
export function memberStatusKey(status: ClaudeTeamMemberStatus): 'teamStatusRunning' | 'teamStatusCompleted' | 'teamStatusFailed' | 'teamStatusStopped' | 'teamStatusKilled' | 'teamStatusEnded' {
  switch (status) {
    case 'ended': return 'teamStatusEnded'
    case 'running': return 'teamStatusRunning'
    case 'completed': return 'teamStatusCompleted'
    case 'failed': return 'teamStatusFailed'
    case 'stopped': return 'teamStatusStopped'
    case 'killed': return 'teamStatusKilled'
  }
}

export function taskStatusKey(status: ClaudeTeamTaskStatus): 'teamTaskPending' | 'teamTaskInProgress' | 'teamTaskCompleted' {
  return status === 'pending' ? 'teamTaskPending' : status === 'in_progress' ? 'teamTaskInProgress' : 'teamTaskCompleted'
}
