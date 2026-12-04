/**
 * Claude Code next to magpie (github.com/yetone/magpie), a local model gateway.
 *
 * Claude Code keeps its own claude.ai sign-in and runs the Claude models
 * directly. magpie serves the other upstreams (OpenCode Go, ChatGPT, DeepSeek,
 * routing groups): a session whose model is `<upstream>/<model>` gets the
 * gateway as its `ANTHROPIC_BASE_URL`, and no other session does. Pointing every
 * Claude Code process at the gateway, as magpie's own setup does, puts the
 * Claude models behind a second `claude` process that magpie runs, and leaves
 * Claude Code with no sign-in of its own.
 *
 * The gateway is named in this plugin's config, never read from Claude Code's
 * settings: its key stays in a file and reaches only the processes that use it.
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk'
import type { PlanUsageReport, PlanUsageWindow } from './plan-usage.ts'

const QUOTA_PATH = '/v1/magpie/quotas'
const MODELS_PATH = '/v1/models'
const QUOTA_TIMEOUT_MS = 8_000
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])
/** The upstream key magpie gives the Claude subscription. Its models run on
 *  Claude Code's own sign-in, so the gateway's copies of them are not listed. */
const SUBSCRIPTION_UPSTREAM = 'claude'
const ONE_MILLION = 1_000_000

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Where the gateway is and the file that holds the key this plugin sends it. */
export interface ClaudeGateway {
  url: string
  keyFile: string
}

/** The configured gateway, when its address is a local one. A remote address is
 *  refused: the key would leave the machine. */
export function claudeGateway(url: string | undefined, keyFile: string | undefined): ClaudeGateway | undefined {
  if (url === undefined || url.length === 0 || keyFile === undefined || keyFile.length === 0) return undefined
  try {
    const parsed = new URL(url)
    return LOOPBACK.has(parsed.hostname) ? { url: parsed.origin, keyFile } : undefined
  } catch {
    return undefined
  }
}

/** magpie's routing groups (`auto/<model>`). A group of Claude models sends
 *  them to the same subscription, by way of a second `claude` process magpie
 *  runs, with other upstreams as fallbacks. */
const GROUP_UPSTREAM = 'auto'

/** The part after the upstream when the id is the Claude subscription's own
 *  model, spelled through the gateway: `claude/<model>`, or a routing group of
 *  a Claude model (`auto/claude-opus-5-5`). */
function subscriptionModel(value: string): string | undefined {
  const slash = value.indexOf('/')
  if (slash <= 0) return undefined
  const upstream = value.slice(0, slash)
  const model = value.slice(slash + 1)
  if (upstream === SUBSCRIPTION_UPSTREAM) return model
  // On 2026-12-03 these groups failed every turn: the `claude` member's
  // process kept exiting, the `anthropic` member's key answered 400. Claude
  // Code runs the same model on its own sign-in, so the group adds nothing.
  if (upstream === GROUP_UPSTREAM && model.startsWith('claude-')) return model
  return undefined
}

/** Whether a CLI model id names a gateway upstream: `<upstream>/<model>`, the
 *  subscription's own models excepted (see {@link subscriptionModel}). */
export function isGatewayModel(value: string): boolean {
  return value.indexOf('/') > 0 && subscriptionModel(value) === undefined
}

/** A gateway id for the Claude subscription (`claude/claude-opus-5-5[1m]`,
 *  `auto/claude-opus-5-5`), as the model id Claude Code runs on its own
 *  sign-in. Other ids unchanged. */
export function directClaudeModel(value: string): string {
  return subscriptionModel(value) ?? value
}

/**
 * The gateway Claude Code's own settings point every process at, if any.
 *
 * magpie's "route Claude Code" writes `env.ANTHROPIC_BASE_URL` (and a token)
 * into `~/.claude/settings.json`. The CLI applies that over the environment it
 * was started with, so a session of a Claude model then runs through magpie and
 * not on its own sign-in -- on 2026-12-03 that failed every turn. Read on each
 * process start, so switching the routing off takes effect without a restart.
 * @param file - the user settings file; Claude Code's by default.
 * @returns the base URL, or undefined when the settings set none.
 */
export async function claudeSettingsGateway(file = join(homedir(), '.claude', 'settings.json')): Promise<string | undefined> {
  try {
    const value = record(record(JSON.parse(await readFile(file, 'utf8')))?.env)?.ANTHROPIC_BASE_URL
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
  } catch {
    return undefined
  }
}

/** The message a Claude-model turn fails with while the settings route it elsewhere. */
export function routedClaudeModelError(baseUrl: string): Error {
  return new Error(`dsh-claude: Claude Code's settings send every request to ${baseUrl} (env.ANTHROPIC_BASE_URL in ~/.claude/settings.json), so this Claude model would not run on Claude Code's own sign-in. Turn that routing off (\`magpie claude disconnect\`) or pick a gateway model.`)
}

/** One gateway model with the reasoning levels it takes. */
export interface GatewayModel {
  info: ModelInfo
  levels: readonly string[]
}

/**
 * The gateway's `GET /v1/models` answer as lineup rows. The id gets `[1m]` for
 * a 1M-token context, the spelling magpie used in Claude Code's model picker,
 * so a selection saved from that picker still names its row.
 */
export function normalizeGatewayModels(value: unknown): GatewayModel[] {
  const list = record(value)?.data
  if (!Array.isArray(list)) return []
  const models: GatewayModel[] = []
  for (const item of list) {
    const row = record(item)
    const id = typeof row?.id === 'string' ? row.id : undefined
    if (row === undefined || id === undefined || !isGatewayModel(id)) continue
    const context = typeof row.context_window === 'number' ? row.context_window : undefined
    const label = typeof row.magpie_label === 'string' ? row.magpie_label : typeof row.display_name === 'string' ? row.display_name : id
    const levels = Array.isArray(row.reasoning_levels) ? row.reasoning_levels.filter((level): level is string => typeof level === 'string') : []
    models.push({
      info: { value: context !== undefined && context >= ONE_MILLION ? `${id}[1m]` : id, displayName: label, description: 'via magpie' },
      levels,
    })
  }
  return models
}

/** The key in the configured file. A missing or empty file is an error that
 *  names the config field, not a bare `ENOENT` in a failed turn. */
export async function readGatewayKey(gateway: ClaudeGateway): Promise<string> {
  let key: string
  try {
    key = (await readFile(gateway.keyFile, 'utf8')).trim()
  } catch (error) {
    throw new Error(`dsh-claude: the gateway key file ${gateway.keyFile} (config gatewayKeyFile) cannot be read: ${(error as NodeJS.ErrnoException).code ?? String(error)}`)
  }
  if (key.length === 0) throw new Error(`dsh-claude: the gateway key file ${gateway.keyFile} (config gatewayKeyFile) is empty`)
  return key
}

/** Read the gateway's models with this plugin's key, so the models the key
 *  may use are the ones listed (`magpie gateway-key models` narrows both).
 *  Undefined when the gateway does not answer or the key cannot be read. */
export async function readGatewayModels(gateway: ClaudeGateway, fetcher: typeof fetch = fetch): Promise<GatewayModel[] | undefined> {
  try {
    const key = await readGatewayKey(gateway)
    const response = await fetcher(`${gateway.url}${MODELS_PATH}`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS),
    })
    if (!response.ok) return undefined
    return normalizeGatewayModels(await response.json())
  } catch {
    return undefined
  }
}

/**
 * The environment of a Claude Code process that runs a gateway model. Claude
 * Code knows the effort levels of its own models only, so the gateway's levels
 * for this model are passed in `CLAUDE_CODE_MODEL_CAPABILITIES`.
 * @param levels - the reasoning levels the gateway lists for the model.
 */
export async function gatewayProcessEnv(gateway: ClaudeGateway, model: string, levels: readonly string[]): Promise<Record<string, string>> {
  const key = await readGatewayKey(gateway)
  const capabilities = [
    ...(levels.length > 0 ? ['effort'] : []),
    ...(levels.includes('xhigh') ? ['xhigh_effort'] : []),
    ...(levels.includes('max') ? ['max_effort'] : []),
  ]
  return {
    ANTHROPIC_BASE_URL: gateway.url,
    ANTHROPIC_AUTH_TOKEN: key,
    // Background calls (titles, summaries) and a subagent that names a Claude
    // alias stay on this model: the gateway key may not reach the Claude models.
    ANTHROPIC_SMALL_FAST_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_FABLE_MODEL: model,
    ...(capabilities.length === 0 ? {} : { CLAUDE_CODE_MODEL_CAPABILITIES: `${model.replace(/\[1[mM]\]$/u, '')}=${capabilities.join(',')}` }),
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
