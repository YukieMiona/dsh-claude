/** Wires session notices into the plugin: the store, the sender and the
 *  triggers. index.ts wraps the question service it hands to the
 *  supervisor, and registers the routes once the web server is up. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-session'
import type { PushPayload } from './contract.ts'
import { deliverPush, type PushReport } from './push-sender.ts'
import { PushStore } from './push-store.ts'
import { SessionNotices, type NoticeSession } from './session-notices.ts'

export interface MountedNotices {
  readonly store: PushStore
  readonly notices: SessionNotices
  readonly send: (payload: PushPayload) => Promise<PushReport>
}

/** The Host's title service, when present (it is not in this plugin's
 *  `inject`: a Host without it still pushes, with the fallback title). */
interface SessionTitleReader {
  get(session: unknown): { readonly title?: string } | undefined
}

export function mountSessionNotices(ctx: Context, dir: string, fetchImpl: typeof fetch = fetch): MountedNotices {
  const warn = (message: string): void => { ctx.logger.warn(message) }
  const store = new PushStore(dir)
  const error = (message: string): void => { ctx.logger.error(message) }
  const send = (payload: PushPayload): Promise<PushReport> => deliverPush(store, payload, warn, fetchImpl, error)
  const notices = new SessionNotices({
    delayMs: () => store.delayMs(),
    hasDevices: () => store.devices().length > 0,
    send,
    titleOf: session => (ctx.get('sessionTitle') as SessionTitleReader | undefined)?.get(session)?.title,
    warn,
  })
  void store.load().catch((error: unknown) => {
    warn(`dsh-claude: push devices unreadable: ${error instanceof Error ? error.message : String(error)}`)
  })
  ctx.on('session/event', (session, event) => {
    notices.onSessionEvent(session as unknown as NoticeSession, event)
  })
  ctx.effect(() => () => { notices.dispose() }, 'dsh-claude: session notices')
  return { store, notices, send }
}
