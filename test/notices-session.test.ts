import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PushPayload } from '../src/notices/contract.ts'
import { pushBody, pushTitle, SessionNotices, turnEndNotice, type NoticeSession } from '../src/notices/session-notices.ts'

const DELAY = 60_000
const top: NoticeSession = { id: 'ses_top', header: {} }
const child: NoticeSession = { id: 'ses_child', header: { origin: 'subagent' } }
const side: NoticeSession = { id: 'ses_side', header: { origin: 'side', parentSession: 'ses_top' } }

let sent: PushPayload[]
let devices: boolean
let title: string | undefined

function notices(): SessionNotices {
  return new SessionNotices({
    delayMs: () => DELAY,
    hasDevices: () => devices,
    send: async payload => { sent.push(payload) },
    titleOf: () => title,
    warn: vi.fn(),
  })
}

const turnEnd = (kind: string) => ({ type: 'turn/end', data: { turn: 1, reason: { kind } } })
const asked = (id: string, toolName = 'Bash') => ({ type: 'approval/asked', data: { id, toolName } })
const decided = (id: string) => ({ type: 'approval/decided', data: { id, outcome: 'allowed-once' } })

beforeEach(() => {
  vi.useFakeTimers()
  sent = []
  devices = true
  title = 'Fix the build'
})
afterEach(() => { vi.useRealTimers() })

describe('turn end mapping', () => {
  it.each([
    ['completed', 'finished'],
    ['max-tokens', 'failed'],
    ['blocked', 'failed'],
    ['error', 'failed'],
    ['aborted', undefined],
    ['interrupted', undefined],
    ['forked', undefined],
  ])('%s -> %s', (kind, notice) => {
    expect(turnEndNotice({ kind })).toBe(notice)
  })
})

describe('push text', () => {
  it('cuts the title to 120 code points and falls back to Claude Code', () => {
    expect(pushTitle('x'.repeat(200))).toHaveLength(120)
    expect(Array.from(pushTitle('😀'.repeat(130)))).toHaveLength(120)
    expect(pushTitle('  ')).toBe('Claude Code')
    expect(pushTitle(undefined)).toBe('Claude Code')
  })

  it('uses fixed event lines', () => {
    expect(pushBody('finished')).toBe('Finished')
    expect(pushBody('failed')).toBe('Failed')
    expect(pushBody('question')).toBe('Asks a question')
    expect(pushBody('permission')).toBe('Needs permission')
  })
})

describe('SessionNotices', () => {
  it('pushes a finished turn after the delay, with title and session', async () => {
    const n = notices()
    n.onSessionEvent(top, turnEnd('completed'))
    await vi.advanceTimersByTimeAsync(DELAY - 1)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(sent).toEqual([{ title: 'Fix the build', body: 'Finished', session: 'ses_top', event: 'finished' }])
  })

  it('reads the title when the push fires, not when it is scheduled', async () => {
    const n = notices()
    title = undefined
    n.onSessionEvent(top, turnEnd('error'))
    title = 'Renamed'
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(sent).toEqual([{ title: 'Renamed', body: 'Failed', session: 'ses_top', event: 'failed' }])
  })

  it('cancels when the session starts a new turn', async () => {
    const n = notices()
    n.onSessionEvent(top, turnEnd('completed'))
    n.onSessionEvent(top, { type: 'turn/start', data: { turn: 2 } })
    await vi.advanceTimersByTimeAsync(DELAY * 2)
    expect(sent).toEqual([])
    expect(n.pendingCount()).toBe(0)
  })

  it('sends nothing for an aborted turn and drops what was pending', async () => {
    const n = notices()
    n.onSessionEvent(top, turnEnd('completed'))
    n.onSessionEvent(top, turnEnd('aborted'))
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(sent).toEqual([])
  })

  it.each([['subagent', child], ['side conversation', side]])('never pushes for a %s', async (_name, session) => {
    const n = notices()
    n.onSessionEvent(session, turnEnd('completed'))
    n.onSessionEvent(session, asked('a1'))
    expect(n.schedule(session, 'permission')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(sent).toEqual([])
  })

  it('schedules nothing while no device is subscribed', () => {
    devices = false
    const n = notices()
    n.onSessionEvent(top, turnEnd('completed'))
    expect(n.pendingCount()).toBe(0)
  })

  it('lets a newer event replace the pending one', async () => {
    const n = notices()
    n.schedule(top, 'permission')
    await vi.advanceTimersByTimeAsync(DELAY / 2)
    n.onSessionEvent(top, turnEnd('completed'))
    // The replaced timer is cleared, not left to fire into a token check.
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(sent.map(p => p.event)).toEqual(['finished'])
  })

  it('keeps sessions apart', async () => {
    const n = notices()
    n.onSessionEvent(top, turnEnd('completed'))
    n.onSessionEvent({ id: 'ses_other' }, turnEnd('completed'))
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(sent.map(p => p.session).sort()).toEqual(['ses_other', 'ses_top'])
  })

  it('unrefs its timers and clears them on dispose', async () => {
    const n = notices()
    const unref = vi.fn()
    const real = globalThis.setTimeout
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number) => {
      const timer = real(fn, ms)
      return Object.assign(timer, { unref })
    }) as typeof setTimeout)
    n.onSessionEvent(top, turnEnd('completed'))
    spy.mockRestore()
    expect(unref).toHaveBeenCalledOnce()
    n.dispose()
    expect(n.pendingCount()).toBe(0)
    n.onSessionEvent(top, turnEnd('completed'))
    await vi.advanceTimersByTimeAsync(DELAY)
    expect(sent).toEqual([])
  })

  describe('approval events', () => {
    const toolName = 'mcp__acme_crm__export'

    it('pushes a permission still open after the delay, without the tool name', async () => {
      const n = notices()
      n.onSessionEvent(top, asked('a1', toolName))
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([{ title: 'Fix the build', body: 'Needs permission', session: 'ses_top', event: 'permission' }])
      expect(JSON.stringify(sent)).not.toContain('acme')
    })

    it('sends nothing when the permission is decided within the delay', async () => {
      const n = notices()
      n.onSessionEvent(top, asked('a1', toolName))
      n.onSessionEvent(top, decided('a1'))
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([])
      expect(n.pendingCount()).toBe(0)
    })

    it('a decision does not cancel a newer event of the same session', async () => {
      const n = notices()
      n.onSessionEvent(top, asked('a1'))
      n.onSessionEvent(top, turnEnd('completed'))
      n.onSessionEvent(top, decided('a1'))
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent.map(p => p.event)).toEqual(['finished'])
    })

    it('keeps the push for an older ask still open when the newer one is decided', async () => {
      const n = notices()
      n.onSessionEvent(top, asked('old'))
      await vi.advanceTimersByTimeAsync(DELAY / 2)
      n.onSessionEvent(top, asked('new'))
      n.onSessionEvent(top, decided('new'))
      // The older ask goes when it would have gone on its own.
      await vi.advanceTimersByTimeAsync(DELAY / 2 - 1)
      expect(sent).toEqual([])
      await vi.advanceTimersByTimeAsync(1)
      expect(sent.map(p => p.event)).toEqual(['permission'])
    })

    it('does not push an older ask a second time when a newer one is decided', async () => {
      const n = notices()
      n.onSessionEvent(top, asked('old'))
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toHaveLength(1)
      n.onSessionEvent(top, asked('new'))
      await vi.advanceTimersByTimeAsync(DELAY / 2)
      n.onSessionEvent(top, decided('new'))
      await vi.advanceTimersByTimeAsync(DELAY * 2)
      expect(sent).toHaveLength(1)
    })

    it('keeps the newer ask\'s push when the older one is decided', async () => {
      const n = notices()
      n.onSessionEvent(top, asked('old'))
      n.onSessionEvent(top, asked('new'))
      n.onSessionEvent(top, decided('old'))
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent.map(p => p.event)).toEqual(['permission'])
      n.onSessionEvent(top, decided('new'))
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toHaveLength(1)
    })
  })

  describe('question wrapper', () => {
    const agent = { id: 'ses_top', session: top }

    it('pushes a question without its text, and an approval-card question as a permission', async () => {
      const n = notices()
      const pending = new Promise<never>(() => {})
      const questions = { ask: vi.fn(() => pending) }
      const wrapped = n.wrapQuestions(questions as never)
      void wrapped.ask({ agent, questions: [{ id: 'q', question: 'Which secret file?', options: [] }] } as never)
      await vi.advanceTimersByTimeAsync(DELAY)
      void wrapped.ask({ agent, questions: [{ id: 'permission', question: 'Run it?', intent: { kind: 'approval' } }] } as never)
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([
        { title: 'Fix the build', body: 'Asks a question', session: 'ses_top', event: 'question' },
        { title: 'Fix the build', body: 'Needs permission', session: 'ses_top', event: 'permission' },
      ])
      expect(JSON.stringify(sent)).not.toContain('secret')
    })

    it('keeps the push for an older question when a newer one is answered', async () => {
      const n = notices()
      const wrapped = n.wrapQuestions({ ask: () => new Promise<never>(() => {}) } as never)
      void wrapped.ask({ agent, questions: [{ id: 'q1', question: 'First?' }] } as never)
      const answered = n.wrapQuestions({ ask: async () => ({ answers: [] }) } as never)
      await answered.ask({ agent, questions: [{ id: 'q2', question: 'Second?' }] } as never)
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent.map(p => p.event)).toEqual(['question'])
    })

    it('cancels a question when it is withdrawn', async () => {
      const n = notices()
      const questions = { ask: vi.fn(async () => { throw new Error('aborted') }) }
      await expect(n.wrapQuestions(questions as never).ask({ agent, questions: [] } as never)).rejects.toThrow('aborted')
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([])
    })
  })
})
