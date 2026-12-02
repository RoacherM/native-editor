---
title: Aed 架构与模块契约
description: 基于 Native Shell (nsh 0.6.1) 的 macOS 原生多格式预览器、代码编辑器与内置 PTY 终端（Aed — Another Editor）架构、持久化契约与实测踩坑记录。
---

# Aed 架构与模块契约

## 术语与边界

Aed（Another Editor）是基于 `nsh 0.6.1`（纯 TSX `--template ts`）构建的轻量级 macOS 原生文件预览器、编辑器与终端工作区。

- **拥有边界**：
  - 工作区目录扫描（深度 ≤ 4，单目录上限 200 项，先去掉忽略项再截断；读不了的目录、超深目录与被截断的目录在文件树里各有一行说明，不显示成空目录）、Git 变更状态解析（`git status --porcelain=v1 -z -uall`）与单文件 Diff 预览。
  - 10 类文件路由与渲染：`code`、`markdown`、`mermaid`、`html`、`table`（CSV/TSV/JSONL）、`diff`、`image`（PNG/JPG/GIF/WebP/AVIF/SVG）、`video`、`audio`、`quicklook`（PDF）、`binary`（4 KB Hex + ASCII）。
  - 内置多标签真 TTY 终端（xterm.js 6.0.0 跑在 WebView 里，`python3` `pty.fork()` 帧协议桥接）与本机 Ghostty 字体/Shell 自动探测。
  - 一个进程里的多个窗口（`<Window>` / `Window.open`）、Finder 与「打开方式」打开文件（`nsh.json` `fileTypes` + `Application.on("openFiles")`）、`aed://open` 链接带行列打开（`schemes` + `UrlScheme`，命令行 `scripts/aed`）、退出与关窗前的未保存确认（`quitRequest` / `closePress`），见「窗口与外部打开」。可选的 UTI 默认处理程序注册（`set_default_handlers.m`）。
- **不拥有边界**：不做插件市场/扩展宿主，不做 LSP 语言服务器客户端，不自带网络后端服务。

### 进程权限白名单（`nsh.json` `capabilities.process.execute`）

只放 app 自己 `process.run` / `process.spawn` 的 4 个二进制（`git` 跑之前先关掉文件夹自己 `.git/config` 里写的命令，见下）：`git`（状态与 diff）、`python3`（PTY 桥；读大文件开头的字节，见「文件大小上限」）、`sips`（PDF 预览图）、`osascript`（选目录）。终端里的 Shell 由 `python3` 的 `execvp` 拉起，不经过 nsh 的白名单，所以不需要列 `zsh` / `bash` / `sh`。新增一个 `process.run` 调用时，同时改这个列表和 `App.test.tsx` 里的最小权限断言。

### 文件夹自己的 git 命令（I-023）

打开的文件夹可能来自任何地方，它的 `.git/config` 能让 `git status` 跑 `core.fsmonitor` 钩子或 `filter.<名>.clean`，让 `git diff` 跑 `diff.<名>.textconv` / 外部 diff。Aed 每次跑 git（含 `rev-parse` 取分支）前先读这个文件夹带来的配置（`git config --show-scope --includes -z --name-only --get-regexp`，只读不执行；`--includes` 跟随 `.git/config` 里的 `include.path` / `includeIf`，被包含的文件算 `local`；`extensions.worktreeConfig` 打开时 `config.worktree` 是 `worktree`，两种 scope 都算这个文件夹的，`global` / `system` 不算），把这些键用 `-c` 换成无害值（`core.fsmonitor=false`、`…=cat`、`process=` 空），diff 再加 `--no-ext-diff`（`src/workspace.ts` `runGit` / `gitOverridesFor`）。用户自己全局配置里的命令（Git LFS 的 filter）不动，所以 LFS 仓库照常。没有用 `--attr-source`：macOS 14 + Xcode 15 自带的 git 2.39 不支持，而且会让 LFS 文件全显示为已改。键名里有 `=` 或换行（`[filter "a=b"]`）时 `-c` 会在第一个 `=` 处切错，盖不住，这个文件夹就不跑 git（`repoCommandKeys` 返回 `null`，文件树照常、没有 git 徽章）。`App.test.tsx` › a folder's git config cannot make Aed run its commands 用一个配了这四种命令的仓库锁住；git config the folder pulls in by include.path or keeps per worktree runs nothing either 锁住包含文件与 worktree 配置（第 6 条独立审查发现，2026-11-29）。

git 跑不成（没装、超时、`runGit` 拒绝这个文件夹）和「没有改动」分开：`process.run` 只在启动失败、超时时 reject，非零退出照常 resolve（不是仓库时 `git status` 输出为空，就是空 Map）；真失败时 `readGitStatus` / `readGitBranch` 返回 `null` 并 `console.warn`，磁盘检查与重扫（`scanWorkspace(root, shown)`）都保留当前显示的同一文件夹的分支与徽章，新文件夹从空开始；`getFileDiffPatch` 直接抛错，Tab 显示 `open-error-banner` 而不是空 diff（`App.test.tsx` › a git status that fails keeps the Changed list it had, not an empty one）。

`python3`（PTY 桥、读大文件开头）一律带 `-I`：不带时 `-c` 把当前目录放进 `sys.path[0]`，终端在打开的文件夹里启动，文件夹里的 `base64.py` 等会被桥 `import` 执行（`App.test.tsx` › python3 never imports a module from the folder the terminal starts in）。

### 网络与网页权限（`nsh.json` `capabilities.network` / `webview`，I-018）

两项都是 `{ "hosts": [] }`：App 不联网，也不显示任何远程网页。依据（`nsh 0.4.0` 文档「Sandbox and capabilities」与 `nsh-core` `access.rs`，`nsh 0.6.1` 下用整套 `nsh test --trace` 重新核对没有任何 `is not granted` 拒绝；状态栏那条与 Aed 无关，见踩坑 16）：

- `webview.hosts` 只管 WebView 的 `src` 与顶层跳转。`"webview": { "hosts": [] }` 仍允许 `html` 内联页面与 `about:blank`，所以 Markdown 预览、Mermaid 离屏渲染器和以后的本地 HTML 终端 WebView（xterm.js）都不受影响；去掉整个 `webview` 键才会让 `html` 也被拒。页面自己的子资源（脚本、图片、XHR）不归它管，由各页面的 CSP 管。
- `network.hosts` 管 `fetch`、WebSocket、远程图片与视频源。`<Image>` 的 `blob:` URL 在进核心前已换成 `data:` 源（trace 里是 `data:image/png;nsh-key=…`），`<Video src={绝对路径}>` 不含 `://`，两者都按「app 自己的文件」放行（`allows_media`）。App 里没有 `fetch` / `WebSocket` / `net`。
- 需要联网的新功能（例如远程图片预览）要在这里写明原因，再把具体主机加进 `network.hosts`，不要再写 `*`。

### 持久化标识与 IPC 契约（不可随意改名）

| 类别 | 标识符 / 路径 | 用途与新旧兼容约定 |
|---|---|---|
| Bundle ID | `dev.byronwayne.aed` | `nsh.json` 与 `scripts/set_default_handlers.m` 共用；改名会导致 LaunchServices 默认打开关联失效 |
| `Storage` 键 | `aed.fontFamily` | 用户字体名；未设置时依次回退旧键 `native-editor.fontFamily`、Ghostty 配置或 `Menlo`（每台 Mac 都有；之前的默认 `JetBrainsMono Nerd Font Mono` 没装时会退回比例字体，2026-11-28 改） |
| `Storage` 键 | `aed.fontSize` | 字号（`9`–`28` 整数字符串）；未设置时回退旧键 `native-editor.fontSize`，非法值回退 Ghostty 字号或 `13` |
| `Storage` 键 | `aed.theme` | 主题 ID（`macos` 跟随系统外观，加 8 套固定主题，默认 `macos`）；未设置时回退旧键 `native-editor.theme`，未知 ID 回退 `macos`。Ghostty 的 `theme` 不再决定 App 主题（它是终端配色）。|
| `Storage` 键 | `aed.themeVersion` | `"2"`：macOS 外观（I-022）之后的版本。没有它时，启动一次性删掉之前保存的主题（`aed.theme`），切到 `macos`，再写入 `"2"`；之后用户选的主题照常保存。旧版本不读这个键 |
| `Storage` 键 | `aed.shell` | 默认 Shell 绝对路径（如 `/bin/zsh`）；未设置时回退旧键 `native-editor.shell` |
| `Storage` 键 | `aed.recentWorkspaces` | JSON 字符串数组（最多保留最近 5 个显式打开的非 `/` 工作区目录，单独打开外部文件不写入）；未设置时回退旧键 `native-editor.recentWorkspaces`，解析失败回退 `[]`。所有窗口共用一份（`src/preferences.ts`）：先读入已存列表，之后的记录（启动目录、切换目录）都排在读取之后（`rememberWorkspace`），不会用空列表覆盖它（I-017） |
| Host 参数 | `host.params.workspaceRoot` | 第一个窗口的初始工作区目录（`launchFromHostParams`），供测试与嵌入宿主用；未设置时为 `""`（展示 `WelcomePanel` 开屏页并列出 `Recent` 供点击打开，绝不自动进入旧工作区或扫 `$HOME`、`/`）。打包的 Aed 没有宿主参数。`AED_ROOT` / `NATIVE_EDITOR_ROOT` 环境变量随 `launcher.c` 一起删除（只有它设置过），`nsh.json` `process.env` 白名单不再含 `AED_*` |
| Host 参数 | `host.params.openFile` | 第一个窗口启动时以无文件树（`workspaceRoot = ""`）方式打开的文件引用，可带 `:line(:col)` / `#L` 后缀，由 `resolveExternalFileReference()` 先按原样找文件，找不到才剥后缀并跳到该行（不写入 Recent）。`AED_OPEN_FILE` / `NATIVE_EDITOR_OPEN_FILE` 同上删除 |
| Host 参数（仅测试） | `host.params.terminalHome` | 终端 Shell 的 `HOME`（`HISTFILE` 为其下 `.zsh_history`，并去掉 `ZDOTDIR`），让测试命令不写进用户的 Shell 历史、不跑用户的启动文件（I-021）。PTY 桥第 7 个参数传入，桥先把它建成 0700 目录；是符号链接或不属于当前用户时桥报错退出、不起 Shell。打包的 Aed 没有宿主参数，Shell 用用户自己的 `HOME`。`App.test.tsx` 的 `open` 包装给每个测试 App 加上 `/tmp/aed-e2e-home-<run>` |
| URL scheme | `aed://open?ref=<引用>&ref=…` | 外部带行列打开文件的唯一入口（`nsh.json` `schemes: ["aed"]`，`UrlScheme.on("open")` → `parseOpenLink`）。`ref` 是 URL 编码的绝对路径或 `file://` URL，可带 `:line(:col)` / `#L`；相对路径、没有绝对路径的 `file://a.ts`、其它 host / path / scheme、以及超过 32 个 `ref`（`MAX_LINK_REFS`，`scripts/aed` 每 32 个文件发一个链接）的链接一律不认。一个链接里的文件作为同一批打开（同一窗口的多个 Tab）。只读普通文件：设备（`/dev/zero` 读不完）、FIFO（读时卡住）与文件夹在点击打开时都显示 `not a regular file`，不读也不当文件夹打开；只有拖进窗口的文件夹才成为该窗口的文件夹（I-024）。**链接不打开文件夹**：任何网页或程序都能发 `aed://`，而打开文件夹会在那里跑 `git status`（仓库配置可让 git 执行命令），所以文件夹只走 Finder / `open -a Aed`。写入方：`scripts/aed`。改格式要同时改两边 |
| 每用户缓存目录 | `~/Library/Caches/dev.byronwayne.aed/` | Aed 自己的临时文件都放这里（`aedCacheDir()`）。App 侧 `fs/promises` 没有 `mode` / `chmod`，只在其下 `mkdir` 出 `ql/`，靠 `~/Library` 本身是 `0700`。WebKit 也把 Aed 的网页缓存放在同一目录的 `WebKit/` 下，两者互不干扰。I-018 的原生写入方（`aed_paths.h` 的 `O_NOFOLLOW` 校验）已随 Finder 队列删除 |
| 旧 Finder 队列 | `<缓存目录>/open-<pid>/` | 已废弃：`launcher` / `finder_bridge.m` 删除后没有写入方，App 也不再读。升级后可能留下空目录或少量 `<seq>.path`，内容只是路径，不影响新版本，可以手动删除 |
| QuickLook 临时图 | `<缓存目录>/ql/<随机 UUID>.png` | `generateQuickLookUrl()` 让 `sips` 把 PDF 首页写成 PNG，读进内存转成 `blob:` URL 后立即删除 PNG（`sips` 失败也删）。内存里每个文件只留最新版本（`mtimeMs:size`）的 URL，新版本生成后 `revokeObjectURL` 旧的 |
| Mermaid bundle | 无磁盘缓存 | `loadMermaidBundleJs()` 每个进程直接从 VS Code / Cursor / Antigravity 扩展目录提取一次，结果只缓存在内存（没找到不缓存，下次渲染器启动再找） |
| 宿主事件（仅测试） | `aed.terminal.page` | `TerminalPane` 的测试通道：数据是一条终端页面消息（同 `window.nsh.postMessage` 的 JSON 对象，`tab` 缺省为当前 Tab），按页面发来的同一条路径校验和处理；第一次收到时打开纯文本镜像 `id:terminal-mirror`（最新 14 行）。打包宿主不发送；与 `aed.preview.eval` 同级。I-019 新增，无旧版本兼容问题 |
| 宿主 post（仅测试） | `aed.quitting` | App 确定退出时（`quitNow`）先 `host.post("aed.quitting")` 再 `Application.quit()`。打包的 Aed 没有嵌入宿主，post 直接丢弃；无头 `nsh test`（0.6.1）不执行 `Application.quit()`，测试用 `app.host.posts()` 读这条判断「已退出」（踩坑 16） |

**旧 `/tmp` 路径（I-018 起废弃）**：`/tmp/aed-open.queue`、`/tmp/aed-ql/`、`/tmp/aed-mermaid/` 不再读也不再写。`/tmp` 所有人可写，其他本机用户可以预先放好符号链接或伪造内容，所以 Aed 也不去删除它们（删除本身会跟随别人放的链接）。升级后旧文件留在原处，用户可以手动 `rm`。新旧版本同时运行时互不影响：旧版本仍读写 `/tmp`，新版本只用每用户缓存目录。

---

## 结构与数据流

窗口的分区、尺寸与各部分的样子见「界面设计语言（macOS）」的「窗口结构」。数据流：系统（Finder / `aed://`）→ `App.tsx`（`src/app/shell.ts`）→ 某个 `EditorWindow`（`src/editor/`）→ `src/workspace.ts`（磁盘、git）与 `src/classify.ts`（类型）→ `PreviewPane` / `TerminalPane` / `Sidebar` 画出来；控件都来自 `src/ui/`。

### 模块职责表

| 文件 | 核心导出 | 职责边界 |
|---|---|---|
| `App.tsx` | `App` (mount root) | 只剩 App 根：第一个窗口、`Window.open` 开新窗口 / 设置窗口 / 组件陈列、`quitRequest` / `openFiles` / `aed://` 的接线 |
| `src/app/shell.ts` | `setupApplicationMenu`, `bindAppShortcuts`, `openFromOutside`, `quitNow`, `EDITOR_WINDOW_OPTIONS` | 全 App 共用的菜单栏与快捷键（作用于当前窗口）、外部打开分发、退出 |
| `src/editor/EditorWindow.tsx` | `EditorWindow` | 一个窗口：工作区、Tab、终端的信号与布局（侧栏材质、工具栏、标签、编辑区、终端、状态栏），未保存确认（系统 `ask()`）、关窗、窗口标题 |
| `src/editor/EditorChrome.tsx` | `EditorToolbar`, `TabBar`, `StatusBar`, `DiskConflictBanner`, `ErrorNotice`, `FileNoticeBanner`, `EmptyEditorPanel`, `describeActiveFile`, `hasRichPreview` | 编辑窗口的外框各部分，全部由 `src/ui` 组成 |
| `src/editor/files.ts` | `fetchOrReuseLoadedFile`, `createTabOpener`, `updateFileModeInMap`, `checkTabAgainstDisk`, `createWorkspaceDiskCheck`, `followRenames`, `saveCopyAs`, `saveFileInMap`, … | 一个窗口的打开文件与磁盘一致性（状态机 #3 #4 #14）：协调标签页异步打开（`createTabOpener`）、异步模式切换（`updateFileModeInMap`）、安全 `Save As…`（先写盘成功再迁移路径并去重）、并发输入保留与外部改名跟随 |
| `src/editor/commands.ts`、`src/editor/fileIcon.ts` | `BUILT_IN_COMMANDS`, `COMMAND_HANDLERS`, `createAppActions`；`iconForFileName` | 命令面板的命令；文件用哪个图标 |
| `src/screens/Welcome.tsx`、`Settings.tsx`、`Gallery.tsx` | `WelcomePanel`, `SettingsWindow`, `GalleryWindow` | 欢迎页、设置窗口、`ui` 组件陈列 |
| `src/ui/` | 见「界面设计语言（macOS）」组件库 | Aed 的 token、动效、文字刻度与全部样式化控件；功能代码只从这里取控件 |
| `src/windows.ts` | `registerWindow`, `activeWindow`, `noteWindowFocus`, `editorWindows`, `nextWindowId`, `planExternalOpen`, `createQuit`, `batchArrivals`, `queueRuns`, `AppActions`, `WindowLaunch` | 打开的窗口登记表；菜单与快捷键作用于哪个窗口；外部打开的一批文件 / 文件夹去哪个窗口（纯函数）、怎么成批、一次一个；退出前逐个窗口问未保存。见「窗口与外部打开」 |
| `src/preferences.ts` | `fontFamily`, `fontSize`, `themeId`, `activeTheme`, `defaultShell`, `availableShells`, `recentWorkspaces` 及其 setter、`rememberWorkspace`, `loadPreferences`, `parseRecentWorkspaces` | 所有窗口共用的偏好（`Storage` `aed.*` 键）：信号只归本模块，窗口读 accessor、经 setter 改，一个窗口换主题所有窗口跟着变；`loadPreferences` 整个 App 只读一次 |
| `src/session.ts` | `WINDOW_TRANSITIONS`, `deriveWindowMode`, `deriveEditorSurface`, `planWorkspaceIntent`, `externalOpenKeepsTree`, `decideGuard`, `unsavedQuestion`, `nextActiveAfterClose`, `canToggleSidebar`, `serialize`, `latestScans`, `createTabActivationTracker`, `createModeTracker` | 窗口会话状态机的纯规则（无 I/O）：窗口模式、编辑区显示内容、工作区打开/关闭计划、外部文件是否保留文件树、未保存确认框（含按动作区分的问句）与关 Tab 后的激活项；`serialize` 让异步任务不重叠、`createTabActivationTracker` 判定慢打开归前景/后台/过期会话、`createModeTracker` 保证按文件只认最新模式切换。见「状态机清单」 |
| `src/saving.ts` | `saveInStore`, `runGuardedSave`, `settleSavedCopy`, `describeFailure` | 一个 Tab 的保存与守卫规则，store 与写盘函数由 App 传入（可无 I/O 测试）：只存脏且可保存的副本、写入期间的输入不丢、关掉的 Tab 不写回、失败记在副本上不抛错；`runGuardedSave` 在保存期间仍有未保存改动或范围内出现新脏 Tab 时中止关闭/切换/退出并切回对应 Tab。见「状态机清单」#4 |
| `src/classify.ts` | `classifyFile`, `parseTableData`, `formatHexDump`, `probeImageDimensions`, `generateQuickLookUrl`, `createBlobUrl` | 纯文件类型判定（扩展名 + 前 4 KB `\0` 探测）、CSV/TSV/JSONL 解析、4 KB 十六进制格式化、PNG/GIF/SVG 尺寸探测、PDF `sips` 缩略图生成 |
| `src/workspace.ts` | `launchFromHostParams`, `parseOpenLink`, `aedCacheDir`, `externalFileCandidates`, `resolveExternalFileReference`, `normalizeExternalFilePath`, `scanWorkspace`, `loadFile`, `getPreloadedFile`, `warmWorkspaceFiles`, `readDiskStamp`, `isBehindDisk`, `hasChangedOnDisk`, `reloadFromDisk`, `reloadIfChangedOnDisk`, `saveFileText`, `getFileDiffPatch`, `pickWorkspaceFolder`, `isDirectoryPath` | 第一个窗口的宿主参数、`aed://open` 链接解析、工作区并发文件树与 Git 状态扫描、小文件后台预热缓存（`≤ 256 KB`）、外部文件引用解析（先按原样找文件，找不到才剥 `:line:col` / `#L` 并带上行列；`file://[localhost]` 百分号解码）、目录与普通文件区分、文件按需加载（音视频只 `stat` 不全量读入内存）、保存回写、`osascript` 选目录 |
| `src/PreviewPane.tsx` | `PreviewPane`, `formatMediaMeta`, `withPreviewCsp` | 各 `FileKind` 的视图切换（`preview` / `source` / `diff`）、外部打开带行列时移动光标（`reveal`）、`.html` 预览加 CSP 并关闭页面 JS、代码编辑器内联查找与替换栏（`FindBar`：`⌘F` / `⌥⌘F`）、表格排序、图片缩放（`25%`–`400%`）与棋盘格背景切换 |
| `src/find.ts` | `toEditorSearch`, `describeFindStatus`, `canReplaceInFile`, `shouldAdvanceBeforeReplace`, `DEFAULT_FIND_OPTIONS`, `EMPTY_SEARCH_RESULT`, `FindRequest` | 单文件查找与替换的纯规则（无 I/O）：构造 `EditorSearch`、格式化计数与正则报错（`1 of N` / `10,000+` / `No results` / `Invalid regex`）、只读文件禁替换判定与首次替换前步进判定 |
| `src/mermaid.tsx` | `MermaidRendererHost`, `MermaidDiagramBlock`, `detectMermaidKind`, `preprocessMermaidCode`, `requestMermaidRender`, `loadMermaidBundleJs`, `buildMermaidConfig`, `rememberRender` | 按需延迟初始化的隐藏离屏 `WebView`（1280×900）运行 Mermaid 布局、将 `<foreignObject>` 内联为原生 SVG `<text>` 并光栅化为 2x Retina PNG `blob:` URL；`buildMermaidConfig` 是两条 Mermaid 渲染路径共用的主题配置工厂。每个窗口挂一个 `MermaidRendererHost`，只有最早的那个挂 WebView；它的窗口关掉时下一个接手，旧 WebView 的在途任务回到队首 |
| `src/markdownPage.ts` | `buildPreviewShellHtml`, `buildPreviewThemeCss`, `classifyPreviewLink`, `resolvePreviewImagePath`, `imageMimeForPath`, `parsePreviewMessage`, `handlePreviewMessage`, `isExternalOrHashUrl`, `resolveRelativeLink` | Markdown 预览的纯协议/路径/主题逻辑（无 I/O）：严格 CSP 壳页、主题化阅读排版与 TOC CSS、链接与图片路径安全分类、页面上行消息校验与路由 |
| `src/MarkdownPreview.tsx` | `MarkdownPreview` | Markdown WebView 的 I/O 外壳：注入运行时与 `render`/`setTheme`/`setImages` 载荷、图片按 `classify` MIME 读为 `data:`（≤20 MB）、`openUrl`/已解析路径回传、进程内滚动记忆、测试调试通道 |
| `vendor/markdown/` | `entry.mjs`, `page.mjs`, `build.mjs`, `package.json`, `bun.lock`, `THIRD_PARTY_NOTICES.txt` | 固定版本的第三方运行时源码（markdown-it 插件组 + KaTeX + hljs + github-markdown-css + DOMPurify），仅由 `scripts/build-markdown-vendor.sh` 构建为 `src/markdownVendor.generated.ts` |
| `src/Sidebar.tsx` | `Sidebar`, `CommandPalette` | 侧栏（文件夹名、All / Changed、`FileTree` 与系统右键菜单）与命令菜单（Quick Open ⌘P、命令面板 ⇧⌘P） |
| `src/TerminalPane.tsx` | `TerminalPane`, `discoverTerminalEnvironment`, `parseGhosttyConfig`, `createInputGate`, `shouldFollowCwd` | 终端的 I/O 外壳：每个 Tab 一个 PTY 桥进程、xterm WebView 的注入与页面消息路由、回放缓冲、焦点期间的 ⌘K/⌘F 绑定、Shell 切换规则、测试通道 `aed.terminal.page`、本机 Shell 与 Ghostty 配置探测 |
| `src/terminalPage.ts` | `PTY_BRIDGE_PY`, `encodeInputFrame`, `encodeResizeFrame`, `parseBridgeLine`, `createLineSplitter`, `createUtf8Stream`, `parseTerminalPageMessage`, `isTerminalReport`, `buildTerminalShellHtml`, `pageCall`, `buildXtermTheme`, `buildTerminalOptions`, `createOutputHistory`, `createTextMirror` | 终端的纯协议（无 I/O）：PTY 桥 Python 源码与行帧编解码、页面上行消息校验、终端应答识别、严格 CSP 壳页、主题到 xterm `ITheme`（16 色 ANSI）映射、回放缓冲、测试用纯文本镜像 |
| `vendor/xterm/` | `page.mjs`, `build.mjs`, `package.json`, `bun.lock`, `THIRD_PARTY_NOTICES.txt` | 固定版本的 `@xterm/xterm` 6.0.0 与 `addon-fit` 0.11.0 / `addon-web-links` 0.12.0 / `addon-unicode11` 0.9.0，加页面运行时 `window.__aedTerm`；仅由 `scripts/build-xterm-vendor.sh` 构建为 `src/xtermVendor.generated.ts` |
| `src/themes.ts` | `EDITOR_THEMES`, `MACOS_THEMES`, `THEME_CHOICES`, `getThemeById`, `computeSyntaxDecorations`, `buildEditorThemeStyles` | 主题数据：系统主题 `macos`（浅 / 深）与 8 套固定主题（Industrial Paper / Carbon、Kanagawa Dragon、Tokyo Night、Catppuccin Mocha、One Dark、Rose Pine、GitHub Light），及带 LRU 缓存的预编译正则语法高亮装饰器（类名是 `text-syntax-*` token） |

---

## 状态机清单

Aed 的行为由下面 14 个状态机决定（#8 是多窗口后新的外部打开分发，原 Finder 队列已删除）。「显式」表示状态与转移写在一处并有测试；「隐式」表示状态散在信号或模块变量里。改其中任何一个时，先改这张表。

### 窗口会话（显式，`src/session.ts`）

窗口模式由 `workspaceRoot`（`""` 表示没有工作区）和打开的 Tab 数推出，不另存一份：

| 模式 | 条件 | 界面 |
|---|---|---|
| `home` | 无工作区，无 Tab | `WelcomePanel` |
| `workspace` | 有工作区 | 文件树 + Tab；无 Tab 时 `EmptyEditorPanel` |
| `loose` | 无工作区，有 Tab | 无文件树的单文件窗口 |

转移表是 `WINDOW_TRANSITIONS`（`Record<模式, Record<事件, 模式>>`）。加模式或事件不补表，`nsh check` 报错；`App.test.tsx` › every WINDOW_TRANSITIONS cell matches the rules App.tsx runs 用 App 调用的同一组函数重放每一格。规则：

- **重新打开当前目录**（`⌘O` 选同一目录、`Open Recent` 当前项、拖入当前目录）只刷新，保留 Tab（`planWorkspaceIntent` → `refresh`）。
- **拖入文件**（`drop-file`）表示「在这里打开」：不论文件在不在当前工作区内，都作为 Tab 打开，模式不变（有工作区则保留文件树）。**外部点击**（`click-file`：Finder、「打开方式」、`aed://open`）一律进 `loose`，保持 I-007 规则；窗口正显示文件夹或文件时，外部点击开一个新窗口，见「窗口与外部打开」。两者由 `externalOpenKeepsTree(origin)` 区分。
- **未保存确认框**只有两态：空闲、确认中。确认中时，新的受保护操作（关 Tab、`⌘⇧W`、切换工作区、关窗、退出）直接丢弃（`decideGuard` → `busy`），不能替换用户正在回答的那个请求。问句按动作区分（`UnsavedGuard.action` → `unsavedQuestion`）：关 Tab「before closing?」、关文件夹「before closing the folder?」、切换文件夹「before opening another folder?」、关窗「before closing the window?」、退出「before quitting?」。选 `Save` 时由 `runGuardedSave` 逐个保存：任一文件保存失败、写入期间又输入导致仍为 `dirty`、或整窗守卫期间作用域内其他 Tab 被改脏，立即关掉确认框、不执行动作（退出则按取消处理），切到那个阻塞的 Tab（保存失败时同时由它的保存失败横幅说明原因），绝不丢弃写盘后新输入的编辑。`Cancel`、Esc、点背景都走 `UnsavedGuard.onCancel`。
- **退出与关窗**（I-016）：见「窗口与外部打开」。
- 关 Tab 后激活剩下的最后一个 Tab，文件树选中项同步（`nextActiveAfterClose`），所以再点同一文件能重新打开。

### 其它状态机

| # | 状态机 | 状态 | 位置 | 现状 |
|---|---|---|---|---|
| 2 | 编辑区显示 | `file` / `welcome` / `workspace-empty` | `deriveEditorSurface` | 显式 |
| 3 | 文件与磁盘一致性 | 新鲜 / 过期 / 冲突 / 已移走 | 每份副本自带：`LoadedFile.diskStamp`（读到的字节的 `mtimeMs:size`）与 `LoadedFile.diskChanged`（冲突）；App `checkTabAgainstDisk`、`createActiveTabDiskCheck` | 显式。戳跟着副本走，不存在按路径共享的表：被保留的脏副本带着自己的旧戳，下一次比对仍判为过期，冲突不会丢。`loadFile` 先读戳再读字节（中途被写只会多判一次过期，不会漏判）；保存时换成新戳。当前 Tab 每 1.5 秒（`DISK_CHECK_MS`，一次 `stat`）比对一次，**切到某个 Tab 时立即比对**；比对从不重叠（`serialize`：进行中再被调用则结束后补跑一次，那次比对抛错也照样补跑）。干净 Tab 过期则直接重读。脏 Tab 过期则把该副本标为 `diskChanged`，编辑区上方出现 `id:disk-conflict-banner`：`Reload from Disk` 丢弃编辑并重读；`Keep My Edits` 保留编辑并把磁盘当前戳记为该副本的戳，下次保存会覆盖磁盘，之后磁盘再变会再问。冲突随副本结束：保存、关 Tab、切目录、重读都换掉副本，所以横幅不会在下一次比对前「复现」。每个 Tab 各有各的冲突。源文件消失（`stat` 失败而副本有戳，`markMissingInMap`）记为 `LoadedFile.diskMissing`，不当成「没变」：编辑区上方 `id:file-missing-banner`「<name> was moved or deleted.」，`Close` 关 Tab（脏则先问），仅当 `canSaveFile` 为真（可写入文本，排除不透明与只读副本）时显示 `Save As…`（`osascript` `choose file name`）；`saveCopyAs` 若目标路径对应同一窗口里已有未保存编辑的其他打开 Tab，写盘前与写盘后（并把写盘期间新变脏的目标标为 `diskChanged`）均拒绝覆盖，双方正文都保留；先写入所选路径，写盘成功后才迁移 `OpenPathState` 并去重 `openTabs` / `expandedIds`，再通过 `settleSavedCopy` 保留写盘期间的输入（写入失败或原 Tab 在途关闭时均保留原路径与提示，写失败记录 `saveError`）；`saveFileText` 在原路径已不存在时抛 `the file was moved or deleted`，所以 `⌘S` 只显示保存失败横幅，不会在旧路径重建文件 |
| 4 | 单个 Tab | 加载中 → 干净 ⇄ 脏 → 关闭；保存：空闲 → 写入中 → 已保存 / 失败（`saveError`）；只读（`readOnly`）；模式 `preview` / `source` / `diff` | `LoadedFile.dirty` / `.mode` / `.saveError` / `.readOnly`，`loadedFiles`；保存规则 `src/saving.ts` `saveInStore`；打开与模式追踪 `src/session.ts` `createTabActivationTracker` / `createModeTracker` | 半显式。关 Tab 时从 `loadedFiles` 删除（同时使 `modeTracker` 失效）并从 `All` 再打开时退出 `diff`。**异步打开**（`createTabOpener`）：与 `updateFileModeInMap` 共享 `modeTracker`，无论是从 `Changed` 慢开 `diff` 途中手动切回 `Source`、还是工具栏慢开 `diff` 途中从 `All` 打开，均遵守最后一次模式选择；慢打开完成时检查 `createTabActivationTracker`，已被后续切 Tab/打开其它文件超越的仅补入 `openTabs`，`mergeLoadedTab` 对已有 Tab 始终保留当前内存里的正文/撤销/保存状态而不抢占 `activeFilePath`/`selectedPath` 与 `openError`，已在途关闭的已开 Tab 不复活，切换或关闭工作区（`resetSession`）后的旧加载直接丢弃。**保存**只在 `dirty` 且 `canSaveFile`（非不透明类型、非只读）时写盘，`⌘S`、菜单、命令面板与确认框走同一条路。写完后按当时 store 里的副本收尾（`settleSavedCopy`）：写入期间又输入的保留最新文本并保持 `dirty`，模式保留；期间关掉的 Tab 不写回。写盘失败把「`Could not save <path>: <原因>`」记在副本上，编辑区上方出现 `id:save-error-banner`（`Dismiss` 关掉），Tab 保持 `dirty`，下次保存成功时清除；`saveInStore` 从不抛错，且写盘完成后的 `diff` / 工作区刷新失败与写盘结果解耦（`saveFileInMap` / `runGuardedSave` 确保守卫必释放，仅对仍留在界面上的当前 Tab 报 `open-error-banner`）。**打开/切 Diff 失败**（文件不存在、读不了或 `git diff` 失败）在编辑区上方显示 `id:open-error-banner`「`Could not open <文件名>: <原因>`」（`Dismiss` 关掉，下次打开成功时清除），不再静默或未捕获拒签；外部点击先读文件再清文件树，打不开时窗口保持原样。**模式**：不透明类型（`isOpaqueFile`：图片（SVG 除外）、PDF/Office、音视频、二进制）只有预览（`allowsMode`），命令面板、模式按钮、`Changed` 列表打开都切不到 `source` / `diff`。切 `diff` 经 `updateFileModeInMap` 受 `createModeTracker` 保护：拉补丁期间用户切到别的模式时保持新模式仅缓存同版本 `diffPatch`，拉补丁期间的输入保留，期间关掉的 Tab 不写回 |
| 5 | Mermaid 渲染进程 | 未启动 → 读 bundle → WebView 挂载 → `ready` → 卸载；每次启动是新的一代（`workerGeneration`） | `src/mermaid.tsx` 模块变量 | 半显式。WebView 卸载时，在途任务回到队首（`requeueOrphanedJobs`）。每个渲染任务 20 秒（`RENDER_TIMEOUT_MS`）无回复即失败，图表块显示错误而不是一直空白。任务记下它等的是哪一代；超时时只有当它等的正是当前这一代，才丢弃渲染器（`planJobTimeout`）：`ready` 之后卡死的渲染器也会被换掉，而旧任务的超时不会杀掉正在启动的新渲染器。丢弃时这一代作废，晚到的旧 bundle 不会把它复活。注：bundle 缺失且断网时 CDN 脚本加载失败，`load` 仍触发、`ready` 仍到达，渲染会很快报错；超时兜底的是请求卡住与渲染无回复 |
| 6 | 单个 Mermaid 块 | 渲染中 / 已渲染 / 出错 | `MermaidDiagramBlock` 信号，`followLatest` | 半显式。源码、主题或字体一变就回到「渲染中」（旧图撤下，显示 `id:mermaid-loading`），只有最新一次请求的结果（或错误）落地，慢的旧渲染晚到也丢弃 |
| 7 | 窗口启动 | 先读 Recent（之后才记入启动目录）；两路并行：扫描初始目录（`refresh`）；打开 `WindowLaunch.files` → 读偏好（整个 App 一次，`loadPreferences`）→ 读 Ghostty 后再套一次主题 | `EditorWindow` `appInitialized`；`src/preferences.ts` `recentLoaded` / `loading` | 隐式，每个窗口跑一次 |
| 8 | 外部打开分发 | 收到一批（`openFiles` / `aed://open`）→ 逐个解析（文件 / 文件夹 / 找不到）→ 按 `planExternalOpen` 放进窗口 | `App.tsx` `openFromOutside`；`src/windows.ts` `planExternalOpen` | 显式，纯函数有测试。见「窗口与外部打开」 |
| 9 | 终端会话 | 未启动 → 启动中（输入排队）→ 运行（未用 / 已用）→ 退出；关最后一个 Tab 即关掉终端面板（同一次更新里换上一个新 Tab，列表从不为空；新 Tab 的 Shell 等面板再显示时才启动。曾先清空列表再补 Tab，清空那一刻工具栏与镜像读不到当前 Tab 抛错，补 Tab 没执行，面板只剩空白，2026-11-29 修） | `src/TerminalPane.tsx` `TerminalModel.sessions`、`PtySession.cwd` / `.used` / `.gate` / `.exitCode` | 半显式。面板第一次显示时才挂载终端 WebView 并启动 Shell（启动时没有隐藏的登录 Shell，也不起 WebKit 进程）；之后 WebView 不再卸载。已结束的 Tab 里按任意键（终端应答除外）当场启动一个新 Shell。启动中输入先排队（`createInputGate`）：Shell 第一次输出后安静 200 毫秒（`SHELL_QUIET_MS`）或满 3 秒（`SHELL_READY_MAX_MS`）才放行；终端应答（`isTerminalReport`：DA、光标位置、焦点、颜色查询等）不排队、直接写给发问的程序。「用过」由页面 `input` 消息判定，终端应答不算。没用过的 Shell 跟随打开的目录（`shouldFollowCwd`、`followFolder`）；用过的保留目录与进程。换 Shell：偏好设置改默认 Shell 时只换没用过的 Tab（`adoptShell`）；下拉框里选 Shell，当前 Tab 没用过就换掉，用过就在新 Tab 里开这个 Shell（`pickShell`），用过的会话从不被杀。重启后旧 Shell 迟到的输出与 `exit` 不再进入新会话（`readBridge` / `endSession` 只认当前会话）。退出行写 `[<标题>] session ended (exit <码>)`，码来自桥的 `X` 帧 |
| 10 | 浮层 | 命令面板（关 / `files` / `commands`）、偏好设置、查找与替换栏 | `commandOpen` + `commandMode`、设置窗口（`Window.open` id `settings`，全 App 一个）、`findOpen` / `replaceOpen` / `findShown` / `replaceShown`、`EditorWindow` `findRequest` | 隐式。查找与替换栏属于编辑器：只在编辑器视图上显示（切到预览类 Tab 时隐藏，回来再显示）；`⌘F` / `⌥⌘F` 只在编辑器有焦点时打开（终端、预览里按不打开，菜单栏不设 `⌘F` 快捷键以免抢走终端的 `⌘F`），菜单 `Edit ▸ Find…` / `Find and Replace…` 与命令面板经 `findRequest` 打开；显示时 `⌘F` 与 Esc 关闭，关闭后焦点回到编辑器。底层走 `nsh 0.6.1` `Editor` 原生 Rust 正则引擎（`EditorSearch`、`onSearchChange`、`findNext`/`findPrevious`、`replace`/`replaceAll` 单步撤销）：支持大小写（`Aa` `⌥⌘C`）、全词（`ab` `⌥⌘W`）、正则（`.*` `⌥⌘R`、`$1`/`${name}` 捕获组）、实时计数（`1 of N`，上限 `10,000+`）、`Enter`/`⌘G`/`F3` 与 `⇧Enter`/`⇧⌘G`/`⇧F3` 上下跳转、`⌘E`（`onFindWithSelection`）带选区查找、单条与全部替换（`⌥⌘↩`）。只读文件（非 UTF-8 或 >8 MB 截断文件，`canReplaceInFile` 为假）允许查找但禁用替换展开与 `⌥⌘F` 替换行。未选定匹配项时直接点 `Replace` 会先 `findNext` 再替换（`shouldAdvanceBeforeReplace`） |
| 11 | 文件树视图 | `all` / `changed`，展开项，选中项 | `filterMode`、`expandedIds`、`selectedPath`；扫描结果 `snapshot` | 隐式。切换或关闭工作区时一起重置。扫描只认最新一次，且发起时的根目录仍是当前目录（`refresh` 由 `src/session.ts` `latestScans` 生成：代号与根目录都比对；单测用可控 Promise 锁住，不再靠 fsmonitor 拖慢 `git status`——I-023 起 fsmonitor 被关掉，那条 E2E 已测不出竞态，I-027）：旧目录的慢扫描结束后不会覆盖新目录的文件树、Git 徽章、`⌘P` 列表和分支。`Changed` 列表含 git 报 `D`、磁盘上已没有的文件（排在最后），点开显示它被删掉的 diff。外部改名时跟着迁移（见 #14） |
| 12 | 窗口与关窗 | 打开 → 关窗确认中 → 已关；最后一个窗口关掉时退出 | `EditorWindow` `closePress`；`src/windows.ts` 登记表 | 半显式。最小尺寸 `760×520` 是窗口自己的 `minSize`（AppKit 管），不再在 JS 里纠正 |
| 13 | 偏好设置 | 默认值 → 已存值 → Ghostty 补齐 | `src/preferences.ts` `loadPreferences` | 隐式，正常。所有窗口共用 |
| 14 | 工作区与磁盘一致性 | 未变 / 目录变了（重扫）/ 只有 Git 变了 / 根目录不可用 | App `createWorkspaceDiskCheck`、`watchWorkspaceDisk`、`followRenames`；`src/workspace.ts` `readFolderStamps`、`detectRenames`、`withGitStatus`；`WorkspaceSnapshot.rootNotice` | 显式（I-014）。`nsh 0.4.0` 的 `fs/promises` 没有 `watch`，所以轮询：窗口 `active` 期间每 2 秒（`WORKSPACE_POLL_MS`）`stat` 一遍根目录和**已展开目录**的 `mtimeMs`（子项增删改名会改目录 mtime），有变化就整棵重扫（`refresh`），否则只跑一次 `git status` 并在结果变了时更新徽章与 `Changed` 列表（`withGitStatus`，不重扫）。比对不重叠（`serialize`），内部吞掉异常，下一次轮询再试。回到窗口（`lifecycle()` 再次变成 `active`）立即重扫一次。每次重扫（轮询、`⌘R`、保存后）与上一次同一根目录的扫描比对：同一父目录下恰好走了一个、来了一个同类条目即视为改名，`expandedIds`、`selectedPath`、`openTabs`、`activeFilePath` 与 `loadedFiles` 里该路径及其下的 key 一起迁移（`migratePath`），跨目录移动与多项同时变化不猜。根目录读不了时文件树换成一行说明（`id:workspace-notice`：`This folder was moved or deleted.` 或 `Cannot read this folder`），打开的 Tab 留着，各自显示 #3 的已移走横幅。重扫只认最新一次（`refresh` 的 `scanGeneration` 与根目录比对，见 #11），较早发起的重扫结束后直接丢弃 |

---

## 文件预览与 Mermaid 渲染契约

1. **类型判定、并发预热与大文件保护（`src/classify.ts` + `src/workspace.ts` + `src/themes.ts`）**：
   - `scanWorkspace()` 并发执行 `readGitStatus()`、`readGitBranch()` 与跨子目录 `Promise.all` 递归扫描，并在扫描完成后异步调用 `warmWorkspaceFiles()` 预热前 12 个 `≤ 256 KB` 的非音视频/非 PDF 文件；点击文件树时通过 `tryReuseLoadedFileSync()` 同步命中内存缓存，实现 `0ms` 瞬时打开与切换。
   - `computeSyntaxDecorations()` 采用模块级预编译正则、基于 `indexOf("\n")` 的零全量切分扫描（上限 `600` 行）与 48 项 LRU 缓存（`SYNTAX_DECORATION_CACHE`）；Tab 切换或主题切换时同步应用缓存装饰器，消除 10ms 延迟重绘与旧高亮闪烁。
   - CSV / TSV（`parseDelimitedRecords()`）：不含引号的文本走 `split` 快路径；含引号时按整段文本解析，引号内可含分隔符、换行与 `""`。单元格去掉首尾空格后像数字才转成数字，前导零（`007`）保留为文本。排序时空单元格在前、数字其次、文本最后，混合列不论原顺序都排成同一个结果；表格按文件重建（`TableBody` 按路径重新挂载），排序与列标题不会带到下一个表格。JSONL 不是 JSON 对象的非空行不再静默丢弃：行号记在 `TableData.invalidLines`，表格上方显示 `id:table-invalid-lines`。`generateQuickLookUrl()` 按文件缓存最新版本（`mtimeMs:size`）的 PDF 预览 `blob:` URL，避免重复拉起 `sips`，PNG 读完即删（见「术语与边界」）。
   - `.html` 预览（`PreviewPane` `preview-webview`）：`javaScriptEnabled={false}`，并由 `withPreviewCsp()` 在页面最前（有 doctype 时紧跟其后）插入 CSP `<meta>`：`default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'`。浏览器同时执行页面里所有 CSP，页面自己再写的 CSP 只能更严、不能放宽。所以本地 HTML 里引用的远程脚本、图片、样式表都不加载（不向外发请求），只显示文件本身。
   - `video`（`.mp4`, `.mov`, `.m4v`, `.webm`）、`audio`（`.wav`, `.mp3`, `.m4a`, `.flac`, `.ogg`）与 Quick Look 类（PDF、Office）在 `loadFile()` 中只调用 `fs.stat()` 获取字节数，按路径预览（`<Video src={filePath} />`、`sips`），绝不 `fs.readFile` 读入内存。
   - 图片（`.png`, `.jpg`, `.gif`, `.webp`, `.avif`, `.svg`）通过 `fs.readFile` 构造 `URL.createObjectURL(new Blob([bytes], { type }))`，由 `nsh-js` 在 Rust 侧零拷贝读取 `Blob` 的 `Arc<[u8]>`。
   - 未知扩展名文件按前 4 KB 判定，含 `\0` 字节则归类为 `binary`，展示只读 4 KB Hex + ASCII 视图。
   - **文件大小上限（`src/workspace.ts` `readFileBytesAndSize`，I-017）**：`MAX_EDITABLE_BYTES = 8 MiB`（`nsh 0.4.0` `fs.writeFile` 最多写 8 MiB，更大的文件本来也存不回去）。不超过上限的文件整读。超过上限的非图片文件不整读：先读前 4 KB（`BINARY_HEAD_BYTES`）判定，二进制只留这 4 KB 给 Hex 视图；文本读前 256 KiB（`LARGE_TEXT_HEAD_BYTES`）只读显示，`readOnly = "Larger than 8 MB — showing the first 256 KB, read-only"`（`id:read-only-banner`，永不写回）。`nsh 0.4.0` 的 `fs/promises` 没有部分读取，所以开头的字节由已授权的 `python3` 读出、以十六进制经 stdout 传回（`readFileHead`）。图片仍整读（`blob:` 需要全部字节；`fs.readFile` 超过 64 MiB 会失败，失败显示在 `id:open-error-banner`）。
   - **文本解码与保存回写（`src/workspace.ts` `decodeUtf8` / `encodeUtf8` / `saveFileText`）**：文本按 UTF-8 严格解码（`TextDecoder("utf-8", { fatal: true, ignoreBOM: true })`，开头的 BOM 先剥掉并记在 `LoadedFile.bom`）。解码失败（GBK、Latin-1 等）时用替换字符显示，但副本标为只读（`readOnly = "Not UTF-8 — opened read-only"`）：编辑器 `readOnly`，编辑区上方显示 `id:read-only-banner`，永远不写回。保存写入 UTF-8 字节，`bom` 为真时先写回 BOM。保存后由新字节重算派生数据：表格行、SVG 的 `blobUrl` 与尺寸；`diffPatch` 清空（`.diff`/`.patch` 文件除外，它就是正文），下次进入 Diff 时重新拉取，保存时正处于 Diff 的 Tab 立即重拉。不透明类型从不写回（见「状态机清单」#4）。
2. **模式胶囊按钮显示规则（`src/editor/EditorChrome.tsx` `hasRichPreview` / `modesFor`）**：
   - 仅对具备富预览能力的格式（`markdown`、`mermaid`、`table`、`html`、`image/svg+xml`）显示 `Preview` / `Code`（或 `Markdown`）切换按钮；当从左侧 `Changed` 列表以 `diff` 模式打开普通源码文件时，显示 `Diff` / `Code` 切换按钮；普通代码与二进制文件隐藏多余模式按钮。
3. **Mermaid 离屏光栅化流水线（`src/mermaid.tsx`）**：
   - 独立 `.mmd` / `.mermaid` 文件预览使用 `MermaidDiagramBlock`；Markdown 内的 ` ```mermaid ` 代码块由预览页在 WebView 内直接渲染为 SVG（见下条），两条路径共享 `buildMermaidConfig()` 生成的同一份 `mermaid.initialize` 配置，两条路径都用 `securityLevel: "strict"`（I-018 前独立 `.mmd` 用的是 `"loose"`：标签里的 HTML 与 `click` 回调会在渲染器 WebView 里执行）。
   - `MermaidRendererHost` 挂载在窗口可视区外（`left: -10000, top: -10000`），**仅在 `requestMermaidRender()` 首次被调用时按需延迟初始化**（打开普通代码、无 Mermaid 的 Markdown、表格或图片时不启动 WebKit 进程、不加载 2.5 MB Mermaid bundle）；初始化时优先从本机 VS Code / Cursor / Antigravity 的 `xicilion.markdown-viewer-extension-*` 扩展提取离线 Mermaid bundle（只存在内存，见「术语与边界」），缺失时回退 CDN。每个渲染任务 20 秒无回复即以错误结束；只丢弃该任务等的那一代渲染器（见「状态机清单」#5）。`loadMermaidBundleJs()` 导出这份 bundle 提取逻辑供 Markdown 预览页复用。
   - 渲染生成的 SVG 经 `inlineForeignObjects()` 将 HTML 标签转为原生 `<text><tspan>`（避免 `<canvas>` 污染断图），再按 2x Retina 缩放绘制到 Canvas 导出 PNG Base64，回传主线程转为 `blob:` URL 交由 `<Image />` 展示。结果缓存 `renderCache` 最多 24 张（`rememberRender`，最近用过的排最后），超出时删掉最久没用的一张并 `revokeObjectURL`。
4. **Markdown WebView 渲染契约（`src/MarkdownPreview.tsx` + `src/markdownPage.ts` + `vendor/markdown/`）**：
   - 渲染全部在 WebView（JSC）内完成，宿主只投递运行时与载荷并响应页面请求。`vendor/markdown/entry.mjs` 构建 markdown-it 15.0.3 管线（`html:true`、`linkify:true`、footnote / task-lists / CJK 安全去重 slug 的 anchor / GitHub alerts / highlight.js 11.12.0 common 子集 / KaTeX 0.19.1，`mermaid` 围栏保留为 `<pre class="mermaid">`），与 `page.mjs`（DOMPurify 消毒 + `window.__aed` 协议）一起经 `scripts/build-markdown-vendor.sh`（`bun install --frozen-lockfile` + `bun build --format iife`）打进 `src/markdownVendor.generated.ts`（已提交，`MARKDOWN_RUNTIME_JS` / `KATEX_CSS`（`url(fonts/*.woff2)` 全部内联为 `data:`、丢弃 woff/ttf 回退）/ `GITHUB_MARKDOWN_CSS` 自动明暗两变量版）。许可证见 `vendor/markdown/THIRD_PARTY_NOTICES.txt`。重建：`sh scripts/build-markdown-vendor.sh`。构建把 `entry.mjs + page.mjs + bun.lock` 的 sha256 前缀写成 `globalThis.AedMarkdown.buildId`（防 `dist/` 与生成文件漂移，测试断言 `MARKDOWN_RUNTIME_JS` 包含同一 buildId）。
   - 页面壳层 `buildPreviewShellHtml()` 只含 `<meta charset>`、严格 CSP（`default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'`）、三个 `<style>` 块与空 `<main>`/`<nav>`，**不含任何 `<script>`**；运行时只在 `onLoad` 注入一次（`page.mjs` 顶部有 `!window.__aed` 安装守卫，重复注入不产生重复监听器），随后每次 `sendRender` 只发 `__aed.render(payload)`（绕过 HTML 解析器与 `script-src`，见踩坑记录）。
   - 协议：宿主 `__aed.render({renderId, path, markdown, themeCss, scrollY, mermaidConfig})` / `__aed.setTheme` / `__aed.setImages` / `__aed.mermaidReady` / `__aed.mermaidUnavailable`；页面上行 `link`（非 `#` 链接）、`images`（非 `https:`/`data:` src 去重，≤200 条）、`scroll`（~200ms 节流）、`needMermaid`。`handlePreviewMessage` 在 `src/markdownPage.ts` 中纯函数化：外链仅 `http:`/`https:`/`mailto:`（大小写不敏感）走 `openUrl`，其余 scheme 一律 `none`；相对/绝对/`file://` 路径解码 `%XX`、剥 `#`/`?` 后相对 Markdown 文件目录解析并 `openFile`，`javascript:`/`data:`/`vbscript:`/`#` 锚点不动作；图片仅解析 `png jpg jpeg gif webp avif svg bmp ico` 本地路径，宿主按 `classify.ts` MIME 表读取并以 `data:` 回传（单图 20 MB 上限，失败回 `null` 加 `aed-img-missing`）。
   - 消毒：DOMPurify 默认配置（保留 `id`/`class`、任务列表 `input[type=checkbox][disabled]`、KaTeX MathML/SVG、`<details>/<summary>`），默认即禁 `<style>` 与全部 `on*` 属性。
   - TOC 与栏宽：TOC 仅当视口 ≥1120px 且 ≥2 个 H1–H3 时显示；显示时页面加 `body.aed-has-toc`（`padding-right: 276px` = 220 TOC + 24 右距 + 32 间隙），阅读栏在 TOC 左侧空间内居中，绝不重叠。
   - Mermaid 尺寸：`fitMermaidSvgs()` 按 viewBox 取天然宽，`scale = clamp(colW/natW, 0.66, 1)`；`height:auto` 消除上下留白；`scale×natW > colW` 时容器 `overflow-x:auto` 横向滚动而非继续缩小。每次渲染与 `resize` 后重算。预览内 Mermaid 用正文 UI 字体（`buildMermaidConfig(theme, "")`）。
   - Keep-alive：`markdownMounted` 信号一旦置真不再卸载——切到非 Markdown 视图时外层 `display:none` 隐藏而非卸载，页面与滚动状态保留；切换 Markdown 文件复用同一 WebView 发新 `render`；主题/字体变化只发 `setTheme` 不重解析；滚动记忆为进程内 `Map<path, y>`（无 `Storage` 键）。
   - 调试通道：宿主事件 `aed.preview.eval` 注入任意页面 JS、页面 `__dbg:` 前缀消息经 `host.post("aedPreviewDebug")` 回传，仅真机测试使用，打包宿主不发送。
   - `nsh 0.4.0` 无头 `nsh test` 不执行 WebView 页面 JS（见踩坑记录），所以页面行为只能用 `--target macos` 真机窗口验证。这类测试用系统真实输入，会占用用户的鼠标和键盘，只在用户同意时跑；脚本不入库。

---

## 内置 PTY 终端与 Ghostty 配置探测

I-019 起终端是真正的 TTY：xterm.js 在 WebView 里画屏、收键盘，`python3` 的 `pty.fork()` 给 Shell 一个真终端，两者之间是有帧格式的双向协议。纯协议在 `src/terminalPage.ts`（无 I/O，可单测），`src/TerminalPane.tsx` 只做 I/O 外壳。

- **PTY 桥（`PTY_BRIDGE_PY`）**：`process.spawn("python3", ["-I", "-u", "-c", PTY_BRIDGE_PY, shellPath, termProgram, ghosttyResourcesDir, rows, cols], { cwd, stdin: "pipe" })`。子进程设 `TERM=xterm-256color`、`COLORTERM=truecolor`、`TERM_PROGRAM`、`DISABLE_AUTO_TITLE=true`、`PROMPT_EOL_MARK=""`（有 Ghostty 时加 `GHOSTTY_RESOURCES_DIR`），再 `execvp(shell, [shell, "-l"])`。有第 7 个参数（仅测试，`host.params.terminalHome`）时另设 `HOME` 与 `HISTFILE`，见「术语与边界」。起始尺寸取该 Tab 页面量过的尺寸，没量过取最近一次量到的，都没有用 32×140（`DEFAULT_ROWS` × `DEFAULT_COLS`）。本机 `/usr/bin/python3` 3.9.6 与 Homebrew 3.15.0 实测都能跑。
  - stdin 每行一帧：`D<base64>` 是给 Shell 的字节；`R<rows> <cols>` 改尺寸（`TIOCSWINSZ`，内核随即给前台进程组发 `SIGWINCH`；行 1–500、列 1–1000，越界丢弃）。输入先进桥内队列，PTY 可写时才写，所以不读输入的程序不会卡住输出。stdin EOF 时给 Shell 发 `SIGHUP`。
  - stdout 每行一帧：`O<base64>` 是 PTY 输出原始字节（一次最多读 64 KB），Shell 结束后发一次 `X<退出码>`（被信号结束为 128+n）再退出。base64 让 UTF-8 永远不会在 chunk 边界被切断；宿主用 `createLineSplitter` 自己切行，不用 `spawn` 的 `lines: true`（运行时遇到超长行会结束子进程）。桥自己的 stderr（如 Python 报错）原样显示在该 Tab 里。
- **页面（`vendor/xterm/page.mjs` → `XTERM_RUNTIME_JS`）**：壳页 `buildTerminalShellHtml(background)` 只有 CSP（`default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'`）、xterm 的 CSS 与一个空根节点，0 个 `<script>`，不加载任何远程资源；运行时在 `onLoad` 用 `injectJavaScript` 注入（踩坑 #10），`!window.__aedTerm` 守卫防重复注入。`html` 只在挂载时生成一次（换值会重载页面），底色取挂载时的主题，防白闪。
  - 宿主调用 `window.__aedTerm.*`（`pageCall` 生成 JS）：`configure(options)`（主题、字体、字号，改了热更新）、`select(tab)`（显示该 Tab 并 fit）、`write(tab, base64[])`、`clear(tab)`、`reset(tab)`、`close(tab)`、`focus()`。
  - 页面上行（`parseTerminalPageMessage` 严格校验，未知 `type` 与原型链名一律丢弃）：`ready`；`input`（`term.onData` / `onBinary`，`binary: true` 表示一字符一字节；大段粘贴在页面切成 ≤32768 字符一条，不切开代理对，宿主上限 192 KB 字符）；`resize`（fit addon 算出的行列，变了才发）；`title`（OSC 0/2，去控制字符、≤200 字符，显示为 Tab 名 `<id>: <title>`）；`link`（仅 `http(s)://`，经 `openUrl` 打开）；`focus`（textarea 获得焦点且 `document.hasFocus()` 时为真，失焦或窗口 `blur` 为假）。
  - 主题：`buildXtermTheme(theme)` 取 `theme.ui` 的背景、前景、强调色（光标）、选区色，加每套内置主题的 16 色 ANSI 调色板（`ANSI_PALETTES`，按上游配色，过淡的颜色调到在本主题背景上对比度 ≥3，前景 ≥4.5）；没有自带调色板的主题从语法色推出。字体：偏好设置 → Ghostty `font-family` → `ui-monospace, Menlo, monospace`；字号：偏好设置 → Ghostty `font-size` → 12。
- **一块面**：壳页在 xterm 的 CSS 之后把 `.xterm-viewport` 设为透明并隐藏它的原生滚动条（xterm 自带 CSS 写死 `#000` 和 `overflow-y: scroll`），终端底色就是页面底色，即主题的 `background`，与编辑区同一块面；滚动条只剩 xterm 自己的细滑块。之前四周的 6/12px 内边距露出黑框、右缘露出白色滚动条头，浅色主题下尤其明显（真机截图，2026-11-29 修）。
- **多 Tab 与回放**：一个 WebView，每个终端 Tab 一个 xterm 实例（`select` 只切显示），所以切 Tab 保留滚动记录（xterm `scrollback: 5000`）。宿主每个 Tab 另存一份输出（`createOutputHistory`，约 1 MB 字节的 base64，超出丢最旧的 chunk、最新的总保留）；页面 `ready` 之前的输出只进这份缓冲，`ready` 后按 `configure` → 每个 Tab `write` 缓冲 → `select` 当前 Tab 的顺序补发。页面重载（`onLoad` 再次触发）同样重新补发。重启会话（换目录、换 Shell）清空这份缓冲并 `reset` 该 xterm。
- **键盘**：WebView 有焦点时，Ctrl-C、Tab、方向键、Esc 等全部由 xterm 编码后经 `input` 发给 Shell。`⌘` 组合键 xterm 不处理（`attachCustomKeyEventHandler` 返回 `false`），交还给 App 的菜单与 `keymap`。终端有键盘焦点时（页面 `focus` 消息为真），`TerminalPane` 绑定 `mod+k`（清屏）与 `mod+f`（不做事）；`keymap` 同一按键只跑最新的那个绑定，所以此时 ⌘K 不打开 Quick Open、⌘F 不打开编辑器查找栏；失焦即解绑，快捷键还给 App。页面里 ⌘K 也会自己 `term.clear()`，两边都清是幂等的。复制粘贴走菜单的 `copy` / `paste` 角色到 WebView，由 xterm 的选区与剪贴板事件处理。
- **工作目录与启动**：见「状态机清单」#9。新终端 Tab 在当前工作区启动（无工作区时 `~`）。
- **测试通道**：无头 `nsh test` 不执行页面 JS，所以宿主事件 `aed.terminal.page` 把一条页面消息当作页面发来的处理（同一个 `parseTerminalPageMessage` 与路由），并打开纯文本镜像 `id:terminal-mirror`：输出经 `createUtf8Stream` 解码、`createTextMirror` 去 ANSI（只认 CR、LF、退格与 CSI `D`/`C`/`G`/`K`，`J` 2/3 清空），显示最新 14 行（每行一行高，保证都在屏幕内、`app.texts()` 读得到）。镜像只在通道用过后才喂，打包后的 App 不付这份开销。`App.test.tsx` 的 `runInTerminal(app, cmd, marker)` 签名与语义不变，改走这个通道。
- **Ghostty 与 Shell 环境继承**：启动时 `discoverTerminalEnvironment()` 扫描 `~/.config/ghostty/config*` 与 `~/Library/Application Support/com.mitchellh.ghostty/config*`，继承用户的 `font-family`、`font-size` 与 `command`，并探测本机已装的 `zsh`、`fish`、`nu`、`bash`、`sh` 供终端顶栏下拉切换。

---

## 窗口与外部打开

`nsh 0.6.1` 起这些都由 NSH 自己的 API 完成，`.app` 里只有 `nsh package` 生成的 runner，没有 Aed 自己的原生代码（之前的 `launcher.c` / `finder_bridge.m` 见「试过不做的方案」）。

- **一个进程，多个窗口**（`App.tsx`、`src/windows.ts`）。第一个窗口是 App 自己的首个窗口 `"main"`（App 根直接渲染 `EditorWindow`，尺寸、最小尺寸、隐藏标题栏、`restoreBounds` 来自 `nsh.json` `window`，`EditorWindow` 再 `set` 一次标题栏与最小尺寸）；之后的用 `Window.open` 开，id 依次为 `aed-2`、`aed-3`……（`nextWindowId`），选项是 `EDITOR_WINDOW_OPTIONS`（同样的 `1280×800`、`760×520`、52pt 隐藏标题栏）。每个窗口的 `EditorWindow` 有自己的工作区、Tab、终端；偏好与 Recent 是全 App 一份（`src/preferences.ts`）。窗口挂载时把自己登记进 `src/windows.ts`（`registerWindow`，卸载时注销），获得焦点时记下（`noteWindowFocus`）。
- **菜单栏与快捷键只有一份**，作用于「当前窗口」（`activeWindow`）：有焦点的那个，否则最后一个有过焦点的，否则最新的。只认 Aed 登记过的窗口（无头测试有一个宿主窗口 `"main"`，`focusedWindow()` 可能是它）。File 菜单有 `New Window`（`⌘⇧N`），另有标准 Window 菜单（`minimize` / `zoom`）。
- **外部打开**：Finder 双击、拖到 Dock 图标、「打开方式」走 `nsh.json` `fileTypes` → `Application.on("openFiles")`（绝对路径，冷启动的那批也会补发）。macOS 把 Finder 一起打开的文件**一个文件一个事件**发来（2026-11-28 打包实测），所以连续到达、间隔不超过 120ms 的算同一批（`batchArrivals`，`OPEN_BATCH.quietMs`：每到一个重新计时；一批最长等 1 秒 `maxMs`，一直有文件到也照样打开）；两次外部打开按到达顺序一个接一个处理（`queueRuns`），后一次看到的是前一次处理完的窗口，不会两次都选中同一个空窗口（I-025）；命令行带行列走 `aed://open` 链接（见「术语与边界」URL scheme）。两条都进 `openFromOutside`：逐个解析引用（`resolveExternalFileReference`），再由 `planExternalOpen` 决定去处——一批里的文件作为同一窗口的 Tab 一起打开（无文件树，I-007），每个文件夹单独一个窗口；正显示开屏页（`home`）的窗口接下第一份（优先当前窗口），其余开新窗口。找不到的引用照样当文件处理，由它所在的窗口显示「Could not open」。链接里的文件夹不打开（只记一条 `console.warn`）。拖到窗口上的文件仍按「窗口会话」的 `drop-file` 在本窗口打开。
- **关窗**：窗口 `closeOnPress: false`，红色关闭按钮触发 `closePress` → 有脏 Tab 先问「before closing the window?」→ `win.close()`。关掉的是最后一个 Aed 窗口时随即退出（`quitNow`），与多窗口之前「关窗即退出」一致（`nsh 0.6.1` 没有 `setQuitMode`，网站文档里的 `lastWindowClosed` 是更新的版本）。
- **退出**：菜单 `{ role: "quit" }`（`⌘Q`）、Dock 的「退出」、命令面板 `File: Quit Aed`，以及 `setQuitRequestOptions({ system: true })` 打开后的注销 / 重启 / 关机，都到 `Application.on("quitRequest")` → `createQuit`：有脏 Tab 的窗口逐个提到前面问「before quitting?」，全部放行才 `Application.quit()`；任何一个 `Cancel`（或那个窗口已经有别的确认框）就 `Application.cancelQuitRequest()`。每问完一个窗口重新读窗口列表：期间关掉的不再问，期间改脏的也会问；正在问的时候再来一次退出（再按 `⌘Q`、Dock 退出）算同一次退出，不会把它取消（I-026）。系统请求 110 秒没回答由 NSH 自动取消。
- 窗口标题是文件夹名，没有文件夹时是当前文件名，都没有时是 `Aed`；有脏 Tab 时加 ` — Edited`（`windowTitle`）。只给人看，没有程序读它。

## 打包与安装

- `nsh package --target macos` 生成 `.nsh/out/Aed.app`，`Info.plist` 由 `nsh.json` 生成：`fileTypes` → `CFBundleDocumentTypes`（文本 / 源码 / 文档一组 `Editor`，`public.data` 与 `public.folder` 各一组 `Viewer`；`nsh 0.6.1` 一律写 `LSHandlerRank = Alternate`，所以安装不会让 Aed 抢任何类型的默认程序），`schemes` → `CFBundleURLTypes`（`aed`），`macos.infoPlist` → 两个自定义 UTI（`dev.byronwayne.aed.mermaid`、`dev.byronwayne.aed.jsonl`）。最低系统版本是 NSH runner 自己的 `14.0`。有维护者证书时 `--sign`（NSH 随之开 Hardened Runtime），否则 ad hoc。
- `scripts/package-macos.sh`：`nsh check` → `nsh test` → `nsh package` → 装到 `/Applications/Aed.app` 并 `lsregister -f` → 写 ZIP 与 DMG。`--set-default` 时临时编译并运行 `scripts/set_default_handlers.m`：先查当前默认程序，已是 `dev.byronwayne.aed` 的跳过（避免重复触发系统确认弹窗）；默认只注册 8 个核心文档与数据 UTI（Markdown、Mermaid、JSONL、JSON、CSV、TSV、Plain Text、Diff/Patch），`--all` 加常用源码 UTI，也可传扩展名。它不再放进 `.app`。
- `install.sh`：下载最新 Release，装到 `/Applications`，`xattr -cr` 清掉下载隔离（ad hoc 签名），`lsregister -f`。不改签名、不改二进制、不改默认程序（I-018）。
- 命令行：`scripts/aed`（链接到 `PATH` 里任意目录）。文件（可带 `:line:col` / `#L`）拼成一个 `aed://open` 链接交给 `open`，文件夹逐个 `open -a Aed`。

---

## 界面设计语言（macOS）

方向：像 Xcode、Finder、TextEdit 那样的 macOS 文档 App——安静、紧凑、靠层级与留白分区，内容占主位。2026-11 用户选定（方案 A）：默认外观跟随系统浅色 / 深色；原来的 Industrial Paper / Carbon 等 8 套保留为可选主题，结构与控件相同，只换颜色。

### Token（`src/ui/theme.ts`、`src/themes.ts`）

- 所有界面颜色都是语义 token，类名直接用（`bg-chrome`、`text-muted-foreground`、`bg-selected`）。主题 → token 的换算只在 `themeTokens()`；原始色值只出现在 `src/themes.ts` 与 `src/ui/theme.ts`。
- 角色：shadcn 的基础角色（`background` `foreground` `card` `popover` `primary` `secondary` `muted` `accent` `destructive` `border` `input` `ring` `sidebar-*`），加上 Aed 自己的：`chrome`（工具栏、标签栏、状态栏的面）、`hover` / `pressed` / `selected` / `selected-strong`（同一色相逐级加深的交互底色）、`selection` `active-line` `gutter`（编辑器）、`status-bar*`、`warning` `success` `info`、`scrim`、`glass` / `glass-border` / `shadow`（浮层）、`paper` / `media`（PDF 纸面、视频黑边：内容自带的颜色）、`syntax-*`（10 个语法角色，语法高亮装饰用 `text-syntax-keyword` 这类类名，换主题不必重算装饰）。
- 形状：`radius` 6、`radius-sm` 4、`radius-lg` 10（pt）。小控件用 `radius-sm`，控件与浮层 `radius`，容器 `radius-lg`。
- 切换：`selectTheme(id)` → `setTheme(nshThemeFor(id))` + `setColorScheme(schemeFor(id))`。系统主题 `macos` 同时给出 light / dark 两套 token，外观跟着系统走；固定主题只有一套，并钉住外观。`nsh.json` 的 `theme.cssVars` 是 `macos` 主题的两套 token（首帧与类名校验用），由 `nshThemeFor("macos")` 生成，测试比对两者一致。
- 编辑器、Diff、xterm、Markdown/Mermaid 页面要的是具体颜色值（它们的 `styles` / 页面 CSS），所以仍读 `activeTheme()`（`src/preferences.ts`：所选主题在当前外观下的 `EditorTheme`）。

### 文字

系统字体；刻度在 `src/ui/text.ts`：`caption` 11、`footnote` 12、`body` 13（macOS 控件与正文）、`headline` 13 semibold、`title` 15 semibold、`display` 26 bold。等宽只用于代码、快捷键与对齐的数字。

### 组件库（`src/ui/`）

功能代码只从 `src/ui` 取控件，不直接用 `nsh/base` 的控件，也不自己写颜色、圆角、字号。例外：编辑器、DataTable、DiffView、WebView、Video 这类内容视图仍直接用 `nsh/base` / `nsh`，外观经它们的 `styles` / `classes` 从主题来。

| 组件 | 包的 `nsh/base` 元素 | 说明 |
|---|---|---|
| `Button`（primary / secondary / ghost / destructive；sm 24 / md 28 / lg 32） | `Button` | 悬停洗色、按下缩到 0.97、`focus-visible` 外圈 |
| `IconButton` | `Button` | 方形，`label` 同时是读屏名与提示；`selected` 表示面板开着 |
| `CodeToggle` | `Button` | 等宽切换钮（`Aa` / `ab` / `.*`），`label` 作读屏名与提示，`selected-strong` 标示启用态 |
| `Hint`（提示气泡） | `Tooltip` | 名称 + 快捷键 |
| `Segmented` | `Tabs` / `Tab` | 一个选中块滑到所选项（Tabs 自带弹簧） |
| `DocumentTabs` | `Tabs` / `Tab` | 编辑器与终端的标签；选中标签是一块凸起的面；关闭按钮在选中与悬停时显示，`⌘W` 与右键菜单可关任意标签。`Close Other Tabs` 先关干净的，未保存的一起问一次。设置 / 组件陈列窗口在前面时 `⌘W` 关的是那个窗口（`src/app/shell.ts` `closeCurrent`）；`⌘,` 把已开的设置窗口提到前面 |
| `Select` | `Select` | macOS 弹出按钮：列表与触发器同宽、盖在触发器上 |
| `FileTree` | `Tree` | 展开箭头旋转、图标、名称、git 字母（M 橙、A/U 绿、D 红、R 蓝） |
| `CommandMenu` | `Dialog` + `Command` | Quick Open 与命令面板，玻璃面板，靠近窗口顶部 |
| `Banner` | — | 编辑区上方一行：图标表语气，按钮在后，主按钮最后 |
| `ask()` | `AlertDialog` | 系统自己的 NSAlert（未保存确认：Save / Don't Save / Cancel） |
| `showContextMenu()` | `Menu.popup`（`nsh/desktop`） | 系统右键菜单（文件树、标签） |
| `WindowToolbar`、`Section` / `SettingRow`、`ListRow`、`GlassPanel`、`EmptyState`、`TextField`、`Stepper`、`ChoiceCard`、`SearchField`、`ShortcutRow`、`ZoomBar`、`Kbd`、`Icon` | `Button` / `Input` 等 | 见各文件注释 |

图标：一套 lucide（ISC，`vendor/lucide/LICENSE`），`scripts/build-icons.mjs` 生成 `src/ui/icons.generated.ts`，`Icon` 在 Canvas 上按 token 颜色描线，主题一换就重画。不用字符或 emoji 当图标。

所有组件的所有变体、尺寸、状态在 `src/screens/Gallery.tsx`（命令面板 › Developer: Show UI Gallery），新组件先在这里看浅色与深色。

### 窗口结构

```text
┌─ sidebar（系统侧栏材质）─┬─ toolbar 52pt（chrome）：[◧] 标题 ……… [🔍 Search Files ⌘P] ……… [▣]                    ┐
│ ● ● ●（红绿灯）           ├─ tabs 30pt（chrome）：[▢ App.tsx ×] [▢ README.md •]                 [Preview|Code] │
│ folder      [All|Changed] ├─ banner（按需）                                                                         │
│ ▸ src                     │  编辑器 / 预览（background）                    ┌查找（玻璃）┐                        │
│   App.tsx            M    │                                                 └───────────┘                        │
│                           ├─ terminal（chrome 标签条 + background）                                                │
│                           ├─ status bar 22pt：⎇ branch*                        path · size · Ln, Col · lang       │
└───────────────────────────┴──────────────────────────────────────────────────────────────────────────────────────┘
```

- 工具栏分三条道：开头是侧栏开关与标题（文件夹名或单文件名，一行，分支只在状态栏），中间是搜索框，结尾是终端开关。两条外道 `flex-1 basis-0` 平分剩下的宽度，所以搜索框的位置不随标题长短、不随切到哪个 Tab 变（之前两边是弹性空白，切 Tab 时搜索框左右跳，2026-11-29 改）。Preview / Code / Diff 切换放在标签栏末尾，跟着当前 Tab，像 VS Code 的编辑器操作。侧栏与终端开关用 `selected` 表示面板开着（外观与读屏都知道；独立审查指出去掉它是回退，2026-11-29 恢复）。开屏页没有可报告的内容，不显示状态栏。
- 隐藏系统标题栏，`titleBar.height = 52`，红绿灯在其中居中。侧栏显示时红绿灯在侧栏顶部，工具栏从侧栏右边开始；侧栏隐藏（或开屏、单文件窗口）时工具栏留出 `titleBar().left`。
- 侧栏：macOS 主题下面是透明的，下面垫 `macos={{ backdrop: { material: "sidebar", blending: "behindWindow" } }}`（真机探针：View 级材质出效果，单设窗口级 `backdrop` 颜色发闷，2026-11-28）；其它主题是不透明的 `sidebar` 色。分隔线是 `border` 发丝线，拖动时变 `primary`。
- ⌘P / ⇧⌘P 面板从工具栏搜索框的位置展开：顶边与搜索框齐（`pt-2.5`），左右让出与工具栏相同的内边距（`paletteInsets`：侧栏宽度 + 工具栏 `leading`，侧栏隐藏时 `leading` 是红绿灯的位置；结尾 `TOOLBAR_END_INSET`），所以和搜索框同一条中线（真机截图核对过侧栏显示与隐藏两种），不再切过标签栏；焦点行用 `selected` 浅色洗底，不用 `primary` 实色（2026-11-29）。
- 浮层（命令面板、查找条、缩放条、Diff 状态条）是玻璃：`glassEffect: "regular"`（macOS 26+），其它系统退回 `backdropFilter` 模糊 + 半透明 `glass`。
- 欢迎页（无文件夹、无文件）：左侧 App 图标、名称、版本、`Open Folder…`（主按钮）与 `Settings…`；右侧 `Recent` 列表。
- 空文件夹：`EmptyState`（「No File Open」）加 4 行命令与快捷键。
- 设置窗口（⌘,）：一个 App 一个（`Window.open` id `settings`），系统设置式分组：Appearance（主题卡片，`macOS` 在首位，跟随系统）、Editor（字体弹出按钮、其它字体、字号步进 + Reset、示例行）、Terminal（默认 Shell）。改动立即生效并保存。

### 动效清单（每个界面，写在代码之前；2026-11-28 实现）

令牌：`src/ui/motion.ts`——`instant` 100ms（悬停洗色）、`fast` 150ms（按下、控件状态）、`base` 200ms（选中块滑动、图标切换、浮层离开）、`slow` 300ms（浮层与页面出现）；进入 ease-out，两处之间 ease-in-out，离开 ease-in；按下 0.97（图标按钮 0.95）。所有 transition 带 `motion-reduce:`，`createMotion` 在减弱动态效果时直接落到终点。

| 界面 | 变化 | 动效 | 减弱动态效果 |
|---|---|---|---|
| 所有按钮 | 悬停 / 按下 | `hover`/`pressed` 洗色 `instant`；按下缩放 0.97 / 0.95 | 只有颜色变化 |
| 工具栏 | 侧栏、终端开关 | 图标按钮 `selected` 洗色 `instant` | 同左 |
| 标签栏 | Preview / Code / Diff 切换 | 分段控件的选中块弹簧滑过去（Tabs 指示器） | 直接跳到 |
| 标签栏 | 换当前标签 | 凸起的选中面滑到新标签（Tabs 指示器）；关闭按钮淡入 `instant` | 直接跳到；关闭按钮直接出现 |
| 标签栏 | 打开 / 关闭标签 | 无（标签条本身不动画，避免频繁开关时抖） | — |
| 侧栏 | 展开 / 收起文件夹 | 箭头旋转 90° `base` ease-in-out；下方行由 Tree 的 `reveal` 弹簧移动 | 直接到位 |
| 侧栏 | 选中行 | `selected` 底色 `instant`；树有焦点时加深为 `selected-strong` | 同左 |
| 侧栏 | 显示 / 隐藏 | `ResizablePanel` 原生显隐 | 同左 |
| 编辑区 | 横幅出现 | 从上方 4pt 落下并淡入 `base` | 直接出现 |
| 编辑区 | 查找条开 / 关 | 玻璃浮条出现（无位移）；替换展开箭头旋转 90° `base` ease-in-out | 直接出现 / 箭头直接到位 |
| 命令面板 | 打开 | 面板从上方 8pt、0.98 落下淡入 `base`；背景不加遮罩 | 直接出现 |
| 命令面板 | 高亮行移动 | `primary` 底色 `instant` | 同左 |
| 弹出按钮 / 菜单 | 打开 / 关闭 | 从触发器方向 4pt、0.97 长出 `base`，离开 `fast` ease-in | 直接出现 / 消失 |
| 图片预览 | 背景明暗切换 | 背景色过渡 `base`；图标太阳 ⇄ 月亮 | 直接切换 |
| 欢迎页 | 进入 | 图标与名称上浮 8pt 淡入 `slow`，Recent 列晚 80ms 淡入 | 直接出现 |
| 设置窗口 | 选主题 | 卡片选中外圈 `fast`；整个界面颜色随 token 一帧切换 | 同左 |
| 系统弹窗 / 右键菜单 | 打开 | 系统自己的动画 | 系统处理 |
| 终端 | 输出 | 无（终端内容每秒刷新多次，不加动效） | — |

核对记录见「验证与基准」的截图检查一行。

## 关键决定与踩坑记录（Verified Facts & Traps）

1. **`nsh 0.3.0` 桌面无头测试平台参数**：
   - `nsh/test` 的 `open("./App.tsx")` 默认使用 `{ platform: "ios", width: 390, height: 844 }`，会禁用 `fs/promises` 与 `process`。在 `App.test.tsx` 中必须显式传入 `{ platform: "macos", width: 1280, height: 800 }`。
2. **`process.run` / `process.spawn` 必须显式传 `{ cwd }`（`nsh 0.3.0`）**：
   - 未配置宿主 `dataDir` 时省略 `cwd` 会直接抛错；且 `cwd` 必须落在 `nsh.json` 的 `capabilities.fs.write` 授权目录内（`${homeDir}` 或 `/tmp`）。`nsh.json` 中绝不能写 `~` 或 `$HOME`，必须写 `${homeDir}`。
3. **JSX 标签与内置控制流（`nsh 0.3.0`）**：
   - 所有组件标签必须大写开头（`<View>`、`<Text>`）；小写 HTML 标签编译失败。`<If when={...}>` 与 `<Each of={...}>` 是编译器注入的全局宏，**严禁从 `"nsh"` 导入**。
4. **冷启动默认展示 `WelcomePanel` 开屏页，绝不自动进入旧工作区或扫描 `$HOME` / `/`，且支持随时关闭工作区返回开屏页**：
   - 早期版本在未传工作区时回退 `os.homedir()` 或自动恢复 `aed.recentWorkspaces[0]`（如历史遗留的 `data` 目录），导致每次打开 Aed 或等待 LaunchServices `odoc` 事件时总是强制跳进上次的目录页面（`EmptyEditorPanel` + 左侧文件树），无法停留在开屏页。现第一个窗口只在宿主参数给了工作区时才打开它（`launchFromHostParams()`），否则 `root` 为 `""`：冷启动默认隐藏左侧文件树并渲染瑞士网格开屏页 `WelcomePanel`（`id:welcome-panel`），`Storage` 中的 `aed.recentWorkspaces` 仅在开屏页右侧 `Recent` 列表中展示供用户主动点击打开，绝不自动加载为当前工作区。
   - 一旦用户主动打开工作区（`workspaceRoot().length > 0`）且当前无打开的 Tab（`activeFile() === undefined`），编辑区渲染安静的低对比度快捷键提示页 `EmptyEditorPanel`（`id:empty-editor-panel`）；用户可随时通过 `Close Folder`（`⌘⇧W`、菜单栏 `File ▸ Close Folder`、命令面板或空态页 `id:empty-editor-close-folder`）将 `workspaceRoot` 置空并重置工作区状态，随时返回 `WelcomePanel` 开屏页。
   - 左侧文件树顶部目录名（`id:sidebar-workspace-title`）为纯静态标题展示，绝不绑定 `osascript` 选目录弹窗，避免误触文件树顶部时弹出系统模态窗；切换/打开目录仅通过菜单栏、`⌘O`、命令面板或空态页 `id:empty-editor-open-folder` 触发。文件树顶栏只放目录名与 All / Changed 切换，不放打开/关闭文件夹按钮（入口已有 4 处，按钮只增加误触）。
   - 外部点击打开文件（Finder、「打开方式」、`aed://open`）一律以**不带左侧文件树的窗口**（`workspaceRoot = ""`）打开：正显示开屏页的窗口直接接下，否则在同一进程里新开一个窗口（`Window.open`），绝不把外部文件塞进已有工作区的文件树（见「窗口与外部打开」）。拖拽到窗口上的文件例外：不论在不在当前工作区内，都在本窗口作为 Tab 打开并保留文件树（见「状态机清单」）。关闭或切换含未保存修改（`dirty`）的 Tab/工作区时弹出确认框（`id:unsaved-changes-dialog`）。状态栏仅在当前工作区确属 Git 仓库（`branch` 非空）时展示分支名，绝不在非 Git 目录伪造 `main`。
5. **（已不适用）`DYLD_INSERT_LIBRARIES` 泄漏**：只在 `finder_bridge.m` 注入时存在，桥接删除后终端子进程不再继承任何注入。
6. **`nsh/base` 无样式原语（`Select` / `Command` / `Tree`）必须传完整浮层与行渲染**：
   - `Select` 原生不带任何背景、边框或字色（默认字色为纯黑 `#000000`）。使用时必须显式传入 `placement`、`popupClass` / `popupStyle` 及 `renderItem`（显式指定主题 `foreground` 字色、字体与选中/高亮态背景），否则在深色主题下会出现「透明底 + 黑字」悬浮现象。
7. **（已不适用）LaunchServices `-10825`**：起因是本机 SDK 编出的 `launcher.c` 等二进制 `minos` 过高，当时靠改写所有 Mach-O 的 `LC_BUILD_VERSION` 压到 `11.0`。现在 `.app` 里只有 NSH 的 runner，最低系统版本按它自己的 `14.0`（`Info.plist` 与二进制一致），不再改写二进制，`install.sh` 也不再手工重签。

8. **在 `effect` 的一次运行里 `process.spawn` 的子进程，会在该 `effect` 下次运行时被结束（`nsh 0.3.0` 实测）**：
   - 实测：`TerminalPane` 曾在 `effect(() => { void props.cwd(); ...restart... })` 里直接重启 Shell；先拖入目录（effect 运行，Shell B 在这次运行里启动），再 `⌘⇧W` 关目录（effect 再次运行，B 已被用过，本不该重启），B 却立即退出并打印 `session ended`。`untracked` 不能解除这种归属。
   - 做法：需要在 `effect` 里启动的长寿命进程，用 `setTimeout(..., 0)` 移出这次运行再 `spawn`（`TerminalPane` `followFolder`）。事件回调（按钮、键盘、`onSubmit`）里 `spawn` 不受影响。`App.test.tsx` › a terminal the user has not typed into moves to the folder that opens 锁住此行为。

   - 同理，`TerminalPane` 里所有在 `effect` 中触发的启动或重启（面板显示时启动、偏好设置改 Shell、跟随目录）都用 `setTimeout(..., 0)` 移出 effect 的运行。
9. **Shell 启动期间写入的输入会被丢掉（本机 zsh 配置实测，测试负载下）**：
   - 现象：终端刚打开就提交命令，PTY 回显了这条命令（TTY 已收到），但 zsh 的行编辑器初始化后没有执行它。整套 `nsh test` 下约每 10 次出现 3 次；单独跑不出现，因为负载让 zsh 启动变慢、窗口变大。曾被误判为键盘焦点问题，改用 `app.submit` 后看似变稳，其实没有消除根因。
   - 做法：`createInputGate` 先排队，等 Shell 第一次输出后安静 200 毫秒（提示符画完）再写入，最晚 3 秒强制放行。`App.test.tsx` › terminal input waits until the shell has drawn its prompt 用注入的假调度器锁住规则；› a command submitted the moment the terminal opens still runs 跑真实 Shell。
10. **WebView 页面 JS 与 `injectJavaScript`（`nsh 0.4.0` 实测）**：
   - 无头 `nsh test`（`platform: "macos"`）会挂载 `WebView` 但**不执行页面 JS、不投递 `onMessage`**；页面行为只能在 `--target macos` 真机窗口验证。
   - `webview.hosts` 能力无法放行 `file:` URL：`baseUrl=file:///…` 整页导航报 `ERR_ACCESS_DENIED`，相对/绝对 `file://` 的 `<img>` 同样被拒；`data:` URL 正常。所以本地图片由宿主读取并以 `data:` 内联（`img-src data: https:`）。
   - 把 hljs/markdown-it 源放进行内 `<script>` 会触发 HTML 解析器的 double-escaped 状态吞掉 `</script>`，页面静默不运行；因此壳页 0 个 `<script>`，全部 JS 经 `ref.injectJavaScript()` 在 `onLoad` 后原生注入（绕过 HTML 解析器，且不受 `script-src 'none'` CSP 限制）。
   - `Each` 的 children 参数是 accessor（函数），必须调用 `item()` 取值，直接渲染得到 `[native code]`。
   - `props.file` 为 `Accessor<LoadedFile>`：文件加载期间可瞬时返回 `undefined`，在 `effect`/`onLoad` 里直接读 `.path` 会抛错并使后续重渲染失效——先判空（`MarkdownPreview.sendRender`）。
11. **在 `effect` 里启动的冷启动扫描，其 `git` 子进程会被 `SIGTERM`（`nsh 0.4.0` 无头实测）**：
   - 现象：用 `host.params.workspaceRoot` 启动时，`Changed` 列表为空、状态栏没有分支名，直到按 `⌘R`。日志显示 `readGitStatus` / `readGitBranch` 的 `process.run` 返回 `{ code: null, signal: "SIGTERM" }`，被吞成空结果。原因同踩坑 8：冷启动 `effect` 读了 `recentWorkspaces`，偏好加载后它再运行一次，结束了第一次运行里启动的子进程。
   - 做法：冷启动扫描用 `setTimeout(..., 0)` 移出 `effect` 的运行。`App.test.tsx` › the diff view follows a save 依赖启动扫描的 Git 状态，锁住此行为。
12. **键盘与焦点（`nsh 0.4.0` 无头实测）**：
   - `nsh/base` 的 `Editor` 自己注册了 `escape` 绑定，原生组件的绑定比 app 的 `keymap.bind` 新，编辑器有焦点时按 Esc 由编辑器处理。所以查找栏的 Esc（`when: "always"`）只在焦点在查找框时生效；`⌘F` 在编辑器有焦点时也能关闭查找栏。
   - 无头测试里 `Input` 的 `autoFocus` 不会把焦点从刚聚焦的 `Editor` 抢走；测试先 `app.type` 进查找框再按 Esc。`Editor` 的 `onFocus` / `onBlur` 会触发，App 据此判断 `⌘F` 是否来自编辑器（不需要改 `TerminalPane`）。
13. **`DataTable` 换数据时列标题不更新（`nsh 0.4.0` 无头实测）**：从 `events.jsonl` 切到 `metrics.csv`，行已是新表的，列标题仍是旧表的 `id / event / ok`（两表列 key 都是 `"0"`、`"1"`、`"2"`）。做法：`PreviewBody` 用 `<Each of={[path]} key>` 按文件重建 `TableBody`，排序信号也放在里面。表头的排序按钮在无头测试里不能按（`text:` 选不到可按的视图），排序不带到下一个表格由同一次重建保证。

14. **退出与关窗（`nsh 0.6.1`）**：
   - `0.4.0` 没有关窗和退出钩子，当时由 `finder_bridge.m` 在原生层拦截（见「试过不做的方案」）。`0.6.1` 有 `Application.on("quitRequest")`（菜单 `role: "quit"`、`⌘Q`、Dock 退出；`setQuitRequestOptions({ system: true })` 后含注销与关机）、`cancelQuitRequest()`，以及窗口的 `closeOnPress: false` + `closePress`。
   - `keymap.bind({ "mod+q": … })` 仍然直接抛错（`"mod+q" cannot be bound: it quits the app`），`⌘Q` 只能是菜单项；无头测试没有菜单栏，经命令面板触发同一个 `quit`。
   - `nsh 0.6.1` 的 `ApplicationModule` 没有 `setQuitMode`，`nsh.json` 也不认 `application` 键（`unknown key`），所以「关最后一个窗口即退出」由 `EditorWindow` 的 `closePress` 自己调 `quitNow`。

15. **测试文件自己不能起进程；`app.texts()` 读不到排在屏幕外的文字（`nsh 0.4.0` 实测）**：
   - `*.test.tsx` 顶层调用 `process.spawn` 抛 `process is available on desktop hosts`；所以 PTY 桥的真实 `python3` 测试都经 `open("./App.tsx", { platform: "macos", ... })` 打开的 App 自己的终端跑（`App.test.tsx` › a resize from the page reaches the shell as its terminal size 等 5 项）。
   - 测试镜像曾把全部行排成会换行的 `Text`：一行 3000 个汉字换成几十行后，后面的行排到面板外，`app.texts()` 就看不到它们，`waitUntil` 超时。改为只显示最新 14 行、每行 `line-clamp-1`。
   - `keymap.bind` 的说明（`.nsh/types/nsh/index.d.ts`）：同一按键有多个绑定时只跑最新的；默认在 WebView 有焦点时也会触发。终端借此在有焦点期间接管 ⌘K/⌘F；真机上 WKWebView 焦点与 `keymap` 的交互尚未实测（见 I-019 收尾的手工核对清单）。

16. **升级到 `nsh 0.6.1` 时实测的差异（2026-11-28，无头）**：
   - 无头 `nsh test` 与 macOS 打包的 runner 都会自己开首个窗口 `"main"`，不管 App 根是否声明了 `<Window>`（网站文档说声明后会省掉它，0.6.1 不是）：根里再声明 `<Window id="main">` 只报 `a window with id "main" is open already`、什么都不显示；声明成别的 id（之前的 `aed`）则真机上多一个空的黑窗口挡在后面（2026-11-28 打包后发现）。所以 App 根直接渲染第一个 `EditorWindow`，它就是 `main`。
   - 声明的 `<Window>` / `Window.open` 不吃 `nsh.json` `window` 的尺寸，也不吃 `open(..., { width, height })`：不传 `defaultSize` 就是 `400×300`。`main` 吃 `nsh.json` `window`（真机）与测试的视口（无头）。
   - `Editor` 的内容不在 `app.texts()` 里，要用 `app.value("id:preview-editor")`（测试的 `showsText` 两处都看）；多个窗口时用 `id:window-<窗口 id> >> id:preview-editor` 限定。`texts()` / `press()` 跨所有窗口，同一 testID 出现在多个窗口时 `press` 要求限定。
   - `Application.quit()` 在无头运行里什么都不做（`quit` 监听也不跑），所以 `quitNow` 先 `host.post("aed.quitting")`，测试读 `app.host.posts()`。
   - `os.homedir()` 需要 `capabilities.homeDir: true`；声明了 capabilities 的 App 还要 `application: true`（菜单栏）和 `windows`（`<Window>` / `Window.open`）。每个无头 App 都会报一条 `the status bar is not granted`，与 Aed 无关（空 App 也报）。
   - `Window.setFrame` / `setTitleBar` / `setTitle` / `orderFront` 已删除，换成 `<Window>` 的属性、`WindowRef.set()` 与 `focus()`。
   - 「UTF-8 split across input frames」只送出半个字符（第一帧）时，zsh 的行编辑器会自己把这半个字符重绘出来（镜像里是 `~ ho �`，清空历史也一样），那是 Shell 的输出，不是 Aed 解码错。测试只要求 Aed 解码的含「中」的输出行没有 `�`。另：E2E 用本机真实的登录 Shell，但 `HOME` / `HISTFILE` 指向每次运行一个的临时目录（`host.params.terminalHome`，I-021），测试命令不进用户的 Shell 历史，用户的 `.zshrc` 也不跑。

---

## 试过不做的方案（Tried & Rejected）

- **混合 Rust 模板（`--template mixed`）**：实测首次 `nsh test` 编译耗时 70s、二进制达 192 MB，且多 Agent 并行时 Cargo 锁冲突严重；纯 TSX（`--template ts`）配合 Python `pty.fork()` 即可满足全部原生能力，`nsh check` 仅 0.2s、`nsh test` 仅 1.0s。
- **使用 `qlmanage` + 底部外部打开操作栏预览 PDF**：`qlmanage -t` 在部分系统环境下会弹窗或阻塞，且底部常驻 `Open in Preview` 操作栏喧宾夺主；已改为直接调用 macOS 内置 `sips -Z 1800 -s format png` 生成 2x Retina 预览图，并以暖白纸张底衬（`#f7f4ee`）+ 缩放控制条承载，避免透明底黑字在深色主题下不可读。
- **在底部 24pt 状态栏放置刷新图标与主题/字体切换按钮**：在非 Git 目录下左下角会留下孤立无文字的 `↻` 图标（语义不明），而右下角的主题下拉、字体下拉与单点循环切主题按钮紧贴终端输入行与窗口缩放边缘，极易误触切走配色或弹出大菜单；现 `StatusBar` 统一改为纯只读状态展示，主题/字体配置与工作区刷新统一走 `⌘,`（Preferences）、应用菜单与 `⌘⇧P` 命令面板。
- **在 Markdown 预览中用字符画（`mmd2txt`）替代矢量图**：终端适合字符画，但桌面 GUI 编辑器用户期望高分辨率图表；因此采用隐藏 `WebView` + SVG `<foreignObject>` 内联 + 2x Retina PNG 光栅化方案。
- **原生 `TextView` 重新排版做 Markdown 预览**：需从零实现阅读排版、语法高亮、TOC、链接路由与图片加载，工作量与成熟库差距大；改用 WebView + markdown-it 生态。
- **在宿主 QuickJS 上渲染 Markdown 再下发 HTML**：实测同一 60 KB 合成文档 QuickJS 中位 283 ms vs WebView JSC 52 ms（快 ~5.5×），且 608 KB 运行时的解析/求值占住应用线程；渲染改在页面侧完成，宿主只做载荷与文件/URL 服务。
- **直接复用 xicilion markdown-viewer 的成品 bundle**：该扩展为 GPLv3，不能随 Aed 分发。Aed 只沿用旧逻辑：运行时用 `loadMermaidBundleJs()` 读取用户本机已装扩展里的 Mermaid bundle，自己不打包它。
- **单行 `<Input>` 加整行写入的终端（I-019 之前）**：按 Enter 才把整行写进 PTY，没有 Ctrl-C / Tab / 方向键，宿主只认几种 CSI，`vim` / `less` / `top` 不能用，尺寸写死 32×140，sudo 密码明文可见。改为 xterm.js + 帧协议 PTY 桥。
- **每个终端 Tab 一个 WebView**：每个 WebView 都是一套页面与 380 KB 运行时；改为一个 WebView 里每个 Tab 一个 xterm 实例，切 Tab 只切显示。
- **WebView `baseUrl=file://` 加载相对资源**：`nsh 0.4.0` 能力层无法授予 `file:`（见踩坑记录 #10）；改为 CSP `img-src data: https:` + 宿主侧图片内联，KaTeX 字体也全部 `data:` 内联。

---

- **`launcher.c` + `DYLD_INSERT_LIBRARIES` 注入 `libFinderBridge.dylib`（`nsh` ≤ 0.4.0）**：当时 runner 不处理 Finder 打开、命令行参数与退出钩子，只能把 runner 改名为 `AedCore`、前面放一个 C 启动器，再注入 ObjC 动态库 swizzle `NSApplication` 的 delegate；外部文件经 `<缓存目录>/open-<pid>/` 队列交给 JS，运行中再点文件靠 `open -n` 另起进程，退出确认靠窗口标题 ` — Edited` 标记传话。`nsh 0.6.1` 有 `fileTypes` / `openFiles`、`schemes` / `UrlScheme`、`quitRequest`、`closePress` 与 `Window.open`，整套删除。
- **改写 Mach-O `LC_BUILD_VERSION` 并在 `install.sh` 里手工重算 ad hoc 签名**：为了让自编的启动器在旧系统上能被 LaunchServices 打开；它让二进制声称一个从没测过的最低版本。没有自编二进制后不再需要。
- **带行列的命令行参数直接传给 runner**：`nsh 0.6.1` 不把 `argv` 交给 JS（没有 `process.argv`），LaunchServices 也只传存在的路径；所以行列走 `aed://open` 链接。

## 验证与基准（Verification & Benchmarks）

| 检查项 | 命令 | 基准指标（macOS arm64，`nsh 0.6.1`，2026-11-28） |
|---|---|---|
| 类型检查 | `nsh check` | ~0.2s，0 errors |
| 单测与桌面无头 E2E | `nsh test --trace` | 全部通过，约 2 分钟（多数时间花在真实 Shell 与磁盘轮询的 E2E 上；测试 Shell 用临时 `HOME`，不读写用户的 Shell 历史，I-021），覆盖 10 类文件预览、Mermaid 渲染、主题切换、Ghostty 解析、PTY 桥帧协议与真实 Shell |
| xterm 运行时可重复构建 | `sh scripts/build-xterm-vendor.sh` 跑两次 | 两次 `src/xtermVendor.generated.ts`、`dist/build.json`、`THIRD_PARTY_NOTICES.txt` 字节相同（buildId `ed1b8747c37e669e`，bun 1.4.3） |
| 桌面真机窗口测试 | `nsh test App.tsx --target macos` | AppKit 真机窗口逐步交互验证 |
| 界面截图检查 | `.scratch/shots.test.tsx`、`shots2.test.tsx`（`--target macos`，只启动不输入） | 2026-11-28：浅色 / 深色的欢迎页、工作区、代码、Markdown、图片、表格、设置窗口、组件陈列。修掉：主按钮浅色下黑字、主题卡选中框被裁、默认字体未安装退回比例字体。没截：要点按才出现的浮层（命令面板、查找条、右键菜单、终端），留给真机手测 。2026-11-29 用户同意后真机点按截图（`.scratch/full.test.tsx`、`after.test.tsx`）：终端黑框、⌘P 面板错位与蓝色焦点行，已修 |
| 打包体积与速度 | `nsh package --target macos` | 首次约 1.5 分钟（构建 release runner），之后不到 1 秒 |

### 真机核对（2026-11-28，打包安装后）

- 冷启动只有一个窗口（`main`，1280×800，隐藏标题栏）；Finder 选中两个文件打开 → 同一窗口两个 Tab；再打开文件夹 → 新窗口；`aed file:line` → 新窗口跳到该行；`osascript quit` → 进程退出。
- **桌面文件夹的系统授权**：Aed 第一次读 `~/Desktop` 下的文件时，macOS 弹「“Aed”想访问“桌面”文件夹中的文件」。没点「好」之前，NSH 的 `fs` 调用一直等着（不报错），所以打开桌面上的文件看起来「没反应」。点「好」后正常；被拒过的话到「系统设置 › 隐私与安全性 › 文件与文件夹」里打开 Aed 的「桌面文件夹」。每次重新签名（ad hoc）后系统可能再问一次。`~/Documents`、`~/Downloads`、iCloud 云盘同理。

