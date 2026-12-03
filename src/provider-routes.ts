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
import { claudeLineupProviders, claudeProviderName, claudeProviderRoutes, setClaudeProviderRoutes } from './model-catalog.ts'

/** The name the Host was last given for each route. The Host stores a route's
 *  name when it registers the route and reads it again only in `replace`. */
const announced = new Map<string, string>()
const announce = (routes: readonly string[]): void => { for (const route of routes) announced.set(route, claudeProviderName(route)) }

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
  announced.clear()
  announce(claudeProviderRoutes())
  return [...claudeProviderRoutes()]
}

/**
 * Register a route for each upstream the lineup lists and the Host does not
 * hold yet. Safe to run on every lineup: it does nothing when no route is missing
 * and no route's name changed.
 * @param registration - the handle `llm.registerAdapter` returned.
 * @param warn - told when the Host refuses the routes; the rows then stay under `claude`.
 */
export function syncClaudeProviderRoutes(registration: ClaudeRouteRegistration, warn: (message: string) => void): void {
  const held = claudeProviderRoutes()
  const wanted = [...new Set([...held, ...claudeLineupProviders()])]
  if (typeof registration.replace !== 'function') return
  // A route registered before the lineup was known carries its id's key as
  // its name; the lineup's name reaches the Host only through `replace`.
  const listed = claudeLineupProviders()
  const renamed = held.some(route => listed.includes(route) && announced.has(route) && announced.get(route) !== claudeProviderName(route))
  if (wanted.length === held.length && !renamed) return
  // The Host asks the adapter to name each route while it validates them, and
  // announces the new routes before `replace` returns, so the catalog must
  // already list each row under its route.
  setClaudeProviderRoutes(wanted)
  try {
    registration.replace(wanted)
    announce(wanted)
  } catch (error) {
    setClaudeProviderRoutes(held)
    warn(`dsh-claude: could not register the provider routes ${wanted.filter(route => !held.includes(route)).join(', ')}: ${error instanceof Error ? error.message : String(error)}`)
  }
}
