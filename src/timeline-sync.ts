/** Claude Code's task list mirrored into the DSH Timeline task tree.
 *
 *  DSH-native models keep the panel's task tree current with timeline_tasks.
 *  Claude Code keeps its list with TaskCreate and TaskUpdate; the tree only
 *  moved when Claude remembered to call the bridged tool, and it fell behind
 *  (owner, 2026-12-10). After each task call the supervisor reads Claude's
 *  task files and sends the difference here, so the tree follows the list.
 *  One tree per session, found again by its title after a restart. */
import type { ClaudeTaskRecord } from './claude-tasks.ts'

export const CLAUDE_TODO_TREE_TITLE = 'Claude 待办'

type TreeStatus = 'pending' | 'active' | 'done' | 'retired' | 'blocked' | 'paused'
interface TreeTask {
  readonly id: string
  readonly title: string
  readonly status: TreeStatus
  readonly description?: string
  readonly note?: string
  readonly details?: string
  readonly done?: readonly [number, number]
  readonly timeShare?: number
}

/**
 * How much of a Claude task the sync copies: the global setting
 * `timelineProgress` (global-settings.ts), default `metadata`.
 * - `status`: title and status only. Progress jumps from 0 to 100 %.
 * - `fields`: also the description, the active line as the note, and
 *   `blocked` while a task waits for an unfinished one.
 * - `metadata`: `fields`, plus the progress, weight and result Claude puts
 *   in TaskUpdate's metadata (SYSTEM_PROMPT_PROGRESS asks for them).
 * - `tool`: `fields`; Claude writes progress itself with timeline_tasks.
 */
export const TIMELINE_PROGRESS_MODES = ['status', 'fields', 'metadata', 'tool'] as const
export type TimelineProgressMode = typeof TIMELINE_PROGRESS_MODES[number]
export const DEFAULT_TIMELINE_PROGRESS: TimelineProgressMode = 'metadata'

export function isTimelineProgressMode(value: unknown): value is TimelineProgressMode {
  return typeof value === 'string' && (TIMELINE_PROGRESS_MODES as readonly string[]).includes(value)
}
interface TreeSnapshot { readonly id: string; readonly title: string; readonly tasks: readonly TreeTask[] }

/** Runs one DSH tool for the session; the text is its result. */
export type DshToolCall = (name: string, args: Record<string, unknown>) => Promise<{ readonly isError: boolean; readonly text: string }>

const TREE_STATUS: Record<ClaudeTaskRecord['status'], TreeStatus> = { pending: 'pending', in_progress: 'active', completed: 'done' }
const STATUS_NOTE: Record<TreeStatus, string> = {
  pending: 'Claude Code: pending',
  active: 'Claude Code: in progress',
  done: 'Claude Code: completed',
  retired: 'Claude Code: task deleted',
  blocked: 'Claude Code: waiting for another task',
  paused: 'Claude Code: paused',
}
const NOTE_MAX = 400
/** The Timeline's own limits (dsh-timeline records.ts): a longer value refuses the whole batch. */
const TITLE_MAX = 120
const DESCRIPTION_MAX = 320
const clip = (text: string, max: number): string => text.length > max ? `${text.slice(0, max - 1)}…` : text

/** Marks a Claude tree that the user removed from the session. */
export const REMOVED_TREE = 'removed'

/** The latest snapshot of this session's Claude tree in the session log, or
 *  REMOVED_TREE when the user removed that tree after it was written. */
export function claudeTree(events: readonly { type: string; data: unknown }[]): TreeSnapshot | typeof REMOVED_TREE | undefined {
  const removed = new Set<string>()
  for (let at = events.length - 1; at >= 0; at -= 1) {
    const event = events[at]!
    if (event.type === 'plugin:timeline/remove') {
      const treeId = (event.data as { treeId?: unknown } | undefined)?.treeId
      if (typeof treeId === 'string') removed.add(treeId)
      continue
    }
    if (event.type !== 'plugin:timeline/tree') continue
    const tree = (event.data as { tree?: TreeSnapshot } | undefined)?.tree
    if (tree?.title === CLAUDE_TODO_TREE_TITLE && typeof tree.id === 'string') return removed.has(tree.id) ? REMOVED_TREE : tree
  }
  return undefined
}

/** The tree status a task should have: blocked while a task it waits for is unfinished. */
function wantedStatus(record: ClaudeTaskRecord, byId: ReadonlyMap<string, ClaudeTaskRecord>, mode: TimelineProgressMode): TreeStatus {
  const status = TREE_STATUS[record.status]
  // Progress reported before Claude marked the task in progress: the work has
  // started, and the Timeline refuses units on a pending task.
  if (mode === 'metadata' && status === 'pending' && (record.progress?.[0] ?? 0) > 0) return 'active'
  if (mode === 'status' || status !== 'pending') return status
  const waiting = (record.blockedBy ?? []).some(id => { const other = byId.get(id); return other !== undefined && other.status !== 'completed' })
  return waiting ? 'blocked' : status
}

/** Units done for an open task; the Timeline completes all units itself when a task is done. */
function wantedDone(record: ClaudeTaskRecord, status: TreeStatus): readonly [number, number] | undefined {
  // Done completes every unit itself; pending and blocked tasks hold none.
  if (record.progress === undefined || status === 'done' || status === 'blocked' || status === 'pending') return undefined
  const [done, total] = record.progress
  // An open task never reads as finished: the last unit lands with `done`.
  return [done >= total ? total - 1 : done, total]
}

/** The timeline_tasks patches that bring the tree to the task list. */
export function treePatches(
  records: readonly ClaudeTaskRecord[],
  tree: Pick<TreeSnapshot, 'tasks'> | undefined,
  mode: TimelineProgressMode = 'status',
): Record<string, unknown>[] {
  const known = new Map((tree?.tasks ?? []).map(task => [task.id, task]))
  const byId = new Map(records.map(record => [record.id, record]))
  const patches: Record<string, unknown>[] = []
  const listed = new Set<string>()
  const rich = mode !== 'status'
  const withMetadata = mode === 'metadata'
  for (const record of records) {
    const id = `claude-${record.id}`
    listed.add(id)
    const before = known.get(id)
    const wanted = wantedStatus(record, byId, mode)
    // Units already in the tree (Claude wrote them with timeline_tasks) mean
    // the work started; the Timeline refuses units on a pending task.
    const status = wanted === 'pending' && (before?.done?.[0] ?? 0) > 0 ? before!.status : wanted
    const title = clip(record.subject, TITLE_MAX)
    const description = rich ? clip(record.description ?? '', DESCRIPTION_MAX) : undefined
    const activeNote = rich && status === 'active' && record.activeForm !== undefined ? clip(record.activeForm, NOTE_MAX) : undefined
    const done = withMetadata ? wantedDone(record, status) : undefined
    const weight = withMetadata ? record.weight : undefined
    const details = withMetadata && status === 'done' && record.result !== undefined ? clip(record.result, 4000) : undefined
    if (before === undefined) {
      patches.push({
        id, title, status,
        // Entering blocked or paused needs a reason, also for a new task.
        ...(status === 'blocked' || status === 'paused' ? { note: STATUS_NOTE[status] } : {}),
        ...(description ? { description } : {}),
        ...(done === undefined ? {} : { done }),
        ...(weight === undefined ? {} : { weight }),
      })
      continue
    }
    const patch: Record<string, unknown> = { id }
    const notes: string[] = []
    // The timeline asks a note only for status and structure changes; one on
    // a rename too costs nothing and keeps the atomic batch from a refusal.
    if (before.title !== title) { patch.title = title; notes.push('Claude Code: renamed') }
    if (description !== undefined && (before.description ?? '') !== description) patch.description = description
    if (before.status !== status) { patch.status = status; notes.push(STATUS_NOTE[status]) }
    if (done !== undefined && (before.done?.[0] !== done[0] || before.done?.[1] !== done[1])) {
      patch.done = done
      notes.push(`Claude Code: ${done[0]} / ${done[1]}`)
    }
    if (weight !== undefined && before.timeShare !== weight) { patch.weight = weight; notes.push(`Claude Code: weight ${weight}`) }
    if (details !== undefined && (before.details ?? '') !== details) patch.details = details
    // The note is the task's current line: the active line, then what changed.
    // The Timeline needs one for a status, done or weight change.
    const noteChanged = activeNote !== undefined && (before.note ?? '') !== activeNote
    if (!rich) {
      // In status mode the note is the original one: the status note wins over the rename note.
      if (notes.length > 0) patch.note = 'status' in patch ? STATUS_NOTE[status] : notes[0]
    } else if (notes.length > 0 || noteChanged) {
      patch.note = clip([activeNote, ...notes].filter(part => part !== undefined).join(' · '), NOTE_MAX)
    }
    if (Object.keys(patch).length > 1) {
      patches.push(patch)
    }
  }
  for (const [id, task] of known) {
    if (!id.startsWith('claude-') || listed.has(id) || task.status === 'retired') continue
    patches.push({ id, status: 'retired', note: STATUS_NOTE.retired })
  }
  return patches
}

/** Bring the session's Claude tree to `records`; starts the tree once. */
export async function syncClaudeTree(
  call: DshToolCall,
  events: readonly { type: string; data: unknown }[],
  records: readonly ClaudeTaskRecord[],
  mode: TimelineProgressMode = 'status',
): Promise<void> {
  const found = claudeTree(events)
  // The Timeline tells the model to leave a removed tree removed; so does the sync.
  if (found === REMOVED_TREE) return
  let tree: Pick<TreeSnapshot, 'id' | 'tasks'> | undefined = found
  const patches = treePatches(records, tree, mode)
  if (patches.length === 0) return
  if (tree === undefined) {
    if (records.length === 0) return
    const started = await call('timeline_tree', { action: 'start', title: CLAUDE_TODO_TREE_TITLE, description: 'Claude Code 的待办，随 TaskCreate / TaskUpdate 自动同步。' })
    if (started.isError) throw new Error(`timeline_tree: ${started.text}`)
    const id = (JSON.parse(started.text) as { activeTree?: unknown }).activeTree
    if (typeof id !== 'string') throw new Error('timeline_tree returned no tree id')
    tree = { id, tasks: [] }
  }
  const written = await call('timeline_tasks', { tree: tree.id, tasks: patches })
  if (written.isError) throw new Error(`timeline_tasks: ${written.text}`)
}
