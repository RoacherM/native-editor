// Aed's windows, all in one process (DESIGN.md「窗口与外部打开」): which are open,
// which one the menu and shortcuts act on, where a file or folder the system
// hands Aed goes, and the quit that asks each window about its unsaved tabs.
import { signal, type Accessor } from "nsh";
import type { PreviewMode } from "./classify";
import type { WindowMode } from "./session";

/** What a window opens with: a folder (`""`: none) and file references to open as tabs. */
export interface WindowLaunch {
  root: string;
  files: string[];
}

/** What the menu, the shortcuts and the command palette ask of the window they act on. */
export interface AppActions {
  toggleSidebar: () => void;
  toggleTerminal: () => void;
  openFolder: () => void;
  closeFolder: () => void;
  openQuickOpen: () => void;
  openCommandPalette: () => void;
  openFontSettings: () => void;
  openGallery: () => void;
  adjustFontSize: (delta: number) => void;
  resetFont: () => void;
  saveCurrent: () => void;
  closeCurrent: () => void;
  toggleTheme: () => void;
  refresh: () => void;
  setMode: (mode: PreviewMode) => void;
  quit: () => void;
}

/** One open editor window, as the app shell sees it. */
export interface EditorWindowHandle {
  id: string;
  mode: Accessor<WindowMode>;
  actions: AppActions;
  /** Open file references as a click from outside does (I-007: a tree-less window). */
  openFiles: (refs: string[]) => Promise<void>;
  /** Open a folder here, asking first when it would drop unsaved edits. */
  openFolder: (root: string) => void;
  dirtyPaths: () => string[];
  /** Ask about this window's unsaved tabs before quitting; `busy` when a prompt is open already. */
  askBeforeQuit: (onProceed: () => void, onCancel: () => void) => "run" | "confirm" | "busy";
  focus: () => void;
}

/** What a window asks of the app as a whole. */
export interface AppShell {
  /** Run `fn` on the window menu items and shortcuts act on, when one is open. */
  withActive: (fn: (w: EditorWindowHandle) => void) => void;
  openWindow: (launch: WindowLaunch) => void;
  /** Bring the Settings window forward (one for the app). */
  openSettings: () => void;
  /** Show the `ui` gallery (Developer: Show UI Gallery). */
  openGallery: () => void;
  /** Ask each window about its unsaved tabs, then quit (⌘Q, the Dock, logout, the palette). */
  quit: () => void;
}

const handles = signal<readonly EditorWindowHandle[]>([]);
let lastActiveId: string | null = null;

/** The open editor windows, in the order they opened. */
export const editorWindows: Accessor<readonly EditorWindowHandle[]> = handles;

/** Add a window; the function returned removes it (when it closes). */
export function registerWindow(handle: EditorWindowHandle): () => void {
  handles.set([...handles(), handle]);
  // A closed window's id may stay as `lastActiveId`: `activeWindow` only takes open ones.
  return () => handles.set(handles().filter((h) => h !== handle));
}

/** The window took the keyboard focus: menu items act on it until another does. */
export function noteWindowFocus(id: string): void {
  lastActiveId = id;
}

/**
 * The window a menu item or shortcut acts on: the focused one, else the one
 * focused last, else the newest. Only Aed's own windows count (headless runs
 * keep a host window `"main"` that `focusedWindow()` may name).
 */
export function activeWindow(focusedId: string | null): EditorWindowHandle | undefined {
  const open = handles();
  return (
    open.find((h) => h.id === focusedId) ??
    open.find((h) => h.id === lastActiveId) ??
    open.at(-1)
  );
}

let windowCount = 1;

/** A new window's id: `aed-2`, `aed-3`, … (the first window is the app's `"main"`). */
export function nextWindowId(): string {
  windowCount += 1;
  return `aed-${windowCount}`;
}

/** One target an external open names, already checked on disk. */
export type ExternalTarget = { kind: "folder"; path: string } | { kind: "file"; ref: string };

/** Where one launch goes: an open window (`window`, its id) or a new one (`window: null`). */
export interface OpenPlacement {
  window: string | null;
  launch: WindowLaunch;
}

/**
 * Where one batch the system hands Aed goes (I-007). Its files open together,
 * as tabs of one tree-less window; each folder gets a window of its own. A
 * window showing nothing yet (`home`) takes the first of them, `preferred`
 * before the others; every other launch opens a new window.
 */
export function planExternalOpen(
  windows: readonly { id: string; mode: WindowMode }[],
  preferred: string | null,
  targets: readonly ExternalTarget[]
): OpenPlacement[] {
  const files = targets.flatMap((t) => (t.kind === "file" ? [t.ref] : []));
  const launches: WindowLaunch[] = [
    ...(files.length > 0 ? [{ root: "", files }] : []),
    ...targets.flatMap((t) => (t.kind === "folder" ? [{ root: t.path, files: [] }] : [])),
  ];
  const homes = windows.filter((w) => w.mode === "home").map((w) => w.id);
  const first = preferred && homes.includes(preferred) ? preferred : homes[0] ?? null;
  return launches.map((launch, i) => ({ window: i === 0 ? first : null, launch }));
}

/**
 * Quit once every window with unsaved tabs has been asked, one window at a
 * time, each brought to the front first. A Cancel, or a window already
 * showing a prompt, cancels the quit.
 */
export function askEachWindowThenQuit(
  windows: readonly EditorWindowHandle[],
  answer: { quit: () => void; cancel: () => void }
): void {
  const asking = windows.filter((w) => w.dirtyPaths().length > 0);
  const ask = (i: number): void => {
    if (i >= asking.length) {
      answer.quit();
      return;
    }
    asking[i].focus();
    const decision = asking[i].askBeforeQuit(() => ask(i + 1), answer.cancel);
    if (decision === "busy") answer.cancel();
  };
  ask(0);
}

/**
 * Collect what arrives within `windowMs` into one batch: macOS hands the files
 * Finder opens together (a multi-selection, a drop on the Dock icon) one
 * `openFiles` event each, and one batch opens in one window (I-007).
 */
export function batchArrivals<T>(
  windowMs: number,
  flush: (items: T[]) => void,
  schedule: (run: () => void, ms: number) => unknown = setTimeout
): (items: readonly T[]) => void {
  let pending: T[] | null = null;
  return (items) => {
    if (pending) {
      pending.push(...items);
      return;
    }
    pending = [...items];
    schedule(() => {
      const batch = pending ?? [];
      pending = null;
      flush(batch);
    }, windowMs);
  };
}
