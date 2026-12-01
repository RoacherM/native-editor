// The editor window's chrome (DESIGN.md「界面设计语言（macOS）」): the toolbar
// over the content column, the document tabs, the status bar, the banners
// above the editor and the page shown while no file is open.
import path from "path";
import { Clipboard, computed, Text, View, type Accessor, type JSX } from "nsh";
import type { PreviewMode } from "../classify";
import {
  Banner,
  Button,
  DocumentTabs,
  EmptyState,
  IconButton,
  Icon,
  SearchField,
  Segmented,
  showContextMenu,
  ShortcutRow,
  TEXT,
  WindowToolbar,
  type SegmentItem,
} from "../ui";
import { formatMediaMeta } from "../PreviewPane";
import { canSaveFile, type LoadedFile } from "../workspace";
import { iconForFileName } from "./fileIcon";

/** Whether the file has a rendered view besides its source (Markdown, Mermaid, tables, HTML, SVG). */
export function hasRichPreview(file?: LoadedFile): boolean {
  if (!file) return false;
  const kind = file.classification.kind;
  if (kind === "markdown" || kind === "mermaid" || kind === "table" || kind === "html") return true;
  return kind === "image" && file.classification.mimeType === "image/svg+xml";
}

/** The views the toolbar's segmented control offers for `file`, none when it has one view. */
function modesFor(file: LoadedFile | undefined): SegmentItem<PreviewMode>[] {
  if (!file) return [];
  if (hasRichPreview(file)) {
    const source = file.classification.kind === "markdown" ? "Markdown" : "Code";
    return [
      { value: "preview", label: "Preview", testID: "mode-preview" },
      { value: "source", label: source, testID: "mode-source" },
    ];
  }
  if (file.mode === "diff" && file.classification.kind !== "diff") {
    return [
      { value: "diff", label: "Diff", testID: "mode-diff" },
      { value: "source", label: "Code", testID: "mode-source" },
    ];
  }
  return [];
}

/**
 * The toolbar over the content column, in three lanes: the sidebar toggle and
 * the window's title (folder or file) at the start, the search field in the
 * middle, the terminal toggle at the end. The two outer lanes share the width
 * left over equally, so the search field stays put whatever the title is or
 * which tab is shown. `leading` leaves room for the traffic lights when no
 * sidebar is beside it. The branch is the status bar's. The panel toggles
 * show (and announce) whether their panel is open.
 */
export function EditorToolbar(props: {
  leading: Accessor<number>;
  root: Accessor<string>;
  activeFile: Accessor<LoadedFile | undefined>;
  sidebarOpen: Accessor<boolean>;
  terminalOpen: Accessor<boolean>;
  onToggleSidebar: () => void;
  onToggleTerminal: () => void;
  onQuickOpen: () => void;
}): JSX.Element {
  // Nothing open (the welcome page): no title; the page names Aed itself.
  const title = computed(() => {
    const root = props.root();
    if (root) return path.basename(root) || root;
    return props.activeFile()?.name ?? "";
  });
  return (
    <WindowToolbar leading={props.leading} plane="chrome">
      <View class="flex-1 basis-0 min-w-0 flex-row items-center gap-2">
        <If when={!!props.root()}>
          <IconButton
            testID="titlebar-toggle-sidebar"
            icon="sidebar"
            label="Toggle Sidebar"
            shortcut="⌘B"
            selected={props.sidebarOpen()}
            onPress={props.onToggleSidebar}
          />
        </If>
        <Text testID="toolbar-title" class={`${TEXT.headline} text-foreground truncate min-w-0 px-1`}>
          {title()}
        </Text>
      </View>
      <SearchField testID="titlebar-quick-open" label={props.root() ? "Search Files" : "Open Recent"} keys="⌘P" onPress={props.onQuickOpen} />
      <View class="flex-1 basis-0 min-w-0 flex-row items-center justify-end">
        <IconButton
          testID="titlebar-toggle-terminal"
          icon="terminal"
          label="Toggle Terminal"
          shortcut="⌘J"
          selected={props.terminalOpen()}
          onPress={props.onToggleTerminal}
        />
      </View>
    </WindowToolbar>
  );
}

/** The open files of the window, as document tabs. */
export function TabBar(props: {
  tabs: Accessor<string[]>;
  activePath: Accessor<string | null>;
  loadedFiles: Accessor<Record<string, LoadedFile>>;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onCloseOthers: (path: string) => void;
  /** The file shown: its views (Preview / Code) sit at the end of the row, as an editor's actions do. */
  activeFile: Accessor<LoadedFile | undefined>;
  onModeChange: (mode: PreviewMode) => void;
}): JSX.Element {
  const modes = computed(() => modesFor(props.activeFile()));
  // The system's context menu of a tab.
  const tabMenu = (p: string) =>
    showContextMenu([
      { label: "Close Tab", shortcut: "mod+w", onSelect: () => props.onClose(p) },
      { label: "Close Other Tabs", onSelect: () => props.onCloseOthers(p) },
      { type: "separator" },
      { label: "Copy Path", onSelect: () => void Clipboard.writeText(p) },
    ]);
  const tabs = computed(() =>
    props.tabs().map((p) => {
      const file = props.loadedFiles()[p];
      const label = file?.name || path.basename(p) || p;
      return { id: p, label, icon: iconForFileName(label), dirty: !!file?.dirty };
    })
  );
  return (
    <If when={tabs().length > 0}>
      <View testID="tab-bar" class="h-[30px] shrink-0 flex-row items-center bg-chrome border-b border-border select-none">
        <DocumentTabs
          tabs={tabs()}
          selected={props.activePath()}
          onSelect={props.onSelect}
          onClose={props.onClose}
          onContextMenu={tabMenu}
        />
        <If when={modes().length > 0}>
          <View class="pe-1.5 shrink-0">
            <Segmented
              label="View"
              items={modes()}
              value={props.activeFile()?.mode ?? null}
              onChange={props.onModeChange}
            />
          </View>
        </If>
      </View>
    </If>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What the status bar says about the file shown. */
export function describeActiveFile(file: LoadedFile | undefined, line: number, col: number): string {
  if (!file) return "";
  const size = formatBytes(file.size);
  const kind = file.classification.kind;
  if (kind === "image" || kind === "video" || kind === "audio") {
    return `${file.relPath} · ${size} · ${formatMediaMeta(file)}`;
  }
  if (kind === "quicklook") {
    const ext = file.name.split(".").pop()?.toUpperCase() || "PDF";
    return `${file.relPath} · ${size} · ${ext}`;
  }
  if (kind === "table") return `${file.relPath} · ${file.tableData?.rows.length ?? 0} rows`;
  if (kind === "code" || kind === "markdown" || kind === "mermaid") {
    const lang = file.classification.language || kind;
    return `${file.relPath} · ${size} · Ln ${line}, Col ${col} · ${lang}`;
  }
  return `${file.relPath} · ${size}`;
}

/** The read-only status bar: the branch, then what the file shown is and where the caret is. */
export function StatusBar(props: {
  root: Accessor<string>;
  branch: Accessor<string>;
  changedCount: Accessor<number>;
  activeFile: Accessor<LoadedFile | undefined>;
  line: Accessor<number>;
  col: Accessor<number>;
}): JSX.Element {
  const info = computed(() => describeActiveFile(props.activeFile(), props.line(), props.col()));
  // The welcome page has nothing to report: no empty strip under it.
  return (
    <If when={!!props.root() || !!props.activeFile()}>
      <View testID="status-bar" class="h-[22px] px-3 shrink-0 flex-row items-center gap-3 bg-status-bar border-t border-border select-none">
        <If when={!!props.root() && !!props.branch()}>
          <View class="flex-row items-center gap-1">
            <Icon name="branch" size={12} tone="status" />
            <Text class={`${TEXT.caption} text-status-bar-foreground`}>
              {`${props.branch()}${props.changedCount() > 0 ? "*" : ""}`}
            </Text>
          </View>
        </If>
        <View class="flex-1" />
        <Text class={`${TEXT.caption} text-status-bar-foreground truncate tabular-nums`}>{info()}</Text>
      </View>
    </If>
  );
}

/** The tab's copy has unsaved edits and the disk has a newer version. */
export function DiskConflictBanner(props: {
  file: Accessor<LoadedFile | undefined>;
  onResolve: (choice: "reload" | "keep") => void;
}): JSX.Element {
  const shown = computed(() => {
    const f = props.file();
    return f && f.dirty && f.diskChanged ? f : null;
  });
  return (
    <If when={shown()}>
      {(file) => (
        <Banner testID="disk-conflict-banner" tone="warning" message={`${file().name} changed on disk. Your edits are not saved yet.`}>
          <Button testID="disk-conflict-keep-btn" size="sm" label="Keep My Edits" onPress={() => props.onResolve("keep")} />
          <Button testID="disk-conflict-reload-btn" size="sm" variant="primary" label="Reload from Disk" onPress={() => props.onResolve("reload")} />
        </Banner>
      )}
    </If>
  );
}

/** A one-line error above the editor, until dismissed: `<id>-banner`, `<id>-dismiss-btn`. */
export function ErrorNotice(props: { id: string; message: Accessor<string | null>; onDismiss: () => void }): JSX.Element {
  return (
    <If when={props.message()}>
      {(message) => (
        <Banner testID={`${props.id}-banner`} tone="error" message={message()}>
          <Button testID={`${props.id}-dismiss-btn`} size="sm" label="Dismiss" onPress={props.onDismiss} />
        </Banner>
      )}
    </If>
  );
}

/**
 * The active copy cannot be saved where it came from: its file was moved or
 * deleted (Save As or Close), its last save failed, or it is read-only (not
 * UTF-8, too large).
 */
export function FileNoticeBanner(props: {
  file: Accessor<LoadedFile | undefined>;
  onSaveAs: (filePath: string) => void;
  onClose: (filePath: string) => void;
  onDismissSaveError: () => void;
}): JSX.Element {
  const saveError = computed(() => props.file()?.saveError ?? null);
  const readOnly = computed(() => (saveError() ? null : props.file()?.readOnly ?? null));
  const missing = computed(() => {
    const f = props.file();
    return f?.diskMissing ? f : null;
  });
  return (
    <View>
      <If when={missing()}>
        {(file) => (
          <Banner testID="file-missing-banner" tone="warning" message={`${file().name} was moved or deleted.`}>
            <Button testID="file-missing-close-btn" size="sm" label="Close" onPress={() => props.onClose(file().path)} />
            <If when={canSaveFile(file())}>
              <Button testID="file-missing-save-as-btn" size="sm" variant="primary" label="Save As…" onPress={() => props.onSaveAs(file().path)} />
            </If>
          </Banner>
        )}
      </If>
      <ErrorNotice id="save-error" message={saveError} onDismiss={props.onDismissSaveError} />
      <If when={readOnly()}>
        {(notice) => <Banner testID="read-only-banner" tone="info" message={notice()} />}
      </If>
    </View>
  );
}

/** A folder is open and no file is: what to do next. */
export function EmptyEditorPanel(props: {
  folderName: Accessor<string>;
  onQuickOpen: () => void;
  onOpenFolder: () => void;
  onCloseFolder: () => void;
  onToggleTerminal: () => void;
}): JSX.Element {
  return (
    <EmptyState
      testID="empty-editor-panel"
      icon="files"
      title="No File Open"
      description={`Choose a file in ${props.folderName()}, or search for one.`}
    >
      <View class="w-[260px] gap-0.5">
        <ShortcutRow testID="empty-editor-quick-open" label="Search Files" keys="⌘P" onPress={props.onQuickOpen} />
        <ShortcutRow testID="empty-editor-open-folder" label="Open Folder" keys="⌘O" onPress={props.onOpenFolder} />
        <ShortcutRow testID="empty-editor-close-folder" label="Close Folder" keys="⇧⌘W" onPress={props.onCloseFolder} />
        <ShortcutRow testID="empty-editor-toggle-terminal" label="Toggle Terminal" keys="⌘J" onPress={props.onToggleTerminal} />
      </View>
    </EmptyState>
  );
}
