# dsh-commandcode-plus

> [!NOTE]
> **Moved to [`yumusb/dsh-plugins`](https://github.com/yumusb/dsh-plugins/tree/main/packages/commandcode-plus)** — active development and releases now happen in the monorepo (`packages/commandcode-plus`). The npm package name (`dsh-commandcode-plus`) is unchanged.

English | [中文](README.zh.md)

A DSH LLM adapter for [Command Code](https://commandcode.ai), a coding-agent subscription. Its **model list and per-model wire protocol are read live** instead of from a snapshot shipped inside the DSH package — which is what lets one route serve every model the service offers, across all of its wire protocols.

It registers its own LLM route — `commandcode-plus`, shown as **Command Code Plus** — and never writes into DSH's built-in `llm-pi-ai` adapter. Because the route key is its own, it can run alongside a `llm-pi-ai` route for the same service while you compare them.

> This is an **unofficial community plugin**. It is not affiliated with, endorsed by, or supported by Command Code. See [Disclaimer](#disclaimer).

## Two channels

Command Code exposes two model transports. This plugin speaks both; the `channel` setting picks one.

### `provider` — the documented Provider API (default)

The public Provider API, for a plan with API access: **Provider, GOAT, Pro, Max or Team**. The **$1 Go plan is not included**: a perfectly valid Go key is refused with **`403 upgrade_required`** — the key is fine, the plan simply has no Provider API.

Base URL: `https://api.commandcode.ai/provider/v1`. Auth: `Authorization: Bearer <key>`.

| surface | request | wire protocol |
|---|---|---|
| chat | `POST /provider/v1/chat/completions` | OpenAI Chat Completions |
| messages | `POST /provider/v1/messages` | Anthropic Messages |
| catalog | `GET /provider/v1/models` | JSON list, **no authentication** |

Most models answer chat completions; Claude models answer Anthropic Messages. The gateway validates that split server-side — a model sent to the wrong endpoint errors — so the plugin sends each model on the wire its live record declares, not on a guess. See [Why not just use the built-in route](#why-not-just-use-the-built-in-llm-pi-ai-route).

### `alpha` — the CLI transport (EXPERIMENTAL)

The transport Command Code's own CLI uses: `POST https://api.commandcode.ai/alpha/generate`. It is **not plan-gated**, so it works on the **$1 Go plan**.

> **Experimental, undocumented, use at your own risk.** This endpoint is not part of Command Code's public API. It was reverse-engineered by third-party projects, carries no compatibility promise, can change or disappear without notice, and using it may conflict with the provider's terms of service. Every request streams — `stream:false` is rejected upstream.

Facts the plugin handles for you:

- It sends a pinned client version in `x-command-code-version` (`alphaVersion`, default `1.53.1`). Override it only if the transport starts rejecting that version; do not bump it blindly.
- It builds the request itself. It does **not** install, launch, wrap or shell out to the Command Code CLI (or any CLI).
- It presents itself as an external CLI client (`x-cli-environment: external`) and reuses the conversation id as the transport's thread id, so prompt caching can hit.
- Switching back to a plan with API access is just the `channel` setting again.

**Go plan?** Set `channel: alpha` — on the plugin card, or `channel: alpha` in the `dsh-commandcode-plus` settings section. The plugin does not switch channels on its own when it sees `403 upgrade_required`; it reports the refusal and tells you which switch fixes it.

## DSH compatibility

One package supports both DSH configuration generations; it detects the host
API at runtime, so there is no separate "old DSH" build to install. The
**minimum supported DSH host is `0.1.0-rc.8`**; earlier releases are not
supported. The 0.2 and 0.3 prerelease lines are supported as well, and the
0.3 line is verified against `0.3.0-rc.1` (the 0.2 line against `0.2.1-rc.2`).

DSH 0.2 and later read a plugin's `engines.dsh` range — that field alone
decides, and `peerDependencies` are ignored — so this package declares
`"engines": { "dsh": ">=0.1.0-rc.8 <0.4.0-0" }`. DSH 0.1.x predates
`engines.dsh` and keeps reading the `@deepseek-ai/dsh-*` `peerDependencies`,
which now cover the same window. Both declarations describe one support
window.

DSH 0.3.0 removed `assertUsableApiKey()` from `@deepseek-ai/dsh-llm`; the
plugin keeps the 0.2.x credential diagnosis through a local equivalent, so a
blank or header-unrepresentable key is refused with `INVALID_CREDENTIAL` on
every supported host instead of failing to load. The 0.3 client is React 19;
this bundle takes React from the host module table and uses no API that React
19 removed.

| DSH host | Configuration behavior |
|---|---|
| Legacy Settings (`0.1.0-rc.8` through `0.1.6-alpha.2`) | Uses `settings.register()` / `get()` / `update()`. Hosts from `0.1.2` onward use `installSection()`; `0.1.0` / `0.1.1` stay synchronized through their Settings scope watcher. The legacy `settings.plugin.item` configuration card appears when the host exposes that slot. |
| Loader Config (`0.1.7` through `0.3.x`) | Reads the Loader entry, saves through `configEditor`, and renders the current `plugins.bundle.config` card. |

The schema deliberately avoids newer-only `.volatile()` fields, so the
Schemastery bundled with the earliest legacy host can still load it. DSH 0.1.0
and 0.1.1 do not export two optional image/tool-call helpers; this plugin uses
their native plain-string / attachment-mapper behavior there, so text and tool
calls remain usable. A later DSH prerelease is supported only while it retains
one of the two interfaces above; prerelease APIs are not assumed stable. The
package also ships English and Chinese Plugin Manager metadata; a host that
does not read those resources falls back safely to the English `package.json`
summary.

## Image / multimodal capabilities

A model's input modalities come from **the gateway's own client-view catalog**,
which is exactly what the official CLI reads:

```
GET https://api.commandcode.ai/provider/v1/models?view=client
```

Unauthenticated, ~67 KB, and each row carries `inputModalities`
(`["text","image"]` / `["text"]`), `reasoningEfforts`, `context_length`,
`maxOutputTokens`, `category`, `minimumPlan`, `pricing`,
`display{label,description,group,badge}` and `aliases`, plus a
`catalogVersion` (ETag) and `refreshAfterSeconds` (900). The official CLI
derives `textOnly = inputModalities !== null && !inputModalities.includes("image")`
from this field, and refreshes it with `if-none-match`.

The plugin merges three sources, in this order of authority:

| fact | source |
|---|---|
| which models exist, display name, context, **wire protocol** | `GET /models` (`supported_endpoints`) |
| **input modalities**, thinking levels, plan gating, group/description | `GET /models?view=client` |
| output cap (`maxOutputTokens` is often `null`), fallback modalities | `models.dev` `commandcode` |

Result on a live account: **75 of 96 models are documented as image-capable,
21 as text-only, 0 unknown** — including `nvidia/nemotron-3.5-super-vl`,
`moonshotai/Kimi-K2.5` and `Qwen/Qwen3.6-Plus`, which `models.dev` alone could
not classify.

The card also shows the plan requirement the gateway declares
(`minimumPlan`, e.g. "Needs Pro" on Claude, "Needs Provider" on `gpt-6-astra`),
so a 403 is explained before it happens.

Belt and braces: if no source documents a model's modalities, the card says
**capabilities unknown** instead of implying text-only, and attaching an image
to it fails with an explicit message rather than silently dropping the image.
You can always declare it by hand:

```yaml
models:
  - id: some/model
    input: ["text", "image"]
```

## Why not just use the built-in `llm-pi-ai` route?

DSH ships a multi-provider LLM adapter, **`llm-pi-ai`** (package `@deepseek-ai/dsh-llm-pi-ai`), mounted **dormant**: it registers zero routes until a `llm-pi-ai.providers.<route>` entry appears in your settings. So a fresh DSH install has no Command Code route at all.

What it does have is a one-click way to create one. pi-ai ships a model catalog (derived from `models.dev`, where a `commandcode` provider exists), and DSH's **Settings → Models** offers catalog providers as addable. Adding one writes a `llm-pi-ai.providers.commandcode` block, and the route starts.

If that route is what you have been using, it has two structural problems with this service — and the first causes the second.

### 1. The model list is frozen inside the DSH package

`llm-pi-ai` answers "fetch available models" from pi-ai's **installed catalog** — a JSON file shipped inside the npm package. For `commandcode` that catalog exists, so the button does not even make a network request: it returns the snapshot.

Whatever Command Code adds, renames or retires between DSH releases stays invisible until a new DSH build ships. There is nothing to refresh, because nothing is ever fetched.

This plugin reads the service's live list at runtime — `GET /provider/v1/models`, unauthenticated, mounted and on every refresh — so the list reflects the service today. That call returns `id`, `name`, `context_length` and `supported_endpoints`; `models.dev`'s `commandcode` provider fills in what the gateway does not publish (output-token limits, input modalities, reasoning/effort levels). There is no built-in model table, so there is nothing to go stale, and your settings keep a complete copy of what you enabled, so enabled models also work when the network is unavailable.

### 2. Therefore the protocol has to be pinned per route

Command Code serves models on different wire protocols behind one base URL, and the gateway validates the split: sending a model the wrong wire fails outright.

Normally the protocol would come from the catalog. A live catalog can name it, and this plugin does — from the gateway's own `supported_endpoints`, which is the server's authoritative claim about where a model answers:

| `supported_endpoints` contains | wire protocol |
|---|---|
| `/messages` | `anthropic-messages` |
| `/chat/completions` | `openai-completions` |
| `/responses` | `openai-responses` |

When a model lists several, the preference order is `/messages` → `/chat/completions` → `/responses` (Messages first because those models reject the OpenAI wires; chat completions before `/responses` because it is the documented surface every OpenAI-compatible client uses).

`llm-pi-ai` can only be told a protocol at the **route** level, and that route value overrides the catalog for *every* model on that route. So models on different protocols cannot share an `llm-pi-ai` route: you need one route per protocol and a mental map of which model belongs where. Resolving the protocol **per model** is only possible because the metadata is live, which is why these are one fix and not two.

## What you get

- **Live models and capabilities**, refreshed on demand rather than at DSH release time.
- **One route for every protocol** — no second route, no per-model bookkeeping.
- **No DSH files patched.** The plugin only registers an LLM adapter and its own settings section; it does not wrap `fetch`, patch `llm-pi-ai`, or overwrite anything an upgrade would replace.
- **One card for everything** — base URL, API key, channel, a connection test that actually validates the key, and the enabled-model list with search, filters, select-all/invert and a visible unsaved-changes state.
- **Duplicate-route detection.** If another configured route resolves to the same service, the card names it, so models listed twice in the picker are explainable. The plugin reports the conflict; it never edits the other route.
- **Bilingual** — the Plugin Manager description, the card and the capability labels in the picker follow the harness language.
- **Two transports, one route** — the documented Provider API by default, and the experimental alpha transport for Go-plan accounts.

## How it works

```text
settings: dsh-commandcode-plus          the plugin's own namespace
  ├── providerRoute / baseURL / apiKeyEnv / channel / alphaVersion / modelSource
  ├── retries / timeoutMs / streamTimeoutMs / defaultContextWindow / defaultMaxTokens
  └── models: [{ id, name?, contextWindow?, maxTokens?, input?, reasoning?, efforts?, offWire?, api? }]

credentials: the apiKeyEnv reference (written by the card, never exposed to the browser)

ctx.llm.registerAdapter([providerRoute], CommandCodeAdapter)
```

- **Settings namespace** `dsh-commandcode-plus` — the plugin's whole provider profile: endpoint, credential reference, channel, and models. Nothing in `llm-pi-ai`'s section is read or written.
- **Route** `commandcode-plus`, registered with `ctx.llm.registerAdapter`. The model picker shows it as **Command Code Plus**.
- **Credential** `CMD_API_KEY` by default — the same reference `models.dev` uses for Command Code, so an existing key can be reused. The secret lives in the credentials store (`~/.dsh/.credentials.yaml`), never in settings.
- **Catalog cache** — the live gateway list and the `models.dev` merge are loaded once per route and reused, and a refresh replaces them. Entries written back to settings are complete (including the wire protocol), so a route that cannot reach either catalog still serves exactly what you enabled.
- **Web routes** — `/dsh-commandcode-plus/models-info`, `models-apply`, `models-refresh`, `models-check` and `test` back the card.
- **`/commandcode-plus-refresh`** — a chat command performing the same full-mirror sync as the card's refresh button, with a text result.

### Protocol encoding

On the provider channel the protocols themselves are encoded by [`@earendil-works/pi-ai`](https://www.npmjs.com/package/@earendil-works/pi-ai) (MIT), the same library DSH's own `llm-pi-ai` adapter uses — this plugin implements none of them. It picks the protocol per model, converts a DSH conversation into pi-ai's `Context`, and maps pi-ai's event stream back to DSH `StreamChunk`s; that mapping is protocol-independent, so it is written once rather than three times.

The alpha channel is transport-only: it converts the same conversation into the CLI's request envelope and maps the NDJSON event lines back to the same `StreamChunk`s. No pi-ai, no SDK.

## Requirements

- DSH installed, `web` profile booted at least once
- Node.js ≥ 22.19.0 (required by `@earendil-works/pi-ai`)
- A Command Code subscription and its API key — a plan with **Provider API access** for the default channel, or the **Go plan** plus `channel: alpha`

## Install

```bash
# from the package once published
dsh plugin --profile web add dsh-commandcode-plus

# or from a checkout
dsh plugin --profile web add "$PWD"
```

Then restart `dsh web` and hard-refresh the browser page.

## Usage

Open **Settings → Plugins → Plugin configuration → "Command Code Plus"**:

| control | what it does |
|---|---|
| Base URL + API key | Saved directly. The URL goes to settings, the key to the credentials store. |
| Channel | `provider` (default, Provider API) or `alpha` (experimental Go-plan transport). Pick `alpha` if your plan has no Provider API. |
| Test connection | Probes **the values currently in the fields**, saved or not, so a key can be checked before it is stored. One authenticated request per wire protocol in use; reports whether the key is actually accepted, and calls out a `403 upgrade_required` as a plan/API-access problem rather than a bad key. |
| Model list | The service's live models, loaded when the card opens and ready to edit — no button needed first. Served models are pre-checked, and each row shows its context window, output cap and modalities. |
| Refresh list | Re-reads the live list and the `models.dev` catalog, e.g. after models are added upstream or a release went stale. |
| Check model availability | Probes **every enabled model** with one request each (any real model has to answer) and reports the ones the service no longer serves, plus any blocked by policy or region. Each probe is rejected before generation, so it costs no tokens. |
| Search + filter | Find by id or name; combine all / enabled / disabled with a Multimodal filter. Available once the list is editable. |
| Select all / invert / clear | Bulk edits apply **only to the visible rows**, so a search narrows what they affect. |
| Enable selected / Disable all | Writes exactly the checked ids. Unchecking everything is legal and disables every model. |

The model picker shows this provider as **Command Code Plus**.

Save and Test are independent: Save persists, Test only reads. Leaving the key field blank means "keep the stored key" in both. So there is no required order — type, test, then save if it works.

**On the Go plan:** the Provider API refuses the key with `403 upgrade_required`. That is not a broken key. Switch the card's **Channel** to `alpha` (`channel=alpha`) and test again; or upgrade to a plan with API access to stay on `provider`.

## Config reference

Namespace `dsh-commandcode-plus` in `~/.dsh/settings.yaml` (or via the card):

| key | default | description |
|---|---|---|
| `providerRoute` | `commandcode-plus` | LLM route key this adapter owns |
| `baseURL` | `https://api.commandcode.ai/provider/v1` | API base; the version segment is already included and is re-normalized per wire protocol |
| `apiKeyEnv` | `CMD_API_KEY` | credential reference; the secret lives in `~/.dsh/.credentials.yaml` |
| `channel` | `provider` | `provider` = documented Provider API; `alpha` = experimental CLI transport (`/alpha/generate`), which also works on the Go plan |
| `alphaVersion` | `1.53.1` | value of the `x-command-code-version` header on the alpha channel. Override only if the transport starts rejecting it; do not blindly bump |
| `showUsage` | `true` | show the plan-usage widget in the sidebar footer (same slot as the OpenCode GO usage plugin). Numbers come from Command Code's undocumented billing routes; turn it off and the plugin makes no billing request at all |
| `hideUnavailableModels` | `true` | show only models the current subscription can call, using the catalog's `minimumPlan`; already-enabled locked models stay visible, and an unknown plan hides nothing |
| `modelSource` | `catalog` | `catalog` serves everything the live catalog lists; `selected` serves exactly `models` |
| `retries` | `3` | transient-failure retries (also the retry policy for chat requests) |
| `timeoutMs` | `15000` | per-attempt timeout for catalog and gateway listing calls |
| `streamTimeoutMs` | `300000` | per-request timeout for a **chat** call. Set explicitly because the Anthropic SDK otherwise applies its own 10-minute default, so a stalled connection hangs the turn instead of failing into the retry path |
| `defaultContextWindow` | `262144` | context window for a model neither catalog sizes |
| `defaultMaxTokens` | `32768` | **request** output cap (not the model's capability), clamped by the model's own limit |
| `models` | `[]` | the enabled list; meaning depends on `modelSource` |

`modelSource` disambiguates an empty list, so that unchecking every model is not read as "nothing chosen yet":

| `modelSource` | `models` | served |
|---|---|---|
| `catalog` (default) | `[]` | every model the live catalog lists |
| `catalog` | non-empty | just those |
| `selected` | `[]` | **none** |
| `selected` | non-empty | just those |

Entry fields: `id` (required), `name`, `contextWindow`, `maxTokens`, `input` (`["text","image"]`), `reasoning`, `efforts` (thinking levels; the level id is the wire value), `offWire` (the literal sent to turn thinking off, when that value is not `off` — e.g. `"none"`), `api` (`openai-completions` / `anthropic-messages` / `openai-responses`).

## Plan usage widget (sidebar)

Usage lives where the OpenCode GO usage plugin puts it: in the **sidebar footer**
(`sidebar.footer.action`), not inside the settings card.

- **Collapsed rail** — one compact badge: `GOAT · 12%` (tooltip carries the
  detail; falls back to `CC` when no data is available).
- **Expanded sidebar** — the header puts `Command Code` and the refresh button
  on one line; every quota window (monthly credits, 5-hour, weekly) then takes
  two lines: label and percentage, then the bar with its reset countdown beside
  it. The plan with days-until-renewal is a footer line under the rows. One
  poll a minute.
- **Refresh** — the header button forces a fresh billing read (`?force=1`)
  instead of replaying the host's 60-second cache. A failed refresh keeps the
  last good numbers on screen and adds one error line.

The switch is `showUsage` on the plugin card (on by default, labelled "Show plan
usage in the sidebar"). It applies immediately: flipping it saves in the
background and the widget appears/disappears at once (no need to press Save,
and no 60-second poll wait). Turning it off makes no billing request at all —
the host route answers `{ disabled: true }`.

Data still comes from the undocumented `/alpha/whoami`, `/alpha/billing/credits`,
`/alpha/billing/subscriptions` and `/alpha/usage/summary` routes the official CLI
polls; the API key never reaches the browser (the widget calls this plugin's
same-origin `GET /dsh-commandcode-plus/usage`, cached 60 s host-side). Each route
is read independently, so a failure is reported rather than shown as zero.

Verified against a live GOAT account: the widget shows the real credits pool and
the 5-hour/weekly caps, and a request made through the plugin moves them.

## Plans and model access

The gateway's catalog declares each model's `minimumPlan`, and the card shows
it ("Needs Pro", "Needs Provider") before a request can fail with
`MODEL_NOT_IN_PLAN`. As of the current catalog (110 rows):

| plan | models it unlocks (catalog of this writing) |
|---|---|
| Go ($1) | 72 |
| GOAT ($10) | 12 more (84 total) |
| Pro ($20) | 16 more |
| Provider ($15) | 8 more |
| Max ($100+) | 2 more |

Locked models can still be used with extra on-demand usage, which is what the
gateway's error message means by "or extra on demand usage".

By default the card shows **only the models this subscription can call**: on a
GOAT account that is 70 of the 96 listed models, with the 26 above it (Pro /
Provider / Max tiers) hidden and counted in one line. The toggle is
`hideUnavailableModels` (also the "Only usable models" chip above the list).
Models you already enabled stay visible even when locked, so they can be
unchecked, and an unknown plan hides nothing.

## Coexisting with a `llm-pi-ai` route

**Nothing has to be removed first.** This plugin claims the route `commandcode-plus`; a `llm-pi-ai` route uses its own key (`commandcode` if you added the catalog provider). Different route keys coexist, and the model picker lists both, so you can compare them side by side.

The credential reference can be the same (`CMD_API_KEY`), so one key serves both. The card notices when another configured route resolves to this same service and names it — that explains models listed twice — but it does not edit that route; removing it stays your decision.

The easiest migration is not to copy model fields at all: fill in the base URL and key on the card, then check what you want from the list it loads. Names, limits, modalities and protocols are filled in from the live catalog.

If you do copy the section, these fields carry over unchanged: `baseURL`, `apiKeyEnv`, `models[].id`, `models[].name`, `models[].contextWindow`, `models[].maxTokens`, `models[].input`.

Three things differ:

| `llm-pi-ai` | this plugin | why |
|---|---|---|
| `api` (route-level) | `api` (**per model**) | this plugin's whole point: one route, several protocols. The live catalog already sets it, so you rarely write it. |
| `models[].reasoningEfforts` (`{high: "high"}`) | `models[].efforts` (`["high"]`) plus `offWire` | the level id is the wire value; only "off" needs spelling out |
| `models[].compat` | not supported | a pi-ai adapter-layer knob with no equivalent here |

Two behavioural notes:

- **`input: []` means "defer to the catalog"**, exactly as in pi-ai (whose `declaredInput` returns `undefined` for an empty list). Copying `input: []` does **not** strip image support.
- **`maxTokens` is a capability, not a request cap.** pi-ai turns an explicit `maxTokens` into the per-request output limit; here the request cap is `defaultMaxTokens` (32768 by default), clamped by the model's capability. Sending the capability would ask the service for e.g. 384k output tokens on every request.

If you remove the other route yourself (Settings → Models, or deleting the `llm-pi-ai.providers.commandcode` block from `~/.dsh/settings.yaml`), check the default model first: while `agent-default-model` still names the removed route, the next request fails with `NO_ADAPTER` (`no adapter registered for provider "commandcode"`). Point the default model at `commandcode-plus` or another provider before deleting it.

## Troubleshooting

- **The provider does not appear in Settings → Models.** This is deliberate. DSH's Models page renders only its two hardcoded layouts (`llm-deepseek`, `llm-pi-ai`); for any other namespace it prints a fixed "edit settings.yaml" note and no fields at all. Listing this route there would add a dead entry with nothing to edit, so the plugin stays out. Configure it on the plugin card instead — the chat model picker reads the adapter registry, not that directory, so nothing is lost.
- **`Invalid API key` / 401.** The key is wrong or the subscription lapsed. Use Test connection on the card.
- **`403 upgrade_required` on every request.** Your plan is the **$1 Go plan** (or has no Provider API access), so the Provider API refuses even a valid key. This is not a credential failure: set **`channel: alpha`** to use the experimental CLI transport, or upgrade to Provider / GOAT / Pro / Max / Team.
- **A model is refused with 403 (policy or region).** The service reports a policy block and a geo-block both with 403. Neither is a credential failure, so the plugin keeps them out of `AUTH` — the one code DSH's chat and trajectory UI replaces with a fixed "invalid API key" string, discarding the original text. The real message therefore reaches the UI, including any opt-in URL a policy error carries. A 403 is permanent, so it is not retried. Accept the model's data-use terms if a policy URL is shown; a region block means the model is not served in your region.
- **An HTML page or a Cloudflare challenge instead of JSON.** A proxy, VPN or corporate TLS inspection is intercepting `api.commandcode.ai`; retries cannot fix an HTML challenge. Check the base URL (`https://api.commandcode.ai/provider/v1`, no trailing path), try a direct network, and re-test.
- **The model list is stale or misses a new model.** Press **Refresh list** (or run `/commandcode-plus-refresh` in a conversation). The live list is the authority; a refresh replaces the cached merge. If a model was renamed upstream, its old id stops being offered.
- **No models are offered at all.** Check `modelSource`: `selected` with an empty `models` list serves **none** by design, so unchecking everything is not mistaken for "not chosen yet". Set `modelSource: catalog` or enable models from the card.
- **A model errors with "has no known wire protocol".** Its stored entry has no `api` and the live catalog was unreachable. Enable it from the card while online (which records the protocol), or set `api` on the entry.
- **A turn fails with "Connection error." / `PI_AI_ERROR`.** The service never answered — a dropped socket or a stalled relay. It is classified as `TRANSPORT` and therefore retried per the `retries` setting; `streamTimeoutMs` bounds how long one attempt may hang.
- **The alpha channel ends a turn with no content.** The NDJSON stream closed without a `finish` event; the plugin reports `STREAM_CLOSED` as a transport error and retries per `retries`. If it persists, the transport has probably changed upstream — see the experimental warning above.
- **Occasional 429 or 5xx.** Rate limiting or an intermittently saturated pool; requests are retried per the `retries` setting.
- **Changes not visible.** Restart `dsh web` and hard-refresh the page.

## Disclaimer

This is an unofficial community plugin. It is **not affiliated with, endorsed by, or supported by Command Code**; "Command Code" is used only to describe what the plugin connects to. Command Code is a third-party paid service with its own terms, plans and pricing — the plan gate described above is theirs, not this plugin's. The `alpha` channel is undocumented and reverse-engineered; using it is at your own risk and may conflict with the provider's terms of service. The software is provided "as is", without warranty of any kind.

## License

MIT
