/** Shared contract of session notices (todo item 7): the server push module
 *  and the client both import from here. Owner choices, 2026-12-06: tab mark,
 *  desktop notice and Web Push; no ntfy; a push carries the session title
 *  (at most 120 characters) and the event, never prompt or answer text. */

/** Web Push is off (owner, 2026-12-06): her phone cannot install DSH as an
 *  app, so it cannot subscribe. The tab mark and desktop notice stay. Turn
 *  this on to bring back the push routes, the server trigger and the device
 *  controls in Settings. */
export const WEB_PUSH_ENABLED: boolean = false

export const CLAUDE_PUSH_KEY_PATH = '/plugins/dsh-claude/push/key'
export const CLAUDE_PUSH_DEVICES_PATH = '/plugins/dsh-claude/push/devices'
export const CLAUDE_PUSH_TEST_PATH = '/plugins/dsh-claude/push/test'
/** Served without login (a browser fetches a worker script with no app
 *  state); its default scope /plugins/dsh-claude/push/ controls no DSH page. */
export const CLAUDE_PUSH_WORKER_PATH = '/plugins/dsh-claude/push/sw.js'
export const CLAUDE_PUSH_WORKER_SCOPE = '/plugins/dsh-claude/push/'
/** Query parameter a notice click opens: `/?dshc-open=<sessionId>`. */
export const OPEN_SESSION_PARAM = 'dshc-open'

export type SessionNoticeEvent = 'finished' | 'failed' | 'permission' | 'question'

/** What a push carries, encrypted end to end. */
export interface PushPayload {
  readonly title: string
  readonly body: string
  readonly session: string
  readonly event: SessionNoticeEvent
}

/** GET CLAUDE_PUSH_KEY_PATH -> PushKeyView. */
export interface PushKeyView {
  readonly publicKey: string
}

/** One subscribed browser, as the server lists it. */
export interface PushDeviceView {
  readonly id: string
  readonly added: number
  readonly label: string
}

/** POST CLAUDE_PUSH_DEVICES_PATH body: the browser's PushSubscription JSON
 *  plus a label (user agent summary). Returns PushDeviceView.
 *  GET returns { devices: PushDeviceView[], delayMs: number }.
 *  DELETE with { endpoint } or { id } removes one.
 *  PATCH with { delayMs } sets the push delay (0, 30000, 60000 or 300000).
 *  POST CLAUDE_PUSH_TEST_PATH sends a test push to every device. */
export interface PushSubscriptionInput {
  readonly endpoint: string
  readonly keys: { readonly p256dh: string; readonly auth: string }
  readonly label?: string
}

export const PUSH_DELAYS_MS = [0, 30_000, 60_000, 300_000] as const
export const DEFAULT_PUSH_DELAY_MS = 60_000
export const PUSH_TITLE_MAX = 120
