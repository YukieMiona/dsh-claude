/** Keeps the Host's provider routes for this package in step with the lineup.
 *
 *  The DSH model selector has one grouping level, the provider. A gateway in
 *  front of Claude Code lists models of several upstreams, and they are known
 *  only after the CLI reported its lineup, so the routes are registered as
 *  `claude` first and grown through the registration handle afterwards.
 *
 *  Routes are only ever added. A session or the profile default may hold a
 *  route for as long as the Host runs, and a lineup that omits an upstream for
 *  one probe must not leave that selection without an adapter.
 */
import { CLAUDE_CODE_PROVIDER, CLAUDE_CODE_PROVIDER_PREFIX, isClaudeProvider } from './constants.ts'
import { claudeLineupProviders, claudeProviderRoutes, setClaudeProviderRoutes } from './model-catalog.ts'

/** The part of the Host's `AdapterRegistrationHandle` this needs. A Host older
 *  than the handle's `replace` keeps the one route it registered. */
export interface ClaudeRouteRegistration {
  replace?: (providers: string[]) => void
}

/**
 * The routes to register before the lineup is known: `claude`, plus the
 * upstream route the profile default already names, so a session opened on
 * the default can send while the lineup probe is still running.
 * @param defaultProvider - the profile default's provider, when the Host has one.
 */
export function initialClaudeProviderRoutes(defaultProvider: string | undefined): string[] {
  const upstream = isClaudeProvider(defaultProvider) && defaultProvider.length > CLAUDE_CODE_PROVIDER_PREFIX.length
  setClaudeProviderRoutes(upstream ? [CLAUDE_CODE_PROVIDER, defaultProvider] : [CLAUDE_CODE_PROVIDER])
  return [...claudeProviderRoutes()]
}

/**
 * Register a route for each upstream the lineup lists and the Host does not
 * hold yet. Safe to run on every lineup: it does nothing when no route is missing.
 * @param registration - the handle `llm.registerAdapter` returned.
 * @param warn - told when the Host refuses the routes; the rows then stay under `claude`.
 */
export function syncClaudeProviderRoutes(registration: ClaudeRouteRegistration, warn: (message: string) => void): void {
  const held = claudeProviderRoutes()
  const wanted = [...new Set([...held, ...claudeLineupProviders()])]
  if (wanted.length === held.length || typeof registration.replace !== 'function') return
  // The Host asks the adapter to name each route while it validates them, and
  // announces the new routes before `replace` returns, so the catalog must
  // already list each row under its route.
  setClaudeProviderRoutes(wanted)
  try {
    registration.replace(wanted)
  } catch (error) {
    setClaudeProviderRoutes(held)
    warn(`dsh-claude: could not register the provider routes ${wanted.filter(route => !held.includes(route)).join(', ')}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
