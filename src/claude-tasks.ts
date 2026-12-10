/** Claude Code's own task list on disk: one JSON file per task in
 *  `<config>/tasks/<Claude session id>/`. The task tools write it, so it holds
 *  the whole list even when this plugin's in-memory board does not: after a
 *  DSH restart the board started empty, and a TaskUpdate of an earlier task
 *  showed in the dock as a bare `#2` (2026-12-10). */
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TodoItem } from './todo-bridge.ts'

export function claudeTasksDir(claudeSessionId: string, configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')): string {
  return join(configDir, 'tasks', claudeSessionId)
}

export interface ClaudeTaskRecord {
  readonly id: string
  readonly subject: string
  readonly status: TodoItem['status']
}

/** The list in task id order, or undefined when the folder cannot be read
 *  (no task tool has run, or another config folder). */
export async function readClaudeTasks(dir: string): Promise<readonly TodoItem[] | undefined> {
  const records = await readClaudeTaskRecords(dir)
  return records === undefined ? undefined : todosOf(records)
}

/** The dock's rows: one per subject, since the dock keys its rows by content. */
export function todosOf(records: readonly ClaudeTaskRecord[]): readonly TodoItem[] {
  const seen = new Set<string>()
  return records.filter(record => !seen.has(record.subject) && seen.add(record.subject)).map(record => ({ content: record.subject, status: record.status }))
}

/** Every task with its id, in id order. */
export async function readClaudeTaskRecords(dir: string): Promise<readonly ClaudeTaskRecord[] | undefined> {
  let names: string[]
  try {
    names = (await readdir(dir)).filter(name => /^\d+\.json$/u.test(name))
  } catch {
    return undefined
  }
  names.sort((left, right) => Number.parseInt(left, 10) - Number.parseInt(right, 10))
  const records: ClaudeTaskRecord[] = []
  for (const name of names) {
    try {
      const task = JSON.parse(await readFile(join(dir, name), 'utf8')) as { subject?: unknown; status?: unknown }
      const subject = typeof task.subject === 'string' ? task.subject.trim() : ''
      const status = task.status === 'in_progress' || task.status === 'completed' ? task.status : task.status === 'pending' ? 'pending' : undefined
      if (subject === '' || status === undefined) continue
      records.push({ id: name.slice(0, -'.json'.length), subject, status })
    } catch {
      // A file being written right now: the next task call reads it.
    }
  }
  return records
}
