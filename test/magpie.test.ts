import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claudeGateway, claudeLimitResetAt, claudeSettingsGateway, directClaudeModel, gatewayProcessEnv, isGatewayModel, normalizeGatewayModels, normalizeMagpieQuotas, readGatewayModels, readMagpieQuotas, routedClaudeModelError } from '../src/magpie.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

async function keyFile(text: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-claude-magpie-'))
  dirs.push(dir)
  const file = join(dir, 'key')
  await writeFile(file, text)
  return file
}

// Rows of `GET /v1/models` as magpie 0.1.5452 answered on 2026-12-03, trimmed.
const MODELS = {
  data: [
    { id: 'auto/claude-fable-5-2', context_window: 1_000_000, magpie_label: 'Claude Fable 5.2 · routing group', reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'claude/claude-opus-5-5', context_window: 1_000_000, magpie_label: 'Claude Opus 5.5 · Claude Code', reasoning_levels: ['low'] },
    { id: 'opencode-go/hy4-flash', context_window: 256_000, magpie_label: 'Hy4 flash · OpenCode Go', reasoning_levels: ['low', 'high'] },
    { id: 'codex/gpt-6-astra', display_name: 'GPT-6-Astra' },
    { object: 'model' },
  ],
}

// The shape `GET /v1/magpie/quotas` answered on 2026-12-03 (magpie 0.1.5452).
const QUOTAS = {
  object: 'list',
  data: [
    { provider: 'claude', name: 'Claude Code', kind: 'subscription', plan: 'max', windows: [
      { name: '5 hours', used: 100, remaining: 0, resetsAt: '2026-12-03T04:20:00-05:00' },
      { name: '7 days', used: 18, remaining: 82, resetsAt: '2026-12-09T06:00:00-05:00' },
      { name: '7 days · Fable', used: 21, remaining: 79, resetsAt: '2026-12-09T06:00:00-05:00' },
    ] },
    { provider: 'codex', name: 'ChatGPT', kind: 'subscription', windows: [], error: 'signed out' },
    { provider: 'opencode-go', name: 'OpenCode Go', kind: 'plan', windows: [{ name: '5 hours', used: 0, remaining: 100 }, { name: 'Month', used: 7, remaining: 93, resetsAt: '2026-12-17T15:09:48Z' }] },
    { provider: 'deepseek', name: 'DeepSeek', kind: 'balance', windows: [], balance: '$0.00' },
  ],
}

describe('magpie gateway', () => {
  it('takes a configured gateway on this machine only, and needs a key file', () => {
    expect(claudeGateway('http://127.0.0.1:3425/v1', '/k')).toEqual({ url: 'http://127.0.0.1:3425', keyFile: '/k' })
    expect(claudeGateway('https://relay.example.com', '/k')).toBeUndefined()
    expect(claudeGateway('http://127.0.0.1:3425', '')).toBeUndefined()
    expect(claudeGateway('', '/k')).toBeUndefined()
  })

  it('tells gateway models from the subscription and from Claude Code\'s own ids', () => {
    expect(isGatewayModel('opencode-go/step-5[1m]')).toBe(true)
    expect(isGatewayModel('claude/claude-opus-5-5[1m]')).toBe(false)
    expect(isGatewayModel('opus[1m]')).toBe(false)
    expect(directClaudeModel('claude/claude-opus-5-5[1m]')).toBe('claude-opus-5-5[1m]')
    expect(directClaudeModel('opencode-go/step-5')).toBe('opencode-go/step-5')
    // magpie's routing groups of Claude models run on the CLI's own sign-in;
    // a group of other models, and a Claude model of another upstream, do not.
    expect(isGatewayModel('auto/claude-opus-5-5')).toBe(false)
    expect(directClaudeModel('auto/claude-fable-5-2[1m]')).toBe('claude-fable-5-2[1m]')
    expect(isGatewayModel('auto/glm-5.3')).toBe(true)
    expect(isGatewayModel('opencode-go/claude-haiku-5-5')).toBe(true)
    expect(directClaudeModel('opencode-go/claude-haiku-5-5')).toBe('opencode-go/claude-haiku-5-5')
  })

  it('lists the other upstreams\' models with magpie\'s picker spelling, not the subscription\'s nor its routing groups', () => {
    expect(normalizeGatewayModels(MODELS).map(model => [model.info.value, model.info.displayName, model.levels.length])).toEqual([
      ['opencode-go/hy4-flash', 'Hy4 flash · OpenCode Go', 2],
      ['codex/gpt-6-astra', 'GPT-6-Astra', 0],
    ])
    expect(normalizeGatewayModels({ error: 'no' })).toEqual([])
  })

  it('notices Claude Code\'s own settings routing every request to a gateway', async () => {
    expect(await claudeSettingsGateway(await keyFile(JSON.stringify({ env: { ANTHROPIC_BASE_URL: ' http://127.0.0.1:3425 ', ANTHROPIC_AUTH_TOKEN: 'x' } })))).toBe('http://127.0.0.1:3425')
    expect(await claudeSettingsGateway(await keyFile(JSON.stringify({ env: { OPENVIKING_USER: 'default' }, model: 'opus' })))).toBeUndefined()
    expect(await claudeSettingsGateway(await keyFile('{ not json'))).toBeUndefined()
    expect(await claudeSettingsGateway('/nonexistent/settings.json')).toBeUndefined()
    // The message names the setting and the fix.
    expect(routedClaudeModelError('http://127.0.0.1:3425').message).toMatch(/ANTHROPIC_BASE_URL.*magpie claude disconnect/su)
  })

  it('lists the gateway\'s models with the plugin\'s key, and nothing without a key file', async () => {
    const sent: string[] = []
    const answer = (async (_url: string, init?: RequestInit) => {
      sent.push(String((init?.headers as Record<string, string> | undefined)?.authorization))
      return new Response(JSON.stringify(MODELS))
    }) as unknown as typeof fetch
    expect(await readGatewayModels({ url: 'http://127.0.0.1:3425', keyFile: await keyFile('k1') }, answer)).toHaveLength(2)
    expect(sent).toEqual(['Bearer k1'])
    expect(await readGatewayModels({ url: 'http://127.0.0.1:3425', keyFile: '/nonexistent/key' }, answer)).toBeUndefined()
  })

  it('points one process at the gateway with the key from its file and the model\'s effort levels', async () => {
    const gateway = { url: 'http://127.0.0.1:3425', keyFile: await keyFile('secret\n') }
    expect(await gatewayProcessEnv(gateway, 'auto/claude-fable-5-2[1m]', ['low', 'xhigh', 'max'])).toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:3425',
      ANTHROPIC_AUTH_TOKEN: 'secret',
      ANTHROPIC_SMALL_FAST_MODEL: 'auto/claude-fable-5-2[1m]',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'auto/claude-fable-5-2[1m]',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'auto/claude-fable-5-2[1m]',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'auto/claude-fable-5-2[1m]',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'auto/claude-fable-5-2[1m]',
      CLAUDE_CODE_MODEL_CAPABILITIES: 'auto/claude-fable-5-2=effort,xhigh_effort,max_effort',
    })
    expect(await gatewayProcessEnv(gateway, 'codex/gpt-6-astra', [])).not.toHaveProperty('CLAUDE_CODE_MODEL_CAPABILITIES')
    await expect(gatewayProcessEnv({ ...gateway, keyFile: '/nonexistent/key' }, 'codex/x', [])).rejects.toThrow(/config gatewayKeyFile\) cannot be read: ENOENT/u)
    await expect(gatewayProcessEnv({ ...gateway, keyFile: await keyFile(' \n') }, 'codex/x', [])).rejects.toThrow(/is empty/u)
  })

  it('draws the Claude windows under the ids the card knows, and other providers by name', () => {
    const report = normalizeMagpieQuotas(QUOTAS, 5)!
    expect(report).toMatchObject({ available: true, subscription: 'max · magpie', fetchedAt: 5 })
    expect(report.windows.map(window => [window.id, window.label, window.utilization])).toEqual([
      ['five_hour', undefined, 100],
      ['seven_day', undefined, 18],
      ['magpie:claude:7 days · Fable', 'Fable', 21],
      ['magpie:opencode-go:5 hours', 'OpenCode Go · 5 hours', 0],
      ['magpie:opencode-go:Month', 'OpenCode Go · Month', 7],
    ])
    expect(report.windows[0]!.resetsAt).toBe('2026-12-03T09:20:00.000Z')
    expect(normalizeMagpieQuotas({ error: 'not found' }, 5)).toBeUndefined()
  })

  it('reads the gateway, and treats any other answer as not magpie', async () => {
    const ok = (async () => new Response(JSON.stringify(QUOTAS))) as unknown as typeof fetch
    expect((await readMagpieQuotas('http://127.0.0.1:3425', 1, ok))?.windows).toHaveLength(5)
    const missing = (async () => new Response('no', { status: 404 })) as unknown as typeof fetch
    expect(await readMagpieQuotas('http://127.0.0.1:3425', 1, missing)).toBeUndefined()
    const down = (async () => { throw new Error('refused') }) as unknown as typeof fetch
    expect(await readMagpieQuotas('http://127.0.0.1:3425', 1, down)).toBeUndefined()
  })

  it('says when the used-up Claude window starts again', () => {
    const report = normalizeMagpieQuotas(QUOTAS, 0)
    const before = Date.parse('2026-12-03T08:00:00Z')
    expect(claudeLimitResetAt(report, before)).toBe(Date.parse('2026-12-03T09:20:00Z'))
    expect(claudeLimitResetAt(report, Date.parse('2026-12-03T10:00:00Z'))).toBeUndefined()
    expect(claudeLimitResetAt(undefined, before)).toBeUndefined()
  })
})
