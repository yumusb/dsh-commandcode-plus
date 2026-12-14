import assert from "node:assert/strict";
import test from "node:test";

import {
	legacyAssertUsableApiKey,
	legacyResolveImageAttachmentAccess,
	legacyToolCallId
} from "../lib/dsh-compat.js";

test("legacy DSH helper fallbacks preserve plain tool ids and mapped images", () => {
	assert.equal(legacyToolCallId("call_123"), "call_123");
	assert.deepEqual(
		legacyResolveImageAttachmentAccess(
			{ imageHostPath() { return "/host/image.png"; } },
			(hostPath) => `/sandbox${hostPath}`,
			{ attachmentId: "image_1" }
		),
		{ readonlyPath: "/sandbox/host/image.png" }
	);
	assert.equal(
		legacyResolveImageAttachmentAccess({}, () => "/unreachable", { attachmentId: "image_1" }),
		undefined
	);
});

test("the API-key fallback mirrors dsh-llm 0.2.x admission", () => {
	// dsh-llm 0.3.0 no longer exports assertUsableApiKey; the fallback must
	// still trim a padded key and refuse the two values fetch cannot send.
	assert.equal(legacyAssertUsableApiKey("  user_abc  ", "pkg", "CMD_API_KEY"), "user_abc");
	assert.throws(
		() => legacyAssertUsableApiKey("   ", "pkg", "CMD_API_KEY"),
		(error) => error.code === "INVALID_CREDENTIAL" && /is blank/.test(error.message)
	);
	assert.throws(
		() => legacyAssertUsableApiKey("user_\u00e9", "pkg", "CMD_API_KEY"),
		(error) => error.code === "INVALID_CREDENTIAL" && /no HTTP header can carry/.test(error.message)
	);
});
