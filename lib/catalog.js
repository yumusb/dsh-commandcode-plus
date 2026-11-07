// @ts-check
/**
 * Model facts: Command Code's own live model list, the public `models.dev`
 * catalog, and whatever the user overrides.
 *
 * There is deliberately NO built-in model table. A hand-maintained snapshot of
 * a gateway's models goes stale silently — it mislabels modalities and
 * predates models the gateway now serves — and it duplicates a source that
 * publishes itself. Instead:
 *
 *   1. `GET /provider/v1/models` (unauthenticated) is authoritative for which
 *      models exist, their display names, their context length, and — through
 *      `supported_endpoints` — WHICH WIRE each one is served on;
 *   2. the live `models.dev` catalog (see `modelsdev.js`) fills in what the
 *      gateway does not publish: output caps, modalities, thinking levels;
 *   3. a configured entry overrides both field by field;
 *   4. what the card writes back to settings is a COMPLETE entry, so a
 *      deployment that is offline still serves exactly what it enabled.
 *
 * Per-model protocol is the capability this plugin exists for: Command Code
 * serves Claude models on the Anthropic Messages wire and everything else on
 * chat completions (with `/responses` also offered for GPT models), and it
 * validates that split server-side. Neither the model id nor its vendor decides
 * it reliably, so it is read from the gateway's own `supported_endpoints`.
 *
 * @module dsh-commandcode-plus/catalog
 */

/**
 * The UI language for capability tags. DSH stores its own preference in the
 * `locale` settings namespace; an unknown or absent value falls back to `zh`,
 * matching the rest of the harness.
 * @param {unknown} preference
 * @returns {"zh"|"en"}
 */
export function normalizeLocale(preference) {
	return preference === "en" ? "en" : "zh";
}

/**
 * Capability tag labels per language. The tags describe the MODEL, so they are
 * rendered in the active UI language rather than stored — a stored tag would go
 * stale the moment the user switches language.
 */
const CAPABILITY_TAGS = Object.freeze({
	zh: { reasoning: "推理", image: "图文" },
	en: { reasoning: "Reasoning", image: "Image" }
});

/**
 * The capability tags for one model, in the active language.
 * @param {{ reasoning?: boolean, input?: readonly string[] } | undefined} cap
 * @param {"zh"|"en"} [locale]
 * @returns {string[]}
 */
export function capabilityTags(cap, locale = "zh") {
	const labels = CAPABILITY_TAGS[locale] ?? CAPABILITY_TAGS.zh;
	const tags = [];
	if (cap?.reasoning === true) tags.push(labels.reasoning);
	if (Array.isArray(cap?.input) && cap.input.includes("image")) tags.push(labels.image);
	return tags;
}

/**
 * The user-facing display name for one entry: the vendor name plus the
 * capability tags, in the active language. This is what the model picker
 * renders — image support in particular has no other indicator there, since
 * the picker reads `reasoning`/`efforts` but not `inputModalities`.
 * @param {{ name?: string, reasoning?: boolean, input?: readonly string[] } | undefined} cap
 * @param {"zh"|"en"} [locale]
 * @returns {string|undefined}
 */
export function displayName(cap, locale = "zh") {
	if (cap?.name === undefined) return undefined;
	const tags = capabilityTags(cap, locale);
	return tags.length > 0 ? `${cap.name} · ${tags.join(" · ")}` : cap.name;
}

/**
 * Plan ranks, in the gateway's own order (the CLI's `Xr` list): a model whose
 * `minimumPlan` ranks above the account's plan is locked for that account.
 * `individual-ultra` is the 20× Max tier; `teams-pro` is the top team tier.
 */
export const PLAN_ORDER = Object.freeze([
	"individual-go",
	"individual-go-v1",
	"individual-goat",
	"individual-pro",
	"individual-pro-v1",
	"individual-provider",
	"individual-max",
	"individual-ultra",
	"teams-pro"
]);

/**
 * The rank of a plan id, or -1 when it is not a plan this build knows. Unknown
 * plans never lock anything: hiding a model because of an unrecognized plan id
 * would be a guess, and the gateway is the one that gets to refuse.
 * @param {unknown} planId
 * @returns {number}
 */
export function planRank(planId) {
	return typeof planId === "string" ? PLAN_ORDER.indexOf(planId) : -1;
}

/**
 * Whether an account on `accountPlan` can call a model whose catalog entry
 * declares `minimumPlan`. An absent requirement or an unknown plan on either
 * side means "not locked".
 * @param {unknown} minimumPlan
 * @param {unknown} accountPlan
 * @returns {boolean}
 */
export function isPlanLocked(minimumPlan, accountPlan) {
	const need = planRank(minimumPlan);
	const have = planRank(accountPlan);
	if (need < 0 || have < 0) return false;
	return need > have;
}

/**
 * The wire protocol a set of gateway endpoints implies.
 *
 * The gateway lists every endpoint a model answers on, and some models answer
 * on two (`/chat/completions` and `/responses`). Preference order is
 * deliberate: Messages wins because those models reject the OpenAI wires;
 * chat completions beats `/responses` because it is the documented surface and
 * the one every OpenAI-compatible client uses, while `/responses` is offered
 * for the same models as a newer alternative.
 * @param {unknown} endpoints - `supported_endpoints` from the gateway.
 * @returns {"openai-completions"|"anthropic-messages"|"openai-responses"|undefined}
 */
export function protocolForEndpoints(endpoints) {
	if (!Array.isArray(endpoints)) return undefined;
	const listed = endpoints.filter((endpoint) => typeof endpoint === "string");
	if (listed.includes("/messages")) return "anthropic-messages";
	if (listed.includes("/chat/completions")) return "openai-completions";
	if (listed.includes("/responses")) return "openai-responses";
	return undefined;
}

/**
 * The gateway's own client-view catalog, which is where the official CLI gets
 * every capability fact it shows:
 *
 *   `GET {base}/models?view=client` (the CLI's `Oo` constant) returns
 *   `{ schemaVersion, catalogVersion, refreshAfterSeconds, roles, data: [...] }`
 *   and each row carries `inputModalities`, `reasoningEfforts`, `category`,
 *   `minimumPlan`, `pricing`, `context_length`, `maxOutputTokens`,
 *   `display{label,description,group,badge}` and `aliases`.
 *
 * This is the answer to "can this model see images": the CLI derives
 * `textOnly = inputModalities !== null && !inputModalities.includes("image")`
 * from exactly this field. The catalog is unauthenticated, ETag-refreshable
 * (send `if-none-match: "<catalogVersion>"`, a 304 means unchanged) and the CLI
 * refreshes it every `refreshAfterSeconds` (900).
 *
 * The plain `/models` list stays in use for one thing this catalog does not
 * carry: which wire protocol each model answers (`supported_endpoints`).
 */
export const CLIENT_CATALOG_VIEW = "?view=client";

/**
 * Normalize one client-view catalog row into the plugin's catalog shape.
 * Absent facts stay absent so the merge can fall through to another source.
 * @param {Record<string, unknown>} row
 * @returns {{ id: string, entry: import("./modelsdev.js").ExternalEntry } | undefined}
 */
export function normalizeClientModel(row) {
	const id = typeof row.id === "string" && row.id.length > 0 ? row.id : undefined;
	if (id === undefined) return undefined;
	const display = row.display !== null && typeof row.display === "object" ? /** @type {any} */ (row.display) : {};
	const name = typeof row.name === "string" && row.name.length > 0
		? row.name
		: typeof display.label === "string" && display.label.length > 0 ? display.label : undefined;
	const contextLength = row.context_length;
	const contextWindow = typeof contextLength === "number" && Number.isInteger(contextLength) && contextLength > 0
		? contextLength
		: undefined;
	const maxOutput = row.maxOutputTokens;
	const maxTokens = typeof maxOutput === "number" && Number.isInteger(maxOutput) && maxOutput > 0 ? maxOutput : undefined;
	// THE multimodal fact: the official list of accepted input modalities
	const input = Array.isArray(row.inputModalities)
		? row.inputModalities.filter((modality) => modality === "text" || modality === "image")
		: undefined;
	const declaredEfforts = Array.isArray(row.reasoningEfforts)
		? row.reasoningEfforts.filter((effort) => typeof effort === "string" && effort.length > 0)
		: undefined;
	// "off" is the model's own off value in this catalog, not a selectable level
	const efforts = declaredEfforts === undefined
		? undefined
		: declaredEfforts.filter((effort) => effort !== "off");
	const offWire = declaredEfforts?.includes("off") === true ? "off" : undefined;
	/** @type {Record<string, unknown>} */
	const entry = {
		...(name !== undefined ? { name } : {}),
		...(contextWindow !== undefined ? { contextWindow } : {}),
		...(maxTokens !== undefined ? { maxTokens } : {}),
		...(input !== undefined ? { input } : {}),
		...(efforts !== undefined && efforts.length > 0 ? { efforts, reasoning: true } : {}),
		...(offWire !== undefined ? { offWire } : {}),
		...(typeof row.category === "string" && row.category.length > 0 ? { category: row.category } : {}),
		...(typeof row.minimumPlan === "string" && row.minimumPlan.length > 0 ? { minimumPlan: row.minimumPlan } : {}),
		...(typeof display.group === "string" && display.group.length > 0 ? { group: display.group } : {}),
		...(typeof display.description === "string" && display.description.length > 0 ? { description: display.description } : {}),
		...(typeof display.badge === "string" && display.badge.length > 0 ? { badge: display.badge } : {}),
		...(Array.isArray(row.aliases) ? { aliases: row.aliases.filter((alias) => typeof alias === "string" && alias.length > 0) } : {}),
		// The CLI hides retired/free-preview rows with this flag; a visible
		// client-only row is a real, callable model the plain list has not
		// caught up with yet.
		...(row.hidden === true ? { hidden: true } : {}),
		...(typeof display.notice === "string" && display.notice.length > 0 ? { notice: display.notice } : {}),
		...(Array.isArray(declaredEfforts) ? { declaredEfforts } : {})
	};
	return { id, entry: /** @type {import("./modelsdev.js").ExternalEntry} */ (entry) };
}

/**
 * The whole client-view catalog as an id → entry map.
 * @param {unknown} payload
 * @returns {Map<string, import("./modelsdev.js").ExternalEntry>}
 */
export function extractClientCatalog(payload) {
	/** @type {Map<string, import("./modelsdev.js").ExternalEntry>} */
	const catalog = new Map();
	const data = /** @type {any} */ (payload)?.data;
	if (!Array.isArray(data)) return catalog;
	for (const row of data) {
		if (row === null || typeof row !== "object") continue;
		const normalized = normalizeClientModel(/** @type {Record<string, unknown>} */ (row));
		if (normalized === undefined) continue;
		catalog.set(normalized.id, normalized.entry);
	}
	return catalog;
}

/**
 * Fetch the client-view catalog.
 *
 * `etag` is the previously seen `catalogVersion`; when the gateway answers 304
 * the caller keeps its existing entries. A response without a usable `data`
 * array is an error, so a partially broken document cannot silently blank the
 * capability data.
 * @param {string} baseURL
 * @param {{ timeoutMs?: number, retries?: number, etag?: string }} [options]
 * @returns {Promise<{ notModified: boolean, catalogVersion: string|null, refreshAfterSeconds: number|null, catalog: Map<string, import("./modelsdev.js").ExternalEntry> }>}
 */
export async function fetchClientCatalog(baseURL, { timeoutMs = 15000, retries = 2, etag } = {}) {
	const url = `${String(baseURL).replace(/\/+$/, "")}/models${CLIENT_CATALOG_VIEW}`;
	/** @type {unknown} */
	let lastError;
	for (let attempt = 0; attempt <= retries; attempt += 1) {
		try {
			const res = await fetch(url, {
				headers: {
					accept: "application/json",
					...(typeof etag === "string" && etag.length > 0 ? { "if-none-match": `"${etag}"` } : {})
				},
				signal: AbortSignal.timeout(timeoutMs)
			});
			if (res.status === 304) {
				return { notModified: true, catalogVersion: etag ?? null, refreshAfterSeconds: null, catalog: new Map() };
			}
			if (!res.ok) throw new Error(`gateway /models?view=client ${res.status}`);
			const payload = /** @type {any} */ (await res.json());
			const catalog = extractClientCatalog(payload);
			if (catalog.size === 0) throw new Error("gateway client catalog is empty");
			return {
				notModified: false,
				catalogVersion: typeof payload?.catalogVersion === "string" ? payload.catalogVersion : null,
				refreshAfterSeconds: Number.isInteger(payload?.refreshAfterSeconds) ? payload.refreshAfterSeconds : null,
				catalog
			};
		} catch (error) {
			lastError = error;
			if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
		}
	}
	throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Normalize one gateway row into the plugin's catalog shape. Only facts the row
 * actually carries become fields, so the merge never overwrites a catalog value
 * with `undefined`.
 * @param {Record<string, unknown>} row - one entry of `GET /models`' `data`.
 * @returns {{ id: string, entry: import("./modelsdev.js").ExternalEntry } | undefined}
 */
export function normalizeLiveModel(row) {
	const id = typeof row.id === "string" && row.id.length > 0 ? row.id : undefined;
	if (id === undefined) return undefined;
	const name = typeof row.name === "string" && row.name.length > 0 ? row.name : undefined;
	const contextLength = row.context_length;
	const contextWindow = typeof contextLength === "number" && Number.isInteger(contextLength) && contextLength > 0
		? contextLength
		: undefined;
	const api = protocolForEndpoints(row.supported_endpoints);
	return {
		id,
		entry: {
			...(name !== undefined ? { name } : {}),
			...(contextWindow !== undefined ? { contextWindow } : {}),
			...(api !== undefined ? { api } : {})
		}
	};
}

/**
 * Merge the gateway's live list over the public catalog.
 *
 * The gateway decides WHO exists and ON WHICH WIRE; `models.dev` contributes
 * the capability facts the gateway hides. Catalog entries for ids the gateway
 * does not list are kept in the map (a configured entry may still name one,
 * and its stored fields resolve from them when offline) but are NOT candidates:
 * the gateway is the authority on what can currently be called.
 *
 * @param {ReadonlyArray<Record<string, unknown>>} liveRows - raw `GET /models` rows.
 * @param {Map<string, import("./modelsdev.js").ExternalEntry>} [devEntries] - public catalog.
 * @param {Map<string, import("./modelsdev.js").ExternalEntry>} [canonicalIndex] -
 *   cross-provider capabilities keyed by `canonical_model_id`, used only when the
 *   `commandcode` section does not list a live model.
 * @returns {{ catalog: Map<string, import("./modelsdev.js").ExternalEntry>, liveIds: string[], capabilitiesUnknown: string[], clientOnlyVisible: string[], clientOnlyHidden: string[] }}
 */
export function mergeCatalog(liveRows, devEntries, canonicalIndex, clientEntries) {
	/** @type {Map<string, import("./modelsdev.js").ExternalEntry>} */
	const catalog = new Map(devEntries ?? []);
	/** @type {string[]} */
	const liveIds = [];
	/** @type {string[]} */
	const capabilitiesUnknown = [];
	/** @type {string[]} */
	const clientOnlyVisible = [];
	/** @type {string[]} */
	const clientOnlyHidden = [];
	for (const row of liveRows) {
		if (row === null || typeof row !== "object") continue;
		const normalized = normalizeLiveModel(/** @type {Record<string, unknown>} */ (row));
		if (normalized === undefined) continue;
		if (liveIds.includes(normalized.id)) continue;
		liveIds.push(normalized.id);
		// Capabilities come from the `commandcode` entry; when that section does
		// not list the model yet, the first-party entry named by its
		// `canonical_model_id` is used instead. A model with NEITHER is reported
		// as unknown rather than assumed text-only — the wire protocol always
		// comes from the gateway, so an undocumented model still works, it just
		// cannot be advertised as image-capable on a guess.
		const documented = catalog.get(normalized.id);
		const canonical = documented === undefined && canonicalIndex !== undefined
			? canonicalIndex.get(normalized.id)
			: undefined;
		// The gateway's own client-view catalog is the authoritative capability
		// source (it is what the official CLI reads); models.dev and the
		// canonical index only fill what it does not carry, and the plain list
		// contributes the wire protocol last.
		const client = clientEntries?.get(normalized.id);
		const merged = { ...(documented ?? canonical ?? {}), ...(client ?? {}), ...normalized.entry };
		catalog.set(normalized.id, merged);
		if (merged.input === undefined) capabilitiesUnknown.push(normalized.id);
	}
	// Rows the client catalog carries but the plain Provider list does not:
	// hidden ones are retired free previews (verified 403 on both transports),
	// visible ones are real models the plain list has not caught up with.
	for (const [id, entry] of clientEntries ?? []) {
		if (liveIds.includes(id)) continue;
		if (entry.hidden === true) clientOnlyHidden.push(id);
		else clientOnlyVisible.push(id);
	}
	return { catalog, liveIds, capabilitiesUnknown, clientOnlyVisible, clientOnlyHidden };
}

/**
 * Fetch the gateway's live model list. The endpoint is unauthenticated, which
 * is why the card can show candidates before a key is stored.
 * @param {string} baseURL - configured base, e.g. `https://api.commandcode.ai/provider/v1`.
 * @param {{ timeoutMs?: number, retries?: number }} [options]
 * @returns {Promise<Array<Record<string, unknown>>>}
 * @throws when the list cannot be read after the allowed attempts.
 */
export async function fetchLiveModels(baseURL, { timeoutMs = 15000, retries = 2 } = {}) {
	const url = `${String(baseURL).replace(/\/+$/, "")}/models`;
	/** @type {unknown} */
	let lastError;
	for (let attempt = 0; attempt <= retries; attempt += 1) {
		try {
			const res = await fetch(url, {
				headers: { accept: "application/json" },
				signal: AbortSignal.timeout(timeoutMs)
			});
			if (!res.ok) throw new Error(`gateway /models ${res.status}`);
			const payload = /** @type {any} */ (await res.json());
			const rows = payload?.data;
			if (!Array.isArray(rows)) throw new Error("gateway /models payload has no data array");
			return rows;
		} catch (error) {
			lastError = error;
			if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
		}
	}
	throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * A configured modalities list, or `undefined` when it declares nothing.
 *
 * An EMPTY array means "states no answer" in this vocabulary, not "accepts no
 * input": a configuration migrated from an `llm-pi-ai` route carries
 * `input: []` on every entry, and pi-ai reads that as "defer to the catalog".
 * Reading it literally here would silently strip image support from every
 * migrated model, so an empty list falls through to the catalog exactly as an
 * absent one does.
 * @param {unknown} value
 * @returns {readonly string[]|undefined}
 */
function declaredInput(value) {
	return Array.isArray(value) && value.length > 0 ? value : undefined;
}

/**
 * The catalog entry for one id, or an empty object when the catalog does not
 * describe it (an unlisted model is still callable by id).
 * @param {string} id
 * @param {Map<string, import("./modelsdev.js").ExternalEntry>} [catalog]
 * @returns {import("./modelsdev.js").ExternalEntry}
 */
function entryOf(id, catalog) {
	return catalog?.get(id) ?? {};
}

/**
 * Merge one configured entry over the catalog facts. Precedence: the user's
 * explicit entry wins field by field, then the catalog, then the documented
 * defaults.
 * @param {string} id
 * @param {Record<string, unknown> & { id?: string }} [entry] - user config entry.
 * @param {Map<string, import("./modelsdev.js").ExternalEntry>} [catalog] - merged catalog, when loaded.
 * @param {"zh"|"en"} [locale] - language for the capability tags.
 * @returns {{ name: string|undefined, contextWindow: number|undefined, maxTokens: number|undefined, input: readonly string[]|undefined, reasoning: boolean|undefined, efforts: readonly string[]|undefined, offWire: string|null, api: string|undefined }}
 */
export function resolveEntry(id, entry, catalog, locale = "zh") {
	const cap = entryOf(id, catalog);
	const efforts = entry?.efforts ?? cap.efforts;
	// The stored name is the plain catalog name (settings stay locale-neutral).
	// Tags are added here, in the active language, so switching language updates
	// the picker without rewriting settings. A name the user customized is
	// shown verbatim — only a name that is still the catalog's gets tags.
	const base = entry?.name ?? cap.name;
	const isCatalogName = cap.name !== undefined && base === cap.name;
	return {
		name: base === undefined ? undefined : isCatalogName ? displayName(cap, locale) : base,
		contextWindow: /** @type {any} */ (entry?.contextWindow) ?? cap.contextWindow,
		maxTokens: /** @type {any} */ (entry?.maxTokens) ?? cap.maxTokens,
		input: declaredInput(entry?.input) ?? cap.input,
		reasoning: /** @type {any} */ (entry?.reasoning) ?? cap.reasoning,
		efforts: Array.isArray(efforts) ? efforts : undefined,
		offWire: /** @type {any} */ (entry?.offWire) ?? cap.offWire ?? null,
		minimumPlan: /** @type {any} */ (entry?.minimumPlan) ?? cap.minimumPlan,
		category: /** @type {any} */ (entry?.category) ?? cap.category,
		group: /** @type {any} */ (entry?.group) ?? cap.group,
		description: /** @type {any} */ (entry?.description) ?? cap.description,
		// no protocol default here: `pi-wire` refuses an unknown protocol loudly
		// rather than guessing a wire and failing obscurely at the gateway
		api: /** @type {any} */ (entry?.api) ?? cap.api
	};
}

/**
 * The settings-entry fields for one model: the plain display name, the
 * capacities the catalog knows, and the WIRE PROTOCOL.
 *
 * The name is deliberately WITHOUT capability tags: settings are persisted and
 * shared, so a localized tag baked in here would go stale the moment the UI
 * language changed. `resolveEntry` adds them at render time instead.
 *
 * `api` matters most: it is the field that makes a stored entry
 * self-sufficient. An entry without it would fall back to a default wire and
 * silently break a Claude model (messages) or a GPT model (responses) whenever
 * the live catalog is unavailable.
 * @param {string} id
 * @param {Map<string, import("./modelsdev.js").ExternalEntry>} [catalog]
 * @returns {Record<string, unknown> & { id: string }}
 */
export function catalogEntryFields(id, catalog) {
	const cap = entryOf(id, catalog);
	const name = cap.name;
	return {
		id,
		...(name !== undefined ? { name } : {}),
		...(cap.contextWindow !== undefined ? { contextWindow: cap.contextWindow } : {}),
		...(cap.maxTokens !== undefined ? { maxTokens: cap.maxTokens } : {}),
		...(Array.isArray(cap.input) && cap.input.length > 0 ? { input: [...cap.input] } : {}),
		...(cap.reasoning !== undefined ? { reasoning: cap.reasoning } : {}),
		...(Array.isArray(cap.efforts) && cap.efforts.length > 0 ? { efforts: [...cap.efforts] } : {}),
		...(cap.offWire !== undefined ? { offWire: cap.offWire } : {}),
		// `minimumPlan`/`category`/`group`/`description` are deliberately NOT
		// persisted: the settings schema does not model them and a stored copy
		// would go stale the moment the gateway changes plan gating. The card
		// reads them from the live catalog via `resolveEntry`.
		...(cap.api !== undefined ? { api: cap.api } : {})
	};
}

/**
 * The model entries a route actually serves.
 *
 * `modelSource` disambiguates an empty list, which would otherwise be
 * overloaded: under `catalog` it means "I have not chosen, serve everything the
 * gateway lists", while under `selected` it means "I chose nothing" — the state
 * a user reaches by unchecking every model and applying. Without the
 * distinction, disabling the last model would silently re-enable everything.
 * @param {ReadonlyArray<Record<string, unknown> & { id: string }>} configured
 * @param {string} [modelSource] - "catalog" (default) or "selected".
 * @param {ReadonlyArray<string>} [liveIds] - ids the gateway lists, in its order.
 * @returns {Array<Record<string, unknown> & { id: string }>}
 */
export function servedEntries(configured, modelSource, liveIds) {
	if (modelSource === "selected") return [...configured];
	if (configured.length > 0) return [...configured];
	return catalogIds(liveIds).map((id) => ({ id }));
}

/**
 * Every model id the gateway lists, in gateway order. Empty when the list has
 * not loaded — there is no offline model list by design, only the entries the
 * user has configured.
 * @param {ReadonlyArray<string>} [liveIds]
 * @returns {string[]}
 */
export function catalogIds(liveIds) {
	return liveIds === undefined ? [] : [...liveIds];
}
