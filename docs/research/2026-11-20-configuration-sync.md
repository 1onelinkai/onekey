# 旧版本模型配置修复同步记录

日期：2026-11-20（Asia/Shanghai）。

目标：`/Users/pony/Desktop/onekey`。来源：`/Users/pony/Desktop/onekey v0.4.0`。

## 同步范围

移植图片能力、Codex 目录与旧错误配置迁移、完整模型元数据导入和存储、输入输出模态、工具与推理档位、价格与既有配置保留、各客户端原生配置格式、服务商路由隔离、预览脱敏及配置概览修复。通过现有主进程 IPC 与旧版 React 界面接入，保留旧版单模型添加流程。

目标版本没有内置终端及附件发送模块，因此原始审计中的终端路径引用修复在此版本没有对应入口。本次没有引入新版本的终端、SSH、技能管理、会话或卸载等功能。文件模态声明已按各客户端支持范围移植。

## 本目录验证

- `npm test`：415 项，402 通过，13 跳过，0 失败。
- `npm run build`：成功，已生成目标目录自己的 dist。
- Electron `--smoke-test`：隔离环境通过。
- `node scripts/test-image-configuration.mjs`：本地真实 /models → React 勾选 → 加密存储 → 完整进程重启；部分参数覆盖保留元数据；Codex/OpenCode/Hermes 配置写入、回读、恢复与图片/输入类型表单验证通过。
- `node scripts/verify-native-model-configs.mjs`：本机 Codex 实际接受目录、1M 上限、max/ultra 与 input_image；本机 OpenCode 实际接受 PDF/audio/video 与工具/推理字段。使用隔离 HOME，未请求真实服务商推理。

## 备份和证据

原文件备份：`/Users/pony/Desktop/onekey-configuration-backup-20261120-115033`。

变更文件及 SHA-256：`artifacts/configuration-audit/sync-manifest.json`。

验证汇总与日志路径：`artifacts/configuration-audit/sync-verification.json`。

原始完整审计记录保留为来源参考，其测试数量及内置终端行为不能当成本版本验证结果。未替换已安装应用或发布安装包；已经被旧版本写出的客户端错误配置，需要通过修复后的此目录程序重新配置才能迁移。
