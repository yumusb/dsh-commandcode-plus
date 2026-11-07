// @ts-check
/**
 * Plan usage for the plugin card's progress bars.
 *
 * Command Code's plan quota is NOT on the Provider API. It lives on the same
 * set of `/alpha` routes the official CLI polls, and the CLI bundle publishes
 * both the routes and the field names this module speaks:
 *
 *   GET /alpha/whoami?limits=1                       → identity + org limits
 *   GET /alpha/billing/credits?orgId=…               → remaining credits,
 *                                                      plan id, window limits
 *   GET /alpha/billing/subscriptions?orgId=…         → plan status + period
 *   GET /alpha/usage/summary?orgId=…&since=…         → spend in the period
 *
 * None of them is documented. They are read-only GETs, they use the same API
 * key as inference, and each one is optional: a plan without a subscription
 * still answers credits, and an error on one route must not blank the widget.
 * Every call is therefore independently tolerant, and the normalizer reports
 * what it could not read instead of inventing a number.
 *
 * The view this module returns is what the browser renders:
 *   - `credits`: the remaining monthly/purchased/free credits, the total pool
 *     and the percentage used (the card's primary bar);
 *   - `windows`: the rolling limits (5-hour, weekly, …) with their own caps and
 *     reset instants;
 *   - `plan`: id/display name/status/period end, so the card can say
 *     "Go · active · renews in 21 days";
 *   - `usageUrl`: the Studio page for the same numbers, when an identity is
 *     available.
 *
 * @module dsh-commandcode-plus/usage
 */

/** The CLI's own route names (undocumented; see the module comment). */
export const USAGE_PATHS = Object.freeze({
	whoami: "/alpha/whoami",
	credits: "/alpha/billing/credits",
	subscriptions: "/alpha/billing/subscriptions",
	summary: "/alpha/usage/summary"
});

/**
 * Monthly included credits per plan id, straight from the CLI bundle. Used only
 * to compute the pool for terminals that report a lower remaining number than
 * the plan grants; when a plan id is unknown the pool falls back to the
 * reported remaining credits.
 * @type {Record<string, number>}
 */
const PLAN_CREDITS = Object.freeze({
	"individual-go": 10,
	"individual-go-v1": 10,
	"individual-goat": 70,
	"individual-pro": 30,
	"individual-pro-v1": 80,
	"individual-provider": 15,
	"individual-max": 150,
	"individual-ultra": 300,
	"teams-pro": 40
});

/** Plan display names, from the same table the CLI uses. */
const PLAN_NAMES = Object.freeze({
	"individual-go": "Go",
	"individual-go-v1": "Go",
	"individual-goat": "GOAT",
	"individual-pro": "Pro",
	"individual-pro-v1": "Pro",
	"individual-provider": "Provider",
	"individual-max": "Max",
	"individual-ultra": "Ultra",
	"teams-pro": "Teams Pro"
});

/** Plans whose subscription is healthy enough to count its included credits. */
const ACTIVE_STATUSES = new Set(["active", "trialing", "past_due"]);

/** Where the Studio web app lives (the CLI's own default). */
export const STUDIO_ORIGIN = "https://commandcode.ai";

/**
 * The alpha API origin for a configured Provider base.
 * @param {string} baseURL
 * @returns {string}
 */
export function usageOrigin(baseURL) {
	const trimmed = String(baseURL ?? "").replace(/\/+$/, "");
	try {
		return new URL(trimmed).origin;
	} catch {
		return "https://api.commandcode.ai";
	}
}

/**
 * Map a plan id to its display name and included monthly credits. Unknown ids
 * are shown as-is rather than hidden — an unlisted plan should still report
 * what it used.
 * @param {unknown} planId
 * @returns {{ id: string, name: string, monthlyCredits: number|null }|null}
 */
export function planInfo(planId) {
	if (typeof planId !== "string" || planId.length === 0) return null;
	const name = PLAN_NAMES[planId]
		?? planId.replace(/^individual-/, "").replace(/^teams-/, "Teams ")
			.split(/[-_]/).filter(Boolean)
			.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
	return {
		id: planId,
		name,
		monthlyCredits: typeof PLAN_CREDITS[planId] === "number" ? PLAN_CREDITS[planId] : null
	};
}

/**
 * One numeric field, accepting numbers and numeric strings.
 * @param {unknown} value
 * @returns {number|undefined}
 */
function numeric(value) {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && value.trim().length > 0) {
		const parsed = Number(value);
		if (Number.isFinite(parsed)) return parsed;
	}
	return undefined;
}

/**
 * A reset instant as epoch milliseconds. The CLI reports either a JS date
 * string or a Unix timestamp in seconds, depending on the field.
 * @param {unknown} value
 * @returns {number|undefined}
 */
function timestamp(value) {
	if (typeof value === "number" && Number.isFinite(value)) {
		// the gateway sends 0 for "no reset scheduled" (a window that has not
		// started yet), which is not the Unix epoch
		if (value <= 0) return undefined;
		// seconds vs milliseconds: anything below 10^11 is seconds
		return value < 1e11 ? value * 1000 : value;
	}
	if (typeof value === "string" && value.length > 0) {
		const parsed = Date.parse(value);
		if (!Number.isNaN(parsed)) return parsed;
	}
	return undefined;
}

/**
 * Normalize one rolling window limit.
 *
 * The gateway has been observed naming the fields differently across builds
 * (`window`/`name`, `cap`/`limit`, `reset`/`resetAt`), so each is read
 * tolerantly and a window with no usable cap is dropped: a bar with no limit
 * cannot be drawn honestly.
 * @param {Record<string, unknown>} raw
 * @returns {{ id: string, label: string, used: number, limit: number, percent: number, resetAt: number|null }|undefined}
 */
export function normalizeWindow(raw, fallbackId = "window") {
	if (raw === null || typeof raw !== "object") return undefined;
	const source = /** @type {Record<string, unknown>} */ (raw);
	const id = typeof source.window === "string" && source.window.length > 0
		? source.window
		: typeof source.name === "string" && source.name.length > 0
			? source.name
			: typeof source.scope === "string" ? source.scope : fallbackId;
	const limit = numeric(source.cap) ?? numeric(source.limit);
	const used = numeric(source.used) ?? numeric(source.spent) ?? 0;
	if (limit === undefined || limit <= 0) return undefined;
	const percent = Math.max(0, Math.min(100, (used / limit) * 100));
	return {
		id,
		label: typeof source.label === "string" && source.label.length > 0 ? source.label : id,
		used,
		limit,
		percent,
		resetAt: timestamp(source.reset) ?? timestamp(source.resetAt) ?? timestamp(source.reset_at) ?? timestamp(source.resetsAt) ?? null
	};
}

/**
 * The rolling windows from the gateway's `windowLimits` field.
 *
 * Live responses send an OBJECT keyed by window name:
 *   `{ limited, exceeded, fiveHour: { used, cap, exceeded, resetAt }, weekly: {...} }`
 * while other builds (and older third-party notes) describe an array of
 * `{ window, used, cap }`. Both are accepted; the meta keys (`limited`,
 * `exceeded`) are not windows and are skipped.
 * @param {unknown} windowLimits
 * @returns {Array<{ id: string, label: string, used: number, limit: number, percent: number, resetAt: number|null }>}
 */
export function extractWindows(windowLimits) {
	if (Array.isArray(windowLimits)) {
		return windowLimits.map((entry) => normalizeWindow(entry)).filter(Boolean);
	}
	if (windowLimits === null || typeof windowLimits !== "object") return [];
	const windows = [];
	for (const [key, value] of Object.entries(windowLimits)) {
		if (key === "limited" || key === "exceeded" || key === "window") continue;
		if (value === null || typeof value !== "object") continue;
		const window = normalizeWindow(/** @type {Record<string, unknown>} */ (value), key);
		if (window !== undefined) windows.push(window);
	}
	return windows;
}

/**
 * The whole view for one account, from the four raw upstream payloads.
 *
 * All arithmetic mirrors the CLI's own `projectUsageView`: a plan's included
 * credits only count while its subscription is active, and the pool is
 * `max(planCredits, monthlyRemaining) + purchased + free` so an account that
 * never spent anything still shows 0% instead of a divide-by-zero.
 * @param {object} input
 * @param {any} [input.whoami]
 * @param {any} [input.credits] - `/alpha/billing/credits` payload.
 * @param {any} [input.subscription] - `/alpha/billing/subscriptions` payload.
 * @param {any} [input.summary] - `/alpha/usage/summary` payload.
 * @param {number} [input.now]
 * @returns {Record<string, any>}
 */
export function normalizeUsage({ whoami = null, credits = null, subscription = null, summary = null, now = Date.now() }) {
	// Upstream bodies have been seen both bare and wrapped in `{data: …}`;
	// unwrap defensively so a shape change degrades one field, not the widget.
	const subscriptionPayload = subscription?.data ?? null;
	const subscriptionData = subscriptionPayload?.data ?? subscriptionPayload ?? null;
	const creditPayload = credits?.data ?? credits ?? null;
	const creditBody = creditPayload?.credits ?? null;
	const summaryData = summary?.data ?? summary ?? null;
	// The plan id usually comes from the subscription, but the credits body can
	// carry it too; without one, the pool falls back to the reported remaining.
	const planId = (typeof subscriptionData?.planId === "string" && subscriptionData.planId.length > 0 && subscriptionData.planId)
		|| (typeof creditBody?.planId === "string" && creditBody.planId.length > 0 && creditBody.planId)
		|| null;
	const plan = planInfo(planId);
	const status = typeof subscriptionData?.status === "string"
		? subscriptionData.status
		: planId !== null ? "active" : null;
	const monthlyRemaining = Math.max(0, numeric(creditBody?.monthlyCredits) ?? 0);
	const purchasedRemaining = Math.max(0, numeric(creditBody?.purchasedCredits) ?? 0);
	const freeRemaining = Math.max(0, numeric(creditBody?.freeCredits) ?? 0);
	const totalRemaining = monthlyRemaining + purchasedRemaining + freeRemaining;
	const totalSpent = Math.max(0, numeric(summaryData?.totalCost) ?? 0);
	// A paused/cancelled subscription's included credits are gone, so they must
	// not inflate the pool; the CLI makes the same distinction.
	const active = status !== null && ACTIVE_STATUSES.has(status);
	const included = active && plan?.monthlyCredits != null ? plan.monthlyCredits : null;
	const totalPool = included !== null
		? Math.max(included, monthlyRemaining) + purchasedRemaining + freeRemaining
		: totalRemaining + totalSpent;
	const usagePercent = totalPool > 0 ? Math.max(0, Math.min(100, ((totalPool - totalRemaining) / totalPool) * 100)) : 0;
	// `windowLimits` is a SIBLING of `credits` in the live response (the CLI
	// reads `response.credits?.windowLimits` from the whole payload); accept it
	// nested inside `credits` too for older shapes.
	const windows = extractWindows(creditPayload?.windowLimits ?? creditBody?.windowLimits);
	const entity = whoami?.org?.login ?? whoami?.user?.userName ?? null;
	const periodEnd = timestamp(subscriptionData?.currentPeriodEnd) ?? timestamp(summaryData?.periodEnd) ?? null;
	const periodStart = timestamp(subscriptionData?.currentPeriodStart) ?? null;
	return {
		plan: plan === null ? null : {
			id: plan.id,
			name: plan.name,
			status,
			currentPeriodStart: periodStart,
			currentPeriodEnd: periodEnd,
			daysLeft: periodEnd === null ? null : Math.max(0, Math.ceil((periodEnd - now) / 86400000))
		},
		credits: {
			monthlyRemaining,
			purchasedRemaining,
			freeRemaining,
			totalRemaining,
			totalSpent,
			totalPool,
			usagePercent,
			// the card shows the bar only when there is something to divide
			hasCredits: totalPool > 0
		},
		windows,
		orgLimits: Array.isArray(whoami?.orgLimits) ? whoami.orgLimits : [],
		usageUrl: entity === null ? null : `${STUDIO_ORIGIN}/${entity}/settings/usage`,
		now
	};
}

/**
 * One authenticated GET against the alpha API.
 * @param {object} input
 * @param {typeof fetch} input.fetchImpl
 * @param {string} input.url
 * @param {string} input.apiKey
 * @param {number} input.timeoutMs
 * @returns {Promise<{ data: any, error: string|null }>}
 */
async function getJson({ fetchImpl, url, apiKey, timeoutMs }) {
	try {
		const res = await fetchImpl(url, {
			headers: {
				accept: "application/json",
				authorization: `Bearer ${apiKey}`
			},
			signal: AbortSignal.timeout(timeoutMs)
		});
		if (!res.ok) {
			const body = await res.text().catch(() => "");
			// report the path, not the full URL: it is what the operator can map
			// back to a route, without leaking the gateway host into the card
			let path = url;
			try { path = new URL(url).pathname; } catch { /* keep the input */ }
			return { data: null, error: `${path} HTTP ${res.status}${body.length > 0 ? `: ${body.slice(0, 200)}` : ""}` };
		}
		const json = await res.json().catch(() => null);
		return { data: json, error: null };
	} catch (error) {
		let path = url;
		try { path = new URL(url).pathname; } catch { /* keep the input */ }
		return { data: null, error: `${path}: ${error instanceof Error ? error.message : String(error)}` };
	}
}

/**
 * Read only the subscription, for plan-aware model filtering. Much cheaper than
 * the full usage read (one request), and returns `planId: null` on any failure
 * so a caller never filters against a guess.
 * @param {object} input
 * @param {string} input.baseURL
 * @param {string} input.apiKey
 * @param {number} [input.timeoutMs]
 * @param {typeof fetch} [input.fetchImpl]
 * @returns {Promise<{ planId: string|null, status: string|null, currentPeriodEnd: number|null, error: string|null }>}
 */
export async function fetchSubscription({ baseURL, apiKey, timeoutMs = 15000, fetchImpl = fetch }) {
	const url = new URL(USAGE_PATHS.subscriptions, usageOrigin(baseURL)).toString();
	const result = await getJson({ fetchImpl, url, apiKey, timeoutMs });
	const data = result.data?.data ?? null;
	return {
		planId: typeof data?.planId === "string" && data.planId.length > 0 ? data.planId : null,
		status: typeof data?.status === "string" ? data.status : null,
		currentPeriodEnd: timestamp(data?.currentPeriodEnd) ?? null,
		error: result.error
	};
}

/**
 * Query the plan usage for one credential.
 *
 * Every route is attempted independently and may fail; the returned object
 * carries the errors so the card can distinguish "no usage data on this plan"
 * from "the key/route is wrong". `ok` is false only when NOTHING could be read.
 *
 * @param {object} input
 * @param {string} input.baseURL - configured Provider base (only its origin is used).
 * @param {string} input.apiKey
 * @param {number} [input.timeoutMs]
 * @param {typeof fetch} [input.fetchImpl]
 * @param {number} [input.now]
 * @returns {Promise<Record<string, any>>}
 */
export async function fetchUsage({ baseURL, apiKey, timeoutMs = 15000, fetchImpl = fetch, now = Date.now() }) {
	const origin = usageOrigin(baseURL);
	const call = (/** @type {string} */ path, /** @type {Record<string, string>} */ params = {}) => {
		const url = new URL(path, origin);
		for (const [key, value] of Object.entries(params)) {
			if (value !== null && value !== undefined && value !== "") url.searchParams.set(key, value);
		}
		return getJson({ fetchImpl, url: url.toString(), apiKey, timeoutMs });
	};

	const whoamiResult = await call(USAGE_PATHS.whoami, { limits: "1" });
	const orgId = whoamiResult.data?.org?.id;
	const [creditsResult, subscriptionResult] = await Promise.all([
		call(USAGE_PATHS.credits, orgId === undefined ? {} : { orgId: String(orgId) }),
		call(USAGE_PATHS.subscriptions, orgId === undefined ? {} : { orgId: String(orgId) })
	]);
	const since = subscriptionResult.data?.data?.currentPeriodStart;
	const summaryResult = await call(USAGE_PATHS.summary, {
		...(orgId === undefined ? {} : { orgId: String(orgId) }),
		...(typeof since === "string" && since.length > 0 ? { since } : {})
	});

	const errors = [whoamiResult.error, creditsResult.error, subscriptionResult.error, summaryResult.error]
		.filter((error) => error !== null);
	const view = normalizeUsage({
		whoami: whoamiResult.data,
		credits: creditsResult.data,
		subscription: subscriptionResult.data,
		summary: summaryResult.data,
		now
	});
	const hasAny = whoamiResult.data !== null || creditsResult.data !== null || subscriptionResult.data !== null;
	return {
		ok: hasAny,
		...(hasAny ? {} : { error: errors[0] ?? "no usage data available" }),
		errors,
		...view
	};
}
