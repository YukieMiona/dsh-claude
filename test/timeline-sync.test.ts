import { describe, expect, it } from 'vitest'
import { CLAUDE_TODO_TREE_TITLE, REMOVED_TREE, claudeTree, syncClaudeTree, treePatches } from '../src/timeline-sync.ts'

const record = (id: string, subject: string, status: 'pending' | 'in_progress' | 'completed') => ({ id, subject, status })
const treeEvent = (tasks: { id: string; title: string; status: string }[]) => ({
  type: 'plugin:timeline/tree',
  data: { tree: { id: 'tree-1', title: CLAUDE_TODO_TREE_TITLE, tasks } },
})

describe('Claude task list into the Timeline tree', () => {
  it('adds new tasks, notes each status change and retires deleted ones', () => {
    const tree = claudeTree([
      { type: 'plugin:timeline/tree', data: { tree: { id: 'tree-0', title: 'Another goal', tasks: [] } } },
      treeEvent([
        { id: 'claude-1', title: 'Observe Muse', status: 'active' },
        { id: 'claude-2', title: 'Old title', status: 'pending' },
        { id: 'claude-3', title: 'Deleted', status: 'pending' },
        { id: 'manual', title: 'Written by hand', status: 'pending' },
      ]),
    ])
    if (tree === REMOVED_TREE) throw new Error('tree was not removed')
    expect(tree?.id).toBe('tree-1')
    expect(treePatches([
      record('1', 'Observe Muse', 'completed'),
      record('2', 'New title', 'pending'),
      record('4', 'Fresh', 'in_progress'),
    ], tree)).toEqual([
      { id: 'claude-1', status: 'done', note: 'Claude Code: completed' },
      { id: 'claude-2', title: 'New title', note: 'Claude Code: renamed' },
      { id: 'claude-4', title: 'Fresh', status: 'active' },
      { id: 'claude-3', status: 'retired', note: 'Claude Code: task deleted' },
    ])
  })

  it('leaves a tree that the user removed alone, and does not start another', async () => {
    const calls: string[] = []
    const events = [
      treeEvent([{ id: 'claude-1', title: 'A', status: 'pending' }]),
      { type: 'plugin:timeline/remove', data: { version: 1, sessionId: 's', treeId: 'tree-1' } },
    ]
    expect(claudeTree(events)).toBe(REMOVED_TREE)
    await syncClaudeTree(async (name) => { calls.push(name); return { isError: false, text: '{}' } }, events, [record('1', 'A', 'completed')])
    expect(calls).toEqual([])
    // A removal of another tree does not hide this one.
    const other = claudeTree([treeEvent([]), { type: 'plugin:timeline/remove', data: { treeId: 'tree-9' } }])
    expect(other === REMOVED_TREE ? undefined : other?.id).toBe('tree-1')
  })

  it('writes nothing when the tree already matches', () => {
    expect(treePatches([record('1', 'A', 'pending')], { tasks: [{ id: 'claude-1', title: 'A', status: 'pending' }] })).toEqual([])
  })

  it('starts the tree once, then patches it by id', async () => {
    const calls: [string, Record<string, unknown>][] = []
    await syncClaudeTree(async (name, args) => {
      calls.push([name, args])
      return { isError: false, text: name === 'timeline_tree' ? '{"activeTree":"tree-9","trees":[]}' : '{}' }
    }, [], [record('1', 'A', 'pending')])
    expect(calls).toEqual([
      ['timeline_tree', expect.objectContaining({ action: 'start', title: CLAUDE_TODO_TREE_TITLE })],
      ['timeline_tasks', { tree: 'tree-9', tasks: [{ id: 'claude-1', title: 'A', status: 'pending' }] }],
    ])
    calls.length = 0
    await syncClaudeTree(async (name, args) => { calls.push([name, args]); return { isError: false, text: '{}' } },
      [treeEvent([{ id: 'claude-1', title: 'A', status: 'pending' }])], [record('1', 'A', 'completed')])
    expect(calls).toEqual([['timeline_tasks', { tree: 'tree-1', tasks: [{ id: 'claude-1', status: 'done', note: 'Claude Code: completed' }] }]])
  })

  it('reports a refused write', async () => {
    await expect(syncClaudeTree(async () => ({ isError: true, text: 'Task claude-1 needs a note' }), [treeEvent([])], [record('1', 'A', 'pending')]))
      .rejects.toThrow(/needs a note/)
  })
})
