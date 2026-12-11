// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NoticeTracker,
  NOTICES_STORAGE_KEY,
  TITLE_MARK,
  desktopNoticesOn,
  markTitle,
  noticeTitle,
  openWhenReady, watchOpenRequests,
  watchSessionNotices,
  type NoticeEnvironment,
  type NoticeStatusRow,
} from '../src/client/session-notices.ts'

const idle: NoticeStatusRow = { running: false, pendingInteraction: undefined, completionUnread: false, completionFailed: false }
const row = (patch: Partial<NoticeStatusRow>): NoticeStatusRow => ({ ...idle, ...patch })
const table = (rows: Record<string, NoticeStatusRow>): ReadonlyMap<string, NoticeStatusRow> => new Map(Object.entries(rows))
const all = (): boolean => true

describe('NoticeTracker', () => {
  it('takes the first snapshot as a baseline', () => {
    const tracker = new NoticeTracker()
    expect(tracker.next(table({
      a: row({ completionUnread: true }),
      b: row({ pendingInteraction: { key: 'k', kind: 'approval' } }),
    }), all, undefined)).toEqual([])
  })

  it('announces a finished, failed and waiting session once', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: row({ running: true }), b: row({ running: true }), c: idle }), all, undefined)
    expect(tracker.next(table({
      a: row({ completionUnread: true }),
      b: row({ completionUnread: true, completionFailed: true }),
      c: row({ pendingInteraction: { key: 'q1', kind: 'plan-review' } }),
    }), all, undefined)).toEqual([
      { sessionId: 'a', event: 'finished' },
      { sessionId: 'b', event: 'failed' },
      { sessionId: 'c', event: 'question' },
    ])
    expect(tracker.next(table({
      a: row({ completionUnread: true }),
      b: row({ completionUnread: true, completionFailed: true }),
      c: row({ pendingInteraction: { key: 'q1', kind: 'plan-review' } }),
    }), all, undefined)).toEqual([])
  })

  it('maps an approval to permission', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: idle }), all, undefined)
    expect(tracker.next(table({ a: row({ running: true, pendingInteraction: { key: 'p', kind: 'approval' } }) }), all, undefined))
      .toEqual([{ sessionId: 'a', event: 'permission' }])
  })

  it('counts a turn end once when the reading record arrives before the running flag drops', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: row({ running: true }) }), all, undefined)
    expect(tracker.next(table({ a: row({ running: true, completionUnread: true }) }), all, undefined)).toEqual([])
    expect(tracker.next(table({ a: row({ completionUnread: true }) }), all, undefined)).toEqual([{ sessionId: 'a', event: 'finished' }])
  })

  it('announces a second turn of a session that is still unread', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: row({ completionUnread: true }) }), all, undefined)
    tracker.next(table({ a: row({ running: true, completionUnread: true }) }), all, undefined)
    expect(tracker.next(table({ a: row({ completionUnread: true }) }), all, undefined)).toEqual([{ sessionId: 'a', event: 'finished' }])
  })

  it('says nothing when a session is marked unread by hand', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: idle }), all, undefined)
    expect(tracker.next(table({ a: row({ completionUnread: true }) }), all, undefined)).toEqual([])
    // Read, then marked unread again: still no turn ended.
    tracker.next(table({ a: idle }), all, undefined)
    expect(tracker.next(table({ a: row({ completionUnread: true, completionFailed: true }) }), all, undefined)).toEqual([])
  })

  it('counts a turn end when the running flag drops before the reading record', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: row({ running: true }) }), all, undefined)
    expect(tracker.next(table({ a: idle }), all, undefined)).toEqual([])
    expect(tracker.next(table({ a: row({ completionUnread: true }) }), all, undefined)).toEqual([{ sessionId: 'a', event: 'finished' }])
  })

  it('stays quiet for the attended session and for subagents', () => {
    const tracker = new NoticeTracker()
    tracker.next(table({ a: row({ running: true }), sub: row({ running: true }) }), all, undefined)
    expect(tracker.next(
      table({ a: row({ completionUnread: true }), sub: row({ completionUnread: true }) }),
      id => id !== 'sub',
      'a',
    )).toEqual([])
    // Leaving the session does not replay the turn the owner already watched end.
    expect(tracker.next(table({ a: row({ completionUnread: true }) }), all, undefined)).toEqual([])
  })
})

describe('title mark and switch', () => {
  it('adds and removes the mark without doubling it', () => {
    expect(markTitle('DSH', true)).toBe(`${TITLE_MARK}DSH`)
    expect(markTitle(`${TITLE_MARK}DSH`, true)).toBe(`${TITLE_MARK}DSH`)
    expect(markTitle(`${TITLE_MARK}DSH`, false)).toBe('DSH')
  })

  it('is off until the reader turns it on, and then only where the browser granted notices', () => {
    // Opt-in since 2026-12-10 (owner): on by default they were more noise than help.
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value) } }
    expect(desktopNoticesOn(storage, 'granted')).toBe(false)
    store.set(NOTICES_STORAGE_KEY, 'on')
    expect(desktopNoticesOn(storage, 'granted')).toBe(true)
    expect(desktopNoticesOn(storage, 'default')).toBe(false)
    store.set(NOTICES_STORAGE_KEY, 'off')
    expect(desktopNoticesOn(storage, 'granted')).toBe(false)
  })

  it('cuts a long title to the push limit', () => {
    expect(noticeTitle('x'.repeat(200), 'u')).toHaveLength(120)
    expect(noticeTitle('  ', 'Untitled')).toBe('Untitled')
  })
})

function harness(options: { ready?: boolean; throws?: boolean; failFirstWorker?: boolean; initial?: Record<string, NoticeStatusRow> } = {}) {
  let statusSnapshot: ReadonlyMap<string, NoticeStatusRow> = table(options.initial ?? { a: row({ running: true }), b: idle })
  let listSnapshot = { byId: { a: { title: 'Fix login' }, b: { title: 'B' }, sub: { parentSessionId: 'a' } } as Record<string, { title?: string; parentSessionId?: string } | undefined> }
  const statusListeners = new Set<() => void>()
  let ready = options.ready ?? true
  const readyListeners = new Set<() => void>()
  const workerShown: Array<{ title: string; options: NotificationOptions }> = []
  const report = vi.fn()
  const shown: Array<{ title: string; options: NotificationOptions; click: () => void; close: ReturnType<typeof vi.fn> }> = []
  class FakeNotification {
    static permission = 'granted'
    close = vi.fn()
    private click: () => void = () => {}
    constructor(title: string, options: NotificationOptions) {
      if (throwing) throw new TypeError('Illegal constructor')
      shown.push({ title, options, click: () => { this.click() }, close: this.close })
    }
    addEventListener(_type: string, listener: () => void): void { this.click = listener }
  }
  const throwing = options.throws ?? false
  let workerCalls = 0
  const getRegistration = vi.fn(async (scope?: string) => {
    workerCalls += 1
    if (options.failFirstWorker === true && workerCalls === 1) throw new Error('worker gone')
    expect(scope).toBe('/plugins/dsh-claude/push/')
    return { showNotification: async (title: string, shownOptions: NotificationOptions) => { workerShown.push({ title, options: shownOptions }) } } as unknown as ServiceWorkerRegistration
  })
  let visible = false
  let focused = false
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden')
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  const focus = vi.fn()
  const open = vi.fn()
  const env: NoticeEnvironment = {
    document,
    window: { addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window), focus },
    // The reader turned notices on: they are opt-in.
    storage: { getItem: (key: string) => key === NOTICES_STORAGE_KEY ? 'on' : null, setItem: () => {} },
    Notification: FakeNotification as unknown as NoticeEnvironment['Notification'],
    serviceWorker: { getRegistration } as unknown as NoticeEnvironment['serviceWorker'],
    MutationObserver,
    report,
  }
  let screen: string | undefined = 'b'
  document.title = 'DSH'
  const stop = watchSessionNotices({
    status: {
      getSnapshot: () => statusSnapshot,
      subscribe: listener => { statusListeners.add(listener); return () => { statusListeners.delete(listener) } },
      readingReady: {
        getSnapshot: () => ready,
        subscribe: listener => { readyListeners.add(listener); return () => { readyListeners.delete(listener) } },
      },
    },
    sessions: { getSnapshot: () => listSnapshot, subscribe: () => () => {} },
    onScreen: () => screen,
    open,
    label: event => `event:${event}`,
    untitled: 'Untitled',
    env,
  })
  return {
    shown, workerShown, report, getRegistration, open, focus, stop,
    push(next: Record<string, NoticeStatusRow>) { statusSnapshot = table(next); for (const listener of statusListeners) listener() },
    /** Like the Host: the reading store sets ready and rows together, the table publishes first. */
    setReady(on: boolean, next?: Record<string, NoticeStatusRow>) {
      ready = on
      if (next !== undefined) { statusSnapshot = table(next); for (const listener of statusListeners) listener() }
      for (const listener of readyListeners) listener()
    },
    attend(on: boolean) { visible = on; focused = on; window.dispatchEvent(new Event(on ? 'focus' : 'blur')) },
    setScreen(id: string | undefined) { screen = id },
    setList(next: typeof listSnapshot) { listSnapshot = next },
  }
}

describe('watchSessionNotices', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('marks the hidden tab and shows a desktop notice that opens the session', () => {
    const h = harness()
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(document.title).toBe(`${TITLE_MARK}DSH`)
    expect(h.shown).toHaveLength(1)
    expect(h.shown[0]?.title).toBe('Fix login')
    expect(h.shown[0]?.options).toMatchObject({ body: 'event:finished', tag: 'dshc:a' })
    h.shown[0]?.click()
    expect(h.focus).toHaveBeenCalled()
    expect(h.open).toHaveBeenCalledWith('a')
    h.stop()
  })

  it('keeps the mark when the Host rewrites the title and clears it on focus', async () => {
    const h = harness()
    h.push({ a: row({ completionUnread: true }), b: idle })
    document.title = 'Other session · DSH'
    await new Promise(resolve => { setTimeout(resolve, 0) })
    expect(document.title).toBe(`${TITLE_MARK}Other session · DSH`)
    h.attend(true)
    expect(document.title).toBe('Other session · DSH')
    h.stop()
  })

  it('notifies a focused page about a session that is not on screen', () => {
    const h = harness()
    h.attend(true)
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(h.shown).toHaveLength(1)
    h.stop()
  })

  it('says nothing for the session the owner is watching', () => {
    const h = harness()
    h.setScreen('a')
    h.attend(true)
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(h.shown).toHaveLength(0)
    expect(document.title).toBe('DSH')
    h.stop()
  })

  it('takes the baseline when the reading records arrive, not before', () => {
    // Page load: rows from the session list first, reading records later.
    // `a` even ends a turn in between; the baseline still holds it as old.
    const h = harness({ ready: false, initial: { a: row({ running: true }), b: idle } })
    h.push({ a: row({ running: false }), b: idle })
    h.setReady(true, { a: row({ completionUnread: true }), b: row({ completionUnread: true, completionFailed: true }) })
    expect(h.shown).toHaveLength(0)
    expect(document.title).toBe('DSH')
    h.stop()
  })

  it('stays quiet after a reconnect even for a session seen running before', () => {
    const h = harness({ initial: { a: row({ running: true }), b: idle } })
    h.setReady(false)
    h.push({ a: idle, b: idle })
    h.setReady(true, { a: row({ completionUnread: true }), b: row({ pendingInteraction: { key: 'k', kind: 'approval' } }) })
    // The old turn end stays quiet; the ask that opened meanwhile does not
    // depend on reading records, so it is told.
    expect(h.shown.map(notice => notice.options.body)).toEqual(['event:permission'])
    // The next real turn end after the baseline still counts.
    h.push({ a: row({ running: true, completionUnread: true }), b: row({ pendingInteraction: { key: 'k', kind: 'approval' } }) })
    h.push({ a: row({ completionUnread: true }), b: row({ pendingInteraction: { key: 'k', kind: 'approval' } }) })
    expect(h.shown.map(notice => notice.options.body)).toEqual(['event:permission', 'event:finished'])
    h.stop()
  })

  it('tells a permission ask while the reading records never arrive', () => {
    // A failed reading stream or a viewer without follow access stays not ready.
    const h = harness({ ready: false, initial: { a: idle, b: idle } })
    h.push({ a: row({ pendingInteraction: { key: 'q1', kind: 'question' } }), b: idle })
    expect(h.shown.map(notice => notice.options.body)).toEqual(['event:question'])
    expect(document.title).toBe(`${TITLE_MARK}DSH`)
    h.stop()
  })

  it('treats a ready flip with unchanged rows as the baseline', () => {
    const h = harness({ ready: false, initial: { a: row({ running: true }), b: idle } })
    h.setReady(true)
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(h.shown).toHaveLength(1)
    h.stop()
  })

  it('shows the notice through the push worker where the page constructor throws', async () => {
    const h = harness({ throws: true })
    h.push({ a: row({ completionUnread: true }), b: idle })
    await vi.waitFor(() => { expect(h.workerShown).toHaveLength(1) })
    expect(h.workerShown[0]).toEqual({ title: 'Fix login', options: { body: 'event:finished', tag: 'dshc:a', data: { session: 'a' } } })
    expect(document.title).toBe(`${TITLE_MARK}DSH`)
    h.stop()
  })

  it('keeps the batch and the tab mark when one notice fails', async () => {
    const h = harness({ throws: true, failFirstWorker: true, initial: { a: row({ running: true }), b: row({ running: true }) } })
    h.push({ a: row({ completionUnread: true }), b: row({ completionUnread: true }) })
    await vi.waitFor(() => { expect(h.report).toHaveBeenCalledTimes(1) })
    await vi.waitFor(() => { expect(h.workerShown.map(notice => notice.title)).toEqual(['B']) })
    expect(document.title).toBe(`${TITLE_MARK}DSH`)
    h.stop()
  })

  it('skips subagent sessions', () => {
    const h = harness()
    h.push({ a: row({ running: true }), b: idle, sub: row({ running: true }) })
    h.push({ a: row({ running: true }), b: idle, sub: row({ completionUnread: true }) })
    expect(h.shown).toHaveLength(0)
    h.stop()
  })
})

describe('watchOpenRequests', () => {
  it('opens the session named in the URL and removes the parameter', () => {
    const open = vi.fn()
    const replaceState = vi.fn()
    watchOpenRequests(open, { href: 'https://dsh.test/?dshc-open=s1&x=1#h' }, { replaceState, state: null }, undefined)
    expect(open).toHaveBeenCalledWith('s1')
    expect(replaceState).toHaveBeenCalledWith(null, '', '/?x=1#h')
  })

  it('opens the session a worker message names', () => {
    const open = vi.fn()
    const target = new EventTarget()
    const stop = watchOpenRequests(open, { href: 'https://dsh.test/' }, { replaceState: vi.fn(), state: null }, target as unknown as ServiceWorkerContainer)
    target.dispatchEvent(Object.assign(new Event('message'), { data: { dshcOpen: 's2' } }))
    target.dispatchEvent(Object.assign(new Event('message'), { data: { other: 1 } }))
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('s2')
    stop()
  })
})

describe('open request wait', () => {
  function fakeList(initial: { byId: Record<string, unknown>; phase?: string }) {
    let snapshot = initial
    const listeners = new Set<() => void>()
    return {
      list: { getSnapshot: () => snapshot, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
      set(next: typeof snapshot) { snapshot = next; for (const listener of [...listeners]) listener() },
      listeners,
    }
  }

  it('waits past 15 s for the list to fill, then opens the session', () => {
    vi.useFakeTimers()
    try {
      const fake = fakeList({ byId: {}, phase: 'pending' })
      const open = vi.fn()
      const warn = vi.fn()
      openWhenReady(fake.list, 's1', open, warn, 120_000)
      vi.advanceTimersByTime(33_000)
      expect(open).not.toHaveBeenCalled()
      fake.set({ byId: { s1: {} }, phase: 'ready' })
      expect(open).toHaveBeenCalledWith('s1')
      expect(warn).not.toHaveBeenCalled()
      expect(fake.listeners.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens at once when listed, warns once when the ready list lacks it, and gives up after the bound', () => {
    vi.useFakeTimers()
    try {
      const open = vi.fn()
      const settled = vi.fn()
      openWhenReady(fakeList({ byId: { s1: {} }, phase: 'ready' }).list, 's1', open, vi.fn(), 120_000, settled)
      expect(open).toHaveBeenCalledWith('s1')
      expect(settled).toHaveBeenCalledTimes(1)
      const warn = vi.fn()
      const missing = fakeList({ byId: {}, phase: 'pending' })
      openWhenReady(missing.list, 'gone', open, warn, 120_000)
      missing.set({ byId: {}, phase: 'ready' })
      expect(warn).toHaveBeenCalledTimes(1)
      const late = vi.fn()
      openWhenReady(fakeList({ byId: {}, phase: 'pending' }).list, 's2', open, late, 120_000)
      vi.advanceTimersByTime(120_000)
      expect(late).toHaveBeenCalledTimes(1)
      expect(open).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
