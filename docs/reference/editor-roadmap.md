---
title: Aed 成熟编辑器差距分析与演进路线图
description: 对照 Zed、Sublime Text 与 sorrycc/Mayoi 梳理 Aed 当前短板、架构守卫边界与分阶段改造路线。
---

# Aed 成熟编辑器差距分析与演进路线图

## 一、定位对照：Aed vs Zed / Sublime / Mayoi

Aed 当前定位为「macOS 原生轻量编辑器 + 10 格式预览器 + `libghostty-vt` 终端」（~17 MB，零 Electron）。对照同类产品，尤其是同样 **~18 MB、零 Electron、嵌入 `libghostty-vt` 并支持 Markdown/Mermaid/SVG 预览** 的 [`sorrycc/Mayoi`](https://github.com/sorrycc/Mayoi)，差距集中在「日常主力写代码的闭环」而非渲染壳层：

| 能力域 | 现状与短板 | 对标参考（Zed / Sublime / Mayoi） |
|---|---|---|
| **单文件编辑体验** | 切 Tab 卸载 `<Editor>` 导致丢 `⌘Z` 撤销栈与滚动位置；FindBar 无替换、无大小写/全词/正则；缺少 `⌥Z` 软折行、`⌃G` 跳行、`⌘⇧V` 预览切换、`⌘1..9`/`⇧⌘[`/`⇧⌘]` 切 Tab、右键菜单 | 每 Tab 独立保活撤销栈与滚动位；完整查找替换；快捷跳行/切换/上下文菜单 |
| **多栏分屏** | `App.tsx` 双层 `ResizablePanelGroup` 写死单编辑区，无法左右分栏对照或 Markdown 源码+预览并排 | Zed / Mayoi `columns`、`nsh/base` `DockArea` 拖拽拆栏 |
| **项目级搜索与导航** | 无全局搜索替换（`⇧⌘F`/`⇧⌘H`）；`⌘P` 缺 `:line`、`>`、最近文件加权；目录扫描硬限 4 层 / 200 项、不读 `.gitignore` | `ignore` + `grep-searcher` 秒级全仓搜索替换；无深度限制的模糊 Quick Open |
| **文件树管理** | 只读浏览，不能新建/重命名/删除/复制路径/Reveal in Finder；无按需展开懒加载；缺当前文件定位（`revealItem`） | Mayoi / Zed 完整文件 CRUD + 跟随定位 |
| **Git 写操作闭环** | 仅只读 Changed 列表 + 单文件 Diff；编辑器缺 Gutter 增删改色条；Diff 不能按块回滚/展开统计 | 编辑器 Gutter 色条、`DiffView` Hunk Revert、Stage / Commit / 分支切换 / Blame |
| **持久化与 CLI** | 重开不恢复窗口/Tab/光标（Hot Exit）；无自动保存；无 `settings.json` / 自定义快捷键；缺少 `aed` CLI（`--wait`/`--diff`） | Sublime Hot Exit、Mayoi `state.json` + Unix socket `mayoi` CLI |
| **大文件与语法层** | TextMate 高亮卡死在 3000 行/16000 装饰且整篇重扫；超过 8 MiB 只读前 256 KB；Mermaid 依赖本机 VS Code 扩展包 | Tree-sitter 视口级增量高亮 + 大纲 + 折叠；自包含 Mermaid 运行时；多页 PDFKit |

---

## 二、分阶段演进路线

### 阶段 0：零大改、充分榨干 `nsh 0.4.0` 与 Gallery 底座（当前主线）
1. **Tab 编辑态保活（已纳入本次改造）**：源码 Tab 的 `<Editor>` 按 `${tab.id}\0${reloadSeq}` 挂载并用 `display: none/flex` 切换显隐，彻底解决切 Tab 丢 `⌘Z` 撤销栈、选区与滚动偏移问题。
2. **完整 Find & Replace（已纳入本次改造）**：`⌘F` / `⌥⌘F` / `⌘E`，支持大小写（`Aa`）、全词（`W`）、正则（`.*`）、`Replace` 与 `Replace All`，接入 `EditorRef.replace / replaceAll`。
3. **日常编辑命令与右键菜单（已纳入本次改造）**：`⌘⇧V` 切预览/源码、`⌥Z` 单 Tab 软折行切换、`⌃G` 跳行号、`⌘1..9` & `⇧⌘[`/`⇧⌘]` 切 Tab、`⇧⌘S` 另存为、`⌥⌘S` 全部保存、多光标计数状态栏、`nsh/desktop` 原生编辑器右键菜单。
4. **编辑器 Gutter Diff 与交互式 DiffView（已纳入本次改造）**：接入 `EditorDecoration.gutter` + `overviewRuler` 实时标记未保存/Git 变更行；`DiffView` 接入 `+N −M` 统计、上下跳块、全展/全折及单 Hunk `Revert`。
5. **Gallery 零信号 `Tree` / `Command` + 全局 `Scrollbar`（已纳入本次改造）**：去除文件树与命令面板冗余信号，接入 `TreeRef.revealItem`、Quick Open `:line` / `>` 切换，及全局悬停 `Scrollbar.setTheme`。
### 阶段 0.5：基础可用性基线（已完成）
1. **文件树右键 CRUD 与 macOS 废纸篓**：支持新建文件（含嵌套 `a/b/c.ts` 自动建父目录）、新建文件夹、重命名（同步迁移已打开 Tab 并按新后缀重判定语言/预览模式）、复制文件（`Duplicate`）、移入 macOS 废纸篓（`NSFileManager.trashItemAtURL` + 脏 Tab 警示确认框）、复制路径/相对路径、在 Finder 中显示（`NSWorkspace.activateFileViewerSelectingURLs`），以及树内 `F2` / `⌘⌫` 快捷键。
2. **行号点击选整行**：接入 `Editor.onLineNumberPress`（保留正文双击选词、三击选行、`⌘L`），右键菜单补充 `Select Line` / `Copy Path` / `Reveal in Finder`。
3. **Tab 栏右键菜单与会话题补齐**：Tab 栏支持右键 `Close` / `Close Others` / `Close to the Right` / `Copy Path` / `Copy Relative Path` / `Reveal in Finder`；新增 `⌘N` 未命名临时缓冲（`untitled:N`，`⌘S` 自动转存重判定语言）与 `⇧⌘T` 恢复最近关闭的 Tab。

### 待续阶段 0 项
- 突破目录扫描 4 层 / 200 项硬限制，改为按展开目录懒加载；
- Hot Exit 会话持久化（重开恢复工作区、Tab 与光标）与可选 Auto Save；
- 收尾 `docs/issues/INDEX.md` 中 I-016 / I-018 / I-020 的真机核验并同步 `README.md`。

### 阶段 1：主力代码编辑器跨越（借力 `native/` Rust crate 与 `DockArea`）
1. **迁移 `DockArea` 多栏分屏**：支持 Tab 拖拽分栏、Markdown/Mermaid 源码与预览并排、终端/问题面板自由停靠。
2. **Rust 全仓搜索与索引（`ignore` + `grep-searcher`）**：驱动项目级 `⇧⌘F`/`⇧⌘H` 搜索替换，以及尊重 `.gitignore`、不受 4 层截断限制的 Quick Open 文件索引。
3. **原生 `FSEvents` 文件监听**：在 `native/` 用 `notify` 取代 `1.5s / 2s–10s` 轮询。
4. **Git 写操作闭环**：侧栏 Stage / Unstage / Commit / 分支切换 / 当前行 Blame。

### 阶段 2：代码理解、持久化与差异化护城河
1. **Tree-sitter 增量语法层**：取代 3000 行上限 TextMate，按 `EditorRef.visibleRange()` 视口增量着色，并统一提供 `@` 符号大纲、Sticky Scroll 与语法折叠 `foldRanges`。
2. **轻量 LSP 客户端（需重审 `DESIGN.md`「不拥有边界」）**：在 `native/` 接入本机 `rust-analyzer` / `typescript-language-server` / `pyright` / `gopls`，点亮 `Editor` 已预留的 `diagnostics`、`onHover`（`<TextView>`）、`onDefinitionRequest`、`onCompletionRequest` 与 `onCodeActionRequest`。
3. **Hot Exit 会话恢复 + `settings.json` / `keybindings.json` + `aed` CLI**：窗口/分栏/Tab 恢复、自动保存、Unix Socket CLI（`aed .`、`aed file:42`、`aed --diff`、`aed --wait`）。
4. **守住 Aed 差异化长板**：PDF 升级为原生 PDFKit 多页预览；Mermaid 评估 MIT/Apache 合规内置包不再依赖本机扩展目录；内置终端补齐输出搜索。

### 明确暂缓项
- **Vim 模态引擎**：在核心编辑与全仓导航稳固前暂不投入；
- **Remote SSH / GitHub PR 面板 / 第三方插件市场**：避免过早滑向重型 IDE 维护泥潭。
