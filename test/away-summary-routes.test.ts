import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { AWAY_RECAP_MIN_MS, CLAUDE_RECAP_PATH, RECAP_RECORD_TYPE } from '../src/constants.ts'
import { registerClaudeRecapRoute, type ClaudeRecapAccess } from '../src/away-summary-routes.ts'

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>

const NOW = 10_000_000

function context(): Context & { handler: Handler } {
  const target = { handler: async () => {} } as { handler: Handler }
  return Object.assign(target, {
    effect: (register: () => unknown) => {
      const route = register() as { handler: Handler }
      target.handler = route.handler
    },
    webServer: {
      register: (route: { kind: string; path: string; handler: Handler }) => {
        expect(route).toMatchObject({ kind: 'exact', path: CLAUDE_RECAP_PATH })
        return route
      },
    },
  }) as unknown as Context & { handler: Handler }
}

function request(body: unknown): IncomingMessage {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const stream = Readable.from([Buffer.from(text)])
  return {
    method: 'POST',
    headers: { host: 'localhost:56454', 'content-length': String(Buffer.byteLength(text)) },
    socket: { remoteAddress: '::1' },
    on() { return this },
    [Symbol.asyncIterator]: () => stream[Symbol.asyncIterator](),
  } as unknown as IncomingMessage
}

function response(): ServerResponse & { statusCode: number; body: string } {
  return {
    statusCode: 0,
    body: '',
    headersSent: false,
    writableEnded: false,
    on() { return this },
    flushHeaders() {},
    write(chunk: string) { this.body += chunk; return true },
    writeHead(status: number) { this.statusCode = status; this.headersSent = true; return this },
    end(body?: string) { this.writableEnded = true; if (body !== undefined) this.body += body },
  } as unknown as ServerResponse & { statusCode: number; body: string }
}

async function post(handler: Handler, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = response()
  await handler(request(body), res)
  return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> }
}

function ev(type: string, seq: number, time: number, data: unknown = {}): SessionEvent {
  return { type, seq, time, data } as unknown as SessionEvent
}

/** The owner left at NOW - 6 min; Claude answered after that. */
function log(): SessionEvent[] {
  const left = NOW - 6 * 60_000
  return [
    ev('user/message', 1, left - 60_000, { role: 'user', content: [{ type: 'text', text: 'run the tests' }], source: { kind: 'user' } }),
    ev('assistant/message', 2, left - 30_000, { message: { role: 'assistant', content: [{ type: 'text', text: 'starting' }] } }),
    ev('assistant/message', 3, left + 60_000, { message: { role: 'assistant', content: [{ type: 'text', text: 'All 12 tests pass.' }] } }),
    ev('turn/end', 4, left + 61_000, { turn: 1, reason: 'completed' }),
  ]
}

function harness(overrides: Partial<ClaudeRecapAccess> = {}) {
  const events = log()
  const records: { type: string; data: Record<string, unknown> }[] = []
  const summarize = vi.fn(async (_context: string) => '测试全部通过。等你审阅。')
  const access: ClaudeRecapAccess = {
    eventsFor: sessionId => sessionId === 's1' ? events : undefined,
    enabled: () => true,
    writerFor: () => (type, data) => {
      records.push({ type, data: data as Record<string, unknown> })
      events.push(ev(type, events.length + 1, NOW, data))
      return events.length
    },
    summarize,
    now: () => NOW,
    ...overrides,
  }
  const ctx = context()
  const route = registerClaudeRecapRoute(ctx, access)
  return { handler: ctx.handler, route, records, summarize, events }
}

const AWAY = 6 * 60_000

describe('POST recap', () => {
  it('writes one recap record over the output since the owner left', async () => {
    const { handler, route, records, summarize } = harness()
    expect(await post(handler, { sessionId: 's1', awayMs: AWAY })).toEqual({ status: 200, body: { recap: 'started' } })
    await route.settled('s1')
    expect(summarize).toHaveBeenCalledTimes(1)
    expect(summarize.mock.calls[0]![0]).toContain('All 12 tests pass.')
    expect(summarize.mock.calls[0]![0]).toContain('run the tests')
    expect(summarize.mock.calls[0]![0]).not.toContain('starting')
    expect(records).toEqual([{ type: RECAP_RECORD_TYPE, data: { text: '测试全部通过。等你审阅。', fromSeq: 3, toSeq: 3, at: NOW } }])
  })

  it('skips when only a turn end or an empty answer came after the owner left', async () => {
    const left = NOW - AWAY
    const quiet = [
      ev('user/message', 1, left - 60_000, { role: 'user', content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }),
      ev('assistant/message', 2, left - 30_000, { message: { role: 'assistant', content: [{ type: 'text', text: 'working' }] } }),
      ev('assistant/message', 3, left + 30_000, { message: { role: 'assistant', content: [] } }),
      ev('turn/end', 4, left + 60_000, { turn: 1, reason: 'completed' }),
    ]
    const { handler, summarize } = harness({ eventsFor: () => quiet })
    expect((await post(handler, { sessionId: 's1', awayMs: AWAY })).body).toEqual({ recap: 'skipped', reason: 'no-output' })
    expect(summarize).not.toHaveBeenCalled()
  })

  it('skips with no model call when the setting is off', async () => {
    const { handler, summarize, records } = harness({ enabled: () => false })
    expect(await post(handler, { sessionId: 's1', awayMs: AWAY })).toEqual({ status: 200, body: { recap: 'skipped', reason: 'off' } })
    expect(summarize).not.toHaveBeenCalled()
    expect(records).toEqual([])
  })

  it('answers 404 for a session the plugin does not own', async () => {
    const { handler, summarize } = harness()
    expect((await post(handler, { sessionId: 'other', awayMs: AWAY })).status).toBe(404)
    expect(summarize).not.toHaveBeenCalled()
  })

  it('skips an absence shorter than 5 minutes', async () => {
    const { handler, summarize } = harness()
    expect(await post(handler, { sessionId: 's1', awayMs: AWAY_RECAP_MIN_MS - 1 })).toEqual({ status: 200, body: { recap: 'skipped', reason: 'short' } })
    expect(summarize).not.toHaveBeenCalled()
  })

  it('skips when nothing new was written while the owner was away', async () => {
    // The owner left 6 min before NOW + 1 h: every output is older.
    const quiet = harness({ now: () => NOW + 60 * 60_000 })
    expect(await post(quiet.handler, { sessionId: 's1', awayMs: AWAY })).toEqual({ status: 200, body: { recap: 'skipped', reason: 'no-output' } })
    expect(quiet.summarize).not.toHaveBeenCalled()
  })

  it('skips output a recap already covers, so a second tab does not pay twice', async () => {
    const { handler, route, summarize } = harness()
    await post(handler, { sessionId: 's1', awayMs: AWAY })
    await route.settled('s1')
    expect(await post(handler, { sessionId: 's1', awayMs: AWAY })).toEqual({ status: 200, body: { recap: 'skipped', reason: 'covered' } })
    expect(summarize).toHaveBeenCalledTimes(1)
  })

  it('joins a recap already running for the session', async () => {
    let release!: (text: string) => void
    const summarize = vi.fn(() => new Promise<string>(resolve => { release = resolve }))
    const { handler, route, records } = harness({ summarize })
    const [first, second] = await Promise.all([
      post(handler, { sessionId: 's1', awayMs: AWAY }),
      post(handler, { sessionId: 's1', awayMs: AWAY }),
    ])
    expect([first.body.recap, second.body.recap].sort()).toEqual(['running', 'started'])
    release('Done.')
    await route.settled('s1')
    expect(summarize).toHaveBeenCalledTimes(1)
    expect(records).toHaveLength(1)
  })

  it('writes nothing when the model call fails or replies blank', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing = harness({ summarize: vi.fn(async () => { throw new Error('boom') }) })
    expect((await post(failing.handler, { sessionId: 's1', awayMs: AWAY })).body.recap).toBe('started')
    await failing.route.settled('s1')
    expect(failing.records).toEqual([])
    const blank = harness({ summarize: vi.fn(async () => '   ') })
    await post(blank.handler, { sessionId: 's1', awayMs: AWAY })
    await blank.route.settled('s1')
    expect(blank.records).toEqual([])
    warn.mockRestore()
  })

  it('does not call the model when the Host cannot store the record', async () => {
    const { handler, summarize } = harness({ writerFor: () => undefined })
    expect(await post(handler, { sessionId: 's1', awayMs: AWAY })).toEqual({ status: 200, body: { recap: 'skipped', reason: 'no-writer' } })
    expect(summarize).not.toHaveBeenCalled()
  })

  it('rejects a bad body', async () => {
    const { handler } = harness()
    expect((await post(handler, { sessionId: 's1', awayMs: -1 })).status).toBe(400)
    expect((await post(handler, { sessionId: 's1' })).status).toBe(400)
    expect((await post(handler, { sessionId: '', awayMs: AWAY })).status).toBe(400)
    expect((await post(handler, '{not json')).status).toBe(400)
    expect((await post(handler, { sessionId: 's1', awayMs: AWAY, pad: 'x'.repeat(5_000) })).status).toBe(400)
  })
})
