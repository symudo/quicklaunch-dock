# QuickLaunch Dock

一款极简、零依赖的浏览器边缘快捷启动插件，原生兼容 **Chrome / Edge / Firefox（Manifest V3）**。
专为高频使用**自定义 URL 协议**（如 `vscode://`、`obsidian://`、`steam://`、`dingtalk://`、`weixin://` 等）快速跳转打开本地软件的场景设计。

## 核心特性

- **边缘常驻，悬停即出，全屏零打扰**：网页边缘极细半透明拉手（可上下拖拽定位、可切换左/右侧），鼠标移上自动平滑滑出小窗，离开自动收起；编辑表单/搜索时自动锁定不误关；**全屏播放视频自动隐藏**，支持按域名隐藏边缘栏。
- **键盘极速直达**：按 **`Alt + Q`** 呼出浮窗并自动聚焦搜索框，输入关键字按 **`Enter`** 直接秒开本地软件；支持网格/列表下**直接拖拽卡片排序**。
- **原页静默直连（默认，零新标签页）& 同源中转（自动返回原页）双模式可选**：
  - 默认在网页边缘点击自定义 URL 协议直接静默拉起本地软件，**绝不新开标签页，浏览器稳稳留在原网页**。
  - 若希望 Chrome/Edge 全网每种协议只勾选一次“始终允许”，可在设置中切换为「同源中转（自动返回）」，拉起软件后自动关闭中转页并精准切回原网页，绝不残留标签页。
- **支持 `.reg` 注册表文件拖放/选择一键批量导入**：完美兼容 [url-protocol-manager](https://github.com/symudo/url-protocol-manager) 与 Windows `regedit` 导出的 `.reg` 文件（UTF-16LE / UTF-8），自动提取自定义 URL 协议、匹配常见软件 Emoji 图标，支持在预览页直接修改名称与追加协议参数。
- **跨浏览器互通备份**：支持网格/列表切换、浅色/深色自动适配，一键导入/导出 JSON 配置。

## 安装方式

### Chrome / Edge

1. 前往本仓库 **Releases**（或 GitHub Actions 构建产物）下载 `quicklaunch-dock-chrome-edge.zip` 并解压（或直接克隆本仓库）。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择解压后的文件夹即可。

### Firefox

1. 下载云端构建产物 `quicklaunch-dock-firefox.zip`。
2. **临时测试**：打开 `about:debugging#/runtime/this-firefox` → 点击「临时载入附加组件」→ 选择解压目录中的 `manifest.json`。
3. **长期永久使用**：将 `quicklaunch-dock-firefox.zip` 上传至 [Mozilla Add-ons Developer Hub](https://addons.mozilla.org/developers/) 选择「自行分发（Self-distribution）」自动免费签名获取 `.xpi` 安装包。
4. 安装后在 Firefox 扩展管理 → 权限中开启「访问所有网站的数据」，即可在所有网页显示边缘悬浮拉手。

## 云端构建、发布与本地开发

本仓库配置了两条职责分离的 GitHub Actions 工作流：

- **CI 检查与构建**（`.github/workflows/build.yml`）：以只读权限在每次 `push` / `pull_request`（`main`、`master`）与手动触发时执行 Biome 严格代码检查、自动化测试、双端打包及 ZIP 校验，并上传双端安装包（Workflow Artifacts）。
- **版本发布**（`.github/workflows/release.yml`）：推送 `v*` 版本标签（如 `git tag v1.0.0 && git push --tags`）时自动执行测试打包，并在独立的发布作业中生成 `SHA256SUMS.txt` 校验文件与 SLSA 构建来源证明（Build Provenance），自动创建 GitHub Release。

本地开发与验证（需 Node.js 20+；扩展运行时保持零依赖，仅安装开发期检查工具）：

```bash
# 安装开发依赖（自动配置 simple-git-hooks 预提交钩子）
npm ci

# 严格执行 Biome Lint 与格式化检查（任何警告或错误均失败）
npm run check

# 自动格式化代码
npm run format

# 运行自动化测试
node --test tests/*.test.mjs

# 打包 Chrome/Edge 与 Firefox 双端 ZIP 安装包并校验完整性
node scripts/build.mjs
unzip -t dist/quicklaunch-dock-chrome-edge.zip
unzip -t dist/quicklaunch-dock-firefox.zip
```

更多贡献与本地/CI 对齐规范见 [`AGENTS.md`](./AGENTS.md)。
