// What the app does as a whole (DESIGN.md「窗口与外部打开」): the menu bar and
// shortcuts every window shares, quitting, and where what the system hands Aed
// opens.
import path from "path";
import { effect, host, keymap } from "nsh";
import { Application, focusedWindow, isAvailable as desktopAvailable, Menu as DesktopMenu } from "nsh/desktop";
import { adjustFontSize, recentWorkspaces, resetFontSize } from "../preferences";
import { folderPathOf, isDirectoryPath, resolveExternalFileReference } from "../workspace";
import {
  activeWindow,
  editorWindows,
  planExternalOpen,
  type AppActions,
  type AppShell,
  type ExternalTarget,
} from "../windows";

/**
 * Quit, with nothing more to ask. `aed.quitting` goes first to an embedding
 * host, which a packaged Aed has none of: headless `nsh test` (0.6.1) carries
 * out no `Application.quit()`, so the tests read this post (DESIGN.md 踩坑 16).
 */
export function quitNow(): void {
  host.post("aed.quitting");
  if (desktopAvailable) Application.quit();
}

/** Every editor window's size, minimum and title bar (DESIGN.md「界面设计语言」). */
export const EDITOR_WINDOW_OPTIONS = {
  title: "Aed",
  defaultSize: { width: 1280, height: 800 },
  minSize: { width: 760, height: 520 },
  titleBar: { style: "hidden", height: 52 },
  restoreBounds: true,
} as const;

/**
 * What each reference of an external open names: a folder, or a file (one
 * that names nothing too, so its window says it could not be opened). With
 * `folders: "refuse"` (an `aed://open` link, which anything may send) folders
 * are left out: opening one runs git there.
 */
async function resolveExternalTargets(
  refs: readonly string[],
  folders: "open" | "refuse"
): Promise<ExternalTarget[]> {
  const targets: ExternalTarget[] = [];
  for (const ref of refs) {
    const found = await resolveExternalFileReference(ref);
    const isFolder = found !== null && (await isDirectoryPath(found.path));
    if (!isFolder) targets.push({ kind: "file", ref });
    else if (folders === "open") targets.push({ kind: "folder", path: folderPathOf(found.path) });
    else console.warn(`aed://open names a folder, not opened: ${found.path}`);
  }
  return targets;
}

/**
 * Open what the system hands Aed: files and folders from Finder and Open With
 * (`openFiles`), or the file references of an `aed://open` link, in the
 * windows `planExternalOpen` picks (DESIGN.md「窗口与外部打开」).
 */
export async function openFromOutside(
  app: AppShell,
  refs: readonly string[],
  folders: "open" | "refuse"
): Promise<void> {
  const targets = await resolveExternalTargets(refs, folders);
  const open = editorWindows();
  const placements = planExternalOpen(
    open.map((w) => ({ id: w.id, mode: w.mode() })),
    activeWindow(focusedWindow()?.id ?? null)?.id ?? null,
    targets
  );
  for (const { window, launch } of placements) {
    const target = open.find((w) => w.id === window);
    if (!target) {
      app.openWindow(launch);
    } else if (launch.root) {
      target.openFolder(launch.root);
      target.focus();
    } else {
      await target.openFiles(launch.files);
    }
  }
}


/**
 * ⌘W: closes the focused window when it is one of the app's own panels
 * (Settings, the UI gallery), as macOS closes any window in front; else the
 * active editor window's tab.
 */
function closeCurrent(app: AppShell): void {
  const front = desktopAvailable ? focusedWindow() : null;
  if (front && PANEL_WINDOWS.has(front.id)) front.close();
  else app.withActive((w) => w.actions.closeCurrent());
}

/** The windows that are not editor windows (App.tsx opens them by these ids). */
const PANEL_WINDOWS = new Set(["settings", "ui-gallery"]);

/** The menu bar, for the whole app; each item acts on the window that is active. */
export function setupApplicationMenu(app: AppShell): void {
  if (!desktopAvailable) return;
  const on = (fn: (a: AppActions) => void) => () => app.withActive((w) => fn(w.actions));
  effect(() => {
    const recentItems = recentWorkspaces().map((ws) => ({
      label: path.basename(ws) || ws,
      onSelect: () => app.withActive((w) => w.openFolder(ws)),
    }));
    DesktopMenu.setApplicationMenu([
      {
        label: "Aed",
        submenu: [
          { role: "about" },
          { type: "separator" },
          { label: "Settings…", shortcut: "mod+,", onSelect: () => app.openSettings() },
          { type: "separator" },
          { role: "hide", shortcut: "mod+h" },
          { role: "hideOthers", shortcut: "mod+alt+h" },
          { role: "showAll" },
          { type: "separator" },
          // With a quitRequest listener the role asks first (Application.on below).
          { role: "quit", shortcut: "mod+q" },
        ],
      },
      {
        label: "File",
        submenu: [
          { label: "New Window", shortcut: "mod+shift+n", onSelect: () => app.openWindow({ root: "", files: [] }) },
          { label: "Open Folder…", shortcut: "mod+o", onSelect: on((a) => a.openFolder()) },
          ...(recentItems.length > 0 ? [{ label: "Open Recent", submenu: recentItems }] : []),
          { label: "Quick Open…", shortcut: "mod+p", onSelect: on((a) => a.openQuickOpen()) },
          { type: "separator" },
          { label: "Save", shortcut: "mod+s", onSelect: on((a) => a.saveCurrent()) },
          { label: "Close Tab", shortcut: "mod+w", onSelect: () => closeCurrent(app) },
          { label: "Close Folder", shortcut: "mod+shift+w", onSelect: on((a) => a.closeFolder()) },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo", shortcut: "mod+z" },
          { role: "redo", shortcut: "mod+shift+z" },
          { type: "separator" },
          { role: "cut", shortcut: "mod+x" },
          { role: "copy", shortcut: "mod+c" },
          { role: "paste", shortcut: "mod+v" },
          { role: "selectAll", shortcut: "mod+a" },
          { type: "separator" },
          { label: "Find…", onSelect: on((a) => a.openFind()) },
          { label: "Find and Replace…", onSelect: on((a) => a.openReplace()) },
        ],
      },
      {
        label: "View",
        submenu: [
          { label: "Command Palette…", shortcut: "mod+shift+p", onSelect: on((a) => a.openCommandPalette()) },
          { label: "Refresh Workspace", shortcut: "mod+r", onSelect: on((a) => a.refresh()) },
          { type: "separator" },
          { label: "Toggle Sidebar", shortcut: "mod+b", onSelect: on((a) => a.toggleSidebar()) },
          { label: "Toggle Terminal", shortcut: "mod+j", onSelect: on((a) => a.toggleTerminal()) },
          { type: "separator" },
          { role: "toggleFullScreen", shortcut: "ctrl+mod+f" },
        ],
      },
      {
        label: "Window",
        submenu: [{ role: "minimize", shortcut: "mod+m" }, { role: "zoom" }],
      },
    ]);
  });
}


/** The app's shortcuts, bound once for every window: each acts on the active one. */
export function bindAppShortcuts(app: AppShell): () => void {
  const on = (fn: (a: AppActions) => void) => () => app.withActive((w) => fn(w.actions));
  return keymap.bind({
    "mod+p": on((a) => a.openQuickOpen()),
    "mod+k": on((a) => a.openQuickOpen()),
    "mod+shift+p": on((a) => a.openCommandPalette()),
    "mod+,": () => app.openSettings(),
    "mod+b": on((a) => a.toggleSidebar()),
    "mod+j": on((a) => a.toggleTerminal()),
    "ctrl+`": on((a) => a.toggleTerminal()),
    "mod+s": on((a) => a.saveCurrent()),
    "mod+w": () => closeCurrent(app),
    "mod+shift+w": on((a) => a.closeFolder()),
    "mod+shift+n": () => app.openWindow({ root: "", files: [] }),
    "mod+o": on((a) => a.openFolder()),
    "mod+r": on((a) => a.refresh()),
    "mod+=": () => adjustFontSize(1),
    "mod+-": () => adjustFontSize(-1),
    "mod+0": () => resetFontSize(),
  });
}

