// Title mark and desktop notice adapted from oh-my-claude 1.7.2 (MIT, copyright 2026 lcestou).
import { CLAUDE_PUSH_WORKER_SCOPE, OPEN_SESSION_PARAM, PUSH_TITLE_MAX, type SessionNoticeEvent } from '../notices/contract.ts'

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
  /** True once the Host reading baseline of the current connection has arrived;
   *  false before it and again while reconnecting. */
  readonly readingReady: {
    getSnapshot(): boolean
    subscribe(listener: () => void): () => void
  }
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
  /** Seen running since the last turn end was counted: the next unread idle
   *  snapshot is a real turn end, not a hand-made "mark unread". */
  armed: boolean
  pendingKey: string | undefined
}

export function pendingEvent(kind: string): SessionNoticeEvent {
  return kind === 'approval' ? 'permission' : 'question'
}

/**
 * Turns status snapshots into "newly finished / failed / waiting" events.
 *
 * `completionUnread` stays true across later turns until the owner reads the
 * session, it also turns true on a manual "mark unread", and the reading record
 * and the running flag arrive in either order. So a turn end counts once per
 * run: armed while running, fired on the first idle snapshot that is unread.
 */
export class NoticeTracker {
  private seen: Map<string, Seen> | undefined

  /**
   * @param attended - the session the owner is looking at now (page visible, focused, on screen).
   * @param baseline - the reading records are not in yet, or just arrived on
   *  a new connection: record turn ends without notices. Pending asks do not
   *  depend on reading records, so they still notify.
   */
  next(
    table: ReadonlyMap<string, NoticeStatusRow>,
    isTopLevel: (id: string) => boolean,
    attended: string | undefined,
    baseline = false,
  ): SessionNotice[] {
    const before = this.seen ?? new Map<string, Seen>()
    const after = new Map<string, Seen>()
    const notices: SessionNotice[] = []
    for (const [id, row] of table) {
      if (!isTopLevel(id)) continue
      const prior = before.get(id)
      const pendingKey = row.pendingInteraction?.key
      // A session seen for the first time (all of them at load) is a baseline.
      const quiet = prior === undefined || id === attended
      let armed = prior?.armed ?? false
      if (row.running === true) armed = true
      // A baseline cannot tell an old unread turn from a new one: start unarmed.
      else if (baseline || id === attended) armed = false
      else if (armed && row.completionUnread) {
        armed = false
        if (!quiet && !baseline) notices.push({ sessionId: id, event: row.completionFailed ? 'failed' : 'finished' })
      }
      if (row.pendingInteraction !== undefined && pendingKey !== prior?.pendingKey && !quiet) {
        notices.push({ sessionId: id, event: pendingEvent(row.pendingInteraction.kind) })
      }
      after.set(id, { armed, pendingKey })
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
  // Opt-in: only a switch the reader turned on sends notices (default off,
  // owner 2026-12-10).
  return stored === 'on' && permission === 'granted'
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
  /** Shows notices where the page constructor throws (Android Chrome). */
  readonly serviceWorker: Pick<ServiceWorkerContainer, 'getRegistration'> | undefined
  readonly MutationObserver: typeof MutationObserver
  /** Reports a notice that failed; the batch goes on. */
  readonly report: (cause: unknown) => void
}

export function browserNoticeEnvironment(): NoticeEnvironment {
  return {
    document,
    window,
    storage: (() => { try { return window.localStorage } catch { return undefined } })(),
    Notification: typeof Notification === 'undefined' ? undefined : Notification,
    serviceWorker: 'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
    MutationObserver,
    report: cause => { console.warn('[dsh-claude] session notice failed', cause) },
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

  // The worker shows the notice where the page constructor throws
  // ('Illegal constructor' on Android Chrome). Without the constructor the
  // page cannot read the permission, so it shows nothing. Its click handler reads
  // `data.session`; it exists only after "add this browser" registered it.
  const notifyByWorker = async (title: string, body: NotificationOptions): Promise<void> => {
    const registration = await env.serviceWorker?.getRegistration(CLAUDE_PUSH_WORKER_SCOPE)
    if (registration === undefined) return
    await registration.showNotification(title, body)
  }

  const notify = (notice: SessionNotice): void => {
    const Notice = env.Notification
    if (Notice === undefined || !desktopNoticesOn(env.storage, Notice.permission)) return
    const row = sessions.getSnapshot().byId[notice.sessionId]
    const title = noticeTitle(row?.title, options.untitled)
    // The tag dedupes across tabs and lets a session replace its own notice.
    const body: NotificationOptions = {
      body: options.label(notice.event),
      tag: `dshc:${notice.sessionId}`,
      data: { session: notice.sessionId },
    }
    let shown: Notification
    try {
      shown = new Notice(title, body)
    } catch {
      notifyByWorker(title, body).catch(env.report)
      return
    }
    shown.addEventListener('click', () => {
      env.window.focus()
      options.open(notice.sessionId)
      shown.close()
    })
  }

  // Before the reading baseline of a connection, completionUnread is empty or
  // stale; the first snapshot after it lands only restates old turns.
  let wasReady = false

  const update = (): void => {
    const screen = options.onScreen()
    const attended = pageAttended() ? screen : undefined
    const byId = sessions.getSnapshot().byId
    const ready = status.readingReady.getSnapshot()
    const notices = tracker.next(
      status.getSnapshot(),
      id => byId[id] !== undefined && byId[id]?.parentSessionId === undefined,
      attended,
      !ready || !wasReady,
    )
    wasReady = ready
    for (const notice of notices) marked.add(notice.sessionId)
    for (const notice of notices) {
      try { notify(notice) } catch (cause) { env.report(cause) }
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
  // Ready can flip without a status change (same rows); follow it so the
  // baseline is never a later snapshot that holds a real event.
  const dropReady = status.readingReady.subscribe(update)
  const dropSessions = sessions.subscribe(update)
  env.window.addEventListener('focus', onAttention)
  env.window.addEventListener('blur', onAttention)
  doc.addEventListener('visibilitychange', onAttention)
  return () => {
    dropStatus()
    dropReady()
    dropSessions()
    env.window.removeEventListener('focus', onAttention)
    env.window.removeEventListener('blur', onAttention)
    doc.removeEventListener('visibilitychange', onAttention)
    titleWatch.disconnect()
    marked.clear()
    applyMark()
  }
}

/** The part of the Host session list an open request reads. */
export interface OpenRequestList {
  getSnapshot(): { readonly byId: Readonly<Record<string, unknown>>; readonly phase?: string }
  subscribe(listener: () => void): () => void
}

/** Open `id` once the session list holds it. The list fills only when the
 *  connection is up (about 33 s after a restart, measured 2026-12-06), so
 *  this waits for the list's ready phase, not for a fixed time: a 15 s cap
 *  gave up first and the Host's own restore showed the previous tab. Once
 *  the list is ready without the row, or after `waitMs`, it warns and stops.
 *  @returns a function that cancels the wait. */
export function openWhenReady(
  list: OpenRequestList,
  id: string,
  open: (id: string) => void,
  warn: (message: string) => void,
  waitMs: number,
  onSettled: () => void = () => {},
): () => void {
  let unsubscribe: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let done = false
  const stop = (): void => {
    if (done) return
    done = true
    unsubscribe?.()
    if (timer !== undefined) clearTimeout(timer)
    onSettled()
  }
  const settle = (): void => {
    if (done) return
    const snapshot = list.getSnapshot()
    if (snapshot.byId[id] !== undefined) {
      stop()
      open(id)
    } else if (snapshot.phase === 'ready') {
      stop()
      warn(`cannot open session ${id}: the session list does not hold it`)
    }
  }
  settle()
  if (done) return stop
  unsubscribe = list.subscribe(settle)
  timer = setTimeout(() => {
    stop()
    warn(`cannot open session ${id}: the session list was not ready after ${String(waitMs / 1000)} s`)
  }, waitMs)
  return stop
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
