// Aed's preferences: one set for every window, kept in Storage (DESIGN.md「术语与边界」).
// Each signal has one owner, this module; windows read the accessors and change
// them through the setters, so a theme picked in one window shows in all.
import { colorScheme, computed, setColorScheme, setTheme, signal, Storage, type Accessor, type Signal } from "nsh";
import { discoverTerminalEnvironment, type ShellProfile } from "./TerminalPane";
import { DEFAULT_THEME_ID, getThemeById, isKnownThemeId, THEME_CHOICES, type EditorTheme } from "./themes";
import { nshThemeFor, schemeFor } from "./ui/theme";
import { folderPathOf } from "./workspace";

/** Every Mac has Menlo; a font that is not installed would fall back to a proportional one. */
export const DEFAULT_FONT_FAMILY = "Menlo";
export const DEFAULT_FONT_SIZE = 13;
const MIN_FONT_SIZE = 9;
const MAX_FONT_SIZE = 28;
const RECENT_LIMIT = 5;

const fontFamilySignal = signal<string>(DEFAULT_FONT_FAMILY);
const fontSizeSignal = signal<number>(DEFAULT_FONT_SIZE);
const themeIdSignal = signal<string>(DEFAULT_THEME_ID);
const defaultShellSignal = signal<string>("/bin/zsh");
const shellsSignal = signal<ShellProfile[]>([
  { name: "zsh", path: "/bin/zsh" },
  { name: "bash", path: "/bin/bash" },
  { name: "sh", path: "/bin/sh" },
]);
const recentSignal = signal<string[]>([]);

export const fontFamily: Accessor<string> = fontFamilySignal;
export const fontSize: Accessor<number> = fontSizeSignal;
export const themeId: Accessor<string> = themeIdSignal;
/** The colors shown now: the theme picked, in the appearance shown (the system theme follows it). */
export const activeTheme: Accessor<EditorTheme> = computed(() =>
  getThemeById(themeIdSignal(), colorScheme())
);
export const defaultShell: Accessor<string> = defaultShellSignal;
export const availableShells: Accessor<ShellProfile[]> = shellsSignal;
export const recentWorkspaces: Accessor<string[]> = recentSignal;

/** `aed.<name>`, else the key Aed had before its rename (`native-editor.<name>`). */
async function getStorageWithFallback(name: string): Promise<string | null> {
  const primary = await Storage.getItem(`aed.${name}`);
  if (primary !== null) return primary;
  return Storage.getItem(`native-editor.${name}`);
}

/** A setter that shows `next` at once and saves it under `key`. */
function savedSetting(value: Signal<string>, key: string): (next: string) => void {
  return (next) => {
    value.set(next);
    Storage.setItem(key, next);
  };
}

export const setFontFamily = savedSetting(fontFamilySignal, "aed.fontFamily");

export function adjustFontSize(delta: number): void {
  const clamped = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, fontSizeSignal() + delta));
  fontSizeSignal.set(clamped);
  Storage.setItem("aed.fontSize", String(clamped));
}

/** Size only: the family is a separate choice (⌘0 and the Reset next to the size). */
export function resetFontSize(): void {
  fontSizeSignal.set(DEFAULT_FONT_SIZE);
  Storage.setItem("aed.fontSize", String(DEFAULT_FONT_SIZE));
}

/** Show the theme `id` (an unknown one is the system theme) without saving it. */
function showTheme(id: string): void {
  const known = isKnownThemeId(id) ? id : DEFAULT_THEME_ID;
  themeIdSignal.set(known);
  setTheme(nshThemeFor(known));
  setColorScheme(schemeFor(known));
}

export function selectTheme(nextId: string): void {
  showTheme(nextId);
  Storage.setItem("aed.theme", themeIdSignal());
}

export function cycleTheme(): void {
  const idx = THEME_CHOICES.findIndex((c) => c.id === themeIdSignal());
  selectTheme(THEME_CHOICES[(idx + 1) % THEME_CHOICES.length].id);
}

export const setDefaultShell = savedSetting(defaultShellSignal, "aed.shell");

/** The saved Recent list; anything that is not a list of non-empty strings reads as none. */
export function parseRecentWorkspaces(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Lists saved before 5018dfa may hold a folder with Finder's trailing slash next to it without.
    const folders = parsed.filter((x): x is string => typeof x === "string" && x.length > 0).map(folderPathOf);
    return [...new Set(folders)].filter((f) => f !== "/");
  } catch {
    // ub-check: allow no-silent-fallback: a corrupt saved list shows as an empty Recent (DESIGN.md「术语与边界」), and the next folder opened writes a good one
    return [];
  }
}

// The saved Recent list loads before anything is recorded into it: recording
// into the empty start list would overwrite it with one folder (I-017).
let recentLoaded: Promise<void> | null = null;
function loadRecent(): Promise<void> {
  recentLoaded ??= getStorageWithFallback("recentWorkspaces").then((raw) =>
    recentSignal.set(parseRecentWorkspaces(raw))
  );
  return recentLoaded;
}

/** Put `folderPath` first in Recent (at most RECENT_LIMIT, never `/`), after the saved list has loaded. */
export function rememberWorkspace(rawPath: string): void {
  const folderPath = folderPathOf(rawPath);
  if (!folderPath || folderPath === "/") return;
  void loadRecent().then(() => {
    const next = [folderPath, ...recentSignal().filter((w) => w !== folderPath)].slice(0, RECENT_LIMIT);
    recentSignal.set(next);
    Storage.setItem("aed.recentWorkspaces", JSON.stringify(next));
  });
}

function resolveSavedFontSize(savedSize: string | null, ghosttySize?: number): number | null {
  const parsed = savedSize ? Number.parseInt(savedSize, 10) : Number.NaN;
  if (!Number.isNaN(parsed) && parsed >= MIN_FONT_SIZE && parsed <= MAX_FONT_SIZE) return parsed;
  return ghosttySize ? Math.round(ghosttySize) : null;
}

interface SavedPreferences {
  family: string | null;
  size: string | null;
  theme: string | null;
}

/**
 * The saved font, size and theme, with Ghostty's font and size filling what
 * is unset. Ghostty's `theme` names a terminal palette, not Aed's look: it no
 * longer picks the app theme (DESIGN.md「术语与边界」 `aed.theme`).
 */
function applySavedThemeAndFont(
  saved: SavedPreferences,
  ghostty: { fontFamily?: string; fontSize?: number }
): void {
  const family = saved.family || ghostty.fontFamily;
  if (family) fontFamilySignal.set(family);
  const size = resolveSavedFontSize(saved.size, ghostty.fontSize);
  if (size) fontSizeSignal.set(size);
  showTheme(saved.theme || DEFAULT_THEME_ID);
}

/**
 * The theme saved before the macOS look (`aed.themeVersion` < 2) gives way to
 * the system theme once: that release made it the default (I-022). A theme
 * the user picks afterwards is kept.
 */
async function readSavedTheme(): Promise<string | null> {
  if ((await Storage.getItem("aed.themeVersion")) === "2") return getStorageWithFallback("theme");
  Storage.setItem("aed.themeVersion", "2");
  Storage.removeItem("aed.theme");
  return null;
}

let loading: Promise<void> | null = null;

/**
 * Read the saved preferences once for the app: first what Storage holds, then
 * again with Ghostty's font and the installed shells filling what is unset.
 * Every window calls it; the second call and later share the first.
 */
export function loadPreferences(): Promise<void> {
  loading ??= (async () => {
    const [family, size, theme, savedShell] = await Promise.all([
      getStorageWithFallback("fontFamily"),
      getStorageWithFallback("fontSize"),
      readSavedTheme(),
      getStorageWithFallback("shell"),
      loadRecent(),
    ]);
    const saved = { family, size, theme };
    applySavedThemeAndFont(saved, {});
    if (savedShell) defaultShellSignal.set(savedShell);

    const env = await discoverTerminalEnvironment();
    applySavedThemeAndFont(saved, env.ghostty);
    if (env.shells.length > 0) shellsSignal.set(env.shells);
    const shell = savedShell || env.shells[0]?.path;
    if (shell) defaultShellSignal.set(shell);
  })();
  return loading;
}
