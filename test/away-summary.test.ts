import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Options as ClaudeOptions, Query } from '@anthropic-ai/claude-agent-sdk'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { RECAP_RECORD_TYPE } from '../src/constants.ts'
import {
  AWAY_CONTEXT_MAX_CHARS,
  AWAY_RECAP_MODEL,
  GATEWAY_RECAP_MODEL,
  RECAP_MAX_CHARS,
  awaySummaryContext,
  awaySummaryPrompt,
  lastRecapToSeq,
  newestOutputSeq,
  recapRoutes,
  recapText,
  seqBefore,
  summarizeAway,
} from '../src/away-summary.ts'
import { SESSION_TITLE_MODEL } from '../src/session-title.ts'
import { SCHEDULED_TURN_ALREADY_SHOWN } from '../src/supervisor.ts'

type QueryParams = { prompt: string; options: ClaudeOptions }

function fakeQuery(...results: unknown[]): Query {
  return { async *[Symbol.asyncIterator]() { for (const item of results) yield item } } as unknown as Query
}
const success = (result: string) => ({ type: 'result', subtype: 'success', result })

let seq = 0
function event(type: string, data: unknown, extra: Record<string, unknown> = {}): SessionEvent {
  seq += 1
  return { type, seq, time: seq * 1_000, data, ...extra } as unknown as SessionEvent
}
const human = (text: string) => event('user/message', { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })
const injected = (text: string) => event('user/message', { role: 'user', content: [{ type: 'text', text }], source: { kind: 'inject' } })
const reply = (...content: unknown[]) => event('assistant/message', { turn: 1, step: 0, message: { role: 'assistant', content, source: { provider: 'claude-code' } }, stream: [] })
const toolResult = (text: string) => event('tool/result', { callId: 'c1', content: [{ type: 'text', text }] })
const turnEnd = () => event('turn/end', { turn: 1, reason: 'completed' })
const recap = (toSeq: number) => event(RECAP_RECORD_TYPE, { text: 'old recap', fromSeq: 1, toSeq, at: 1 }, { ignorable: true })

describe('awaySummaryContext', () => {
  it('keeps events after sinceSeq plus the last earlier human message, with tool names and no tool results', () => {
    seq = 0
    const events = [
      human('old question'),
      reply({ type: 'text', text: 'old answer' }),
      human('fix the import'),
      reply({ type: 'text', text: 'looking' }),
      // sinceSeq = 4
      reply({ type: 'reasoning', text: 'hidden thinking' }, { type: 'tool-call', id: 't1', name: 'Bash', arguments: '{"command":"secret-ish"}' }),
      toolResult('12 passed'),
      injected('file changed notice'),
      reply({ type: 'text', text: 'All tests pass.' }),
      recap(3),
      turnEnd(),
    ]
    const context = awaySummaryContext(events, 4)
    expect(context).toContain('<user>\nfix the import\n</user>')
    expect(context).toContain('[tool call Bash]')
    expect(context).toContain('All tests pass.')
    expect(context).not.toContain('old question')
    expect(context).not.toContain('old answer')
    expect(context).not.toContain('looking')
    expect(context).not.toContain('12 passed')
    expect(context).not.toContain('secret-ish')
    expect(context).not.toContain('hidden thinking')
    expect(context).not.toContain('file changed notice')
    expect(context).not.toContain('old recap')
  })

  it('drops the oldest messages first under the budget and says how many', () => {
    seq = 0
    const events = [human('first'), ...Array.from({ length: 20 }, (_, at) => reply({ type: 'text', text: `step ${String(at)} ${'y'.repeat(1_000)}` }))]
    const context = awaySummaryContext(events, 0)
    expect(context.length).toBeLessThanOrEqual(AWAY_CONTEXT_MAX_CHARS + 100)
    expect(context).toMatch(/^\[\d+ earlier messages left out\]/u)
    expect(context).toContain('step 19 ')
    expect(context).not.toContain('step 0 ')
  })

  it('keeps the end of a newest message that is over the budget on its own', () => {
    seq = 0
    const events = [human('go'), reply({ type: 'text', text: `${'x'.repeat(AWAY_CONTEXT_MAX_CHARS)} RESULT: 3 tests fail` })]
    const context = awaySummaryContext(events, 1)
    expect(context).toContain('RESULT: 3 tests fail')
    expect(context).toContain('[start cut]')
    expect(context.length).toBeLessThanOrEqual(AWAY_CONTEXT_MAX_CHARS + 100)
  })
})

describe('recapText', () => {
  it('collapses lines and keeps at most 3 sentences and 400 characters', () => {
    expect(recapText('  One.\n\nTwo!  Three? Four.  ')).toBe('One. Two! Three?')
    expect(recapText('测试全部通过。分支已推送。等你审阅。还有第四句。')).toBe('测试全部通过。分支已推送。等你审阅。')
    expect(recapText('x'.repeat(1_000)).length).toBe(RECAP_MAX_CHARS)
    expect(recapText('   \n ')).toBe('')
  })
})

describe('log reads', () => {
  it('finds the newest output, the last recap and the seq before a time', () => {
    seq = 0
    const events = [human('go'), reply({ type: 'text', text: 'a' }), recap(2), turnEnd(), human('again')]
    expect(newestOutputSeq(events)).toBe(2)
    expect(newestOutputSeq([...events, reply()])).toBe(2)
    expect(newestOutputSeq([...events, reply({ type: 'text', text: SCHEDULED_TURN_ALREADY_SHOWN })])).toBe(2)
    expect(lastRecapToSeq(events)).toBe(2)
    expect(lastRecapToSeq(events.slice(0, 2))).toBeUndefined()
    expect(newestOutputSeq(events.slice(0, 1))).toBeUndefined()
    expect(seqBefore(events, 2_500)).toBe(2)
    expect(seqBefore(events, 500)).toBe(0)
  })
})

describe('summarizeAway', () => {
  it('runs one tool-less turn on the Claude subscription haiku tier outside any project', async () => {
    const calls: QueryParams[] = []
    const text = await summarizeAway('/bin/claude', { context: '<user>\nhi\n</user>' }, params => {
      calls.push(params)
      return fakeQuery(success('  测试通过。\n等你审阅。  '))
    }, recapRoutes('/nonexistent/settings.json', { PATH: '/usr/bin', ANTHROPIC_BASE_URL: 'http://elsewhere' }))
    expect(text).toBe('测试通过。 等你审阅。')
    expect(calls).toHaveLength(1)
    const options = calls[0]!.options
    expect(AWAY_RECAP_MODEL).toBe(SESSION_TITLE_MODEL)
    expect(options.model).toBe('haiku')
    expect(options.cwd).toBe(tmpdir())
    expect(options.tools).toEqual([])
    expect(options.allowedTools).toEqual([])
    expect(options.persistSession).toBe(false)
    expect(options.maxTurns).toBe(1)
    expect(options.env?.OPENVIKING_MEMORY_ENABLED).toBe('0')
    expect(options.env?.ANTHROPIC_BASE_URL).toBeUndefined()
    expect(options.env?.PATH).toBe('/usr/bin')
    expect(options.settingSources).toEqual([])
    expect(options.pathToClaudeCodeExecutable).toBe('/bin/claude')
    expect(calls[0]!.prompt).toBe(awaySummaryPrompt('<user>\nhi\n</user>'))
    expect(calls[0]!.prompt).toContain('in the language the user writes in')
  })

  it('offers only the Claude route, which no settings env block can move', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-claude-recap-route-'))
    try {
      const file = join(root, 'settings.json')
      // No gateway: the CLI's own Claude sign-in, with no inherited route variable.
      expect(recapRoutes(file, { PATH: '/bin', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'auto/claude-haiku-5-5', CLAUDE_CODE_USE_BEDROCK: '1' }))
        .toEqual([{ model: 'haiku', env: { OPENVIKING_MEMORY_ENABLED: '0', PATH: '/bin' } }])
      // A magpie gateway: its address and token, and the subscription id, never the alias.
      await writeFile(file, JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:3425', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'auto/claude-haiku-5-5[1m]', ANTHROPIC_SMALL_FAST_MODEL: 'auto/x' } }))
      expect(recapRoutes(file, { PATH: '/bin', ANTHROPIC_BASE_URL: 'http://other' }))
        .toEqual([{ model: GATEWAY_RECAP_MODEL, env: { OPENVIKING_MEMORY_ENABLED: '0', PATH: '/bin', ANTHROPIC_BASE_URL: 'http://127.0.0.1:3425', ANTHROPIC_AUTH_TOKEN: 't' } }])
      expect(GATEWAY_RECAP_MODEL).toBe('claude/claude-haiku-5-5')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects an empty reply and an aborted signal', async () => {
    await expect(summarizeAway('', { context: 'x' }, () => fakeQuery(success('  ')))).rejects.toThrow('no recap')
    const aborted = AbortSignal.abort()
    await expect(summarizeAway('', { context: 'x', signal: aborted }, () => fakeQuery(success('ok.')))).rejects.toThrow()
    await expect(summarizeAway('', { context: '' }, () => fakeQuery(success('ok.')))).rejects.toThrow('no text')
  })
})
