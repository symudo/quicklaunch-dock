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
- **一键收藏当前网页 & 按需导入浏览器书签**：支持在网页边缘栏（自动感知 SPA 路由变化）或工具栏浮窗一键保存当前网页，也支持按需授权读取浏览器书签树，按文件夹筛选、搜索、去重并批量导入。
- **跨浏览器互通备份**：支持网格/列表切换、浅色/深色自动适配，一键导入/导出 JSON 配置。

## 权限说明

- **`storage`**（默认必选，Chrome / Edge / Firefox）：仅用于在浏览器本地保存快捷方式列表与插件设置。
- **`activeTab`**（默认零提示权限，Chrome / Edge / Firefox）：仅在用户主动点击浏览器工具栏浮窗时，读取当前活动标签页的标题与 `http`/`https` 网址以支持「一键保存当前页」与「填入当前页」，不会在安装或升级时弹出权限警告，也不会后台读取其他标签页。
- **`bookmarks`**（可选权限，Chrome / Edge / Firefox）：声明在 `optional_permissions` 中且默认关闭，不会在安装或升级时自动申请。仅当用户在独立管理页主动点击「授权并读取书签」时按需请求，用于一次性读取浏览器书签树并筛选导入 `http`/`https` 网页链接；拒绝授权不影响其他功能。
- **`favicon`**（可选权限，仅 Chrome / Edge）：声明在 `optional_permissions` 中且默认关闭，不会在安装或升级时自动申请。用户可在扩展设置页按需开启「自动显示网页图标」，授权后通过 Chromium MV3 本地缓存接口（`_favicon/`）为 `http` / `https` 网页快捷方式展示站点图标，不在 Content Script 中向第三方站点直连请求 `/favicon.ico`；同时在 `web_accessible_resources` 中启用了 `use_dynamic_url: true` 以防止外部网站通过固定扩展 ID 进行指纹探测。Firefox 版本不申请该权限，也不展示该开关，网页快捷方式默认显示首字徽章。
- **已知限制**：Chromium `_favicon/` 对从未访问过或没有站点图标的网页会返回 `200` 状态码及默认灰色地球占位图（`naturalWidth > 0`），不会触发 `onerror` 或 `0x0` 回退至彩色首字徽章；如需自定义展示，可在编辑快捷方式时切换为 Emoji 或图片图标。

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

## 云端构建与测试

本仓库配置了 GitHub Actions（`.github/workflows/build.yml`）：
- 每次 `push` 自动执行自动化测试并产出 Chrome/Edge 与 Firefox 双端安装包（Workflow Artifacts）。
- 推送 `v*` 版本标签（如 `git tag v1.0.0 && git push --tags`）会自动创建 GitHub Release 并附带双端 `.zip` 安装包。

本地如需运行测试或打包（需 Node.js 20+）：
```bash
node --test tests/*.test.mjs
node scripts/build.mjs
# 浏览器 E2E 测试（需先打包，并指定支持 --load-extension 的 Chromium / Chrome for Testing 可执行文件）
E2E_BROWSER_EXE=/path/to/chrome node tests/e2e-browser.mjs
```
