/** The Claude Code model lineup, read from the running CLI instead of pinned
 *  here.
 *
 *  Anthropic ships models between releases of this plugin -- Fable arrived in a
 *  CLI update, not in one of ours -- so a table maintained here is stale the day
 *  it is written, and a model the user can already pick in `/model` is missing
 *  from the DSH selector until someone edits an array. The CLI answers the same
 *  question itself: every session's initialize response carries the lineup it
 *  would show in `/model`, already narrowed to the logged-in account's plan and
 *  to any `availableModels` restriction the settings cascade imposes.
 *
 *  What DSH persists on a session, though, must NOT be a CLI model id. DSH
 *  stores the selector row's id verbatim and matches it back by string
 *  equality, so a concrete id (`claude-fable-5-1[1m]`) turns into a dangling
 *  reference the moment Anthropic bumps the version -- the session keeps
 *  pointing at a row nothing advertises any more, and the composer falls back
 *  to printing the raw id. The selector therefore advertises an alias this
 *  plugin owns (`fable[1m]`), derived from the row rather than tabulated, and
 *  the CLI id it stands for is kept beside it and used only at dispatch.
 */
import {
  query as claudeQuery,
  type ModelInfo,
  type Options as ClaudeOptions,
  type Query,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import { directClaudeModel } from './magpie.ts'
import { CLAUDE_CODE_PROVIDER, CLAUDE_CODE_PROVIDER_NAME, CLAUDE_CODE_PROVIDER_PREFIX, isClaudeProvider } from './constants.ts'

/** The upstream a gateway row belongs to, read off the row itself. */
export interface ClaudeModelUpstream {
  /** The provider route that can list the row (`claude:opencode-go`). */
  readonly provider: string
  /** What the gateway calls the upstream (`OpenCode Go`). */
  readonly name: string
}

/** One selectable model, in the shape the adapter advertises to DSH. */
export interface ClaudeModelRow {
  /** Stable selector id, persisted by DSH on the session. An alias this plugin
   *  owns -- never a CLI model id, which changes under it. */
  readonly id: string
  /** The spelling the CLI is actually given for this row. */
  readonly value: string
  readonly name: string
  readonly description: string
  readonly contextWindow?: number
  /** Whether the CLI says this model can run the `auto` permission mode. */
  readonly supportsAutoMode?: boolean
  /** Set on a gateway row; absent on Claude Code's own rows. */
  readonly upstream?: ClaudeModelUpstream
}

/** A gateway label ends in its upstream's name: `Step 5 · OpenCode Go`. */
const LABEL_SEPARATOR = ' · '
/** What a gateway may put before the `/` of a model id for it to name a route. */
const UPSTREAM_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

/**
 * The upstream of one CLI row, derived and never tabulated.
 *
 * A gateway in front of Claude Code spells a model `<upstream>/<model>` and
 * labels it `<model> · <upstream name>`. The part before the `/` becomes the
 * provider route, the label's last segment its heading. A row without a `/`
 * is Claude Code's own. So is a row whose label names Claude Code itself: its
 * heading would repeat the provider's.
 * @param value - the CLI's own id for the row.
 * @param displayName - the CLI's label for the row.
 * @returns the upstream, or undefined for a row that stays under `claude`.
 */
export function claudeModelUpstream(value: string, displayName: string): ClaudeModelUpstream | undefined {
  const slash = value.indexOf('/')
  const key = slash < 0 ? '' : value.slice(0, slash)
  // `claude/<model>` names Claude Code's own subscription: no second heading for it.
  if (!UPSTREAM_KEY.test(key) || key === CLAUDE_CODE_PROVIDER) return undefined
  const cut = displayName.lastIndexOf(LABEL_SEPARATOR)
  const suffix = cut < 0 ? '' : displayName.slice(cut + LABEL_SEPARATOR.length).trim()
  if (suffix === CLAUDE_CODE_PROVIDER_NAME) return undefined
  return { provider: `${CLAUDE_CODE_PROVIDER_PREFIX}${key}`, name: suffix.length === 0 ? key : suffix }
}

/** A 1M-context route spells it in the id (`opus[1m]`, `claude-fable-5-1[1m]`, `claude-3-7-sonnet[1M]`). */
const WIDE_ROUTE = /\[1[mM]\]$/u

/** What the selector shows before the lineup is known -- the probe below failed
 *  or has not answered yet. `default` is the only id that is valid on every
 *  release and plan; the rest are the stable `/model` spellings Claude Code has
 *  kept across releases, and every one of them is a spelling the CLI accepts,
 *  so a session that persists one still dispatches. */
const SEED: readonly ClaudeModelRow[] = [
  { id: 'default', value: 'default', name: 'Default (recommended)', description: '' },
  { id: 'opus[1m]', value: 'opus[1m]', name: 'Opus (1M context)', description: '', contextWindow: 1_000_000 },
  { id: 'opus', value: 'opus', name: 'Opus', description: '' },
  { id: 'fable', value: 'fable', name: 'Fable', description: '' },
  { id: 'sonnet', value: 'sonnet', name: 'Sonnet', description: '' },
  { id: 'haiku', value: 'haiku', name: 'Haiku', description: '' },
]

/** A 1M-context route spells it in the id, so this needs no capacity table
 *  either. It is only a floor: the supervisor overrides it with the window the
 *  CLI reports once a turn has run. */
function declaredContextWindow(row: ModelInfo): number | undefined {
  return WIDE_ROUTE.test(row.resolvedModel ?? row.value) ? 1_000_000 : undefined
}

/**
 * The selector id for one CLI row: the model's family, plus the `[1m]` marker
 * when the route carries one.
 *
 * Derived, never tabulated -- a family this plugin has never heard of gets its
 * id the same way, so a model Anthropic ships tomorrow lands in the selector
 * without an edit here, and a version bump (`claude-fable-5-1` ->
 * `claude-fable-5-2`) leaves an already-persisted selection pointing at the
 * same row. The family is the first non-numeric segment, which covers both
 * spellings Anthropic has used (`claude-fable-5-1`, `claude-3-5-sonnet-…`).
 *
 * Read off `value` alone, never the id it resolves to: `default` names a route
 * whose resolution moves with the account and the release, so folding the
 * resolved `[1m]` in would flip an already-persisted `default` to `default[1m]`
 * the day Anthropic repoints it.
 * @param value - the CLI's own id for the row.
 * @returns the alias to advertise.
 */
export function claudeModelAlias(value: string): string {
  const wide = WIDE_ROUTE.test(value)
  const bare = value.replace(WIDE_ROUTE, '')
  if (!bare.startsWith('claude-')) return wide ? `${bare}[1m]` : bare
  const stripped = bare.replace(/^claude-/u, '')
  const family = stripped.split('-').find(segment => !/^\d+$/u.test(segment)) ?? stripped
  return wide ? `${family}[1m]` : family
}

function projectModel(row: ModelInfo, id: string): ClaudeModelRow {
  const contextWindow = declaredContextWindow(row)
  const upstream = claudeModelUpstream(row.value, row.displayName)
  return {
    id,
    value: row.value,
    name: row.displayName,
    description: row.description,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(row.supportsAutoMode === undefined ? {} : { supportsAutoMode: row.supportsAutoMode }),
    ...(upstream === undefined ? {} : { upstream }),
  }
}

// ponytail: a module-level latest-value cache, mirroring plan usage. The plugin
// runs one supervisor per Host process and the lineup is account-wide, so
// per-session state would buy nothing.
let latest: readonly ClaudeModelRow[] | undefined
/** The CLI's own rows and the gateway's, kept apart so either can be learned
 *  again without the other. The lineup is rebuilt from both. */
let cliModels: readonly ModelInfo[] | undefined
let gatewayModels: readonly ModelInfo[] = []
let inflight: Promise<readonly ClaudeModelRow[]> | undefined
/** The provider routes the Host holds for this package. A row is listed under
 *  its upstream's route only while that route is registered, so a Host that
 *  cannot add routes keeps every row under `claude`. */
let routes: readonly string[] = [CLAUDE_CODE_PROVIDER]
const lineupListeners = new Set<() => void>()

/**
 * Learn the lineup from one session's initialize response.
 * @param models - the CLI's own `/model` rows; an empty list is ignored so a
 *   CLI that answers without a catalog cannot blank the selector.
 */
/**
 * The stable aliases, kept in the selector whatever this CLI release lists.
 *
 * The `/model` lineup is not stable across releases: 2.1.280 named Opus only
 * as `opus[1m]`, 2.1.283 only as `opus`. DSH persists a selection as a row id
 * and prints the raw `claude/<id>` for one no row carries, so a lineup that
 * drops an alias strands every session and profile default that picked it.
 * The seed aliases are spellings every release accepts, so they stay
 * selectable -- after the lineup's own rows, under the seed's names.
 * ponytail: the seed is the whole memory; an alias a future release adds and
 * a later one drops would need remembered history.
 */
function withStableAliases(rows: readonly ClaudeModelRow[]): readonly ClaudeModelRow[] {
  const listed = new Set(rows.map(row => row.id))
  return [...rows, ...SEED.filter(row => !listed.has(row.id))]
}

/** Ids a concrete CLI id must not claim: the lineup's own alias rows and the
 *  stable aliases, whose meaning a persisted selection depends on. */
function reservedAliases(models: readonly ModelInfo[]): Set<string> {
  const reserved = new Set(SEED.map(row => row.id))
  for (const row of models) if (claudeModelAlias(row.value) === row.value) reserved.add(row.value)
  return reserved
}

export function recordClaudeModels(models: readonly ModelInfo[]): void {
  if (models.length === 0) return
  cliModels = models
  rebuildLineup()
}

/**
 * Learn the models a local gateway serves for other upstreams. They join the
 * lineup after the CLI's own rows once the CLI has reported those.
 * @param models - the gateway's rows; an empty list removes them.
 */
export function recordGatewayModels(models: readonly ModelInfo[]): void {
  gatewayModels = models
  rebuildLineup()
}

function rebuildLineup(): void {
  if (cliModels === undefined) return
  const own = new Set(cliModels.map(row => row.value))
  const models = [...cliModels, ...gatewayModels.filter(row => !own.has(row.value))]
  const taken = new Set<string>()
  const reserved = reservedAliases(models)
  latest = withStableAliases(models.map(row => {
    const alias = claudeModelAlias(row.value)
    // Two rows of one family in the same lineup (a previous generation kept
    // alongside the current one) cannot share an id; the later row keeps the
    // CLI's own spelling rather than silently shadowing the first.
    // A concrete id (`claude-fable-5`) never takes an alias another row or a
    // persisted selection already means (`fable`): it keeps its own spelling.
    const concrete = alias !== row.value
    const id = taken.has(alias) || (concrete && reserved.has(alias)) ? row.value : alias
    taken.add(id)
    return projectModel(row, id)
  }))
  for (const listener of [...lineupListeners]) listener()
}

/**
 * Run `listener` each time a lineup is recorded.
 * @returns the disposer.
 */
export function onClaudeLineup(listener: () => void): () => void {
  lineupListeners.add(listener)
  return () => { lineupListeners.delete(listener) }
}

/** The routes the current lineup asks for: `claude`, then one per upstream in lineup order. */
export function claudeLineupProviders(): readonly string[] {
  const providers = new Set<string>([CLAUDE_CODE_PROVIDER])
  for (const row of latestClaudeModels()) if (row.upstream !== undefined) providers.add(row.upstream.provider)
  return [...providers]
}

/** The routes the Host holds for this package. */
export function claudeProviderRoutes(): readonly string[] {
  return routes
}

/**
 * Record the routes the Host holds. The caller registers them; this module
 * only lists each row under the route that owns it.
 * @param next - every registered route of this package, `claude` included.
 */
export function setClaudeProviderRoutes(next: readonly string[]): void {
  routes = [...new Set([CLAUDE_CODE_PROVIDER, ...next.filter(isClaudeProvider)])]
}

/** The registered route that lists a row. */
function providerOfRow(row: ClaudeModelRow): string {
  return row.upstream !== undefined && routes.includes(row.upstream.provider) ? row.upstream.provider : CLAUDE_CODE_PROVIDER
}

/**
 * The heading of one route.
 * @param provider - a route of this package.
 * @returns `Claude Code`, or `Claude Code · <upstream name>`. A route the
 *   lineup no longer covers is named by its id's own key.
 */
export function claudeProviderName(provider: string): string {
  if (provider === CLAUDE_CODE_PROVIDER || !isClaudeProvider(provider)) return CLAUDE_CODE_PROVIDER_NAME
  const upstream = latestClaudeModels().find(row => row.upstream?.provider === provider)?.upstream
  return `${CLAUDE_CODE_PROVIDER_NAME}${LABEL_SEPARATOR}${upstream?.name ?? provider.slice(CLAUDE_CODE_PROVIDER_PREFIX.length)}`
}

/**
 * The rows one route lists. A row drops the heading its label repeats
 * (`Step 5 · OpenCode Go` under that upstream, `Claude Opus 5.5 · Claude Code`
 * under `claude`). Rows that then share a name get their id appended: a
 * gateway can point the `fable` and `sonnet` aliases at one model, and the CLI
 * labels both with that model's name.
 * @param provider - a route of this package.
 */
export function claudeModelsOf(provider: string): readonly ClaudeModelRow[] {
  const rows = latestClaudeModels().filter(row => providerOfRow(row) === provider).map((row) => {
    // A row of an upstream whose route the Host does not hold sits under
    // `claude` and keeps its upstream's name.
    const suffix = `${LABEL_SEPARATOR}${provider === CLAUDE_CODE_PROVIDER ? CLAUDE_CODE_PROVIDER_NAME : row.upstream?.name ?? ''}`
    return row.name.endsWith(suffix) && row.name.length > suffix.length
      ? { ...row, name: row.name.slice(0, -suffix.length) }
      : row
  })
  const count = (list: readonly ClaudeModelRow[]): Map<string, number> => {
    const uses = new Map<string, number>()
    for (const row of list) uses.set(row.name, (uses.get(row.name) ?? 0) + 1)
    return uses
  }
  // The CLI labels `fable` and `fable[1m]` both "Fable". Say what differs, the
  // way it labels `opus[1m]` itself; only a clash left after that shows the id.
  const first = count(rows)
  const widened = familyOrder(rows).map(row => (first.get(row.name) ?? 0) > 1 && WIDE_ROUTE.test(row.id) ? { ...row, name: `${row.name} (1M context)` } : row)
  const second = count(widened)
  return widened.map(row => (second.get(row.name) ?? 0) > 1 ? { ...row, name: `${row.name} (${row.id})` } : row)
}

/** Rows of one model family next to each other, in the order they came,
 *  families in the order they first appear. The CLI lists
 *  its own picker rows and the seed adds the aliases it left out at the end,
 *  so `Opus (1M context)` stood apart from `Opus` (2026-12-07). Gateway rows
 *  are families of their own and keep their place. */
export function familyOrder<T extends { readonly value: string; readonly upstream?: unknown }>(rows: readonly T[]): T[] {
  const family = (row: T): string => row.upstream !== undefined ? `gateway:${row.value}` : claudeModelAlias(row.value).replace(WIDE_ROUTE, '')
  const firstSeen = new Map<string, number>()
  rows.forEach((row, index) => { if (!firstSeen.has(family(row))) firstSeen.set(family(row), index) })
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => firstSeen.get(family(left.row))! - firstSeen.get(family(right.row))!
      || left.index - right.index)
    .map(item => item.row)
}

/** The name a row of Claude Code's own route shows in the model picker:
 *  `Claude Opus (1M context)`, not `Opus (1M context)`. dsh-claude-style
 *  draws the vendor mark and the family line for names or ids that say
 *  "claude"; the CLI's aliases (opus, sonnet, default) say neither. */
export function claudeBrandedName(name: string): string {
  return /claude/iu.test(name) ? name : `Claude ${name}`
}

/** The lineup to advertise: whatever the CLI last reported, else the seed. */
/** Whether the catalog is the CLI's reported lineup rather than the seed. */
export function claudeLineupKnown(): boolean {
  return latest !== undefined
}

export function latestClaudeModels(): readonly ClaudeModelRow[] {
  return latest ?? SEED
}

/** A throwaway probe should not outlive a wedged CLI. */
export const CLAUDE_MODEL_PROBE_TIMEOUT_MS = 20_000

/**
 * Read the lineup from a throwaway CLI process.
 *
 * Waiting for a session to start is too late: DSH loads the model catalog once
 * per Host generation, at connect, and does not reload it when this plugin
 * later learns the real lineup. A selector left on the seed until then hands
 * out seed ids, which is exactly how a session ends up persisting an id the
 * next launch cannot resolve. This query carries no tools, no permission
 * bridge and no session binding: it starts, reports what `/model` would show,
 * and is killed -- no prompt is ever sent, so it costs no tokens.
 * @param executablePath - the resolved CLI, or '' to let the SDK find it.
 * @param factory - test seam for the SDK query.
 * @returns the CLI's own `/model` rows.
 */
export async function probeClaudeModels(
  executablePath: string,
  factory: (params: { prompt: AsyncIterable<SDKUserMessage>; options: ClaudeOptions }) => Query = claudeQuery,
): Promise<readonly ModelInfo[]> {
  const lifetime = new AbortController()
  const timer = setTimeout(() => lifetime.abort(), CLAUDE_MODEL_PROBE_TIMEOUT_MS)
  timer.unref?.()
  // The SDK ends a query as soon as its prompt stream closes, so hold the
  // stream open and let the abort below tear the process down instead.
  const prompt = (async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise<never>(() => {})
  })()
  const query = factory({
    prompt,
    options: {
      cwd: process.cwd(),
      abortController: lifetime,
      ...(executablePath.length === 0 ? {} : { pathToClaudeCodeExecutable: executablePath }),
    },
  })
  try {
    void (async () => { for await (const _ of query) { /* drain */ } })().catch(() => undefined)
    // Aborting tears the probe process down, but the SDK's pending
    // initialization is not documented to settle with it, and an unsettled one
    // would hang the catalog load (and the browser connection serving it) for
    // the life of the Host. The deadline is therefore enforced here too.
    const initialization = await Promise.race([
      query.initializationResult(),
      new Promise<never>((_resolve, reject) => {
        const deadline = setTimeout(
          () => reject(new Error('dsh-claude: the model lineup probe did not answer in time')),
          CLAUDE_MODEL_PROBE_TIMEOUT_MS,
        )
        deadline.unref?.()
      }),
    ])
    return initialization.models
  } finally {
    clearTimeout(timer)
    lifetime.abort()
  }
}

/**
 * The lineup, learning it from the CLI the first time DSH asks for the catalog.
 * @param probe - reads the CLI's rows; a failure leaves the seed in place and
 *   is retried on the next catalog load.
 * @returns the rows to advertise, never rejecting.
 */
export function ensureClaudeModels(probe: () => Promise<readonly ModelInfo[]>): Promise<readonly ClaudeModelRow[]> {
  if (latest !== undefined) return Promise.resolve(latest)
  inflight ??= probe()
    .then(models => { recordClaudeModels(models) })
    .catch(() => undefined)
    .then(() => {
      inflight = undefined
      return latestClaudeModels()
    })
  return inflight
}

/**
 * Look one id up in the current lineup.
 * @param id - the id DSH persisted on the session, which may be an alias, a
 *   concrete CLI id persisted before this plugin aliased anything, or a row the
 *   running CLI no longer lists.
 * @returns the row, or undefined when the lineup does not cover the id.
 */
export function claudeModelRow(id: string): ClaudeModelRow | undefined {
  const rows = latestClaudeModels()
  return rows.find(row => row.id === id)
    ?? rows.find(row => row.value === id)
    ?? rows.find(row => row.id === claudeModelAlias(id))
}

/**
 * The selector id DSH should persist for a model it is about to record.
 *
 * DSH matches a persisted selection to a catalog row by exact id and prints
 * the raw `provider/model` for one no row carries. Whatever the lineup can map
 * -- a concrete CLI id (`claude-fable-5-1[1m]`), a version-bumped one, a row's
 * own id -- is written back as that row's id, so the next header and the
 * profile default carry a spelling the selector can show. An id the lineup
 * does not cover is returned unchanged: it still dispatches, and a guess would
 * change which model runs.
 */
export function canonicalClaudeModelId(id: string): string {
  return claudeModelRow(id)?.id ?? id
}

/**
 * The selection the selector can show for a selection on one of this
 * package's routes: the row's id, under the route that lists the row.
 *
 * A selection saved as `claude` + a gateway model before the routes were
 * split still dispatches, because every route of this package resolves every
 * row. It names no selector row any more, so a writer that may change a
 * selection moves it here. A model the lineup does not cover keeps its route.
 */
export function canonicalClaudeSelection<T extends { readonly provider: string; readonly model: string }>(selection: T): T {
  const row = claudeModelRow(selection.model) ?? claudeModelRow(directClaudeModel(selection.model))
  return row === undefined ? selection : { ...selection, provider: providerOfRow(row), model: row.id }
}

/**
 * The spelling to hand the CLI for one selector id.
 * @param id - the id DSH persisted on the session.
 * @returns the CLI's own id, or the selector id itself when the lineup does not
 *   cover it -- the seed vocabulary is made of spellings the CLI accepts, and a
 *   session persisted before this plugin aliased anything already holds one.
 */
export function claudeModelValue(id: string): string {
  // A selection saved from magpie's picker can name the subscription through
  // the gateway (`claude/claude-opus-5-5[1m]`); Claude Code runs it itself.
  return directClaudeModel(claudeModelRow(id)?.value ?? id)
}

/** Test seam: drop the learned lineup. */
export function resetClaudeModels(): void {
  latest = undefined
  inflight = undefined
  cliModels = undefined
  gatewayModels = []
  routes = [CLAUDE_CODE_PROVIDER]
}
