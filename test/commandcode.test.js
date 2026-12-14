import assert from "node:assert/strict";
import test from "node:test";

import { Config, CHANNELS, DEFAULTS, WIRE_PROTOCOLS } from "../lib/config-schema.js";
import { catalogEntryFields, extractClientCatalog, isPlanLocked, mergeCatalog, normalizeClientModel, planRank, protocolForEndpoints, resolveEntry, servedEntries } from "../lib/catalog.js";
import { MODELS_DEV_PROVIDER, extractCanonicalIndex, extractCatalog } from "../lib/modelsdev.js";
import { alphaEndpoint, alphaHeaders, alphaThreadId, parseAlphaEvent, streamAlpha, toAlphaEnvelope } from "../lib/alpha-wire.js";
import { classifyPiAiError, endpointFor, SUPPORTED_PROTOCOLS, toPiContext, toPiModel } from "../lib/pi-wire.js";
import { fetchSubscription, fetchUsage, normalizeUsage, normalizeWindow, planInfo } from "../lib/usage.js";
import { CommandCodeAdapter, messageHasImages } from "../lib/adapter.js";

// ── settings ──────────────────────────────────────────────────────────────
test("config defaults describe Command Code's two transports", () => {
	const config = Config({});
	assert.equal(config.providerRoute, "commandcode-plus");
	assert.equal(config.baseURL, "https://api.commandcode.ai/provider/v1");
	assert.equal(config.apiKeyEnv, "CMD_API_KEY");
	assert.equal(config.channel, "provider");
	assert.equal(config.alphaVersion, "1.53.1");
	assert.equal(config.showUsage, true);
	assert.deepEqual([...CHANNELS], ["provider", "alpha"]);
	assert.deepEqual([...WIRE_PROTOCOLS], ["openai-completions", "anthropic-messages", "openai-responses"]);
});

test("config validates channel, alphaVersion and showUsage", () => {
	assert.equal(Config({ channel: "alpha" }).channel, "alpha");
	assert.throws(() => Config({ channel: "beta" }), /channel must be one of/);
	assert.throws(() => Config({ alphaVersion: "latest" }), /alphaVersion/);
	assert.equal(Config({ showUsage: false }).showUsage, false);
	assert.throws(() => Config({ showUsage: "no" }), /expected boolean/);
	// the settings scanner reads this descriptor: both new keys must be there
	const descriptor = Config.toJSON();
	assert.equal(descriptor.refs[12].meta.default, DEFAULTS.channel);
	assert.equal(descriptor.refs[13].meta.default, DEFAULTS.alphaVersion);
	assert.equal(descriptor.refs[14].meta.default, DEFAULTS.showUsage);
});

// ── catalog ───────────────────────────────────────────────────────────────
const LIVE_ROWS = [
	{ id: "claude-sonnet-5", name: "Claude Sonnet 5", context_length: 1000000, supported_endpoints: ["/messages"] },
	{ id: "gpt-6-astra", name: "GPT-6 Astra", context_length: 1050000, supported_endpoints: ["/chat/completions", "/responses"] },
	{ id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", context_length: 1000000, supported_endpoints: ["/chat/completions"] }
];
const DEV_PAYLOAD = {
	[MODELS_DEV_PROVIDER]: {
		npm: "@ai-sdk/openai-compatible",
		models: {
			"claude-sonnet-5": { name: "Claude Sonnet 5 (catalog)", limit: { context: 200000, output: 64000 }, modalities: { input: ["text", "image", "pdf"] }, reasoning: true, reasoning_options: [{ type: "effort", values: ["none", "low", "high"] }], provider: { npm: "@ai-sdk/anthropic" } },
			"deepseek/deepseek-v4-flash": { name: "DeepSeek V4 Flash (catalog)", limit: { output: 128000 }, modalities: { input: ["text"] } }
		}
	}
};

test("supported_endpoints decide the wire, preferring messages then chat", () => {
	assert.equal(protocolForEndpoints(["/messages"]), "anthropic-messages");
	assert.equal(protocolForEndpoints(["/chat/completions", "/responses"]), "openai-completions");
	assert.equal(protocolForEndpoints(["/responses"]), "openai-responses");
	assert.equal(protocolForEndpoints([]), undefined);
});

test("mergeCatalog lets the live gateway win and models.dev fill capabilities", () => {
	const dev = extractCatalog(DEV_PAYLOAD);
	const { catalog, liveIds } = mergeCatalog(LIVE_ROWS, dev);
	assert.deepEqual(liveIds, LIVE_ROWS.map((row) => row.id));
	const claude = catalog.get("claude-sonnet-5");
	assert.equal(claude.api, "anthropic-messages"); // gateway wins over npm
	assert.equal(claude.name, "Claude Sonnet 5");
	assert.equal(claude.contextWindow, 1000000);
	assert.equal(claude.maxTokens, 64000);          // models.dev only
	assert.equal(claude.reasoning, true);
	assert.deepEqual([...claude.efforts], ["low", "high"]);
	assert.equal(claude.offWire, "none");
	const gpt = catalog.get("gpt-6-astra");
	assert.equal(gpt.api, "openai-completions");
	assert.equal(gpt.contextWindow, 1050000);
	const deepseek = catalog.get("deepseek/deepseek-v4-flash");
	assert.equal(deepseek.api, "openai-completions");
	assert.equal(deepseek.maxTokens, 128000);
	// a models.dev entry the gateway no longer lists stays resolvable but is
	// not a candidate
	assert.equal(liveIds.includes("not-live"), false);
	// the stored entry is self-sufficient: it carries the protocol
	assert.equal(catalogEntryFields("claude-sonnet-5", catalog).api, "anthropic-messages");
	assert.equal(resolveEntry("claude-sonnet-5", {}, catalog).api, "anthropic-messages");
	assert.equal(resolveEntry("claude-sonnet-5", { api: "openai-completions" }, catalog).api, "openai-completions");
});

test("a live-only model borrows capabilities from its canonical entry", () => {
	const payload = {
		[MODELS_DEV_PROVIDER]: { npm: "@ai-sdk/openai-compatible", models: { "documented": { name: "Documented", limit: { output: 1000 }, modalities: { input: ["text"] } } } },
		xiaomi: { npm: "@ai-sdk/openai-compatible", models: {
			"mimo-v2.6-pro": { name: "MiMo V2.6 Pro", canonical_model_id: "xiaomi/mimo-v2.6-pro", limit: { context: 1048576, output: 131072 }, modalities: { input: ["text", "image"] }, reasoning: true, reasoning_options: [{ type: "effort", values: ["low", "high"] }] }
		} }
	};
	const canonical = extractCanonicalIndex(payload);
	assert.deepEqual([...canonical.keys()], ["xiaomi/mimo-v2.6-pro"]);
	const { catalog, liveIds, capabilitiesUnknown } = mergeCatalog([
		{ id: "documented", name: "Documented", context_length: 100, supported_endpoints: ["/chat/completions"] },
		{ id: "xiaomi/mimo-v2.6-pro", name: "MiMo V2.6 Pro", context_length: 1048576, supported_endpoints: ["/chat/completions"] },
		{ id: "totally-unknown/model", name: "Unknown", context_length: 1000, supported_endpoints: ["/chat/completions"] }
	], extractCatalog(payload), canonical);
	assert.deepEqual(liveIds, ["documented", "xiaomi/mimo-v2.6-pro", "totally-unknown/model"]);
	// canonical entry supplies modalities; the gateway still supplies the wire
	assert.deepEqual([...catalog.get("xiaomi/mimo-v2.6-pro").input], ["text", "image"]);
	assert.equal(catalog.get("xiaomi/mimo-v2.6-pro").api, "openai-completions");
	assert.equal(catalog.get("xiaomi/mimo-v2.6-pro").maxTokens, 131072);
	// a model nothing documents is reported as unknown, never as text-only
	assert.deepEqual(capabilitiesUnknown, ["totally-unknown/model"]);
	assert.equal(catalog.get("totally-unknown/model").input, undefined);
	// the commandcode section still wins when it exists
	assert.deepEqual(capabilitiesUnknown.includes("documented"), false);
});

test("image attachments are detected so unknown capabilities can fail loudly", () => {
	assert.equal(messageHasImages([{ role: "user", content: [{ type: "text", text: "hi" }] }]), false);
	assert.equal(messageHasImages([{ role: "user", content: [{ type: "image", attachment: { attachmentId: "i1" } }] }]), true);
	// an offloaded image is a text placeholder by the time it reaches the wire
	assert.equal(messageHasImages([{ role: "user", content: [{ type: "image", offloaded: true, attachment: { attachmentId: "i1" } }] }]), false);
	// images nested in a tool result count too
	assert.equal(messageHasImages([{ role: "user", content: [{ type: "tool-result", content: [{ type: "image", attachment: { attachmentId: "i2" } }] }] }]), true);
});

/** DSH >= 0.2.2-rc.5 validates an ImageRequestTarget exactly like this. */
function assertHostImageRequestTarget(target) {
	const checked = (value, name) => {
		assert.ok(Number.isSafeInteger(value) && value > 0, `${name} must be a positive integer (got ${String(value)})`);
	};
	checked(target.width, "Image request width");
	checked(target.height, "Image request height");
	checked(target.maxImageBytes, "Image request maxImageBytes");
	checked(target.imageTargetBytes, "Image request imageTargetBytes");
	assert.ok(target.imageTargetBytes <= target.maxImageBytes, "imageTargetBytes must not exceed maxImageBytes");
}

test("the adapter's imageRequestTarget carries the split byte budgets, plus maxBytes for old hosts", () => {
	const adapter = new CommandCodeAdapter({ options: () => Config({}), resolveApiKey: async () => "user_test" });
	const big = { attachmentId: "img-1", mediaType: "image/png", bytes: 900000, width: 4000, height: 3000 };
	const target = adapter.imageRequestTarget("commandcode-plus", "vision-model", big);
	assertHostImageRequestTarget(target);
	// long edge bounded to 2048 px, aspect ratio kept, both limits at the old 2 MiB budget
	assert.equal(target.width, 2048);
	assert.equal(target.height, 1536);
	assert.equal(target.maxImageBytes, 2 * 1024 * 1024);
	assert.equal(target.imageTargetBytes, 2 * 1024 * 1024);
	// pre-0.2.2-rc.5 hosts read only maxBytes
	assert.equal(target.maxBytes, target.maxImageBytes);

	// portrait images are bounded by their long edge as well
	const portrait = adapter.imageRequestTarget("commandcode-plus", "vision-model", { width: 1000, height: 5000, bytes: 10 });
	assert.deepEqual([portrait.width, portrait.height], [410, 2048]);
	assertHostImageRequestTarget(portrait);

	// small images are never enlarged and still carry a valid split target
	const small = adapter.imageRequestTarget("commandcode-plus", "vision-model", { width: 640, height: 480, bytes: 1000 });
	assert.deepEqual([small.width, small.height], [640, 480]);
	assertHostImageRequestTarget(small);
});

test("image preparation passes the split target to the host store and forwards the image", async () => {
	const config = Config({
		channel: "alpha",
		models: [{ id: "vision-model", name: "Vision", input: ["text", "image"], api: "openai-completions" }]
	});
	let seen;
	const attachments = {
		readImageRequest(ref, target) {
			seen = target;
			// the real store throws INVALID_ATTACHMENT_REF from readRequestImageFile
			assertHostImageRequestTarget(target);
			return Promise.resolve({ data: new Uint8Array([137, 80, 78, 71]), mediaType: "image/png", width: target.width, height: target.height });
		}
	};
	const previousFetch = globalThis.fetch;
	let sentBody;
	globalThis.fetch = async (_url, init) => {
		sentBody = JSON.parse(init.body);
		return alphaResponse([
			{ type: "text-delta", text: "ok" },
			{ type: "finish", finishReason: "stop" }
		]);
	};
	try {
		const adapter = new CommandCodeAdapter({
			options: () => config,
			resolveApiKey: async () => "user_test",
			resolveAttachments: () => attachments
		});
		const chunks = await collect(adapter.stream({
			provider: "commandcode-plus",
			model: "vision-model",
			messages: [{ role: "user", content: [{ type: "text", text: "look" }, { type: "image", attachment: { attachmentId: "img-1", mediaType: "image/png", bytes: 1234, width: 4000, height: 3000 } }] }]
		}));
		assert.ok(seen, "readImageRequest was called with a target");
		assert.equal(seen.width, 2048);
		assert.equal(seen.height, 1536);
		assertHostImageRequestTarget(seen);
		assert.ok(chunks.some((chunk) => chunk.type === "text-delta" && chunk.text === "ok"));
		const user = sentBody.params.messages.find((message) => message.role === "user");
		assert.deepEqual(user.content.map((part) => part.type), ["text", "image"]);
	} finally {
		globalThis.fetch = previousFetch;
	}
});

test("the official client catalog supplies modalities, efforts and plan gating", () => {
	const normalized = normalizeClientModel({
		id: "moonshotai/Kimi-K2.5",
		name: "Kimi K2.5",
		context_length: 256000,
		maxOutputTokens: null,
		inputModalities: ["text", "image"],
		reasoningEfforts: ["off", "low", "high"],
		minimumPlan: "individual-go",
		category: "opensource",
		display: { label: "Kimi K2.5", group: "Open Source", description: "multimodal frontend coding", badge: null },
		aliases: ["kimi-k2.5"]
	});
	assert.deepEqual([...normalized.entry.input], ["text", "image"]);
	// "off" is the model's off value, not a selectable level
	assert.deepEqual([...normalized.entry.efforts], ["low", "high"]);
	assert.equal(normalized.entry.offWire, "off");
	assert.equal(normalized.entry.reasoning, true);
	assert.equal(normalized.entry.maxTokens, undefined); // null stays absent
	assert.equal(normalized.entry.minimumPlan, "individual-go");
	assert.equal(normalized.entry.group, "Open Source");
	assert.equal(normalized.entry.description, "multimodal frontend coding");
	assert.equal(normalized.entry.contextWindow, 256000);
	// a text-only premium model is explicit, not unknown
	const claude = normalizeClientModel({ id: "claude-sonnet-5", inputModalities: ["text", "image"], minimumPlan: "individual-pro" });
	assert.deepEqual([...claude.entry.input], ["text", "image"]);
	assert.equal(claude.entry.minimumPlan, "individual-pro");
	const catalog = extractClientCatalog({ schemaVersion: 1, data: [{ id: "a", inputModalities: ["text"] }, { id: "b", inputModalities: [] }] });
	assert.deepEqual([...catalog.get("a").input], ["text"]);
	assert.deepEqual([...catalog.get("b").input], []);
});

test("merge order: gateway capabilities first, models.dev only fills the gaps", () => {
	const clientEntries = extractClientCatalog({ data: [
		{ id: "nvidia/nemotron-3.5-super-vl", name: "Nemotron 3.5 Super VL", context_length: 262144, inputModalities: ["text", "image"], reasoningEfforts: ["low", "medium", "high"] },
		{ id: "deepseek/deepseek-v4-flash", inputModalities: ["text"] }
	] });
	// models.dev knows an output cap the client catalog does not carry
	const dev = extractCatalog({ [MODELS_DEV_PROVIDER]: { models: {
		"nvidia/nemotron-3.5-super-vl": { limit: { output: 128000 }, modalities: { input: ["text"] } },
		"deepseek/deepseek-v4-flash": { limit: { output: 384000 }, modalities: { input: ["text"] } }
	} } });
	const { catalog, capabilitiesUnknown } = mergeCatalog([
		{ id: "nvidia/nemotron-3.5-super-vl", name: "Nemotron 3.5 Super VL (gateway)", context_length: 262144, supported_endpoints: ["/chat/completions"] },
		{ id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", context_length: 1000000, supported_endpoints: ["/chat/completions"] }
	], dev, undefined, clientEntries);
	const nemotron = catalog.get("nvidia/nemotron-3.5-super-vl");
	assert.deepEqual([...nemotron.input], ["text", "image"]); // gateway beats models.dev's stale ["text"]
	assert.equal(nemotron.maxTokens, 128000);                // models.dev fills the null
	assert.equal(nemotron.api, "openai-completions");        // protocol from the plain list
	assert.deepEqual([...nemotron.efforts], ["low", "medium", "high"]);
	assert.deepEqual(capabilitiesUnknown, []);
	// an id only models.dev documents still resolves, and only a model NO source
	// documents is reported unknown
	const { capabilitiesUnknown: unknown2 } = mergeCatalog([{ id: "ghost", supported_endpoints: ["/chat/completions"] }], dev, undefined, clientEntries);
	assert.deepEqual(unknown2, ["ghost"]);
});

test("client-only catalog rows are split into visible and retired", () => {
	const clientEntries = extractClientCatalog({ data: [
		{ id: "deepseek/deepseek-v4.1-flash-ultrafast", name: "UltraFast", inputModalities: ["text"] },
		{ id: "stealth/pixel-canary", name: "Pixel Canary", hidden: true, inputModalities: ["text", "image"], display: { notice: "preview ended" } },
		{ id: "plain/model", name: "Plain", inputModalities: ["text"] }
	] });
	assert.equal(clientEntries.get("stealth/pixel-canary").hidden, true);
	assert.equal(clientEntries.get("stealth/pixel-canary").notice, "preview ended");
	const { liveIds, clientOnlyVisible, clientOnlyHidden } = mergeCatalog(
		[{ id: "plain/model", context_length: 1000, supported_endpoints: ["/chat/completions"] }],
		undefined, undefined, clientEntries
	);
	assert.deepEqual(liveIds, ["plain/model"]);
	assert.deepEqual(clientOnlyVisible, ["deepseek/deepseek-v4.1-flash-ultrafast"]);
	assert.deepEqual(clientOnlyHidden, ["stealth/pixel-canary"]);
});

test("plan ranks decide which models the subscription can call", () => {
	assert.ok(planRank("individual-go") < planRank("individual-goat"));
	assert.ok(planRank("individual-goat") < planRank("individual-pro"));
	assert.ok(planRank("individual-pro") < planRank("individual-provider"));
	assert.equal(planRank("not-a-plan"), -1);
	// GOAT can call Go and GOAT models, not Pro/Provider/Max ones
	assert.equal(isPlanLocked("individual-go", "individual-goat"), false);
	assert.equal(isPlanLocked("individual-goat", "individual-goat"), false);
	assert.equal(isPlanLocked("individual-pro", "individual-goat"), true);
	assert.equal(isPlanLocked("individual-provider", "individual-goat"), true);
	assert.equal(isPlanLocked(null, "individual-goat"), false);
	assert.equal(isPlanLocked("individual-pro", null), false);      // unknown account plan
	assert.equal(isPlanLocked("mystery-plan", "individual-goat"), false); // unknown requirement
});

test("fetchSubscription reads just the plan, and never throws", async () => {
	const seen = [];
	const ok = await fetchSubscription({ baseURL: "https://api.commandcode.ai/provider/v1", apiKey: "k", fetchImpl: async (url) => {
		seen.push(new URL(String(url)).pathname);
		return new Response(JSON.stringify({ success: true, data: { planId: "individual-goat", status: "active", currentPeriodEnd: "2026-12-06T17:27:43.000Z" } }), { status: 200 });
	} });
	assert.deepEqual(seen, ["/alpha/billing/subscriptions"]);
	assert.equal(ok.planId, "individual-goat");
	assert.equal(ok.status, "active");
	assert.equal(typeof ok.currentPeriodEnd, "number");
	const bad = await fetchSubscription({ baseURL: "https://api.commandcode.ai/provider/v1", apiKey: "k", fetchImpl: async () => new Response("no", { status: 401 }) });
	assert.equal(bad.planId, null);
	assert.match(bad.error, /HTTP 401/);
});

test("servedEntries distinguishes the two empty-list meanings", () => {
	assert.deepEqual(servedEntries([], "catalog", ["a", "b"]).map((m) => m.id), ["a", "b"]);
	assert.deepEqual(servedEntries([], "selected", ["a", "b"]), []);
	assert.deepEqual(servedEntries([{ id: "x" }], "catalog", ["a"]).map((m) => m.id), ["x"]);
});

// ── provider wire ─────────────────────────────────────────────────────────
test("endpointFor keeps /v1 for OpenAI wires and strips it for Anthropic", () => {
	const base = "https://api.commandcode.ai/provider/v1";
	assert.equal(endpointFor(base, "anthropic-messages"), "https://api.commandcode.ai/provider");
	assert.equal(endpointFor(base, "openai-completions"), base);
	assert.equal(endpointFor(base, "openai-responses"), base);
	assert.deepEqual([...SUPPORTED_PROTOCOLS].sort(), ["anthropic-messages", "openai-completions", "openai-responses"]);
});

// ── alpha transport ───────────────────────────────────────────────────────
test("toPiModel carries the per-model wire, bearer auth and compat flags", () => {
	const base = "https://api.commandcode.ai/provider/v1";
	const claude = toPiModel({ id: "claude-sonnet-5", resolved: { api: "anthropic-messages", name: "Claude Sonnet 5", contextWindow: 1000000, maxTokens: 128000, input: ["text", "image"], reasoning: true, efforts: ["low", "high"], offWire: "off" }, baseURL: base, provider: "commandcode-plus" });
	assert.equal(claude.api, "anthropic-messages");
	assert.equal(claude.baseUrl, "https://api.commandcode.ai/provider");
	assert.equal(claude.provider, "commandcode-plus");
	assert.deepEqual([...claude.input], ["text", "image"]);
	assert.deepEqual(claude.thinkingLevelMap, { off: "off", low: "low", high: "high" });
	// no developer-role promotion on either OpenAI wire
	const gpt = toPiModel({ id: "gpt-6-astra", resolved: { api: "openai-completions", contextWindow: 1000000, maxTokens: 128000, input: ["text"] }, baseURL: base, provider: "commandcode-plus" });
	assert.equal(gpt.compat.supportsDeveloperRole, false);
	assert.equal(gpt.baseUrl, base);
	// DeepSeek chat models need reasoning_content passed back
	const deepseek = toPiModel({ id: "deepseek/deepseek-v4-flash", resolved: { api: "openai-completions", contextWindow: 1000000, maxTokens: 384000, input: ["text"] }, baseURL: base, provider: "commandcode-plus" });
	assert.equal(deepseek.compat.requiresReasoningContentOnAssistantMessages, true);
	// an unknown protocol is carried through so streamVia can refuse it loudly
	assert.equal(toPiModel({ id: "x", resolved: { api: "mystery" }, baseURL: base, provider: "p" }).api, "mystery");
});

test("toPiContext maps DSH messages, images and tool results", () => {
	const images = new Map([["img-1", { data: new Uint8Array([1, 2, 3]), mediaType: "image/png" }]]);
	const context = toPiContext({
		images,
		api: "openai-completions",
		provider: "commandcode-plus",
		options: {
			model: "deepseek/deepseek-v4-flash",
			system: "be brief",
			messages: [
				{ role: "system", content: [{ type: "text", text: "second system line" }] },
				{ role: "user", content: [{ type: "text", text: "look" }, { type: "image", attachment: { attachmentId: "img-1" } }, { type: "image", offloaded: true, attachment: { attachmentId: "img-2" } }] },
				{ role: "assistant", content: [{ type: "reasoning", text: "thinking" }, { type: "tool-call", id: "call_1", name: "read", arguments: "{\"path\":\"a\"}" }] },
				{ role: "user", source: { kind: "tool" }, content: [{ type: "tool-result", toolCallId: "call_1", content: [{ type: "text", text: "file body" }] }] }
			]
		}
	});
	assert.equal(context.systemPrompt, "be brief\n\nsecond system line");
	const user = context.messages[0];
	assert.equal(user.role, "user");
	assert.ok(Array.isArray(user.content));
	assert.equal(user.content[0].type, "text");
	assert.equal(user.content[1].type, "image");
	assert.equal(user.content[1].mimeType, "image/png");
	assert.equal(user.content[1].data, Buffer.from([1, 2, 3]).toString("base64"));
	// an offloaded image is a placeholder by the time it reaches the wire
	assert.equal(user.content.length, 2);
	const assistant = context.messages[1];
	const reasoning = assistant.content.find((part) => part.type === "thinking");
	assert.equal(reasoning.thinking, "thinking");
	assert.equal(reasoning.thinkingSignature, "reasoning_content");
	const toolCall = assistant.content.find((part) => part.type === "toolCall");
	assert.deepEqual(toolCall.arguments, { path: "a" });
	assert.equal(assistant.provider, "commandcode-plus");
	const toolResult = context.messages[2];
	assert.equal(toolResult.role, "toolResult");
	assert.equal(toolResult.toolName, "read");
	assert.equal(toolResult.toolCallId, "call_1");
});

test("pi-ai errors classify into retryable and terminal codes", () => {
	// the plan refusal must not be reported as a bad key
	assert.equal(classifyPiAiError('403 {"error":{"code":"upgrade_required","message":"upgrade required"}}'), "FORBIDDEN");
	assert.equal(classifyPiAiError("MODEL_NOT_IN_PLAN: Claude Sonnet 5 available in Pro and above plans"), "FORBIDDEN");
	assert.equal(classifyPiAiError("401 Invalid 'Authorization' header or token."), "AUTH");
	assert.equal(classifyPiAiError("429 rate limit exceeded"), "RATE_LIMIT");
	assert.equal(classifyPiAiError("503 Service Unavailable"), "SERVER");
	assert.equal(classifyPiAiError("Connection error."), "TRANSPORT");
	assert.equal(classifyPiAiError("request timed out"), "TIMEOUT");
	assert.equal(classifyPiAiError("context length exceeded"), "PI_AI_ERROR");
});

test("alpha endpoint is derived from the gateway origin only", () => {
	assert.equal(alphaEndpoint("https://api.commandcode.ai/provider/v1"), "https://api.commandcode.ai/alpha/generate");
	assert.equal(alphaEndpoint("https://relay.example.test/provider/v1/"), "https://relay.example.test/alpha/generate");
	assert.throws(() => alphaEndpoint("not a url"), /not a URL/);
});

test("alpha thread ids are stable UUIDs, because the gateway validates that", () => {
	const uuid = alphaThreadId("session-abc");
	assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.equal(alphaThreadId("session-abc"), uuid); // deterministic: prefix cache affinity
	assert.notEqual(alphaThreadId("session-abd"), uuid);
	// an input that already is a UUID passes through
	const real = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
	assert.equal(alphaThreadId(real), real);
});

test("alpha headers carry the CLI dialect and never leak into other wires", () => {
	const headers = alphaHeaders({ apiKey: "user_secret", version: "1.53.1", sessionId: "abc", extra: { "x-dsh": "1" } });
	assert.equal(headers.authorization, "Bearer user_secret");
	assert.equal(headers["x-command-code-version"], "1.53.1");
	assert.equal(headers["x-cli-environment"], "external");
	assert.equal(headers["x-session-id"], "abc");
	assert.equal(headers["x-taste-learning"], "false");
	assert.equal(headers["x-co-flag"], "false");
	assert.equal(headers["x-dsh"], "1");
});

test("alpha envelope mirrors the CLI's request shape", () => {
	const envelope = toAlphaEnvelope({
		options: {
			system: "",
			tools: [{ name: "read", description: "read a file", parameters: { type: "object" } }],
			messages: [
				{ role: "user", content: [{ type: "text", text: "hi" }] },
				{ role: "assistant", content: [{ type: "text", text: "ok" }, { type: "tool-call", id: "call_1", name: "read", arguments: "{\"path\":\"a\"}" }] },
				{ role: "user", source: { kind: "tool" }, content: [{ type: "tool-result", toolCallId: "call_1", content: [{ type: "text", text: "file body" }] }] }
			]
		},
		model: "z-ai/glm-5.3-flash",
		images: new Map(),
		maxTokens: 500000,
		effort: "high",
		sessionId: "s1",
		now: new Date("2026-11-07T00:00:00Z")
	});
	assert.equal(envelope.params.system, " "); // never empty: upstream would inject its own prompt
	assert.equal(envelope.params.max_tokens, 200000); // clamped to the upstream ceiling
	assert.equal(envelope.params.reasoning_effort, "high");
	assert.equal(envelope.params.stream, true);
	assert.match(envelope.threadId, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	assert.deepEqual(envelope.params.tools[0].input_schema, { type: "object" });
	const assistant = envelope.params.messages.find((m) => m.role === "assistant");
	assert.deepEqual(assistant.content[1], { type: "tool-call", toolCallId: "call_1", toolName: "read", input: { path: "a" } });
	const tool = envelope.params.messages.find((m) => m.role === "tool");
	assert.deepEqual(tool.content[0], { type: "tool-result", toolCallId: "call_1", toolName: "read", output: { type: "text", value: "file body" } });
	// no cap chosen -> the field is omitted entirely
	const noCap = toAlphaEnvelope({ options: { messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] }, model: "m", images: new Map() });
	assert.equal("max_tokens" in noCap.params, false);
});

test("parseAlphaEvent tolerates ndjson, SSE data: lines and junk", () => {
	assert.deepEqual(parseAlphaEvent('{"type":"text-delta","text":"x"}'), { type: "text-delta", text: "x" });
	assert.deepEqual(parseAlphaEvent('data: {"type":"finish"}'), { type: "finish" });
	assert.equal(parseAlphaEvent("   "), undefined);
	assert.equal(parseAlphaEvent("[DONE]"), undefined);
	assert.equal(parseAlphaEvent("not json"), undefined);
});

/** Build an alpha Response from event objects. */
function alphaResponse(lines) {
	return new Response(lines.map((line) => JSON.stringify(line)).join("\n") + "\n", {
		status: 200,
		headers: { "content-type": "application/x-ndjson" }
	});
}

async function collect(stream) {
	const chunks = [];
	for await (const chunk of stream) chunks.push(chunk);
	return chunks;
}

test("streamAlpha maps the event stream onto harness chunks", async () => {
	const chunks = await collect(streamAlpha({
		fetchImpl: async () => alphaResponse([
			{ type: "reasoning-delta", text: "think" },
			{ type: "text-delta", text: "Hel" },
			{ type: "text-delta", text: "lo" },
			{ type: "tool-input-start", id: "call_1", toolName: "read" },
			{ type: "tool-input-delta", id: "call_1", delta: "{\"path\"" },
			{ type: "tool-input-delta", id: "call_1", delta: ":\"a\"}" },
			{ type: "finish", finishReason: "tool-calls", totalUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, cachedInputTokens: 4 } }
		]),
		url: "https://api.commandcode.ai/alpha/generate",
		headers: {},
		body: {}
	}));
	assert.deepEqual(chunks[0], { type: "block-start", index: 0, blockType: "reasoning" });
	assert.deepEqual(chunks[1], { type: "reasoning-delta", index: 0, text: "think" });
	const text = chunks.find((chunk) => chunk.type === "text-delta");
	assert.equal(text.text, "Hel");
	const toolEnd = chunks.find((chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call");
	assert.equal(toolEnd.block.name, "read");
	assert.equal(toolEnd.block.arguments, "{\"path\":\"a\"}");
	const usage = chunks.find((chunk) => chunk.type === "usage");
	assert.deepEqual(usage.usage, { inputTokens: 6, outputTokens: 5, totalTokens: 15, cacheReadTokens: 4 });
	assert.deepEqual(chunks[chunks.length - 1], { type: "finish", reason: { kind: "tool-calls" } });
});

test("a first-class tool message becomes a tool result on both wires", () => {
	const toolMessage = { role: "tool", toolCallId: "call_9", isError: false, content: [{ type: "text", text: "file body" }] };
	const context = toPiContext({
		images: new Map(), api: "openai-completions", provider: "commandcode-plus",
		options: {
			model: "deepseek/deepseek-v4-flash",
			messages: [
				{ role: "assistant", content: [{ type: "tool-call", id: "call_9", name: "read", arguments: "{}" }] },
				toolMessage
			]
		}
	});
	const result = context.messages.find((message) => message.role === "toolResult");
	assert.ok(result, "a toolResult must be produced for role:tool");
	assert.equal(result.toolCallId, "call_9");
	assert.equal(result.toolName, "read");
	assert.equal(result.isError, false);
	assert.deepEqual(result.content, [{ type: "text", text: "file body" }]);
	const envelope = toAlphaEnvelope({ options: { messages: [
		{ role: "assistant", content: [{ type: "tool-call", id: "call_9", name: "read", arguments: "{}" }] },
		toolMessage
	] }, model: "z-ai/glm-5.3-flash", images: new Map() });
	const tool = envelope.params.messages.find((message) => message.role === "tool");
	assert.ok(tool, "a tool message must be produced for role:tool");
	assert.deepEqual(tool.content[0], { type: "tool-result", toolCallId: "call_9", toolName: "read", output: { type: "text", value: "file body" } });
	assert.equal(messageHasImages([{ role: "tool", content: [{ type: "image", attachment: { attachmentId: "i1" } }] }]), true);
});

test("finish-step is advisory and EOF after it still completes", async () => {
	const chunks = await collect(streamAlpha({
		fetchImpl: async () => alphaResponse([
			{ type: "text-delta", text: "hi" },
			{ type: "finish-step", finishReason: "length", totalUsage: { inputTokens: 5, outputTokens: 1 } },
			{ type: "finish", finishReason: "stop", totalUsage: { inputTokens: 7, outputTokens: 2 } }
		]),
		url: "u", headers: {}, body: {}
	}));
	assert.deepEqual(chunks.find((chunk) => chunk.type === "usage").usage, { inputTokens: 7, outputTokens: 2 });
	assert.deepEqual(chunks[chunks.length - 1], { type: "finish", reason: { kind: "stop" } });
	const eof = await collect(streamAlpha({
		fetchImpl: async () => alphaResponse([
			{ type: "text-delta", text: "hi" },
			{ type: "finish-step", finishReason: "stop", usage: { inputTokens: 3, outputTokens: 1 } }
		]),
		url: "u", headers: {}, body: {}
	}));
	assert.equal(eof[eof.length - 1].type, "finish");
	assert.equal(eof.find((chunk) => chunk.type === "usage").usage.inputTokens, 3);
});

test("streamAlpha reports auth and plan failures with typed codes", async () => {
	await assert.rejects(
		collect(streamAlpha({ fetchImpl: async () => new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid 'Authorization' header or token." } }), { status: 401 }), url: "u", headers: {}, body: {} })),
		(error) => error.code === "AUTH"
	);
	await assert.rejects(
		collect(streamAlpha({ fetchImpl: async () => new Response(JSON.stringify({ error: { code: "upgrade_required" } }), { status: 403 }), url: "u", headers: {}, body: {} })),
		(error) => error.code === "FORBIDDEN"
	);
	// an event-shaped error is a terminal finish, not a throw
	const chunks = await collect(streamAlpha({
		fetchImpl: async () => alphaResponse([{ type: "error", error: { message: "quota exhausted" } }]),
		url: "u", headers: {}, body: {}
	}));
	assert.equal(chunks[chunks.length - 1].reason.kind, "error");
});

test("streamAlpha refuses a stream that ends without a finish event", async () => {
	await assert.rejects(
		collect(streamAlpha({ fetchImpl: async () => alphaResponse([{ type: "text-delta", text: "partial" }]), url: "u", headers: {}, body: {} })),
		(error) => error.code === "STREAM_CLOSED"
	);
});

// ── usage ─────────────────────────────────────────────────────────────────
test("planInfo maps the CLI's plan ids", () => {
	assert.deepEqual(planInfo("individual-go"), { id: "individual-go", name: "Go", monthlyCredits: 10 });
	assert.deepEqual(planInfo("teams-pro"), { id: "teams-pro", name: "Teams Pro", monthlyCredits: 40 });
	assert.equal(planInfo("individual-ultra").name, "Ultra");
	// an unlisted plan id still renders a readable name instead of disappearing
	assert.deepEqual(planInfo("unheard-of"), { id: "unheard-of", name: "Unheard Of", monthlyCredits: null });
	assert.equal(planInfo(""), null);
});

test("normalizeWindow drops a window with no usable cap", () => {
	assert.equal(normalizeWindow({ window: "fiveHour" }), undefined);
	const five = normalizeWindow({ window: "fiveHour", used: 1, cap: 2, reset: 1794000000 });
	assert.equal(five.percent, 50);
	assert.equal(five.resetAt, 1794000000000);
	const weekly = normalizeWindow({ name: "weekly", used: 3, limit: 5, resetAt: "2026-11-08T00:00:00Z" });
	assert.equal(weekly.limit, 5);
	assert.equal(weekly.percent, 60);
});

test("normalizeUsage mirrors the CLI's pool arithmetic", () => {
	const view = normalizeUsage({
		whoami: { org: { id: "org_1", login: "demo" }, orgLimits: [{ scope: "org", limit: 10 }] },
		credits: { credits: { planId: "individual-go", monthlyCredits: 6.5, purchasedCredits: 2, freeCredits: 0, windowLimits: [{ window: "fiveHour", used: 1.2, cap: 2 }] } },
		subscription: { data: { planId: "individual-go", status: "active", currentPeriodEnd: "2026-12-01T00:00:00Z" } },
		summary: { totalCost: 1.5 },
		now: Date.parse("2026-11-07T00:00:00Z")
	});
	assert.equal(view.plan.name, "Go");
	assert.equal(view.plan.daysLeft, 24);
	assert.equal(view.credits.totalRemaining, 8.5);
	assert.equal(view.credits.totalPool, 12); // max(10, 6.5) + 2 + 0
	assert.ok(Math.abs(view.credits.usagePercent - 29.1667) < 0.001);
	assert.equal(view.windows.length, 1);
	assert.equal(view.usageUrl, "https://commandcode.ai/demo/settings/usage");
	assert.deepEqual(view.orgLimits, [{ scope: "org", limit: 10 }]);
	// an inactive subscription must not count its included credits in the pool
	const paused = normalizeUsage({
		credits: { credits: { monthlyCredits: 0, purchasedCredits: 5, freeCredits: 0 } },
		subscription: { data: { planId: "individual-go", status: "paused" } },
		summary: { totalCost: 3 }
	});
	assert.equal(paused.credits.totalPool, 8); // 0 + 5 + 3 spent, no plan grant
});

test("fetchUsage queries the four billing routes and tolerates partial failure", async () => {
	const seen = [];
	const fetchImpl = async (url) => {
		seen.push(new URL(String(url)));
		const path = new URL(String(url)).pathname;
		if (path === "/alpha/whoami") return new Response(JSON.stringify({ org: { id: "org_1", login: "demo" } }), { status: 200 });
		if (path === "/alpha/billing/credits") return new Response(JSON.stringify({ credits: { planId: "individual-pro", monthlyCredits: 20, purchasedCredits: 0, freeCredits: 0 } }), { status: 200 });
		if (path === "/alpha/billing/subscriptions") return new Response(JSON.stringify({ data: { planId: "individual-pro", status: "active" } }), { status: 200 });
		return new Response("{}", { status: 500 });
	};
	const view = await fetchUsage({ baseURL: "https://api.commandcode.ai/provider/v1", apiKey: "user_k", fetchImpl });
	assert.equal(view.ok, true);
	assert.equal(view.plan.name, "Pro");
	assert.deepEqual(view.errors, ["/alpha/usage/summary HTTP 500: {}"]);
	assert.deepEqual(seen.map((url) => url.pathname), ["/alpha/whoami", "/alpha/billing/credits", "/alpha/billing/subscriptions", "/alpha/usage/summary"]);
	assert.equal(seen[1].searchParams.get("orgId"), "org_1");
	// no route answered at all -> ok:false with the first error
	const dead = await fetchUsage({ baseURL: "https://api.commandcode.ai/provider/v1", apiKey: "user_k", fetchImpl: async () => new Response("no", { status: 401 }) });
	assert.equal(dead.ok, false);
	assert.match(dead.error, /HTTP 401/);
});
