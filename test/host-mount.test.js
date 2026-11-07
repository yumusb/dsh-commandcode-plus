import assert from "node:assert/strict";
import test from "node:test";

import { apply } from "../lib/index.js";

/** The gateway payloads the plugin asks for, so the mount runs offline. */
const PLAIN_MODELS = {
	object: "list",
	data: [
		{ id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", context_length: 1000000, supported_endpoints: ["/chat/completions"] },
		{ id: "claude-sonnet-5", name: "Claude Sonnet 5", context_length: 1000000, supported_endpoints: ["/messages"] }
	]
};
const CLIENT_CATALOG = {
	schemaVersion: 1,
	catalogVersion: "test-catalog",
	refreshAfterSeconds: 900,
	data: [
		{ id: "deepseek/deepseek-v4-flash", name: "DeepSeek V4 Flash", context_length: 1000000, inputModalities: ["text"], minimumPlan: "individual-go", category: "opensource" },
		{ id: "claude-sonnet-5", name: "Claude Sonnet 5", context_length: 1000000, inputModalities: ["text", "image"], minimumPlan: "individual-pro", category: "premium" }
	]
};
const USAGE = {
	ok: true,
	plan: { id: "individual-goat", name: "GOAT", daysLeft: 30 },
	credits: { hasCredits: true, totalRemaining: 70, totalPool: 70, usagePercent: 0, totalSpent: 0 },
	windows: [{ id: "fiveHour", percent: 0, resetAt: null }]
};

/** A stub host: enough of ctx for apply() to mount routes/commands/adapter. */
function makeHost({ config = {}, credential = "user_test" } = {}) {
	const previousFetch = globalThis.fetch;
	const calls = [];
	globalThis.fetch = async (url) => {
		const u = String(url);
		calls.push(u);
		const json = (payload) => ({ ok: true, status: 200, json: async () => payload });
		if (u.includes("models.dev")) return json({ commandcode: { npm: "@ai-sdk/openai-compatible", models: {} } });
		if (u.includes("view=client")) return json(CLIENT_CATALOG);
		if (u.endsWith("/models")) return json(PLAIN_MODELS);
		if (u.includes("/alpha/billing/subscriptions")) return json({ success: true, data: { planId: "individual-goat", status: "active", currentPeriodEnd: "2026-12-06T17:27:43.000Z" } });
		if (u.includes("/alpha/whoami")) return json({ success: true, user: { userName: "tester" }, org: null });
		if (u.includes("/alpha/billing/credits")) return json({ credits: { monthlyCredits: 70, purchasedCredits: 0, freeCredits: 0 }, windowLimits: { fiveHour: { used: 0, cap: 14 } } });
		if (u.includes("/alpha/usage/summary")) return json({ totalCost: 0 });
		if (u.includes("/alpha/generate")) return new Response(JSON.stringify({ error: { message: "not used in this test" } }), { status: 500 });
		return json({});
	};
	const routes = new Map();
	const commands = new Map();
	const registrations = [];
	const updates = [];
	const replaced = [];
	const effects = [];
	const noop = () => {};
	const ctx = {
		settings: {
			register: () => ({ get: () => ({}), watch: () => noop }),
			get: (ns) => (ns === "locale" ? { preference: "en" } : undefined),
			update: async (ns, patch) => { updates.push({ ns, patch }); },
			installSection: () => {},
			describe: () => [],
			configure: () => {},
			replace: async (ns, section) => { replaced.push({ ns, section }); }
		},
		llm: {
			registerAdapter: (route) => { registrations.push({ route, adapter: true }); return { replace: () => {} }; },
			listConfigurableProviders: () => []
		},
		webServer: { register: (options) => { routes.set(options.path, options); return noop; }, tapIndex: (fn) => { effects.push(fn); return noop; } },
		commands: { register: (command) => commands.set(command.name, command) },
		logger: { warn: () => {}, error: () => {}, info: () => {} },
		effect: (fn) => { effects.push(fn); try { fn(); } catch { /* route registration is what matters */ } return noop; },
		get: (name) => (name === "credentials" ? { resolve: async () => ({ value: credential }), set: async () => {} } : undefined),
		fiber: undefined
	};
	apply(ctx, configuration(config));
	return {
		routes, commands, registrations, updates, replaced, calls,
		restore: () => { globalThis.fetch = previousFetch; }
	};
}

/** `apply` takes the raw config object; keep the helper name out of the way. */
function configuration(overrides) {
	return { ...overrides };
}

/** Invoke one registered route the way DSH would. */
async function callRoute(host, path, body) {
	// The path may carry a query string (`?force=1`); routes are mounted by
	// pathname, while the handler still sees the full request URL.
	const [pathname, search] = path.split("?");
	const route = host.routes.get(pathname);
	assert.ok(route, `route ${pathname} is registered`);
	const req = {
		method: body === undefined ? "GET" : "POST",
		url: search === undefined ? pathname : `${pathname}?${search}`,
		on(event, handler) {
			if (event === "data") handler(Buffer.from(JSON.stringify(body ?? {})));
			if (event === "end") handler();
		}
	};
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(name, value) { this.headers[name] = value; },
		end(payload = "") { this.body = payload; }
	};
	await route.handler(req, res);
	return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
}

test("the plugin mounts its routes, command and adapter", async () => {
	const host = makeHost();
	try {
		assert.deepEqual([...host.routes.keys()].sort(), [
			"/dsh-commandcode-plus/client.js",
			"/dsh-commandcode-plus/config",
			"/dsh-commandcode-plus/models-apply",
			"/dsh-commandcode-plus/models-check",
			"/dsh-commandcode-plus/models-info",
			"/dsh-commandcode-plus/models-refresh",
			"/dsh-commandcode-plus/remove-route",
			"/dsh-commandcode-plus/test",
			"/dsh-commandcode-plus/usage"
		]);
		assert.deepEqual([...host.commands.keys()], ["commandcode-plus-refresh"]);
		assert.deepEqual(host.registrations[0].route, ["commandcode-plus"]);
	} finally {
		host.restore();
	}
});

test("models-info merges the catalogs and marks models above the account plan", async () => {
	const host = makeHost();
	try {
		const { status, json } = await callRoute(host, "/dsh-commandcode-plus/models-info");
		assert.equal(status, 200);
		assert.equal(json.ok, true);
		assert.equal(json.plan.id, "individual-goat");
		assert.equal(json.hideUnavailableModels, true);
		assert.equal(json.lockedCount, 1); // claude needs Pro, the account is GOAT
		const claude = json.candidates.find((candidate) => candidate.id === "claude-sonnet-5");
		const deepseek = json.candidates.find((candidate) => candidate.id === "deepseek/deepseek-v4-flash");
		assert.deepEqual([...claude.input], ["text", "image"]);
		assert.equal(claude.api, "anthropic-messages");
		assert.equal(claude.locked, true);
		// only locked candidates carry the flag at all
		assert.notEqual(deepseek.locked, true);
		assert.equal(deepseek.api, "openai-completions");
		// capabilities come from the gateway's client catalog, not models.dev
		assert.equal(json.candidates.some((candidate) => candidate.capabilitiesUnknown === true), false);
	} finally {
		host.restore();
	}
});

test("the usage route serves the plan behind the credential, and honours showUsage", async () => {
	const host = makeHost();
	try {
		const enabled = await callRoute(host, "/dsh-commandcode-plus/usage");
		assert.equal(enabled.status, 200);
		assert.equal(enabled.json.ok, true);
		assert.equal(enabled.json.plan.name, "GOAT");
		assert.equal(enabled.json.credits.hasCredits, true);
	} finally {
		host.restore();
	}
	const disabledHost = makeHost({ config: { showUsage: false } });
	try {
		const disabled = await callRoute(disabledHost, "/dsh-commandcode-plus/usage");
		assert.equal(disabled.status, 200);
		assert.deepEqual(disabled.json, { ok: true, disabled: true });
	} finally {
		disabledHost.restore();
	}
});

test("a forced usage read bypasses the host's 60-second cache", async () => {
	const host = makeHost();
	try {
		const upstreamAlphaCalls = () => host.calls.filter((url) => url.includes("/alpha/")).length;

		const first = await callRoute(host, "/dsh-commandcode-plus/usage");
		assert.equal(first.status, 200);
		assert.equal(first.json.cached, false);
		const afterFirst = upstreamAlphaCalls();
		assert.ok(afterFirst > 0);

		// Still inside the cache window: the poll is served from memory.
		const warm = await callRoute(host, "/dsh-commandcode-plus/usage");
		assert.equal(warm.json.cached, true);
		assert.equal(upstreamAlphaCalls(), afterFirst);

		// The widget's refresh button appends ?force=1: a user-initiated read
		// must reach the billing routes even while the cache is warm.
		const forced = await callRoute(host, "/dsh-commandcode-plus/usage?force=1");
		assert.equal(forced.status, 200);
		assert.equal(forced.json.cached, false);
		assert.ok(upstreamAlphaCalls() > afterFirst);
	} finally {
		host.restore();
	}
});

test("the config route round-trips the new settings and applies a model selection", async () => {
	const host = makeHost();
	try {
		const current = await callRoute(host, "/dsh-commandcode-plus/config");
		assert.equal(current.json.channel, "provider");
		assert.equal(current.json.alphaVersion, "1.53.1");
		assert.equal(current.json.showUsage, true);
		assert.equal(current.json.hideUnavailableModels, true);

		const applied = await callRoute(host, "/dsh-commandcode-plus/models-apply", { ids: ["claude-sonnet-5"] });
		assert.equal(applied.status, 200);
		assert.deepEqual(applied.json.models, ["claude-sonnet-5"]);
		const written = host.updates.at(-1);
		assert.equal(written.ns, "dsh-commandcode-plus");
		assert.equal(written.patch.modelSource, "selected");
		assert.equal(written.patch.models[0].id, "claude-sonnet-5");
		// the stored entry is self-sufficient: it keeps the wire protocol
		assert.equal(written.patch.models[0].api, "anthropic-messages");
	} finally {
		host.restore();
	}
});
