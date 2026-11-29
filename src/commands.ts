import * as path from "path";
import { cleanup, effect, keymap, type Accessor } from "nsh";
import type { CommandItem } from "nsh/base";
import {
  Application,
  isAvailable as desktopAvailable,
  Menu as DesktopMenu,
  type WindowRef,
} from "nsh/desktop";
import type { PreviewMode } from "./classify";
import { windowTitle } from "./session";

export const MIN_WINDOW_WIDTH = 760;
export const MIN_WINDOW_HEIGHT = 520;
/** The app-drawn title bar (Peek / Xcode unified toolbar height); the traffic lights are centered in it. */
export const TITLEBAR_HEIGHT = 38;
export const OPEN_FOLDER_CMD_ID = "cmd:open-folder";

export interface AppActions {
  toggleSidebar: () => void;
  toggleTerminal: () => void;
  newTerminalTab: () => void;
  openFolder: () => void;
  closeFolder: () => void;
  openQuickOpen: () => void;
  openCommandPalette: () => void;
  openGoToLine: () => void;
  openFontSettings: () => void;
  adjustFontSize: (delta: number) => void;
  resetFont: () => void;
  newUntitled: () => void;
  newWorkspaceFile: () => void;
  newWorkspaceFolder: () => void;
  renameSelectedFile: () => void;
  trashSelectedFile: () => void;
  copyCurrentPath: (relative: boolean) => void;
  revealCurrentInFinder: () => void;
  saveCurrent: () => void;
  saveAsCurrent: () => void;
  saveAll: () => void;
  closeCurrent: () => void;
  reopenClosedTab: () => void;
  selectTabByIndex: (index: number) => void;
  cycleTab: (delta: -1 | 1) => void;
  toggleTheme: () => void;
  togglePreviewSource: () => void;
  toggleSoftWrap: () => void;
  refresh: () => void;
  setMode: (mode: PreviewMode) => void;
  quit: () => void;
}

export const BUILT_IN_COMMANDS: readonly CommandItem[] = [
  { id: "configure-font", label: "Preferences: Theme, Font & Terminal...", shortcut: "mod+,", keywords: ["font", "size", "family", "theme", "color", "shell", "preferences", "settings"] },
  { id: "font-size-inc", label: "View: Increase Font Size", shortcut: "mod+=", keywords: ["font", "zoom", "larger"] },
  { id: "font-size-dec", label: "View: Decrease Font Size", shortcut: "mod+-", keywords: ["font", "zoom", "smaller"] },
  { id: "toggle-sidebar", label: "View: Show / Hide Sidebar", shortcut: "mod+b", keywords: ["sidebar", "explorer", "toggle"] },
  { id: "toggle-terminal", label: "View: Show / Hide Terminal", shortcut: "mod+j", keywords: ["terminal", "pty", "console", "toggle"] },
  { id: "new-terminal-tab", label: "View: New Terminal Tab", shortcut: "ctrl+shift+`", keywords: ["terminal", "tab", "new", "shell"] },
  { id: "toggle-preview", label: "View: Toggle Preview / Source", shortcut: "mod+shift+v", keywords: ["preview", "markdown", "source"] },
  { id: "toggle-word-wrap", label: "View: Toggle Word Wrap", shortcut: "alt+z", keywords: ["wrap", "soft", "line"] },
  { id: "go-to-line", label: "Go: Go to Line...", shortcut: "ctrl+g", keywords: ["goto", "line", "jump"] },
  { id: "next-tab", label: "View: Next Tab", shortcut: "mod+shift+]", keywords: ["tab", "next"] },
  { id: "prev-tab", label: "View: Previous Tab", shortcut: "mod+shift+[", keywords: ["tab", "previous"] },
  { id: "reopen-closed-tab", label: "View: Reopen Closed Tab", shortcut: "mod+shift+t", keywords: ["reopen", "tab", "closed", "undo"] },
  { id: "new-file", label: "File: New Untitled File", shortcut: "mod+n", keywords: ["new", "untitled", "buffer", "file"] },
  { id: "new-workspace-file", label: "Explorer: New File...", keywords: ["new", "file", "create"] },
  { id: "new-workspace-folder", label: "Explorer: New Folder...", keywords: ["new", "folder", "mkdir", "create"] },
  { id: "rename-file", label: "Explorer: Rename...", keywords: ["rename", "move"] },
  { id: "trash-file", label: "Explorer: Move to Trash", keywords: ["delete", "trash", "remove"] },
  { id: "copy-path", label: "File: Copy Path", keywords: ["copy", "path", "clipboard"] },
  { id: "copy-relative-path", label: "File: Copy Relative Path", keywords: ["copy", "relative", "path"] },
  { id: "reveal-in-finder", label: "File: Reveal in Finder", keywords: ["finder", "reveal", "open"] },
  { id: "open-folder", label: "File: Open Folder...", shortcut: "mod+o", keywords: ["open", "folder", "workspace"] },
  { id: "close-folder", label: "File: Close Folder", shortcut: "mod+shift+w", keywords: ["close", "folder", "workspace", "welcome", "home"] },
  { id: "save-file", label: "File: Save Current File", shortcut: "mod+s", keywords: ["save", "write"] },
  { id: "save-as", label: "File: Save As...", shortcut: "mod+shift+s", keywords: ["save", "copy", "rename"] },
  { id: "save-all", label: "File: Save All", shortcut: "mod+alt+s", keywords: ["save", "all"] },
  { id: "close-tab", label: "View: Close Current Tab", shortcut: "mod+w", keywords: ["close", "tab"] },
  { id: "quit", label: "File: Quit Aed", shortcut: "mod+q", keywords: ["quit", "exit"] },
  { id: "toggle-theme", label: "Preferences: Cycle Color Theme", keywords: ["theme", "light", "dark", "color"] },
  { id: "refresh-workspace", label: "Explorer: Refresh Workspace", shortcut: "mod+r", keywords: ["refresh", "reload"] },
  { id: "mode-preview", label: "View: Switch to Preview Mode", keywords: ["preview"] },
  { id: "mode-source", label: "View: Switch to Source Mode", keywords: ["source", "code"] },
  { id: "mode-diff", label: "View: Switch to Diff Mode", keywords: ["diff", "git"] },
];

const COMMAND_HANDLERS: Record<string, (actions: AppActions) => void> = {
  "configure-font": (a) => a.openFontSettings(),
  "font-size-inc": (a) => a.adjustFontSize(1),
  "font-size-dec": (a) => a.adjustFontSize(-1),
  "toggle-sidebar": (a) => a.toggleSidebar(),
  "toggle-terminal": (a) => a.toggleTerminal(),
  "new-terminal-tab": (a) => a.newTerminalTab(),
  "toggle-preview": (a) => a.togglePreviewSource(),
  "toggle-word-wrap": (a) => a.toggleSoftWrap(),
  "go-to-line": (a) => a.openGoToLine(),
  "next-tab": (a) => a.cycleTab(1),
  "prev-tab": (a) => a.cycleTab(-1),
  "reopen-closed-tab": (a) => a.reopenClosedTab(),
  "new-file": (a) => a.newUntitled(),
  "new-workspace-file": (a) => a.newWorkspaceFile(),
  "new-workspace-folder": (a) => a.newWorkspaceFolder(),
  "rename-file": (a) => a.renameSelectedFile(),
  "trash-file": (a) => a.trashSelectedFile(),
  "copy-path": (a) => a.copyCurrentPath(false),
  "copy-relative-path": (a) => a.copyCurrentPath(true),
  "reveal-in-finder": (a) => a.revealCurrentInFinder(),
  "open-folder": (a) => a.openFolder(),
  "close-folder": (a) => a.closeFolder(),
  "save-file": (a) => a.saveCurrent(),
  "save-as": (a) => a.saveAsCurrent(),
  "save-all": (a) => a.saveAll(),
  "close-tab": (a) => a.closeCurrent(),
  quit: (a) => a.quit(),
  "toggle-theme": (a) => a.toggleTheme(),
  "refresh-workspace": (a) => a.refresh(),
  "mode-preview": (a) => a.setMode("preview"),
  "mode-source": (a) => a.setMode("source"),
  "mode-diff": (a) => a.setMode("diff"),
};

export function runBuiltInCommand(commandId: string, actions: AppActions): void {
  COMMAND_HANDLERS[commandId]?.(actions);
}

/** Build Quick Open items; when no folder is open, list recent folders plus `Open Folder…`. */
export function buildQuickOpenItems(
  workspaceRoot: string,
  commandItems: CommandItem[],
  recentWorkspaces: readonly string[],
): CommandItem[] {
  if (workspaceRoot.length > 0) return commandItems;
  const recent: CommandItem[] = recentWorkspaces.map((ws) => {
    const base = path.basename(ws) || ws;
    return {
      id: `recent:${ws}`,
      label: `${base} — ${ws}`,
      keywords: [base, ws],
      group: "Recent Workspaces",
    };
  });
  return [
    ...recent,
    {
      id: OPEN_FOLDER_CMD_ID,
      label: "Open Folder…",
      shortcut: "mod+o",
      keywords: ["open", "folder", "workspace"],
      group: "Actions",
    },
  ];
}

export function bindAppShortcuts(actions: AppActions): () => void {
  const unbindApp = keymap.bind({
    "mod+p": () => actions.openQuickOpen(),
    "mod+k": () => actions.openQuickOpen(),
    "mod+shift+p": () => actions.openCommandPalette(),
    "ctrl+g": () => actions.openGoToLine(),
    "mod+,": () => actions.openFontSettings(),
    "mod+b": () => actions.toggleSidebar(),
    "ctrl+mod+s": () => actions.toggleSidebar(),
    "mod+j": () => actions.toggleTerminal(),
    "ctrl+`": () => actions.toggleTerminal(),
    "ctrl+shift+`": () => actions.newTerminalTab(),
    "mod+s": () => actions.saveCurrent(),
    "mod+shift+s": () => actions.saveAsCurrent(),
    "mod+alt+s": () => actions.saveAll(),
    "mod+n": () => actions.newUntitled(),
    "mod+w": () => actions.closeCurrent(),
    "mod+shift+t": () => actions.reopenClosedTab(),
    "mod+shift+w": () => actions.closeFolder(),
    "mod+shift+]": () => actions.cycleTab(1),
    "mod+shift+[": () => actions.cycleTab(-1),
    "mod+1": () => actions.selectTabByIndex(0),
    "mod+2": () => actions.selectTabByIndex(1),
    "mod+3": () => actions.selectTabByIndex(2),
    "mod+4": () => actions.selectTabByIndex(3),
    "mod+5": () => actions.selectTabByIndex(4),
    "mod+6": () => actions.selectTabByIndex(5),
    "mod+7": () => actions.selectTabByIndex(6),
    "mod+8": () => actions.selectTabByIndex(7),
    "mod+9": () => actions.selectTabByIndex(8),
    "mod+o": () => actions.openFolder(),
    "mod+r": () => actions.refresh(),
    "mod+=": () => actions.adjustFontSize(1),
    "mod+-": () => actions.adjustFontSize(-1),
    "mod+0": () => actions.resetFont(),
  });
  const unbindEditorOverrides = keymap.bind(
    {
      "mod+shift+v": () => actions.togglePreviewSource(),
      "alt+z": () => actions.toggleSoftWrap(),
    },
    { when: "always" },
  );
  return () => {
    unbindEditorOverrides();
    unbindApp();
  };
}

/** What the window's panels and document state allow now: the menu bar names each toggle and grays out unavailable actions. */
export interface PanelState {
  sidebar: boolean;
  terminal: boolean;
  hasFolder: boolean;
  tabCount?: number;
  hasDirty?: boolean;
  canSave?: boolean;
  canSaveAs?: boolean;
  canGoToLine?: boolean;
  canTogglePreview?: boolean;
  canToggleWordWrap?: boolean;
  canReopenClosedTab?: boolean;
}

/** "Show X" or "Hide X": the action a click takes, as Peek's and Xcode's View menus name it. */
export function panelToggleLabel(panel: "Sidebar" | "Terminal", shown: boolean): string {
  return `${shown ? "Hide" : "Show"} ${panel}`;
}

function buildFileMenuItems(
  actions: AppActions,
  recentItems: { label: string; onSelect: () => void }[],
  panels: PanelState,
) {
  const canGoToLine = panels.canGoToLine !== undefined ? panels.canGoToLine : panels.tabCount !== 0;
  return [
    { label: "New File", shortcut: "mod+n", onSelect: () => actions.newUntitled() },
    { label: "Open Folder...", shortcut: "mod+o", onSelect: () => actions.openFolder() },
    ...(recentItems.length > 0 ? [{ label: "Open Recent", submenu: recentItems }] : []),
    { label: "Quick Open...", shortcut: "mod+p", onSelect: () => actions.openQuickOpen() },
    { label: "Go to Line...", shortcut: "ctrl+g", disabled: !canGoToLine, onSelect: () => actions.openGoToLine() },
    { type: "separator" as const },
    { label: "Save", shortcut: "mod+s", disabled: panels.canSave === false, onSelect: () => actions.saveCurrent() },
    { label: "Save As...", shortcut: "mod+shift+s", disabled: (panels.canSaveAs ?? panels.canSave) === false, onSelect: () => actions.saveAsCurrent() },
    { label: "Save All", shortcut: "mod+alt+s", disabled: panels.hasDirty === false, onSelect: () => actions.saveAll() },
    { type: "separator" as const },
    { label: "Close Tab", shortcut: "mod+w", disabled: panels.tabCount === 0, onSelect: () => actions.closeCurrent() },
    { label: "Reopen Closed Tab", shortcut: "mod+shift+t", disabled: panels.canReopenClosedTab === false, onSelect: () => actions.reopenClosedTab() },
    { label: "Close Folder", shortcut: "mod+shift+w", disabled: !panels.hasFolder, onSelect: () => actions.closeFolder() },
  ];
}

function buildViewMenuItems(actions: AppActions, panels: PanelState) {
  const cannotCycleTabs = panels.tabCount !== undefined && panels.tabCount < 2;
  return [
    { label: "Command Palette...", shortcut: "mod+shift+p", onSelect: () => actions.openCommandPalette() },
    { label: "Refresh Workspace", shortcut: "mod+r", disabled: !panels.hasFolder, onSelect: () => actions.refresh() },
    { type: "separator" as const },
    { label: "Toggle Preview / Source", shortcut: "mod+shift+v", disabled: panels.canTogglePreview === false, onSelect: () => actions.togglePreviewSource() },
    { label: "Toggle Word Wrap", shortcut: "alt+z", disabled: panels.canToggleWordWrap === false, onSelect: () => actions.toggleSoftWrap() },
    { type: "separator" as const },
    { label: "Next Tab", shortcut: "mod+shift+]", disabled: cannotCycleTabs, onSelect: () => actions.cycleTab(1) },
    { label: "Previous Tab", shortcut: "mod+shift+[", disabled: cannotCycleTabs, onSelect: () => actions.cycleTab(-1) },
    { type: "separator" as const },
    {
      label: panelToggleLabel("Sidebar", panels.sidebar),
      shortcut: "mod+b",
      disabled: !panels.hasFolder,
      onSelect: () => actions.toggleSidebar(),
    },
    {
      label: panelToggleLabel("Terminal", panels.terminal),
      shortcut: "mod+j",
      onSelect: () => actions.toggleTerminal(),
    },
    {
      label: "New Terminal Tab",
      shortcut: "ctrl+shift+`",
      onSelect: () => actions.newTerminalTab(),
    },
    { type: "separator" as const },
    { role: "toggleFullScreen" as const, shortcut: "ctrl+mod+f" },
  ];
}

export function buildApplicationMenu(
  actions: AppActions,
  recentWorkspaces: readonly string[],
  onSelectRecent: (folderPath: string) => void,
  panels: PanelState,
) {
  const recentItems = recentWorkspaces.map((ws) => ({
    label: path.basename(ws) || ws,
    onSelect: () => onSelectRecent(ws),
  }));
  return [
    {
      label: "Aed",
      submenu: [
        { role: "about" as const },
        { type: "separator" as const },
        { label: "Preferences...", shortcut: "mod+,", onSelect: () => actions.openFontSettings() },
        { type: "separator" as const },
        { role: "hide" as const, shortcut: "mod+h" },
        { role: "hideOthers" as const, shortcut: "mod+alt+h" },
        { role: "showAll" as const },
        { type: "separator" as const },
        { label: "Quit Aed", shortcut: "mod+q", onSelect: () => actions.quit() },
      ],
    },
    {
      label: "File",
      submenu: buildFileMenuItems(actions, recentItems, panels),
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" as const, shortcut: "mod+z" },
        { role: "redo" as const, shortcut: "mod+shift+z" },
        { type: "separator" as const },
        { role: "cut" as const, shortcut: "mod+x" },
        { role: "copy" as const, shortcut: "mod+c" },
        { role: "paste" as const, shortcut: "mod+v" },
        { role: "selectAll" as const, shortcut: "mod+a" },
      ],
    },
    {
      label: "View",
      submenu: buildViewMenuItems(actions, panels),
    },
  ];
}

export function setupDesktopChrome(
  win: WindowRef | null,
  actions: AppActions,
  recentWorkspaces: Accessor<string[]>,
  onSelectRecent: (folderPath: string) => void,
  edited: Accessor<boolean>,
  panels: Accessor<PanelState>,
): void {
  if (!desktopAvailable || !win) return;
  effect(() => win.set({ title: windowTitle(edited()) }));
  effect(() => {
    DesktopMenu.setApplicationMenu(
      buildApplicationMenu(actions, recentWorkspaces(), onSelectRecent, panels()),
    );
  });
  Application.setQuitRequestOptions({ system: true, mainWindowClose: true });
  cleanup(Application.on("quitRequest", () => actions.quit()));
}
