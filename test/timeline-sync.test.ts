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

describe('treePatches progress modes (experiment, 2026-12-10)', () => {
  const tree = (tasks: Record<string, unknown>[]) => ({ tasks: tasks as never })

  it('keeps the old behaviour in status mode: no description, no progress', () => {
    const patches = treePatches([{ id: '1', subject: 'A', status: 'in_progress', description: 'why', progress: [1, 3] }], undefined, 'status')
    expect(patches).toEqual([{ id: 'claude-1', title: 'A', status: 'active' }])
  })

  it('copies the description, the active line and blocked in fields mode', () => {
    const records = [
      { id: '1', subject: 'A', status: 'in_progress' as const, description: 'why', activeForm: 'Doing A' },
      { id: '2', subject: 'B', status: 'pending' as const, blockedBy: ['1'] },
    ]
    const before = tree([
      { id: 'claude-1', title: 'A', status: 'pending', description: '', note: '' },
      { id: 'claude-2', title: 'B', status: 'pending' },
    ])
    expect(treePatches(records, before, 'fields')).toEqual([
      { id: 'claude-1', description: 'why', status: 'active', note: 'Doing A · Claude Code: in progress' },
      { id: 'claude-2', status: 'blocked', note: 'Claude Code: waiting for another task' },
    ])
  })

  it('writes progress, weight and the result in metadata mode, and never shows an open task as finished', () => {
    const before = tree([{ id: 'claude-1', title: 'A', status: 'active', done: [0, 1], timeShare: 1, note: '' }])
    expect(treePatches([{ id: '1', subject: 'A', status: 'in_progress', progress: [3, 3], weight: 2 }], before, 'metadata')).toEqual([
      { id: 'claude-1', done: [2, 3], weight: 2, note: 'Claude Code: 2 / 3 · Claude Code: weight 2' },
    ])
    const doneBefore = tree([{ id: 'claude-1', title: 'A', status: 'active', done: [2, 3], timeShare: 2, details: '' }])
    expect(treePatches([{ id: '1', subject: 'A', status: 'completed', progress: [3, 3], weight: 2, result: 'Shipped.' }], doneBefore, 'metadata')).toEqual([
      { id: 'claude-1', status: 'done', details: 'Shipped.', note: 'Claude Code: completed' },
    ])
  })

  it('writes nothing when nothing changed in metadata mode', () => {
    const before = tree([{ id: 'claude-1', title: 'A', status: 'active', description: '', done: [1, 3], timeShare: 1, note: '' }])
    expect(treePatches([{ id: '1', subject: 'A', status: 'in_progress', progress: [1, 3], weight: 1 }], before, 'metadata')).toEqual([])
  })
})

describe('treePatches refusals the Timeline would raise (review, 2026-12-10)', () => {
  it('gives a new blocked task a reason', () => {
    const patches = treePatches([
      { id: '1', subject: 'A', status: 'pending' },
      { id: '2', subject: 'B', status: 'pending', blockedBy: ['1'] },
    ], undefined, 'fields')
    expect(patches[1]).toEqual({ id: 'claude-2', title: 'B', status: 'blocked', note: 'Claude Code: waiting for another task' })
  })

  it('clips a long title and description to the Timeline limits', () => {
    const [patch] = treePatches([{ id: '1', subject: 'x'.repeat(200), status: 'pending', description: 'y'.repeat(500) }], undefined, 'fields')
    expect((patch!.title as string).length).toBe(120)
    expect((patch!.description as string).length).toBe(320)
    const [plain] = treePatches([{ id: '1', subject: 'x'.repeat(200), status: 'pending' }], undefined, 'status')
    expect((plain!.title as string).length).toBe(120)
  })

  it('shows progress on a pending task as active, and sends no units for a blocked one', () => {
    expect(treePatches([{ id: '1', subject: 'A', status: 'pending', progress: [2, 5] }], undefined, 'metadata'))
      .toEqual([{ id: 'claude-1', title: 'A', status: 'active', done: [2, 5] }])
    const blocked = treePatches([
      { id: '1', subject: 'A', status: 'in_progress' },
      { id: '2', subject: 'B', status: 'pending', blockedBy: ['1'], progress: [0, 3] },
    ], undefined, 'metadata')
    expect(blocked[1]).not.toHaveProperty('done')
  })

  it('keeps the old note in status mode when a task is renamed and changes status', () => {
    const before = { tasks: [{ id: 'claude-1', title: 'Old', status: 'active' }] as never }
    expect(treePatches([{ id: '1', subject: 'New', status: 'completed' }], before, 'status'))
      .toEqual([{ id: 'claude-1', title: 'New', status: 'done', note: 'Claude Code: completed' }])
  })
})

describe('treePatches with units Claude wrote itself (tool mode)', () => {
  it('does not set a task with units back to pending', () => {
    const before = { tasks: [{ id: 'claude-1', title: 'A', status: 'active', done: [1, 3] }] as never }
    expect(treePatches([{ id: '1', subject: 'A', status: 'pending' }], before, 'tool')).toEqual([])
  })
})
