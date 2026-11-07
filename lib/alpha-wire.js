// @ts-check
/**
 * The `/alpha/generate` transport — Command Code's own CLI wire.
 *
 * The documented Provider API (`/provider/v1`) is what this plugin prefers, but
 * the $1 Go plan has no API access there: a valid Go key answers
 * `403 upgrade_required`. The Command Code CLI itself never uses that API — it
 * posts a JSON envelope to `/alpha/generate` and reads a newline-delimited
 * event stream back, and that endpoint is not plan-gated.
 *
 * This module speaks that envelope so Go-plan accounts work at all. It is
 * deliberately isolated from `pi-wire.js`: the wire is not an OpenAI or
 * Anthropic protocol, so no AI SDK can encode it, and everything here —
 * envelope, headers, NDJSON events, harness chunks — is implemented and tested
 * directly.
 *
 * The transport is UNDOCUMENTED and was reverse-engineered by third-party
 * projects. It works today; it may break without notice, and pinning
 * `x-command-code-version` (settings `alphaVersion`) is deliberate: the event
 * dialect belongs to the CLI build that produces it, so advertising a newer
 * version than the implemented dialect is worse than advertising an older one.
 *
 * @module dsh-commandcode-plus/alpha-wire
 */

import { createHash } from "node:crypto";
import {
	EMPTY_RESPONSE_CODE,
	LlmError,
	QUOTA_EXCEEDED_CODE,
	ToolCallId
} from "./dsh-compat.js";

/** The path of the CLI transport, relative to the gateway origin. */
export const ALPHA_PATH = "/alpha/generate";

/** Upstream rejects a larger `max_tokens` with a 400 ("expected number to be <=200000"). */
export const ALPHA_MAX_TOKENS_LIMIT = 200000;

/**
 * A deterministic UUID for the alpha transport's `threadId`.
 *
 * The gateway validates `threadId` as a UUID (`400 BAD_REQUEST: Invalid UUID at
 * "threadId"`), while a harness conversation id is an arbitrary string. Deriving
 * a v5-style UUID from the id keeps the two properties that matter: the same
 * conversation always maps to the same thread (so the upstream can cache the
 * prefix) and the mapping is stable across restarts. An input that already is a
 * UUID is passed through untouched.
 * @param {unknown} input
 * @returns {string}
 */
export function alphaThreadId(input) {
	const text = String(input ?? "");
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text)) return text;
	const bytes = Buffer.from(createHash("sha1").update(`dsh-commandcode-plus:${text}`).digest().subarray(0, 16));
	bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5 (name-based, SHA-1)
	bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * The alpha endpoint for one configured gateway base. The Provider base carries
 * `/provider/v1`, which is not part of the CLI route — only the origin is.
 * @param {string} baseURL - e.g. `https://api.commandcode.ai/provider/v1`.
 * @returns {string}
 */
export function alphaEndpoint(baseURL) {
	const trimmed = String(baseURL ?? "").replace(/\/+$/, "");
	try {
		return new URL(trimmed).origin + ALPHA_PATH;
	} catch {
		throw new LlmError(`baseURL "${baseURL}" is not a URL; cannot derive the alpha transport endpoint`, "INVALID_REQUEST");
	}
}

/**
 * Request headers for one alpha call.
 *
 * `x-cli-environment: external` is the documented value for callers that are
 * not the official CLI. The taste-learning opt-out and the co-flag are sent the
 * way third-party clients send them; the session id doubles as the envelope's
 * `threadId`, which keeps provider-side prefix caching warm across turns.
 * @param {object} input
 * @param {string} input.apiKey
 * @param {string} input.version - `x-command-code-version`.
 * @param {string} input.sessionId
 * @param {string} [input.projectSlug]
 * @param {Record<string, string>} [input.extra] - attribution headers.
 * @returns {Record<string, string>}
 */
export function alphaHeaders({ apiKey, version, sessionId, projectSlug = "dsh", extra }) {
	return {
		...(extra ?? {}),
		authorization: `Bearer ${apiKey}`,
		"content-type": "application/json",
		accept: "application/x-ndjson, text/event-stream, application/json",
		"x-command-code-version": version,
		"x-cli-environment": "external",
		"x-project-slug": projectSlug,
		"x-session-id": sessionId,
		"x-taste-learning": "false",
		"x-co-flag": "false"
	};
}

/**
 * Convert one user-side DSH block list into the AI-SDK-style content parts the
 * CLI envelope carries.
 * @param {readonly any[]} blocks
 * @param {Map<string, { data: Uint8Array, mediaType: string }>} images
 * @returns {any[]}
 */
function contentParts(blocks, images) {
	/** @type {any[]} */
	const parts = [];
	for (const block of blocks) {
		if (block.type === "text") {
			if (block.text.length > 0) parts.push({ type: "text", text: block.text });
		} else if (block.type === "image") {
			if (block.offloaded === true) continue;
			const version = images.get(block.attachment.attachmentId);
			if (version === undefined) continue;
			parts.push({
				type: "image",
				image: `data:${version.mediaType};base64,${Buffer.from(version.data).toString("base64")}`,
				mediaType: version.mediaType
			});
		}
	}
	return parts;
}

/**
 * The text of one tool-result block list.
 * @param {readonly any[]} blocks
 * @returns {string}
 */
function toolResultText(blocks) {
	return (blocks ?? []).filter((block) => block.type === "text").map((block) => block.text).join("");
}

/**
 * Build the `/alpha/generate` request body for one call.
 *
 * Vocabulary notes, all of them load-bearing:
 * - `params.system` is a single space when there is no system prompt, because
 *   the upstream otherwise injects its own multi-thousand-token default prompt
 *   into the request;
 * - tool results are their own `{ role: "tool", content: [...] }` message with
 *   the results of one assistant turn batched together;
 * - `max_tokens` is omitted unless this route actually chooses a cap, and is
 *   clamped to the upstream's hard ceiling;
 * - `threadId` is the harness conversation id, so the provider can cache the
 *   conversation prefix across turns.
 * @param {object} input
 * @param {import("@deepseek-ai/dsh-llm").GenerateOptions} input.options
 * @param {string} input.model - gateway model id.
 * @param {Map<string, { data: Uint8Array, mediaType: string }>} input.images
 * @param {number} [input.maxTokens] - request output cap; omitted when absent.
 * @param {string} [input.effort] - reasoning effort id ("off" sends nothing).
 * @param {string} [input.sessionId]
 * @param {Date} [input.now] - injectable clock for tests.
 * @returns {any}
 */
export function toAlphaEnvelope({ options, model, images, maxTokens, effort, sessionId, now = new Date() }) {
	/** @type {any[]} */
	const messages = [];
	/** @type {any[]} */
	let pendingToolResults = [];
	/** @type {Map<string, string>} */
	const toolNames = new Map();

	const flushToolResults = () => {
		if (pendingToolResults.length === 0) return;
		messages.push({ role: "tool", content: pendingToolResults });
		pendingToolResults = [];
	};

	for (const message of options.messages) {
		if (message.role === "system") continue; // folded into params.system
		if (message.role === "tool") {
			// DSH >= 0.1.7 first-class tool result (0.1.x kept it on a user
			// message with source.kind "tool", handled below).
			const result = /** @type {any} */ (message);
			pendingToolResults.push({
				type: "tool-result",
				toolCallId: result.toolCallId,
				toolName: toolNames.get(String(result.toolCallId)) ?? "",
				output: { type: "text", value: toolResultText(result.content) }
			});
			continue;
		}
		if (message.role === "user") {
			if (/** @type {any} */ (message.source)?.kind === "tool") {
				const result = /** @type {any} */ (message).content[0];
				const text = toolResultText(result.content ?? []);
				pendingToolResults.push({
					type: "tool-result",
					toolCallId: result.toolCallId,
					toolName: toolNames.get(String(result.toolCallId)) ?? "",
					output: { type: "text", value: text }
				});
				continue;
			}
			flushToolResults();
			const parts = contentParts(message.content, images);
			if (parts.length === 0) continue;
			messages.push({ role: "user", content: parts });
			continue;
		}
		// assistant
		flushToolResults();
		/** @type {any[]} */
		const blocks = [];
		for (const block of message.content) {
			if (block.type === "text") {
				if (block.text.length > 0) blocks.push({ type: "text", text: block.text });
			} else if (block.type === "tool-call") {
				toolNames.set(String(block.id), block.name);
				/** @type {any} */
				let input = {};
				try { input = JSON.parse(block.arguments); } catch { input = {}; }
				blocks.push({ type: "tool-call", toolCallId: block.id, toolName: block.name, input });
			}
			// reasoning blocks are NOT replayed: this wire has no signature field
			// and the CLI expects its own thinking format, not free text.
		}
		if (blocks.length === 0) continue;
		messages.push({ role: "assistant", content: blocks });
	}
	flushToolResults();

	/** @type {string[]} */
	const systemParts = [];
	if (typeof options.system === "string" && options.system.length > 0) systemParts.push(options.system);
	for (const message of options.messages) {
		if (message.role !== "system") continue;
		const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("");
		if (text.length > 0) systemParts.push(text);
	}

	/** @type {any} */
	const params = {
		model,
		system: systemParts.length > 0 ? systemParts.join("\n\n") : " ",
		messages,
		tools: Array.isArray(options.tools) && options.tools.length > 0
			? options.tools.map((tool) => ({
				name: tool.name,
				description: tool.description ?? "",
				input_schema: tool.parameters ?? { type: "object" }
			}))
			: [],
		stream: true,
		...(typeof maxTokens === "number" && maxTokens > 0
			? { max_tokens: Math.min(Math.floor(maxTokens), ALPHA_MAX_TOKENS_LIMIT) }
			: {}),
		...(typeof options.temperature === "number" ? { temperature: options.temperature } : {}),
		...(typeof effort === "string" && effort.length > 0 && effort !== "off" ? { reasoning_effort: effort } : {})
	};

	const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
	return {
		config: {
			workingDir: "",
			date: day,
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
		params,
		threadId: alphaThreadId(sessionId !== undefined && sessionId !== null && String(sessionId).length > 0
			? String(sessionId)
			: "dsh-commandcode-plus")
	};
}

/**
 * Parse one line of the alpha response stream.
 *
 * The CLI posts NDJSON, but tolerate an SSE `data: ` prefix and the `[DONE]`
 * sentinel as well: proxies in front of the gateway have been seen adding one.
 * @param {string} line
 * @returns {any|undefined}
 */
export function parseAlphaEvent(line) {
	let text = String(line ?? "").trim();
	if (text.length === 0) return undefined;
	if (text.startsWith("data:")) text = text.slice(5).trim();
	if (text.length === 0 || text === "[DONE]") return undefined;
	try {
		const parsed = JSON.parse(text);
		return parsed !== null && typeof parsed === "object" ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Classify an alpha failure into a harness failure code. The upstream's error
 * bodies are JSON, so both status and text are inspected: a Go plan answers
 * "upgrade_required" with a 403, which is a plan problem, not a bad key.
 * @param {string} message
 * @returns {string}
 */
export function classifyAlphaError(message) {
	const text = String(message ?? "");
	if (/\b401\b|unauthor|invalid.{0,20}(?:token|api key)|invalid '?authorization/i.test(text)) return "AUTH";
	if (/upgrade_required|api access|plan.{0,20}(?:required|upgrade)/i.test(text)) return "FORBIDDEN";
	if (/\b402\b|quota|credit|insufficient/i.test(text)) return QUOTA_EXCEEDED_CODE;
	if (/\b403\b|forbidden/i.test(text)) return "FORBIDDEN";
	if (/\b429\b|rate.?limit/i.test(text)) return "RATE_LIMIT";
	if (/\b400\b|bad_request|validation|expected/i.test(text)) return "INVALID_REQUEST";
	if (/\b5\d\d\b/.test(text)) return "SERVER";
	if (/time(?:d)?\s*out|timeout/i.test(text)) return "TIMEOUT";
	if (/abort/i.test(text)) return "ABORTED";
	return "PROVIDER_ERROR";
}

/**
 * Map the upstream `finishReason` plus the blocks seen into a harness finish
 * reason. An empty completed answer is reported as `EMPTY_RESPONSE` so the
 * harness can retry it, matching the provider-channel behaviour.
 * @param {string|undefined} finishReason
 * @param {boolean} sawContent
 * @returns {import("@deepseek-ai/dsh-llm").FinishReason}
 */
function finishReasonOf(finishReason, sawContent) {
	const reason = String(finishReason ?? "").toLowerCase();
	if (reason.includes("error")) {
		return { kind: "error", failure: { message: "alpha transport reported an error finish", code: "PROVIDER_ERROR" } };
	}
	if (!sawContent) {
		return {
			kind: "error",
			failure: { message: "model returned a completed response with no content", code: EMPTY_RESPONSE_CODE }
		};
	}
	if (reason === "length" || reason === "max_tokens" || reason === "max-tokens") return { kind: "max-tokens" };
	if (reason.startsWith("tool")) return { kind: "tool-calls" };
	return { kind: "stop" };
}

/**
 * Drive one alpha call and translate its events into harness chunks.
 *
 * The generator owns the whole block lifecycle the harness expects: a block is
 * opened with `block-start`, streamed with deltas, and closed with `block-end`
 * carrying the accumulated content — including the tool-call blocks, whose
 * final arguments only exist once the stream ends.
 *
 * `fetchImpl` is injectable so tests never touch the network.
 * @param {object} input
 * @param {typeof fetch} [input.fetchImpl]
 * @param {string} input.url
 * @param {Record<string, string>} input.headers
 * @param {any} input.body
 * @param {AbortSignal} [input.signal]
 * @returns {AsyncGenerator<import("@deepseek-ai/dsh-llm").StreamChunk, void, void>}
 */
export async function* streamAlpha({ fetchImpl = fetch, url, headers, body, signal }) {
	/** @type {Response} */
	let response;
	try {
		response = await fetchImpl(url, {
			method: "POST",
			headers,
			body: JSON.stringify(body),
			...(signal !== undefined ? { signal } : {})
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (signal?.aborted === true) {
			yield { type: "finish", reason: { kind: "aborted", failure: { message: "stream aborted", code: "ABORTED" } } };
			return;
		}
		throw new LlmError(`alpha transport request failed: ${message}`, classifyAlphaError(message));
	}
	if (!response.ok) {
		let text = "";
		try { text = (await response.text()).slice(0, 800); } catch { text = ""; }
		throw new LlmError(`alpha transport ${response.status}: ${text || response.statusText}`, classifyAlphaError(`${response.status} ${text}`));
	}

	/** One content block the harness has been told about. */
	/**
	 * @typedef {{ index: number, type: "text"|"reasoning"|"tool-call", text: string, id?: string, name?: string, arguments?: string, closed?: boolean }} AlphaBlock
	 */
	/** @type {AlphaBlock|undefined} */
	let current;
	/** @type {AlphaBlock[]} */
	const openTools = [];
	let nextIndex = 0;
	let sawContent = false;
	let finished = false;
	// `finish-step` is advisory (AI SDK streams may send it before the real
	// `finish`); remember what it said instead of terminating on it.
	/** @type {any} */
	let pendingUsage = null;
	/** @type {string|undefined} */
	let pendingFinish;

	/** @param {AlphaBlock} block @returns {any[]} */
	const closeBlock = (block) => {
		if (block.closed === true) return [];
		block.closed = true;
		if (block.type === "text") return [{ type: "block-end", index: block.index, block: { type: "text", text: block.text } }];
		if (block.type === "reasoning") return [{ type: "block-end", index: block.index, block: { type: "reasoning", text: block.text } }];
		return [{
			type: "block-end",
			index: block.index,
			block: {
				type: "tool-call",
				id: ToolCallId(String(block.id ?? "")),
				name: String(block.name ?? ""),
				arguments: block.arguments !== undefined && block.arguments.length > 0 ? block.arguments : "{}"
			}
		}];
	};

	/** Close the current text/reasoning block, if any. @returns {any[]} */
	const closeCurrent = () => {
		if (current === undefined) return [];
		const chunks = closeBlock(current);
		current = undefined;
		return chunks;
	};

	/** Close every open tool block, in opening order. @returns {any[]} */
	const closeTools = () => {
		const chunks = [];
		while (openTools.length > 0) {
			const block = openTools.shift();
			if (block !== undefined) chunks.push(...closeBlock(block));
		}
		return chunks;
	};

	/** Open a text/reasoning block after closing everything else. @returns {any[]} */
	const openText = (/** @type {"text"|"reasoning"} */ type) => {
		const chunks = [...closeCurrent(), ...closeTools()];
		current = { index: nextIndex++, type, text: "" };
		chunks.push({ type: "block-start", index: current.index, blockType: type });
		return chunks;
	};

	/** Open a tool block (possibly concurrently with other tool blocks). @returns {any[]} */
	const openTool = (/** @type {string} */ id, /** @type {string} */ name) => {
		const chunks = closeCurrent();
		/** @type {AlphaBlock} */
		const block = { index: nextIndex++, type: "tool-call", text: "", id, name, arguments: "" };
		openTools.push(block);
		chunks.push({ type: "block-start", index: block.index, blockType: "tool-call" });
		return { chunks, block };
	};

	/** @param {string|undefined} finishReason @param {any} usage @returns {any[]} */
	const finalize = (finishReason, usage) => {
		const chunks = [...closeCurrent(), ...closeTools()];
		chunks.push({
			type: "usage",
			usage: {
				// DSH token counts are DISJOINT: inputTokens is uncached input only,
				// cached input is reported separately (billed input = the sum). The
				// upstream total includes cache hits, so subtract them out.
				inputTokens: Math.max(0, Number(usage?.inputTokens ?? 0) - Number(usage?.cachedInputTokens ?? 0)),
				outputTokens: Number(usage?.outputTokens ?? 0),
				...(typeof usage?.totalTokens === "number" ? { totalTokens: usage.totalTokens } : {}),
				...(typeof usage?.cachedInputTokens === "number" && usage.cachedInputTokens > 0
					? { cacheReadTokens: usage.cachedInputTokens }
					: {}),
				...(typeof usage?.reasoningTokens === "number" && usage.reasoningTokens > 0
					? { reasoningTokens: usage.reasoningTokens }
					: {})
			}
		});
		chunks.push({ type: "finish", reason: finishReasonOf(finishReason, sawContent) });
		return chunks;
	};

	/** Handle one decoded event line. @returns {any[]} */
	const handle = (/** @type {any} */ event) => {
		const type = event.type;
		if (type === "error" || (event.error !== undefined && type === undefined)) {
			const failure = event.error ?? event;
			const message = JSON.stringify(failure).slice(0, 800);
			finished = true;
			return [{ type: "finish", reason: { kind: "error", failure: { message, code: classifyAlphaError(message) } } }];
		}
		if (type === "text-delta") {
			const text = String(event.text ?? "");
			if (text.length === 0) return [];
			const chunks = current?.type === "text" ? closeTools() : openText("text");
			current.text += text;
			sawContent = true;
			chunks.push({ type: "text-delta", index: current.index, text });
			return chunks;
		}
		if (type === "reasoning-delta") {
			const text = String(event.text ?? "");
			if (text.length === 0) return [];
			const chunks = current?.type === "reasoning" ? closeTools() : openText("reasoning");
			current.text += text;
			// reasoning IS content: a model that spends its whole budget thinking
			// must be reported by its finish reason (length -> max-tokens), not as
			// an empty answer
			sawContent = true;
			chunks.push({ type: "reasoning-delta", index: current.index, text });
			return chunks;
		}
		if (type === "tool-input-start" || type === "tool-call") {
			const id = event.id ?? event.toolCallId;
			if (id === undefined || id === null) return [];
			const key = String(id);
			let block = openTools.find((candidate) => candidate.id === key);
			/** @type {any[]} */
			let chunks = [];
			if (block === undefined) {
				const opened = openTool(key, String(event.toolName ?? ""));
				chunks = opened.chunks;
				block = opened.block;
			}
			if (event.toolName !== undefined && event.toolName !== null && String(event.toolName).length > 0) {
				block.name = String(event.toolName);
			}
			if (type === "tool-call" && event.input !== undefined && event.input !== null) {
				block.arguments = JSON.stringify(event.input);
				chunks.push({
					type: "tool-call-delta",
					index: block.index,
					id: ToolCallId(key),
					...(block.name !== undefined && block.name.length > 0 ? { name: block.name } : {}),
					argumentsDelta: block.arguments
				});
			}
			sawContent = true;
			return chunks;
		}
		if (type === "tool-input-delta") {
			const id = event.id ?? event.toolCallId;
			const block = id === undefined || id === null ? undefined : openTools.find((candidate) => candidate.id === String(id));
			const delta = String(event.delta ?? "");
			if (block === undefined || delta.length === 0) return [];
			block.arguments = (block.arguments ?? "") + delta;
			return [{
				type: "tool-call-delta",
				index: block.index,
				id: ToolCallId(String(id)),
				...(block.name !== undefined && block.name.length > 0 ? { name: block.name } : {}),
				argumentsDelta: delta
			}];
		}
		if (type === "finish-step") {
			// advisory: capture and keep reading for the terminal `finish`
			pendingUsage = event.totalUsage ?? event.usage ?? pendingUsage;
			pendingFinish = event.finishReason ?? pendingFinish;
			return [];
		}
		if (type === "finish") {
			finished = true;
			return finalize(
				event.finishReason ?? pendingFinish,
				event.totalUsage ?? event.usage ?? pendingUsage ?? {}
			);
		}
		return [];
	};

	/** @type {ReadableStreamDefaultReader<Uint8Array>|undefined} */
	const reader = response.body?.getReader();
	if (reader === undefined) throw new LlmError("alpha transport returned no response body", "STREAM_CLOSED");

	const decoder = new TextDecoder();
	let buffer = "";
	/**
	 * Parse and handle every complete line currently buffered.
	 * @returns {any[]}
	 */
	const drain = () => {
		const chunks = [];
		let newline = buffer.indexOf("\n");
		while (newline >= 0) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");
			const event = parseAlphaEvent(line);
			if (event === undefined) continue;
			chunks.push(...handle(event));
			if (finished) break;
		}
		return chunks;
	};

	try {
		while (!finished) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			for (const chunk of drain()) yield chunk;
		}
		if (!finished) {
			buffer += decoder.decode();
			for (const chunk of drain()) yield chunk;
			if (!finished && buffer.trim().length > 0) {
				const event = parseAlphaEvent(buffer);
				buffer = "";
				if (event !== undefined) for (const chunk of handle(event)) yield chunk;
			}
		}
	} finally {
		try { await reader.cancel(); } catch { /* already closed */ }
	}

	if (!finished && (pendingUsage !== null || pendingFinish !== undefined)) {
		for (const chunk of finalize(pendingFinish, pendingUsage ?? {})) yield chunk;
		finished = true;
	}
	if (!finished) {
		throw new LlmError(
			"alpha transport ended without a finish event (stream closed early)",
			"STREAM_CLOSED"
		);
	}
}
