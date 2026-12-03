import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claudeLimitResetAt, localGatewayUrl, normalizeMagpieQuotas, readMagpieQuotas } from '../src/magpie.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

async function settings(env: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-claude-magpie-'))
  dirs.push(dir)
  const file = join(dir, 'settings.json')
  await writeFile(file, JSON.stringify({ env }))
  return file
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
  it('finds a local gateway in the Claude Code settings, and nothing for a direct sign-in', async () => {
    expect(await localGatewayUrl(await settings({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:3425' }), {})).toBe('http://127.0.0.1:3425')
    expect(await localGatewayUrl(await settings({}), {})).toBeUndefined()
    expect(await localGatewayUrl(await settings({ ANTHROPIC_BASE_URL: 'https://relay.example.com' }), {})).toBeUndefined()
    expect(await localGatewayUrl('/nonexistent/settings.json', { ANTHROPIC_BASE_URL: 'http://localhost:9000/v1' })).toBe('http://localhost:9000')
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
