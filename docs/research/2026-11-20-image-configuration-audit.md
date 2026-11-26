> 原始审计记录来自 `onekey v0.4.0`，其中测试数量、内置终端与功能范围属于原始工作区。本目录移植范围和重新验证结果见 [旧版本同步记录](2026-11-20-configuration-sync.md)。

# 图片输入配置故障复核与修复

后续完整配置审计见 `2026-11-20-configuration-parity-audit.md`；Hermes 的新建格式、服务商隔离等后续修复以完整审计为准。

日期：2026-11-20（Asia/Shanghai）。范围：16 个客户端的图片能力字段、导入链路、配置过滤、模型目录、重复写入与恢复。不是所有客户端所有功能的完整兼容性认证。

## 源码依据

直接读取 CC Switch main 源码快照，API 返回提交 `2a750c3fcbbefa9550047d7dd3363d9120e545ed`，下载目录 `/tmp/onekey-cc-switch-source`。

- `src-tauri/src/model_capabilities.rs`：显式声明优先；精确纯文本名单；未知能力独立于 false；不按品牌前缀阻断未来视觉变体。
- `src-tauri/src/codex_config.rs:1243`：`codex_catalog_input_modalities` 将 Supported/Unknown 都投影为 text+image，仅 Unsupported 写 text。
- 同文件 `codex_catalog_model_entry`、`codex_vendor_catalog_model_entry`：图片能力独立于工具模板，显式值覆盖默认值；目录必须有解析器必需字段。
- `src-tauri/src/resources/codex_native_responses_template.json`：直接 Responses 模板声明图片，不默认赋予 freeform 工具。
- `src-tauri/src/live/project/codex.rs`：模型目录指针与 provider 路由、bearer 凭据投影。
- `src/components/providers/forms/helpers/opencodeFormUtils.ts:334`：图片写 modalities.input，保留其他输入类型和 output。
- `src-tauri/src/pi_config/mod.rs`、`dsh_config.rs`、`mcode_config.rs`、`workbuddy_config.rs`、`openclaw_config.rs`：各客户端原生配置结构与模型合并。
- `src/components/providers/forms/HermesFormFields.tsx:449`：开启写 supports_vision=true，关闭删除字段，交还 Hermes 目录判断。
- `src/components/providers/forms/modelMetadataFill.ts`：把模型元数据的图片能力投影到各客户端字段。

## 已确认的问题

1. Codex 目录生成器支持 supportsImages，但能力白名单没收录该字段，实际服务链路始终过滤；目录默认值又把未知写为 text，导致前端直接拒绝图片。
2. OpenCode 白名单及写入器漏掉 modalities；reasoning 也未传递。
3. Hermes 未提供 supports_vision 配置入口。
4. Pi、OpenClaw、MiniMax、DSH、Zed、VS Code、WorkBuddy 重配时会重建模型或能力布尔值，遗漏参数可以清除已有图片能力；部分适配器还删除同一 provider 的其他模型。
5. 模型列表抓取与选择存储仅传 ID/name，丢掉服务商显式提供的能力。main 的局部覆盖也会丢掉已保存模型参数。
6. Codex 活动 profile 中的参数可能盖过顶层新设置，显示名称也被能力白名单过滤。
7. Hermes 合并后的 YAML 可能用 flow map 表示；旧正则脱敏会删掉逗号，导致预览 YAML 无效。现在结构化脱敏后序列化，保留可解析结构。

## 修复与边界

| 客户端 | 图片字段与处理 |
| --- | --- |
| Codex | input_modalities；显式 true/false 可保存；未声明按 CC Switch 精确名单判断，其余保留入口；重写时修复目录中全部旧错误 text 条目；显式选择存储于目录顶层 onekey.imageSupport，避免把旧 bug 输出误当用户选择。活动 profile 同步显式参数。 |
| OpenCode | modalities.input/output；支持图片、推理能力；合并既有模型/选项。 |
| Hermes | providers.onelinkai.models.<ID>.supports_vision；true 写入，false 删除；沿用现有 providers 字典结构，保留其他模型。 |
| OpenClaw / Pi | models[].input；重配保留已有图片、推理能力及其他模型。 |
| MiniMax | capabilities.support_image；保留未指定能力和其他模型。 |
| DSH CLI / Desktop | Cordis llm-pi-ai 模型 input；两个 profile 分别验证，保留同 provider 的其他模型。 |
| Zed | capabilities.images；同时保留 tools 与其他模型。 |
| VS Code | vision；保留 toolCalling/thinking 和其他模型。 |
| WorkBuddy | supportsImages；保留 supportsToolCall/supportsReasoning。 |
| ZCode | modalities.input；原来已允许图片，新增保留其他输入模态/output。 |
| Claude Code / Claude Desktop | 此适配路径不生成图片能力负声明，沿用客户端原生模型能力，不增加未核实字段。 |
| Gemini CLI | 原生协议，不写禁图字段；没有把未核实的通用 supportsImages 键塞进 settings。 |
| Grok Build | 原生 Responses 路由，未发现此适配器写出禁图目录或字段，不增加未核实字段。 |

服务商的 /models 若没有能力元数据，不凭模型名推断它已经支持图片。Codex 的默认行为只是保留图片入口；上游是否接受图片仍取决于模型和网关。其他客户端的新模型可通过“图片输入”选择明确声明。

修复源代码不会自动改写用户正在使用的配置；需要使用修复后的 OneKey 重新配置。旧 OneKey Codex 目录无法区分用户手改 text 与旧 bug 生成的 text，重配时按默认策略修复；明确纯文本模型应在图片输入中选择“不支持”。

## 验证

- 修复前新增两条回归均失败：显式 true 经 public preview 后变 false；未知模型目录默认 text。
- 12 个支持图片字段的适配器完整走 preview → apply → 文件回读 → 重配（true / 留空 / false / 留空 / true）→ 倒序逐字恢复。
- 模型列表显式能力解析、导入选择/同步、保存资料 → Codex 预览链路。
- Codex 旧目录所有条目迁移、精确名单/未来视觉后缀、活动 profile、显示名称。
- `scripts/test-image-configuration.mjs`：隔离 HOME 和 userData，生产 Electron IPC 的局部覆盖保留已存图片能力；Codex/OpenCode/Hermes 落盘回读与恢复；React 图片输入控件。
- 本机 `codex-cli 0.169.0-alpha.11.1` 用隔离 CODEX_HOME 实际加载目录；`debug models` 返回 text/image；`debug prompt-input --image ... -- ...` 生成 input_image（data:image/png;base64）。不调用真实远端模型。
- 文档生成检查受当前工作区缺少 `product-docs/pages` 目录阻塞；未为修复创建整套缺失网站内容。

最终结果：`npm test` 602 项中 589 通过、13 跳过、0 失败；`npm run build` 通过；Electron `--smoke-test` 通过；独立生产 IPC/React 图片配置回归通过。本次没有向真实模型网关发起图片请求，也未安装替换用户的已发布应用。
