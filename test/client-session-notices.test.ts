// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  NoticeTracker,
  TITLE_MARK,
  markTitle,
  watchTabMark,
  type TabMarkEnvironment,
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

describe('title mark', () => {
  it('adds and removes the mark without doubling it', () => {
    expect(markTitle('DSH', true)).toBe(`${TITLE_MARK}DSH`)
    expect(markTitle(`${TITLE_MARK}DSH`, true)).toBe(`${TITLE_MARK}DSH`)
    expect(markTitle(`${TITLE_MARK}DSH`, false)).toBe('DSH')
  })
})

function harness(options: { ready?: boolean; initial?: Record<string, NoticeStatusRow> } = {}) {
  let statusSnapshot: ReadonlyMap<string, NoticeStatusRow> = table(options.initial ?? { a: row({ running: true }), b: idle })
  let listSnapshot = { byId: { a: {}, b: {}, sub: { parentSessionId: 'a' } } as Record<string, { parentSessionId?: string } | undefined> }
  const statusListeners = new Set<() => void>()
  let ready = options.ready ?? true
  const readyListeners = new Set<() => void>()
  let visible = false
  let focused = false
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden')
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
  const env: TabMarkEnvironment = {
    document,
    window: { addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) },
    MutationObserver,
  }
  let screen: string | undefined = 'b'
  document.title = 'DSH'
  const stop = watchTabMark({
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
    env,
  })
  return {
    stop,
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

describe('watchTabMark', () => {
  const marked = `${TITLE_MARK}DSH`
  afterEach(() => { vi.restoreAllMocks() })

  it('marks the hidden tab when a session finishes', () => {
    const h = harness()
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(document.title).toBe(marked)
    h.stop()
    expect(document.title).toBe('DSH')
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

  it('marks a focused page for a session that is not on screen', () => {
    const h = harness()
    h.attend(true)
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(document.title).toBe(marked)
    h.stop()
  })

  it('does not mark for the session the owner is watching', () => {
    const h = harness()
    h.setScreen('a')
    h.attend(true)
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(document.title).toBe('DSH')
    h.stop()
  })

  it('takes the baseline when the reading records arrive, not before', () => {
    // Page load: rows from the session list first, reading records later.
    // `a` even ends a turn in between; the baseline still holds it as old.
    const h = harness({ ready: false, initial: { a: row({ running: true }), b: idle } })
    h.push({ a: row({ running: false }), b: idle })
    h.setReady(true, { a: row({ completionUnread: true }), b: row({ completionUnread: true, completionFailed: true }) })
    expect(document.title).toBe('DSH')
    h.stop()
  })

  it('stays quiet about old turns after a reconnect, but marks an ask that opened meanwhile', () => {
    const h = harness({ initial: { a: row({ running: true }), b: idle } })
    h.setReady(false)
    h.push({ a: idle, b: idle })
    h.setReady(true, { a: row({ completionUnread: true }), b: idle })
    expect(document.title).toBe('DSH')
    h.push({ a: row({ completionUnread: true }), b: row({ pendingInteraction: { key: 'k', kind: 'approval' } }) })
    expect(document.title).toBe(marked)
    h.stop()
  })

  it('marks a question while the reading records never arrive', () => {
    // A failed reading stream or a viewer without follow access stays not ready.
    const h = harness({ ready: false, initial: { a: idle, b: idle } })
    h.push({ a: row({ pendingInteraction: { key: 'q1', kind: 'question' } }), b: idle })
    expect(document.title).toBe(marked)
    h.stop()
  })

  it('treats a ready flip with unchanged rows as the baseline', () => {
    const h = harness({ ready: false, initial: { a: row({ running: true }), b: idle } })
    h.setReady(true)
    h.push({ a: row({ completionUnread: true }), b: idle })
    expect(document.title).toBe(marked)
    h.stop()
  })

  it('skips subagent sessions', () => {
    const h = harness()
    h.push({ a: row({ running: true }), b: idle, sub: row({ running: true }) })
    h.push({ a: row({ running: true }), b: idle, sub: row({ completionUnread: true }) })
    expect(document.title).toBe('DSH')
    h.stop()
  })
})
