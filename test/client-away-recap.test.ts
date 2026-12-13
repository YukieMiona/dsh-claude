// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AWAY_RECAP_MIN_MS } from '../src/constants.ts'
import {
  AwayTracker,
  awayRecapOn,
  setAwayRecapSetting,
  watchAwayRecap,
  type AwayRecapEnvironment,
} from '../src/client/away-recap.ts'

const topLevel = (id: string): boolean => id !== 'child'

describe('AwayTracker', () => {
  it('asks for a recap only after an absence of 5 minutes or more', () => {
    const tracker = new AwayTracker()
    expect(tracker.next('a', 0, topLevel)).toEqual([])
    expect(tracker.next(undefined, 1_000, topLevel)).toEqual([])
    expect(tracker.next('a', 1_000 + AWAY_RECAP_MIN_MS - 1, topLevel)).toEqual([])
    expect(tracker.next(undefined, 2_000_000, topLevel)).toEqual([])
    expect(tracker.next('a', 2_000_000 + AWAY_RECAP_MIN_MS, topLevel)).toEqual([{ sessionId: 'a', awayMs: AWAY_RECAP_MIN_MS }])
  })

  it('counts a session switch as away, for the session left only', () => {
    const tracker = new AwayTracker()
    tracker.next('a', 0, topLevel)
    expect(tracker.next('b', 10, topLevel)).toEqual([])
    expect(tracker.next('a', 10 + 6 * 60_000, topLevel)).toEqual([{ sessionId: 'a', awayMs: 6 * 60_000 }])
  })

  it('asks once per return', () => {
    const tracker = new AwayTracker()
    tracker.next('a', 0, topLevel)
    tracker.next(undefined, 0, topLevel)
    expect(tracker.next('a', AWAY_RECAP_MIN_MS, topLevel)).toHaveLength(1)
    expect(tracker.next('a', AWAY_RECAP_MIN_MS * 3, topLevel)).toEqual([])
  })

  it('never asks for a child session', () => {
    const tracker = new AwayTracker()
    tracker.next('child', 0, topLevel)
    tracker.next(undefined, 0, topLevel)
    expect(tracker.next('child', AWAY_RECAP_MIN_MS * 2, topLevel)).toEqual([])
  })
})

describe('watchAwayRecap', () => {
  afterEach(() => { vi.restoreAllMocks(); setAwayRecapSetting([]) })

  function harness() {
    let visible = true
    let focused = true
    let now = 0
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden')
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused)
    const env: AwayRecapEnvironment = {
      document,
      window: { addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) },
    }
    let screen: string | undefined = 'a'
    const listeners = new Set<() => void>()
    const sent: { sessionId: string; awayMs: number }[] = []
    const stop = watchAwayRecap({
      sessions: {
        getSnapshot: () => ({ byId: { a: {}, b: {}, child: { parentSessionId: 'a' } } }),
        subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
      },
      onScreen: () => screen,
      env,
      now: () => now,
      send: (sessionId, awayMs) => { sent.push({ sessionId, awayMs }) },
    })
    return {
      sent,
      stop,
      at(ms: number) { now = ms },
      hide() { visible = false; document.dispatchEvent(new Event('visibilitychange')) },
      show() { visible = true; document.dispatchEvent(new Event('visibilitychange')) },
      blur() { focused = false; window.dispatchEvent(new Event('blur')) },
      focus() { focused = true; window.dispatchEvent(new Event('focus')) },
      switchTo(id: string) { screen = id; for (const listener of listeners) listener() },
    }
  }

  it('does not ask after 299999 ms hidden', () => {
    const page = harness()
    page.at(1_000); page.hide()
    page.at(1_000 + AWAY_RECAP_MIN_MS - 1); page.show()
    expect(page.sent).toEqual([])
    page.stop()
  })

  it('asks once after 300000 ms hidden', () => {
    const page = harness()
    page.at(1_000); page.hide()
    page.at(1_000 + AWAY_RECAP_MIN_MS); page.show()
    expect(page.sent).toEqual([{ sessionId: 'a', awayMs: AWAY_RECAP_MIN_MS }])
    page.blur(); page.focus()
    expect(page.sent).toHaveLength(1)
    page.stop()
  })

  it('counts a blur without a hide as away', () => {
    const page = harness()
    page.blur()
    page.at(AWAY_RECAP_MIN_MS * 2); page.focus()
    expect(page.sent).toEqual([{ sessionId: 'a', awayMs: AWAY_RECAP_MIN_MS * 2 }])
    page.stop()
  })

  it('counts another session on screen as away', () => {
    const page = harness()
    page.switchTo('b')
    page.at(6 * 60_000); page.switchTo('a')
    expect(page.sent).toEqual([{ sessionId: 'a', awayMs: 6 * 60_000 }])
    page.stop()
  })

  it('sends nothing while the setting is off', () => {
    setAwayRecapSetting([{ key: 'awaySummary', value: 'off' }])
    expect(awayRecapOn()).toBe(false)
    const page = harness()
    page.hide()
    page.at(AWAY_RECAP_MIN_MS); page.show()
    expect(page.sent).toEqual([])
    page.stop()
    setAwayRecapSetting([{ key: 'awaySummary', value: 'on' }])
    expect(awayRecapOn()).toBe(true)
  })

  it('stops listening when disposed', () => {
    const page = harness()
    page.stop()
    page.hide()
    page.at(AWAY_RECAP_MIN_MS); page.show()
    expect(page.sent).toEqual([])
  })
})
