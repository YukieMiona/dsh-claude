// Title mark and desktop notice adapted from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
import { OPEN_SESSION_PARAM, PUSH_TITLE_MAX, type SessionNoticeEvent } from '../notices/contract.ts'

/** The part of one Host status-table row (`uiSession.sessionStatus`) read here. */
export interface NoticeStatusRow {
  readonly running: boolean | undefined
  readonly pendingInteraction: { readonly key: string; readonly kind: string } | undefined
  readonly completionUnread: boolean
  readonly completionFailed: boolean
}

export interface NoticeStatusTable {
  getSnapshot(): ReadonlyMap<string, NoticeStatusRow>
  subscribe(listener: () => void): () => void
}

/** The part of the Host session list read here: parent link and stored title. */
export interface NoticeSessionList {
  getSnapshot(): {
    readonly byId: Readonly<Record<string, {
      readonly parentSessionId?: string
      readonly title?: string
      readonly retainedBy?: Readonly<Record<string, number | undefined>>
    } | undefined>>
  }
  subscribe(listener: () => void): () => void
}

export interface SessionNotice {
  readonly sessionId: string
  readonly event: SessionNoticeEvent
}

/** What the tracker remembers per session between two snapshots. */
interface Seen {
  /** The turn end of the current idle stretch was already counted. */
  doneCounted: boolean
  pendingKey: string | undefined
}

export function pendingEvent(kind: string): SessionNoticeEvent {
  return kind === 'approval' ? 'permission' : 'question'
}

/**
 * Turns status snapshots into "newly finished / failed / waiting" events.
 *
 * `completionUnread` stays true across later turns until the owner reads the
 * session, and the reading record and the running flag arrive in either order,
 * so a turn end counts once per idle stretch: armed while running, fired on the
 * first idle snapshot that is unread.
 */
export class NoticeTracker {
  private seen: Map<string, Seen> | undefined

  /** @param attended - the session the owner is looking at now (page visible, focused, on screen). */
  next(
    table: ReadonlyMap<string, NoticeStatusRow>,
    isTopLevel: (id: string) => boolean,
    attended: string | undefined,
  ): SessionNotice[] {
    const before = this.seen ?? new Map<string, Seen>()
    const after = new Map<string, Seen>()
    const notices: SessionNotice[] = []
    for (const [id, row] of table) {
      if (!isTopLevel(id)) continue
      const prior = before.get(id)
      const pendingKey = row.pendingInteraction?.key
      let doneCounted = prior?.doneCounted ?? false
      // A session seen for the first time (all of them at load) is a baseline.
      const quiet = prior === undefined || id === attended
      if (row.running === true) doneCounted = false
      else if (row.completionUnread && !doneCounted) {
        doneCounted = true
        if (!quiet) notices.push({ sessionId: id, event: row.completionFailed ? 'failed' : 'finished' })
      } else if (id === attended) doneCounted = true
      if (row.pendingInteraction !== undefined && pendingKey !== prior?.pendingKey && !quiet) {
        notices.push({ sessionId: id, event: pendingEvent(row.pendingInteraction.kind) })
      }
      after.set(id, { doneCounted, pendingKey })
    }
    this.seen = after
    return notices
  }
}

export const TITLE_MARK = '● '

export function markTitle(title: string, marked: boolean): string {
  const bare = title.startsWith(TITLE_MARK) ? title.slice(TITLE_MARK.length) : title
  return marked ? TITLE_MARK + bare : bare
}

export const NOTICES_STORAGE_KEY = 'dshc.sessionNotices'

interface NoticeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Per-browser switch. Unset means on where the browser already granted
 *  notices, so the toggle is the only place that ever asks. */
export function desktopNoticesOn(storage: NoticeStorage | undefined, permission: string | undefined): boolean {
  let stored: string | null = null
  try { stored = storage?.getItem(NOTICES_STORAGE_KEY) ?? null } catch { stored = null }
  return stored !== 'off' && permission === 'granted'
}

export function setDesktopNotices(storage: NoticeStorage | undefined, on: boolean): void {
  try { storage?.setItem(NOTICES_STORAGE_KEY, on ? 'on' : 'off') } catch { /* private mode: the switch lasts this page only */ }
}

export function noticeTitle(title: string | undefined, fallback: string): string {
  const trimmed = title?.trim() ?? ''
  const text = trimmed === '' ? fallback : trimmed
  return text.length > PUSH_TITLE_MAX ? `${text.slice(0, PUSH_TITLE_MAX - 1)}…` : text
}

/** Browser seams, so the watcher runs under test without a real window. */
export interface NoticeEnvironment {
  readonly document: Document
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener' | 'focus'>
  readonly storage: NoticeStorage | undefined
  /** Absent where the page has no Notification API. */
  readonly Notification: { readonly permission: string; new (title: string, options: NotificationOptions): Notification } | undefined
  readonly MutationObserver: typeof MutationObserver
}

export function browserNoticeEnvironment(): NoticeEnvironment {
  return {
    document,
    window,
    storage: (() => { try { return window.localStorage } catch { return undefined } })(),
    Notification: typeof Notification === 'undefined' ? undefined : Notification,
    MutationObserver,
  }
}

export interface SessionNoticeOptions {
  readonly status: NoticeStatusTable
  readonly sessions: NoticeSessionList
  readonly onScreen: () => string | undefined
  readonly open: (sessionId: string) => void
  readonly label: (event: SessionNoticeEvent) => string
  readonly untitled: string
  readonly env: NoticeEnvironment
}

/**
 * Watch the status table for the tab mark and the desktop notice. Everything
 * runs on Host store and window events; there is no timer.
 */
export function watchSessionNotices(options: SessionNoticeOptions): () => void {
  const { status, sessions, env } = options
  const doc = env.document
  const tracker = new NoticeTracker()
  const marked = new Set<string>()
  const pageAttended = (): boolean => doc.visibilityState === 'visible' && doc.hasFocus()

  const applyMark = (): void => {
    const wanted = markTitle(doc.title, marked.size > 0)
    if (wanted !== doc.title) doc.title = wanted
  }

  const notify = (notice: SessionNotice): void => {
    const Notice = env.Notification
    if (Notice === undefined || !desktopNoticesOn(env.storage, Notice.permission)) return
    const row = sessions.getSnapshot().byId[notice.sessionId]
    // The tag dedupes across tabs and lets a session replace its own notice.
    const shown = new Notice(noticeTitle(row?.title, options.untitled), {
      body: options.label(notice.event),
      tag: `dshc:${notice.sessionId}`,
    })
    shown.addEventListener('click', () => {
      env.window.focus()
      options.open(notice.sessionId)
      shown.close()
    })
  }

  const update = (): void => {
    const screen = options.onScreen()
    const attended = pageAttended() ? screen : undefined
    const byId = sessions.getSnapshot().byId
    const notices = tracker.next(
      status.getSnapshot(),
      id => byId[id] !== undefined && byId[id]?.parentSessionId === undefined,
      attended,
    )
    for (const notice of notices) {
      marked.add(notice.sessionId)
      notify(notice)
    }
    if (attended !== undefined) marked.delete(attended)
    applyMark()
  }

  const onAttention = (): void => {
    if (pageAttended()) marked.clear()
    update()
  }

  // The Host rewrites the title on each session switch; put the mark back.
  // Writing the marked title fires once more and then matches, so this settles.
  const titleWatch = new env.MutationObserver(() => {
    if (marked.size > 0 && !doc.title.startsWith(TITLE_MARK)) applyMark()
  })
  titleWatch.observe(doc.head, { childList: true, subtree: true, characterData: true })

  update()
  const dropStatus = status.subscribe(update)
  const dropSessions = sessions.subscribe(update)
  env.window.addEventListener('focus', onAttention)
  env.window.addEventListener('blur', onAttention)
  doc.addEventListener('visibilitychange', onAttention)
  return () => {
    dropStatus()
    dropSessions()
    env.window.removeEventListener('focus', onAttention)
    env.window.removeEventListener('blur', onAttention)
    doc.removeEventListener('visibilitychange', onAttention)
    titleWatch.disconnect()
    marked.clear()
    applyMark()
  }
}

/** Notice clicks reach the page two ways: a push opens `/?dshc-open=<id>`,
 *  and the worker posts `{ dshcOpen }` to a page that is already open. */
export function watchOpenRequests(
  open: (sessionId: string) => void,
  location: Pick<Location, 'href'>,
  history: Pick<History, 'replaceState' | 'state'>,
  container: Pick<ServiceWorkerContainer, 'addEventListener' | 'removeEventListener'> | undefined,
): () => void {
  const url = new URL(location.href)
  const requested = url.searchParams.get(OPEN_SESSION_PARAM)
  if (requested !== null) {
    url.searchParams.delete(OPEN_SESSION_PARAM)
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`)
    if (requested !== '') open(requested)
  }
  if (container === undefined) return () => {}
  const onMessage = (event: Event): void => {
    const data = (event as MessageEvent<unknown>).data
    if (typeof data !== 'object' || data === null) return
    const id = (data as { dshcOpen?: unknown }).dshcOpen
    if (typeof id === 'string' && id !== '') open(id)
  }
  container.addEventListener('message', onMessage)
  return () => { container.removeEventListener('message', onMessage) }
}
