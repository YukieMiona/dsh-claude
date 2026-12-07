/**
 * Read the transcripts Claude Code writes for the agents of a Workflow run.
 *
 * The CLI streams a Workflow run only as one task with a progress list; the
 * agents' own messages never reach the SDK stream. Each agent's transcript is
 * on disk, one JSON line per message:
 *
 *   <config>/projects/<project>/<session>/subagents/workflows/wf_<run>/agent-<agentId>.jsonl
 *
 * This reader finds an agent's file by its id and hands back the lines added
 * since the last read. The layout is the CLI's and not documented; it was read
 * off CLI 2.1.337 (2026-12-07). If it changes, the reader finds no file and
 * the Workflow card still shows the run as before.
 */
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** One read takes at most this much of a file; the rest comes next time. */
const MAX_READ_BYTES = 512 * 1024

interface AgentFile {
  readonly path: string
  /** Bytes read so far; always just after a newline. */
  offset: number
}

export class WorkflowTranscripts {
  readonly #configDir: string
  readonly #sessionDirs = new Map<string, string>()
  readonly #files = new Map<string, AgentFile>()

  constructor(configDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')) {
    this.#configDir = configDir
  }

  /** The lines each agent added since the last call, parsed. An agent whose
   *  file is not there yet is left out. */
  async read(claudeSessionId: string, agentIds: readonly string[]): Promise<Map<string, unknown[]>> {
    const out = new Map<string, unknown[]>()
    const missing = agentIds.filter(id => !this.#files.has(id))
    if (missing.length > 0) await this.#locate(claudeSessionId, missing)
    for (const agentId of agentIds) {
      const file = this.#files.get(agentId)
      if (file === undefined) continue
      const lines = await readNewLines(file).catch(() => [])
      if (lines.length > 0) out.set(agentId, lines)
    }
    return out
  }

  /** Forget the agents of a run that ended. */
  forget(agentIds: readonly string[]): void {
    for (const agentId of agentIds) this.#files.delete(agentId)
  }

  async #locate(claudeSessionId: string, agentIds: readonly string[]): Promise<void> {
    const workflows = await this.#workflowsDir(claudeSessionId)
    if (workflows === undefined) return
    const runs = await readdir(workflows).catch(() => [] as string[])
    const wanted = new Set(agentIds)
    for (const run of runs) {
      if (!run.startsWith('wf_')) continue
      const names = await readdir(join(workflows, run)).catch(() => [] as string[])
      for (const name of names) {
        const match = /^agent-(.+)\.jsonl$/u.exec(name)
        if (match === null || !wanted.has(match[1]!)) continue
        this.#files.set(match[1]!, { path: join(workflows, run, name), offset: 0 })
        wanted.delete(match[1]!)
      }
      if (wanted.size === 0) return
    }
  }

  /** The session's folder is named by the session id under a folder named
   *  after the working directory; the session id alone finds it. */
  async #workflowsDir(claudeSessionId: string): Promise<string | undefined> {
    const known = this.#sessionDirs.get(claudeSessionId)
    if (known !== undefined) return join(known, 'subagents', 'workflows')
    const projects = join(this.#configDir, 'projects')
    for (const project of await readdir(projects).catch(() => [] as string[])) {
      const dir = join(projects, project, claudeSessionId)
      const found = await stat(join(dir, 'subagents', 'workflows')).then(info => info.isDirectory(), () => false)
      if (!found) continue
      this.#sessionDirs.set(claudeSessionId, dir)
      return join(dir, 'subagents', 'workflows')
    }
    return undefined
  }
}

async function readNewLines(file: AgentFile): Promise<unknown[]> {
  const handle = await open(file.path, 'r')
  try {
    const { size } = await handle.stat()
    if (size <= file.offset) return []
    const length = Math.min(size - file.offset, MAX_READ_BYTES)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, file.offset)
    // Cut at the last newline, so a UTF-8 character is never split.
    const end = buffer.lastIndexOf(0x0a, bytesRead - 1)
    if (end === -1) {
      if (bytesRead < MAX_READ_BYTES) return []
      // One line longer than a whole read: skip it.
      file.offset += bytesRead
      return []
    }
    file.offset += end + 1
    const text = buffer.subarray(0, end).toString('utf8')
    const lines: unknown[] = []
    for (const line of text.split('\n')) {
      if (line.trim().length === 0) continue
      try {
        lines.push(JSON.parse(line))
      } catch {
        // A line the CLI wrote half: nothing to show.
      }
    }
    return lines
  } finally {
    await handle.close()
  }
}
