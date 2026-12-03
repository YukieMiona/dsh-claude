import { $ as isClaudeProvider, _ as CLAUDE_CODE_PROVIDER_PREFIX, g as CLAUDE_CODE_PROVIDER_NAME, h as CLAUDE_CODE_PROVIDER, s as redactText } from "./events-Cpsy7r4J.mjs";
import { query } from "@anthropic-ai/claude-agent-sdk";
//#region src/model-catalog.ts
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
/** A gateway label ends in its upstream's name: `Step 5 · OpenCode Go`. */
const LABEL_SEPARATOR = " · ";
/** What a gateway may put before the `/` of a model id for it to name a route. */
const UPSTREAM_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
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
function claudeModelUpstream(value, displayName) {
	const slash = value.indexOf("/");
	const key = slash < 0 ? "" : value.slice(0, slash);
	if (!UPSTREAM_KEY.test(key) || key === "claude") return void 0;
	const cut = displayName.lastIndexOf(LABEL_SEPARATOR);
	const suffix = cut < 0 ? "" : displayName.slice(cut + 3).trim();
	if (suffix === "Claude Code") return void 0;
	return {
		provider: `${CLAUDE_CODE_PROVIDER_PREFIX}${key}`,
		name: suffix.length === 0 ? key : suffix
	};
}
/** A 1M-context route spells it in the id (`opus[1m]`, `claude-fable-5-1[1m]`, `claude-3-7-sonnet[1M]`). */
const WIDE_ROUTE = /\[1[mM]\]$/u;
/** What the selector shows before the lineup is known -- the probe below failed
*  or has not answered yet. `default` is the only id that is valid on every
*  release and plan; the rest are the stable `/model` spellings Claude Code has
*  kept across releases, and every one of them is a spelling the CLI accepts,
*  so a session that persists one still dispatches. */
const SEED = [
	{
		id: "default",
		value: "default",
		name: "Default (recommended)",
		description: ""
	},
	{
		id: "opus[1m]",
		value: "opus[1m]",
		name: "Opus (1M context)",
		description: "",
		contextWindow: 1e6
	},
	{
		id: "opus",
		value: "opus",
		name: "Opus",
		description: ""
	},
	{
		id: "fable",
		value: "fable",
		name: "Fable",
		description: ""
	},
	{
		id: "sonnet",
		value: "sonnet",
		name: "Sonnet",
		description: ""
	},
	{
		id: "haiku",
		value: "haiku",
		name: "Haiku",
		description: ""
	}
];
/** A 1M-context route spells it in the id, so this needs no capacity table
*  either. It is only a floor: the supervisor overrides it with the window the
*  CLI reports once a turn has run. */
function declaredContextWindow(row) {
	return WIDE_ROUTE.test(row.resolvedModel ?? row.value) ? 1e6 : void 0;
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
function claudeModelAlias(value) {
	const wide = WIDE_ROUTE.test(value);
	const bare = value.replace(WIDE_ROUTE, "");
	if (!bare.startsWith("claude-")) return wide ? `${bare}[1m]` : bare;
	const stripped = bare.replace(/^claude-/u, "");
	const family = stripped.split("-").find((segment) => !/^\d+$/u.test(segment)) ?? stripped;
	return wide ? `${family}[1m]` : family;
}
function projectModel(row, id) {
	const contextWindow = declaredContextWindow(row);
	const upstream = claudeModelUpstream(row.value, row.displayName);
	return {
		id,
		value: row.value,
		name: row.displayName,
		description: row.description,
		...contextWindow === void 0 ? {} : { contextWindow },
		...row.supportsAutoMode === void 0 ? {} : { supportsAutoMode: row.supportsAutoMode },
		...upstream === void 0 ? {} : { upstream }
	};
}
let latest;
let inflight;
/** The provider routes the Host holds for this package. A row is listed under
*  its upstream's route only while that route is registered, so a Host that
*  cannot add routes keeps every row under `claude`. */
let routes = [CLAUDE_CODE_PROVIDER];
const lineupListeners = /* @__PURE__ */ new Set();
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
function withStableAliases(rows) {
	const listed = new Set(rows.map((row) => row.id));
	return [...rows, ...SEED.filter((row) => !listed.has(row.id))];
}
/** Ids a concrete CLI id must not claim: the lineup's own alias rows and the
*  stable aliases, whose meaning a persisted selection depends on. */
function reservedAliases(models) {
	const reserved = new Set(SEED.map((row) => row.id));
	for (const row of models) if (claudeModelAlias(row.value) === row.value) reserved.add(row.value);
	return reserved;
}
function recordClaudeModels(models) {
	if (models.length === 0) return;
	const taken = /* @__PURE__ */ new Set();
	const reserved = reservedAliases(models);
	latest = withStableAliases(models.map((row) => {
		const alias = claudeModelAlias(row.value);
		const concrete = alias !== row.value;
		const id = taken.has(alias) || concrete && reserved.has(alias) ? row.value : alias;
		taken.add(id);
		return projectModel(row, id);
	}));
	for (const listener of [...lineupListeners]) listener();
}
/**
* Run `listener` each time a lineup is recorded.
* @returns the disposer.
*/
function onClaudeLineup(listener) {
	lineupListeners.add(listener);
	return () => {
		lineupListeners.delete(listener);
	};
}
/** The routes the current lineup asks for: `claude`, then one per upstream in lineup order. */
function claudeLineupProviders() {
	const providers = /* @__PURE__ */ new Set([CLAUDE_CODE_PROVIDER]);
	for (const row of latestClaudeModels()) if (row.upstream !== void 0) providers.add(row.upstream.provider);
	return [...providers];
}
/** The routes the Host holds for this package. */
function claudeProviderRoutes() {
	return routes;
}
/**
* Record the routes the Host holds. The caller registers them; this module
* only lists each row under the route that owns it.
* @param next - every registered route of this package, `claude` included.
*/
function setClaudeProviderRoutes(next) {
	routes = [.../* @__PURE__ */ new Set([CLAUDE_CODE_PROVIDER, ...next.filter(isClaudeProvider)])];
}
/** The registered route that lists a row. */
function providerOfRow(row) {
	return row.upstream !== void 0 && routes.includes(row.upstream.provider) ? row.upstream.provider : CLAUDE_CODE_PROVIDER;
}
/**
* The heading of one route.
* @param provider - a route of this package.
* @returns `Claude Code`, or `Claude Code · <upstream name>`. A route the
*   lineup no longer covers is named by its id's own key.
*/
function claudeProviderName(provider) {
	if (provider === "claude" || !isClaudeProvider(provider)) return CLAUDE_CODE_PROVIDER_NAME;
	const upstream = latestClaudeModels().find((row) => row.upstream?.provider === provider)?.upstream;
	return `${CLAUDE_CODE_PROVIDER_NAME}${LABEL_SEPARATOR}${upstream?.name ?? provider.slice(CLAUDE_CODE_PROVIDER_PREFIX.length)}`;
}
/**
* The rows one route lists. A row drops the heading its label repeats
* (`Step 5 · OpenCode Go` under that upstream, `Claude Opus 5.5 · Claude Code`
* under `claude`). Rows that then share a name get their id appended: a
* gateway can point the `fable` and `sonnet` aliases at one model, and the CLI
* labels both with that model's name.
* @param provider - a route of this package.
*/
function claudeModelsOf(provider) {
	const rows = latestClaudeModels().filter((row) => providerOfRow(row) === provider).map((row) => {
		const suffix = `${LABEL_SEPARATOR}${provider === "claude" ? CLAUDE_CODE_PROVIDER_NAME : row.upstream?.name ?? ""}`;
		return row.name.endsWith(suffix) && row.name.length > suffix.length ? {
			...row,
			name: row.name.slice(0, -suffix.length)
		} : row;
	});
	const uses = /* @__PURE__ */ new Map();
	for (const row of rows) uses.set(row.name, (uses.get(row.name) ?? 0) + 1);
	return rows.map((row) => (uses.get(row.name) ?? 0) > 1 ? {
		...row,
		name: `${row.name} (${row.id})`
	} : row);
}
/** The lineup to advertise: whatever the CLI last reported, else the seed. */
/** Whether the catalog is the CLI's reported lineup rather than the seed. */
function claudeLineupKnown() {
	return latest !== void 0;
}
function latestClaudeModels() {
	return latest ?? SEED;
}
/** A throwaway probe should not outlive a wedged CLI. */
const CLAUDE_MODEL_PROBE_TIMEOUT_MS = 2e4;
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
async function probeClaudeModels(executablePath, factory = query) {
	const lifetime = new AbortController();
	const timer = setTimeout(() => lifetime.abort(), CLAUDE_MODEL_PROBE_TIMEOUT_MS);
	timer.unref?.();
	const query$1 = factory({
		prompt: (async function* () {
			await new Promise(() => {});
		})(),
		options: {
			cwd: process.cwd(),
			abortController: lifetime,
			...executablePath.length === 0 ? {} : { pathToClaudeCodeExecutable: executablePath }
		}
	});
	try {
		(async () => {
			for await (const _ of query$1);
		})().catch(() => void 0);
		return (await Promise.race([query$1.initializationResult(), new Promise((_resolve, reject) => {
			setTimeout(() => reject(/* @__PURE__ */ new Error("dsh-claude: the model lineup probe did not answer in time")), CLAUDE_MODEL_PROBE_TIMEOUT_MS).unref?.();
		})])).models;
	} finally {
		clearTimeout(timer);
		lifetime.abort();
	}
}
/**
* The lineup, learning it from the CLI the first time DSH asks for the catalog.
* @param probe - reads the CLI's rows; a failure leaves the seed in place and
*   is retried on the next catalog load.
* @returns the rows to advertise, never rejecting.
*/
function ensureClaudeModels(probe) {
	if (latest !== void 0) return Promise.resolve(latest);
	inflight ??= probe().then((models) => {
		recordClaudeModels(models);
	}).catch(() => void 0).then(() => {
		inflight = void 0;
		return latestClaudeModels();
	});
	return inflight;
}
/**
* Look one id up in the current lineup.
* @param id - the id DSH persisted on the session, which may be an alias, a
*   concrete CLI id persisted before this plugin aliased anything, or a row the
*   running CLI no longer lists.
* @returns the row, or undefined when the lineup does not cover the id.
*/
function claudeModelRow(id) {
	const rows = latestClaudeModels();
	return rows.find((row) => row.id === id) ?? rows.find((row) => row.value === id) ?? rows.find((row) => row.id === claudeModelAlias(id));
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
function canonicalClaudeModelId(id) {
	return claudeModelRow(id)?.id ?? id;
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
function canonicalClaudeSelection(selection) {
	const row = claudeModelRow(selection.model);
	return row === void 0 ? selection : {
		...selection,
		provider: providerOfRow(row),
		model: row.id
	};
}
/**
* The spelling to hand the CLI for one selector id.
* @param id - the id DSH persisted on the session.
* @returns the CLI's own id, or the selector id itself when the lineup does not
*   cover it -- the seed vocabulary is made of spellings the CLI accepts, and a
*   session persisted before this plugin aliased anything already holds one.
*/
function claudeModelValue(id) {
	return claudeModelRow(id)?.value ?? id;
}
//#endregion
//#region src/command-bridge.ts
const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/u;
const MAX_DESCRIPTION_CHARS = 300;
const MAX_HINT_CHARS = 120;
/** DSH registry names reject `:`, but plugin-qualified Claude skills carry it
*  (e.g. `awesome-skills:ci-deploy`). Derive a registry-safe public name while
*  forwarding keeps the exact Claude-side name. */
function registryName(claudeName) {
	if (COMMAND_NAME.test(claudeName)) return claudeName;
	const short = claudeName.includes(":") ? claudeName.slice(claudeName.lastIndexOf(":") + 1) : void 0;
	if (short !== void 0 && COMMAND_NAME.test(short)) return short;
	const sanitized = claudeName.replaceAll(":", "-").toLowerCase();
	return COMMAND_NAME.test(sanitized) ? sanitized : void 0;
}
/**
* Names registered as CLIENT-side commandUi contributions (not host
* commands). The DSH web command palette fails its whole command group when
* a host command name equals a contribution name
* ("contribution /model collides with a host command"), so these can never
* be registered by this bridge. Keep in sync with the client bundles:
* dsh-client-ui-model-selection registers "model".
*/
const CLIENT_CONTRIBUTION_NAMES = /* @__PURE__ */ new Set([
	"model",
	"settings",
	"compact",
	"plan",
	"clear",
	"export"
]);
/**
* Cordis service name the preset route provides (behind an entry-local
* isolate realm, so each session gets its own instance) and the host reads
* back with the agent-preset registry's `serviceFor(agent, name)`
* — the supported cross-scope read for callers that already hold the agent.
*/
const CLAUDE_COMMANDS_SERVICE = "claudeCommands";
function bounded(value, maxChars) {
	return redactText(value, maxChars);
}
function projectClaudeCommands(catalog, target) {
	const reservedNames = new Set(target.list().map((command) => command.name));
	for (const name of CLIENT_CONTRIBUTION_NAMES) reservedNames.add(name);
	const assigned = /* @__PURE__ */ new Set();
	const views = [];
	for (const command of catalog) {
		const names = [command.name, ...command.aliases ?? []];
		const commandBases = /* @__PURE__ */ new Set();
		for (const claudeName of names) {
			const base = registryName(claudeName);
			if (base === void 0 || commandBases.has(base)) continue;
			commandBases.add(base);
			let publicName = base;
			let prefixed = false;
			if (reservedNames.has(publicName) || assigned.has(publicName)) {
				publicName = `claude-${base}`;
				prefixed = true;
			}
			if (!COMMAND_NAME.test(publicName) || reservedNames.has(publicName) || assigned.has(publicName)) continue;
			const description = bounded(command.description || `Claude Code /${command.name}`, MAX_DESCRIPTION_CHARS);
			const hint = bounded(command.argumentHint ?? "", MAX_HINT_CHARS);
			views.push({
				publicName,
				claudeName,
				description,
				...hint.length === 0 ? {} : { hint },
				prefixed
			});
			assigned.add(publicName);
		}
	}
	return views;
}
//#endregion
export { setClaudeProviderRoutes as _, claudeLineupKnown as a, claudeModelValue as c, claudeProviderRoutes as d, ensureClaudeModels as f, recordClaudeModels as g, probeClaudeModels as h, canonicalClaudeSelection as i, claudeModelsOf as l, onClaudeLineup as m, projectClaudeCommands as n, claudeLineupProviders as o, latestClaudeModels as p, canonicalClaudeModelId as r, claudeModelRow as s, CLAUDE_COMMANDS_SERVICE as t, claudeProviderName as u };

//# sourceMappingURL=command-bridge-DRxVa9Tq.mjs.map