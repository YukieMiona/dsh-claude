/**
 * Claude Code behind magpie (github.com/yetone/magpie), a local model gateway.
 *
 * magpie points Claude Code at itself through `ANTHROPIC_BASE_URL` in the
 * `env` block of `~/.claude/settings.json`, with a gateway key as the auth
 * token. Claude Code then no longer holds a claude.ai sign-in, so its own
 * `/usage` request has nothing to report. The gateway knows the windows of
 * every subscription it serves and lists them at `/v1/magpie/quotas`.
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { PlanUsageReport, PlanUsageWindow } from './plan-usage.ts'

const QUOTA_PATH = '/v1/magpie/quotas'
const QUOTA_TIMEOUT_MS = 8_000
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** The gateway Claude Code is pointed at, when that is a local address.
 *  Undefined for a direct Anthropic sign-in or a remote base URL.
 *  @param settingsFile - Claude Code's user settings; the default is `~/.claude/settings.json`. */
export async function localGatewayUrl(
  settingsFile: string = join(homedir(), '.claude', 'settings.json'),
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string | undefined> {
  let base = env.ANTHROPIC_BASE_URL
  try {
    const settings = record(JSON.parse(await readFile(settingsFile, 'utf8')))
    const value = record(settings?.env)?.ANTHROPIC_BASE_URL
    if (typeof value === 'string' && value.length > 0) base = value
  } catch {
    // No settings file, or one that is not JSON: only the process env counts.
  }
  if (base === undefined || base.length === 0) return undefined
  try {
    const url = new URL(base)
    return LOOPBACK.has(url.hostname) ? url.origin : undefined
  } catch {
    return undefined
  }
}

const FIXED_WINDOW_IDS: Readonly<Record<string, string>> = { '5 hours': 'five_hour', '7 days': 'seven_day' }

function isoTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const time = Date.parse(value)
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

/** magpie's quota list as the report the settings card draws. The Claude
 *  subscription's windows keep the ids the card translates; every other
 *  provider's windows carry the provider's name. */
export function normalizeMagpieQuotas(value: unknown, fetchedAt: number): PlanUsageReport | undefined {
  const list = record(value)?.data
  if (!Array.isArray(list)) return undefined
  const windows: PlanUsageWindow[] = []
  let subscription: string | undefined
  for (const item of list) {
    const quota = record(item)
    if (quota === undefined || !Array.isArray(quota.windows)) continue
    const claude = quota.provider === 'claude'
    const provider = typeof quota.name === 'string' ? quota.name : String(quota.provider ?? '')
    if (claude && typeof quota.plan === 'string') subscription = quota.plan
    for (const entry of quota.windows) {
      const window = record(entry)
      const name = typeof window?.name === 'string' ? window.name : undefined
      if (window === undefined || name === undefined) continue
      const used = typeof window.used === 'number' && Number.isFinite(window.used) ? Math.min(100, Math.max(0, window.used)) : undefined
      const resetsAt = isoTime(window.resetsAt)
      if (used === undefined && resetsAt === undefined) continue
      const fixed = claude ? FIXED_WINDOW_IDS[name] : undefined
      // "7 days · Fable" is the model bucket the card names "Fable".
      const label = claude ? name.replace(/^7 days · /u, '') : `${provider} · ${name}`
      windows.push({
        id: fixed ?? `magpie:${String(quota.provider)}:${name}`,
        ...(fixed === undefined ? { label } : {}),
        ...(used === undefined ? {} : { utilization: used }),
        ...(resetsAt === undefined ? {} : { resetsAt }),
      })
    }
  }
  return {
    available: windows.length > 0,
    subscription: subscription === undefined ? 'magpie' : `${subscription} · magpie`,
    windows,
    fetchedAt,
  }
}

/** Read the quota windows from a local gateway. Undefined when the address
 *  is not a magpie gateway (no such route, or another answer shape). */
export async function readMagpieQuotas(
  gatewayUrl: string,
  fetchedAt: number,
  fetcher: typeof fetch = fetch,
): Promise<PlanUsageReport | undefined> {
  try {
    const response = await fetcher(`${gatewayUrl}${QUOTA_PATH}`, { signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS) })
    if (!response.ok) return undefined
    return normalizeMagpieQuotas(await response.json(), fetchedAt)
  } catch {
    return undefined
  }
}

/** When the Claude subscription's exhausted window starts again (epoch ms):
 *  the latest reset among its windows that are fully used. */
export function claudeLimitResetAt(report: PlanUsageReport | undefined, now: number): number | undefined {
  const resets = (report?.windows ?? [])
    .filter(window => !window.id.startsWith('magpie:') && (window.utilization ?? 0) >= 100 && window.resetsAt !== undefined)
    .map(window => Date.parse(window.resetsAt!))
    .filter(time => Number.isFinite(time) && time > now)
  return resets.length === 0 ? undefined : Math.max(...resets)
}
