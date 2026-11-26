# Windows 客户端识别修复

## 问题与处理

桌面应用此前先按 PATH 中的同名命令判断安装。遗留 code.cmd、workbuddy.cmd 等脚本即使已经无法打开客户端，仍会令扫描报告已安装。固定路径和卸载注册表也不足以覆盖自定义位置、当前用户的 MSIX/商店应用和开始菜单安装入口。窗口返回前台时没有刷新安装状态。

本次调整：

- 桌面客户端根据真实 GUI 可执行文件确认安装，不执行遗留命令脚本。
- 每次扫描重新采集卸载注册表、App Paths、开始菜单/桌面快捷方式和当前用户注册的 Appx 清单。所有记录只提供候选路径，必须进一步通过文件检查。
- 支持注册表路径中的环境变量、引号、图标索引和 Squirrel 的 app-version 目录；PowerShell 失败时仍使用默认目录和 PATH 中的实际程序。
- 已知 npm 脚本验证其 node_modules 入口；One Key 托管脚本递归核验 call 目标。失效候选不会阻止查找其他安装。未知第三方 CLI 包装脚本仍按原规则识别。
- Codex 的桌面程序与 CLI 分别识别，安装其中一个或同时安装时提供相应启动方式。
- 窗口返回前台或重新可见时扫描，合并同时发起的扫描请求。

配置目录和注册表项都不单独构成安装证据。未注册、无快捷方式且未进入 PATH 的任意便携目录没有可靠的自动发现入口；不遍历整块磁盘。

## 验证

本地执行 `npm test`、`npm run build` 和 `node --test electron/windows-detection.test.cjs electron/agent-launcher.test.cjs`。

回归场景包括固定/自定义安装位置、Squirrel、中文路径、注册表路径展开、App Paths/快捷方式/商店目标、无效记录、残留 npm/托管包装脚本、同进程安装与卸载状态变化、PowerShell 不可用，以及 Codex 桌面版/CLI 的独立识别与桌面启动。

当前开发环境为 macOS，Windows 数据源通过注入采集结果验证。测试中的 Windows 原生 PowerShell 检查在 Windows 自动启用，在其他系统跳过。Windows 真机验收命令：

```powershell
node --test electron/windows-detection.test.cjs electron/agent-launcher.test.cjs
```

真机还需确认：用户安装和系统安装、自定义位置、商店安装；退出 One Key 后安装再启动；One Key 保持打开时外部安装/卸载后返回窗口；卸载后保留配置、快捷方式或注册表残留；Codex 仅桌面版、仅 CLI 和两者并存。

## ChatGPT 命名的 Codex 桌面入口补充

Windows 的 Codex 桌面候选增加 ChatGPT 安装目录和 ChatGPT.exe（包含 app 子目录和 Squirrel 版本目录），注册表、App Paths、快捷方式、Appx 包名的采集过滤条件同步增加 ChatGPT，继续保留 Codex.exe 兼容。CLI 仍单独识别，桌面版卸载后保留 CLI 时仅提供 CLI 启动方式。

macOS 本机 `/Applications/ChatGPT.app` 的 CFBundleIdentifier 是 `com.openai.codex`，CFBundleExecutable 是 `ChatGPT`。按该标识识别 Codex；同名但标识为 `com.openai.chat` 的另一应用不能仅凭名字充当 Codex 桌面版。旧的 Codex.app 也需通过标识和可执行主程序检查，残留目录和已删除主程序的包不再构成安装证据。

内置 CLI 根据识别出的应用包位置查找，支持用户 Applications 目录及改名安装，不再写死系统 Applications 路径。“手动更新”窗口的“打开客户端”在存在桌面入口时显式选择桌面目标，避免双安装时只返回选项而未打开程序。

本机已通过实际检测服务和启动器调用系统 open 打开 ChatGPT.app，并确认对应主程序进程存在。Windows ChatGPT 命名安装仍使用模拟文件和采集记录回归验证，原生验收待 Windows 环境执行。
