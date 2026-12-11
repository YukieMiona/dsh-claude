/**
 * The plugin's profile entry (`llm-claude`) as the Host's Settings page edits
 * it. The Host settings service exposes only volatile fields, so every field
 * here is volatile: DSH's schemastery wraps each one in a live reference, and
 * an edit commits into that reference and emits `loader/volatile-update`
 * instead of remounting the plugin.
 */
import z from '@deepseek-ai/schemastery'
import { DEFAULT_BRIDGED_DSH_TOOLS } from './constants.ts'

export interface Config {
  /** DSH tools offered to Claude over MCP (`mcp__dsh__<name>`); an empty list offers none. */
  dshTools?: string[]
  executablePath?: string
  model?: string
  /** How long a blocking Bash call runs before it is moved to the background; 0 never moves it. */
  foregroundBashBackgroundMs?: number
  /** A local magpie gateway (`http://127.0.0.1:3425`) for models of other
   *  upstreams; empty for none. The Claude models never go through it. */
  gatewayUrl?: string
  /** The file holding the gateway key this plugin sends. */
  gatewayKeyFile?: string
  /** Start each Claude process through a keeper outside the Host's service,
   *  so a Host restart leaves a running turn running. On by default (the
   *  owner's choice, 2026-12-05); false starts Claude under the Host. */
  keeper?: boolean
}

/** Fields read once at start (the executable handshake, provider routes, the
 *  gateway model refresh, the keeper choice). A change to one restarts the
 *  plugin; the other fields are read at each use and apply to the next session. */
export const RESTART_FIELDS: ReadonlySet<string> = new Set(['executablePath', 'keeper', 'gatewayUrl', 'gatewayKeyFile'])

/** `.volatile()` returns a marked copy. A schemastery build without it (the
 *  public package the tests load) keeps the field plain, which the Host's
 *  settings service then does not offer; the plugin reads it the same way. */
function live<S extends object>(field: S): S {
  const marked = field as S & { volatile?: () => S }
  return typeof marked.volatile === 'function' ? marked.volatile() : field
}

export const Config: z<Config> = z.object({
  executablePath: live(z.string().default('')),
  model: live(z.string().default('default')),
  foregroundBashBackgroundMs: live(z.number().min(0).max(2_147_483_647).default(5 * 60 * 1_000)),
  dshTools: live(z.array(z.string()).default([...DEFAULT_BRIDGED_DSH_TOOLS])),
  gatewayUrl: live(z.string().default('')),
  gatewayKeyFile: live(z.string().default('')),
  keeper: live(z.boolean().default(true)),
}) as z<Config>

/** The current value of a config field, whether the Host wrapped it in a
 *  volatile reference or passed it plain (tests, an older Host). */
export function configValue<K extends keyof Config>(config: Config, key: K): Config[K] {
  const value: unknown = config[key]
  if (typeof value === 'object' && value !== null && !Array.isArray(value) && typeof (value as { get?: unknown }).get === 'function') {
    return (value as { get(): Config[K] }).get()
  }
  return value as Config[K]
}

/** Whether a volatile update touched a field that is read only at start. */
export function needsRestart(paths: readonly (readonly string[])[]): boolean {
  return paths.some(path => path[0] !== undefined && RESTART_FIELDS.has(path[0]))
}
