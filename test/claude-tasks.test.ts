import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claudeTasksDir, readClaudeTaskRecords, readClaudeTasks } from '../src/claude-tasks.ts'

const dirs: string[] = []
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }) })

describe('Claude Code task files', () => {
  it('reads the whole list in id order, as the dock wants it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'claude-tasks-'))
    dirs.push(dir)
    const task = (id: number, subject: string, status: string) => writeFile(join(dir, `${String(id)}.json`), JSON.stringify({ id: String(id), subject, status }))
    // The board a DSH restart lost: only #2 was updated afterwards (2026-12-10).
    await task(10, 'Tenth', 'pending')
    await task(2, 'Verify B-1 live after restart', 'in_progress')
    await task(1, 'Observe Muse', 'completed')
    await task(3, 'Same subject', 'pending')
    await task(4, 'Same subject', 'pending')
    await writeFile(join(dir, '.lock'), '')
    await writeFile(join(dir, '5.json'), '{not json')
    expect(await readClaudeTasks(dir)).toEqual([
      { content: 'Observe Muse', status: 'completed' },
      { content: 'Verify B-1 live after restart', status: 'in_progress' },
      { content: 'Same subject', status: 'pending' },
      { content: 'Tenth', status: 'pending' },
    ])
  })

  it('answers undefined when the folder does not exist', async () => {
    expect(await readClaudeTasks(join(tmpdir(), 'no-such-claude-tasks-dir'))).toBeUndefined()
    expect(claudeTasksDir('abc', '/cfg')).toBe('/cfg/tasks/abc')
  })
})

describe('task extras (timeline progress experiment)', () => {
  it('reads description, active line, blockers and valid metadata; drops malformed metadata', async () => {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const dir = await mkdtemp(join(tmpdir(), 'tasks-extra-'))
    try {
      await writeFile(join(dir, '1.json'), JSON.stringify({ subject: 'A', status: 'in_progress', description: ' why ', activeForm: 'Doing A', blockedBy: ['2', 3], metadata: { progress: [1, 4], weight: 2, result: 'ok', tree: ' Settings ', parent: '#3' } }))
      await writeFile(join(dir, '2.json'), JSON.stringify({ subject: 'B', status: 'pending', metadata: { progress: [5, 4], weight: -1, tree: '', parent: 1.5 } }))
      const records = await readClaudeTaskRecords(dir)
      expect(records).toEqual([
        { id: '1', subject: 'A', status: 'in_progress', description: 'why', activeForm: 'Doing A', blockedBy: ['2'], progress: [1, 4], weight: 2, result: 'ok', tree: 'Settings', parent: '3' },
        { id: '2', subject: 'B', status: 'pending' },
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
