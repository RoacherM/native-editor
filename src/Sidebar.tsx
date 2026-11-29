import {
  cleanup,
  computed,
  effect,
  keymap,
  signal,
  Text,
  View,
  type Accessor,
  type InputRef,
  type JSX,
  type Point,
  type Signal,
} from "nsh";
import {
  Command,
  Input,
  Tree,
  type CommandEntry,
  type CommandGroup,
  type CommandItem,
  type TreeEntry,
  type TreeItem,
  type TreeRef,
} from "nsh/base";
import { parseGotoLineQuery } from "./editorExtras";
import { FileBadge, Icon } from "./icons";
import { EDITOR_THEMES, type EditorTheme } from "./themes";
import { IconButton, IconToggle, IconToggleGroup, Keycap, ModalShell } from "./ui";
import { lookupGitStatus, type GitStatusCode } from "./workspace";

export interface SidebarProps {
  root: Accessor<string>;
  branch?: Accessor<string>;
  filterMode: Signal<"all" | "changed">;
  treeItems: Accessor<TreeItem[]>;
  expandedIds: Signal<string[]>;
  selectedPath: Signal<string | null>;
  gitStatusMap: Accessor<Record<string, GitStatusCode>>;
  /** Why the folder cannot be listed (moved, deleted, unreadable): shown instead of the tree. */
  notice: Accessor<string | null>;
  theme?: Accessor<EditorTheme>;
  onSelectFile: (filePath: string, openInDiff?: boolean) => void;
  onRowContextMenu?: (targetPath: string, isFolder: boolean, at: Point) => void;
  onRootContextMenu?: (at: Point) => void;
  onRequestRename?: (targetPath: string) => void;
  onRequestTrash?: (targetPath: string) => void;
}

export interface CommandPaletteProps {
  open: Signal<boolean>;
  mode: Accessor<"files" | "commands">;
  root: Accessor<string>;
  fileItems: Accessor<CommandItem[]>;
  commandItems: Accessor<CommandItem[]>;
  theme?: Accessor<EditorTheme>;
  activeFileName?: Accessor<string | undefined>;
  initialQuery?: Accessor<string>;
  onSwitchMode?: (mode: "files" | "commands") => void;
  onSelectFile: (filePath: string) => void;
  onRunCommand: (commandId: string) => void;
}

const GIT_STATUS_LIGHT: Partial<Record<GitStatusCode, string>> = {
  M: "#b45309",
  A: "#16a34a",
  U: "#16a34a",
  D: "#dc2626",
};

const GIT_STATUS_DARK: Partial<Record<GitStatusCode, string>> = {
  M: "#e0a96d",
  A: "#4cc38a",
  U: "#4cc38a",
  D: "#e5484d",
};

function getGitStatusColor(
  status: GitStatusCode | undefined,
  theme: EditorTheme,
): string {
  if (!status) return theme.ui.mutedForeground;
  const palette = theme.appearance === "light" ? GIT_STATUS_LIGHT : GIT_STATUS_DARK;
  return palette[status] ?? theme.ui.mutedForeground;
}

function collectFolderAndLeafIds(
  items: TreeItem[],
  folders = new Set<string>(),
  leaves = new Set<string>(),
): { folders: Set<string>; leaves: Set<string> } {
  for (const item of items) {
    if (item.children !== undefined) {
      folders.add(item.id);
      collectFolderAndLeafIds(item.children, folders, leaves);
    } else if (!item.disabled) {
      leaves.add(item.id);
    }
  }
  return { folders, leaves };
}

function collectAncestorFolderIds(items: readonly TreeItem[], out: string[] = []): string[] {
  for (const item of items) {
    if (item.children && item.children.length > 0) {
      out.push(item.id);
      collectAncestorFolderIds(item.children, out);
    }
  }
  return out;
}

function filterTreeItem(item: TreeItem, needle: string): TreeItem | null {
  if (item.disabled) return null;
  if (item.children === undefined) {
    return item.label.toLowerCase().includes(needle) ? item : null;
  }
  const children = filterTreeItemsByNeedle(item.children, needle);
  if (children.length > 0) return { ...item, children };
  return item.label.toLowerCase().includes(needle) ? { ...item, children: [] } : null;
}

function filterTreeItemsByNeedle(items: readonly TreeItem[], needle: string): TreeItem[] {
  const out: TreeItem[] = [];
  for (const item of items) {
    const kept = filterTreeItem(item, needle);
    if (kept) out.push(kept);
  }
  return out;
}

/** Recursively filter tree items by label while retaining ancestor directories of matches. */
export function filterTreeItems(items: readonly TreeItem[], query: string): TreeItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return items as TreeItem[];
  return filterTreeItemsByNeedle(items, needle);
}

export function resolveWorkspaceFolderName(root: string): string {
  const parts = root.split("/").filter(Boolean);
  return parts[parts.length - 1] || "workspace";
}

export function resolveChangedEmptyMessage(branch: string | undefined): string {
  if (branch === undefined) return "No uncommitted changes";
  return branch.length > 0 ? "No uncommitted changes" : "Not a Git repository";
}

export interface TreeRowContext {
  statusMap: Accessor<Record<string, GitStatusCode>>;
  isChanged: Accessor<boolean>;
  root: Accessor<string>;
  theme: Accessor<EditorTheme>;
  onSelectRow?: (targetPath: string) => void;
  onRowContextMenu?: (targetPath: string, isFolder: boolean, at: Point) => void;
}

/**
 * The sidebar's metrics are AppKit's default source-list row size, as Peek's NSOutlineView reads them
 * (hyoban/mygo internal/darwin/sourcelist.go `rowSize`: 13pt text, 16pt icons) in a 28pt row.
 */
export const TREE_ROW_HEIGHT = 28;
export const TREE_FILE_ICON_SIZE = 16;
export const TREE_ROW_LABEL_CLASS = "truncate text-[13px] flex-1 font-normal group-selected:font-medium";

export const TREE_ITEM_CLASS =
  "group h-7 rounded-md transition-colors duration-100 motion-reduce:transition-none " +
  "hover:bg-foreground/5 selected:bg-foreground/10 " +
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-45";

export const TREE_CHEVRON_CLASS =
  "w-5 items-center justify-center shrink-0 transition-transform duration-150 ease-out " +
  "group-aria-expanded:rotate-90 motion-reduce:transition-none";

function renderDisabledTreeRow(
  entry: TreeEntry,
  theme: Accessor<EditorTheme>,
): JSX.Element {
  return (
    <View
      class="flex-row items-center h-7 pr-2 select-none"
      style={{ paddingLeft: entry.depth * 14 + 8 }}
    >
      <Text
        style={{ color: theme().ui.mutedForeground }}
        class="truncate text-xs italic flex-1"
      >
        {entry.label}
      </Text>
    </View>
  );
}

export function treeRowTextOverflow(
  isChanged: boolean,
): "ellipsis-middle" | "ellipsis" {
  return isChanged ? "ellipsis-middle" : "ellipsis";
}

function TreeRowLeading(props: {
  folder: boolean;
  label: string;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  if (props.folder) {
    return (
      <View class={TREE_CHEVRON_CLASS}>
        <Icon
          name="chevron-right"
          size={12}
          tint={() => props.theme().ui.mutedForeground}
        />
      </View>
    );
  }
  return (
    <FileBadge
      name={props.label}
      size={TREE_FILE_ICON_SIZE}
      color={() => props.theme().ui.mutedForeground}
    />
  );
}

export function renderTreeRow(entry: TreeEntry, ctx: TreeRowContext): JSX.Element {
  if (entry.disabled) return renderDisabledTreeRow(entry, ctx.theme);

  const status = computed(() =>
    entry.folder ? undefined : lookupGitStatus(entry.id, ctx.root(), ctx.statusMap()),
  );

  return (
    <View
      onContextMenu={(e) => {
        ctx.onSelectRow?.(entry.id);
        ctx.onRowContextMenu?.(entry.id, entry.folder, e.pagePosition);
      }}
      class="flex-row items-center h-7 pr-2 select-none gap-2"
      style={{ paddingLeft: entry.depth * 14 + 8 }}
    >
      <TreeRowLeading
        folder={entry.folder}
        label={entry.label}
        theme={ctx.theme}
      />
      <Text
        style={{
          color: ctx.theme().ui.foreground,
          numberOfLines: 1,
          textOverflow: treeRowTextOverflow(ctx.isChanged()),
        }}
        class={TREE_ROW_LABEL_CLASS}
      >
        {entry.label}
      </Text>
      <If when={status()}>
        {(code) => (
          <Text
            style={{ color: getGitStatusColor(code(), ctx.theme()) }}
            class="w-4 text-center text-[11px] font-semibold ml-1"
          >
            {code()}
          </Text>
        )}
      </If>
    </View>
  );
}

const TreeView = Tree as unknown as (
  props: import("nsh/base").TreeProps & { rowHeight?: number },
) => JSX.Element;

/** Section heading count: files in view, or changed files while the changed filter is on. */
export function sidebarCountLabel(count: number, mode: "all" | "changed" = "all"): string {
  if (mode === "changed") return count === 0 ? "" : `${count} changed`;
  return count === 1 ? "1 file" : `${count} files`;
}

function SidebarHeader(props: {
  folderName: Accessor<string>;
  filterMode: Signal<"all" | "changed">;
  count: Accessor<number>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const countLabel = computed(() => sidebarCountLabel(props.count(), props.filterMode()));
  return (
    <View
      testID="sidebar-header"
      class="h-8 pl-4 pr-2 flex-row items-center justify-between gap-2 shrink-0"
    >
      <View
        testID="sidebar-workspace-title"
        class="flex-1 min-w-0 flex-row items-baseline gap-2 pr-1"
      >
        <Text
          role="header"
          style={{ color: props.theme().ui.mutedForeground }}
          class="text-[11px] font-semibold truncate shrink"
        >
          {props.folderName()}
        </Text>
        <Text
          testID="sidebar-count"
          style={{ color: props.theme().ui.mutedForeground }}
          class="text-[11px] tabular-nums shrink-0"
        >
          {countLabel()}
        </Text>
      </View>

      <IconToggleGroup testID="sidebar-filter">
        <IconToggle
          icon="files"
          testID="sidebar-filter-all"
          accessibilityLabel="Show all files"
          tooltip="All files"
          pressed={props.filterMode() === "all"}
          onChange={() => props.filterMode.set("all")}
        />
        <IconToggle
          icon="branch"
          testID="sidebar-filter-changed"
          accessibilityLabel="Show changed files"
          tooltip="Changed files"
          pressed={props.filterMode() === "changed"}
          onChange={() => props.filterMode.set("changed")}
        />
      </IconToggleGroup>
    </View>
  );
}

function resolveSidebarTheme(theme?: Accessor<EditorTheme>): EditorTheme {
  return theme ? theme() : EDITOR_THEMES[0];
}

function bindSidebarShortcuts(props: SidebarProps): void {
  const runSelected = (action?: (targetPath: string) => void) => {
    const sel = props.selectedPath();
    if (sel && props.root().length > 0) action?.(sel);
  };
  cleanup(
    keymap.bind(
      {
        f2: () => runSelected(props.onRequestRename),
        "mod+backspace": () => runSelected(props.onRequestTrash),
      },
      { when: "notEditing" },
    ),
  );
}

export function bindSidebarAutoReveal(
  selectedPath: Signal<string | null>,
  filterMode: Signal<"all" | "changed">,
  treeIds: Accessor<{ folders: Set<string>; leaves: Set<string> }>,
  getTreeRef: () => TreeRef | undefined,
): void {
  let lastRevealed = "";
  effect(() => {
    const treeRef = getTreeRef();
    const sel = selectedPath();
    const mode = filterMode();
    const leaves = treeIds().leaves;
    if (!treeRef || !sel || mode !== "all" || !leaves.has(sel)) {
      if (mode !== "all") lastRevealed = "";
      return;
    }
    if (sel === lastRevealed) return;
    lastRevealed = sel;
    treeRef.revealItem(sel);
  });
}

function SidebarFilterBar(props: {
  query: Accessor<string>;
  theme: Accessor<EditorTheme>;
  inputRef: (r: InputRef) => void;
  onQueryChange: (next: string) => void;
  onFocusTree: () => void;
  onFocusInput?: () => void;
  onClear: () => void;
}): JSX.Element {
  const focused = signal(false);
  effect(() => {
    if (!focused()) return;
    const hasQuery = props.query().length > 0;
    cleanup(
      keymap.bind(
        {
          down: () => props.onFocusTree(),
          ...(hasQuery ? { escape: () => props.onClear() } : {}),
        },
        { when: "always" },
      ),
    );
  });
  return (
    <View
      testID="sidebar-filter-bar"
      style={{ borderTopColor: props.theme().ui.border }}
      class="h-9 px-2 flex-row items-center shrink-0 border-t select-none"
    >
      <View
        style={{
          backgroundColor: props.theme().ui.background,
          borderColor: props.theme().ui.border,
        }}
        class="flex-1 h-6 px-2 rounded border flex-row items-center gap-1.5 min-w-0"
      >
        <Icon name="search" size={12} tint={() => props.theme().ui.mutedForeground} />
        <Input
          ref={props.inputRef}
          testID="sidebar-filter-input"
          accessibilityLabel="Filter files"
          placeholder="Filter"
          value={props.query()}
          onFocus={() => focused.set(true)}
          onBlur={() => focused.set(false)}
          onChange={({ value }) => props.onQueryChange(value)}
          style={{
            height: 22,
            color: props.theme().ui.foreground,
            placeholderColor: props.theme().ui.mutedForeground,
          }}
          class="flex-1 min-w-0 h-5 text-xs border-none"
        />
        <If when={props.query().length > 0}>
          <IconButton
            icon="close"
            iconSize={11}
            testID="sidebar-filter-clear"
            accessibilityLabel="Clear filter"
            onPress={() => {
              props.onClear();
              // Return focus to filter input when cleared via pointer button.
              props.onFocusInput?.();
            }}
            class="h-4 w-4"
          />
        </If>
      </View>
    </View>
  );
}

type SidebarBodyMode = "changed-empty" | "filter-empty" | "tree";

function deriveSidebarBodyMode(
  hasNotice: boolean,
  isChanged: boolean,
  rawCount: number,
  filteredCount: number,
  isFiltering: boolean,
): SidebarBodyMode {
  if (!hasNotice && isChanged && rawCount === 0) return "changed-empty";
  if (!hasNotice && isFiltering && filteredCount === 0) return "filter-empty";
  return "tree";
}

function createSidebarFilter(
  treeItems: Accessor<TreeItem[]>,
  expandedIds: Signal<string[]>,
) {
  const query = signal("");
  const filterExpandedIds = signal<string[]>([]);
  const isFiltering = computed(() => query().trim().length > 0);
  const displayedItems = computed(() =>
    isFiltering() ? filterTreeItems(treeItems(), query()) : treeItems(),
  );
  const expanded = computed(() => (isFiltering() ? filterExpandedIds() : expandedIds()));

  let lastFiltered: TreeItem[] | null = null;
  effect(() => {
    if (!isFiltering()) {
      lastFiltered = null;
      return;
    }
    const next = displayedItems();
    if (next === lastFiltered) return;
    lastFiltered = next;
    filterExpandedIds.set(collectAncestorFolderIds(next));
  });

  const setQuery = (next: string) => {
    query.set(next);
    const expandedList = next.trim().length > 0
      ? collectAncestorFolderIds(filterTreeItems(treeItems(), next))
      : [];
    filterExpandedIds.set(expandedList);
  };
  const setExpanded = (next: string[]) => {
    if (isFiltering()) filterExpandedIds.set(next);
    else expandedIds.set(next);
  };
  return { query, isFiltering, displayedItems, expanded, setExpanded, setQuery };
}

function SidebarEmptyState(props: {
  testID: string;
  message: Accessor<string>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  return (
    <View testID={props.testID} class="flex-1 px-4 items-center justify-center">
      <Text style={{ color: props.theme().ui.mutedForeground }} class="text-xs text-center">
        {props.message()}
      </Text>
    </View>
  );
}

export function Sidebar(props: SidebarProps): JSX.Element {
  const theme = computed(() => resolveSidebarTheme(props.theme));
  const folderName = computed(() => resolveWorkspaceFolderName(props.root()));
  const isChanged = computed(() => props.filterMode() === "changed");
  const filter = createSidebarFilter(props.treeItems, props.expandedIds);
  const treeIds = computed(() => collectFolderAndLeafIds(filter.displayedItems()));
  const bodyMode = computed(() =>
    deriveSidebarBodyMode(
      Boolean(props.notice()),
      isChanged(),
      props.treeItems().length,
      filter.displayedItems().length,
      filter.isFiltering(),
    ),
  );
  const changedEmptyMessage = computed(() => resolveChangedEmptyMessage(props.branch?.()));
  const rowCtx: TreeRowContext = {
    statusMap: props.gitStatusMap,
    isChanged,
    root: props.root,
    theme,
    onSelectRow: (targetPath) => props.selectedPath.set(targetPath),
    onRowContextMenu: props.onRowContextMenu,
  };
  let treeRef: TreeRef | undefined;
  let filterInputRef: InputRef | undefined;

  bindSidebarShortcuts(props);
  bindSidebarAutoReveal(props.selectedPath, props.filterMode, treeIds, () => treeRef);

  return (
    <View
      onContextMenu={(e) => props.onRootContextMenu?.(e.pagePosition)}
      style={{ backgroundColor: theme().ui.sidebar }}
      class="flex-1 select-none overflow-hidden"
    >
      <SidebarHeader
        folderName={folderName}
        filterMode={props.filterMode}
        count={() => treeIds().leaves.size}
        theme={theme}
      />

      <If when={props.notice()}>
        {(notice) => (
          <View testID="workspace-notice" class="px-5 py-3">
            <Text style={{ color: theme().ui.mutedForeground }} class="text-xs">
              {notice()}
            </Text>
          </View>
        )}
      </If>

      <If when={bodyMode() === "changed-empty"}>
        <SidebarEmptyState
          testID="sidebar-changed-empty"
          message={changedEmptyMessage}
          theme={theme}
        />
      </If>

      <If when={bodyMode() === "filter-empty"}>
        <SidebarEmptyState
          testID="sidebar-filter-empty"
          message={() => "No matching files"}
          theme={theme}
        />
      </If>

      <If when={bodyMode() === "tree"}>
        <TreeView
          ref={(r) => (treeRef = r)}
          reveal
          testID="workspace-tree"
          rowHeight={TREE_ROW_HEIGHT}
          itemClass={TREE_ITEM_CLASS}
          items={filter.displayedItems()}
          expanded={filter.expanded()}
          selected={props.selectedPath()}
          onExpandedChange={({ expanded }) => filter.setExpanded(expanded)}
          onSelectedChange={({ selected }) => {
            props.selectedPath.set(selected);
            if (!treeIds().folders.has(selected)) {
              props.onSelectFile(selected, isChanged());
            }
          }}
          renderItem={(entry: TreeEntry) => renderTreeRow(entry, rowCtx)}
          listClass="px-2 pb-2 gap-px"
          class="flex-1"
        />
      </If>

      <SidebarFilterBar
        query={filter.query}
        theme={theme}
        inputRef={(r) => (filterInputRef = r)}
        onQueryChange={filter.setQuery}
        onFocusTree={() => treeRef?.focus()}
        onFocusInput={() => filterInputRef?.focus()}
        onClear={() => filter.setQuery("")}
      />
    </View>
  );
}

function CommandGroupHeading(props: {
  group: CommandGroup;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  return (
    <Text
      style={{ color: props.theme().ui.mutedForeground }}
      class="text-[11px] font-medium"
    >
      {props.group.heading}
    </Text>
  );
}

/** A quick-open label `src/ui/Button.tsx` as its name and the folder it sits in (`""` at the root). */
export function splitPaletteLabel(label: string): { name: string; dir: string } {
  const slash = label.lastIndexOf("/");
  if (slash < 0) return { name: label, dir: "" };
  return { name: label.slice(slash + 1), dir: label.slice(0, slash) };
}

function CommandItemRow(props: {
  entry: CommandEntry;
  showFileBadge: Accessor<boolean>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const shortcut = props.entry.shortcut || props.entry.shortcutLabel || "";
  const parts = computed(() =>
    props.showFileBadge() ? splitPaletteLabel(props.entry.label) : { name: props.entry.label, dir: "" },
  );
  return (
    <View class="h-8 px-2.5 flex-row items-center justify-between gap-3 select-none">
      <View class="flex-row items-center gap-2.5 flex-1 min-w-0">
        <If when={props.showFileBadge()}>
          <FileBadge
            name={props.entry.label}
            color={() => props.theme().ui.mutedForeground}
          />
        </If>
        <Text
          style={{ color: props.theme().ui.foreground }}
          class="text-[13px] truncate shrink"
        >
          {parts().name}
        </Text>
        <If when={parts().dir}>
          {(dir) => (
            <Text
              style={{ color: props.theme().ui.mutedForeground, textOverflow: "ellipsis-middle" }}
              class="text-xs truncate flex-1"
            >
              {dir()}
            </Text>
          )}
        </If>
      </View>
      <If when={shortcut.length > 0}>
        <Keycap shortcut={shortcut} />
      </If>
    </View>
  );
}

function resolveCommandPlaceholder(isFiles: boolean, root: string): string {
  if (!isFiles) return "Run a command…";
  if (!root) return "Open a recent folder…";
  return `Search files in ${resolveWorkspaceFolderName(root)}…`;
}

/** The palette's key hints, in place of syntax crammed into the placeholder. */
function PaletteFooter(props: { isFiles: Accessor<boolean>; theme: Accessor<EditorTheme> }): JSX.Element {
  const hint = (keys: string, label: string) => (
    <View class="flex-row items-center gap-1.5">
      <Keycap shortcut={keys} class="h-[18px] px-1 bg-transparent border-border/70" />
      <Text style={{ color: props.theme().ui.mutedForeground }} class="text-[11px]">{label}</Text>
    </View>
  );
  return (
    <View
      testID="command-palette-footer"
      style={{ borderTopColor: props.theme().ui.border }}
      class="h-9 px-3 flex-row items-center gap-4 border-t select-none"
    >
      {hint("↵", "Open")}
      {hint("↑↓", "Navigate")}
      <If when={props.isFiles()}>
        {hint(":", "Go to line")}
        {hint(">", "Commands")}
      </If>
      <View class="flex-1" />
      {hint("esc", "Close")}
    </View>
  );
}

function dispatchCommandSelection(
  id: string,
  isFiles: boolean,
  props: CommandPaletteProps,
): void {
  props.open.set(false);
  if (isFiles) props.onSelectFile(id);
  else props.onRunCommand(id);
}

export function buildGotoLineCommandItem(
  isFiles: boolean,
  activeName: string | undefined,
  rawQuery: string,
): CommandItem | null {
  if (!isFiles || !activeName) return null;
  const parsed = parseGotoLineQuery(rawQuery);
  if (!parsed) return null;
  const colText = parsed.column > 1 ? `, column ${parsed.column}` : "";
  return {
    id: `goto:${parsed.line}:${parsed.column}`,
    label: `Go to ${activeName} line ${parsed.line}${colText}`,
    keywords: [rawQuery.trim(), `:${parsed.line}`, "goto", "line"],
    group: "Navigation",
  };
}

export function handlePaletteQueryChange(
  nextQuery: string,
  isFiles: boolean,
  query: Signal<string>,
  onSwitchMode?: (mode: "files" | "commands") => void,
): void {
  if (isFiles && nextQuery.startsWith(">") && onSwitchMode) {
    onSwitchMode("commands");
    query.set(nextQuery.slice(1));
    return;
  }
  query.set(nextQuery);
}

export function CommandPalette(props: CommandPaletteProps): JSX.Element {
  const query = signal("");
  const theme = computed(() => resolveSidebarTheme(props.theme));

  const isFiles = computed(() => props.mode() === "files");
  const showFileBadge = computed(() => isFiles() && props.root().length > 0);
  const gotoItem = computed<CommandItem | null>(() =>
    buildGotoLineCommandItem(isFiles(), props.activeFileName?.(), query()),
  );
  const items = computed(() => {
    if (!isFiles()) return props.commandItems();
    const goto = gotoItem();
    return goto ? [goto, ...props.fileItems()] : props.fileItems();
  });
  const placeholder = computed(() =>
    resolveCommandPlaceholder(isFiles(), props.root()),
  );

  effect(() => {
    if (props.open()) {
      query.set(props.initialQuery?.() ?? "");
    }
  });

  return (
    <ModalShell
      open={props.open}
      variant="palette"
      widthClass="w-[600px]"
      topOffsetClass="mt-20"
      backdropTestID="command-palette-backdrop"
    >
      <Command
        testID="command-palette"
        items={items()}
        query={query()}
        onQueryChange={({ query: q }) =>
          handlePaletteQueryChange(q, isFiles(), query, props.onSwitchMode)
        }
        onSelect={({ id }) => dispatchCommandSelection(id, isFiles(), props)}
        onCancel={() => props.open.set(false)}
        autoFocus
        placeholder={placeholder()}
        searchPrefix={
          <Icon
            name="search"
            size={16}
            tint={() => theme().ui.mutedForeground}
          />
        }
        class="w-full"
        searchBarClass="h-12 px-4 flex-row items-center gap-3 border-b"
        searchBarStyle={{ borderColor: theme().ui.border }}
        searchClass="flex-1 h-10 text-[15px]"
        searchStyle={{
          height: 40,
          color: theme().ui.foreground,
          placeholderColor: theme().ui.mutedForeground,
        }}
        listClass="p-1.5 max-h-[360px]"
        groupClass="px-2.5 pt-2 pb-1"
        separatorClass="my-1 h-px bg-transparent"
        itemClass="group rounded-md transition-colors duration-75 motion-reduce:transition-none hover:bg-foreground/5 focus:bg-primary/15 active:opacity-80"
        footer={<PaletteFooter isFiles={isFiles} theme={theme} />}
        renderGroup={(group) => (
          <CommandGroupHeading group={group} theme={theme} />
        )}
        renderItem={(entry) => (
          <CommandItemRow
            entry={entry}
            showFileBadge={showFileBadge}
            theme={theme}
          />
        )}
        empty={
          <View class="py-10 items-center gap-1">
            <Text style={{ color: theme().ui.foreground }} class="text-[13px]">
              No results
            </Text>
            <Text style={{ color: theme().ui.mutedForeground }} class="text-xs">
              {"Try a different name, or type > for commands"}
            </Text>
          </View>
        }
      />
    </ModalShell>
  );
}
