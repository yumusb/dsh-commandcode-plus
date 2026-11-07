// dsh-commandcode-plus — browser half.
//
// Hand-authored client bundle in the DSH module-loader factory format:
// `window.__ModuleLoader__.load({ id, factory })`. The factory receives the
// module-table `require`, so only shell-externalized modules may be imported
// (react / react/jsx-runtime are in the static table).
//
// One card in Settings → Plugins → Plugin configuration owns the whole
// integration:
//   - connection: gateway baseURL, the transport `channel` (the documented
//     Provider API or the experimental alpha CLI wire the $1 Go plan needs),
//     that wire's `alphaVersion`, and the API key (written to the credentials
//     seam host-side, never kept in the browser) plus a live test call;
//   - models: fetch the gateway list, pick which to enable, apply. Applying an
//     empty pick is legal and disables every model.
// The stored key value never returns to the browser: the card only learns
// whether one is configured.
window.__ModuleLoader__.load({
	id: "dsh-commandcode-plus",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		let react_jsx_runtime = require("react/jsx-runtime");
		let react = require("react");

		// ── locale dictionaries ──
		// Registered with DSH's own locale service, so the card follows the same
		// language as the rest of the harness. `bind(ns)` returns a live
		// translate function that reads the active locale at call time.
		const NS = "dsh-commandcode-plus";
		const zh = {
			"cap.context": "{value} 上下文",
			"cap.output": "{value} 输出",
			"cap.image": "图文",
			"cap.unknown": "能力未标注",
			"cap.planNeeds": "需 {plan} 套餐",
			"cap.clientOnly": "CLI 目录独有",
			"widget.credits": "月额度",
			"widget.fiveHour": "5 小时窗口",
			"widget.weekly": "每周窗口",
			"widget.resetsIn": "{time} 后重置",
			"widget.resetsAt": "{date} 重置",
			"widget.refresh": "刷新",
			"widget.planDays": "{plan} · {days} 天后续费",
			"widget.railFallback": "CC",
			"save.failed": "保存失败：{msg}",
			"save.ok": "已保存。网关 {url}{key}",
			"save.keySet": "，密钥已配置",
			"save.keyUnset": "，尚未配置密钥",
			"test.failed": "连接失败：{msg}",
			"test.api.anthropic": "Anthropic 协议",
			"test.api.openai": "OpenAI 协议",
			"test.api.responses": "OpenAI Responses 协议",
			"test.api.alpha": "Alpha CLI 协议",
			"test.ok": "连接正常：凭据有效 · {summary} · {ms} ms",
			"test.blocked": " · 但 {detail}",
			"test.unsaved": " · 测的是输入框里的值，尚未保存",
			"hint.upgrade": "该密钥没有 Provider API 权限（upgrade_required）：$1 Go 套餐请把接入通道切换为 alpha（实验性）后重试。",
			"hint.upgradeAlpha": "alpha 通道同样被拒绝（upgrade_required）：请确认套餐、密钥与 CLI 版本（alphaVersion）是否匹配。",
			"test.passed": "已通过",
			"fetch.failed": "获取失败：{msg}",
			"fetch.empty": "网关没有返回任何模型",
			"apply.failed": "应用失败：{msg}",
			"apply.none": "已停用全部模型，模型选择器中将不再显示。",
			"apply.ok": "已启用 {n} 个模型。",
			"title.loading": "读取中…",
			"title.count": "{n} 个模型已启用",
			"desc": "连接 Command Code 网关，并选择要在此启用的模型。",
			"field.baseUrl": "网关地址",
			"field.channel": "接入通道",
			"channel.providerTitle": "Provider API · 官方接口",
			"channel.providerDesc": "文档化的 OpenAI / Anthropic 兼容接口。GOAT、Pro、Max、Provider、Team 套餐可用；$1 Go 套餐没有此接口权限。",
			"channel.alphaTitle": "Alpha · CLI 通道（实验性）",
			"channel.alphaDesc": "$1 Go 套餐唯一可用的通道，复用 CLI 的未公开 /alpha/generate 接口；上游可能随时改动，并可能违反服务条款。",
			"channel.recommended": "推荐",
			"channel.detectedPlan": "检测到套餐：{plan}",
			"channel.provider": "Provider API",
			"channel.alpha": "Alpha（Go 套餐）",
			"channel.providerHelp": "官方文档接口，适用于 Provider / GOAT / Pro / Max / Team 套餐；$1 Go 套餐没有此接口权限。",
			"channel.alphaHelp": "实验性：复用 CLI 使用的未公开 /alpha/generate 协议，是 $1 Go 套餐唯一可用的通道；上游可能随时改动，并可能违反服务条款。",
			"channel.alphaWarn": "Alpha 通道是实验性、未公开的接口，存在 ToS 风险；出现异常时可切回 Provider API。",
			"channel.switchAlpha": "切换到 alpha",
			"field.alphaVersion": "CLI 版本（高级）",
			"alphaVersion.hint": "作为 x-command-code-version 发送，用于匹配网关的 CLI 事件格式；除非上游要求，不要主动升级。",
			"field.showUsage": "在侧边栏显示套餐用量",
			"field.hideUnavailable": "只显示当前套餐可用的模型",
			"hideUnavailable.hint": "模型列表按官方目录的套餐门槛过滤；已启用的模型即使超出套餐也会保留，方便取消。查不到套餐时不会隐藏任何模型。",
			"filter.onlyAvailable": "只看套餐可用",
			"models.plan": "当前套餐：{plan}",
			"models.hiddenByPlan": "已隐藏 {n} 个需更高档位的模型",
			"showUsage.hint": "开启后在左侧边栏底部显示额度与滚动窗口进度条；拨动即生效并自动保存，关闭后不再请求任何账单接口。",
			"usage.title": "套餐用量",
			"usage.loading": "正在读取用量…",
			"usage.refresh": "刷新",
			"usage.none": "该账号暂无可用用量数据（账单接口未返回额度）。",
			"usage.off": "用量显示已关闭（可在上方打开）。",
			"usage.failed": "用量读取失败：{msg}",
			"usage.plan": "{plan} · {status}",
			"usage.renews": "{days} 天后重置",
			"usage.credits": "额度",
			"usage.remaining": "剩余 {remaining} / 总池 {pool}",
			"usage.spent": "已用 {percent}% · 本期花费 {spent}",
			"usage.windows": "滚动窗口",
			"usage.window.fiveHour": "5 小时窗口",
			"usage.window.weekly": "每周窗口",
			"usage.windowReset": "重置：{time}",
			"usage.openStudio": "在 Studio 查看用量",
			"usage.alphaNote": "用量来自 CLI 使用的未公开账单接口，可能随时变化。",
			"key.configured": "密钥已配置",
			"key.unconfigured": "未配置密钥",
			"key.placeholderSet": "已配置，留空则不修改",
			"key.placeholderNew": "粘贴 API 密钥",
			"key.label": "API 密钥",
			"btn.saving": "保存中…",
			"btn.save": "保存",
			"btn.testing": "测试中…",
			"btn.test": "测试连接",
			"conn.hint": "保存会把上面的值写入配置；测试连接直接测输入框里的值，不必先保存。",
			"models.loading": "正在读取模型配置…",
			"models.all": "尚未固定模型清单，当前提供全部可用模型。",
			"models.selected": "当前仅提供所选模型；取消全部勾选即可停用。",
			"models.via": "候选来源：{url}",
			"models.stale": "以下模型已下线：{ids}",
			"models.undocumented": "以下模型目录已不再收录，可能已下线：{ids}",
			"btn.checking": "检查中…",
			"btn.check": "检查模型可用性",
			"check.ok": "已检查 {n} 个模型，全部可用 · {ms} ms",
			"check.blocked": " · 另有被政策或地区限制的：{ids}",
			"check.unavailable": "以下模型网关仍在列出，但提供方已不再提供：{ids}（已检查 {n} 个 · {ms} ms）",
			"check.failed": "检查失败：{msg}",
			"check.removed": "已移除并保存：{ids}（现在启用 {n} 个）",
			"check.dirty": "当前有未应用的改动，请先点「启用所选」或「放弃改动」，再移除这些模型。",
			"check.loadFirst": "模型列表还没加载好；请点「重新获取」后再运行可用性检查。",
			"check.drop": "移除这些模型并保存",
			"row.undocumented": "目录未收录",
			"btn.fetching": "获取中…",
			"btn.refetch": "重新获取",
			"search.placeholder": "搜索模型",
			"count": "已选 {picked} / {total}",
			"count.visible": "已选 {picked} / {total} · 显示 {visible}",
			"filter.label": "筛选模型",
			"filter.multimodal": "多模态",
			"filter.all": "全部",
			"filter.on": "已启用",
			"filter.off": "未启用",
			"sel.allVisible": "全选显示项",
			"sel.all": "全选",
			"sel.invert": "反选",
			"sel.clearVisible": "取消显示项",
			"sel.clear": "清空",
			"list.empty": "没有可用模型。",
			"list.noMatch": "没有匹配的模型。",
			"btn.applying": "应用中…",
			"btn.disableAll": "停用全部模型",
			"btn.enable": "启用所选 ({n})",
			"btn.discard": "放弃更改",
			"dirty": "有未保存的更改",
			"conflict.title": "模型重复了",
			"conflict.body": "你在默认的模型配置里也启用了 Command Code，所以这些模型会出现两次。",
			"conflict.models": "（{n} 个模型）",
			"conflict.remove": "删掉 {provider}",
			"conflict.removing": "移除中…",
			"conflict.removed": "已移除路由 {provider}。",
			"conflict.failed": "移除失败：{msg}",
			"btn.syncAll": "全量同步",
			"btn.syncing": "同步中…",
			"sync.confirm": "全量同步会用网关当前的模型列表覆盖现有选择，继续？",
			"sync.ok": "已同步 {n} 个模型（新增 {added}，移除 {removed}）。",
			"sync.failed": "同步失败：{msg}",
			"sync.hint": "把网关当前列出的全部模型写入本插件清单（会覆盖现有选择）。",
			"adv.title": "高级设置",
			"adv.readonly": "以下值来自配置文件；需要修改时请使用 DSH 的设置文件或模型页。",
			"adv.route": "路由：{route}",
			"adv.credential": "凭据引用：{ref}",
			"adv.source": "模型来源：{source}",
			"adv.limits": "重试 {retries} 次 · 元数据超时 {timeout} ms · 流式超时 {stream} ms",
			"adv.defaults": "默认上下文 {ctx} · 默认输出 {max}",
		};
		const en = {
			"cap.context": "{value} context",
			"cap.output": "{value} output",
			"cap.image": "Image",
			"cap.unknown": "Capabilities unknown",
			"cap.planNeeds": "Needs {plan}",
			"cap.clientOnly": "Catalog-only",
			"widget.credits": "Monthly",
			"widget.fiveHour": "5-hour window",
			"widget.weekly": "Weekly window",
			"widget.resetsIn": "Resets in {time}",
			"widget.resetsAt": "Resets {date}",
			"widget.refresh": "Refresh",
			"widget.planDays": "{plan} · {days}d left",
			"widget.railFallback": "CC",
			"save.failed": "Save failed: {msg}",
			"save.ok": "Saved. Gateway {url}{key}",
			"save.keySet": ", API key configured",
			"save.keyUnset": ", API key not configured",
			"test.failed": "Connection failed: {msg}",
			"test.api.anthropic": "Anthropic protocol",
			"test.api.openai": "OpenAI protocol",
			"test.api.responses": "OpenAI Responses protocol",
			"test.api.alpha": "Alpha CLI protocol",
			"test.ok": "Connected: credential accepted · {summary} · {ms} ms",
			"test.blocked": " · but {detail}",
			"test.unsaved": " · tested the field values, which are not saved yet",
			"hint.upgrade": "This key has no Provider API access (upgrade_required). On the $1 Go plan, switch the channel to alpha (experimental) and retry.",
			"hint.upgradeAlpha": "The alpha channel was refused too (upgrade_required). Check the plan, the key, and the CLI version (alphaVersion).",
			"test.passed": "passed",
			"fetch.failed": "Fetch failed: {msg}",
			"fetch.empty": "The gateway returned no models",
			"apply.failed": "Apply failed: {msg}",
			"apply.none": "All models disabled; the picker no longer lists them.",
			"apply.ok": "Enabled {n} model(s).",
			"title.loading": "Loading…",
			"title.count": "{n} model(s) enabled",
			"desc": "Connect your Command Code gateway and pick the models to use here.",
			"field.baseUrl": "Gateway URL",
			"field.channel": "Channel",
			"channel.providerTitle": "Provider API · documented",
			"channel.providerDesc": "The documented OpenAI/Anthropic-compatible API. Works on GOAT, Pro, Max, Provider and Team plans; the $1 Go plan has no access.",
			"channel.alphaTitle": "Alpha · CLI transport (experimental)",
			"channel.alphaDesc": "The only transport the $1 Go plan has; reuses the CLI's undocumented /alpha/generate endpoint. Upstream may change it, and it may violate the terms of service.",
			"channel.recommended": "Recommended",
			"channel.detectedPlan": "Detected plan: {plan}",
			"channel.provider": "Provider API",
			"channel.alpha": "Alpha (Go plan)",
			"channel.providerHelp": "The documented API for Provider / GOAT / Pro / Max / Team plans. The $1 Go plan has no Provider API access.",
			"channel.alphaHelp": "Experimental: reuses the CLI's undocumented /alpha/generate transport, the only route the $1 Go plan has. Upstream may change it at any time, and using it may violate the terms of service.",
			"channel.alphaWarn": "The alpha channel is an experimental, undocumented transport and carries ToS risk. Switch back to Provider API if anything misbehaves.",
			"channel.switchAlpha": "Switch to alpha",
			"field.alphaVersion": "CLI version (advanced)",
			"alphaVersion.hint": "Sent as x-command-code-version to match the gateway's CLI event format. Do not bump it unless upstream requires it.",
			"field.showUsage": "Show plan usage in the sidebar",
			"field.hideUnavailable": "Show only models this plan can use",
			"hideUnavailable.hint": "Filters the model list by the plan requirement declared in the official catalog. Models you already enabled stay visible so you can uncheck them, and an unknown plan hides nothing.",
			"filter.onlyAvailable": "Only usable models",
			"models.plan": "Plan: {plan}",
			"models.hiddenByPlan": "{n} models need a higher plan",
			"showUsage.hint": "Shows credits and rolling-window bars at the bottom of the sidebar. Applies and saves immediately; off makes no billing request.",
			"usage.title": "Plan usage",
			"usage.loading": "Loading usage…",
			"usage.refresh": "Refresh",
			"usage.none": "No usage data for this account (the billing routes returned no limits).",
			"usage.off": "Usage display is off (enable it above).",
			"usage.failed": "Could not read usage: {msg}",
			"usage.plan": "{plan} · {status}",
			"usage.renews": "Renews in {days} days",
			"usage.credits": "Credits",
			"usage.remaining": "{remaining} left of {pool}",
			"usage.spent": "{percent}% used · {spent} spent this period",
			"usage.windows": "Rolling windows",
			"usage.window.fiveHour": "5-hour window",
			"usage.window.weekly": "Weekly window",
			"usage.windowReset": "Resets {time}",
			"usage.openStudio": "Open usage in Studio",
			"usage.alphaNote": "Usage comes from the undocumented billing routes the CLI polls; they may change at any time.",
			"key.configured": "API key configured",
			"key.unconfigured": "API key not configured",
			"key.placeholderSet": "Configured — leave blank to keep",
			"key.placeholderNew": "Paste the API key",
			"key.label": "API key",
			"btn.saving": "Saving…",
			"btn.save": "Save",
			"btn.testing": "Testing…",
			"btn.test": "Test connection",
			"conn.hint": "Save stores the fields above; Test connection probes them as typed, so saving first is not required.",
			"models.loading": "Loading model configuration…",
			"models.all": "No fixed list yet; every available model is served.",
			"models.selected": "Only the selected models are served; clear the selection to disable all.",
			"models.via": "Candidates from {url}",
			"models.stale": "No longer offered: {ids}",
			"models.undocumented": "No longer in the catalog, possibly retired: {ids}",
			"btn.checking": "Checking…",
			"btn.check": "Check model availability",
			"check.ok": "Checked {n} model(s), all available · {ms} ms",
			"check.blocked": " · also restricted by policy or region: {ids}",
			"check.unavailable": "The gateway still lists these, but the provider no longer serves them: {ids} (checked {n} · {ms} ms)",
			"check.failed": "Check failed: {msg}",
			"check.removed": "Removed and saved: {ids} ({n} now enabled)",
			"check.dirty": "There are unapplied changes; click Enable selected or Discard first, then remove these models.",
			"check.loadFirst": "The model list has not loaded yet; press Refetch and run the availability check afterwards.",
			"check.drop": "Remove these models and save",
			"row.undocumented": "Not in catalog",
			"btn.fetching": "Fetching…",
			"btn.refetch": "Refresh list",
			"search.placeholder": "Search models",
			"count": "{picked} / {total} selected",
			"count.visible": "{picked} / {total} selected · {visible} shown",
			"filter.label": "Filter models",
			"filter.multimodal": "Multimodal",
			"filter.all": "All",
			"filter.on": "Enabled",
			"filter.off": "Disabled",
			"sel.allVisible": "Select shown",
			"sel.all": "Select all",
			"sel.invert": "Invert",
			"sel.clearVisible": "Clear shown",
			"sel.clear": "Clear",
			"list.empty": "No models available.",
			"list.noMatch": "No matching models.",
			"btn.applying": "Applying…",
			"btn.disableAll": "Disable all models",
			"btn.enable": "Enable selected ({n})",
			"btn.discard": "Discard changes",
			"dirty": "Unsaved changes",
			"conflict.title": "These models are listed twice",
			"conflict.body": "You also enabled Command Code in the default model configuration, so these models appear twice.",
			"conflict.models": "({n} models)",
			"conflict.remove": "Delete {provider}",
			"conflict.removing": "Removing…",
			"conflict.removed": "Removed route {provider}.",
			"conflict.failed": "Removal failed: {msg}",
			"btn.syncAll": "Sync all models",
			"btn.syncing": "Syncing…",
			"sync.confirm": "Syncing all models replaces the current selection with the gateway's live list. Continue?",
			"sync.ok": "Synced {n} model(s) ({added} added, {removed} removed).",
			"sync.failed": "Sync failed: {msg}",
			"sync.hint": "Writes every model the gateway currently lists into this plugin (replaces the current selection).",
			"adv.title": "Advanced",
			"adv.readonly": "These values come from the configuration file; edit them through DSH settings.",
			"adv.route": "Route: {route}",
			"adv.credential": "Credential ref: {ref}",
			"adv.source": "Model source: {source}",
			"adv.limits": "Retries {retries} · metadata timeout {timeout} ms · stream timeout {stream} ms",
			"adv.defaults": "Default context {ctx} · default output {max}",
		};

		const API = {
			info: "/dsh-commandcode-plus/models-info",
			apply: "/dsh-commandcode-plus/models-apply",
			config: "/dsh-commandcode-plus/config",
			test: "/dsh-commandcode-plus/test",
			check: "/dsh-commandcode-plus/models-check",
			usage: "/dsh-commandcode-plus/usage",
			removeRoute: "/dsh-commandcode-plus/remove-route"
		};

		// ── usage visibility, shared by the card and the sidebar widget ──
		// The switch is a live setting, not a draft: flipping it saves at once and
		// this module-level signal hides/shows the widget immediately, instead of
		// leaving it on screen until its next 60-second poll. Both components live
		// in this same bundle, so the signal is just a subscriber set.
		let usageEnabledSignal = null; // null = unknown (server decides), true/false = user's choice
		const usageEnabledListeners = new Set();
		function announceUsageEnabled(value) {
			usageEnabledSignal = value === true;
			for (const listener of usageEnabledListeners) listener(usageEnabledSignal);
		}

		// ── styles (injected once) ──
		const CSS_ID = "dsh-commandcode-plus/card.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=\"" + CSS_ID + "\"]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-commandcode-plus";
			tag.dataset.pluginCss = CSS_ID;
			tag.textContent = [
				".ocgp-card{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;list-style:none;background:var(--dsw-alias-bg-layer-3);padding:14px 16px;display:flex;flex-direction:column;gap:12px}",
				".ocgp-head{display:flex;flex-direction:column;gap:3px;min-width:0}",
				".ocgp-title{color:var(--dsw-alias-label-primary);font-size:15px;font-weight:600;line-height:1.4}",
				".ocgp-desc{color:var(--dsw-alias-label-tertiary);font-size:13px;line-height:1.5}",
				".ocgp-section{display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l2)}",
				".ocgp-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}",
				".ocgp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
				".ocgp-field{flex:1;min-width:180px;box-sizing:border-box;height:32px;padding:0 10px;font:inherit;font-size:13px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}",
				".ocgp-field:disabled{opacity:.5}",
				".ocgp-btn{box-sizing:border-box;height:32px;font:inherit;cursor:pointer;border-radius:16px;padding:0 14px;font-size:13px;line-height:20px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);background:none}",
				".ocgp-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
				".ocgp-btn:disabled{opacity:.5;cursor:default}",
				".ocgp-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);border:none}",
				".ocgp-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}",
				".ocgp-link{cursor:pointer;border:none;background:none;padding:0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}",
				".ocgp-link:hover{color:var(--dsw-alias-label-primary)}",
				".ocgp-line{padding:2px 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}",
				".ocgp-options{display:flex;flex-direction:column;gap:8px}",
				".ocgp-option{display:flex;gap:8px;align-items:flex-start;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:8px 10px;cursor:pointer;background:var(--dsw-alias-bg-layer-2)}",
				".ocgp-option:hover{background:var(--dsw-alias-interactive-bg-hover)}",
				".ocgp-option[data-selected=\"true\"]{border-color:var(--dsw-alias-button-primary-fill)}",
				".ocgp-option input{margin-top:3px;flex:none}",
				".ocgp-option-body{display:flex;flex-direction:column;gap:2px;min-width:0}",
				".ocgp-option-title{font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary);font-weight:500;display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
				".ocgp-option-desc{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary)}",
				// sidebar usage widget
				".ocgw-widget{box-sizing:border-box;width:100%;min-width:0;padding:6px 6px 4px;display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);font-size:11px;line-height:15px;font-variant-numeric:tabular-nums}",
				".ocgw-widget:hover{background:var(--dsw-alias-interactive-bg-hover)}",
				// Header: title + refresh share the first line; the plan line owns
				// the second one. A narrow footer (the sidebar is ~200px) cannot
				// fit title + plan + refresh on one line, and forcing it wrapped
				// both "Command Code" and the refresh label into single characters.
				".ocgw-head{display:flex;flex-wrap:wrap;align-items:center;column-gap:6px;row-gap:1px;min-width:0;font-size:12px;font-weight:600;line-height:18px}",
				".ocgw-title{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary);font-weight:600}",
				// Plan + renewal is a footer line under the rows, so a narrow
				// footer never pushes it between the header and the quota.
				".ocgw-plan{display:block;min-width:0;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;font-weight:400}",
				".ocgw-refresh{flex:none;border:none;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:11px;line-height:18px;padding:0}",
				".ocgw-refresh:hover:not(:disabled){color:var(--dsw-alias-label-primary)}",
				".ocgw-refresh:disabled{opacity:.45;cursor:default}",
				".ocgw-rows{display:flex;flex-direction:column;gap:4px}",
				".ocgw-row{display:flex;flex-direction:column;gap:3px;min-width:0}",
				".ocgw-row-label{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;color:var(--dsw-alias-label-secondary)}",
				".ocgw-row-label span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
				".ocgw-row-label b{flex:none;font-weight:500;color:var(--dsw-alias-label-primary)}",
				// Bar and countdown share one line, like the neighbouring usage
				// widget: the reset time then reads as part of the bar instead of
				// as a third row, and the whole widget loses ~45px of height.
				".ocgw-barline{display:flex;align-items:center;gap:7px;min-width:0}",
				".ocgw-track{flex:1 1 auto;min-width:32px;box-sizing:border-box;height:5px;border-radius:3px;background:var(--dsw-alias-border-l2);overflow:hidden}",
				".ocgw-fill{height:100%;border-radius:3px;background:var(--dsw-alias-state-success-primary);transition:width .4s ease}",
				".ocgw-fill.warn{background:var(--dsw-alias-state-warn-primary,#c98a00)}",
				".ocgw-fill.crit{background:var(--dsw-alias-state-error-primary)}",
				".ocgw-when{flex:none;color:var(--dsw-alias-label-secondary);font-size:10px;line-height:14px;white-space:nowrap}",
				".ocgw-err{color:var(--dsw-alias-state-error-primary);font-size:10px;line-height:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
				// Loading / empty states are neutral, not failures: reusing the
				// error color made "正在读取用量…" look like a broken widget.
				".ocgw-note{color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
				".ocgw-rail{box-sizing:border-box;width:36px;height:36px;display:flex;align-items:center;justify-content:center;border-radius:8px;font-size:10px;font-weight:700;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);font-variant-numeric:tabular-nums}",
				".ocgp-usage{display:flex;flex-direction:column;gap:8px}",
				".ocgp-usage-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
				".ocgp-usage-name{font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary);font-weight:500}",
				".ocgp-usage-bar{position:relative;height:8px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover);overflow:hidden}",
				".ocgp-usage-fill{position:absolute;inset:0 auto 0 0;border-radius:4px;background:var(--dsw-alias-state-success-primary)}",
				".ocgp-usage-fill.warn{background:var(--dsw-alias-state-warn-primary,#c98a00)}",
				".ocgp-usage-fill.crit{background:var(--dsw-alias-state-error-primary)}",
				".ocgp-usage-meta{display:flex;justify-content:space-between;gap:8px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}",
				".ocgp-usage-window{display:flex;flex-direction:column;gap:3px}",
				".ocgp-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}",
				".ocgp-hint{padding:2px 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}",
				".ocgp-ok{color:var(--dsw-alias-state-success-primary)}",
				".ocgp-err{color:var(--dsw-alias-state-error-primary)}",
				".ocgp-warn{color:var(--dsw-alias-state-warn-primary,#c98a00)}",
				".ocgp-badge{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:6px;font-size:11px;line-height:16px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}",
				".ocgp-tag{display:inline-block;margin-left:6px;padding:0 5px;border-radius:4px;font-size:10px;line-height:15px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);vertical-align:middle}",
				".ocgp-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
				".ocgp-toolbar-actions{display:inline-flex;align-items:center;gap:10px;margin-left:auto}",
				".ocgp-count{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}",
				".ocgp-seg{display:inline-flex;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;overflow:hidden}",
				".ocgp-seg button{box-sizing:border-box;height:26px;padding:0 10px;font:inherit;font-size:12px;line-height:24px;border:none;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer}",
				".ocgp-seg button+button{border-left:1px solid var(--dsw-alias-border-l2)}",
				".ocgp-seg button:hover{background:var(--dsw-alias-interactive-bg-hover)}",
				".ocgp-seg button[aria-pressed=\"true\"]{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}",
				".ocgp-chip{box-sizing:border-box;height:26px;padding:0 10px;font:inherit;font-size:12px;line-height:24px;border:1px solid var(--dsw-alias-border-l2);border-radius:14px;background:none;color:var(--dsw-alias-label-secondary);cursor:pointer}",
				".ocgp-chip:hover{background:var(--dsw-alias-interactive-bg-hover)}",
				".ocgp-chip[aria-pressed=\"true\"]{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}",
				".ocgp-link:disabled{opacity:.4;cursor:default}",
				".ocgp-list{display:flex;flex-direction:column;gap:1px;margin:0;padding:4px;list-style:none;max-height:min(340px,42vh);overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:8px}",
				".ocgp-cand{border-radius:6px;display:flex;align-items:flex-start;gap:8px;padding:5px 8px;cursor:pointer}",
				".ocgp-cand:hover{background:var(--dsw-alias-interactive-bg-hover)}",
				// the read-only row shares the layout but is not clickable, so it
				// must not suggest otherwise
				".ocgp-cand input{flex:none;margin-top:2px}",
				".ocgp-cand-body{flex:1;min-width:0}",
				// Two lines per model: the readable name, then its facts. The
				// gateway id is a near-duplicate of the name for most models
				// (glm-5.3-flash / GLM-5.3-Flash), so it is shown only when it
				// says something the name does not.
				".ocgp-cand-name{font-size:13px;line-height:17px;color:var(--dsw-alias-label-primary);font-weight:500;overflow-wrap:anywhere}",
				".ocgp-cand-desc{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}",
				".ocgp-cand-key{font-family:var(--ds-font-family-code)}"
			].join("");
			document.head.appendChild(tag);
		}

		/**
		 * Compact capacity spelling. Vendors mix the two bases — 384000 is
		 * "384K" while 131072 is "128K" — so pick the base that divides evenly:
		 * an exact 1024-multiple is binary, otherwise decimal.
		 * 1000000 -> "1M" · 1048576 -> "1M" · 131072 -> "128K" · 384000 -> "384K"
		 */
		function fmtCap(n) {
			if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return null;
			if (n >= 1048576 && n % 1048576 === 0) return (n / 1048576) + "M";
			if (n >= 1000000) return (Math.round((n / 1000000) * 100) / 100) + "M";
			if (n % 1000 === 0) return (n / 1000) + "K";
			if (n % 1024 === 0) return (n / 1024) + "K";
			if (n >= 1000) return Math.round(n / 1000) + "K";
			return String(n);
		}

		/** Plan display names for the "needs a higher plan" tag. */
		const PLAN_LABELS = {
			"individual-go": "Go",
			"individual-go-v1": "Go",
			"individual-goat": "GOAT",
			"individual-pro": "Pro",
			"individual-pro-v1": "Pro",
			"individual-provider": "Provider",
			"individual-max": "Max",
			"individual-ultra": "Ultra",
			"teams-pro": "Teams Pro"
		};

		/** A candidate's description, built from metadata only (never prose). */
		function candDesc(c, t) {
			const parts = [];
			const ctx = fmtCap(c.contextWindow);
			const max = fmtCap(c.maxTokens);
			if (ctx) parts.push(t("cap.context", { value: ctx }));
			if (max) parts.push(t("cap.output", { value: max }));
			if (c.input && c.input.indexOf("image") !== -1) parts.push(t("cap.image"));
			// The gateway's own catalog says which plan unlocks the model
			// (Claude needs Pro, some GPT models need Provider); showing it here
			// explains a 403 before the user hits one.
			if (typeof c.minimumPlan === "string" && c.minimumPlan.length > 0 && c.minimumPlan !== "individual-go" && c.minimumPlan !== "individual-go-v1") {
				parts.push(t("cap.planNeeds", { plan: PLAN_LABELS[c.minimumPlan] || c.minimumPlan }));
			}
			// Only the gateway's client catalog lists it, not the plain Provider
			// list: say so, since an older client may not know the id.
			if (c.clientOnly === true) parts.push(t("cap.clientOnly"));
			// Neither the gateway nor models.dev documents this model, so its
			// modalities are unknown. Saying "text" here would be a claim we
			// cannot support; the user can still declare input in settings.
			if (c.capabilitiesUnknown === true) parts.push(t("cap.unknown"));
			return parts.join(" · ");
		}

		/**
		 * Whether a model's gateway id is worth a second line.
		 *
		 * For most models the catalog name is just the id restyled — `hy3` /
		 * `Hy3`, `glm-5.3-flash` / `GLM-5.3-Flash` — and printing both wastes a
		 * line on every row. Only when the two differ beyond case and
		 * punctuation does the id carry information the name does not
		 * (`union-alpha` / `Union Alpha Free`).
		 * @param {Record<string, unknown>} c
		 * @returns {boolean}
		 */
		function showsGatewayId(c) {
			if (typeof c.name !== "string" || c.name.length === 0) return false;
			const strip = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
			return strip(c.name) !== strip(c.id);
		}

		/** JSON request helper that never throws on a non-2xx or unparsable body. */
		function requestJson(url, init) {
			return fetch(url, { cache: "no-store", ...init })
				.then((res) => res.json().catch(() => null).then((json) => ({ res, json })))
				.catch((error) => ({ res: { ok: false, status: 0 }, json: { ok: false, error: String((error && error.message) || error) } }));
		}

		function ModelsCard(props) {
			const t = (props && props.t) || ((key) => key);
			const [info, setInfo] = react.useState(null);
			const [config, setConfig] = react.useState(null);
			const [baseURL, setBaseURL] = react.useState("");
			const [apiKey, setApiKey] = react.useState("");
			const [candidates, setCandidates] = react.useState(null);
			const [picked, setPicked] = react.useState(new Set());
			const [baseline, setBaseline] = react.useState(new Set());
			const [query, setQuery] = react.useState("");
			const [scope, setScope] = react.useState("all");
			const [multimodalOnly, setMultimodalOnly] = react.useState(false);
			const [fetching, setFetching] = react.useState(false);
			const [applying, setApplying] = react.useState(false);
			const [saving, setSaving] = react.useState(false);
			const [testing, setTesting] = react.useState(false);
			const [via, setVia] = react.useState(null);
			const [connLine, setConnLine] = react.useState(null);
			const [modelLine, setModelLine] = react.useState(null);
			const [checking, setChecking] = react.useState(false);
			const [checkLine, setCheckLine] = react.useState(null);
			// models the last availability check found retired upstream, so the
			// card can offer to drop them from the selection
			const [unavailable, setUnavailable] = react.useState([]);
			const [conflicts, setConflicts] = react.useState([]);
			const [removing, setRemoving] = react.useState(null);
			// transport + usage controls (persisted through /config)
			const [channel, setChannel] = react.useState("provider");
			const [alphaVersion, setAlphaVersion] = react.useState("1.53.1");
			const [showUsage, setShowUsage] = react.useState(true);
			const [hideUnavailable, setHideUnavailable] = react.useState(true);

			// One load populates everything: the served set, the live list as
			// editable candidates, and the conflict scan. The draft resets to the
			// committed selection, which is correct at every call site — mount,
			// save, apply, removal — because each is either the first read or the
			// moment just after a commit.
			const loadInfo = react.useCallback(() => {
				return requestJson(API.info).then(({ res, json }) => {
					if (json && json.ok) {
						setInfo(json);
						setConflicts(Array.isArray(json.conflicts) ? json.conflicts : []);
						if (Array.isArray(json.candidates)) {
							setCandidates(json.candidates);
							const enabledIds = new Set(json.candidates.filter((c) => c.enabled).map((c) => c.id));
							setPicked(enabledIds);
							setBaseline(enabledIds);
						}
						if (json.via) setVia(String(json.via));
						// the gateway list could not be read; the candidates are
						// then just the served set, which is worth saying
						if (json.liveError) setModelLine({ ok: false, text: t("fetch.failed", { msg: String(json.liveError) }) });
					} else if (json !== null && typeof json.error === "string" && json.error.length > 0) {
						// a 500-style error body, not just a dead connection: staying
						// on the loading line forever hid the reason entirely
						setModelLine({ ok: false, text: t("fetch.failed", { msg: json.error }) });
					} else if (res.status === 0 || !json) {
						setModelLine({ ok: false, text: t("fetch.failed", { msg: "HTTP " + res.status }) });
					}
				});
			}, []);

			/** Remove a duplicate route, then re-scan. */
			const removeConflict = async (entry) => {
				const key = entry.settingsNs + "/" + entry.settingsPath.join(".");
				setRemoving(key);
				setConnLine(null);
				try {
					const { res, json } = await requestJson(API.removeRoute, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ settingsNs: entry.settingsNs, settingsPath: entry.settingsPath })
					});
					if (res.status === 0 || !json || json.ok !== true) {
						setConnLine({ ok: false, text: t("conflict.failed", { msg: String((json && json.error) || "HTTP " + res.status) }) });
						return;
					}
					setConflicts(Array.isArray(json.remaining) ? json.remaining : []);
					setConnLine({ ok: true, text: t("conflict.removed", { provider: entry.provider }) });
				} finally {
					setRemoving(null);
				}
			};

			react.useEffect(() => {
				let alive = true;
				// the card opens with the live model list already loaded, so no
				// button press is needed to see or change the selection
				loadInfo();
				requestJson(API.config).then(({ json }) => {
					if (alive && json && json.ok !== true) {
						setConnLine({ ok: false, text: t("save.failed", { msg: String(json.error || "HTTP 502") }) });
					}
					if (alive && json && json.ok) {
						setConfig(json);
						setBaseURL(json.baseURL || "");
						if (typeof json.channel === "string") setChannel(json.channel);
						if (typeof json.alphaVersion === "string") setAlphaVersion(json.alphaVersion);
						setShowUsage(json.showUsage !== false);
						announceUsageEnabled(json.showUsage !== false);
						setHideUnavailable(json.hideUnavailableModels !== false);
					}
				});
				return () => { alive = false; };
			}, []);


			const saveConnection = async () => {
				setSaving(true);
				setConnLine(null);
				try {
					const body = {
						baseURL: baseURL.trim(),
						channel,
						alphaVersion: alphaVersion.trim(),
						showUsage,
						hideUnavailableModels: hideUnavailable
					};
					if (apiKey.length > 0) body.apiKey = apiKey;
					const { res, json } = await requestJson(API.config, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(body)
					});
					if (res.status === 0 || !json || json.ok !== true) {
						setConnLine({ ok: false, text: t("save.failed", { msg: String((json && json.error) || "HTTP " + res.status) }) });
						return;
					}
					setConfig(json);
					setBaseURL(json.baseURL || "");
					if (typeof json.showUsage === "boolean") announceUsageEnabled(json.showUsage);
					setApiKey("");
					setConnLine({
						ok: true,
						text: t("save.ok", { url: json.baseURL, key: t(json.keyConfigured ? "save.keySet" : "save.keyUnset") })
					});
					loadInfo();
				} finally {
					setSaving(false);
				}
			};

			// The usage switch applies immediately: hide/show the sidebar widget
			// now, then persist the flag in the background. Pressing 保存 is not
			// required for this one because the widget has no draft state to lose.
			// Both switches write immediately (see applyShowUsage); a rapid toggle
			// must not stack overlapping requests, so the one in flight disables it.
			const [settingUsage, setSettingUsage] = react.useState(false);
			const [settingFilter, setSettingFilter] = react.useState(false);
			const applyShowUsage = async (value) => {
				if (settingUsage) return;
				setSettingUsage(true);
				setShowUsage(value);
				// Hiding is instant. Showing waits until the host has persisted the
				// flag: announcing first let the widget refetch while the backend
				// still answered `{disabled:true}`, so it stayed hidden.
				if (value === false) announceUsageEnabled(false);
				try {
					const { res, json } = await requestJson(API.config, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ showUsage: value })
					});
					if (res.status === 0 || !json || json.ok !== true) {
						// revert the switch so it never claims a state the host refused
						setShowUsage(!value);
						announceUsageEnabled(!value);
						setConnLine({ ok: false, text: t("usage.failed", { msg: String((json && json.error) || "HTTP " + res.status) }) });
						return;
					}
					if (value === true) announceUsageEnabled(true);
				} catch (error) {
					setShowUsage(!value);
					announceUsageEnabled(!value);
					setConnLine({ ok: false, text: t("usage.failed", { msg: String((error && error.message) || error) }) });
				} finally {
					setSettingUsage(false);
				}
			};

			// Same live-save treatment for the plan-filter preference, so a chip
			// click survives a reload instead of silently reverting.
			const applyHideUnavailable = async (value) => {
				if (settingFilter) return;
				setSettingFilter(true);
				setHideUnavailable(value);
				try {
					const { res, json } = await requestJson(API.config, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ hideUnavailableModels: value })
					});
					if (res.status === 0 || !json || json.ok !== true) {
						setHideUnavailable(!value);
						setConnLine({ ok: false, text: t("usage.failed", { msg: String((json && json.error) || "HTTP " + res.status) }) });
					}
				} catch (error) {
					setHideUnavailable(!value);
					setConnLine({ ok: false, text: t("usage.failed", { msg: String((error && error.message) || error) }) });
				} finally {
					setSettingFilter(false);
				}
			};

			const testConnection = async () => {
				setTesting(true);
				setConnLine(null);
				try {
					// Test the values in the fields, not the saved ones: the
					// question this button answers is "do these values work?",
					// which must not depend on saving first. An empty key field
					// means "reuse the stored credential", exactly as Save does.
					const { res, json } = await requestJson(API.test, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ baseURL: baseURL.trim(), apiKey, channel, alphaVersion: alphaVersion.trim() })
					});
					// Whether the fields hold values that are not saved yet. The
					// result says so, so a passing draft test is not mistaken
					// for a stored configuration.
					const savedAlpha = String((config && config.alphaVersion) ?? "");
					const unsaved = baseURL.trim() !== String((config && config.baseURL) ?? "")
						|| apiKey.length > 0
						|| channel !== String((config && config.channel) ?? "provider")
						|| alphaVersion.trim() !== savedAlpha;
					if (res.status === 0 || !json || json.ok !== true) {
						setConnLine({
							ok: false,
							text: t("test.failed", { msg: String((json && json.error) || "HTTP " + res.status) })
								+ (unsaved ? t("test.unsaved") : "")
						});
						return;
					}
					// the probe reports one line per wire protocol it checked,
					// because the two carry different credentials. A check can
					// pass on credentials yet have its model refused (a 403
					// policy or region block); that is worth stating, since the
					// test would otherwise read as "everything works" while that
					// model stays unusable.
					const checks = Array.isArray(json.checks) ? json.checks : [];
					const apiLabel = (api) => t(api === "anthropic-messages"
						? "test.api.anthropic"
						: api === "openai-responses" ? "test.api.responses"
						: api === "alpha" ? t("test.api.alpha") : "test.api.openai");
					const summary = checks
						.map((check) => apiLabel(check.api) + (check.blocked === true ? " !" : " ✓"))
						.join(" · ");
					const blocked = checks
						.filter((check) => check.blocked === true)
						.map((check) => check.detail)
						.filter((detail) => typeof detail === "string" && detail.length > 0)
						.join(" / ");
					const planBlocked = checks.some((check) => check.blocked === true
						&& typeof check.detail === "string"
						&& /upgrade_required|MODEL_NOT_IN_PLAN|plan/i.test(check.detail));
					setConnLine({
						// A plan-gated model is not a green "connection OK": it stays a
						// warning so the Go-plan remedy is actually read.
						ok: !planBlocked,
						text: t("test.ok", { summary: summary || t("test.passed"), ms: json.ms })
							+ (planBlocked ? t("hint.upgrade") : (blocked.length > 0 ? t("test.blocked", { detail: blocked }) : ""))
							+ (unsaved ? t("test.unsaved") : "")
					});
				} finally {
					setTesting(false);
				}
			};

			// Ask the gateway about every enabled model, one request each.
			// `/v1/models` cannot answer this: it kept advertising union-alpha
			// after the provider retired it, so only a real request tells.
			const checkAvailability = async () => {
				setChecking(true);
				setCheckLine(null);
				setUnavailable([]);
				try {
					const { res, json } = await requestJson(API.check, { method: "POST" });
					if (res.status === 0 || !json || json.ok !== true) {
						setCheckLine({ ok: false, text: t("check.failed", { msg: String((json && json.error) || "HTTP " + res.status) }) });
						return;
					}
					const gone = Array.isArray(json.unavailable) ? json.unavailable : [];
					const blocked = Array.isArray(json.blocked) ? json.blocked : [];
					setUnavailable(gone);
					setCheckLine({
						ok: gone.length === 0,
						text: gone.length > 0
							? t("check.unavailable", { ids: gone.join(", "), n: json.checked, ms: json.ms })
							: t("check.ok", { n: json.checked, ms: json.ms })
								+ (blocked.length > 0 ? t("check.blocked", { ids: blocked.join(", ") }) : "")
					});
				} finally {
					setChecking(false);
				}
			};

			// Remove the models the check found retired, and commit the result.
			//
			// The committed set comes from the served ids the check just iterated,
			// not from the checkbox draft: that draft is a convenience for editing
			// and can legitimately differ — and it also cannot represent a model
			// that is enabled but absent from the gateway's listing, which is
			// exactly the stale case this exists to clean up.
			//
			// The draft may hold unapplied edits, though, and writing would discard
			// them silently, so that case asks the user to commit or discard first.
			const dropUnavailable = async () => {
				const gone = [...unavailable];
				if (gone.length === 0) return;
				if (dirty) {
					setCheckLine({ ok: false, text: t("check.dirty") });
					return;
				}
				if (info === null || !Array.isArray(info.models) || info.models.length === 0) {
					// an empty fallback here would mean `commitIds([])`: with a
					// failed list read, that silently DISABLED EVERY MODEL
					setCheckLine({ ok: false, text: t("check.loadFirst") });
					return;
				}
				const served = info.models;
				const applied = await commitIds(served.filter((id) => !gone.includes(id)), { quiet: true });
				if (applied === null) return;
				setUnavailable([]);
				setCheckLine({ ok: true, text: t("check.removed", { ids: gone.join(", "), n: applied.size }) });
			};

			// Re-read the live list. Kept separate from `loadInfo` only so the
			// button can show its own busy state; the work is the same request.
			const reload = async () => {
				setFetching(true);
				setModelLine(null);
				try {
					await loadInfo();
				} finally {
					setFetching(false);
				}
			};

			const toggle = (id) => {
				setPicked((s) => {
					const next = new Set(s);
					if (!next.delete(id)) next.add(id);
					return next;
				});
			};

			/** Bulk edits act on what the user can SEE (search + filter applied). */
			const selectVisible = () => {
				setPicked((s) => {
					const next = new Set(s);
					for (const c of visible) next.add(c.id);
					return next;
				});
			};
			const deselectVisible = () => {
				setPicked((s) => {
					const next = new Set(s);
					for (const c of visible) next.delete(c.id);
					return next;
				});
			};
			const invertVisible = () => {
				setPicked((s) => {
					const next = new Set(s);
					for (const c of visible) {
						if (next.has(c.id)) next.delete(c.id);
						else next.add(c.id);
					}
					return next;
				});
			};
			/** Discard edits and return to what the gateway currently serves. */
			const resetToEnabled = () => setPicked(new Set(configuredIds));

			// The compact Plugins-page view: checked after every hook so the hook
			// order never depends on the requested view.
			if (props?.view === "summary") return t("desc");

			/**
			 * Commit an explicit id set. Shared by the selection's apply button
			 * and by the availability check's removal, which has to be able to
			 * write without a candidate list loaded.
			 * @param {Iterable<string>} ids
			 * @param {{ quiet?: boolean }} [options] - suppress the generic
			 *   "enabled N models" line when the caller reports its own result.
			 * @returns {Promise<Set<string>|null>} the committed set, or null.
			 */
			const commitIds = async (ids, { quiet = false } = {}) => {
				setApplying(true);
				setModelLine(null);
				try {
					const { res, json } = await requestJson(API.apply, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ ids: [...ids] })
					});
					if (res.status === 0 || !json || json.ok !== true) {
						setModelLine({ ok: false, text: t("apply.failed", { msg: String((json && json.error) || "HTTP " + res.status) }) });
						return null;
					}
					if (!quiet) {
						setModelLine({
							ok: true,
							text: json.total === 0
								? t("apply.none")
								: t("apply.ok", { n: json.total })
						});
					}
					// The committed set is the new baseline for change detection —
					// and it is also the new "currently enabled" state. Updating
					// only the baseline left every candidate's `enabled` flag at
					// its pre-apply value, so the scope filter, the row tags and
					// "Discard changes" all worked against the OLD selection:
					// discard after apply silently reverted the committed state.
					const applied = new Set(json.models || []);
					// `picked` is synced too: a caller may commit a set the
					// checkbox draft does not equal (removal does exactly that),
					// and the boxes render from `picked`.
					setPicked(applied);
					setBaseline(applied);
					setCandidates((current) => current === null
						? null
						: current.map((c) => applied.has(c.id) === c.enabled ? c : { ...c, enabled: applied.has(c.id) }));
					loadInfo();
					return applied;
				} finally {
					setApplying(false);
				}
			};

			const apply = () => commitIds(picked);

			// The real product name is "Command Code"; "Command Code Plus" is this
			// plugin's route/label, so the copy above must not call the gateway
			// "Command Code Plus gateway".
			const infoPlanId = info !== null && info.plan !== null && info.plan !== undefined && typeof info.plan.id === "string"
				? info.plan.id
				: null;
			const infoPlanLabel = infoPlanId === null
				? null
				: (PLAN_LABELS[infoPlanId] || infoPlanId.replace(/^individual-/, "").replace(/^teams-/, "Teams "));
			// $1 Go is the only plan without Provider API access, so it is the only
			// one the alpha transport is recommended for; everything else including
			// an unknown plan defaults to the documented API.
			const recommendedChannel = infoPlanId === "individual-go" || infoPlanId === "individual-go-v1" ? "alpha" : "provider";
			const count = info && typeof info.configured === "number" ? info.configured : null;
			const fromCatalog = info && info.fromCatalog === true;
			const stale = info && Array.isArray(info.stale) ? info.stale : [];
			const undocumented = info && Array.isArray(info.undocumented) ? info.undocumented : [];
			const keyConfigured = config && config.keyConfigured === true;
			// The card renders one list: the gateway's live models, with the
			// served ones checked. It arrives with the models-info payload, so
			// there is no separate "load the list" step to take first, and no
			// read-only mode that could drift from the editable one.
			const configuredIds = candidates === null
				? []
				: candidates.filter((c) => c.enabled).map((c) => c.id);
			const needle = query.trim().toLowerCase();
			// Plan-aware filtering: models above the account's plan are hidden
			// unless they are already enabled (so they can still be unchecked).
			// No plan known -> nothing is hidden.
			const hiddenByPlan = candidates === null
				? 0
				: candidates.filter((c) => c.locked === true && !c.enabled).length;
			const planKnown = info !== null && info.plan !== null && info.plan !== undefined;
			const visible = candidates === null ? [] : candidates.filter((c) => {
				if (hideUnavailable && planKnown && c.locked === true && !c.enabled) return false;
				if (scope === "on" && !c.enabled) return false;
				if (scope === "off" && c.enabled) return false;
				if (multimodalOnly && !(Array.isArray(c.input) && c.input.includes("image"))) return false;
				if (needle.length === 0) return true;
				return (c.id + " " + (c.name || "")).toLowerCase().includes(needle);
			});
			const visiblePicked = visible.filter((c) => picked.has(c.id)).length;
			// unsaved-edit detection against the baseline (the last committed set)
			const dirty = candidates !== null
				&& (picked.size !== baseline.size || [...picked].some((id) => !baseline.has(id)));
			const allVisiblePicked = visible.length > 0 && visiblePicked === visible.length;

			return react_jsx_runtime.jsx("li", {
				className: "ocgp-card",
				children: [
					react_jsx_runtime.jsx("div", {
						className: "ocgp-head",
						children: [
							react_jsx_runtime.jsx("div", {
								className: "ocgp-title",
								children: [
									"Command Code Plus",
									react_jsx_runtime.jsx("span", {
										className: "ocgp-badge",
										children: count === null ? t("title.loading") : t("title.count", { n: count })
									})
								]
							}),
							react_jsx_runtime.jsx("div", {
								className: "ocgp-desc",
								children: t("desc")
							})
						]
					}),

					// ── connection ──
					react_jsx_runtime.jsx("div", {
						className: "ocgp-section",
						children: [
							react_jsx_runtime.jsx("div", {
								className: "ocgp-label",
								children: [
									t("field.baseUrl"),
									react_jsx_runtime.jsx("span", {
										className: "ocgp-badge",
										children: t(keyConfigured ? "key.configured" : "key.unconfigured")
									})
								]
							}),
							react_jsx_runtime.jsx("div", {
								className: "ocgp-row",
								children: react_jsx_runtime.jsx("input", {
									className: "ocgp-field",
									type: "text",
									value: baseURL,
									placeholder: "https://api.commandcode.ai/provider/v1",
									"aria-label": t("field.baseUrl"),
									disabled: saving,
									onChange: (event) => setBaseURL(event.target.value)
								})
							}),
							react_jsx_runtime.jsx("div", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("input", {
										className: "ocgp-field",
										type: "password",
										value: apiKey,
										placeholder: t(keyConfigured ? "key.placeholderSet" : "key.placeholderNew"),
										"aria-label": t("key.label"),
										disabled: saving,
										onChange: (event) => setApiKey(event.target.value)
									}),
									react_jsx_runtime.jsx("button", {
										className: "ocgp-btn ocgp-primary",
										onClick: saveConnection,
										disabled: saving || baseURL.trim().length === 0,
										children: saving ? t("btn.saving") : t("btn.save")
									}),
									react_jsx_runtime.jsx("button", {
										className: "ocgp-btn",
										onClick: testConnection,
										// an empty URL has nothing to test; the field is
										// seeded from the saved config, so empty means
										// the user cleared it
										disabled: testing || baseURL.trim().length === 0,
										children: testing ? t("btn.testing") : t("btn.test")
									})
								]
							}),
							// The two buttons are independent: Save persists the
							// fields, Test probes them as typed. Saying so removes
							// the "must I save first?" question.
							react_jsx_runtime.jsx("div", {
								className: "ocgp-hint",
								children: t("conn.hint")
							}),
							// transport: two explained choices instead of a bare toggle,
							// with the detected plan pushing a recommendation
							react_jsx_runtime.jsx("div", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("span", { className: "ocgp-label", children: t("field.channel") }),
									infoPlanLabel !== null ? react_jsx_runtime.jsx("span", {
										className: "ocgp-count",
										children: t("channel.detectedPlan", { plan: infoPlanLabel })
									}) : null
								]
							}),
							react_jsx_runtime.jsx("div", {
								className: "ocgp-options",
								children: [
									["provider", "channel.providerTitle", "channel.providerDesc"],
									["alpha", "channel.alphaTitle", "channel.alphaDesc"]
								].map(([value, titleKey, descKey]) =>
									react_jsx_runtime.jsx("label", {
										className: "ocgp-option",
										"data-selected": channel === value,
										children: [
											react_jsx_runtime.jsx("input", {
												type: "radio",
												name: "dsh-commandcode-plus-channel",
												checked: channel === value,
												disabled: saving,
												onChange: () => setChannel(value)
											}),
											react_jsx_runtime.jsx("span", {
												className: "ocgp-option-body",
												children: [
													react_jsx_runtime.jsx("span", {
														className: "ocgp-option-title",
														children: [
															t(titleKey),
															recommendedChannel === value ? react_jsx_runtime.jsx("span", {
																className: "ocgp-badge",
																children: t("channel.recommended")
															}) : null
														]
													}),
													react_jsx_runtime.jsx("span", {
														className: "ocgp-option-desc",
														children: t(descKey)
													})
												]
											})
										]
									}, value))
							}),
							channel === "alpha" ? react_jsx_runtime.jsx("div", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("span", { className: "ocgp-label", children: t("field.alphaVersion") }),
									react_jsx_runtime.jsx("input", {
										className: "ocgp-field",
										type: "text",
										value: alphaVersion,
										"aria-label": t("field.alphaVersion"),
										disabled: saving,
										onChange: (event) => setAlphaVersion(event.target.value)
									})
								]
							}) : null,
							channel === "alpha" ? react_jsx_runtime.jsx("div", {
								className: "ocgp-hint ocgp-warn",
								children: t("channel.alphaWarn")
							}) : null,
							// usage widget switch (persisted with the rest of the card)
							react_jsx_runtime.jsx("label", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("input", {
										type: "checkbox",
										checked: showUsage,
										disabled: settingUsage,
										onChange: (event) => applyShowUsage(event.target.checked)
									}),
									react_jsx_runtime.jsx("span", { className: "ocgp-label", children: t("field.showUsage") })
								]
							}),
							react_jsx_runtime.jsx("div", {
								className: "ocgp-hint",
								children: t("showUsage.hint")
							}),
							react_jsx_runtime.jsx("label", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("input", {
										type: "checkbox",
										checked: hideUnavailable,
										disabled: settingFilter,
										onChange: (event) => applyHideUnavailable(event.target.checked)
									}),
									react_jsx_runtime.jsx("span", { className: "ocgp-label", children: t("field.hideUnavailable") })
								]
							}),
							react_jsx_runtime.jsx("div", {
								className: "ocgp-hint",
								children: t("hideUnavailable.hint")
							}),
							connLine ? react_jsx_runtime.jsx("div", {
								className: connLine.ok ? "ocgp-line ocgp-ok" : "ocgp-line ocgp-err",
								children: connLine.text
							}) : null
						]
					}),

					// ── duplicate routes ──
					// Shown only when the scan found another route on the same
					// gateway: those models appear twice in the picker, and the
					// fix belongs next to the list it corrupts.
					conflicts.length > 0 ? react_jsx_runtime.jsx("div", {
						className: "ocgp-section",
						children: [
							react_jsx_runtime.jsx("div", {
								className: "ocgp-line ocgp-warn",
								children: t("conflict.title")
							}),
							...conflicts.map((entry) => {
								const key = entry.settingsNs + "/" + entry.settingsPath.join(".");
								return react_jsx_runtime.jsx("div", {
									className: "ocgp-row",
									children: [
										react_jsx_runtime.jsx("div", {
											className: "ocgp-label",
											children: [
												t("conflict.body", { provider: entry.provider, ns: entry.settingsNs }),
												entry.modelCount === null ? null : react_jsx_runtime.jsx("div", {
													className: "ocgp-cand-desc",
													children: t("conflict.models", { n: entry.modelCount })
												})
											]
										}),
										entry.removable ? react_jsx_runtime.jsx("button", {
											type: "button",
											className: "ocgp-btn",
											disabled: removing !== null,
											onClick: () => removeConflict(entry),
											children: removing === key ? t("conflict.removing") : t("conflict.remove", { provider: entry.provider })
										}) : null
									]
								}, key);
							})
						]
					}) : null,

					// ── models ──
					react_jsx_runtime.jsx("div", {
						className: "ocgp-section",
						children: [
							react_jsx_runtime.jsx("div", {
								className: "ocgp-label",
								children: info === null
									? t("models.loading")
									: fromCatalog ? t("models.all") : t("models.selected")
							}),
							// The account's plan is known from the gateway, so the
							// list can hide what this subscription cannot call.
							// Already-enabled locked models stay visible.
							react_jsx_runtime.jsx("div", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("button", {
										type: "button",
										className: "ocgp-chip",
										"aria-pressed": hideUnavailable,
										onClick: () => applyHideUnavailable(!hideUnavailable),
										children: t("filter.onlyAvailable")
									}),
									planKnown ? react_jsx_runtime.jsx("span", {
										className: "ocgp-count",
										children: t("models.plan", {
											plan: (function () {
												const id = String((info.plan && info.plan.id) || "");
												// reuse the display names (GOAT, Pro, Max 10× …) instead of
												// echoing the raw plan id in lower case
												return PLAN_LABELS[id] || infoPlanLabel || id.replace(/^individual-/, "").replace(/^teams-/, "Teams ");
											})()
										})
									}) : null,
									hiddenByPlan > 0 && hideUnavailable ? react_jsx_runtime.jsx("span", {
										className: "ocgp-count",
										children: t("models.hiddenByPlan", { n: hiddenByPlan })
									}) : null
								]
							}),
							via ? react_jsx_runtime.jsx("div", { className: "ocgp-line", children: t("models.via", { url: via }) }) : null,
							stale.length > 0 ? react_jsx_runtime.jsx("div", {
								className: "ocgp-line ocgp-warn",
								children: t("models.stale", { ids: stale.join(", ") })
							}) : null,
							// The catalog dropping a model is the earliest free
							// hint that it is on the way out; the button below is
							// what confirms it with a real request.
							undocumented.length > 0 ? react_jsx_runtime.jsx("div", {
								className: "ocgp-line ocgp-warn",
								children: t("models.undocumented", { ids: undocumented.join(", ") })
							}) : null,
							react_jsx_runtime.jsx("div", {
								className: "ocgp-row",
								children: [
									react_jsx_runtime.jsx("button", {
										className: "ocgp-btn",
										onClick: reload,
										disabled: fetching || applying,
										children: fetching ? t("btn.fetching") : t("btn.refetch")
									}),
									react_jsx_runtime.jsx("button", {
										className: "ocgp-btn",
										onClick: checkAvailability,
										// a run is only meaningful against a loaded list
										disabled: checking || applying || count === null || count === 0,
										children: checking ? t("btn.checking") : t("btn.check")
									}),
									candidates !== null ? react_jsx_runtime.jsx("input", {
										className: "ocgp-field",
										type: "search",
										value: query,
										placeholder: t("search.placeholder"),
										"aria-label": t("search.placeholder"),
										onChange: (event) => setQuery(event.target.value)
									}) : null
								]
							}),
							checkLine ? react_jsx_runtime.jsx("div", {
								className: checkLine.ok ? "ocgp-line ocgp-ok" : "ocgp-line ocgp-err",
								children: [
									checkLine.text,
									unavailable.length > 0 ? react_jsx_runtime.jsx("button", {
										type: "button",
										className: "ocgp-link",
										style: { marginLeft: "8px" },
										disabled: applying,
										onClick: dropUnavailable,
										children: t("check.drop")
									}) : null
								]
							}) : null,

							// ── selection toolbar (only once candidates exist) ──
							candidates !== null ? react_jsx_runtime.jsx("div", {
								className: "ocgp-toolbar",
								children: [
									react_jsx_runtime.jsx("span", {
										className: "ocgp-count",
										children: visible.length === candidates.length
											? t("count", { picked: picked.size, total: candidates.length })
											: t("count.visible", { picked: picked.size, total: candidates.length, visible: visible.length })
									}),
									react_jsx_runtime.jsx("div", {
										className: "ocgp-seg",
										role: "group",
										"aria-label": t("filter.label"),
										children: [["all", "filter.all"], ["on", "filter.on"], ["off", "filter.off"]].map(([value, label]) =>
											react_jsx_runtime.jsx("button", {
												type: "button",
												key: value,
												"aria-pressed": scope === value,
												onClick: () => setScope(value),
												children: t(label)
											}, value))
									}),
									react_jsx_runtime.jsx("button", {
										type: "button",
										className: "ocgp-chip",
										"aria-pressed": multimodalOnly,
										onClick: () => setMultimodalOnly((value) => !value),
										children: t("filter.multimodal")
									}),
									react_jsx_runtime.jsx("div", {
										className: "ocgp-toolbar-actions",
										children: [
											react_jsx_runtime.jsx("button", {
												type: "button",
												className: "ocgp-link",
												onClick: selectVisible,
												disabled: visible.length === 0 || allVisiblePicked,
												children: t(query.trim().length > 0 || scope !== "all" || multimodalOnly ? "sel.allVisible" : "sel.all")
											}),
											react_jsx_runtime.jsx("button", {
												type: "button",
												className: "ocgp-link",
												onClick: invertVisible,
												disabled: visible.length === 0,
												children: t("sel.invert")
											}),
											react_jsx_runtime.jsx("button", {
												type: "button",
												className: "ocgp-link",
												onClick: deselectVisible,
												disabled: visiblePicked === 0,
												children: t(query.trim().length > 0 || scope !== "all" || multimodalOnly ? "sel.clearVisible" : "sel.clear")
											})
										]
									})
								]
							}) : null,

							modelLine ? react_jsx_runtime.jsx("div", {
								className: modelLine.ok ? "ocgp-line ocgp-ok" : "ocgp-line ocgp-err",
								children: modelLine.text
							}) : null,
							visible.length > 0
								? react_jsx_runtime.jsx("ul", {
									className: "ocgp-list",
									children: visible.map((c, index) => {
										const boxId = "ocgp-cand-" + index;
										const facts = candDesc(c, t);
										const showKey = showsGatewayId(c);
										return react_jsx_runtime.jsx("li", {
											children: react_jsx_runtime.jsx("label", {
												className: "ocgp-cand",
												htmlFor: boxId,
												// the row's stable identity, independent of
												// how its name happens to be rendered
												"data-model": c.id,
												children: [
													react_jsx_runtime.jsx("input", {
														id: boxId,
														type: "checkbox",
														checked: picked.has(c.id),
														onChange: () => toggle(c.id)
													}),
													react_jsx_runtime.jsx("div", {
														className: "ocgp-cand-body",
														children: [
															react_jsx_runtime.jsx("div", {
																className: "ocgp-cand-name",
																children: [
																	c.name || c.id,
																	c.undocumented === true ? react_jsx_runtime.jsx("span", {
																		className: "ocgp-tag",
																		children: t("row.undocumented")
																	}) : null
																]
															}),
															react_jsx_runtime.jsx("div", {
																className: "ocgp-cand-desc",
																children: [
																	showKey ? react_jsx_runtime.jsx("span", {
																		className: "ocgp-cand-key",
																		children: c.id
																	}) : null,
																	showKey && facts.length > 0 ? " · " : null,
																	facts
																]
															})
														]
													})
												]
											})
										}, c.id);
									})
								})
								: null,
							candidates !== null && visible.length === 0
								? react_jsx_runtime.jsx("div", {
									className: "ocgp-line",
									children: t(candidates.length === 0 ? "list.empty" : "list.noMatch")
								})
								: null,

							// ── commit ──
							candidates !== null
								? react_jsx_runtime.jsx("div", {
									className: "ocgp-row",
									children: [
										react_jsx_runtime.jsx("button", {
											className: "ocgp-btn ocgp-primary",
											onClick: apply,
											disabled: applying || !dirty,
											children: applying
												? t("btn.applying")
												: picked.size === 0 ? t("btn.disableAll") : t("btn.enable", { n: picked.size })
										}),
										dirty ? react_jsx_runtime.jsx("button", {
											type: "button",
											className: "ocgp-link",
											onClick: resetToEnabled,
											disabled: applying,
											children: t("btn.discard")
										}) : null,
										dirty ? react_jsx_runtime.jsx("span", {
											className: "ocgp-line ocgp-warn",
											children: t("dirty")
										}) : null
									]
								})
								: null
						]
					})
				]
			});
		}

		// ── sidebar usage widget ──────────────────────────────────────────
		// The same place the OpenCode GO usage plugin lives: the sidebar footer
		// (`sidebar.footer.action`). A compact percentage badge when the rail is
		// narrow, one progress row per quota window when it is wide. Data comes
		// from the host's same-origin proxy, so the API key never reaches the
		// browser; one poll a minute, and nothing at all when `showUsage` is off
		// (the host then answers `{ disabled: true }`).
		const WINDOW_ORDER = ["fiveHour", "weekly"];

		/** Compact countdown: "12h 5m", "3d 2h", "8m". */
		function fmtDuration(ms) {
			const minutes = Math.max(1, Math.ceil(ms / 60000));
			const days = Math.floor(minutes / 1440);
			const hours = Math.floor((minutes % 1440) / 60);
			const mins = minutes % 60;
			if (days > 0) return hours > 0 ? days + "d " + hours + "h" : days + "d";
			if (hours > 0) return mins > 0 ? hours + "h " + mins + "m" : hours + "h";
			return mins + "m";
		}

		/** Compact calendar label: "12/06 09:27". */
		function fmtDate(ms) {
			const date = new Date(ms);
			const pad = (value) => String(value).padStart(2, "0");
			return (date.getMonth() + 1) + "/" + pad(date.getDate()) + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
		}

		function widgetFill(percent) {
			return percent >= 90 ? "ocgw-fill crit" : percent >= 70 ? "ocgw-fill warn" : "ocgw-fill";
		}

		function UsageWidget(props) {
			const t = props.t || ((key) => key);
			const [data, setData] = react.useState(null);
			const [error, setError] = react.useState(null);
			const [stamp, setStamp] = react.useState(0);
			// Starts from the signal so a card toggle already in effect is honoured
			// before this component's first fetch resolves.
			const [enabled, setEnabled] = react.useState(usageEnabledSignal);
			const disabledRetries = react.useRef(0);
			// The manual refresh has to skip the host's 60-second read cache,
			// otherwise the button is indistinguishable from a no-op right after
			// the widget polled. `forceRef` is consumed by the next fetch.
			const [loading, setLoading] = react.useState(false);
			const forceRef = react.useRef(false);
			const seqRef = react.useRef(0);

			react.useEffect(() => {
				const listener = (value) => {
					setEnabled(value);
					// Re-enabled: fetch right away instead of waiting for the poll.
					if (value === true) setStamp((current) => current + 1);
				};
				usageEnabledListeners.add(listener);
				return () => { usageEnabledListeners.delete(listener); };
			}, []);

			// Local "on" while the host still answers `disabled` (a brief race
			// right after the switch flips): retry shortly instead of waiting for
			// the minute-long poll. Bounded, so a truly disabled account settles.
			react.useEffect(() => {
				if (enabled !== true || data === null || data.disabled !== true) {
					disabledRetries.current = 0;
					return undefined;
				}
				if (disabledRetries.current >= 5) return undefined;
				disabledRetries.current += 1;
				const timer = setTimeout(() => setStamp((current) => current + 1), 1200);
				return () => clearTimeout(timer);
			}, [enabled, data]);

			react.useEffect(() => {
				let alive = true;
				const load = async (force) => {
					const seq = ++seqRef.current;
					setLoading(true);
					try {
						const res = await fetch(API.usage + (force ? "?force=1" : ""), { cache: "no-store" });
						const json = await res.json().catch(() => null);
						// A slower earlier response must not overwrite a newer one.
						if (!alive || seq !== seqRef.current) return;
						if (json !== null && json.disabled === true) {
							setData({ disabled: true });
							setError(null);
						} else if (!res.ok || json === null || json.ok !== true) {
							// Keep the last good numbers on screen: a failed refresh
							// should not blank a widget that is still showing real
							// quota, so the error is reported above the stale rows.
							setError(String((json && json.error) || "HTTP " + res.status));
						} else {
							setData(json);
							setError(null);
						}
					} catch (e) {
						if (!alive || seq !== seqRef.current) return;
						setError(String((e && e.message) || e));
					} finally {
						if (alive && seq === seqRef.current) setLoading(false);
					}
				};
				// A hidden widget still polls in the current code; skip the work so a
				// switched-off widget makes no billing request at all.
				if (enabled === false) return;
				const force = forceRef.current;
				forceRef.current = false;
				load(force);
				const timer = window.setInterval(() => {
					// Don't read billing routes for a tab nobody is looking at; the
					// next poll after it becomes visible again catches up.
					if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
					load(false);
				}, 60000);
				return () => { alive = false; window.clearInterval(timer); };
			}, [stamp, enabled]);

			const credits = data && data.credits ? data.credits : null;
			const percent = credits && typeof credits.usagePercent === "number" ? credits.usagePercent : null;
			const plan = data && data.plan ? data.plan : null;
			const planLabel = plan && typeof plan.name === "string" && plan.name.length > 0 ? plan.name : null;

			// Off (either the user's live signal or the host's persisted flag):
			// render an inert placeholder rather than null. A component that
			// renders null can be treated as absent by list slots; a mounted but
			// invisible node keeps the subscription (and the mount) alive, so
			// switching the widget back on always brings it back.
			const hidden = react_jsx_runtime.jsx("span", { style: { display: "none" } });
			if (enabled === false) return hidden;
			if (enabled !== true && data !== null && data.disabled === true) return hidden;


			if (!props.wide) {
				const title = error !== null
					? "Command Code: " + error
					: (planLabel || "Command Code") + " · " + Math.round(percent) + "%";
				return react_jsx_runtime.jsx("div", {
					className: "ocgw-rail",
					title,
					children: error !== null || percent === null ? t("widget.railFallback") : Math.round(percent) + "%"
				});
			}

			const row = (key, label, pct, resetAt) => {
				const safe = Math.max(0, Math.min(100, pct));
				const hasReset = typeof resetAt === "number" && Number.isFinite(resetAt) && resetAt > 0;
				// All rows read as a countdown: it is timezone-independent and the
				// three bars then answer the same question ("how long until it
				// resets"). The exact local date stays one hover away.
				const when = hasReset ? fmtDuration(resetAt - Date.now()) : null;
				const exact = hasReset ? t("widget.resetsAt", { date: fmtDate(resetAt) }) : undefined;
				return react_jsx_runtime.jsx("div", {
					className: "ocgw-row",
					children: [
						react_jsx_runtime.jsx("div", {
							className: "ocgw-row-label",
							children: [react_jsx_runtime.jsx("span", { children: label }), react_jsx_runtime.jsx("b", { children: Math.round(safe) + "%" })]
						}),
						react_jsx_runtime.jsx("div", {
							className: "ocgw-barline",
							children: [
								react_jsx_runtime.jsx("div", {
									className: "ocgw-track",
									role: "progressbar",
									"aria-label": label,
									"aria-valuemin": 0,
									"aria-valuemax": 100,
									"aria-valuenow": Math.round(safe),
									children: react_jsx_runtime.jsx("div", {
										className: widgetFill(safe),
										// A non-zero quota never gets lost as a 1px
										// sliver: 2px is the smallest readable fill.
										style: { width: safe > 0 ? "max(2px, " + safe.toFixed(1) + "%)" : "0" }
									})
								}),
								when === null ? null : react_jsx_runtime.jsx("span", {
									className: "ocgw-when",
									title: exact,
									children: t("widget.resetsIn", { time: when })
								})
							]
						})
					]
				}, key);
			};

			// Rows are ordered by WINDOW LENGTH: the shortest rolling window first
			// (5-hour), then weekly, then the monthly credit pool last. A bar's
			// position then matches how soon it resets, which is what the user
			// reacts to.
			//
			// `data` is null until the first response lands: reading `.windows`
			// before that guard threw on the initial render and the sidebar slot
			// rendered nothing at all.
			const windows = data !== null && Array.isArray(data.windows) ? [...data.windows] : [];
			windows.sort((left, right) => {
				const rank = (id) => {
					const index = WINDOW_ORDER.indexOf(id);
					return index === -1 ? WINDOW_ORDER.length : index;
				};
				return rank(left.id) - rank(right.id);
			});
			const rows = [];
			for (const window of windows) {
				if (typeof window.percent !== "number") continue;
				const label = WINDOW_ORDER.includes(window.id) ? t("widget." + window.id) : (window.label || window.id);
				rows.push(row(window.id, label, window.percent, window.resetAt));
			}
			// The monthly credit pool is the longest window, so it goes last.
			if (credits !== null && credits.hasCredits === true) {
				// the monthly pool resets at the billing-period end, i.e. renewal
				rows.push(row("credits", t("widget.credits"), credits.usagePercent, plan !== null ? plan.currentPeriodEnd : null));
			}

			const planText = plan !== null && planLabel !== null
				? (plan.daysLeft === null || plan.daysLeft === undefined
					? planLabel
					: t("widget.planDays", { plan: planLabel, days: plan.daysLeft }))
				: null;
			// The plan line ellipsizes in a narrow footer; the tooltip keeps the
			// whole string plus the exact renewal moment reachable.
			const planTitle = planText === null
				? undefined
				: typeof plan.currentPeriodEnd === "number" && plan.currentPeriodEnd > 0
					? planText + " · " + fmtDate(plan.currentPeriodEnd)
					: planText;
			const errorText = error === null ? null : t("usage.failed", { msg: error });

			return react_jsx_runtime.jsx("div", {
				className: "ocgw-widget",
				children: [
					react_jsx_runtime.jsx("div", {
						className: "ocgw-head",
						children: [
							react_jsx_runtime.jsx("b", { className: "ocgw-title", children: "Command Code" }),
							react_jsx_runtime.jsx("button", {
								type: "button",
								className: "ocgw-refresh",
								title: t("widget.refresh"),
								"aria-label": t("widget.refresh"),
								"aria-busy": loading,
								disabled: loading,
								onClick: () => {
									// Skip the host read cache: a manual refresh must
									// mean a fresh billing read, not a cached replay.
									forceRef.current = true;
									setStamp((value) => value + 1);
								},
								children: t("widget.refresh")
							})
						]
					}),
					errorText === null ? null : react_jsx_runtime.jsx("div", {
						className: "ocgw-err",
						// One ellipsized line keeps the footer from growing when a
						// route fails; the full message stays on hover.
						title: errorText,
						children: errorText
					}),
					data === null && error === null ? react_jsx_runtime.jsx("div", { className: "ocgw-note", children: t("usage.loading") }) : null,
					rows.length > 0 ? react_jsx_runtime.jsx("div", { className: "ocgw-rows", children: rows })
						: error === null && data !== null ? react_jsx_runtime.jsx("div", { className: "ocgw-note", children: t("usage.none") }) : null,
					// Plan + renewal sits at the bottom: it is reference metadata,
					// so it should not push the quota rows up or sit between the
					// header and the numbers the user actually reads.
					planText === null ? null : react_jsx_runtime.jsx("span", {
						className: "ocgw-plan",
						title: planTitle,
						children: planText
					})
				]
			});
		}

		// ── cordis plugin entry ──
		// `locale` is injected so the card follows the harness language.
		//
		// DSH <= 0.1.6 renders plugin-owned configuration through
		// `settings.plugin.item`. DSH >= 0.1.7 moved bundle configuration to
		// `plugins.bundle.config`: the old slot remains harmlessly pending on a
		// current client, while the new slot is absent on an older client. Keep
		// both registrations so upgrading DSH never turns the model picker into
		// a read-only provider list again.
		const inject = ["slots", "locale"];

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-commandcode-plus: dictionaries");
			const t = ctx.locale.bind(NS);
			const renderCard = (props) => {
				const translate = typeof props?.t === "function" ? props.t : t;
				// Always render through ModelsCard: it owns the component's hook
				// state, so branching here (fewer hooks on this render) would be a
				// rules-of-hooks violation the moment a host re-rendered the same
				// entry with `view: "summary"` after "full", or vice versa.
				return ModelsCard({ ...(props || {}), t: translate });
			};
			ctx.effect(() => {
				ctx.slots.inject("settings.plugin.item", () => ctx.slots.register({
					name: "settings.plugin.item",
					key: "dsh-commandcode-plus"
				}, renderCard));
			}, "dsh-commandcode-plus: legacy plugin card registration");
			ctx.effect(() => {
				ctx.slots.inject("sidebar.footer.action", () => ctx.slots.register({
					name: "sidebar.footer.action",
					id: "dsh-commandcode-plus",
					order: 1,
					label: "Command Code",
					locale: NS
				}, UsageWidget));
			}, "dsh-commandcode-plus: sidebar usage widget");
			ctx.effect(() => {
				ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
					name: "plugins.bundle.config",
					key: "dsh-commandcode-plus",
					locale: NS
				}, renderCard));
			}, "dsh-commandcode-plus: bundle configuration registration");
		}

		exports.apply = apply;
		exports.inject = inject;
		// exposed so tests can resolve the same strings the card renders
		exports.dictionaries = { zh, en };
		return module.exports;
	}
});
