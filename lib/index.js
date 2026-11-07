// @ts-check
/**
 * dsh-commandcode-plus — host half.
 *
 * A STANDALONE Command Code adapter: this plugin owns the model-picker route
 * outright (`ctx.llm.registerAdapter`) instead of writing into `llm-pi-ai`'s
 * configuration. Its settings namespace IS the provider profile — endpoint,
 * credential, model list, per-model wire protocol, context, modalities, and
 * thinking levels all resolve here; nothing in `llm-pi-ai`'s section is read
 * or written.
 *
 * What this buys over the pi-ai route:
 * - per-model protocol: `union-alpha` answers ONLY the Anthropic messages
 *   wire while every other gateway model speaks chat completions; one route,
 *   both protocols (llm-pi-ai's `api` is route-wide);
 * - the gateway's required `x-opencode-session` rides the adapter's own
 *   requests, so the fetch-wrapper injection never has to fire for it;
 * - capabilities (contextWindow / modalities / reasoning levels) are declared
 *   natively on `LlmResolvedModelInfo`.
 *
 * Surfaces:
 * - `GET  /dsh-commandcode-plus/models-info`    — served set + live list as candidates.
 * - `POST /dsh-commandcode-plus/models-apply`   — write exactly the picked ids.
 * - `GET  /dsh-commandcode-plus/models-refresh` — full-mirror sync of the live list.
 * - `POST /dsh-commandcode-plus/models-check`   — per-model availability probe.
 * - `POST /dsh-commandcode-plus/test`           — credential probe per transport.
 * - `/commandcode-plus-refresh` chat command — same full-mirror action, text output.
 * - Browser card in Settings → Plugins (self-hosted bundle, boot-graph row).
 *
 * Coexistence: while a `llm-pi-ai` section still configures the same route
 * key, adapter registration is refused (`DUPLICATE_ADAPTER`); the plugin logs
 * the remedy and retries, so flipping over is a config edit — and both routes
 * work in parallel meanwhile.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { LlmError, assertUsableApiKey, credentialRef, launchEnvironmentOf, resolveImageAttachmentAccess } from "./dsh-compat.js";
import { CHANNELS, Config } from "./config-schema.js";
import {
	catalogEntryFields,
	catalogIds,
	fetchClientCatalog,
	fetchLiveModels,
	mergeCatalog,
	isPlanLocked,
	normalizeLocale,
	planRank,
	resolveEntry,
	servedEntries
} from "./catalog.js";
import { MODELS_DEV_PROVIDER, fetchModelsDevBundle } from "./modelsdev.js";
import { CommandCodeAdapter } from "./adapter.js";
import { alphaEndpoint, alphaHeaders, alphaThreadId, streamAlpha } from "./alpha-wire.js";
import { fetchSubscription, fetchUsage } from "./usage.js";

export { Config, WIRE_PROTOCOLS } from "./config-schema.js";

export const name = "dsh-commandcode-plus";

/**
 * Required services. `settings` is declared because the web routes and the
 * chat command read and write this plugin's namespace through `ctx.settings`;
 * cordis refuses that access unless the service is injected. `credentials`,
 * `attachments`, and `fs` stay optional and are reached through `ctx.get`.
 */
export const inject = ["llm", "settings", "webServer", "commands"];

/** Settings namespace owned by this plugin. */
export const namespace = "dsh-commandcode-plus";

const NS = namespace;

/** Checked route-key spelling (also enforced by the config schema). */
const ROUTE_KEY_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Read an effective settings value on both DSH settings generations. DSH
 * <= 0.1.6 exposes `get()`; DSH >= 0.1.7 exposes Loader Config projections
 * through `describe()` and no longer has `get()`.
 *
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {string} ns
 * @returns {any}
 */
function settingsValue(ctx, ns) {
	if (typeof ctx.settings.get === "function") return ctx.settings.get(ns);
	if (typeof ctx.settings.describe !== "function") return undefined;
	return ctx.settings.describe().find((entry) => entry.ns === ns)?.value;
}

/**
 * The active UI language, read from DSH's own `locale` settings namespace.
 * Absent or unknown falls back to `zh`, matching the rest of the harness.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @returns {"zh"|"en"}
 */
function uiLocale(ctx) {
	return normalizeLocale(settingsValue(ctx, "locale")?.preference);
}

/**
 * @typedef {Record<string, unknown> & { id: string }} ConfiguredModel
 */

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {string} refName
 * @returns {Promise<string|undefined>}
 */
async function resolveCredential(ctx, refName) {
	const credentials = ctx.get("credentials");
	const hit = credentials !== undefined ? await credentials.resolve(refName) : launchEnvironmentOf(ctx).get(refName);
	const value = /** @type {any} */ (hit)?.value;
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {string} refName
 * @returns {Promise<string>}
 */
async function requireCredential(ctx, refName) {
	const value = await resolveCredential(ctx, refName);
	if (value === undefined) {
		throw new LlmError(
			`no API key — store credential ${refName} (Web Settings → Models, or ~/.dsh/.credentials.yaml)`,
			"MISSING_CREDENTIAL"
		);
	}
	return assertUsableApiKey(value, NS, refName);
}

/**
 * Read a JSON-shaped request body.
 * @param {import("http").IncomingMessage} req
 * @returns {Promise<Record<string, unknown>>}
 */
function readJsonBody(req) {
	return new Promise((resolve, reject) => {
		/** @type {Buffer[]} */
		const chunks = [];
		req.on("data", (chunk) => chunks.push(chunk));
		req.on("end", () => {
			try {
				const text = Buffer.concat(chunks).toString("utf8");
				resolve(text.length === 0 ? {} : JSON.parse(text));
			} catch {
				reject(new Error("invalid JSON body"));
			}
		});
		req.on("error", reject);
	});
}

/**
 * The wire base for gateway listing: settings `baseURL` with its version
 * segment (`.../v1`) normalized.
 * @param {string} baseURL
 */
function wireBase(baseURL) {
	const base = String(baseURL ?? "").replace(/\/+$/, "");
	return /\/v\d+$/.test(base) ? base : `${base}/v1`;
}

/**
 * Refuse a state-changing request a random web page could forge.
 *
 * The card talks to these routes from the same origin with JSON bodies. A
 * mutating route that accepted a cross-site GET or a `text/plain` form POST
 * would let any visited website rewrite the model list, burn alpha quota with
 * an availability check, or point `baseURL` at a host that later receives the
 * stored API key. So: POST only, JSON content type when one is sent, and a
 * `sec-fetch-site` check when the browser provides it.
 * @param {import("http").IncomingMessage} req
 */
function assertMutationRequest(req) {
	const method = String(req.method ?? "GET").toUpperCase();
	if (method !== "POST") throw new Error(`${method} is not allowed here; use POST`);
	const headers = /** @type {any} */ (req.headers ?? {});
	const site = headers["sec-fetch-site"];
	if (typeof site === "string" && site.length > 0 && site !== "same-origin" && site !== "none") {
		throw new Error("cross-site requests are refused");
	}
	const contentType = headers["content-type"];
	if (typeof contentType === "string" && contentType.length > 0 && !contentType.toLowerCase().startsWith("application/json")) {
		throw new Error("content-type must be application/json");
	}
}

/**
 * Route keys in OTHER adapters that name this same service.
 *
 * The identity of the upstream is the provider key, not its URL: `commandcode`
 * is Command Code whether it is reached through the official domain or a relay,
 * and a route that leaves `baseURL` unset still serves the full catalog. So the
 * check is "is Command Code configured somewhere else", which is also the thing a
 * user can see and reason about.
 *
 * Variants count too: a route like `commandcode-anthropic` (a second route some
 * setups add for the Anthropic-wire models) duplicates the same models, so the
 * match is by prefix rather than equality.
 * @param {string} provider
 * @returns {boolean}
 */
function namesThisService(provider) {
	return provider === MODELS_DEV_PROVIDER || provider.startsWith(`${MODELS_DEV_PROVIDER}-`);
}

/**
 * Other CONFIGURED routes that serve this same gateway.
 *
 * DSH's built-in `llm-pi-ai` adapter can serve Command Code on its own route, and
 * then the model picker lists every shared model twice — once per provider.
 * Nothing detects that automatically, and a duplicate is easy to miss because
 * the two entries carry different provider labels.
 *
 * "Configured" is the key test, and it is deliberately NOT the provider
 * directory: that directory lists every provider pi-ai ships (39 of them) as
 * addable, so its presence proves nothing. What matters is whether a route key
 * exists in the section's own `providers` dict — which is also why an empty
 * profile (`commandcode: {}`) still counts: it serves the full catalog.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @returns {Array<{ provider: string, displayName: string, settingsNs: string, settingsPath: string[], apiKeyEnv: string|undefined, modelCount: number|null, removable: boolean }>}
 */
function findConflictingRoutes(ctx) {
	const conflicts = [];
	for (const entry of ctx.llm.listConfigurableProviders()) {
		if (entry.settingsNs === NS) continue; // this plugin's own route
		if (!namesThisService(entry.provider)) continue; // a different service
		const section = settingsValue(ctx, entry.settingsNs);
		if (section === undefined || section === null) continue;
		// walk to the profile; `undefined` means the route is not configured at
		// all (the directory also lists providers nobody has added)
		/** @type {any} */
		let profile = section;
		for (const key of entry.settingsPath) {
			profile = profile?.[key];
			if (profile === undefined || profile === null) break;
		}
		if (profile === undefined || profile === null) continue;
		conflicts.push({
			provider: entry.provider,
			displayName: entry.displayName ?? entry.provider,
			settingsNs: entry.settingsNs,
			settingsPath: [...entry.settingsPath],
			apiKeyEnv: typeof profile.apiKeyEnv === "string" ? profile.apiKeyEnv : undefined,
			// absent means the route serves the whole catalog, which the card
			// reports as "catalog-driven" rather than inventing a count
			modelCount: Array.isArray(profile.models) ? profile.models.length : null,
			// a whole-section profile has no single key to delete
			removable: entry.settingsPath.length > 0
		});
	}
	return conflicts;
}

/**
 * Tell the log about conflicting routes, once per distinct set.
 *
 * The card is the actionable surface, but a user comparing two provider entries
 * in the model picker may never open it. Logging the same finding at mount and
 * on settings changes puts it where a confused user already looks.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
let lastReportedConflicts = "";
function reportConflicts(ctx) {
	try {
		const conflicts = findConflictingRoutes(ctx);
		const summary = conflicts.map((entry) => entry.provider).sort().join(",");
		if (summary === lastReportedConflicts) return;
		lastReportedConflicts = summary;
		if (conflicts.length === 0) return;
		ctx.logger.warn(
			`dsh-commandcode-plus: Command Code is also configured on ${conflicts.map((entry) => `"${entry.provider}" (${entry.settingsNs})`).join(", ")} — `
			+ "every shared model will appear twice in the model picker; remove that route on the plugin card under Settings → Plugins"
		);
	} catch (error) {
		// diagnostics must never break settings handling
		ctx.logger.warn(`dsh-commandcode-plus: conflict check failed (${error instanceof Error ? error.message : String(error)})`);
	}
}

/**
 * The provider route the harness default model points at, when one is set.
 * Removing that route would make the next request fail with `NO_ADAPTER`, so the
 * removal path refuses while it still names the route being removed.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @returns {string|undefined}
 */
function defaultModelProvider(ctx) {
	const selection = settingsValue(ctx, "agent-default-model");
	const provider = selection?.provider;
	return typeof provider === "string" && provider.length > 0 ? provider : undefined;
}

/**
 * Read a response body as text, tolerating a body that cannot be read.
 * @param {Response} res
 * @returns {Promise<string>}
 */
async function responseText(res) {
	try {
		return await res.text();
	} catch {
		return "";
	}
}

/**
 * The auth headers one wire protocol expects.
 *
 * Command Code documents bearer auth for both wires, including the Anthropic
 * Messages one (its own docs' Anthropic example sends `Authorization: Bearer`
 * rather than `x-api-key`). The Messages surface still needs
 * `anthropic-version`, so both are sent there: the gateway accepts the
 * documented bearer header and any Anthropic-compatible validator sees the
 * version it requires.
 * @param {"openai-completions"|"anthropic-messages"|"openai-responses"} api
 * @param {string} apiKey
 * @returns {Record<string, string>}
 */
function authHeadersFor(api, apiKey) {
	return api === "anthropic-messages"
		? { authorization: `Bearer ${apiKey}`, "anthropic-version": "2023-06-01" }
		: { authorization: `Bearer ${apiKey}` };
}

/**
 * The endpoint path one wire protocol posts to.
 * @param {string} api
 */
function completionPath(api) {
	if (api === "anthropic-messages") return "messages";
	if (api === "openai-responses") return "responses";
	return "chat/completions";
}

/**
 * The probe body for one protocol: deliberately invalid, so the provider
 * rejects it during validation and no tokens are generated. The shape has to
 * match the protocol, or the rejection says nothing about the model.
 * @param {string} api
 * @param {string} model
 */
function probeBody(api, model) {
	return api === "openai-responses"
		? { model, max_output_tokens: 1, input: [] }
		: { model, max_tokens: 1, messages: [] };
}

/**
 * The gateway's wording when a model is advertised but no longer served.
 *
 * Deliberately narrow: only an explicit unavailability message counts, because
 * a false "this model is retired" is far more damaging than a missed one. A
 * live model answers the empty probe with a *validation* complaint instead
 * ("messages must not be empty", "Empty input messages"), which is what makes
 * the two distinguishable at all.
 */
const MODEL_UNAVAILABLE_RE = /model is unavailable|model not (?:found|available)|no such model|unknown model|model does not exist|not a valid model|unsupported model|model has been (?:removed|retired|deprecated)/i;

/**
 * What one probe says about the MODEL (as opposed to the credential).
 *
 * - `available`: the model was reached and validated the request
 * - `unavailable`: the provider says the model is gone
 * - `blocked`: a policy or region rule refuses this model for this account
 * - `unknown`: nothing could be concluded (transport failure, auth failure)
 * @param {number} status
 * @param {string} message
 * @param {boolean} credentialRejected
 * @returns {"available"|"unavailable"|"blocked"|"unknown"}
 */
function availabilityOf(status, message, credentialRejected) {
	if (MODEL_UNAVAILABLE_RE.test(message)) return "unavailable";
	// a refused credential means the model was never reached, so its state is
	// genuinely unknown rather than healthy
	if (credentialRejected || status === 0 || status === 401) return "unknown";
	if (status === 403) return "blocked";
	// 2xx, and any other 4xx, means the request reached the model's validation
	// and was refused for its SHAPE — the model itself answered
	if (status >= 200 && status < 500) return "available";
	return "unknown";
}

/**
 * Run `worker` over `items` with at most `limit` in flight, preserving order.
 *
 * Checking every enabled model means one request each; done serially that
 * turns a 20-model configuration into a minute-long wait, and firing all 20 at
 * once invites the gateway to rate-limit the check itself.
 * @template T, R
 * @param {ReadonlyArray<T>} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, limit, worker) {
	const results = new Array(items.length);
	let next = 0;
	const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
		for (;;) {
			const index = next++;
			if (index >= items.length) return;
			results[index] = await worker(items[index], index);
		}
	});
	await Promise.all(runners);
	return results;
}

/**
 * The card's display fields for one model, from the catalog where possible.
 *
 * Shared by the info and candidate routes so a model is described identically
 * in both — the card renders the enabled list and the candidate list through
 * the same row code, and two descriptions of one model would show up as an
 * inconsistency the moment either route changed.
 *
 * The catalog is authoritative when it documents the model. When it does not
 * (the gateway lists models the catalog has dropped, as it did for union-alpha)
 * the stored entry is the only description available, so it is used and the
 * row is marked, letting the card say the metadata is no longer documented
 * rather than presenting it as current.
 *
 * The rows carry the PLAIN name plus structured facts; the card composes its
 * own localized description from them, so adding tags here would duplicate
 * them and pin the language to the host.
 * @param {string} id
 * @param {Record<string, unknown>|undefined} stored - the configured entry.
 * @param {Map<string, import("./modelsdev.js").ExternalEntry>} [live]
 * @param {ReadonlySet<string>} documented - ids the catalog describes.
 * @returns {Record<string, unknown>}
 */
function modelRowFields(id, stored, live, documented) {
	const fields = catalogEntryFields(id, live);
	// Plan gating and vendor copy are live-catalog facts, not persisted settings
	const resolved = resolveEntry(id, stored, live);
	const extras = {
		...(resolved.minimumPlan !== undefined ? { minimumPlan: resolved.minimumPlan } : {}),
		...(resolved.category !== undefined ? { category: resolved.category } : {}),
		...(resolved.group !== undefined ? { group: resolved.group } : {}),
		...(resolved.description !== undefined ? { description: resolved.description } : {})
	};
	if (documented.has(id)) return { ...fields, ...extras };
	return { ...fields, ...(stored ?? {}), id, undocumented: true, ...extras };
}

/**
 * Probe the gateway to learn whether a credential is ACTUALLY accepted.
 *
 * Why not `GET /v1/models`: that endpoint does not authenticate at all. A
 * bogus key, an empty key, and a request with no Authorization header all
 * return the same HTTP 200 listing, so it cannot tell a good key from a bad
 * one — using it as a "test connection" would report success for a credential
 * that every real call then rejects.
 *
 * The honest check is a request the gateway must authorize. An empty
 * `messages` array is rejected as invalid BEFORE any generation starts, so
 * this costs no tokens:
 *   - valid key   -> 400 invalid_request_error (auth passed, body refused)
 *   - invalid key -> 401 AuthError "Invalid API key."
 *   - dead model  -> "Model is unavailable." (reached, but the model is gone)
 *   - unreachable -> transport error, surfaced as-is
 * @param {object} input
 * @param {string} input.baseURL
 * @param {string} input.apiKey
 * @param {string} input.api
 * @param {string} input.model - a model id to name in the probe.
 * @param {number} input.timeoutMs
 * @returns {Promise<{ ok: boolean, status: number, api: string, model: string, detail: string, availability: string }>}
 */
async function probeCredential({ baseURL, apiKey, api, model, timeoutMs }) {
	const url = `${wireBase(baseURL)}/${completionPath(api)}`;
	let res;
	try {
		res = await fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
				...authHeadersFor(api, apiKey)
			},
			// deliberately invalid: rejected before any token is generated
			body: JSON.stringify(probeBody(api, model)),
			signal: AbortSignal.timeout(timeoutMs)
		});
	} catch (error) {
		// no verdict: nothing was answered, so there is nothing to localize yet
		return {
			ok: false,
			status: 0,
			api,
			model,
			detail: error instanceof Error ? error.message : String(error),
			availability: "unknown"
		};
	}
	const text = await responseText(res).catch(() => "");
	/** @type {any} */
	let parsed = null;
	try { parsed = JSON.parse(text); } catch { /* non-JSON error page */ }
	const message = String(parsed?.error?.message ?? parsed?.message ?? text.slice(0, 200));
	// anything the gateway refused for a reason OTHER than auth means the key
	// passed. A 403 is deliberately NOT treated as an auth failure: this
	// gateway uses it for policy and region refusals (DataPolicyError,
	// RegionError) where the credential itself is fine, and calling those
	// "rejected" made the connection test blame a key that works.
	const authFailure = res.status === 401 || /invalid.?api.?key|autherror|unauthor|authentication/i.test(message);
	// what the probe says about the MODEL, independent of the credential: a
	// model can be advertised by /v1/models while the provider has retired it
	const availability = availabilityOf(res.status, message, authFailure);
	if (res.ok) return { ok: true, status: res.status, api, model, verdict: "accepted", detail: message, availability };
	if (authFailure) return { ok: false, status: res.status, api, model, verdict: "rejected", detail: message, availability };
	// the key passed: a 400 is the healthy outcome (the probe body is empty on
	// purpose), and a 403 is a policy or region block on that particular model
	// — a real limitation, but not a credential one, so it is reported as
	// accepted-with-a-block rather than as a rejected key
	if (res.status === 400) return { ok: true, status: res.status, api, model, verdict: "accepted", detail: message, availability };
	if (res.status === 403) return { ok: true, status: res.status, api, model, verdict: "accepted", blocked: true, detail: message, availability };
	return { ok: false, status: res.status, api, model, verdict: "rejected", detail: message, availability };
}

/**
 * Probe the alpha transport with one tiny call.
 *
 * The Provider API's empty-body trick has no equivalent here: `/alpha/generate`
 * validates nothing before generation, so the only honest credential test is a
 * real (short) answer. `max_tokens` is kept tiny; the card labels the button as
 * costing a few tokens.
 * @param {object} input
 * @param {string} input.baseURL
 * @param {string} input.apiKey
 * @param {string} input.version - `x-command-code-version`.
 * @param {string} input.model - a model id the account may call.
 * @param {number} input.timeoutMs
 * @returns {Promise<{ ok: boolean, status: number, api: string, model: string, verdict: string, detail: string, availability: string }>}
 */
async function probeAlpha({ baseURL, apiKey, version, model, timeoutMs }) {
	const started = Date.now();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), Math.max(5000, Math.min(timeoutMs, 60000)));
	try {
		/** @type {any} */
		let finish;
		let text = "";
		for await (const chunk of streamAlpha({
			url: alphaEndpoint(baseURL),
			headers: alphaHeaders({ apiKey, version, sessionId: alphaThreadId("dsh-commandcode-plus-probe") }),
			body: {
				config: {
					workingDir: "",
					date: new Date().toISOString().slice(0, 10),
					environment: "external",
					structure: [],
					isGitRepo: false,
					currentBranch: "",
					mainBranch: "",
					gitStatus: "",
					recentCommits: []
				},
				memory: "",
				taste: "",
				skills: "",
				permissionMode: "standard",
				params: {
					model,
					system: " ",
					messages: [{ role: "user", content: [{ type: "text", text: "Reply with the single word OK." }] }],
					tools: [],
					stream: true,
					max_tokens: 64
				},
				threadId: alphaThreadId("dsh-commandcode-plus-probe")
			},
			signal: controller.signal
		})) {
			if (chunk.type === "text-delta") text += chunk.text;
			if (chunk.type === "finish") finish = chunk.reason;
		}
		const ok = finish !== undefined && finish.kind !== "error" && finish.kind !== "aborted";
		return {
			ok,
			status: ok ? 200 : 502,
			api: "alpha",
			model,
			verdict: ok ? "accepted" : "rejected",
			detail: ok
				? `${text.slice(0, 80) || "ok"} (${Date.now() - started} ms)`
				: `${finish?.failure?.message ?? "alpha transport returned no answer"} [${finish?.failure?.code ?? "UNKNOWN"}]`,
			availability: ok ? "available" : "unknown"
		};
	} catch (error) {
		return {
			ok: false,
			status: 0,
			api: "alpha",
			model,
			verdict: "rejected",
			detail: error instanceof Error ? error.message : String(error),
			availability: "unknown"
		};
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Compose the stored entries for the picked id list. Each entry carries the
 * catalog's display facts — Chinese-tagged name and the capacities the catalog
 * knows — so the Models page (which renders the settings entries themselves)
 * shows a model's name and context size without asking the adapter. An
 * existing entry's own values win, so user edits and unknown-model entries
 * survive a re-sync.
 * @param {string[]} pickedIds
 * @param {ConfiguredModel[]} existing
 * @returns {ConfiguredModel[]}
 */
function buildModelEntries(pickedIds, existing, live) {
	const previous = new Map(existing.map((entry) => [entry.id, entry]));
	return pickedIds.map((id) => /** @type {ConfiguredModel} */ ({
		// the freshly fetched catalog wins for the facts it knows (notably the
		// wire protocol after a gateway switch); a stored field the catalog does
		// not describe (a user-set name, say) survives
		...previous.get(id),
		...catalogEntryFields(id, live)
	}));
}

/**
 * The browser-card bundle revision: a short content hash.
 * @param {string} input
 */
function shortHash(input) {
	return createHash("sha1").update(input).digest("hex").slice(0, 12);
}

/**
 * Inject one graph row into the index.html boot manifest
 * (`window.__DSH_BOOT__ = [...]`), skipping when the id is already present.
 * @param {string} html
 * @param {{ id: string, url: string, rev: string, inject?: string[], immediately?: boolean }} row
 */
function injectGraphRow(html, row) {
	const marker = "window.__DSH_BOOT__ = ";
	const start = html.indexOf(marker);
	if (start === -1) return html;
	const bodyStart = start + marker.length;
	const end = html.indexOf("</script>", bodyStart);
	if (end === -1) return html;
	let graph;
	try {
		graph = JSON.parse(html.slice(bodyStart, end).trim());
	} catch {
		return html;
	}
	if (!Array.isArray(graph)) return html;
	if (graph.some((entry) => entry !== null && typeof entry === "object" && entry.id === row.id)) return html;
	graph.push(row);
	return html.slice(0, bodyStart) + JSON.stringify(graph).replaceAll("<", "\\u003c") + html.slice(end);
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {Record<string, unknown>} rawConfig - loader entry config.
 */
export function apply(ctx, rawConfig = {}) {
	// ── settings section ──────────────────────────────────────────────────
	// DSH 0.1.0 / 0.1.1 exposes Settings scopes directly. 0.1.2 through
	// 0.1.6 adds installSection(), while 0.1.7 switches to Loader Config.
	const legacySettings = typeof ctx.settings.register === "function"
		&& typeof ctx.settings.get === "function";
	const legacySectionInstaller = legacySettings
		&& typeof ctx.settings.installSection === "function";
	let directConfig = rawConfig;
	let current = () => directConfig;
	let lastRaw = /** @type {unknown} */ (undefined);
	let memoized = /** @type {ReturnType<typeof Config>|undefined} */ (undefined);
	/** Drop the memoized generation (called on every source attach/change). */
	const invalidate = () => {
		lastRaw = undefined;
		memoized = undefined;
	};
	const resolved = () => {
		const raw = current();
		if (raw === lastRaw && memoized !== undefined) return memoized;
		const next = /** @type {ReturnType<typeof Config>} */ (Config(raw));
		lastRaw = raw;
		memoized = next;
		return next;
	};
	resolved();

	// Image handle text: read-only workspace paths for the model's own
	// reference (offloaded placeholders and inline handles both use it).
	const imageAccess = (ref) => {
		const attachments = ctx.get("attachments");
		return attachments === undefined
			? undefined
			: resolveImageAttachmentAccess(attachments, (hostPath) => ctx.get("fs")?.processPathFromHostPath(hostPath), ref);
	};

	// ── live metadata (gateway list + models.dev) ──────────────────────────
	// Two sources, merged: the gateway's own `GET /provider/v1/models` decides
	// WHICH models exist, their display names, context length and wire protocol
	// (via `supported_endpoints`), while `models.dev` contributes what the
	// gateway does not publish — output caps, modalities, thinking levels.
	//
	// They are fetched on DIFFERENT schedules on purpose: the gateway list is
	// small and drives the card, so a card open waits for it; `models.dev` is a
	// multi-megabyte document that can take tens of seconds, so it loads in the
	// background and is merged in when it lands. A model's protocol never
	// depends on it (the gateway states the wire itself), so a slow or
	// unreachable catalog degrades capabilities, not calls.
	/** @type {Map<string, import("./modelsdev.js").ExternalEntry>} */
	let devCatalog = new Map();
	/** @type {Map<string, import("./modelsdev.js").ExternalEntry>} */
	let devCanonical = new Map();
	/** @type {Map<string, import("./modelsdev.js").ExternalEntry>} */
	let liveCatalog = new Map();
	/** @type {string[]} */
	let liveIds = [];
	/** @type {string|null} */
	let liveError = null;
	/** Gateway models `models.dev` does not document in either section. */
	/** @type {string[]} */
	let capabilitiesUnknown = [];
	/** Client-catalog rows the plain Provider list does not advertise. */
	/** @type {string[]} */
	let clientOnlyVisible = [];
	/** @type {string[]} */
	let clientOnlyHidden = [];
	/** @type {Array<Record<string, unknown>>|null} */
	let lastLiveRows = null;
	/** The gateway's client-view catalog: the capability source the CLI uses. */
	/** @type {Map<string, import("./modelsdev.js").ExternalEntry>} */
	let clientCatalog = new Map();
	/** @type {string|null} */
	let clientCatalogVersion = null;
	/** @type {Promise<Map<string, import("./modelsdev.js").ExternalEntry>>|null} */
	let devInflight = null;
	/** @type {Promise<{ catalog: Map<string, import("./modelsdev.js").ExternalEntry>, liveIds: string[] }>|null} */
	let catalogInflight = null;
	const refreshDevCatalog = () => {
		if (devInflight === null) {
			// the public catalog is a large single document; it gets its own,
			// longer deadline and never blocks a card read
			const timeoutMs = Math.max(resolved().timeoutMs, 30000);
			devInflight = fetchModelsDevBundle(timeoutMs)
				.then((bundle) => {
					devCatalog = bundle.catalog;
					devCanonical = bundle.canonical;
					if (lastLiveRows !== null) {
						const merged = mergeCatalog(lastLiveRows, devCatalog, devCanonical, clientCatalog);
						liveCatalog = merged.catalog;
						capabilitiesUnknown = merged.capabilitiesUnknown;
						clientOnlyVisible = merged.clientOnlyVisible ?? [];
						clientOnlyHidden = merged.clientOnlyHidden ?? [];
					}
					return bundle.catalog;
				})
				.catch((error) => {
					ctx.logger.warn(`dsh-commandcode-plus: models.dev metadata unavailable (${error instanceof Error ? error.message : String(error)}); stored entries and the gateway list still serve`);
					return devCatalog;
				})
				.finally(() => {
					devInflight = null;
				});
		}
		return devInflight;
	};
	const refreshLiveCatalog = () => {
		if (catalogInflight === null) {
			const config = resolved();
			catalogInflight = Promise.all([
				fetchLiveModels(config.baseURL, { timeoutMs: config.timeoutMs, retries: config.retries }),
				// the client-view catalog carries capabilities and plan gating;
				// its ETag (catalogVersion) makes a repeat call a 304
				fetchClientCatalog(config.baseURL, {
					timeoutMs: config.timeoutMs,
					retries: config.retries,
					...(clientCatalogVersion !== null ? { etag: clientCatalogVersion } : {})
				}).catch((error) => {
					ctx.logger.warn(`dsh-commandcode-plus: gateway capability catalog unavailable (${error instanceof Error ? error.message : String(error)}); capabilities fall back to models.dev`);
					return null;
				})
			])
				.then(([rows, client]) => {
					if (client !== null && client.notModified !== true) {
						clientCatalog = client.catalog;
						clientCatalogVersion = client.catalogVersion ?? clientCatalogVersion;
					}
					lastLiveRows = rows;
					const merged = mergeCatalog(rows, devCatalog, devCanonical, clientCatalog);
					liveCatalog = merged.catalog;
					liveIds = merged.liveIds;
					capabilitiesUnknown = merged.capabilitiesUnknown;
					clientOnlyVisible = merged.clientOnlyVisible ?? [];
					clientOnlyHidden = merged.clientOnlyHidden ?? [];
					liveError = null;
					return { catalog: liveCatalog, liveIds };
				})
				.catch((error) => {
					liveError = error instanceof Error ? error.message : String(error);
					ctx.logger.warn(`dsh-commandcode-plus: gateway model list unavailable (${liveError})`);
					return { catalog: liveCatalog, liveIds };
				})
				.finally(() => {
					catalogInflight = null;
				});
		}
		return catalogInflight;
	};
	void refreshDevCatalog();
	void refreshLiveCatalog();

	// ── the account's plan (for plan-aware model filtering) ────────────────
	// One cheap subscription read, cached briefly. A failure or a missing key
	// yields `null`, which makes the filter show everything rather than hide
	// models against a guess.
	/** @type {{ key: string|null, at: number, planId: string|null, planName: string|null }} */
	const planState = { key: null, at: 0, planId: null, planName: null };
	/** The baseURL the live catalog was fetched from; a change re-fetches it. */
	let catalogBaseURL = resolved().baseURL;
	const PLAN_CACHE_MS = 60000;
	async function lookupPlan() {
		const config = resolved();
		const key = await resolveCredential(ctx, config.apiKeyEnv);
		if (key === undefined) return null;
		const cacheKey = `${config.baseURL}\u0000${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
		const now = Date.now();
		if (planState.key === cacheKey && now - planState.at < PLAN_CACHE_MS) return planState.planId;
		const result = await fetchSubscription({ baseURL: config.baseURL, apiKey: key, timeoutMs: config.timeoutMs });
		planState.key = cacheKey;
		planState.at = Date.now();
		planState.planId = result.planId;
		planState.planName = result.planId === null ? null : result.planId;
		if (result.error !== null && result.planId === null) {
			ctx.logger.warn(`dsh-commandcode-plus: plan lookup failed (${result.error}); model filtering shows everything`);
		}
		return planState.planId;
	}

	const adapter = new CommandCodeAdapter({
		options: resolved,
		// The key ref can be renamed in settings; resolve by the passed name.
		resolveApiKey: (ref) => requireCredential(ctx, typeof ref === "string" && ref.length > 0 ? ref : resolved().apiKeyEnv),
		resolveAttachments: () => ctx.get("attachments"),
		resolveImageAccess: imageAccess,
		metadata: () => liveCatalog,
		liveIds: () => liveIds,
		// lets the adapter await the catalog when a stored entry lacks a protocol
		loadMetadata: () => refreshLiveCatalog(),
		// read per call, so a language change reaches the picker without a restart
		locale: () => uiLocale(ctx)
	});


	// ── intentionally NOT registered as a configurable provider ────────────
	// DSH's own Models settings page only renders the two layouts it hardcodes
	// (`llm-deepseek`, `llm-pi-ai`); every other namespace falls to "unknown",
	// where that page substitutes a fixed note telling the user to edit
	// settings.yaml and renders NO fields at all. Listing this route there would
	// therefore show a dead entry with an unchangeable message. Instead this
	// plugin owns its UX in the Plugins settings card, which carries the same
	// controls (base URL, key, connection test, model selection).
	//
	// Nothing is lost by staying out of that directory: the chat model picker
	// reads the ADAPTER registry (`llm.listProviders` / `listModels`), never the
	// configurable-provider directory, so the route and its models stay selectable.

	// ── adapter registration (conflict-tolerant; retry on route collision) ─
	/** @type {import("@deepseek-ai/dsh-llm").AdapterRegistrationHandle|null} */
	let registration = null;
	/** @type {string|null} */
	let registeredRoute = /** @type {string|null} */ (null);
	/** The `retries` value the current registration captured, for change detection. */
	let registeredRetries = resolved().retries;
	/** @type {ReturnType<typeof setInterval>|undefined} */
	let retryTimer;
	const stopRetry = () => {
		if (retryTimer !== undefined) {
			clearInterval(retryTimer);
			retryTimer = undefined;
		}
	};
	function tryRegister() {
		const route = resolved().providerRoute;
		if (!ROUTE_KEY_RE.test(route)) return;
		if (route === registeredRoute) return;
		if (registration === null) {
			try {
				registration = ctx.llm.registerAdapter([route], adapter);
			} catch (error) {
				if (/** @type {any} */ (error)?.code !== "DUPLICATE_ADAPTER") throw error;
				if (retryTimer === undefined) {
					ctx.logger.warn(`dsh-commandcode-plus: route "${route}" is currently owned by another adapter (llm-pi-ai?) — clear that route's configuration and restart dsh web; both routes work in parallel meanwhile; retrying every 30 s`);
					retryTimer = setInterval(function retry() {
						try {
							tryRegister();
						} catch {
							// keep retrying; the warn above explains the state
						}
					}, 30000);
					retryTimer.unref?.();
				}
				return;
			}
		} else {
			try {
				registration.replace([route]);
			} catch (error) {
				ctx.logger.error(`dsh-commandcode-plus: keeping routes "${registeredRoute}" after a refused replace (${/** @type {any} */ (error)?.message ?? String(error)})`);
				return;
			}
		}
		registeredRoute = route;
		stopRetry();
	}
	tryRegister();

	// Model discovery is deliberately not registered: the official
	// "fetch available models" action only appears for routes listed in the
	// configurable-provider directory, which this plugin stays out of. The card
	// lists the live models itself, from its own `models-info` payload.

	// ── settings compatibility ─────────────────────────────────────────────
	// Old DSH owns a separate Settings section; new DSH owns Loader Config.
	const onConfigChange = () => {
		// re-judge every memoized resolution, as the old seam requires: a source
		// that mutates in place keeps its identity, so caching by reference alone
		// would serve stale configuration
		invalidate();
		try {
			// Switching gateways (or moving to a relay) changes which models exist
			// and which ones the account can call: reload the catalog and drop the
			// cached plan instead of serving the previous gateway's list until the
			// user presses "refresh" or restarts DSH.
			const nextBaseURL = resolved().baseURL;
			if (nextBaseURL !== catalogBaseURL) {
				catalogBaseURL = nextBaseURL;
				planState.key = null;
				planState.at = 0;
				void refreshLiveCatalog();
			}
			tryRegister();
			// A duplicate is only visible to someone who opens the settings card,
			// but the symptom appears in the picker, so also log it once.
			reportConflicts(ctx);
			// The runtime captures the retry policy at registration, so a live
			// change to `retries` only takes effect through a replace.
			if (registration !== null && registeredRetries !== resolved().retries) {
				registration.replace([resolved().providerRoute]);
				registeredRetries = resolved().retries;
			}
		} catch (error) {
			ctx.logger.error("dsh-commandcode-plus: adapter registration failed");
			ctx.logger.error(/** @type {Error} */ (error));
		}
	};
	const hooks = /** @type {any} */ ({
		setSource: (source) => {
			current = source;
			invalidate();
		},
		onChange: onConfigChange
	});
	if (legacySectionInstaller) {
		// DSH <= 0.1.6: Settings owns the user layer and pushes live snapshots
		// through installSection().
		ctx.settings.installSection(ctx, NS, Config, rawConfig, hooks);
	} else if (legacySettings) {
		// DSH 0.1.0 / 0.1.1: the same live settings contract predates the
		// installSection() convenience method. Keep the owner scope as our
		// source and observe it just as the later helper does.
		const scope = ctx.settings.register(NS, Config, { base: rawConfig });
		current = typeof scope?.get === "function"
			? () => scope.get()
			: () => ctx.settings.get(NS) ?? rawConfig;
		invalidate();
		onConfigChange();
		if (typeof scope?.watch === "function") {
			ctx.effect(() => scope.watch(onConfigChange), "dsh-commandcode-plus: legacy settings watcher");
		}
	} else {
		// DSH >= 0.1.7: Loader Config is authoritative. The plugin ships its own
		// card, so suppress any future schema-generated duplicate page.
		if (typeof ctx.settings.configure === "function") {
			ctx.effect(() => ctx.settings.configure({ auto: false }, ctx.fiber), "dsh-commandcode-plus: settings presentation");
		}
		onConfigChange();
	}

	/**
	 * Persist a patch to this plugin on either settings generation and return
	 * the configuration that the caller just committed.
	 *
	 * Old Settings applies the patch live. New DSH deliberately keeps these
	 * fields ordinary (so old DSH can still parse them), therefore writes go
	 * through ConfigEditor and the normal Loader/HMR lifecycle.
	 * @param {Record<string, unknown>} patch
	 */
	const updateOwnConfig = async (patch) => {
		if (legacySettings) {
			await ctx.settings.update(NS, patch);
			return resolved();
		}

		const entry = ctx.fiber?.entry;
		const editor = ctx.get("configEditor");
		if (entry !== undefined && typeof editor?.edit === "function") {
			/** @type {Record<string, unknown>|undefined} */
			let written;
			await editor.edit(entry, (raw) => {
				const base = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
				written = { ...base, ...structuredClone(patch) };
				// Match ConfigEditor's eventual validation here so the returned
				// snapshot can never claim a value the Loader would reject.
				Config(written);
				return written;
			});
			return Config(written ?? { ...resolved(), ...patch });
		}

		// Transitional host fallback: a settings implementation may have removed
		// installSection while still accepting direct namespace updates.
		if (typeof ctx.settings.update === "function") {
			const ns = ctx.fiber?.entry?.options?.id ?? NS;
			await ctx.settings.update(ns, patch);
			return Config(settingsValue(ctx, ns) ?? { ...resolved(), ...patch });
		}
		throw new Error("DSH has no writable configuration service for this plugin");
	};

	// ── web routes ─────────────────────────────────────────────────────────
	/** @param {import("http").ServerResponse} res */
	const jsonResponse = (res) => {
		res.setHeader("content-type", "application/json; charset=utf-8");
		res.setHeader("cache-control", "no-store");
	};

	// Everything the card needs in one payload: the served set, the gateway's
	// full live list as editable candidates, staleness, and conflicts.
	//
	// This route and the old `/models-fetch` both had to ask the gateway for its
	// model list, so splitting them made the card fetch the same endpoint twice
	// — once on open to learn what was served, then again when the user pressed
	// a button to see the list. Merging them means the card opens already
	// populated, and there is one place that decides how a model is described.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/models-info",
		handler: async (_req, res) => {
			jsonResponse(res);
			try {
				const config = resolved();
				// Fetch fresh metadata, not the mount-time snapshot: this payload
				// now drives the editable list, so it should not describe models
				// using a read that could be hours old. `servedEntries` then uses
				// the refreshed gateway list, not the previous one.
				const metadata = await refreshLiveCatalog();
				const currentLiveIds = metadata.liveIds;
				const served = servedEntries(config.models, config.modelSource, currentLiveIds);
				const url = `${wireBase(config.baseURL)}/models`;
				const servedIds = served.map((entry) => entry.id);
				// The catalog is the documentation of record: it is what supplies
				// a model's protocol and capabilities. A model the gateway still
				// advertises but the catalog has dropped can no longer be
				// refreshed, and in practice is on its way out.
				const documented = new Set(currentLiveIds);
				const stored = new Map(config.models.map((model) => [model.id, model]));
				const enabled = new Set(servedIds);
				// With no live list there are no candidates to offer; the served
				// set becomes the list so the card still shows something real,
				// and `liveError` tells it to say the list could not be refreshed.
				// The provider list is authoritative for callability, but the
				// client catalog can carry a VISIBLE model the list has not caught
				// up with (verified callable). Offer those as opt-in candidates;
				// hidden rows are retired previews and stay out.
				const candidateIds = currentLiveIds.length > 0 ? [...currentLiveIds] : [...servedIds];
				for (const id of clientOnlyVisible) if (!candidateIds.includes(id)) candidateIds.push(id);
				const unknownCapabilities = new Set(capabilitiesUnknown);
				// The account's plan decides which models are locked; a failed
				// lookup leaves `accountPlan` null and locks nothing.
				const accountPlan = await lookupPlan().catch(() => null);
				let lockedCount = 0;
				const candidates = candidateIds.map((id) => {
					const fields = modelRowFields(id, stored.get(id), metadata.catalog, documented);
					return {
						...fields,
						efforts: Array.isArray(fields.efforts) && fields.reasoning === true
							? ["off", ...fields.efforts]
							: null,
						// no source documents this model's input modalities; the
						// card says so instead of implying text-only
						...(unknownCapabilities.has(id) ? { capabilitiesUnknown: true } : {}),
						// listed by the gateway's client catalog but not by the
						// plain Provider list: real, but newer than the list
						...(clientOnlyVisible.includes(id) ? { clientOnly: true } : {}),
						// above the account's plan: the gateway would answer
						// MODEL_NOT_IN_PLAN (or take extra on-demand credit)
						...(() => {
							const locked = isPlanLocked(resolveEntry(id, stored.get(id), metadata.catalog).minimumPlan, accountPlan);
							if (locked) lockedCount += 1;
							return locked ? { locked: true } : {};
						})(),
						enabled: enabled.has(id)
					};
				});
				res.end(JSON.stringify({
					ok: true,
					provider: config.providerRoute,
					baseURL: config.baseURL,
					apiKeyEnv: config.apiKeyEnv,
					keyConfigured: (await resolveCredential(ctx, config.apiKeyEnv)) !== undefined,
					modelSource: config.modelSource,
					configured: served.length,
					channel: config.channel,
					alphaVersion: config.alphaVersion,
					showUsage: config.showUsage,
					hideUnavailableModels: config.hideUnavailableModels,
					plan: accountPlan === null ? null : { id: accountPlan, rank: planRank(accountPlan) },
					lockedCount,
					models: servedIds,
					candidates,
					via: url,
					fromCatalog: config.modelSource !== "selected" && config.models.length === 0,
					// enabled here but no longer offered by the gateway
					...(currentLiveIds.length === 0 ? {} : { stale: servedIds.filter((id) => !currentLiveIds.includes(id)) }),
					// enabled here but no longer described by the catalog
					...(documented.size === 0 ? {} : { undocumented: servedIds.filter((id) => !documented.has(id)) }),
					...(liveError === null ? {} : { liveError }),
					// sibling routes on the same gateway would duplicate every shared
					// model in the picker, so surface them for one-click removal
					// how many catalog rows are retired previews, kept out of the list
					...(clientOnlyHidden.length > 0 ? { retired: clientOnlyHidden.length } : {}),
					conflicts: findConflictingRoutes(ctx),
					defaultModelProvider: defaultModelProvider(ctx)
				}));
			} catch (error) {
				res.statusCode = 500;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: models info route");

	// Remove a conflicting route from ANOTHER settings namespace.
	//
	// This is the only place the plugin writes outside its own section, and it
	// is deliberately narrow: it re-reads the namespace's raw user layer, deletes
	// exactly the one key naming the conflicting route, and writes the rest back
	// with a revision guard. Everything else in that namespace — other providers,
	// other fields — is preserved byte for byte. Nothing is removed implicitly;
	// the caller has to name the route.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/remove-route",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				assertMutationRequest(req);
				const body = await readJsonBody(req);
				const settingsNs = typeof body.settingsNs === "string" ? body.settingsNs : "";
				const settingsPath = Array.isArray(body.settingsPath) ? body.settingsPath.filter((k) => typeof k === "string") : [];
				if (settingsNs.length === 0 || settingsPath.length === 0) {
					throw new Error("settingsNs and a non-empty settingsPath are required");
				}
				if (settingsNs === NS) {
					throw new Error("this route belongs to the plugin itself; disable models on the card instead");
				}
				// the configured route must still be a real conflict, so a stale or
				// forged request cannot delete an unrelated provider
				const config = resolved();
				const conflicts = findConflictingRoutes(ctx);
				const target = conflicts.find((entry) => entry.settingsNs === settingsNs
					&& entry.settingsPath.length === settingsPath.length
					&& entry.settingsPath.every((key, index) => key === settingsPath[index]));
				if (target === undefined) {
					throw new Error("that route is not a conflicting Command Code route");
				}
				// a removal that orphans the default model turns into NO_ADAPTER on
				// the next request, so refuse it and say what to do first
				const defaultProvider = defaultModelProvider(ctx);
				if (defaultProvider !== undefined && defaultProvider === target.provider) {
					throw new Error(`the default model still uses route "${target.provider}"; point the default model at "${config.providerRoute}" (or another provider) first, then remove this route`);
				}
				const descriptor = ctx.settings.describe().find((entry) => entry.ns === settingsNs);
				if (descriptor === undefined) throw new Error(`settings namespace "${settingsNs}" is not registered`);
				const user = structuredClone(descriptor.user ?? {});
				/** @type {any} */
				let parent = user;
				for (const key of settingsPath.slice(0, -1)) {
					parent = parent?.[key];
					if (parent === null || typeof parent !== "object") {
						throw new Error(`"${settingsNs}" has no user setting at ${settingsPath.join(".")} — it may come from the composition layer, which cannot be edited here`);
					}
				}
				delete parent[settingsPath[settingsPath.length - 1]];
				await ctx.settings.replace(settingsNs, user, descriptor.revision);
				res.end(JSON.stringify({
					ok: true,
					removed: { settingsNs, settingsPath, provider: target.provider },
					remaining: findConflictingRoutes(ctx)
				}));
			} catch (error) {
				res.statusCode = 400;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: remove conflicting route");

	// ── connection settings (baseURL + API key) ────────────────────────────
	// The official Models page can also edit these, but keeping them on this
	// card means the whole integration is configurable in one place.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/config",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				const config = resolved();
				if (req.method !== "POST") {
				res.end(JSON.stringify({
						ok: true,
						baseURL: config.baseURL,
						apiKeyEnv: config.apiKeyEnv,
						keyConfigured: (await resolveCredential(ctx, config.apiKeyEnv)) !== undefined,
						modelSource: config.modelSource,
						providerRoute: config.providerRoute,
						channel: config.channel,
						alphaVersion: config.alphaVersion,
						showUsage: config.showUsage,
						hideUnavailableModels: config.hideUnavailableModels
					}));
					return;
				}
				assertMutationRequest(req);
				const body = await readJsonBody(req);
				/** @type {Record<string, string>} */
				const patch = {};
				if (typeof body.baseURL === "string") {
					const next = body.baseURL.trim();
					if (next.length === 0) throw new Error("baseURL must not be empty");
					if (!/^https?:\/\//.test(next)) throw new Error("baseURL must start with http:// or https://");
					patch.baseURL = next;
				}
				if (typeof body.apiKeyEnv === "string") {
					const ref = body.apiKeyEnv.trim();
					if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) throw new Error("apiKeyEnv must be an environment-variable style name");
					patch.apiKeyEnv = ref;
				}
				if (typeof body.channel === "string") {
					const channel = body.channel.trim();
					if (!CHANNELS.includes(/** @type {any} */ (channel))) throw new Error(`channel must be one of ${CHANNELS.join(", ")}`);
					patch.channel = channel;
				}
				if (typeof body.alphaVersion === "string") {
					const version = body.alphaVersion.trim();
					if (!/^\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("alphaVersion must look like 1.53.1");
					patch.alphaVersion = version;
				}
				if (typeof body.showUsage === "boolean") patch.showUsage = body.showUsage;
				if (typeof body.hideUnavailableModels === "boolean") patch.hideUnavailableModels = body.hideUnavailableModels;
				const next = Object.keys(patch).length > 0 ? await updateOwnConfig(patch) : config;
				// the key is written through the credentials seam, never settings
				if (typeof body.apiKey === "string" && body.apiKey.length > 0) {
					const ref = patch.apiKeyEnv ?? config.apiKeyEnv;
					const credentials = ctx.get("credentials");
					if (credentials === undefined) throw new Error("the credentials service is not mounted, so the key cannot be stored");
					await credentials.set(credentialRef(ref), body.apiKey.trim());
				}
					res.end(JSON.stringify({
					ok: true,
					baseURL: next.baseURL,
					apiKeyEnv: next.apiKeyEnv,
					keyConfigured: (await resolveCredential(ctx, next.apiKeyEnv)) !== undefined,
					modelSource: next.modelSource,
					channel: next.channel,
					alphaVersion: next.alphaVersion,
					showUsage: next.showUsage,
					hideUnavailableModels: next.hideUnavailableModels
				}));
			} catch (error) {
				res.statusCode = 400;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: config route");

	// ── plan usage (progress bars on the card) ─────────────────────────────
	// The quota lives on Command Code's undocumented /alpha billing routes (the
	// same ones the CLI polls), not on the Provider API. The key never reaches
	// the browser: the host proxies each read and caches it briefly so a card
	// left open cannot hammer the upstream.
	/** @type {Map<string, { at: number, value: any }>} */
	const usageCache = new Map();
	const USAGE_CACHE_MS = 60000;
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/usage",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				const config = resolved();
				if (config.showUsage !== true) {
					res.end(JSON.stringify({ ok: true, disabled: true }));
					return;
				}
				const key = await requireCredential(ctx, config.apiKeyEnv);
				// Cache by base URL + a digest of the key: the map is in-process
				// only, so the raw credential is never held as a map key.
				const cacheKey = `${config.baseURL}\u0000${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
				const now = Date.now();
				// The widget's refresh button appends `?force=1`: an explicit user
				// action must reach the upstream, not replay the 60-second cache
				// that exists to keep polling cheap.
				const force = typeof req.url === "string" && /[?&]force=1(?:&|$)/.test(req.url);
				const hit = usageCache.get(cacheKey);
				if (!force && req.method !== "POST" && hit !== undefined && now - hit.at < USAGE_CACHE_MS) {
					res.end(JSON.stringify({ ...hit.value, cached: true, fetchedAt: new Date(hit.at).toISOString() }));
					return;
				}
				const value = await fetchUsage({ baseURL: config.baseURL, apiKey: key, timeoutMs: config.timeoutMs });
				usageCache.set(cacheKey, { at: Date.now(), value });
				res.end(JSON.stringify({ ...value, cached: false, fetchedAt: new Date().toISOString() }));
			} catch (error) {
				res.statusCode = 502;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: usage route");

	// Test a connection AND its credential, on the values the card sends.
	//
	// Reachability alone is cheap but meaningless for auth (`/v1/models` never
	// authenticates), so this probes each wire protocol the configuration
	// actually uses — the two paths carry different auth headers, so a key can
	// work on one and not the other. `modelSource` decides the list, falling
	// back to one catalog entry when nothing is configured yet. The card passes
	// its unsaved fields, so Test answers "do these values work?" regardless of
	// whether they have been saved.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/test",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				assertMutationRequest(req);
				const config = resolved();
				// The card's Test button must validate what the user has TYPED,
				// not what was last saved. Before this it ignored the body and
				// probed the stored connection, so pasting a new URL or key and
				// pressing Test reported the health of the OLD settings — the
				// result looked unrelated to the fields, which left the user
				// guessing whether to save first.
				const body = await readJsonBody(req).catch(() => ({}));
				const draftBase = typeof body.baseURL === "string" ? body.baseURL.trim() : "";
				const baseURL = draftBase.length > 0 ? draftBase : config.baseURL;
				// An empty key field means "keep the stored credential", the same
				// rule — including the trim — that Save applies; a typed one is
				// used as-is and is never persisted by this route.
				const draftKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
				// The version field is part of the alpha transport's identity, so a
				// typed value must be the one tested (and reported as unsaved).
				const draftVersion = typeof body.alphaVersion === "string" && /^\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?$/.test(body.alphaVersion.trim())
					? body.alphaVersion.trim()
					: "";
				const key = draftKey.length > 0
					? assertUsableApiKey(draftKey, NS, config.apiKeyEnv)
					: await requireCredential(ctx, config.apiKeyEnv);
				const catalog = liveCatalog;
				// one representative model per protocol in use
				const served = servedEntries(config.models, config.modelSource, liveIds);
				const pool = served.length > 0 ? served : catalogIds(liveIds).map((id) => ({ id }));
				/** @type {Map<string, string>} */
				const representatives = new Map();
				for (const entry of pool) {
					const api = resolveEntry(entry.id, entry, catalog).api;
					if (!representatives.has(api)) representatives.set(api, entry.id);
				}
				const started = Date.now();
				const checks = [];
				// A draft channel wins, so switching provider/alpha and pressing
				// Test validates the selected transport before saving it.
				const draftChannel = typeof body.channel === "string" && CHANNELS.includes(/** @type {any} */ (body.channel))
					? body.channel
					: config.channel;
				if (draftChannel === "alpha") {
					const representative = pool.length > 0 ? pool[0].id : undefined;
					if (representative === undefined) {
						checks.push({
							ok: false, status: 0, api: "alpha", model: "-",
							verdict: "rejected",
							detail: "no model is listed yet; wait for the model list to load, then test again",
							availability: "unknown"
						});
					} else {
						// the alpha route generates for real; a short answer is the
						// only honest credential test it offers
						checks.push(await probeAlpha({
							baseURL,
							apiKey: key,
							version: draftVersion.length > 0 ? draftVersion : config.alphaVersion,
							model: representative,
							timeoutMs: Math.max(config.timeoutMs, 30000)
						}));
					}
				} else {
					for (const [api, model] of representatives) {
						checks.push(await probeCredential({
							baseURL,
							apiKey: key,
							api: /** @type {any} */ (api),
							model,
							timeoutMs: config.timeoutMs
						}));
					}
				}
				if (checks.length === 0) {
					// no representative model is a configuration problem, not a
					// credential one: say so instead of reporting a pass
					checks.push({
						ok: false, status: 0, api: "unknown", model: "-",
						verdict: "rejected",
						detail: "no model is enabled or listed; enable a model on this card first",
						availability: "unknown"
					});
				}
				const elapsed = Date.now() - started;
				const failed = checks.filter((check) => !check.ok);
				res.statusCode = failed.length > 0 ? 502 : 200;
				res.end(JSON.stringify({
					ok: failed.length === 0,
					// the URL actually probed, so a draft test reports its own
					// target rather than the saved one
					baseURL,
					apiKeyEnv: config.apiKeyEnv,
					ms: elapsed,
					checks,
					// kept for the card's "how many models does it serve" line
					models: pool.length,
					...(failed.length > 0 ? { error: failed.map((check) => `${check.api}:${check.detail}`).join("; ") } : {})
				}));
			} catch (error) {
				res.statusCode = 502;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: connection test route");

	// Full-mirror sync of the live list into the plugin's own model list.
	async function refreshAll() {
		const config = resolved();
		// the listing endpoint does not authenticate: browse before configuring
		const rows = await fetchLiveModels(config.baseURL, { timeoutMs: config.timeoutMs, retries: config.retries });
		const fetchedIds = rows.map((row) => row?.id).filter((id) => typeof id === "string" && id.length > 0);
		// metadata first, so the written entries carry correct capabilities
		if (devCatalog.size === 0) await refreshDevCatalog();
		const metadata = await refreshLiveCatalog();
		const models = buildModelEntries(fetchedIds, config.models, metadata.catalog);
		// a mirror writes an explicit list, so the source becomes `selected`
		await updateOwnConfig({ models, modelSource: "selected" });
		const oldIds = new Set(config.models.map((model) => model.id));
		return {
			total: fetchedIds.length,
			added: fetchedIds.filter((id) => !oldIds.has(id)),
			removed: [...oldIds].filter((id) => !fetchedIds.includes(id)),
			at: new Date().toISOString(),
			via: `${wireBase(config.baseURL)}/models`
		};
	}

	/** Shared in-flight guard so the widget and the command never double-fetch. */
	/** @type {Promise<unknown>|null} */
	let inflight = null;
	function refreshOnce() {
		if (inflight === null) {
			inflight = refreshAll().finally(() => {
				inflight = null;
			});
		}
		return inflight;
	}

	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/models-refresh",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				assertMutationRequest(req);
				const result = await refreshOnce();
				res.end(JSON.stringify({ ok: true, ...result }));
			} catch (error) {
				res.statusCode = 502;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: models refresh route");

	// There is no separate candidate route: `/models-info` returns the live list
	// as editable candidates, because it already had to ask the gateway for that
	// list to report staleness. Two routes meant the card fetched the same
	// endpoint twice — once on open, once when the user asked to see the models.

	// Per-model availability check: probe EVERY served model, not one per wire.
	//
	// `/v1/models` is an advertising surface, not ground truth. It still listed
	// union-alpha long after the provider retired it, so `stale` — which
	// compares against that same list — reported nothing while every real call
	// to the model failed. The only authority is a request, and the empty-body
	// probe buys one for free: a live model answers with a validation complaint
	// ("messages must not be empty"), a retired one with "Model is
	// unavailable.", and a policy or region block with 403.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/models-check",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				assertMutationRequest(req);
				const config = resolved();
				const key = await requireCredential(ctx, config.apiKeyEnv);
				const served = servedEntries(config.models, config.modelSource, liveIds);
				const started = Date.now();
				// one bad entry must not sink the whole check, so a model whose
				// protocol cannot even be resolved is reported, not thrown
				const checks = await mapLimit(served, config.channel === "alpha" ? 2 : 4, async (entry) => {
					try {
						if (config.channel === "alpha") {
							// the alpha route has no validation-only probe: one short
							// answer per model is the only honest check, so concurrency
							// stays low to keep the quota burn predictable
							return await probeAlpha({
								baseURL: config.baseURL,
								apiKey: key,
								version: config.alphaVersion,
								model: entry.id,
								timeoutMs: Math.max(config.timeoutMs, 30000)
							});
						}
						const api = resolveEntry(entry.id, entry, liveCatalog).api;
						// without a protocol there is no endpoint to probe; saying
						// "unknown" is right, and probing the wrong wire would
						// report a failure that is really a missing field
						if (typeof api !== "string" || api.length === 0) {
							return {
								ok: false, status: 0, api: "unknown", model: entry.id,
								detail: "no wire protocol recorded for this model", availability: "unknown"
							};
						}
						return await probeCredential({ baseURL: config.baseURL, apiKey: key, api, model: entry.id, timeoutMs: config.timeoutMs });
					} catch (error) {
						return {
							ok: false,
							status: 0,
							api: entry.api ?? "unknown",
							model: entry.id,
							detail: error instanceof Error ? error.message : String(error),
							availability: "unknown"
						};
					}
				});
				res.end(JSON.stringify({
					ok: true,
					ms: Date.now() - started,
					checked: checks.length,
					// what the caller acts on: advertised by the gateway, refused
					// by the provider
					unavailable: checks.filter((check) => check.availability === "unavailable").map((check) => check.model),
					blocked: checks.filter((check) => check.availability === "blocked").map((check) => check.model),
					checks
				}));
			} catch (error) {
				res.statusCode = 502;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: model availability route");

	// Apply exactly the user's selection: write only the picked ids. An empty
	// pick is a legal state — it disables every model.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: "/dsh-commandcode-plus/models-apply",
		handler: async (req, res) => {
			jsonResponse(res);
			try {
				assertMutationRequest(req);
				const body = await readJsonBody(req);
				if (body.ids !== undefined && !Array.isArray(body.ids)) throw new Error("ids must be an array");
				const picked = Array.isArray(body.ids)
					? body.ids.filter((id) => typeof id === "string" && id.length > 0)
					: [];
				const config = resolved();
				const models = buildModelEntries(picked, config.models, liveCatalog);
				// `selected` (not the default `catalog`): committing an empty pick
				// means "enable nothing", which must not read as "serve everything"
				await updateOwnConfig({ models, modelSource: "selected" });
				res.end(JSON.stringify({ ok: true, provider: config.providerRoute, total: models.length, models: models.map((model) => model.id) }));
			} catch (error) {
				res.statusCode = 400;
				res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
			}
		}
	}), "dsh-commandcode-plus: models apply route");

	// ── chat command ──────────────────────────────────────────────────────
	ctx.commands.register({
		name: "commandcode-plus-refresh",
		description: "fetch the live Command Code model list into this adapter's own route (model picker updates immediately)",
		handler: async () => {
			try {
				const zh = uiLocale(ctx) === "zh";
				const result = await refreshOnce();
				const added = result.added.length;
				const removed = result.removed.length;
				const text = zh
					? `Command Code 模型已同步：共 ${result.total} 个，新增 ${added} 个${removed > 0 ? `，移除 ${removed} 个` : ""}。模型选择器现在即可使用全部模型。`
					: `Command Code models synced: ${result.total} total, ${added} added${removed > 0 ? `, ${removed} removed` : ""}. The model picker now offers all of them.`;
				return { kind: "success", text };
			} catch (error) {
				return { kind: "error", text: error instanceof Error ? error.message : String(error) };
			}
		}
	});

	// ── self-host the browser bundle ───────────────────────────────────────
	const bundlePath = new URL("./client.js", import.meta.url);
	/** @type {Buffer|null} */
	let bundleBytes = null;
	try {
		bundleBytes = readFileSync(bundlePath);
	} catch {
		// installed without lib/client.js — routes and command still work
	}
	if (bundleBytes !== null) {
		const bytes = /** @type {Buffer} */ (bundleBytes);
		const rev = shortHash(bytes.toString("utf8"));
		const serveBundle = async (_req, res) => {
			res.setHeader("content-type", "text/javascript; charset=utf-8");
			res.setHeader("cache-control", "no-cache");
			// re-read per request so client edits land on a hard refresh
			let latest = bytes;
			try {
				latest = readFileSync(bundlePath);
			} catch {
				// startup bytes are the fallback
			}
			res.end(latest);
		};
		ctx.effect(() => ctx.webServer.register({
			kind: "exact",
			path: "/dsh-commandcode-plus/client.js",
			handler: serveBundle
		}), "dsh-commandcode-plus: client bundle route");
		ctx.effect(() => ctx.webServer.tapIndex((html) => injectGraphRow(html, {
			id: "dsh-commandcode-plus",
			url: `/dsh-commandcode-plus/client.js?rev=${rev}`,
			rev,
			inject: ["@deepseek-ai/dsh-client-runtime"],
			immediately: true
		})), "dsh-commandcode-plus: boot graph injection");
	}
}
