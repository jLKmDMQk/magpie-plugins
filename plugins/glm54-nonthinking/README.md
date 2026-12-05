# glm54-nonthinking

面向 [yetone/magpie](https://github.com/yetone/magpie) 的零依赖网关中间件（运行于 Magpie 内置 Go JS 引擎 `moejs`，遵循 [Gateway Middleware 规范](https://github.com/yetone/magpie/blob/main/docs/subsystems/gateway-middleware.md)）。

## 解决的问题

当 Claude Desktop Code / Claude Code 通过 Magpie 本地网关（默认 `127.0.0.1:3425`）调用 **GLM-5.4** 时，客户端会在以下辅助请求中显式关闭思考（例如携带 `thinking: { "type": "disabled" }`、`reasoning_effort: "none"` / `"off"` 或 `output_config.effort: "none"`）：

- 会话标题生成
- Auto mode 审查
- 连接探活 / 轻量辅助请求

部分 GLM-5.4 上游接口不支持关闭思考，会直接返回 **HTTP 400**。本中间件同时提供 `onRequest` 与 `onProvider` 两个 hook，**保留原 `body.model`、就地改写请求体**，无论是直连 `glm-5.4` 还是通过 Claude Desktop 兼容别名（如 `mythos-magpie-*`）或路由/模型映射（如 `claude-sonnet-*` 映射到上游 `glm-5.4`），都能在不切换模型的前提下平滑降级为最低推理强度。

## 工作原理

1. **双阶段模型匹配**（默认匹配包含 `glm-5.4`，忽略大小写；可通过 `options.match` 自定义关键词或模型列表）：
   - `onRequest`：当客户端请求体中的 `body.model` 直接命中目标模型时立即改写；
   - `onProvider`：当客户端发送的是别名或映射模型（例如 `mythos-magpie-9823662022`、`claude-sonnet-5` 或路由组名）时，待 Magpie 路由选定上游 provider 后，再根据 `ctx.provider.model`（及 `ctx.provider.id + "/" + ctx.provider.model`）按次匹配改写——只影响实际发往 GLM-5.4 的那次尝试，不影响同路由组中回退到 Claude 等其他模型的尝试。
2. **识别“关闭思考”请求**（满足任一条件即命中）：
   - Anthropic 协议：`body.thinking.type === "disabled"` 或 `"between_tools"`，或**省略/`null` 的 `body.thinking`**（Claude Code 标题生成/探活请求常省略 `thinking`，Magpie 的 `thinkingOffUnlessAsked` 会在后续转发时自动补成 `disabled`；可通过 `options.rewrite_missing_thinking: false` 关闭此项）
   - OpenAI / 通用字段：`body.reasoning_effort === "none"` 或 `"off"`、`body.output_config?.effort === "none"` / `"off"`（以及 Responses API 的 `body.reasoning?.effort === "none"` / `"off"`）
3. **就地改写策略**（保留原 `body.model`，不改流到其他模型）：
   - **Anthropic Messages**（`ctx.protocol === "anthropic"`）：
     - 显式**开启思考**并注入最低推理强度（默认 `thinking: { "type": "adaptive" }` + `output_config: { ...body.output_config, effort: "low" }`），既避免 Magpie 后续的 `thinkingOffUnlessAsked` 补回 `thinking.disabled`，也确保转发或转 OpenAI 协议时 `parseAnthropic` 正确读取 `output_config.effort`；
     - 若上游仅支持 `thinking.type: "enabled"`，可配置 `options.thinking_type: "enabled"`（默认 `budget_tokens: 1024`，并自动抬高过小的 `max_tokens`）；
     - 同时移除与思考模式冲突的 `temperature`、`top_p`、`top_k` 采样字段。
   - **OpenAI Chat / Responses**（`ctx.protocol === "chat"` 或 `"responses"`）：删除 `body.thinking` 并设置 `body.reasoning_effort = effort`（默认 `"low"`）。
4. **安全与性能**：
   - 正常思考请求（如 `thinking.type` 为 `"enabled"` / `"adaptive"` 且无关闭 effort，或 OpenAI 未传关闭字段）及非目标模型请求一律返回 `undefined`，Magpie 直接原样透传原始字节，无额外序列化开销；
   - 整体使用 `try/catch` 兜底，遇到空/非对象/异常 payload 时原样放行（fail-open），绝不阻塞正常流量；
   - 纯标准 JS、零外部依赖、无 `main`/`exports`（纯 middleware-only，不启动 Bun plugin host），单次执行耗时微秒级，远低于 `moejs` 的 250ms 超时预算。

## 安装方式

### 方式一：直接通过 GitHub 仓库导入（推荐）

在 Magpie 界面 **Plugins** 中直接粘贴仓库链接 `https://github.com/jLKmDMQk/magpie-plugins`，或在终端执行：

```bash
magpie plugin add https://github.com/jLKmDMQk/magpie-plugins
magpie plugin list
```

> 通过整个仓库导入时，使用 `magpie plugin options magpie-plugins '...'` 修改配置（支持 `{"glm54-nonthinking":{"match":[...],"effort":"minimal","thinking_type":"adaptive"}}` 或扁平简写 `{"match":"glm-5","effort":"minimal"}`）。

### 方式二：本机拉取后单独安装本插件目录

```bash
git clone https://github.com/jLKmDMQk/magpie-plugins.git
cd magpie-plugins

magpie plugin add ./plugins/glm54-nonthinking
magpie plugin list
```

> 也可以直接添加单个中间件文件：`magpie plugin add ./plugins/glm54-nonthinking/glm54-nonthinking.middleware.js`（此时后续 `magpie plugin options` 需使用 `glm54-nonthinking.middleware.js` 或完整路径作为插件名）。

## 配置选项（`magpie plugin options`）

插件通过 `ctx.options` 读取配置，支持以下字段：

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `match` | `string \| string[]` | `["glm-5.4"]` | 匹配 `body.model` 或 `ctx.provider.model` 的关键词/模型列表（子串匹配，忽略大小写） |
| `effort` | `string` | `"low"` | 命中后写入的最低推理强度（写入 `output_config.effort` 或 `reasoning_effort`） |
| `thinking_type` | `"adaptive" \| "enabled"` | `"adaptive"` | Anthropic 协议开启思考时注入的 `thinking.type` |
| `budget_tokens` | `number` | `1024` | 仅当 `thinking_type === "enabled"` 时生效的思考预算 |
| `rewrite_missing_thinking` | `boolean` | `true` | 是否同时拦截省略 `body.thinking` 的 Anthropic 请求（标题生成/探活） |

覆盖默认 `match` 与 `effort` 示例（以本地安装 `./plugins/glm54-nonthinking` 为例；若通过仓库导入请将插件名改为 `magpie-plugins`）：

```bash
# 使用单个关键词 + 自定义 effort
magpie plugin options glm54-nonthinking '{"match":"glm-5","effort":"minimal"}'

# 若上游仅支持 thinking.type="enabled"（不支持 adaptive）
magpie plugin options glm54-nonthinking '{"match":["glm-5.4","glm-5.5"],"effort":"low","thinking_type":"enabled","budget_tokens":1024}'

# 查看当前配置
magpie plugin options glm54-nonthinking

# 清除自定义配置，恢复插件默认值
magpie plugin options glm54-nonthinking off
```

> 修改 `plugins.json` 或中间件文件后，Magpie 网关会在约 1 秒内自动热重载，无需重启网关。

## 本地网关 `curl` 验证

先确认 Magpie 本地网关中实际的 GLM-5.4 模型 ID（可选）：

```bash
curl -s "http://127.0.0.1:3425/v1/models?format=text" | grep -i glm
```

然后向 `http://127.0.0.1:3425/v1/messages` 发送一条带 `thinking: {"type": "disabled"}` 的 Anthropic Messages 请求（按需将 `model` 替换为你本地 Magpie 中的实际模型 ID，例如 `<provider>/glm-5.4`）：

```bash
curl -i http://127.0.0.1:3425/v1/messages \
  -H "Content-Type: application/json" \
  -H "anthropic-version: 2023-06-01" \
  -H "x-api-key: magpie-curl" \
  -d '{
    "model": "glm-5.4",
    "max_tokens": 256,
    "thinking": {
      "type": "disabled"
    },
    "messages": [
      {
        "role": "user",
        "content": "Reply with OK only."
      }
    ]
  }'
```

预期结果：
- 启用本插件前，上游不支持关闭思考时会返回 `HTTP 400`；
- 启用本插件后，请求被改写为 `thinking: { "type": "adaptive" }` + `output_config: { "effort": "low" }`，网关正常返回 `HTTP 200` 及模型回复；
- 可在 Magpie 的 **Plugins** 页面或 `magpie plugin list` 中确认已加载 `onRequest, onProvider` 且无报错。

## 运行测试

```bash
node --test ./plugins/glm54-nonthinking/glm54-nonthinking.test.mjs
```
