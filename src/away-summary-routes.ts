import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { awaySummaryContext, lastRecapToSeq, newestOutputSeq, recapText, seqBefore } from './away-summary.ts'
import { AWAY_RECAP_MIN_MS, CLAUDE_RECAP_PATH, RECAP_RECORD_TYPE } from './constants.ts'
import { redactText } from './events.ts'
import { registerPluginRoute, type PluginRouteIo } from './http.ts'

const MAX_BODY_BYTES = 4 * 1024
const MAX_SESSION_ID_CHARS = 1_024

export interface ClaudeRecapAccess {
  /** The session log of one plugin-owned session, or undefined for any other. */
  eventsFor: (sessionId: string) => readonly SessionEvent[] | undefined
  /** The awaySummary setting, read on each request: a stale page must not spend a call. */
  enabled: () => boolean
  /** Appends a plugin record to the session log, or undefined on a Host without them. */
  writerFor: (sessionId: string) => ((type: string, data: object) => number) | undefined
  /** The one-shot recap turn (away-summary.ts summarizeAway). */
  summarize: (context: string) => Promise<string>
  now?: () => number
}

export interface ClaudeRecapRoute {
  /** The recap running for a session, settled; undefined when none runs. */
  settled: (sessionId: string) => Promise<void> | undefined
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

async function readJson(io: PluginRouteIo): Promise<Record<string, unknown> | undefined> {
  try {
    return record(await io.body<unknown>(MAX_BODY_BYTES))
  } catch (error) {
    if (error instanceof SyntaxError) throw error
    return undefined
  }
}

type Skip = 'off' | 'short' | 'no-output' | 'covered' | 'no-writer'

/** `POST <path>` with `{ sessionId, awayMs }`: the page says the owner is back
 *  on a session after `awayMs` without looking at it. When Claude wrote
 *  output in that time and no recap covers it yet, a one-shot turn writes a
 *  recap record into the session log, which every open page draws.
 *
 *  The page cannot see log seqs, so it sends how long it was away and the
 *  server finds the seq from event times, on its own clock.
 *
 *  The route answers at once and the recap runs on: the turn can take up to
 *  a minute, and the record reaches the page through the log anyway. One
 *  recap runs per session at a time; a failure writes nothing and is not
 *  retried. */
export function registerClaudeRecapRoute(ctx: Context, access: ClaudeRecapAccess): ClaudeRecapRoute {
  const now = access.now ?? Date.now
  const running = new Map<string, Promise<void>>()
  const skipped = (reason: Skip) => ({ status: 200, value: { recap: 'skipped', reason } })
  registerPluginRoute(ctx, {
    mode: 'unary',
    kind: 'exact',
    path: CLAUDE_RECAP_PATH,
    methods: ['POST'],
    // The checks read memory; the model turn runs after the reply.
    budget: 'fast',
    handler: async io => {
      try {
        const input = await readJson(io)
        const sessionId = input?.sessionId
        const awayMs = input?.awayMs
        if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > MAX_SESSION_ID_CHARS
          || typeof awayMs !== 'number' || !Number.isSafeInteger(awayMs) || awayMs < 0) {
          return { status: 400, value: { error: 'invalid-request' } }
        }
        const events = access.eventsFor(sessionId)
        if (events === undefined) return { status: 404, value: { error: 'session-unavailable' } }
        if (!access.enabled()) return skipped('off')
        if (awayMs < AWAY_RECAP_MIN_MS) return skipped('short')
        if (running.has(sessionId)) return { status: 200, value: { recap: 'running' } }
        const at = now()
        const sinceSeq = seqBefore(events, at - awayMs)
        const toSeq = newestOutputSeq(events)
        if (toSeq === undefined || toSeq <= sinceSeq) return skipped('no-output')
        const covered = lastRecapToSeq(events)
        if (covered !== undefined && covered >= toSeq) return skipped('covered')
        // Check the writer first: a recap it cannot store is a call for nothing.
        const write = access.writerFor(sessionId)
        if (write === undefined) return skipped('no-writer')
        const context = awaySummaryContext(events, sinceSeq)
        const job = access.summarize(context)
          .then(reply => {
            const text = recapText(reply)
            if (text.length > 0) write(RECAP_RECORD_TYPE, { text, fromSeq: sinceSeq + 1, toSeq, at: now() })
          })
          .catch((error: unknown) => {
            console.warn(`dsh-claude: away recap failed: ${redactText(error instanceof Error ? error.message : String(error), 500)}`)
          })
          .finally(() => { running.delete(sessionId) })
        running.set(sessionId, job)
        return { status: 200, value: { recap: 'started' } }
      } catch (error) {
        if (error instanceof SyntaxError) return { status: 400, value: { error: 'invalid-json' } }
        return { status: 500, value: { error: 'recap-unavailable' } }
      }
    },
  })
  return { settled: sessionId => running.get(sessionId) }
}
