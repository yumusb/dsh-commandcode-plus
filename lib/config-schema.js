// @ts-check

// A checkout-installed plugin may have no resolvable node_modules, so keep the
// settings schema self-contained (no schemastery import; a hand-rolled
// validator plus the standard descriptor).
//
// The namespace IS the provider profile now: one route, one gateway base, one
// models list. Nothing here touches `llm-pi-ai`.

export const DEFAULTS = Object.freeze({
	providerRoute: "commandcode-plus",
	baseURL: "https://api.commandcode.ai/provider/v1",
	apiKeyEnv: "CMD_API_KEY",
	/**
	 * Which transport the adapter drives.
	 *
	 * `provider` is the documented Provider API (`/provider/v1`) and needs a
	 * plan with API access (Provider / GOAT / Pro / Max / Team). The $1 Go plan
	 * has no API access there — it answers `403 upgrade_required` — and must use
	 * `alpha`, the CLI's own undocumented `/alpha/generate` transport.
	 */
	channel: "provider",
	/**
	 * `x-command-code-version` sent on the alpha transport. The gateway's event
	 * shape is tied to the CLI dialect, so this is a compatibility knob, not a
	 * "latest version" field: do not bump it blindly.
	 */
	alphaVersion: "1.53.1",
	/**
	 * Whether the settings card shows the plan-usage progress bars. The data
	 * comes from Command Code's undocumented billing routes (the same ones the
	 * CLI polls), so the widget is opt-out: an account or a mirror that does not
	 * answer those routes can turn it off without losing the rest of the card.
	 */
	showUsage: true,
	/**
	 * Show only the models the current subscription can actually call. The
	 * gateway's catalog declares each model's `minimumPlan`; when this is on and
	 * the account's plan is known, models above it are hidden from the list
	 * (already-enabled ones stay visible so they can be unchecked). Unknown plan
	 * never hides anything.
	 */
	hideUnavailableModels: true,
	/**
	 * Where the served model list comes from: `catalog` serves everything the
	 * live catalog lists while `models` is empty, `selected` serves EXACTLY
	 * `models` (so an empty list means "nothing enabled" rather than
	 * "everything"). The apply route writes `selected` whenever a user commits a
	 * pick, which is what makes "disable every model" expressible.
	 */
	modelSource: "catalog",
	retries: 3,
	timeoutMs: 15000,
	/**
	 * Per-request timeout for a CHAT call, distinct from `timeoutMs` (metadata
	 * and listing calls).
	 *
	 * This MUST be set: without it the Anthropic SDK falls back to its own
	 * 10-minute default, so a stalled relay hangs the turn for ten minutes and
	 * only then fails. Five minutes still allows a long reasoning turn while
	 * bounding the hang.
	 */
	streamTimeoutMs: 300000,
	defaultContextWindow: 262144,
	defaultMaxTokens: 32768,
	models: Object.freeze([])
});

/** The allowed `modelSource` values. */
export const MODEL_SOURCES = Object.freeze(["catalog", "selected"]);

/**
 * The allowed `channel` values: the documented Provider API, or the CLI's
 * undocumented `/alpha/generate` transport (the only route the $1 Go plan has).
 */
export const CHANNELS = Object.freeze(["provider", "alpha"]);

/**
 * The wire protocols a stored entry may name. Kept here because this schema is
 * deliberately dependency-free; `pi-wire` is the runtime authority and a test
 * asserts the two agree, so a protocol added there cannot be silently
 * unwritable here — which is exactly what happened when `openai-responses` was
 * added: the card could select `grok-4.6`, but the write was refused.
 */
export const WIRE_PROTOCOLS = Object.freeze(["openai-completions", "anthropic-messages", "openai-responses"]);

const SCALARS = Object.freeze({
	providerRoute: "string",
	baseURL: "string",
	apiKeyEnv: "string",
	channel: "string",
	alphaVersion: "string",
	showUsage: "boolean",
	hideUnavailableModels: "boolean",
	modelSource: "string",
	retries: "number",
	timeoutMs: "number",
	streamTimeoutMs: "number",
	defaultContextWindow: "number",
	defaultMaxTokens: "number"
});

/** Optional string fields a model entry may carry (non-empty when present). */
const MODEL_STRINGS = Object.freeze(["name", "offWire"]);

/** Optional positive-integer fields a model entry may carry. */
const MODEL_INTS = Object.freeze(["contextWindow", "maxTokens"]);

/** Optional string-array fields a model entry may carry. */
const MODEL_STRING_ARRAYS = Object.freeze(["input", "efforts"]);

/**
 * Validate one configured model entry. Returns `{ issues }` or `{ entry }`.
 * @param {unknown} entry
 */
function validateModelEntry(entry) {
	if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
		return { issues: [{ message: "expected object", path: [] }] };
	}
	const source = /** @type {Record<string, unknown>} */ (entry);
	if (typeof source.id !== "string" || source.id.length === 0) {
		return { issues: [{ message: "id must be a non-empty string", path: ["id"] }] };
	}
	/** @type {Record<string, unknown>} */
	const value = { id: source.id };
	/** @type {Array<{ message: string, path: string[] }>} */
	const issues = [];
	for (const key of MODEL_STRINGS) {
		const candidate = source[key];
		if (candidate === undefined || candidate === null) continue;
		if (typeof candidate !== "string" || candidate.length === 0) {
			issues.push({ message: "expected non-empty string", path: [key] });
		} else value[key] = candidate;
	}
	for (const key of MODEL_INTS) {
		const candidate = source[key];
		if (candidate === undefined || candidate === null) continue;
		if (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate <= 0) {
			issues.push({ message: "expected positive integer", path: [key] });
		} else value[key] = candidate;
	}
	if (source.reasoning !== undefined && source.reasoning !== null) {
		if (typeof source.reasoning !== "boolean") issues.push({ message: "expected boolean", path: ["reasoning"] });
		else value.reasoning = source.reasoning;
	}
	for (const key of MODEL_STRING_ARRAYS) {
		const candidate = source[key];
		if (candidate === undefined || candidate === null) continue;
		if (!Array.isArray(candidate) || candidate.some((item) => typeof item !== "string")) {
			issues.push({ message: "expected array of strings", path: [key] });
		} else value[key] = candidate;
	}
	if (source.api !== undefined && source.api !== null) {
		if (!WIRE_PROTOCOLS.includes(/** @type {string} */ (source.api))) {
			issues.push({ message: `api must be one of ${WIRE_PROTOCOLS.join(", ")}`, path: ["api"] });
		} else value.api = source.api;
	}
	return issues.length > 0 ? { issues } : { entry: value };
}

/** @param {unknown} input */
function validate(input) {
	if (input !== undefined && input !== null && (typeof input !== "object" || Array.isArray(input))) {
		return { issues: [{ message: "expected object", path: [] }] };
	}
	const source = input == null ? {} : /** @type {Record<string, unknown>} */ (input);
	const value = { ...source };
	/** @type {Array<{ message: string, path: string[] }>} */
	const issues = [];
	for (const [key, type] of Object.entries(SCALARS)) {
		const candidate = source[key];
		if (candidate === undefined || candidate === null) value[key] = DEFAULTS[key];
		else if (typeof candidate !== type || (type === "number" && !Number.isFinite(candidate))) {
			issues.push({ message: `expected ${type}`, path: [key] });
		} else value[key] = candidate;
	}
	if (typeof value.providerRoute !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(value.providerRoute)) {
		issues.push({ message: "providerRoute must be a lowercase hyphenated route key", path: ["providerRoute"] });
	}
	if (!MODEL_SOURCES.includes(/** @type {string} */ (value.modelSource))) {
		issues.push({ message: `modelSource must be one of ${MODEL_SOURCES.join(", ")}`, path: ["modelSource"] });
	}
	if (!CHANNELS.includes(/** @type {string} */ (value.channel))) {
		issues.push({ message: `channel must be one of ${CHANNELS.join(", ")}`, path: ["channel"] });
	}
	if (typeof value.alphaVersion !== "string" || !/^\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?$/.test(value.alphaVersion)) {
		issues.push({ message: "alphaVersion must be a version string like 1.53.1", path: ["alphaVersion"] });
	}
	const models = source.models;
	if (models === undefined || models === null) value.models = [];
	else if (!Array.isArray(models)) issues.push({ message: "expected array", path: ["models"] });
	else {
		/** @type {Array<Record<string, unknown>>} */
		const entries = [];
		models.forEach((entry, index) => {
			const result = validateModelEntry(entry);
			if (result.issues !== undefined) {
				for (const issue of result.issues) {
					issues.push({ message: issue.message, path: [`models.${index}${issue.path.length > 0 ? `.${issue.path.join(".")}` : ""}`] });
				}
			} else entries.push(result.entry);
		});
		value.models = entries;
	}
	return issues.length > 0 ? { issues } : { value };
}

/** @param {unknown} input */
export function Config(input) {
	const result = validate(input);
	if (result.issues !== undefined) {
		const issue = result.issues[0];
		throw new TypeError(`${issue.path.length > 0 ? `$.${issue.path.join(".")} ` : ""}${issue.message}`);
	}
	return result.value;
}

Object.defineProperty(Config, "~standard", {
	value: { version: 1, vendor: "dsh-commandcode-plus", validate }
});

// DSH 0.1.7's Settings form scanner accepts any Config with toJSON(), then
// reads the Schemastery-facing `meta` and `type` properties before deciding
// whether it has volatile fields. This dependency-free Standard Schema is not
// a Schemastery instance, so expose the inert shape the scanner needs. The
// custom plugin card remains the editor; no field is declared volatile, which
// also preserves the plain values expected by DSH 0.1.6.
Config.meta = Object.freeze({});
Config.type = "custom";

Config.toJSON = () => ({
	uid: 10,
	refs: {
		1: { type: "string", meta: { default: DEFAULTS.providerRoute } },
		2: { type: "string", meta: { default: DEFAULTS.baseURL } },
		3: { type: "string", meta: { default: DEFAULTS.apiKeyEnv } },
		4: { type: "number", meta: { default: DEFAULTS.retries } },
		5: { type: "number", meta: { default: DEFAULTS.timeoutMs } },
		6: { type: "number", meta: { default: DEFAULTS.defaultContextWindow } },
		11: { type: "number", meta: { default: DEFAULTS.streamTimeoutMs } },
		7: { type: "number", meta: { default: DEFAULTS.defaultMaxTokens } },
		8: { type: "array" },
		9: { type: "string", meta: { default: DEFAULTS.modelSource } },
		12: { type: "string", meta: { default: DEFAULTS.channel } },
		13: { type: "string", meta: { default: DEFAULTS.alphaVersion } },
		14: { type: "boolean", meta: { default: DEFAULTS.showUsage } },
		15: { type: "boolean", meta: { default: DEFAULTS.hideUnavailableModels } },
		10: {
			type: "object",
			meta: { default: {} },
			dict: { providerRoute: 1, baseURL: 2, apiKeyEnv: 3, retries: 4, timeoutMs: 5, defaultContextWindow: 6, defaultMaxTokens: 7, models: 8, modelSource: 9, streamTimeoutMs: 11, channel: 12, alphaVersion: 13, showUsage: 14, hideUnavailableModels: 15 }
		}
	}
});
