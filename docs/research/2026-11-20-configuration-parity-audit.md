> 原始审计记录来自 `onekey v0.4.0`，其中测试数量、内置终端与功能范围属于原始工作区。本目录移植范围和重新验证结果见 [旧版本同步记录](2026-11-20-configuration-sync.md)。

# OneKey 配置完整性审计

日期：2026-11-20（Asia/Shanghai）。范围：现有 16 个客户端的模型导入、配置生成、输入能力、规格、推理、工具、重配保留、凭据与恢复。接续图片专项审计，不能用图片测试代替完整配置检查。

## 对照依据

- CC Switch 主分支固定快照：`2a750c3fcbbefa9550047d7dd3363d9120e545ed`，源码目录 `/tmp/onekey-cc-switch-source`。
- 读取其 `model_capabilities.rs`、`codex_config.rs`、原生 Responses 模板、`live/project/*` 及各客户端配置模块。
- 元数据与表单逻辑：`src/lib/modelMetadata.ts`、`modelMetadataFill.ts`、OpenCode 表单辅助函数、Pi 思考映射、WorkBuddy 模型配置、Hermes 配置读写。
- OpenCode V2 另取原厂 `anomalyco/opencode` 固定提交 `2670273ff17d` 的 provider/model schema 与 OpenAI、Anthropic、OpenAI-compatible provider 实现，核对 package、settings、capabilities、variants，避免凭字段名推测协议。
- 来源文件哈希记录：`artifacts/configuration-audit/source-manifest.json`。

## 已复现并修复

1. **模型元数据导入丢失。** `/models` 原来只传 ID、名称与图片布尔值，忽略上下文、输出上限、推理、工具、并行工具、输入/输出模态、档位和价格。现在逐字段验证显式声明，贯通接口 → React 勾选 → 加密存储 → IPC → 客户端配置。只补已有模型缺失字段，保留用户设置，包括 `false`。
2. **PDF、音频、视频声明丢失。** 新增输入/输出类型编辑与校验，OpenCode/ZCode 写入原生模态数组；图片开关只改变 image，保留其他类型与已有顺序。客户端不接受的字段在预览中列明。
3. **重配重置模型规格。** Pi、Zed、VS Code、WorkBuddy 会把已有窗口与输出重置成 128000/8192；Grok 会重置窗口。现在保留未修改的数值，校验合并后的输出与窗口；OpenCode、ZCode、MiniMax、OpenClaw、DSH 也校验保留值，Gemini 校验保留的思考预算。
4. **已有成本、工具及兼容设置被覆盖。** Pi 保留价格、compat；MiniMax 保留 options；Zed 保留并行工具、缓存和协议开关；Codex 保留原生 instructions、apply_patch、实验工具、推理摘要等目录字段。旧生成器写出的固定禁用值按精确旧值迁移，逐模型记录迁移版本，避免旧默认值盖住原生模板，也不反复覆盖用户的新选择。
5. **Codex 目录限制没有完整传递。** 增加可用推理档位列表、max/ultra 和显式并行工具设置；同时更新 context_window / max_context_window，避免保留的窗口被目录旧上限截断。默认档位必须属于显式列表。重配保留显示名称与原有档位说明。
6. **Codex 未复用已存在的精确模型定义。** 现在优先使用当前目录中的同 ID 条目，再从原先引用的目录或本机模型缓存读取完全相同 ID 的模板；不把其他模型的身份提示和工具能力套给未知别名。无模板时使用保守 Responses 配置。
7. **OpenCode V2 被 V1 配置遮蔽。** 识别已有 `providers` 或安装版本 2+，更新 V2 `package/settings/capabilities`；不继续把修改写到被忽略的 V1 `provider`。保留 modelID、variants、headers、body、compatibility、cost 和自定义 package。V1 reasoning 布尔值没有直接对应的 V2 字段，明确提示并保留原生 variants。
8. **Hermes 服务商运行时字段缺失。** 新建写 CC Switch 使用的 `custom_providers` 列表；兼容旧 OneKey 的 v12 `providers` 字典。补单数 `model`，并让服务商 name 与选中的 provider ID 一致，保留其他模型与运行参数。
9. **思考档位映射缺少配置链路。** 增加 Pi / WorkBuddy 模型映射，区分 null（不支持）与缺省（客户端默认）。WorkBuddy 同步生成 supportedEfforts/defaultEffort/canDisableThinking；Pi 增加 max 档位。
10. **Claude 配置重配丢失。** Desktop 保留模型对象中的 1M、推理档位、显示名和其他模型选项；Code 保留已有子代理选择，补 Fable 角色模型映射。Gemini 保留原显示名及既有思考参数。
11. **文件路径在 Agent 输入中失真。** Shell 单引号转义被误用于运行中的 Agent，带单引号文件名会改变。现在区分 Shell 参数与 Agent 文本引用。测试覆盖中文、空格、单双引号以及 txt/pdf/mp3/mp4/docx 原始字节。
12. **服务商路由互相覆盖。** 本地服务商原先共用固定 ID，同模型 ID 不能隔离地址与凭据。现在以本地服务商 ID 和协议生成稳定路由，各自保存 Codex 目录、Claude Desktop profile 和 DSH 凭据引用；已有平台 Key 流程保留 legacy ID。13 个可并存适配器用相同模型 ID 验证两家服务商及逐字恢复。WorkBuddy 对同 ID 冲突仍明确拒绝，避免覆盖。
13. **其他一致性问题。** 配置入口补齐模型 ID 的 `@`；Codex 更换密钥时去掉旧认证 header、保留其他 header；配置概览增加 OpenCode V2 与 Hermes 两种来源的模型发现。

## 16 个客户端逐项结论

| 客户端 | 输入及文件路径 | 其他配置与重配检查 |
| --- | --- | --- |
| Claude Code | 原生能力；不伪造文件/视觉开关 | Messages 鉴权、角色模型、Fable、输出、推理、子代理与恢复 |
| Claude Desktop | 网关原生模型能力 | 3P profile、凭据、1M、推理、显示名及其他模型保留 |
| Codex | 目录仅 text/image；本地文件由客户端工具读取 | Responses、活动 legacy profile、上下文与目录上限、压缩、审查、档位及工具能力 |
| Gemini CLI | Google 原生输入能力 | 原生 models 分页、认证、输出、thinkingBudget、模型配置合并 |
| Grok Build | 原生 Responses；不增加未经核实的文件开关 | 模型路由、鉴权与已有上下文保留 |
| OpenCode | V1 modalities；V2 capabilities；text/image/pdf/audio/video 声明 | 新旧格式、SDK/package、limit、工具与推理配置保留 |
| OpenClaw | 原生 text/image 投影 | 模型规格、reasoning、默认思考、子代理、其他模型及成本原样保留 |
| Pi | 原生 text/image 投影 | API、规格、价格、compat、思考档位与映射保留 |
| MiniMax | capabilities.support_image | 自定义 provider、limit、options 与其他模型保留 |
| DSH CLI | Cordis 模型 input | 指定 CLI profile、凭据引用、其他补丁与模型保留 |
| DSH Desktop | 同上，desktop profile | 不把 CLI profile 与桌面 profile 混写 |
| Zed | capabilities.images；文件由客户端处理 | 钥匙串、规格、工具、并行、缓存与其他模型保留 |
| VS Code | vision；文件由编辑器处理 | 模型定义、规格、工具、推理；Key 仍须写客户端 SecretStorage |
| ZCode | modalities.input/output | 迁移并合并 limit，保留其他模态、模型与选项 |
| WorkBuddy | supportsImages；文件由客户端处理 | 规格、工具、推理、档位映射；注册模型不冒充已选模型 |
| Hermes | supports_vision；关闭时按 CC Switch 删除覆盖 | custom_providers / providers、provider ID、model、models 与推理 |

## 文件能力的准确边界

- CC Switch 的 Codex / OpenClaw / Pi 元数据投影只接受文本和图片。没有统一可写的 `supportsFiles` 开关。
- 普通代码、文本、Office 或 PDF 文件可以通过本地路径交给 Agent，由客户端的读取工具处理；这不同于把 PDF、音视频作为模型原生输入上传。
- OneKey 内置终端的附件机制发送本地路径，不会自动把每种格式转成模型 API 附件。界面现明确说明。已保存文件会保留到客户端读取；发送后不提前删除文件。
- OpenCode / ZCode 可以声明更完整的模态；声明本身不能让纯文本模型获得识别能力。
- 路径附件每次最多 16 个；粘贴字节最多 20 MiB，普通本地文件路径不以此限制文件大小。文件实际可读性、解析器与远端能力仍由客户端决定。

## 验证证据

- 修复前新增 3 条回归均失败，分别复现模态丢失、规格缩水、元数据导入缺失。
- `npm test`：620 项，607 通过，13 跳过，0 失败。覆盖模态、映射、价格校验、13 客户端服务商隔离及 WorkBuddy 冲突保护。
- 公共 preview → apply → 文件回读 → 重配 → 逐字恢复覆盖全部现有客户端；图片 true / 缺省 / false 生命周期覆盖 12 个具有图片字段的适配器。
- `npm run build` 成功；Electron smoke test 成功。`scripts/test-provider-persistence.mjs` 另验证真实 UI 批量添加、完整进程重启、两个模型各自连接测试与配置预览。
- 文档生成命令仍受工作区缺少 `product-docs/pages` 阻塞，未把此项记为通过。
- `scripts/test-image-configuration.mjs`：真实本地 `/models` 服务、生产 Electron、真实 React 勾选导入、加密存储与进程重启，检查完整元数据（含同服务商显式价格）；Codex/OpenCode/Hermes 写入、回读、恢复和表单值通过。
- `scripts/verify-native-model-configs.mjs`：本机 Codex 0.169.0-alpha.11.1 实际加载目录，接受 1M 上限及 max/ultra 枚举，并生成真实 input_image；本机 OpenCode 1.14.30 实际解析 PDF/audio/video、工具及推理配置。全部使用隔离 HOME，不请求真实推理服务。
- OpenCode V2 使用原厂 schema、provider 实现和事务回归校验；本机没有 V2 可执行文件，因此没有宣称已完成 V2 实机验证。

## 仍存在的产品差异与未验证项

本次对齐的是现有客户端的配置完整性，不代表 OneKey 已复刻 CC Switch 全部产品功能。以下差异不能隐藏：

- CC Switch 的同地址预设 / models.dev 自动元数据补全体系尚未移植；现在保留服务商显式元数据与本机 Codex 精确模板，不给未知模型或中转价格作推断。
- CC Switch 的 Kimi、Antigravity、Oh My Pi、Copilot 专用适配器不在 OneKey 当前 16 个客户端范围内；OneKey 的 Zed、VS Code、ZCode、独立 DSH Desktop 也不能说与上游存在逐个同名适配器。
- OAuth/订阅账号、协议转换代理、故障转移、Stack 等属于不同功能，不能以模型配置修复宣称已实现。
- CLI 启动参数、进程环境、项目局部配置及独立 profile 文件仍可能覆盖全局配置；不自动修改未被当前配置流程选中的项目或 profile。
- 未请求真实服务商执行图片、PDF、音视频、工具或付费推理；没有把“配置被解析”报告成“远端请求成功”。
- 已修复源码与构建产物；没有替换用户的安装包。已有错误配置需要通过修复后的 OneKey 重新配置，才会迁移。
