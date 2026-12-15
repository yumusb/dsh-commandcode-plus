# dsh-commandcode-plus

> [!NOTE]
> **已迁移至 [`yumusb/dsh-plugins`](https://github.com/yumusb/dsh-plugins/tree/main/packages/commandcode-plus)** —— 后续开发与版本发布均在 Monorepo 的 `packages/commandcode-plus` 目录进行，npm 包名（`dsh-commandcode-plus`）保持不变。

[English](README.md) | 中文

DSH 的 [Command Code](https://commandcode.ai) 适配器。Command Code 是一个编程 Agent 订阅服务。本插件**实时读取**模型清单和每个模型使用的线路协议，不依赖 DSH 包里那份快照——所以一条路由就能用上服务端的全部模型，不管它讲哪种协议。

它注册自己的 LLM 路由 `commandcode-plus`（显示名 **Command Code Plus**），从不写入 DSH 自带的 `llm-pi-ai`。路由键是独立的，因此可以和同一个服务上已有的 `llm-pi-ai` 路由并存，方便对比。

> 这是**第三方社区插件**，与 Command Code 没有隶属、背书或支持关系。见[免责声明](#免责声明)。

## 两条通道

Command Code 提供两种模型传输方式，本插件都支持，用 `channel` 设置二选一。

### `provider` —— 有文档的 Provider API（默认）

这是公开的 Provider API，需要有 API 权限的套餐：**Provider、GOAT、Pro、Max 或 Team**。**$1 的 Go 套餐不在其中**：完全有效的 Go key 也会被 **`403 upgrade_required`** 拒绝——key 没问题，只是这个套餐没有 Provider API。

地址：`https://api.commandcode.ai/provider/v1`。认证：`Authorization: Bearer <key>`。

| 用途 | 请求 | 线路协议 |
|---|---|---|
| 对话 | `POST /provider/v1/chat/completions` | OpenAI Chat Completions |
| 消息 | `POST /provider/v1/messages` | Anthropic Messages |
| 目录 | `GET /provider/v1/models` | JSON 列表，**不需要认证** |

大部分模型走 chat completions，Claude 模型走 Anthropic Messages。服务端会校验这条分界——发错端点的模型直接报错——所以插件按模型自己的实时记录选线路，不靠猜。原因见[下文](#为什么不直接用自带的-llm-pi-ai-路由)。

### `alpha` —— CLI 传输（实验性）

Command Code 自己的 CLI 使用的传输：`POST https://api.commandcode.ai/alpha/generate`。它**不受套餐限制**，所以 **$1 的 Go 套餐能用**。

> **实验性、无文档，风险自负。** 这个端点不属于 Command Code 的公开 API。它由第三方项目逆向得到，没有任何兼容性承诺，可能随时改变或消失，使用它也可能与该服务的条款冲突。请求一律流式返回——`stream:false` 会被上游拒绝。

插件替你处理的事情：

- 在 `x-command-code-version` 里发送固定的客户端版本（`alphaVersion`，默认 `1.53.1`）。只有传输开始拒绝这个版本时才需要改，不要盲目往上调。
- 请求由插件自己构造，**不会**安装、启动、包装或调用 Command Code CLI（也不调用任何 CLI）。
- 它把自己标识成外部 CLI 客户端（`x-cli-environment: external`），并把对话 id 复用为传输层的 thread id，让提示缓存有机会命中。
- 换回有 API 权限的套餐，也只是再改一次 `channel`。

**Go 套餐？** 设 `channel: alpha`（即 `channel=alpha`）——在插件卡片上改，或在 `dsh-commandcode-plus` 设置分节里写 `channel: alpha`。插件看到 `403 upgrade_required` 时**不会**自动切通道；它会报告拒绝原因，并告诉你要切的正是这个开关。

## DSH 兼容性

同一个包同时支持两代 DSH 设置接口；它会在运行时检测宿主 API，所以不用另装“旧版
DSH 专用包”。**最低支持的 DSH 宿主版本是 `0.1.0-rc.8`**；更早版本不在支持范围内。
0.2 与 0.3 预发布线同样支持，其中 0.3 线已在 `0.3.0-rc.1` 上验证（0.2 线验证于
`0.2.1-rc.2`）。

DSH 0.2 及以后读取插件的 `engines.dsh` 范围——只看这一个字段，忽略
`peerDependencies`——所以本包声明
`"engines": { "dsh": ">=0.1.0-rc.8 <0.4.0-0" }`。DSH 0.1.x 还没有
`engines.dsh`，仍读取 `@deepseek-ai/dsh-*` 的 `peerDependencies`，现在与前者覆盖
同一个窗口。

DSH 0.3.0 从 `@deepseek-ai/dsh-llm` 移除了 `assertUsableApiKey()`；插件用一份本地
等价实现保留 0.2.x 的凭据诊断，因此空密钥或无法放进 HTTP 头的密钥在所有受支持宿主
上都会以 `INVALID_CREDENTIAL` 拒绝，而不是让插件加载失败。0.3 客户端运行 React 19，
本 bundle 从宿主模块表取 React，且没有使用 React 19 移除的任何 API。

| DSH 宿主 | 配置行为 |
|---|---|
| 旧 Settings 接口（`0.1.0-rc.8` 至 `0.1.6-alpha.2`） | 使用 `settings.register()` / `get()` / `update()`。`0.1.2` 起使用 `installSection()`；`0.1.0` / `0.1.1` 则通过 Settings scope watcher 保持同步。宿主提供该槽位时，显示旧版 `settings.plugin.item` 配置卡。 |
| Loader Config 接口（`0.1.7` 至 `0.3.x`） | 读取 Loader entry，通过 `configEditor` 保存，并渲染当前的 `plugins.bundle.config` 配置卡。 |

Schema 刻意不使用只有新版才有的 `.volatile()` 字段，因此最早旧版宿主随附的
Schemastery 也能加载。DSH 0.1.0 / 0.1.1 没有导出两个可选的图像/工具调用 helper；
插件会使用它们原生的普通字符串 / 附件映射行为，因此文本和工具调用仍可使用。后续
DSH 预发布版只有在仍保留上述两类接口之一时才承诺支持；预发布 API 不视为稳定。
包内也提供了中英文 Plugin Manager 元数据；不读取这些资源的旧宿主会安全回退到
`package.json` 的英文说明。

## 图文 / 多模态能力判定

模型能不能看图，来自**网关自己的 client-view 目录**——正是官方 CLI 读的那份：

```
GET https://api.commandcode.ai/provider/v1/models?view=client
```

无需鉴权、约 67 KB，每条带 `inputModalities`（`["text","image"]` / `["text"]`）、
`reasoningEfforts`、`context_length`、`maxOutputTokens`、`category`、
`minimumPlan`、`pricing`、`display{label,description,group,badge}`、`aliases`，
以及 `catalogVersion`（ETag）与 `refreshAfterSeconds`（900）。官方 CLI 的判定就是
`textOnly = inputModalities !== null && !inputModalities.includes("image")`，
并用 `if-none-match` 刷新。

插件按下面的优先级合并三个来源：

| 事实 | 来源 |
|---|---|
| 有哪些模型、显示名、上下文、**wire 协议** | `GET /models`（`supported_endpoints`） |
| **输入模态**、思考档位、套餐门槛、分组/描述 | `GET /models?view=client` |
| 输出上限（`maxOutputTokens` 常为 null 时的兜底）、模态兜底 | `models.dev` 的 `commandcode` |

真实账号实测：**96 个模型里 75 个官方标注支持图文，21 个明确仅文本，0 个未知**——
包括 `nvidia/nemotron-3.5-super-vl`、`moonshotai/Kimi-K2.5`、`Qwen/Qwen3.6-Plus`
这些只靠 models.dev 判不出来的模型。

卡片还会显示网关声明的套餐门槛（`minimumPlan`：Claude 显示「需 Pro」，
`gpt-6-astra` 显示「需 Provider」），403 在发生之前就能解释清楚。

兜底逻辑保留：如果所有来源都没写某个模型的模态，卡片显示 **能力未标注**，
不会假装它只支持文本；给它附图片会明确报错，而不是悄悄丢掉。也可手工指定：

```yaml
models:
  - id: some/model
    input: ["text", "image"]
```

## 为什么不直接用自带的 `llm-pi-ai` 路由？

DSH 自带一个多 provider LLM 适配器 **`llm-pi-ai`**（包名 `@deepseek-ai/dsh-llm-pi-ai`）。它默认什么都不做：设置里没有 `llm-pi-ai.providers.<route>` 之前，一条路由都不注册。刚装好的 DSH 里没有 Command Code 路由。

但它加一条很方便。pi-ai 自带一份模型目录（来源是 `models.dev`，其中就有 `commandcode` 这个 provider），**设置 → 模型**会把这些目录 provider 列出来让你一键添加。点一下就往 `llm-pi-ai.providers.commandcode` 写一条，路由随即生效。

如果你用的就是这条，那它接这个服务有两个结构性问题——而且第一个导致了第二个。

### 1. 模型清单写死在 DSH 包里

`llm-pi-ai` 的「获取可用模型」读的是 pi-ai 的**内置目录**，那是跟着 npm 包发出去的一个 JSON 文件。`commandcode` 在里面，所以那个按钮连网都不上，直接把文件里的列表给你。

服务在两次 DSH 发版之间新增、改名、下架的模型，都要等 DSH 下次发版才看得见。而且没东西可刷新，因为它根本不联网。

本插件在运行时读服务的实时清单——`GET /provider/v1/models`，无需认证，挂载时读一次、每次刷新再读一次——所以看到的就是服务现在的样子。这个接口返回 `id`、`name`、`context_length` 和 `supported_endpoints`；`models.dev` 的 `commandcode` provider 补齐网关没发布的信息（输出上限、输入模态、推理档位）。没有内置模型表，也就没有会过期的东西；已启用的条目会完整存在你的设置里，断网时也照样能用。

### 2. 所以协议只能写在路由上

Command Code 在同一个地址后面用多种线路协议服务不同模型，而且服务端会校验这条分界：把模型发到错误的线路上，请求直接失败。

协议本该从目录里读。实时目录能给出它，本插件也确实这么做了——来自网关自己的 `supported_endpoints`，这是服务端对「这个模型在哪些端点应答」的权威声明：

| `supported_endpoints` 包含 | 线路协议 |
|---|---|
| `/messages` | `anthropic-messages` |
| `/chat/completions` | `openai-completions` |
| `/responses` | `openai-responses` |

一个模型列了多个时，优先顺序是 `/messages` → `/chat/completions` → `/responses`（Messages 优先，因为这些模型拒绝 OpenAI 线路；chat completions 排在 `/responses` 前面，因为它是所有 OpenAI 兼容客户端都在用的有文档接口）。

而 `llm-pi-ai` 只能在**路由**上指定协议，一指定就会盖掉这条路由下**所有**模型从目录读到的值。所以不同协议的模型没法放在一条 `llm-pi-ai` 路由里：你得每种协议开一条，还得记住哪个模型归哪条。本插件是按**模型**定协议的，一条路由就够。能做到这点，前提正是元数据是实时的——所以这两个问题其实是一个。

## 有什么好处

- **模型和能力实时读**，想刷新就刷新，不用等 DSH 发版。
- **一条路由吃下所有协议**，不用开第二条，也不用记哪个模型归哪条。
- **不动 DSH 的文件。** 插件只注册 LLM 适配器和自己那一节设置，不包装 `fetch`、不改 `llm-pi-ai`，也不会被升级覆盖掉什么。
- **一张卡片全搞定。** 网关地址、API key、通道、真能验出 key 对不对的连接测试，以及模型启用清单，带搜索、筛选、全选/反选和未保存提示。
- **能发现重复路由。** 要是在别处也配了同一个服务，卡片会指出那条路由，模型选择器里出现两次也就有了解释。插件只报告冲突，**不会**去改另一条路由。
- **中英双语。** Plugin Manager 说明、卡片文字和选择器里的能力标记都跟着 DSH 的语言走。
- **两种传输，一条路由**——默认走有文档的 Provider API，Go 套餐账号可走实验性的 alpha 传输。

## 工作原理

```text
settings: dsh-commandcode-plus          本插件自己的命名空间
  ├── providerRoute / baseURL / apiKeyEnv / channel / alphaVersion / modelSource
  ├── retries / timeoutMs / streamTimeoutMs / defaultContextWindow / defaultMaxTokens
  └── models: [{ id, name?, contextWindow?, maxTokens?, input?, reasoning?, efforts?, offWire?, api? }]

credentials: apiKeyEnv 引用（卡片写入，浏览器看不到）

ctx.llm.registerAdapter([providerRoute], CommandCodeAdapter)
```

- **设置命名空间** `dsh-commandcode-plus`——本插件的整个 provider 配置：地址、凭据引用、通道和模型。`llm-pi-ai` 分节里的内容既不读也不写。
- **路由** `commandcode-plus`，通过 `ctx.llm.registerAdapter` 注册。模型选择器里显示为 **Command Code Plus**。
- **凭据** 默认引用 `CMD_API_KEY`——和 `models.dev` 给 Command Code 用的引用同名，已有 key 可以直接复用。密钥存在凭据存储（`~/.dsh/.credentials.yaml`），不进设置。
- **目录缓存**——网关实时清单和 `models.dev` 的合并结果按路由加载一次后复用，刷新会替换它。写回设置的条目是**完整条目**（含线路协议），所以即使两个目录都连不上，已启用的模型照样按你选定的配置工作。
- **Web 路由**——`/dsh-commandcode-plus/models-info`、`models-apply`、`models-refresh`、`models-check`、`test` 支撑卡片。
- **`/commandcode-plus-refresh`**——对话里的命令，和卡片上的刷新按钮做同样的全量同步，结果以文本返回。

### 协议编码

在 provider 通道上，协议本身全部交给 [`@earendil-works/pi-ai`](https://www.npmjs.com/package/@earendil-works/pi-ai)（MIT）编码，也就是 DSH 官方 `llm-pi-ai` 用的同一个库，本插件一个都不自己实现。它按模型挑协议、把 DSH 的对话转成 pi-ai 的 `Context`、再把 pi-ai 的事件流转回 DSH 的 `StreamChunk`；这层转换跟协议无关，所以只写一份，不用写三份。

alpha 通道只做传输：把同一份对话转成 CLI 的请求信封，再把 NDJSON 事件行映射回同样的 `StreamChunk`。不用 pi-ai，也不用 SDK。

## 环境要求

- 装好 DSH，`web` profile 至少启动过一次
- Node.js ≥ 22.19.0（`@earendil-works/pi-ai` 的要求）
- 一个 Command Code 订阅和 API key——默认通道需要**有 Provider API 权限**的套餐，或者用 **Go 套餐**加 `channel: alpha`

## 安装

```bash
# 发布后从 npm 安装
dsh plugin --profile web add dsh-commandcode-plus

# 或者从本地 checkout 安装
dsh plugin --profile web add "$PWD"
```

然后重启 `dsh web`，浏览器硬刷新。

## 使用

打开 **设置 → 插件 → 插件配置 → "Command Code Plus"**：

| 控件 | 作用 |
|---|---|
| 网关地址 + API key | 直接填了保存。地址进 settings，key 进凭据存储。 |
| 通道 | `provider`（默认，Provider API）或 `alpha`（实验性 Go 套餐传输）。套餐没有 Provider API 就选 `alpha`。 |
| 测试连接 | 测的是**输入框里当前的值**，保存没保存都行，所以可以先验 key 再决定要不要存。对当前用到的每种线路协议各发一次请求，告诉你 key 到底能不能用；遇到 `403 upgrade_required` 会明确说这是套餐/API 权限问题，而不是 key 错了。 |
| 模型列表 | 打开卡片就加载好服务的实时模型，直接可编辑，不用先点按钮。已启用的自动勾上，每行带上下文、输出上限和模态。 |
| 重新获取 | 重新读一次实时清单和 `models.dev` 目录，比如上游新增了模型，或某次发版后列表过期了。 |
| 检查模型可用性 | 对**每一个已启用的模型**各发一次请求，报出服务已经不再提供的那些，另外把被政策或地区限制的单独列出来。探测请求会在生成前被拒，不消耗 token。 |
| 搜索 / 筛选 | 按 id 或名字找；按 全部 / 已启用 / 未启用 和“多模态”组合筛选。列表可编辑后才出现。 |
| 全选 / 反选 / 清空 | **只对当前看得见的那些生效**。搜索完再点全选，不会把整张表都勾上。 |
| 启用所选 / 停用全部 | 只写入勾上的 id。全都不勾也是正常状态，等于全部停用。 |

模型选择器里这个 provider 叫 **Command Code Plus**。

保存和测试互不影响：保存只负责写入，测试只负责验。key 输入框留空，两边都表示「沿用已存的 key」。所以不用纠结先后——填好、测通、再保存就行。

**Go 套餐：** Provider API 会用 `403 upgrade_required` 拒绝 key，这不是 key 坏了。把卡片上的**通道**切到 `alpha` 再测；或者升级到有 API 权限的套餐，继续用 `provider`。

## 配置参考

`~/.dsh/settings.yaml` 里的 `dsh-commandcode-plus` 分节（用卡片改也行）：

| key | 默认 | 说明 |
|---|---|---|
| `providerRoute` | `commandcode-plus` | 本适配器占用的路由键 |
| `baseURL` | `https://api.commandcode.ai/provider/v1` | API 地址；版本段已包含，按线路协议再做一次归一化 |
| `apiKeyEnv` | `CMD_API_KEY` | 凭据引用，密钥在 `~/.dsh/.credentials.yaml` |
| `channel` | `provider` | `provider` = 有文档的 Provider API；`alpha` = 实验性 CLI 传输（`/alpha/generate`），Go 套餐也能用 |
| `alphaVersion` | `1.53.1` | alpha 通道上 `x-command-code-version` 头的值。只有传输开始拒绝时才改，不要盲调 |
| `showUsage` | `true` | 在侧边栏底部显示套餐用量组件（与 OpenCode GO 用量插件同一槽位）。数据来自 Command Code 未公开的账单接口；关闭后插件不会再发起任何账单请求 |
| `hideUnavailableModels` | `true` | 只显示当前订阅可用的模型（依据官方目录的 `minimumPlan`）；已启用但超档的模型仍保留，查不到套餐时不隐藏任何模型 |
| `modelSource` | `catalog` | `catalog` 提供实时目录里的全部模型，`selected` 只提供 `models` 里的 |
| `retries` | `3` | 瞬时失败重试几次（聊天请求也用这个） |
| `timeoutMs` | `15000` | 读目录和拉网关列表的单次超时 |
| `streamTimeoutMs` | `300000` | **聊天**请求的单次超时。必须显式设置：否则 Anthropic SDK 会用自己 10 分钟的默认值，连接卡住时整轮就一直挂着，而不是及时失败进入重试 |
| `defaultContextWindow` | `262144` | 两个目录都没写容量时用这个上下文窗口 |
| `defaultMaxTokens` | `32768` | 每次**请求**要多少输出，不是模型能力；还会按模型自己的上限裁一次 |
| `models` | `[]` | 启用清单，含义看 `modelSource` |

`modelSource` 是为了区分空数组的两种意思，免得「全都不勾」被当成「还没选」：

| `modelSource` | `models` | 实际提供 |
|---|---|---|
| `catalog`（默认） | `[]` | 实时目录里的全部模型 |
| `catalog` | 非空 | 只有这些 |
| `selected` | `[]` | **一个都不提供** |
| `selected` | 非空 | 只有这些 |

条目字段：`id`（必填）、`name`、`contextWindow`、`maxTokens`、`input`（`["text","image"]`）、`reasoning`、`efforts`（思考档位，档位 id 就是要发出去的值）、`offWire`（关闭思考时实际发出去的字面值，当它不是 `off` 时使用，比如 `"none"`）、`api`（`openai-completions` / `anthropic-messages` / `openai-responses`）。

## 用量组件（侧边栏）

用量展示在 **侧边栏底部**（`sidebar.footer.action`）——和 OpenCode GO 用量插件同一个位置，
不再占用插件配置卡片。

- **侧边栏收起**：一个紧凑徽标 `GOAT · 12%`（悬停看详情；拿不到数据时显示 `CC`）。
- **侧边栏展开**：第一行是 `Command Code` 标题 + 刷新按钮；之后每个额度窗口（月额度、
  5 小时窗口、每周窗口）占两行——标签与百分比，进度条与重置倒计时；套餐与距续费
  天数放在最底部一行。每分钟轮询一次。
- **刷新**：按钮会带 `?force=1` 跳过 host 的 60 秒缓存，真正读一次账单；刷新失败时
  保留上一次的数字，只在上方加一行错误提示。

开关是插件卡片上的 `showUsage`（默认开，文案为「在侧边栏显示套餐用量」）。它是
即时生效的：拨动即后台保存，侧边栏组件立刻出现/消失，不用点「保存」，也不用等
60 秒轮询。关闭后不再发起任何账单请求（host 路由直接返回 `{ disabled: true }`）。

数据仍来自官方 CLI 轮询的未公开路由 `/alpha/whoami`、`/alpha/billing/credits`、
`/alpha/billing/subscriptions`、`/alpha/usage/summary`；API key 不会进入浏览器
（组件请求本插件同源的 `GET /dsh-commandcode-plus/usage`，host 端缓存 60 秒）。
每条路由独立读取，失败会如实报错而不是显示 0。

已在真实 GOAT 账号上实测：组件显示真实额度与 5 小时/每周上限，插件发出的请求会让数字变化。

## 套餐与模型权限

官方目录会给每个模型标注 `minimumPlan`，卡片会显示「需 Pro」「需 Provider」，
在请求真正吃到 `MODEL_NOT_IN_PLAN` 之前就说明原因。当前目录（110 行）统计：

| 档位 | 解锁模型数（核当时的目录） |
|---|---|
| Go ($1) | 72 |
| GOAT ($10) | 再 +12（共 84） |
| Pro ($20) | 再 +16 |
| Provider ($15) | 再 +8 |
| Max ($100+) | 再 +2 |

被门槛锁住的模型仍可通过「额外按量付费」使用，也就是官方报错里
“or extra on demand usage” 的意思。

卡片默认**只显示当前订阅可用的模型**：GOAT 账号下是 96 个候选里的 70 个，超档的
26 个（Pro / Provider / Max 档）隐藏并在一行里给出计数。开关是
`hideUnavailableModels`，也就是列表上方的「只看套餐可用」按钮。已经启用的超档模型
仍会保留，方便取消；查不到套餐时不会隐藏任何模型。

## 和 `llm-pi-ai` 路由并存

**什么都不用先删。** 本插件占用的路由键是 `commandcode-plus`，`llm-pi-ai` 那条用自己的键（如果你是从目录里加的那就是 `commandcode`）。键不一样就能共存，模型选择器里两条都会列出来，你可以并排试。

凭据引用可以一样（都是 `CMD_API_KEY`），一份 key 两边都能用。要是别处也配了同一个服务，卡片会指出那条路由——这解释了选择器里为什么有重复——但它不会去改那条路由，删不删由你决定。

最省事的迁移做法是完全不搬模型字段：在卡片上填好网关地址和 key，在它加载出来的列表里勾上要的就行。名字、容量、模态、协议都会从实时目录补全。

真要整段复制的话，这些字段原样能用：`baseURL`、`apiKeyEnv`、`models[].id`、`models[].name`、`models[].contextWindow`、`models[].maxTokens`、`models[].input`。

三处不一样：

| `llm-pi-ai` | 本插件 | 为什么 |
|---|---|---|
| `api`（路由级） | `api`（**每个模型一个**） | 本插件的核心：一条路由跑多种协议。实时目录里已经写好了，基本不用自己填。 |
| `models[].reasoningEfforts`（`{high: "high"}`） | `models[].efforts`（`["high"]`）加 `offWire` | 档位 id 就是要发出去的值，只有「关闭」需要单独说明。 |
| `models[].compat` | 不支持 | pi-ai 适配层的东西，这里没有对应概念。 |

还有两处行为不一样：

- **`input: []` 是「听目录的」**，和 pi-ai 一样（它的 `declaredInput` 遇到空数组返回 `undefined`）。照抄 `input: []` **不会**把图文能力弄丢。
- **`maxTokens` 是模型上限，不是请求上限。** pi-ai 会把显式写的 `maxTokens` 当成每次请求要的输出；本插件的请求上限是 `defaultMaxTokens`（默认 32768），再按模型上限裁一下。直接填模型上限，等于每发一次请求就找服务要那么多输出。

如果你要自己删掉另一条路由（设置 → 模型，或从 `~/.dsh/settings.yaml` 里删掉 `llm-pi-ai.providers.commandcode` 整段），先看默认模型：`agent-default-model` 还指着被删的那条路由时，下一次请求会直接报 `NO_ADAPTER`（`no adapter registered for provider "commandcode"`）。先把默认模型改到 `commandcode-plus` 或别的 provider，再删。

## 疑难

- **「设置 → 模型」里为什么没有它？** 这是有意的。那个页面只认它自己写死的两种布局（`llm-deepseek`、`llm-pi-ai`），别的插件一律只显示一句「请编辑 settings.yaml」，一个可编辑的字段都不给。硬塞进去只会多一条点不动的死条目，所以本插件不去注册。配置都用插件卡片——聊天里的模型选择器读的是适配器注册表，跟那个页面没关系，什么都不缺。
- **`Invalid API key` / 401。** key 不对，或者订阅过期了。用卡片上的测试连接确认。
- **每个请求都报 `403 upgrade_required`。** 你的套餐是 **$1 的 Go 套餐**（或没有 Provider API 权限），所以 Provider API 连有效 key 也拒绝。这不是凭据问题：把 **`channel: alpha`**（即 `channel=alpha`）设上，走实验性 CLI 传输；或者升级到 Provider / GOAT / Pro / Max / Team。
- **模型被 403 拒绝（政策或地区）。** 服务把政策拦截和地区封锁报成同样的 403。这两种都不是凭据问题，所以插件不把它们归到 `AUTH`——而 `AUTH` 恰好是 DSH 聊天和轨迹界面唯一会替换成固定文案「API 密钥无效」的码，原文会被丢掉。这样一来真实报文就能到界面上，包括政策错误里可能带的同意链接。403 是永久拒绝，不会重试。看到链接就去同意该模型的数据使用条款；地区封锁说明这个模型不在你所在地区提供服务。
- **返回的是 HTML 或 Cloudflare 验证页，而不是 JSON。** 有代理、VPN 或公司 TLS 检查在拦截 `api.commandcode.ai`；重试修不了 HTML 验证页。检查地址（`https://api.commandcode.ai/provider/v1`，后面不要带别的路径），换直连网络，再测一次。
- **模型列表过期，或缺了新模型。** 点**重新获取**（或在对话里跑 `/commandcode-plus-refresh`）。实时清单是权威，刷新会替换缓存里的合并结果。上游改过名的模型，旧 id 就不再提供了。
- **一个模型都不提供。** 先看 `modelSource`：`selected` 加空的 `models` 按设计就是**一个都不提供**，这样「全都不勾」才不会被当成「还没选」。改成 `modelSource: catalog`，或者在卡片里启用模型。
- **模型报 "has no known wire protocol"。** 它存下来的条目里没有 `api`，当时实时目录又连不上。联网时在卡片里启用一次（会记下协议），或者直接给这条加上 `api`。
- **某一轮报 "Connection error." / `PI_AI_ERROR`。** 服务根本没回话——连接被断开，或反代卡住。这类会被判为 `TRANSPORT` 并按 `retries` 重试；`streamTimeoutMs` 限制单次尝试最多挂多久。
- **alpha 通道一轮结束却没有内容。** NDJSON 流没有 `finish` 就关了；插件报 `STREAM_CLOSED` 传输错误，并按 `retries` 重试。一直这样就说明上游传输可能变了——见上面的实验性警告。
- **偶尔 429 或 5xx。** 限流，或上游池子时不时满；会按 `retries` 重试。
- **改了没反应。** 重启 `dsh web`，浏览器硬刷新。

## 免责声明

这是第三方社区插件，与 Command Code **没有隶属、背书或支持关系**；"Command Code" 只用来描述插件连接的对象。Command Code 是第三方付费服务，有自己的条款、套餐和价格——上面说的套餐限制是它的，不是本插件的。`alpha` 通道没有文档、来自逆向工程；使用风险自负，并可能与该服务的条款冲突。软件按「原样」提供，不附带任何形式的担保。

## 许可

MIT
