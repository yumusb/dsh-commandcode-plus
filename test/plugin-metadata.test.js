import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("package publishes DSH-localized Command Code metadata", async () => {
	const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
	const en = JSON.parse(await readFile(new URL("../locale/en.json", import.meta.url), "utf8"));
	const zh = JSON.parse(await readFile(new URL("../locale/zh.json", import.meta.url), "utf8"));
	const icon = await readFile(new URL("../assets/commandcode-plus.svg", import.meta.url), "utf8");
	const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
	const readmeZh = await readFile(new URL("../README.zh.md", import.meta.url), "utf8");

	// Current DSH resolves this resource before loading the plugin. Older DSH
	// ignores it and keeps package.json's English description as its fallback.
	assert.equal(manifest.name, "dsh-commandcode-plus");
	// Version is asserted against the manifest itself, never a hardcoded
	// release: bumping the version must not fail the metadata test.
	assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
	assert.equal(manifest.exports["./locale/*.json"], "./locale/*.json");
	assert.ok(manifest.files.includes("locale/*.json"));
	assert.equal(manifest.icon, "assets/commandcode-plus.svg");
	assert.ok(manifest.files.includes("assets/*.svg"));
	assert.match(icon, /^<svg\b/);
	assert.ok(Buffer.byteLength(icon, "utf8") <= 256 * 1024);
	assert.equal(typeof manifest.description, "string");
	assert.match(manifest.description, /Command Code/);
	assert.equal(manifest.engines.node, ">=22.19.0");
	// DSH >= 0.2 decides from `engines.dsh` alone and ignores peerDependencies;
	// the 0.3 line (currently 0.3.0-rc.1) is the release this package is
	// verified against.
	assert.equal(manifest.engines.dsh, ">=0.1.0-rc.8 <0.4.0-0");
	const dshPeerRange = ">=0.1.0-rc.8 <0.4.0-0";
	for (const peer of ["@deepseek-ai/dsh-credentials", "@deepseek-ai/dsh-launch-environment", "@deepseek-ai/dsh-llm"]) {
		assert.equal(manifest.peerDependencies[peer], dshPeerRange);
	}
	assert.equal(en.meta.title, "Command Code Plus");
	assert.equal(zh.meta.title, "Command Code Plus");
	assert.match(zh.meta.description, /Command Code/);
	assert.match(import.meta.resolve("dsh-commandcode-plus/locale/zh.json"), /locale\/zh\.json$/);
	// The two locale dictionaries must stay key-for-key in sync: the card falls
	// back to the key itself for anything missing.
	assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
	assert.match(readme, /## DSH compatibility/);
	assert.match(readme, /## Plan usage widget \(sidebar\)/);
	assert.match(readme, /`0\.1\.0-rc\.8`/);
	assert.match(readme, /`0\.2\.1-rc\.2`/);
	assert.match(readme, /Node\.js ≥ 22\.19\.0/);
	assert.match(readmeZh, /## DSH 兼容性/);
	assert.match(readmeZh, /## 用量组件（侧边栏）/);
	assert.match(readmeZh, /`0\.1\.0-rc\.8`/);
	assert.match(readmeZh, /`0\.2\.1-rc\.2`/);
	assert.match(readmeZh, /Node\.js ≥ 22\.19\.0/);
	assert.doesNotMatch(manifest.description, /opencode/i);
});
