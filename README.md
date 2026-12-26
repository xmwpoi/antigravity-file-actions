# Antigravity File Actions · 会话文件增强

**文件在哪？看蓝色。** 在 Antigravity 会话里找到本地文件，右键就能复制路径、另存为，或直接定位到资源管理器。

[下载 Windows 版 v1.0.5](https://github.com/xmwpoi/antigravity-file-actions/releases/download/v1.0.5/Antigravity-File-Actions-v1.0.5-Windows.zip) · [安装](#安装) · [回滚](#回滚)

![浅色演示会话中的蓝色文件链接](docs/01-file-links.png)

## 适用范围

这是独立开发的 Windows 本机补丁，支持 Antigravity 桌面版 **2.43.1、2.41.2、2.35.1、2.35.0、2.34.0**。需要 Node.js 24。补丁仅处理会话中已有的本地文件链接，普通文字、网页地址和远程文件不在范围内。

安装脚本在本机为应用归档 `app.asar` 添加菜单与样式，安装前自动备份。下载包只含补丁源码、自检脚本和使用说明，无需下载别人的应用归档。它不附带汉化或其他插件。

## 右键文件名

![深色演示会话中的七项右键操作](docs/02-context-menu.png)

两张图使用示例会话，文件颜色和菜单条目来自插件代码。演示页模拟菜单外观，实际菜单由桌面客户端绘制。

- **打开文件** · 沿用 Antigravity 对这个文件的左键打开方式。
- **打开所在文件夹** · 用 Windows 资源管理器打开目录。
- **打开方式** · 弹出 Windows 应用选择器。
- **另存为** · 选择位置，保存一份文件副本。
- **复制路径** · 复制文件的 Windows 绝对路径。
- **复制文件内容** · 复制 8 MiB 以内的 UTF-8 或带 BOM 的 UTF-16 文本。
- **在 Windows 资源管理器中定位** · 打开目录并选中该文件。

## 安装

1. 在 Antigravity 的「关于」中确认版本在上面的支持列表中。在 PowerShell 中运行 `node --version`，确认已安装 **Node.js 24**。补丁脚本可离线运行。
2. 把 ZIP 解压到自己有写权限的目录，在解压目录打开 PowerShell。看到 `README.md` 和 `patch.cjs` 就说明所在目录正确。
3. 保存工作，从 Antigravity 的应用菜单选择「退出」。如果应用还在系统托盘，也从托盘菜单退出。
4. 用你自己的安装包构建补丁。默认安装路径是 `%LOCALAPPDATA%\Programs\antigravity\resources\app.asar`。

```powershell
node patch.cjs build
```

如果 Antigravity 装在其他位置，请用实际路径替换下方示例，再运行构建。

```powershell
node patch.cjs build "D:\Apps\Antigravity\resources\app.asar"
```

构建成功后，运行安装命令。

```powershell
node patch.cjs install
```

看到 `install:` 和 `Backup:` 后，重新打开 Antigravity。在一个有文件引用的会话里确认文件名变蓝，并右键查看菜单。

安装脚本会备份你自己的 `app.asar`，包括其中已有的本机增强。备份文件与 `app.asar` 位于同一目录。请保留解压目录里的 `build\manifest.json`，回滚时需要它。

## 回滚

完全退出 Antigravity，在原解压目录打开 PowerShell，运行以下命令，再重新打开应用。

```powershell
node patch.cjs rollback
```

## 常见情况

- **提示版本不匹配** · Antigravity 更新后可能覆盖补丁，支持列表之外的版本需要适配再装。
- **提示应用仍在运行** · 从菜单或系统托盘退出，等进程结束后重试 `node patch.cjs install`。
- **提示安装包已变化** · 脚本检查到当前文件与构建或安装时不一致，已经停止。若仍是受支持的版本且当前未装此补丁，可从当前安装包重新构建。
- **需要运行自检** · 在 Windows 解压目录运行 `node --test file-actions.test.cjs`。正常应有 6 项通过。
