// The sidebar (DESIGN.md「界面设计语言（macOS）」): the folder's name, All /
// Changed, and its files as a tree on the sidebar's plane; and the command
// menu (Quick Open ⌘P, the palette ⇧⌘P).
import path from "path";
import { Clipboard, computed, effect, signal, Text, View, type Accessor, type JSX, type Signal } from "nsh";
import { iconForFileName } from "./editor/fileIcon";
import {
  CommandMenu,
  FileTree,
  Segmented,
  showContextMenu,
  TEXT,
  type CommandItem,
  type TreeEntry,
  type TreeItem,
} from "./ui";
import { lookupGitStatus, relativePath, type GitStatusCode } from "./workspace";

export interface SidebarProps {
  root: Accessor<string>;
  filterMode: Signal<"all" | "changed">;
  treeItems: Accessor<TreeItem[]>;
  expandedIds: Signal<string[]>;
  selectedPath: Signal<string | null>;
  gitStatusMap: Accessor<Record<string, GitStatusCode>>;
  /** Why the folder cannot be listed (moved, deleted, unreadable): shown instead of the tree. */
  notice: Accessor<string | null>;
  onSelectFile: (filePath: string, openInDiff?: boolean) => void;
}

function collectFolderIds(items: TreeItem[], out = new Set<string>()): Set<string> {
  for (const item of items) {
    if (item.children !== undefined) {
      out.add(item.id);
      collectFolderIds(item.children, out);
    }
  }
  return out;
}

export function Sidebar(props: SidebarProps): JSX.Element {
  const folderName = computed(() => path.basename(props.root()) || "workspace");
  const folderIds = computed(() => collectFolderIds(props.treeItems()));
  const changedCount = computed(() => Object.keys(props.gitStatusMap()).length);

  // The system's context menu of a file row: open it (or its diff), copy its path.
  const fileMenu = (id: string) => {
    if (folderIds().has(id)) return;
    const changed = !!lookupGitStatus(id, props.root(), props.gitStatusMap());
    showContextMenu([
      { label: "Open", onSelect: () => props.onSelectFile(id) },
      changed && { label: "Open Changes", onSelect: () => props.onSelectFile(id, true) },
      { type: "separator" },
      { label: "Copy Path", onSelect: () => void Clipboard.writeText(id) },
      { label: "Copy Relative Path", onSelect: () => void Clipboard.writeText(relativePath(props.root(), id)) },
    ]);
  };

  return (
    <View class="flex-1 select-none overflow-hidden">
      <View class="h-9 ps-4 pe-2 flex-row items-center gap-2 shrink-0">
        <View testID="sidebar-workspace-title" class="flex-1 min-w-0">
          <Text role="header" class={`${TEXT.headline} text-sidebar-foreground truncate`}>
            {folderName()}
          </Text>
        </View>
        <Segmented
          label="Files to show"
          items={[
            { value: "all", label: "All", testID: "sidebar-filter-all" },
            {
              value: "changed",
              label: changedCount() > 0 ? `Changed ${changedCount()}` : "Changed",
              testID: "sidebar-filter-changed",
            },
          ]}
          value={props.filterMode()}
          onChange={(mode) => props.filterMode.set(mode)}
        />
      </View>

      <If when={props.notice()}>
        {(notice) => (
          <View testID="workspace-notice" class="px-4 py-3">
            <Text class={`${TEXT.footnote} text-muted-foreground`}>{notice()}</Text>
          </View>
        )}
      </If>
      <FileTree
        testID="workspace-tree"
        label={`Files of ${folderName()}`}
        items={props.treeItems()}
        expanded={props.expandedIds()}
        selected={props.selectedPath()}
        onExpandedChange={(expanded) => props.expandedIds.set(expanded)}
        onSelectedChange={(selected) => {
          props.selectedPath.set(selected);
          if (!folderIds().has(selected)) {
            props.onSelectFile(selected, props.filterMode() === "changed");
          }
        }}
        onContextMenu={fileMenu}
        rowOf={(entry: TreeEntry) => ({
          icon: entry.folder ? "folder" : iconForFileName(entry.label),
          mark: entry.folder ? undefined : lookupGitStatus(entry.id, props.root(), props.gitStatusMap()),
        })}
      />
    </View>
  );
}

export interface CommandPaletteProps {
  open: Signal<boolean>;
  mode: Accessor<"files" | "commands">;
  root: Accessor<string>;
  fileItems: Accessor<CommandItem[]>;
  commandItems: Accessor<CommandItem[]>;
  onSelectFile: (filePath: string) => void;
  onRunCommand: (commandId: string) => void;
  /** The span the toolbar's search field centres in (`paletteInsets`): the panel centres over the same span. */
  insets: Accessor<{ start: number; end: number }>;
}

/**
 * The toolbar's search field centres between the toolbar's own insets, in
 * the content column: `columnStart` (the sidebar's width while it shows, else
 * 0) plus the toolbar's `leading` (room for the traffic lights when no
 * sidebar is beside it), and its end inset. The ⌘P panel takes the same span.
 */
export function paletteInsets(columnStart: number, toolbarLeading: number, toolbarEnd: number): { start: number; end: number } {
  return { start: columnStart + toolbarLeading, end: toolbarEnd };
}

function placeholderFor(isFiles: boolean, root: string): string {
  if (!isFiles) return "Run a Command";
  if (!root) return "Open a Recent Folder";
  return `Search ${path.basename(root) || "Files"}`;
}

/** Quick Open (files of the folder, or recent folders) and the command palette. */
export function CommandPalette(props: CommandPaletteProps): JSX.Element {
  const query = signal("");
  effect(() => {
    if (props.open()) query.set("");
  });
  const isFiles = computed(() => props.mode() === "files");
  return (
    <CommandMenu
      testID="command-palette"
      open={props.open()}
      insets={props.insets()}
      items={isFiles() ? props.fileItems() : props.commandItems()}
      query={query()}
      placeholder={placeholderFor(isFiles(), props.root())}
      iconOf={(entry) => {
        if (!isFiles()) return null;
        return props.root() ? iconForFileName(entry.label) : "folder";
      }}
      onQueryChange={(q) => query.set(q)}
      onSelect={(id) => {
        props.open.set(false);
        if (isFiles()) props.onSelectFile(id);
        else props.onRunCommand(id);
      }}
      onClose={() => props.open.set(false)}
    />
  );
}
