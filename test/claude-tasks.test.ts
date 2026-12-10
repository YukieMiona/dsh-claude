import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claudeTasksDir, readClaudeTasks } from '../src/claude-tasks.ts'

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
