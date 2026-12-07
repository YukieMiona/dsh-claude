/**
 * The session's Workflow runs, for the Workflows tab: each run with its
 * agents grouped by phase.
 *
 * A run is a Workflow call in the activity log; the task board gives its live
 * state while the Claude process that runs it lives. Its agents are the
 * Workflow agents of the team (team.ts), linked to the run by the call id the
 * server writes on each agent's start row.
 */
import type { ClaudeActivityEvent, ClaudeTaskInfo } from '../events.ts'
import type { ClaudeTeamMember, ClaudeTeamMemberStatus } from './team.ts'

export const WORKFLOW_TOOL_NAME = 'Workflow'
/** The run that holds Workflow agents whose own run the log does not hold. */
export const UNASSIGNED_RUN = 'workflow-unassigned'

export interface ClaudeWorkflowPhaseView {
  /** Undefined for agents the CLI put in no phase. */
  readonly title?: string
  readonly agents: readonly ClaudeTeamMember[]
}

export interface ClaudeWorkflowRunView {
  readonly toolUseId: string
  readonly name: string
  readonly status: ClaudeTeamMemberStatus
  readonly phases: readonly ClaudeWorkflowPhaseView[]
  readonly agentCount: number
  /** Position of the call in the log; newest runs first. */
  readonly order: number
}

/** The script's `meta.name`, or the saved workflow's name. */
export function workflowRunName(detail: string | undefined): string | undefined {
  if (detail === undefined) return undefined
  let input: Record<string, unknown> | undefined
  try {
    const parsed: unknown = JSON.parse(detail)
    if (parsed !== null && typeof parsed === 'object') input = parsed as Record<string, unknown>
  } catch {
    input = undefined
  }
  if (typeof input?.name === 'string' && input.name.length > 0) return input.name
  const source = typeof input?.script === 'string' ? input.script : detail
  return /\bname\s*:\s*['"`]([^'"`\n]{1,80})['"`]/u.exec(source)?.[1]
}

export function deriveWorkflowRuns(
  activities: readonly ClaudeActivityEvent[],
  tasks: readonly ClaudeTaskInfo[],
  agents: readonly ClaudeTeamMember[],
): readonly ClaudeWorkflowRunView[] {
  const calls = new Map<string, { name: string; order: number; failed: boolean }>()
  activities.forEach((activity, order) => {
    if (activity.toolUseId === undefined || activity.parentToolUseId !== undefined) return
    if (activity.kind === 'tool-call' && activity.toolName === WORKFLOW_TOOL_NAME && !calls.has(activity.toolUseId)) {
      calls.set(activity.toolUseId, { name: workflowRunName(activity.detail) ?? WORKFLOW_TOOL_NAME, order, failed: false })
    } else if (activity.kind === 'tool-result' && (activity.isError === true || activity.phase === 'failed')) {
      const call = calls.get(activity.toolUseId)
      if (call !== undefined) call.failed = true
    }
  })
  const board = new Map(tasks.flatMap(task => task.taskType === 'local_workflow' && task.toolUseId !== undefined ? [[task.toolUseId, task] as const] : []))
  // A start row written before the run was recorded on it (or trimmed away)
  // names no call; a live run's progress list still does.
  const callOfAgent = new Map<string, string>()
  for (const [toolUseId, task] of board) for (const agent of task.workflow?.agents ?? []) if (agent.agentId !== undefined) callOfAgent.set(agent.agentId, toolUseId)
  const byCall = new Map<string, ClaudeTeamMember[]>()
  for (const agent of agents) {
    const known = agent.workflowCall ?? callOfAgent.get(agent.taskId)
    // An agent of no run the log holds still gets a place to open it from.
    const call = known !== undefined && calls.has(known) ? known : UNASSIGNED_RUN
    const list = byCall.get(call) ?? []
    list.push(agent)
    byCall.set(call, list)
  }
  if (byCall.has(UNASSIGNED_RUN)) calls.set(UNASSIGNED_RUN, { name: WORKFLOW_TOOL_NAME, order: -1, failed: false })
  const runs: ClaudeWorkflowRunView[] = []
  for (const [toolUseId, call] of calls) {
    const members = (byCall.get(toolUseId) ?? []).slice().sort((left, right) => (left.lastActive ?? 0) - (right.lastActive ?? 0))
    const task = board.get(toolUseId)
    const status: ClaudeTeamMemberStatus = call.failed ? 'failed'
      : task !== undefined ? task.status
      : members.some(member => member.status === 'running') ? 'running'
      : members.length > 0 && members.every(member => member.status === 'completed') ? 'completed'
      : members.some(member => member.status === 'failed') ? 'failed'
      : 'ended'
    const phases: { title?: string; agents: ClaudeTeamMember[] }[] = []
    for (const member of members) {
      let phase = phases.find(candidate => candidate.title === member.workflowPhase)
      if (phase === undefined) {
        phase = { ...(member.workflowPhase === undefined ? {} : { title: member.workflowPhase }), agents: [] }
        phases.push(phase)
      }
      phase.agents.push(member)
    }
    runs.push({ toolUseId, name: task?.workflowName ?? call.name, status, phases, agentCount: members.length, order: call.order })
  }
  return runs.sort((left, right) => right.order - left.order)
}
