/** Ask for a recap when the owner comes back to a session after 5 minutes
 *  away (server away-summary-routes.ts). A session is away while the page is
 *  hidden, the window has no focus, or another session is on screen; the
 *  same attention test as the tab mark (session-notices.ts). Everything runs
 *  on window and Host store events; there is no timer, so a phone that
 *  freezes the page in the background still measures the gap on resume. */
import { AWAY_RECAP_MIN_MS, CLAUDE_RECAP_PATH } from '../constants.ts'
import type { NoticeSessionList } from './session-notices.ts'
import { pluginWrite } from './plugin-transport.ts'

export interface AwayRecapRequest {
  readonly sessionId: string
  readonly awayMs: number
}

/** Turns "which session is attended now" into recap requests. */
export class AwayTracker {
  private attended: string | undefined
  private readonly leftAt = new Map<string, number>()

  /**
   * @param attended - the session on screen while the page is visible and
   *  focused, else undefined.
   * @returns the sessions the owner just came back to after an absence of
   *  AWAY_RECAP_MIN_MS or more; at most one request per return.
   */
  next(attended: string | undefined, now: number, isTopLevel: (id: string) => boolean): AwayRecapRequest[] {
    const before = this.attended
    if (attended === before) return []
    this.attended = attended
    if (before !== undefined) this.leftAt.set(before, now)
    if (attended === undefined) return []
    const left = this.leftAt.get(attended)
    this.leftAt.delete(attended)
    if (left === undefined || !isTopLevel(attended) || now - left < AWAY_RECAP_MIN_MS) return []
    return [{ sessionId: attended, awayMs: now - left }]
  }
}

let enabled = true

/** The awaySummary setting from a settings payload; absent counts as on. */
export function setAwayRecapSetting(settings: readonly { readonly key: string; readonly value: string | readonly string[] }[]): void {
  enabled = settings.find(setting => setting.key === 'awaySummary')?.value !== 'off'
}

export function awayRecapOn(): boolean {
  return enabled
}

export interface AwayRecapEnvironment {
  readonly document: Document
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>
}

export interface AwayRecapOptions {
  readonly sessions: NoticeSessionList
  readonly onScreen: () => string | undefined
  readonly env: AwayRecapEnvironment
  readonly now?: () => number
  readonly send?: (sessionId: string, awayMs: number) => void
}

/** The server checks again (setting, new output, an earlier recap), so a
 *  lost or skipped request costs nothing. */
function sendRecapRequest(sessionId: string, awayMs: number): void {
  void pluginWrite(CLAUDE_RECAP_PATH, 'fast', undefined, { json: { sessionId, awayMs } }).catch(() => undefined)
}

export function watchAwayRecap(options: AwayRecapOptions): () => void {
  const { sessions, env } = options
  const doc = env.document
  const now = options.now ?? Date.now
  const send = options.send ?? sendRecapRequest
  const tracker = new AwayTracker()
  const update = (): void => {
    const attended = doc.visibilityState === 'visible' && doc.hasFocus() ? options.onScreen() : undefined
    const byId = sessions.getSnapshot().byId
    const requests = tracker.next(attended, now(), id => byId[id] !== undefined && byId[id]?.parentSessionId === undefined)
    if (!enabled) return
    for (const request of requests) send(request.sessionId, request.awayMs)
  }
  update()
  const dropSessions = sessions.subscribe(update)
  env.window.addEventListener('focus', update)
  env.window.addEventListener('blur', update)
  doc.addEventListener('visibilitychange', update)
  return () => {
    dropSessions()
    env.window.removeEventListener('focus', update)
    env.window.removeEventListener('blur', update)
    doc.removeEventListener('visibilitychange', update)
  }
}
