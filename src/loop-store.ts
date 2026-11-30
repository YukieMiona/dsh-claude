/**
 * The /loop schedules and session crons of each session, on disk.
 *
 * Claude Code keeps a session's scheduler in its process, and the plugin kept
 * its picture of it in memory. A DSH restart or a plugin reload lost both, so
 * a `/loop` monitor or a cron ended without a word. The file lets the plugin
 * start the session again when it loads: Claude Code restores the crons of a
 * session it resumes, and a lost wakeup restarts through the `/loop` command.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { PendingWakeup, TrackedCron } from './loop-schedule.ts'

export interface SavedLoop {
  command?: string
  wakeup?: PendingWakeup
  /** Crons by the id CronCreate returned, live or paused with their process. */
  crons: [string, TrackedCron][]
}

export interface LoopStoreOptions {
  file: string
  logger?: { warn(message: string): void }
}

export class LoopStore {
  readonly #file: string
  readonly #logger: LoopStoreOptions['logger']
  #loops = new Map<string, SavedLoop>()
  #writes: Promise<void> = Promise.resolve()

  constructor(options: LoopStoreOptions) {
    this.#file = options.file
    this.#logger = options.logger
  }

  /** What an earlier run left, without schedules that can no longer fire.
   *  A missing or damaged file is an empty map. */
  async load(now = Date.now()): Promise<ReadonlyMap<string, SavedLoop>> {
    try {
      const parsed = JSON.parse(await readFile(this.#file, 'utf8')) as { loops?: unknown } | null
      const loops = parsed?.loops !== null && typeof parsed?.loops === 'object' ? parsed.loops as Record<string, unknown> : {}
      this.#loops = new Map()
      for (const [sessionId, value] of Object.entries(loops)) {
        const saved = savedLoop(value, now)
        if (saved !== undefined) this.#loops.set(sessionId, saved)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.#logger?.warn(`dsh-claude: saved /loop schedules could not be read: ${error instanceof Error ? error.message : String(error)}`)
      }
      this.#loops = new Map()
    }
    return this.#loops
  }

  /** Replace one session's schedule; undefined removes it. */
  save(sessionId: string, loop: SavedLoop | undefined): void {
    if (loop === undefined || (loop.wakeup === undefined && loop.crons.length === 0)) {
      if (!this.#loops.delete(sessionId)) return
    } else {
      this.#loops.set(sessionId, loop)
    }
    const body = JSON.stringify({ version: 1, loops: Object.fromEntries(this.#loops) }, null, 2)
    this.#writes = this.#writes.then(async () => {
      try {
        await mkdir(dirname(this.#file), { recursive: true })
        const temporary = `${this.#file}.${process.pid}.tmp`
        await writeFile(temporary, body, { mode: 0o600 })
        await rename(temporary, this.#file)
      } catch (error) {
        this.#logger?.warn(`dsh-claude: /loop schedules could not be saved: ${error instanceof Error ? error.message : String(error)}`)
      }
    })
  }

  /** Test seam: resolves once every pending write has landed. */
  flushed(): Promise<void> {
    return this.#writes
  }
}

function savedLoop(value: unknown, now: number): SavedLoop | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const input = value as Record<string, unknown>
  const crons = Array.isArray(input.crons)
    ? input.crons.filter((item): item is [string, TrackedCron] => Array.isArray(item)
      && typeof item[0] === 'string'
      && item[1] !== null && typeof item[1] === 'object'
      && typeof (item[1] as TrackedCron).prompt === 'string'
      && typeof (item[1] as TrackedCron).expiresAt === 'number'
      && (item[1] as TrackedCron).expiresAt > now)
    : []
  const wakeup = input.wakeup !== null && typeof input.wakeup === 'object'
    && typeof (input.wakeup as PendingWakeup).scheduledFor === 'number'
    && typeof (input.wakeup as PendingWakeup).prompt === 'string'
    ? input.wakeup as PendingWakeup
    : undefined
  if (wakeup === undefined && crons.length === 0) return undefined
  return {
    ...(typeof input.command === 'string' ? { command: input.command } : {}),
    ...(wakeup === undefined ? {} : { wakeup }),
    crons,
  }
}
