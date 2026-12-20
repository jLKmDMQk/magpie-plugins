# magpie-plugins

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

面向 [yetone/magpie](https://github.com/yetone/magpie) 的轻量级、零依赖多插件仓库，主要存放运行在 Magpie 内置 Go JS 引擎（`moejs`）中的网关中间件插件。

支持两种安装方式：
- **直接导入整个 GitHub 仓库**（推荐，Magpie GUI 粘贴仓库链接或 `magpie plugin add https://github.com/jLKmDMQk/magpie-plugins` 即可自动加载根入口 [`index.middleware.js`](index.middleware.js)）；
- **本地克隆后按需安装单个插件目录**（`magpie plugin add ./plugins/<plugin-name>`）。

## 目录结构

每个插件独立维护在 `plugins/<plugin-name>/` 目录下，互不耦合；根目录提供 `index.middleware.js` 作为聚合入口供直接导入 GitHub 仓库时加载：

```text
magpie-plugins/
├── LICENSE
├── README.md
├── package.json                                  # 声明根级 magpie.middleware（支持直接导入仓库）与测试入口
├── index.middleware.js                           # 根聚合中间件入口（按相对路径组合 plugins/ 下插件）
├── index.middleware.test.mjs                     # 根入口单元测试
└── plugins/
    └── glm54-nonthinking/
        ├── package.json                          # 单独安装该插件时的 magpie.middleware 与 magpie.options 声明
        ├── glm54-nonthinking.middleware.js       # 零依赖纯标准 JS 中间件本体（运行于 moejs）
        ├── glm54-nonthinking.test.mjs            # Node 内置 node:test 单元测试
        └── README.md                             # 插件说明、配置与验证方法
```

### 插件列表

| 插件 | 类型 | 说明 | 文档 |
| --- | --- | --- | --- |
| `glm54-nonthinking` | Gateway Middleware (`onRequest`, `onProvider`) | 解决 Claude Desktop Code / Claude Code 调用 GLM-5.4 时，关闭思考或省略 `thinking` 的辅助请求（标题生成、Auto mode 审查、探活等）被上游拒收报 400 的问题：同时兼容直连模型名与经 Magpie 别名/路由组映射后的上游 `glm-5.4`（如 `mythos-magpie-*`、`claude-sonnet-*`），保留原模型，就地开启思考并注入最低推理强度（默认 `thinking: { "type": "adaptive" }` + `output_config.effort: "low"`，或 OpenAI 的 `reasoning_effort: "low"`） | [plugins/glm54-nonthinking/README.md](plugins/glm54-nonthinking/README.md) |

## 快速开始（安装与验证 `glm54-nonthinking`）

### 方式一：直接通过 GitHub 仓库导入（最简）

在 Magpie 客户端的 **Plugins** 页面直接填入仓库地址 `https://github.com/jLKmDMQk/magpie-plugins`，或在终端执行：

```bash
magpie plugin add https://github.com/jLKmDMQk/magpie-plugins
# 或使用 GitHub 简写
# magpie plugin add github:jLKmDMQk/magpie-plugins

magpie plugin list
```

自定义 `match` / `effort` / `thinking_type`（支持按插件名分段配置，也支持扁平简写）：

```bash
# 按插件名配置（多插件推荐，也可设置 "enabled": false 单独关闭某个插件）
magpie plugin options magpie-plugins '{"glm54-nonthinking":{"enabled":true,"match":["glm-5.4","glm-5.5"],"effort":"minimal","thinking_type":"adaptive"}}'

# 若上游仅接受 thinking.type="enabled"（不接受 adaptive）
magpie plugin options magpie-plugins '{"glm54-nonthinking":{"thinking_type":"enabled","budget_tokens":1024,"effort":"low"}}'

# 或使用扁平简写
magpie plugin options magpie-plugins '{"match":"glm-5","effort":"minimal"}'

# 查看当前选项 / 恢复默认
magpie plugin options magpie-plugins
magpie plugin options magpie-plugins off
```

### 方式二：本机拉取后安装单个插件目录

```bash
git clone https://github.com/jLKmDMQk/magpie-plugins.git
cd magpie-plugins

# 通过插件目录安装（自动识别 package.json 中的 magpie.middleware 和 magpie.options）
magpie plugin add ./plugins/glm54-nonthinking

# 检查插件与 hook 加载状态
magpie plugin list
```

> 也支持直接安装单文件：`magpie plugin add ./plugins/glm54-nonthinking/glm54-nonthinking.middleware.js`。

使用 `magpie plugin options` 覆盖默认 `match` / `effort`（约 1 秒内热生效，无需重启网关）：

```bash
# 自定义关键词与推理强度
magpie plugin options glm54-nonthinking '{"match":"glm-5","effort":"minimal"}'

# 或指定多个模型/关键词列表
magpie plugin options glm54-nonthinking '{"match":["glm-5.4","glm-5.5"],"effort":"low"}'

# 查看当前选项 / 恢复默认
magpie plugin options glm54-nonthinking
magpie plugin options glm54-nonthinking off
```

### 本地网关 `curl` 验证

向本机 Magpie 网关 `http://127.0.0.1:3425/v1/messages` 发送携带 `thinking: {"type": "disabled"}` 的请求（将 `model` 替换为 `curl -s "http://127.0.0.1:3425/v1/models?format=text"` 中实际的 GLM-5.4 模型 ID）：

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

插件生效后，请求中的关闭思考标记会被就地改写为 `thinking: { "type": "adaptive" }` + `output_config: { "effort": "low" }`（同时清理不兼容思考模式的 `temperature`/`top_p`/`top_k`），防止 Magpie 在后续转发中补回 `thinking.disabled`，不再触发上游 HTTP 400。

## 运行全部测试

仓库使用 Node.js 内置的 `node:test` 运行测试，无需 `npm install`：

```bash
npm test
```

## 扩展新插件约定

新增网关中间件插件时：

1. 在 `plugins/<new-plugin>/` 下放置：
   - `<new-plugin>.middleware.js`：纯标准 ES Module，零依赖，不引用任何 Node/Bun 内置模块，遵循 [Magpie Gateway Middleware 规范](https://github.com/yetone/magpie/blob/main/docs/subsystems/gateway-middleware.md)（单次 `onRequest` 预算 250ms，无改写时返回 `undefined` 保持原字节透传，整体 `try/catch` fail-open）。
   - `package.json`：声明 `"type": "module"` 与 `"magpie": { "middleware": "./<new-plugin>.middleware.js", "options": { ... } }`，不设置 `"main"` 或 `"exports"`（确保 Magpie 将其识别为纯中间件插件）。
   - `<new-plugin>.test.mjs`：基于 `node:test` 与 `node:assert/strict` 的单元测试。
   - `README.md`：插件说明、安装命令、配置示例与验证方法。
2. 在根目录 [`index.middleware.js`](index.middleware.js) 的 `PLUGINS` 列表中注册新插件，并在根 [`package.json`](package.json) 的 `magpie.options` 中补充默认配置示例，使直接导入仓库的用户也能即刻使用。

## License

[MIT + NO CLAUDE License (`MITNC-1.0`)](LICENSE)（SPDX: `LicenseRef-MITNC-1.0`，模板来源：[the-shop/mitnc](https://github.com/the-shop/mitnc)）
