// The command palette's commands and the actions behind them, for one window.
import type { Signal } from "nsh";
import type { CommandItem } from "nsh/base";
import type { PreviewMode } from "../classify";
import { adjustFontSize, cycleTheme, resetFontSize } from "../preferences";
import type { SaveOutcome } from "../saving";
import { canToggleSidebar } from "../session";
import type { AppActions } from "../windows";

export const BUILT_IN_COMMANDS: CommandItem[] = [
  { id: "configure-font", label: "Settings…", shortcut: "mod+,", keywords: ["font", "size", "family", "theme", "color", "shell", "preferences", "settings"] },
  { id: "font-size-inc", label: "View: Increase Font Size", shortcut: "mod+=", keywords: ["font", "zoom", "larger"] },
  { id: "font-size-dec", label: "View: Decrease Font Size", shortcut: "mod+-", keywords: ["font", "zoom", "smaller"] },
  { id: "toggle-sidebar", label: "View: Toggle Sidebar", shortcut: "mod+b", keywords: ["sidebar", "explorer"] },
  { id: "toggle-terminal", label: "View: Toggle Terminal", shortcut: "mod+j", keywords: ["terminal", "pty", "console"] },
  { id: "open-folder", label: "File: Open Folder...", shortcut: "mod+o", keywords: ["open", "folder", "workspace"] },
  { id: "close-folder", label: "File: Close Folder", shortcut: "mod+shift+w", keywords: ["close", "folder", "workspace", "welcome", "home"] },
  { id: "save-file", label: "File: Save Current File", shortcut: "mod+s", keywords: ["save", "write"] },
  { id: "close-tab", label: "View: Close Current Tab", shortcut: "mod+w", keywords: ["close", "tab"] },
  { id: "quit", label: "File: Quit Aed", shortcut: "mod+q", keywords: ["quit", "exit"] },
  { id: "toggle-theme", label: "View: Next Color Theme", keywords: ["theme", "light", "dark", "color"] },
  { id: "refresh-workspace", label: "Explorer: Refresh Workspace", shortcut: "mod+r", keywords: ["refresh", "reload"] },
  { id: "mode-preview", label: "View: Switch to Preview Mode", keywords: ["preview"] },
  { id: "mode-source", label: "View: Switch to Source Mode", keywords: ["source", "code"] },
  { id: "mode-diff", label: "View: Switch to Diff Mode", keywords: ["diff", "git"] },
  { id: "editor-find", label: "Edit: Find", shortcut: "mod+f", keywords: ["find", "search", "regex"] },
  { id: "editor-replace", label: "Edit: Find and Replace", shortcut: "mod+alt+f", keywords: ["find", "replace", "regex"] },
  { id: "ui-gallery", label: "Developer: Show UI Gallery", keywords: ["ui", "components", "design", "gallery"] },
];


export const COMMAND_HANDLERS: Record<string, (actions: AppActions) => void> = {
  "configure-font": (a) => a.openFontSettings(),
  "font-size-inc": (a) => a.adjustFontSize(1),
  "font-size-dec": (a) => a.adjustFontSize(-1),
  "toggle-sidebar": (a) => a.toggleSidebar(),
  "toggle-terminal": (a) => a.toggleTerminal(),
  "open-folder": (a) => a.openFolder(),
  "close-folder": (a) => a.closeFolder(),
  "save-file": (a) => a.saveCurrent(),
  "close-tab": (a) => a.closeCurrent(),
  quit: (a) => a.quit(),
  "toggle-theme": (a) => a.toggleTheme(),
  "refresh-workspace": (a) => a.refresh(),
  "mode-preview": (a) => a.setMode("preview"),
  "mode-source": (a) => a.setMode("source"),
  "mode-diff": (a) => a.setMode("diff"),
  "editor-find": (a) => a.openFind(),
  "editor-replace": (a) => a.openReplace(),
  "ui-gallery": (a) => a.openGallery(),
};


export function createAppActions(opts: {
  workspaceRoot: () => string;
  sidebarOpen: Signal<boolean>;
  terminalOpen: Signal<boolean>;
  openFolder: () => void;
  closeFolder: () => void;
  commandMode: Signal<"files" | "commands">;
  commandOpen: Signal<boolean>;
  openFind: () => void;
  openReplace: () => void;
  openSettings: () => void;
  openGallery: () => void;
  activeFilePath: () => string | null;
  saveFile: (p: string) => Promise<SaveOutcome>;
  closeTab: (p: string) => void;
  refresh: () => void;
  setFileMode: (p: string, m: PreviewMode) => void;
  quit: () => void;
}): AppActions {
  const withCurrent = (fn: (p: string) => void) => () => {
    const cur = opts.activeFilePath();
    if (cur) fn(cur);
  };
  return {
    toggleSidebar: () => {
      if (canToggleSidebar(opts.workspaceRoot())) {
        opts.sidebarOpen.update((v) => !v);
      }
    },
    toggleTerminal: () => opts.terminalOpen.update((v) => !v),
    openFolder: opts.openFolder,
    closeFolder: opts.closeFolder,
    openQuickOpen: () => {
      opts.commandMode.set("files");
      opts.commandOpen.set(true);
    },
    openCommandPalette: () => {
      opts.commandMode.set("commands");
      opts.commandOpen.set(true);
    },
    openFind: opts.openFind,
    openReplace: opts.openReplace,
    openFontSettings: opts.openSettings,
    openGallery: opts.openGallery,
    adjustFontSize,
    resetFont: resetFontSize,
    saveCurrent: withCurrent((p) => void opts.saveFile(p)),
    closeCurrent: withCurrent((p) => opts.closeTab(p)),
    toggleTheme: cycleTheme,
    refresh: opts.refresh,
    setMode: (mode) => withCurrent((p) => opts.setFileMode(p, mode))(),
    quit: opts.quit,
  };
}

