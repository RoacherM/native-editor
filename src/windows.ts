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
  openFind: () => void;
  openReplace: () => void;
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

/** The open editor windows and which one the menu acts on. */
export interface WindowRegistry {
  /** The open editor windows, in the order they opened. */
  windows: Accessor<readonly EditorWindowHandle[]>;
  /** Add a window; the function returned removes it (when it closes). */
  register: (handle: EditorWindowHandle) => () => void;
  /** The window took the keyboard focus: menu items act on it until another does. */
  noteFocus: (id: string) => void;
  /**
   * The window a menu item or shortcut acts on: the focused one, else the one
   * focused last, else the newest. Only registered windows count (Settings,
   * the gallery and headless runs' host window are not editor windows).
   */
  active: (focusedId: string | null) => EditorWindowHandle | undefined;
  /** A new window's id: `aed-2`, `aed-3`, … (the first window is the app's `"main"`). */
  nextId: () => string;
}

/** A registry of its own (the app keeps one, `APP_WINDOWS`; a test makes its own). */
export function createWindowRegistry(): WindowRegistry {
  const handles = signal<readonly EditorWindowHandle[]>([]);
  let lastActiveId: string | null = null;
  let windowCount = 1;
  return {
    windows: handles,
    register: (handle) => {
      handles.set([...handles(), handle]);
      // A closed window's id may stay as `lastActiveId`: `active` only takes open ones.
      return () => handles.set(handles().filter((h) => h !== handle));
    },
    noteFocus: (id) => {
      lastActiveId = id;
    },
    active: (focusedId) => {
      const open = handles();
      return open.find((h) => h.id === focusedId) ?? open.find((h) => h.id === lastActiveId) ?? open.at(-1);
    },
    nextId: () => {
      windowCount += 1;
      return `aed-${windowCount}`;
    },
  };
}

/** The app's windows. */
const APP_WINDOWS = createWindowRegistry();
export const editorWindows = APP_WINDOWS.windows;
export const registerWindow = APP_WINDOWS.register;
export const noteWindowFocus = APP_WINDOWS.noteFocus;
export const activeWindow = APP_WINDOWS.active;
export const nextWindowId = APP_WINDOWS.nextId;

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
 * The app's quit: every window with unsaved tabs is asked, one at a time,
 * each brought to the front first; then `answer.quit`. A Cancel, or a window
 * already showing a prompt, cancels it (`answer.cancel`). The windows are read
 * again at each step: one closed while another asked is not asked, one edited
 * meanwhile is. A quit asked for while one is asking (⌘Q again, the Dock's
 * Quit) is that same quit, not a second one.
 */
export function createQuit(
  windows: () => readonly EditorWindowHandle[],
  answer: { quit: () => void; cancel: () => void }
): () => void {
  let asking = false;
  const finish = (end: () => void) => {
    asking = false;
    end();
  };
  const askNext = (asked: ReadonlySet<string>): void => {
    const next = windows().find((w) => !asked.has(w.id) && w.dirtyPaths().length > 0);
    if (!next) {
      finish(answer.quit);
      return;
    }
    next.focus();
    const decision = next.askBeforeQuit(
      () => askNext(new Set([...asked, next.id])),
      () => finish(answer.cancel)
    );
    if (decision === "busy") finish(answer.cancel);
  };
  return () => {
    if (asking) return;
    asking = true;
    askNext(new Set());
  };
}

/** Timers for `batchArrivals`; tests give a fake clock. */
export interface BatchClock {
  now: () => number;
  schedule: (run: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
}

const SYSTEM_CLOCK: BatchClock = {
  now: () => Date.now(),
  schedule: (run, ms) => setTimeout(run, ms),
  cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Collect what arrives into one batch: macOS hands the files Finder opens
 * together (a multi-selection, a drop on the Dock icon) one `openFiles` event
 * each, and one batch opens in one window (I-007). The batch closes once
 * nothing more came for `quietMs`, or `maxMs` after its first item, so a long
 * selection that keeps arriving still opens.
 */
export function batchArrivals<T>(
  timing: { quietMs: number; maxMs: number },
  flush: (items: T[]) => void,
  clock: BatchClock = SYSTEM_CLOCK
): (items: readonly T[]) => void {
  let pending: T[] | null = null;
  let startedAt = 0;
  let timer: unknown = null;
  const close = () => {
    const batch = pending ?? [];
    pending = null;
    timer = null;
    flush(batch);
  };
  return (items) => {
    if (pending) pending.push(...items);
    else {
      pending = [...items];
      startedAt = clock.now();
    }
    if (timer !== null) clock.cancel(timer);
    const left = startedAt + timing.maxMs - clock.now();
    timer = clock.schedule(close, Math.max(0, Math.min(timing.quietMs, left)));
  };
}

/**
 * Run tasks one after another, in the order they were given; each call's
 * promise settles with its own task (one that throws does not stop the next).
 * External opens go through this: two at once would both pick the window that
 * shows nothing, and the later one's folder would be cleared by the earlier
 * one's file.
 */
export function queueRuns(): (task: () => Promise<void>) => Promise<void> {
  let tail: Promise<void> = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
}

