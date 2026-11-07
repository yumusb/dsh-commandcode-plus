// @ts-check
/**
 * Live model metadata from the public `models.dev` catalog.
 *
 * Command Code's own `GET /provider/v1/models` is good but incomplete: it
 * publishes `id`, `name`, `context_length` and `supported_endpoints`, yet says
 * nothing about how many tokens a model may output, whether it accepts images,
 * or which thinking levels it offers. `models.dev` publishes a `commandcode`
 * provider with exactly those fields:
 *
 *   - `name`
 *   - `modalities.input`  → text / image / video / pdf
 *   - `limit.context` and `limit.output`
 *   - `reasoning` + `reasoning_options[].values` → thinking levels
 *   - `provider.npm`      → which wire protocol the model is served on
 *
 * The gateway's `supported_endpoints` is the more authoritative statement about
 * the wire (it is the server's own claim), so `catalog.js` prefers it and uses
 * this catalog only as the fallback; everything else comes from here.
 *
 * There is no built-in snapshot: a hand-maintained table drifts silently (see
 * `catalog.js`).
 *
 * @module dsh-commandcode-plus/modelsdev
 */

/** Where the public provider/model catalog lives. */
export const MODELS_DEV_URL = "https://models.dev/api.json";

/** The provider key this plugin's route mirrors in that catalog. */
export const MODELS_DEV_PROVIDER = "commandcode";

/**
 * Wire protocol per AI SDK package, which is how the catalog publishes each
 * model's protocol: the provider names a default (`npm`) and a model overrides
 * it with its own `provider.npm`.
 *
 * Command Code's provider default is `@ai-sdk/openai-compatible`; the Claude
 * models override it with `@ai-sdk/anthropic` because the gateway validates
 * that split server-side (a Claude model sent to `/chat/completions` errors).
 * @type {Record<string, "openai-completions"|"anthropic-messages"|"openai-responses">}
 */
const PROTOCOL_BY_NPM = {
	"@ai-sdk/openai-compatible": "openai-completions",
	"@ai-sdk/anthropic": "anthropic-messages",
	"@ai-sdk/openai": "openai-responses"
};

/**
 * Map one AI SDK package name to a wire protocol.
 * @param {unknown} npm
 * @returns {"openai-completions"|"anthropic-messages"|"openai-responses"|undefined}
 */
export function protocolForNpm(npm) {
	return typeof npm === "string" ? PROTOCOL_BY_NPM[npm] : undefined;
}

/**
 * One model's metadata, normalized to the plugin's internal catalog shape.
 * @typedef {object} ExternalEntry
 * @property {string} [name]
 * @property {number} [contextWindow]
 * @property {number} [maxTokens]
 * @property {readonly ("text"|"image")[]} [input]
 * @property {boolean} [reasoning]
 * @property {readonly string[]} [efforts]
 * @property {string} [offWire] - the model's "off" wire value ("none"), when the catalog names one.
 * @property {"openai-completions"|"anthropic-messages"|"openai-responses"} [api] - the wire protocol this model is served on.
 * @property {string} [minimumPlan] - plan id that unlocks the model (client catalog).
 * @property {string} [category] - "opensource" | "premium" (client catalog).
 * @property {string} [group] - display group, e.g. "Anthropic" (client catalog).
 * @property {string} [description] - one-line vendor description (client catalog).
 * @property {string} [badge] - display badge (client catalog).
 * @property {readonly string[]} [aliases] - alternative ids the gateway accepts (client catalog).
 * @property {readonly string[]} [declaredEfforts] - the catalog's raw effort list, including "off" (client catalog).
 * @property {boolean} [hidden] - the CLI's own "do not offer this" flag (retired/free preview).
 * @property {string} [notice] - display notice the CLI shows for the model.
 */

/**
 * Keep only the modalities this plugin's wires can actually carry. The catalog
 * also lists `video`/`pdf`, which neither the chat-completions nor the
 * messages request path here implements; claiming them would admit content the
 * adapter then refuses mid-turn.
 * @param {unknown} modalities - `model.modalities.input`.
 * @returns {readonly ("text"|"image")[]}
 */
export function supportedModalities(modalities) {
	if (!Array.isArray(modalities)) return [];
	/** @type {Array<"text"|"image">} */
	const kept = [];
	for (const modality of modalities) {
		if ((modality === "text" || modality === "image") && !kept.includes(modality)) kept.push(modality);
	}
	return kept;
}

/**
 * Flatten the catalog's `reasoning_options` into the plugin's effort-id list.
 * Only `type: "effort"` options name selectable levels; budgets and other
 * option kinds are not user-selectable thoughts here.
 *
 * `"none"` is not a selectable level — it is the catalog's spelling for the
 * model's *off* wire value, so it is pulled out separately as `offWire`.
 * @param {unknown} options - `model.reasoning_options`.
 * @returns {{ efforts: readonly string[], offWire: string|undefined }}
 */
export function effortLevels(options) {
	if (!Array.isArray(options)) return { efforts: [], offWire: undefined };
	/** @type {string[]} */
	const levels = [];
	/** @type {string|undefined} */
	let offWire;
	for (const option of options) {
		if (option === null || typeof option !== "object") continue;
		const values = /** @type {any} */ (option).values;
		if (!Array.isArray(values)) continue;
		for (const value of values) {
			if (typeof value !== "string" || value.length === 0) continue;
			if (value === "none") offWire = "none";
			else if (!levels.includes(value)) levels.push(value);
		}
	}
	return { efforts: levels, offWire };
}

/**
 * Normalize one catalog model entry. Only facts the catalog actually publishes
 * become fields; anything absent stays absent so the merge never overwrites a
 * live value with `undefined`.
 *
 * `defaultProtocol` comes from the provider's own `npm`: a model without a
 * `provider.npm` override is served on the provider default.
 * @param {Record<string, unknown>} model
 * @param {"openai-completions"|"anthropic-messages"|"openai-responses"} [defaultProtocol]
 * @returns {ExternalEntry}
 */
export function normalizeModel(model, defaultProtocol) {
	const limit = /** @type {any} */ (model).limit;
	const name = typeof model.name === "string" && model.name.length > 0 ? model.name : undefined;
	const contextWindow = Number.isInteger(limit?.context) && limit.context > 0 ? limit.context : undefined;
	const maxTokens = Number.isInteger(limit?.output) && limit.output > 0 ? limit.output : undefined;
	const input = supportedModalities(/** @type {any} */ (model).modalities?.input);
	const { efforts, offWire } = effortLevels(/** @type {any} */ (model).reasoning_options);
	// per-model protocol: its own `provider.npm` override, else the provider default
	const api = protocolForNpm(/** @type {any} */ (model).provider?.npm) ?? defaultProtocol;
	return {
		...(api !== undefined ? { api } : {}),
		...(name !== undefined ? { name } : {}),
		...(contextWindow !== undefined ? { contextWindow } : {}),
		...(maxTokens !== undefined ? { maxTokens } : {}),
		...(input.length > 0 ? { input } : {}),
		...(typeof model.reasoning === "boolean" ? { reasoning: model.reasoning } : {}),
		...(efforts.length > 0 ? { efforts } : {}),
		...(offWire !== undefined ? { offWire } : {})
	};
}

/**
 * Extract the whole `commandcode` catalog as an id → metadata map.
 * @param {unknown} payload - the parsed `models.dev/api.json` document.
 * @returns {Map<string, ExternalEntry>}
 */
export function extractCatalog(payload) {
	/** @type {Map<string, ExternalEntry>} */
	const catalog = new Map();
	if (payload === null || typeof payload !== "object") return catalog;
	const provider = /** @type {any} */ (payload)[MODELS_DEV_PROVIDER];
	const models = provider?.models;
	if (models === null || typeof models !== "object") return catalog;
	// the provider names its own default protocol; models override it
	const defaultProtocol = protocolForNpm(provider?.npm);
	for (const [id, model] of Object.entries(models)) {
		if (id.length === 0 || model === null || typeof model !== "object") continue;
		catalog.set(id, normalizeModel(/** @type {Record<string, unknown>} */ (model), defaultProtocol));
	}
	return catalog;
}

/**
 * Capability index for model ids the `commandcode` provider does not list.
 *
 * The gateway serves models faster than `models.dev`'s `commandcode` section
 * gains them (Claude, GPT, DeepSeek, Kimi, Qwen, … all move at different
 * speeds), and every entry carries a `canonical_model_id`. That id lets a
 * gateway model borrow the FIRST-PARTY entry's capabilities — modalities,
 * output limit, thinking levels — from whichever vendor provider documents it,
 * instead of pretending the model is text-only. The wire protocol is never
 * taken from here: the gateway's own `supported_endpoints` is authoritative.
 * @param {unknown} payload
 * @returns {Map<string, ExternalEntry>}
 */
export function extractCanonicalIndex(payload) {
	/** @type {Map<string, ExternalEntry>} */
	const index = new Map();
	if (payload === null || typeof payload !== "object") return index;
	for (const provider of Object.values(/** @type {Record<string, unknown>} */ (payload))) {
		const models = /** @type {any} */ (provider)?.models;
		if (models === null || typeof models !== "object") continue;
		for (const model of Object.values(models)) {
			if (model === null || typeof model !== "object") continue;
			const canonical = /** @type {any} */ (model).canonical_model_id;
			if (typeof canonical !== "string" || canonical.length === 0 || index.has(canonical)) continue;
			// first-party entries are the ones with modalities; keep looking if
			// this one only restates the name
			const entry = normalizeModel(/** @type {Record<string, unknown>} */ (model));
			index.set(canonical, entry);
		}
	}
	return index;
}

/**
 * Fetch the catalog together with the cross-provider capability index.
 * @param {number} timeoutMs
 * @returns {Promise<{ catalog: Map<string, ExternalEntry>, canonical: Map<string, ExternalEntry> }>}
 * @throws when the catalog cannot be reached, parsed, or has no models.
 */
export async function fetchModelsDevBundle(timeoutMs) {
	const res = await fetch(MODELS_DEV_URL, {
		headers: { accept: "application/json" },
		signal: AbortSignal.timeout(timeoutMs)
	});
	if (!res.ok) throw new Error(`models.dev ${res.status}`);
	const payload = await res.json();
	const catalog = extractCatalog(payload);
	if (catalog.size === 0) throw new Error("models.dev catalog has no commandcode models");
	return { catalog, canonical: extractCanonicalIndex(payload) };
}

/**
 * Fetch and normalize the live catalog.
 * @param {number} timeoutMs - per-attempt timeout.
 * @returns {Promise<Map<string, ExternalEntry>>}
 * @throws when the catalog cannot be reached or parsed.
 */
export async function fetchModelsDevCatalog(timeoutMs) {
	return (await fetchModelsDevBundle(timeoutMs)).catalog;
}
