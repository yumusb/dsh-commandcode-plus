// @ts-check
/**
 * Compatibility boundary for DSH host packages.
 *
 * Import the host packages as namespaces so several DSH generations can load
 * this plugin, then fill in the helpers a given host does not export:
 *
 * - `ToolCallId()` only brands a string at runtime (missing on the oldest hosts);
 * - `resolveImageAttachmentAccess()` maps an optional attachment handle
 *   (introduced in dsh-llm 0.1.2);
 * - `assertUsableApiKey()` was exported through dsh-llm 0.2.x and is gone from
 *   dsh-llm 0.3.0, where credential admission lives in the LLM runtime instead.
 *   The local fallback repeats the exact 0.2.x diagnosis (trim, reject blank
 *   and header-unrepresentable keys) so older and newer hosts behave alike.
 */

import * as dshLlm from "@deepseek-ai/dsh-llm";
import * as dshLaunchEnvironment from "@deepseek-ai/dsh-launch-environment";
import * as dshCredentials from "@deepseek-ai/dsh-credentials";

/**
 * @param {Record<string, unknown>} module
 * @param {string} packageName
 * @param {string} name
 */
function requiredExport(module, packageName, name) {
	const value = module[name];
	if (value === undefined) {
		throw new Error(
			`dsh-commandcode-plus needs ${packageName}.${name}; update DSH or install a compatible plugin release`
		);
	}
	return value;
}

export const LlmAdapter = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "LlmAdapter"));
export const LlmError = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "LlmError"));
export const ReasoningEffortId = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "ReasoningEffortId"));
export const attributionHeaders = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "attributionHeaders"));
export const CONTEXT_WINDOW_EXCEEDED_CODE = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "CONTEXT_WINDOW_EXCEEDED_CODE"));
export const EMPTY_RESPONSE_CODE = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "EMPTY_RESPONSE_CODE"));
export const QUOTA_EXCEEDED_CODE = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "QUOTA_EXCEEDED_CODE"));
export const isContextWindowExceededError = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "isContextWindowExceededError"));
export const isQuotaExceededError = /** @type {any} */ (requiredExport(dshLlm, "@deepseek-ai/dsh-llm", "isQuotaExceededError"));
export const launchEnvironmentOf = /** @type {any} */ (requiredExport(dshLaunchEnvironment, "@deepseek-ai/dsh-launch-environment", "launchEnvironmentOf"));
export const credentialRef = /** @type {any} */ (requiredExport(dshCredentials, "@deepseek-ai/dsh-credentials", "credentialRef"));

// The refusal code for a blank or unrepresentable credential. Every 0.1/0.2
// host exports it; the string keeps the fallback usable if a future host does
// not.
export const INVALID_CREDENTIAL_CODE = typeof dshLlm.INVALID_CREDENTIAL_CODE === "string"
	? dshLlm.INVALID_CREDENTIAL_CODE
	: "INVALID_CREDENTIAL";

// dsh-llm's own transport invariant, copied so a host without the helper still
// refuses exactly what `fetch` would refuse to send: a blank key or a value
// containing characters no HTTP header can carry.
const LEGAL_API_KEY = /^[\x21-\x7E]+$/;

/**
 * Judge one supplied API key the way dsh-llm 0.1.x–0.2.x did: trim silently,
 * reject blank and header-unrepresentable values with `INVALID_CREDENTIAL`.
 * @param {unknown} raw - the credential exactly as supplied.
 * @param {string} pkg - the refusing package name, prefixed to the diagnostic.
 * @param {string} ref - the credential reference the value resolved through.
 * @returns {string} the trimmed, usable key.
 */
export function legacyAssertUsableApiKey(raw, pkg, ref) {
	const value = typeof raw === "string" ? raw.trim() : "";
	if (value.length === 0) {
		throw new LlmError(
			`${pkg}: the API key resolved from ${ref} is blank; set ${ref} to the raw key (the web Models page writes it) or export it in the launching environment`,
			INVALID_CREDENTIAL_CODE
		);
	}
	if (!LEGAL_API_KEY.test(value)) {
		throw new LlmError(
			`${pkg}: the API key resolved from ${ref} contains characters no HTTP header can carry; set ${ref} to the raw key alone (the web Models page writes it)`,
			INVALID_CREDENTIAL_CODE
		);
	}
	return value;
}

export const assertUsableApiKey = typeof dshLlm.assertUsableApiKey === "function"
	? dshLlm.assertUsableApiKey
	: legacyAssertUsableApiKey;

// ToolCallId() is an identity brand at runtime. Older DSH hosts use plain
// strings here, so preserving the string is exactly their native behavior.
export function legacyToolCallId(/** @type {string} */ id) {
	return id;
}

export const ToolCallId = typeof dshLlm.ToolCallId === "function"
	? dshLlm.ToolCallId
	: legacyToolCallId;

/**
 * Map an image attachment to a read-only execution path on older DSH hosts.
 * It mirrors the helper introduced in dsh-llm 0.1.2; if that host has no
 * attachment mapper, image access remains unavailable rather than breaking a
 * text-only request.
 *
 * @param {any} attachments
 * @param {(hostPath: string) => string|undefined} mapHostPath
 * @param {any} ref
 */
export function legacyResolveImageAttachmentAccess(attachments, mapHostPath, ref) {
	const hostPath = typeof attachments?.imageHostPath === "function"
		? attachments.imageHostPath(ref)
		: undefined;
	if (hostPath === undefined) return undefined;
	const readonlyPath = mapHostPath(hostPath);
	return readonlyPath === undefined ? undefined : { readonlyPath };
}

export const resolveImageAttachmentAccess = typeof dshLlm.resolveImageAttachmentAccess === "function"
	? dshLlm.resolveImageAttachmentAccess
	: legacyResolveImageAttachmentAccess;
