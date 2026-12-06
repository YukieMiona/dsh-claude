import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PushPayload } from '../src/notices/contract.ts'
import { pushBody, pushTitle, SessionNotices, turnEndNotice, type NoticeSession } from '../src/notices/session-notices.ts'

const DELAY = 60_000
const top: NoticeSession = { id: 'ses_top', header: {} }
const child: NoticeSession = { id: 'ses_child', header: { origin: 'subagent' } }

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
    ['max-tokens', 'finished'],
    ['blocked', 'finished'],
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

  it('uses fixed event lines and only a cleaned tool name', () => {
    expect(pushBody('finished')).toBe('Finished')
    expect(pushBody('failed')).toBe('Failed')
    expect(pushBody('question')).toBe('Asks a question')
    expect(pushBody('permission', 'Bash')).toBe('Needs permission: Bash')
    expect(pushBody('permission', 'mcp__x__y <b>')).toBe('Needs permission: mcp__x__yb')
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

  it('never pushes for a subagent child session', async () => {
    const n = notices()
    n.onSessionEvent(child, turnEnd('completed'))
    expect(n.schedule(child, 'permission', 'Bash')).toBeUndefined()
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
    n.schedule(top, 'permission', 'Bash')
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

  describe('approval and question wrappers', () => {
    const agent = { id: 'ses_top', session: top }

    it('pushes a permission still open after the delay and settles on the answer', async () => {
      const n = notices()
      let answer!: (value: 'allowed-once') => void
      const approval = { request: vi.fn(() => new Promise<'allowed-once'>(resolve => { answer = resolve })) }
      const wrapped = n.wrapApproval(approval as never)
      const request = { agent, toolName: 'Bash', reason: 'run rm -rf build', signal: new AbortController().signal }
      const outcome = wrapped.request(request as never)
      expect(approval.request).toHaveBeenCalledWith(request)
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([{ title: 'Fix the build', body: 'Needs permission: Bash', session: 'ses_top', event: 'permission' }])
      answer('allowed-once')
      expect(await outcome).toBe('allowed-once')
    })

    it('sends nothing when the permission is answered within the delay', async () => {
      const n = notices()
      const approval = { request: vi.fn(async () => 'rejected' as const) }
      await n.wrapApproval(approval as never).request({ agent, toolName: 'Bash' } as never)
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([])
      expect(n.pendingCount()).toBe(0)
    })

    it('an answer does not cancel a newer event of the same session', async () => {
      const n = notices()
      let answer!: () => void
      const approval = { request: () => new Promise<'allowed-once'>(resolve => { answer = () => resolve('allowed-once') }) }
      const outcome = n.wrapApproval(approval as never).request({ agent, toolName: 'Bash' } as never)
      n.onSessionEvent(top, turnEnd('completed'))
      answer()
      await outcome
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent.map(p => p.event)).toEqual(['finished'])
    })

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

    it('cancels a question when it is withdrawn', async () => {
      const n = notices()
      const questions = { ask: vi.fn(async () => { throw new Error('aborted') }) }
      await expect(n.wrapQuestions(questions as never).ask({ agent, questions: [] } as never)).rejects.toThrow('aborted')
      await vi.advanceTimersByTimeAsync(DELAY)
      expect(sent).toEqual([])
    })
  })
})
