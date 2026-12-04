import { $ as isClaudeProvider, _ as CLAUDE_CODE_PROVIDER_PREFIX, g as CLAUDE_CODE_PROVIDER_NAME, h as CLAUDE_CODE_PROVIDER, s as redactText } from "./events-Cpsy7r4J.mjs";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
//#region src/magpie.ts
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
const QUOTA_PATH = "/v1/magpie/quotas";
const MODELS_PATH = "/v1/models";
const QUOTA_TIMEOUT_MS = 8e3;
const LOOPBACK = /* @__PURE__ */ new Set([
	"127.0.0.1",
	"localhost",
	"[::1]"
]);
/** The upstream key magpie gives the Claude subscription. Its models run on
*  Claude Code's own sign-in, so the gateway's copies of them are not listed. */
const SUBSCRIPTION_UPSTREAM = "claude";
const ONE_MILLION = 1e6;
function record(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
/** The configured gateway, when its address is a local one. A remote address is
*  refused: the key would leave the machine. */
function claudeGateway(url, keyFile) {
	if (url === void 0 || url.length === 0 || keyFile === void 0 || keyFile.length === 0) return void 0;
	try {
		const parsed = new URL(url);
		return LOOPBACK.has(parsed.hostname) ? {
			url: parsed.origin,
			keyFile
		} : void 0;
	} catch {
		return;
	}
}
/** magpie's routing groups (`auto/<model>`). A group of Claude models sends
*  them to the same subscription, by way of a second `claude` process magpie
*  runs, with other upstreams as fallbacks. */
const GROUP_UPSTREAM = "auto";
/** The part after the upstream when the id is the Claude subscription's own
*  model, spelled through the gateway: `claude/<model>`, or a routing group of
*  a Claude model (`auto/claude-opus-5-5`). */
function subscriptionModel(value) {
	const slash = value.indexOf("/");
	if (slash <= 0) return void 0;
	const upstream = value.slice(0, slash);
	const model = value.slice(slash + 1);
	if (upstream === SUBSCRIPTION_UPSTREAM) return model;
	if (upstream === GROUP_UPSTREAM && model.startsWith("claude-")) return model;
}
/** Whether a CLI model id names a gateway upstream: `<upstream>/<model>`, the
*  subscription's own models excepted (see {@link subscriptionModel}). */
function isGatewayModel(value) {
	return value.indexOf("/") > 0 && subscriptionModel(value) === void 0;
}
/** A gateway id for the Claude subscription (`claude/claude-opus-5-5[1m]`,
*  `auto/claude-opus-5-5`), as the model id Claude Code runs on its own
*  sign-in. Other ids unchanged. */
function directClaudeModel(value) {
	return subscriptionModel(value) ?? value;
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
async function claudeSettingsGateway(file = join(homedir(), ".claude", "settings.json")) {
	try {
		const value = record(record(JSON.parse(await readFile(file, "utf8")))?.env)?.ANTHROPIC_BASE_URL;
		return typeof value === "string" && value.trim().length > 0 ? value.trim() : void 0;
	} catch {
		return;
	}
}
/** The message a Claude-model turn fails with while the settings route it elsewhere. */
function routedClaudeModelError(baseUrl) {
	return /* @__PURE__ */ new Error(`dsh-claude: Claude Code's settings send every request to ${baseUrl} (env.ANTHROPIC_BASE_URL in ~/.claude/settings.json), so this Claude model would not run on Claude Code's own sign-in. Turn that routing off (\`magpie claude disconnect\`) or pick a gateway model.`);
}
/**
* The gateway's `GET /v1/models` answer as lineup rows. The id gets `[1m]` for
* a 1M-token context, the spelling magpie used in Claude Code's model picker,
* so a selection saved from that picker still names its row.
*/
function normalizeGatewayModels(value) {
	const list = record(value)?.data;
	if (!Array.isArray(list)) return [];
	const models = [];
	for (const item of list) {
		const row = record(item);
		const id = typeof row?.id === "string" ? row.id : void 0;
		if (row === void 0 || id === void 0 || !isGatewayModel(id)) continue;
		const context = typeof row.context_window === "number" ? row.context_window : void 0;
		const label = typeof row.magpie_label === "string" ? row.magpie_label : typeof row.display_name === "string" ? row.display_name : id;
		const levels = Array.isArray(row.reasoning_levels) ? row.reasoning_levels.filter((level) => typeof level === "string") : [];
		models.push({
			info: {
				value: context !== void 0 && context >= ONE_MILLION ? `${id}[1m]` : id,
				displayName: label,
				description: "via magpie"
			},
			levels
		});
	}
	return models;
}
/** The key in the configured file. A missing or empty file is an error that
*  names the config field, not a bare `ENOENT` in a failed turn. */
async function readGatewayKey(gateway) {
	let key;
	try {
		key = (await readFile(gateway.keyFile, "utf8")).trim();
	} catch (error) {
		throw new Error(`dsh-claude: the gateway key file ${gateway.keyFile} (config gatewayKeyFile) cannot be read: ${error.code ?? String(error)}`);
	}
	if (key.length === 0) throw new Error(`dsh-claude: the gateway key file ${gateway.keyFile} (config gatewayKeyFile) is empty`);
	return key;
}
/** Read the gateway's models with this plugin's key, so the models the key
*  may use are the ones listed (`magpie gateway-key models` narrows both).
*  Undefined when the gateway does not answer or the key cannot be read. */
async function readGatewayModels(gateway, fetcher = fetch) {
	try {
		const key = await readGatewayKey(gateway);
		const response = await fetcher(`${gateway.url}${MODELS_PATH}`, {
			headers: { authorization: `Bearer ${key}` },
			signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS)
		});
		if (!response.ok) return void 0;
		return normalizeGatewayModels(await response.json());
	} catch {
		return;
	}
}
/**
* The environment of a Claude Code process that runs a gateway model. Claude
* Code knows the effort levels of its own models only, so the gateway's levels
* for this model are passed in `CLAUDE_CODE_MODEL_CAPABILITIES`.
* @param levels - the reasoning levels the gateway lists for the model.
*/
async function gatewayProcessEnv(gateway, model, levels) {
	const key = await readGatewayKey(gateway);
	const capabilities = [
		...levels.length > 0 ? ["effort"] : [],
		...levels.includes("xhigh") ? ["xhigh_effort"] : [],
		...levels.includes("max") ? ["max_effort"] : []
	];
	return {
		ANTHROPIC_BASE_URL: gateway.url,
		ANTHROPIC_AUTH_TOKEN: key,
		ANTHROPIC_SMALL_FAST_MODEL: model,
		ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
		ANTHROPIC_DEFAULT_SONNET_MODEL: model,
		ANTHROPIC_DEFAULT_OPUS_MODEL: model,
		ANTHROPIC_DEFAULT_FABLE_MODEL: model,
		...capabilities.length === 0 ? {} : { CLAUDE_CODE_MODEL_CAPABILITIES: `${model.replace(/\[1[mM]\]$/u, "")}=${capabilities.join(",")}` }
	};
}
const FIXED_WINDOW_IDS = {
	"5 hours": "five_hour",
	"7 days": "seven_day"
};
function isoTime(value) {
	if (typeof value !== "string") return void 0;
	const time = Date.parse(value);
	return Number.isFinite(time) ? new Date(time).toISOString() : void 0;
}
/** magpie's quota list as the report the settings card draws. The Claude
*  subscription's windows keep the ids the card translates; every other
*  provider's windows carry the provider's name. */
function normalizeMagpieQuotas(value, fetchedAt) {
	const list = record(value)?.data;
	if (!Array.isArray(list)) return void 0;
	const windows = [];
	let subscription;
	for (const item of list) {
		const quota = record(item);
		if (quota === void 0 || !Array.isArray(quota.windows)) continue;
		const claude = quota.provider === "claude";
		const provider = typeof quota.name === "string" ? quota.name : String(quota.provider ?? "");
		if (claude && typeof quota.plan === "string") subscription = quota.plan;
		for (const entry of quota.windows) {
			const window = record(entry);
			const name = typeof window?.name === "string" ? window.name : void 0;
			if (window === void 0 || name === void 0) continue;
			const used = typeof window.used === "number" && Number.isFinite(window.used) ? Math.min(100, Math.max(0, window.used)) : void 0;
			const resetsAt = isoTime(window.resetsAt);
			if (used === void 0 && resetsAt === void 0) continue;
			const fixed = claude ? FIXED_WINDOW_IDS[name] : void 0;
			const label = claude ? name.replace(/^7 days · /u, "") : `${provider} · ${name}`;
			windows.push({
				id: fixed ?? `magpie:${String(quota.provider)}:${name}`,
				...fixed === void 0 ? { label } : {},
				...used === void 0 ? {} : { utilization: used },
				...resetsAt === void 0 ? {} : { resetsAt }
			});
		}
	}
	return {
		available: windows.length > 0,
		subscription: subscription === void 0 ? "magpie" : `${subscription} · magpie`,
		windows,
		fetchedAt
	};
}
/** Read the quota windows from a local gateway. Undefined when the address
*  is not a magpie gateway (no such route, or another answer shape). */
async function readMagpieQuotas(gatewayUrl, fetchedAt, fetcher = fetch) {
	try {
		const response = await fetcher(`${gatewayUrl}${QUOTA_PATH}`, { signal: AbortSignal.timeout(QUOTA_TIMEOUT_MS) });
		if (!response.ok) return void 0;
		return normalizeMagpieQuotas(await response.json(), fetchedAt);
	} catch {
		return;
	}
}
/** When the Claude subscription's exhausted window starts again (epoch ms):
*  the latest reset among its windows that are fully used. */
function claudeLimitResetAt(report, now) {
	const resets = (report?.windows ?? []).filter((window) => !window.id.startsWith("magpie:") && (window.utilization ?? 0) >= 100 && window.resetsAt !== void 0).map((window) => Date.parse(window.resetsAt)).filter((time) => Number.isFinite(time) && time > now);
	return resets.length === 0 ? void 0 : Math.max(...resets);
}
//#endregion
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
/** The CLI's own rows and the gateway's, kept apart so either can be learned
*  again without the other. The lineup is rebuilt from both. */
let cliModels;
let gatewayModels = [];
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
	cliModels = models;
	rebuildLineup();
}
/**
* Learn the models a local gateway serves for other upstreams. They join the
* lineup after the CLI's own rows once the CLI has reported those.
* @param models - the gateway's rows; an empty list removes them.
*/
function recordGatewayModels(models) {
	gatewayModels = models;
	rebuildLineup();
}
function rebuildLineup() {
	if (cliModels === void 0) return;
	const own = new Set(cliModels.map((row) => row.value));
	const models = [...cliModels, ...gatewayModels.filter((row) => !own.has(row.value))];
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
	const count = (list) => {
		const uses = /* @__PURE__ */ new Map();
		for (const row of list) uses.set(row.name, (uses.get(row.name) ?? 0) + 1);
		return uses;
	};
	const first = count(rows);
	const widened = rows.map((row) => (first.get(row.name) ?? 0) > 1 && WIDE_ROUTE.test(row.id) ? {
		...row,
		name: `${row.name} (1M context)`
	} : row);
	const second = count(widened);
	return widened.map((row) => (second.get(row.name) ?? 0) > 1 ? {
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
	const row = claudeModelRow(selection.model) ?? claudeModelRow(directClaudeModel(selection.model));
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
	return directClaudeModel(claudeModelRow(id)?.value ?? id);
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
export { isGatewayModel as C, routedClaudeModelError as E, gatewayProcessEnv as S, readMagpieQuotas as T, recordGatewayModels as _, claudeLineupKnown as a, claudeLimitResetAt as b, claudeModelValue as c, claudeProviderRoutes as d, ensureClaudeModels as f, recordClaudeModels as g, probeClaudeModels as h, canonicalClaudeSelection as i, claudeModelsOf as l, onClaudeLineup as m, projectClaudeCommands as n, claudeLineupProviders as o, latestClaudeModels as p, canonicalClaudeModelId as r, claudeModelRow as s, CLAUDE_COMMANDS_SERVICE as t, claudeProviderName as u, setClaudeProviderRoutes as v, readGatewayModels as w, claudeSettingsGateway as x, claudeGateway as y };

//# sourceMappingURL=command-bridge-CTGLfZ4M.mjs.map