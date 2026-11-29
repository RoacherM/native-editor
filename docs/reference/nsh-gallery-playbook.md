---
title: Native Shell (nsh 0.4.0) 语法与 Gallery 成熟模式手册
description: 基于 nsh 0.4.0 (e626a8d) 类型真源与 longbridge/nsh examples/gallery 的开发规则、坑点规避及 Aed 映射清单。
---

# Native Shell（`nsh 0.4.0`）语法与 Gallery 成熟模式手册

> 版本锁定：本手册严格对齐本机安装的 **`nsh 0.4.0` (`e626a8d`)**、本地类型真源 [`.nsh/types/nsh/base.d.ts`](../../.nsh/types/nsh/base.d.ts) 与对应提交 `longbridge/nsh/tree/e626a8d/examples/gallery`。  
> 注意：`nsh/base` 的 `Terminal` 组件在 `e626a8d` 之后的 `main` 分支才出现，`nsh 0.4.0` 中不存在，因此 Aed 继续保留 `native/` 自研的 `libghostty-vt` + `aed.terminal` 原生终端。

---

## 一、NSH TSX 核心思维模型（6 条非协商铁律）

NSH 的渲染模型类似 **SolidJS + Tailwind v4 + Rust 原生引擎**，组件函数只在创建时跑一次，**不要用 React 习惯写 TSX**。

### 1. 组件体只跑一次；Props 与信号必须在使用点读取
- **组件体只执行一次**，负责创建 `signal`、注册 `effect`/`cleanup`、返回元素树。之后只有读到了变化信号的**绑定**（JSX 表达式、闭包、`computed`）会局部重算。
- **严禁解构 `props`**（`function Row({ title })` 会在创建瞬间把属性读成死快照；`const { a, ...rest } = props` 同理）。
  - 透传剩余属性必须用 `split(props, ["a"])`（`import { split } from "nsh"`）。
  - 默认值写在读取点：`props.color ?? token("foreground")`。
- **信号判等默认是 `===`**：数组或对象更新必须写新引用（`list.update((xs) => [...xs, item])`），绝不 `push` 后再 `set` 原数组；多个相关状态同时变更使用 `batch(() => { ... })`。

### 2. 控制流与虚拟列表（`<If>` / `<Each>` / `<List>`）
- `<If>` 与 `<Each>` 是编译器注入的全局宏，**禁止从 `"nsh"` 导入**。
- 面板/分支切换用 `<If when={cond()}>`，不要用 `cond() && <Panel />`（后者每次依赖变化都会重建子节点并丢失内部状态）。
- 列表用 `<Each of={items()} key={(x) => x.id}>{(item, idx) => ...}</Each>`，不要用 `.map()`；回调收到的是 **accessor 函数**，必须调用 `item()`。
- 长列表（搜索结果、诊断列表、日志）用 `<List each={rows()} keyExtractor={(r) => r.id} estimatedItemSize={32}>`。`<List>` 会回收复用单元格：**绝不能在行渲染函数内部创建 `signal()` 或在顶部读取 `const x = row().x`**，行状态必须放在外部按 `id` 索引的数据里。
- **裸文本规则**：所有文字必须包在 `<Text>` 内。`<View>hi</View>` 在 `nsh build` 报错，`<Button>hi</Button>` 不会报错但**静默不显示**。

### 3. `effect`、`cleanup` 与 `resource`
- `effect(fn)` **无依赖数组**，只追踪同步阶段读取的信号（`await` 之后不追踪）。清理函数使用 `cleanup(() => ...)` 或直接从 `effect` 返回。
- 异步拉取/防抖加载优先使用 `resource(source, async (src, { signal: abort }) => ...)`，自动取消过期任务并提供 `state()`、`refetch()`、`mutate()`。
- 在 `effect` 中启动的长寿命子进程（`process.spawn`）会在下次 `effect` 运行时被宿主结束，需通过 `setTimeout(..., 0)` 移出本次同步运行（见 `DESIGN.md` 踩坑记录 #8）。

### 4. 单对象事件载荷 & 事前声明的决策 Props
- 所有事件回调只接收单个事件对象（事件参数可安全解构）：`onChange={({ value }) => ...}`、`onOpenChange={({ open, reason }) => ...}`。
- **主线程永不等待 JS 回调**：需要立刻决定能否关闭/返回/禁用的行为，必须是事前设置的 prop（如 `closeOnEscape`、`closeOnBackdropPress`、`disabled`、`popOnBack`），没有返回 `boolean` 的同步拦截回调。

### 5. `nsh/base` 零样式边界 + 原生状态类（Gallery 核心性能秘诀）
- `nsh/base` 只负责行为（焦点、键盘导航、浮层定位、虚拟化、无障碍语义），**不自带任何外观**。
- 所有视觉样式应通过语义 Token（`bg-background`、`text-foreground`、`bg-primary`、`border-border`、`bg-card`、`bg-popover`、`bg-accent`、`text-muted-foreground`、`outline-ring`）沉淀到应用 `src/ui.tsx` 中，业务代码不写裸 `#hex` 与调色板色阶（主题定义本身与语义数据色除外）。
- **原生状态类零 JS 往返**：`hover:`、`active:`、`focus:`、`focus-visible:`、`selected:`、`checked:`、`disabled:`、`aria-expanded:` 以及 `group` 联动类（`group-selected:`、`group-focus:`、`group-aria-expanded:`）全部在 Rust 原生层直接求值，不需要为每行建 `isSelected` / `isExpanded` 信号或 `computed`。

### 6. Rust + TSX 混合架构边界与三步工具链
- `native/src/lib.rs` 通过 `#[native_module("aed/native")]` 导出三类绑定：
  - `#[component]`（原生/自绘视图）
  - `#[module]`（无状态导出函数，如 `highlightCode`、`setTokens`）
  - `#[class]`（带生命周期实例，如 `TerminalSession`）
- **Rust 签名决定 TS 调用方式**：普通 `fn` → 同步；`cx: &mut ModuleCx` → 随 UI 提交按序执行的 Op；`async fn` → 引擎线程 Task 返回 `Promise`（重 CPU / 阻塞 I/O 放入 `nsh_core::prelude::blocking`）。
- **三步验收矩阵**（缺一不可）：
  - `nsh check`：检查 Rust crate + 生成 `.nsh/types/` + TypeScript 类型检查（捕获错 prop、类型错误、未定义全局对象）。
  - `nsh build`：打包 QuickJS 字节码并校验静态 Tailwind 类名（**捕获未知 Tailwind class 告警**、`<View>` 裸文本、`nsh.json` 字段拼写、函数参数解构告警）。
  - `nsh test`：执行 Rust `cargo test` + TSX 加固模式单测/无头 E2E（捕获 `effect` 死循环与 `eval`/`new Function` 违规）。

---

## 二、Gallery (`e626a8d`) 成熟样板与 Aed 复用对照

| Gallery 源文件 | 核心模式与关键 API | 对 Aed 的直接指导 |
|---|---|---|
| `demos/EditorDemo.tsx` | **查找替换浮条**：`<Input>` + `Aa`/`W`/`.*` 开关传入 `EditorSearch`（`query`, `caseSensitive`, `wholeWord`, `regex`），接 `onFindWithSelection`、`editor.replace()`、`editor.replaceAll()` | 替换 Aed 仅支持大小写不敏感纯查找的 `FindBar`，直接接入正则/全词/大小写与替换行 |
| `demos/EditorDemo.tsx` | **Gutter 变更条 + Overview Ruler**：`EditorDecoration` 传入 `gutter: { style/class, placement }`（删除用 `"before"`）与 `overviewRuler: { lane: "left" \| "right" }`，配合 `gutterDecorationsWidth` | 在文本高亮之外直接叠加 Git/未保存行变更指示，无需改底层编辑器 |
| `demos/EditorDemo.tsx` | **原生右键菜单**：`onContextMenu={(e) => Menu.popup(items, { x: e.x, y: e.y })}` 调 `nsh/desktop` `Menu.popup` 执行 `cut`/`copy`/`paste`/`selectAll`/`toggleComment`/`foldAll`/`unfoldAll` | 直接复用系统原生上下文菜单 |
| `demos/EditorDemo.tsx` | **多光标状态栏**：`onSelectionChange` 读取 `selections.length`，多于 1 个时展示 `· N carets` | 在状态栏 `Ln X, Col Y` 后直观反馈 `⌥-点击` / `⌘D` 多光标状态 |
| `demos/Dock.tsx` | **`DockArea` 多栏分屏与 Tab 拖拽**：`center` 树（`split` / `tabs`）+ `left`/`right`/`bottom` dock，`renderPanel` 按 panel key 保活 | 下一阶段多栏分屏、Markdown 源码与预览并排、拖拽 Tab 拆栏直接用 `DockArea` 承接，不自建分栏拖拽 |
| `demos/DiffDemo.tsx` | **交互式 `DiffView`**：接 `onStatsChange` 统计 `+N −M` 与 hunks；`nextHunk`/`previousHunk`、`expandAll`/`collapseAll`、`renderHunkActions` + `revertHunk` + `onChange` 写回 | 让 Diff 视图支持跳块、全展/全折与单块一键回滚 |
| `demos/TreeDemo.tsx` + `nsh-gallery-ui/tree.tsx` | **零信号虚拟化树行**：`itemClass="group selected:... focus:..."` + `group-aria-expanded:rotate-90` + `group-selected:...`，用 `TreeRef.revealItem(id)` 自动展开定位 | 删去 `Sidebar` 行内 `isExpanded`/`isSelected` 冗余 `computed`，接入 `revealItem` 跟随选中文件 |
| `demos/CommandDemo.tsx` + `nsh-gallery-ui/command.tsx` | **零信号 `Command` 高亮**：用 `itemClass="group focus:..."` 原生控制高亮行，不维护 `highlightedId` signal | 删去 `CommandPalette` 里的 `highlightedId` 信号与 `onHighlightChange` |
| `demos/Menus.tsx` + `nsh-gallery-ui/popup.tsx` | **组件内右键 & 菜单动画**：行级右键包 `<ContextMenu>`，勾选项用 `indicatorClass="group"` + `group-checked:` | 后续文件树右键（新建/重命名/删除/Reveal in Finder）直接用 `<ContextMenu>` 或 `Menu.popup` |
| `demos/TextViewDemo.tsx` | **原生文档组件 `<TextView>`**：原生渲染 Markdown/HTML/代码块与可选区复制 | 轻量 Hover 文档卡片、快速提示直接用 `<TextView>`，不再另开 WebView |
| `nsh-gallery-ui/scrollbar-theme.ts` | **全局悬停滚动条**：`Scrollbar.setTheme({ mode: "hover", vertical: ..., horizontal: ... })` | 在应用启动时统一配置符合 Industrial 语言的悬停细滚动条 |
