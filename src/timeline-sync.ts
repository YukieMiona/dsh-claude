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

type TreeStatus = 'pending' | 'active' | 'done' | 'retired'
interface TreeTask { readonly id: string; readonly title: string; readonly status: TreeStatus }
interface TreeSnapshot { readonly id: string; readonly title: string; readonly tasks: readonly TreeTask[] }

/** Runs one DSH tool for the session; the text is its result. */
export type DshToolCall = (name: string, args: Record<string, unknown>) => Promise<{ readonly isError: boolean; readonly text: string }>

const TREE_STATUS: Record<ClaudeTaskRecord['status'], TreeStatus> = { pending: 'pending', in_progress: 'active', completed: 'done' }
const STATUS_NOTE: Record<TreeStatus, string> = {
  pending: 'Claude Code: pending',
  active: 'Claude Code: in progress',
  done: 'Claude Code: completed',
  retired: 'Claude Code: task deleted',
}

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

/** The timeline_tasks patches that bring the tree to the task list. */
export function treePatches(records: readonly ClaudeTaskRecord[], tree: Pick<TreeSnapshot, 'tasks'> | undefined): Record<string, unknown>[] {
  const known = new Map((tree?.tasks ?? []).map(task => [task.id, task]))
  const patches: Record<string, unknown>[] = []
  const listed = new Set<string>()
  for (const record of records) {
    const id = `claude-${record.id}`
    listed.add(id)
    const status = TREE_STATUS[record.status]
    const before = known.get(id)
    if (before === undefined) {
      patches.push({ id, title: record.subject, status })
      continue
    }
    const patch: Record<string, unknown> = { id }
    // The timeline asks a note only for status and structure changes; one on
    // a rename too costs nothing and keeps the atomic batch from a refusal.
    if (before.title !== record.subject) Object.assign(patch, { title: record.subject, note: 'Claude Code: renamed' })
    if (before.status !== status) Object.assign(patch, { status, note: STATUS_NOTE[status] })
    if (Object.keys(patch).length > 1) patches.push(patch)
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
): Promise<void> {
  const found = claudeTree(events)
  // The Timeline tells the model to leave a removed tree removed; so does the sync.
  if (found === REMOVED_TREE) return
  let tree: Pick<TreeSnapshot, 'id' | 'tasks'> | undefined = found
  const patches = treePatches(records, tree)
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
