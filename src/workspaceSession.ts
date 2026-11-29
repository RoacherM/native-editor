import * as os from "os";
import * as path from "path";
import process from "process";
import {
  batch,
  cleanup,
  Clipboard,
  colorScheme,
  computed,
  effect,
  host,
  LayoutAnimation,
  lifecycle,
  reduceMotion,
  setColorScheme,
  signal,
  Storage,
  untracked,
  windowSize,
  type Accessor,
  type Point,
  type Signal,
} from "nsh";
import type { CommandItem, TreeItem } from "nsh/base";
import {
  Application,
  displays,
  isAvailable as desktopAvailable,
  Menu as DesktopMenu,
  type WindowRef,
} from "nsh/desktop";
import { classifyFile, VIEWER_SPECS, type PreviewMode } from "./classify";
import { buildQuickOpenItems, OPEN_FOLDER_CMD_ID, type AppActions, type PanelState } from "./commands";
import {
  resolveSidebarContextMenuItems,
  resolveTabContextMenuItems,
  stepTabIndex,
} from "./editorExtras";
import {
  createUntitledLoadedFile,
  createWorkspaceEntry,
  duplicateWorkspaceFile,
  isPathOrDescendant,
  isUntitledPath,
  migrateClosedTabs,
  popClosedTab,
  pruneClosedTabs,
  pushClosedTab,
  renameWorkspaceEntry,
  resolveParentDirForTarget,
  revealPathInFinder,
  trashWorkspaceEntry,
} from "./fileOps";
import type { FilePromptRequest, TrashConfirmRequest } from "./FileOperationModals";
import { formatMediaMeta, getActiveView, resolveEditorLayout } from "./PreviewPane";
import { describeFailure, saveInStore, settleSavedCopy, type SaveOutcome } from "./saving";
import {
  canToggleSidebar,
  decideGuard,
  deriveEditorSurface,
  deriveWindowMode,
  externalOpenKeepsTree,
  planWorkspaceIntent,
  runApprovedQuit,
  serialize,
  type EditorSurface,
  type ExternalOrigin,
  type GuardedAction,
  type UnsavedGuard as PendingUnsavedGuard,
  type WindowMode,
} from "./session";
import {
  applyTabLocation,
  createTabStore,
  toLoadedFileSnapshot,
  type TabEntry,
  type TabLocation,
  type TabStore,
} from "./tabs";
import { discoverTerminalEnvironment } from "./TerminalPane";
import {
  defaultThemeIdForScheme,
  EDITOR_THEMES,
  getThemeById,
  syncThemeTokens,
  type EditorTheme,
} from "./themes";
import type { SegmentedItem } from "./ui";
import {
  allowsMode,
  canSaveFile,
  consumeFinderOpenQueue,
  deferOutOfEffect,
  detectRenames,
  emptySnapshot,
  getFileDiffPatch,
  getInitialOpenFile,
  getInitialWorkspaceRoot,
  getPreloadedFile,
  getTestTrashDir,
  isFinderRevealSuppressed,
  loadTabFile,
  lookupGitStatus,
  migratePath,
  normalizeExternalFilePath,
  pickSavePath,
  pickWorkspaceFolder,
  readDiskStamp,
  readFolderStamps,
  readGitStatus,
  relativePath,
  reloadFromDisk,
  relocateFile,
  resolveExternalFileReference,
  resolveFinderQueueDir,
  sameGitStatus,
  saveFileText,
  scanWorkspace,
  shortenHomePath,
  statDisk,
  warmWorkspaceFiles,
  watchActiveInterval,
  withGitStatus,
  type FileLocation,
  type LoadedFile,
  type Rename,
  type WorkspaceSnapshot,
} from "./workspace";

const DEFAULT_FONT_FAMILY = "JetBrainsMono Nerd Font Mono";
const DEFAULT_FONT_SIZE = 14;
const DISK_CHECK_MS = 1500;
const WORKSPACE_POLL_MS = 2000;
const WORKSPACE_POLL_MAX_MS = 10000;

export interface OpenFileRequest {
  openInDiff?: boolean;
  location?: TabLocation | null;
}

interface PreferenceSignals {
  fontFamily: Signal<string>;
  fontSize: Signal<number>;
  themeId: Signal<string>;
}

interface SessionCtx {
  workspaceRoot: Signal<string>;
  recentWorkspaces: Signal<string[]>;
  snapshot: Signal<WorkspaceSnapshot>;
  filterMode: Signal<"all" | "changed">;
  expandedIds: Signal<string[]>;
  selectedPath: Signal<string | null>;
  tabs: TabStore;
  sidebarOpen: Signal<boolean>;
  sidebarAutoCollapsed: Signal<boolean>;
  sidebarWidth: Signal<number>;
  terminalOpen: Signal<boolean>;
  terminalHeight: Signal<number>;
  newTerminalTabRequest: Signal<number>;
  commandOpen: Signal<boolean>;
  commandMode: Signal<"files" | "commands">;
  commandInitialQuery: Signal<string>;
  prefs: PreferenceSignals;
  fontDialogOpen: Signal<boolean>;
  pendingUnsaved: Signal<PendingUnsavedGuard | null>;
  openError: Signal<string | null>;
  filePrompt: Signal<FilePromptRequest | null>;
  trashConfirm: Signal<TrashConfirmRequest | null>;
  closedTabs: string[];
  closedTabCount: Signal<number>;
  nextUntitledSeq: number;
  scanGen: { value: number };
  mainWindow: WindowRef | null;
  rememberWorkspace: (folderPath: string) => void;
}

function recordRecentWorkspace(recentWorkspaces: Signal<string[]>, folderPath: string): void {
  if (!folderPath || folderPath === "/") return;
  const next = [folderPath, ...recentWorkspaces().filter((w) => w !== folderPath)].slice(0, 5);
  recentWorkspaces.set(next);
  Storage.setItem("aed.recentWorkspaces", JSON.stringify(next));
}

/** The window's panels as the user left them: `aed.layout` (DESIGN.md 「持久化标识与 IPC 契约」). */
export interface PanelLayout {
  sidebar: boolean;
  sidebarWidth: number;
  terminal: boolean;
  terminalHeight: number;
}

export const DEFAULT_LAYOUT: PanelLayout = { sidebar: true, sidebarWidth: 240, terminal: false, terminalHeight: 224 };

const clampTo = (min: number, max: number) => (n: number) => Math.round(Math.max(min, Math.min(max, n)));
const LAYOUT_FIELDS = {
  sidebar: (v: unknown) => (typeof v === "boolean" ? v : undefined),
  terminal: (v: unknown) => (typeof v === "boolean" ? v : undefined),
  sidebarWidth: (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? clampTo(180, 420)(v) : undefined),
  terminalHeight: (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? clampTo(120, 360)(v) : undefined),
} satisfies Record<keyof PanelLayout, (v: unknown) => unknown>;

/** `aed.layout` read back field by field: a missing or malformed field keeps its default. */
export function parseLayout(raw: string | null): PanelLayout {
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...DEFAULT_LAYOUT };
  const src = parsed as Record<string, unknown>;
  const out: Record<string, unknown> = { ...DEFAULT_LAYOUT };
  for (const [key, read] of Object.entries(LAYOUT_FIELDS)) {
    const value = read(src[key]);
    if (value !== undefined) out[key] = value;
  }
  return out as unknown as PanelLayout;
}

export function serializeLayout(layout: PanelLayout): string {
  return JSON.stringify(layout);
}

export const SIDEBAR_AUTO_COLLAPSE_EDITOR_MIN_WIDTH = 520;

export function isSidebarNarrow(
  hasFolder: boolean,
  windowWidth: number,
  sidebarWidth: number,
): boolean {
  return hasFolder && windowWidth > 0 && windowWidth < SIDEBAR_AUTO_COLLAPSE_EDITOR_MIN_WIDTH + sidebarWidth;
}

export interface SidebarAutoCollapseOptions {
  hasFolder: Accessor<boolean>;
  windowWidth: Accessor<number>;
  sidebarWidth: Accessor<number>;
  sidebarOpen: Signal<boolean>;
  sidebarAutoCollapsed: Signal<boolean>;
  onTransition?: () => void;
}

/** Auto-collapse sidebar on narrow windows without overwriting the user's persisted `aed.layout` preference. */
export function bindSidebarAutoCollapse(opts: SidebarAutoCollapseOptions): void {
  let wasNarrow = false;
  effect(() => {
    const narrow = isSidebarNarrow(opts.hasFolder(), opts.windowWidth(), opts.sidebarWidth());
    if (narrow === wasNarrow) return;
    wasNarrow = narrow;
    if (narrow) {
      if (!untracked(opts.sidebarOpen)) return;
      opts.onTransition?.();
      batch(() => {
        opts.sidebarAutoCollapsed.set(true);
        opts.sidebarOpen.set(false);
      });
      return;
    }
    if (!untracked(opts.sidebarAutoCollapsed)) return;
    opts.onTransition?.();
    batch(() => {
      opts.sidebarAutoCollapsed.set(false);
      opts.sidebarOpen.set(true);
    });
  });
}

function setClosedTabs(ctx: SessionCtx, next: string[]): void {
  ctx.closedTabs = next;
  ctx.closedTabCount.set(next.length);
}

function applySavedPanelLayout(ctx: SessionCtx, saved: PanelLayout): void {
  const narrow = isSidebarNarrow(
    ctx.workspaceRoot().length > 0,
    windowSize().width,
    saved.sidebarWidth,
  );
  batch(() => {
    ctx.sidebarWidth.set(saved.sidebarWidth);
    ctx.terminalHeight.set(saved.terminalHeight);
    ctx.terminalOpen.set(saved.terminal);
    if (saved.sidebar && narrow) {
      ctx.sidebarAutoCollapsed.set(true);
      ctx.sidebarOpen.set(false);
    } else {
      ctx.sidebarAutoCollapsed.set(false);
      ctx.sidebarOpen.set(saved.sidebar);
    }
  });
}

/** Registers the layout persistence effect synchronously under the owner and loads `aed.layout` once. */
function bindLayoutPersistence(ctx: SessionCtx): void {
  const layoutLoaded = signal(false);
  let initialSeen = false;
  let userEditedBeforeLoad = false;

  effect(() => {
    const layout: PanelLayout = {
      sidebar: ctx.sidebarOpen() || ctx.sidebarAutoCollapsed(),
      sidebarWidth: ctx.sidebarWidth(),
      terminal: ctx.terminalOpen(),
      terminalHeight: ctx.terminalHeight(),
    };
    const loaded = layoutLoaded();
    if (!loaded) {
      if (initialSeen) userEditedBeforeLoad = true;
      initialSeen = true;
      return;
    }
    Storage.setItem("aed.layout", serializeLayout(layout));
  });

  void Storage.getItem("aed.layout").then((raw) => {
    const saved = parseLayout(raw);
    if (!userEditedBeforeLoad) applySavedPanelLayout(ctx, saved);
    layoutLoaded.set(true);
  });
}

function parseRecentWorkspaces(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

function resolveSavedFontSize(savedSize: string | null, ghosttySize?: number): number | null {
  const parsed = savedSize ? Number.parseInt(savedSize, 10) : Number.NaN;
  if (!Number.isNaN(parsed) && parsed >= 9 && parsed <= 28) return parsed;
  return ghosttySize ? Math.round(ghosttySize) : null;
}

async function getStorageWithFallback(name: string): Promise<string | null> {
  const primary = await Storage.getItem(`aed.${name}`);
  return primary !== null ? primary : Storage.getItem(`native-editor.${name}`);
}

function applySavedThemeAndFont(
  prefs: PreferenceSignals,
  savedFamily: string | null,
  savedSize: string | null,
  savedTheme: string | null,
  ghostty: { fontFamily?: string; fontSize?: number; theme?: string },
  fallbackThemeId: string,
): void {
  const family = savedFamily || ghostty.fontFamily;
  if (family) prefs.fontFamily.set(family);
  const size = resolveSavedFontSize(savedSize, ghostty.fontSize);
  if (size) prefs.fontSize.set(size);
  const resolvedTheme = getThemeById(savedTheme || ghostty.theme || fallbackThemeId);
  prefs.themeId.set(resolvedTheme.id);
}

async function initUserPreferences(
  prefs: PreferenceSignals,
  fallbackThemeId: string,
): Promise<void> {
  const envPromise = discoverTerminalEnvironment();
  const [savedFamily, savedSize, savedTheme] = await Promise.all([
    getStorageWithFallback("fontFamily"),
    getStorageWithFallback("fontSize"),
    getStorageWithFallback("theme"),
  ]);
  applySavedThemeAndFont(prefs, savedFamily, savedSize, savedTheme, {}, fallbackThemeId);

  const env = await envPromise;
  applySavedThemeAndFont(prefs, savedFamily, savedSize, savedTheme, env.ghostty, fallbackThemeId);
}

function isHeadlessDesktop(): boolean {
  const list = displays();
  return list.length === 1 && list[0]?.name === "Headless";
}

function createQuitController(
  guard: (action: GuardedAction, dirtyPaths: string[], onProceed: () => void) => void,
  dirtyPaths: () => string[],
): { quit: () => void; edited: Accessor<boolean> } {
  const approved = signal(false);
  const exit = () =>
    runApprovedQuit(
      (v) => approved.set(v),
      () => {
        if (desktopAvailable && !isHeadlessDesktop()) {
          Application.quit();
          return;
        }
        if (desktopAvailable) Application.quit();
        process.exit(0);
      },
    );
  return {
    quit: () => (approved() ? exit() : guard("quit", dirtyPaths(), exit)),
    edited: computed(() => !approved() && dirtyPaths().length > 0),
  };
}

function modeLabel(mode: PreviewMode, rawLabel: string): string {
  if (mode === "preview") return "Preview";
  return mode === "diff" ? "Diff" : rawLabel;
}

/** Compute capability-driven `[Preview | Code | Diff]` pills for `tab` via `VIEWER_SPECS`. */
export function computeTabModeItems(tab: TabEntry | undefined): SegmentedItem<PreviewMode>[] {
  if (!tab) return [];
  const meta = tab.doc.file();
  const spec = VIEWER_SPECS[meta.classification.kind];
  const hasDiff = Boolean(meta.gitStatus || meta.diffPatch || tab.doc.dirty());
  const modes = spec.modes({
    mimeType: meta.classification.mimeType,
    editable: canSaveFile({ classification: meta.classification, readOnly: meta.readOnly }),
    hasDiff,
    currentMode: tab.doc.mode(),
  });
  if (modes.length <= 1) return [];
  return modes.map((m) => ({
    value: m,
    label: modeLabel(m, spec.rawModeLabel),
    testID: `mode-${m}`,
  }));
}

function animatePanelToggle(): void {
  if (!reduceMotion()) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  }
}

function collectNonCollidingRenames(
  renames: readonly Rename[],
  openPaths: readonly string[],
): Rename[] {
  const safe: Rename[] = [];
  let current = [...openPaths];
  for (const r of renames) {
    const nextList = current.map((p) => migratePath(p, [r]));
    if (new Set(nextList).size !== nextList.length) continue;
    safe.push(r);
    current = nextList;
  }
  return safe;
}

function applyTreeRenames(ctx: SessionCtx, renames: readonly Rename[], root: string): void {
  if (renames.length === 0) return;
  const safe = collectNonCollidingRenames(renames, ctx.tabs.openPaths());
  if (safe.length === 0) return;
  ctx.tabs.migrateRenamedTabs(safe, root);
  const curSel = ctx.selectedPath();
  if (curSel !== null) ctx.selectedPath.set(migratePath(curSel, safe));
  ctx.expandedIds.set(ctx.expandedIds().map((id) => migratePath(id, safe)));
}

async function refreshWorkspace(ctx: SessionCtx): Promise<void> {
  ctx.scanGen.value += 1;
  const generation = ctx.scanGen.value;
  const root = ctx.workspaceRoot();
  const scanned = await scanWorkspace(root);
  if (generation !== ctx.scanGen.value || root !== ctx.workspaceRoot()) return;
  const prev = ctx.snapshot();
  if (prev.root === scanned.root) {
    const renames = detectRenames(scanned.root, prev.entries, scanned.entries, {
      rootTruncated: Boolean(prev.rootTruncated || scanned.rootTruncated),
    });
    applyTreeRenames(ctx, renames, scanned.root);
  }
  ctx.tabs.syncGitStatus(scanned.root, scanned.gitStatusMap);
  ctx.snapshot.set(scanned);
  void warmWorkspaceFiles(scanned);
}

function resetWorkspaceState(ctx: SessionCtx, nextRoot: string): void {
  ctx.openError.set(null);
  ctx.filePrompt.set(null);
  ctx.trashConfirm.set(null);
  setClosedTabs(ctx, []);
  ctx.workspaceRoot.set(nextRoot);
  ctx.tabs.resetTabs();
  ctx.expandedIds.set([]);
  ctx.selectedPath.set(null);
  ctx.filterMode.set("all");
  if (nextRoot.length > 0) {
    const narrow = isSidebarNarrow(true, windowSize().width, ctx.sidebarWidth());
    batch(() => {
      ctx.sidebarAutoCollapsed.set(narrow);
      ctx.sidebarOpen.set(!narrow);
    });
  }
}

function withUnsavedGuard(
  ctx: SessionCtx,
  action: GuardedAction,
  dirtyPaths: string[],
  onProceed: () => void,
): void {
  const decision = decideGuard(ctx.pendingUnsaved(), dirtyPaths);
  if (decision === "run") {
    onProceed();
    return;
  }
  if (decision === "confirm") {
    const dirtyTabIds = dirtyPaths
      .map((p) => ctx.tabs.getTab(p)?.id)
      .filter((id): id is string => Boolean(id));
    ctx.pendingUnsaved.set({ action, dirtyPaths, dirtyTabIds, onProceed });
  }
}

function switchToWorkspace(ctx: SessionCtx, folderPath: string): void {
  const plan = planWorkspaceIntent(ctx.workspaceRoot(), ctx.tabs.tabs().length, {
    kind: "open",
    root: folderPath,
  });
  if (plan.action === "refresh") void refreshWorkspace(ctx);
  if (plan.action !== "reset") return;
  withUnsavedGuard(ctx, "switch-folder", ctx.tabs.dirtyPaths(), () => {
    resetWorkspaceState(ctx, plan.nextRoot);
    ctx.rememberWorkspace(plan.nextRoot);
    void refreshWorkspace(ctx);
  });
}

function closeWorkspace(ctx: SessionCtx): void {
  const plan = planWorkspaceIntent(ctx.workspaceRoot(), ctx.tabs.tabs().length, { kind: "close" });
  if (plan.action !== "reset") return;
  withUnsavedGuard(ctx, "close-folder", ctx.tabs.dirtyPaths(), () => {
    resetWorkspaceState(ctx, "");
    void refreshWorkspace(ctx);
  });
}

function clearWorkspaceTree(ctx: SessionCtx): void {
  if (ctx.workspaceRoot().length === 0) return;
  ctx.workspaceRoot.set("");
  ctx.snapshot.set(emptySnapshot());
  ctx.expandedIds.set([]);
}

async function setFileModeInSession(
  ctx: SessionCtx,
  filePath: string,
  mode: PreviewMode,
): Promise<void> {
  const tab = ctx.tabs.getTab(filePath);
  if (!tab) return;
  const meta = tab.doc.file();
  if (!allowsMode(meta.classification, mode)) return;
  const needPatch = mode === "diff" && !meta.diffPatch && meta.classification.kind !== "diff";
  const diffPatch = needPatch ? await getFileDiffPatch(filePath, ctx.workspaceRoot()) : undefined;
  ctx.tabs.setTabMode(filePath, mode, diffPatch);
}

function shouldExitDiffOnReopen(existing: TabEntry, opts?: OpenFileRequest): boolean {
  if (opts?.openInDiff || Boolean(opts?.location?.line)) return false;
  return existing.doc.mode() === "diff" && existing.doc.file().classification.kind !== "diff";
}

async function activateExistingTab(
  ctx: SessionCtx,
  existing: TabEntry,
  filePath: string,
  opts?: OpenFileRequest,
): Promise<void> {
  ctx.openError.set(null);
  if (opts?.openInDiff && existing.doc.mode() !== "diff") {
    await setFileModeInSession(ctx, filePath, "diff");
  } else if (shouldExitDiffOnReopen(existing, opts)) {
    ctx.tabs.setTabMode(filePath, existing.doc.file().classification.defaultMode);
  }
  ctx.tabs.openTab(toLoadedFileSnapshot(existing), { location: opts?.location });
  ctx.selectedPath.set(filePath);
}

async function loadFreshTabFile(
  ctx: SessionCtx,
  filePath: string,
  root: string,
  openInDiff?: boolean,
): Promise<LoadedFile | null> {
  const gitStatus = lookupGitStatus(filePath, root, ctx.snapshot().gitStatusMap);
  const warm = getPreloadedFile(filePath, root, gitStatus, openInDiff);
  if (warm) return warm;
  try {
    return await loadTabFile(filePath, root, openInDiff ? "diff" : undefined, gitStatus);
  } catch (err) {
    ctx.openError.set(describeFailure("open", path.basename(filePath), err));
    return null;
  }
}

async function openFileInSession(
  ctx: SessionCtx,
  filePath: string,
  opts?: OpenFileRequest,
): Promise<boolean> {
  const existing = ctx.tabs.getTab(filePath);
  if (existing) {
    await activateExistingTab(ctx, existing, filePath, opts);
    return true;
  }
  const loaded = await loadFreshTabFile(ctx, filePath, ctx.workspaceRoot(), opts?.openInDiff);
  if (!loaded) return false;
  ctx.openError.set(null);
  ctx.tabs.openTab(loaded, { location: opts?.location });
  ctx.selectedPath.set(filePath);
  return true;
}

async function openLooseClickFile(
  ctx: SessionCtx,
  filePath: string,
  location: TabLocation | null,
): Promise<void> {
  const existing = ctx.tabs.getTab(filePath);
  const loaded = existing
    ? toLoadedFileSnapshot(existing)
    : await loadFreshTabFile(ctx, filePath, "");
  if (!loaded) return;
  clearWorkspaceTree(ctx);
  ctx.openError.set(null);
  ctx.tabs.openTab(loaded, { location });
  ctx.selectedPath.set(filePath);
}

async function openExternalInSession(
  ctx: SessionCtx,
  rawRef: string,
  origin: ExternalOrigin = "click",
): Promise<void> {
  const target = await resolveExternalFileReference(rawRef);
  if (!target) {
    const name = path.basename(normalizeExternalFilePath(rawRef) || rawRef);
    ctx.openError.set(describeFailure("open", name, new Error("no such file")));
    return;
  }
  const location = target.line > 0 ? { line: target.line, column: target.column } : null;
  if (target.isDirectory) switchToWorkspace(ctx, target.path);
  else if (externalOpenKeepsTree(origin)) await openFileInSession(ctx, target.path, { location });
  else await openLooseClickFile(ctx, target.path, location);
  ctx.mainWindow?.focus();
}

function selectTabInSession(ctx: SessionCtx, filePath: string): void {
  ctx.openError.set(null);
  ctx.tabs.activateTab(filePath);
  ctx.selectedPath.set(filePath);
}

function closeSingleTabImmediate(ctx: SessionCtx, filePath: string): void {
  setClosedTabs(ctx, pushClosedTab(ctx.closedTabs, filePath));
  const nextActive = ctx.tabs.closeTab(filePath);
  if (ctx.selectedPath() === filePath) ctx.selectedPath.set(nextActive);
}

function closeSingleTabImmediateById(ctx: SessionCtx, tabId: string): void {
  const tab = ctx.tabs.getTabById(tabId);
  if (tab) closeSingleTabImmediate(ctx, tab.path());
}

function closeTabInSession(ctx: SessionCtx, filePath: string): void {
  const tab = ctx.tabs.getTab(filePath);
  if (!tab) return;
  const tabId = tab.id;
  withUnsavedGuard(ctx, "close-tab", tab.doc.dirty() ? [filePath] : [], () =>
    closeSingleTabImmediateById(ctx, tabId),
  );
}

function closeMultipleTabsInSession(ctx: SessionCtx, targetPaths: readonly string[]): void {
  if (targetPaths.length === 0) return;
  const targetIds = targetPaths
    .map((p) => ctx.tabs.getTab(p)?.id)
    .filter((id): id is string => Boolean(id));
  const dirtyTargets = targetPaths.filter((p) => Boolean(ctx.tabs.getTab(p)?.doc.dirty()));
  withUnsavedGuard(ctx, "close-tab", dirtyTargets, () => {
    for (const id of targetIds) closeSingleTabImmediateById(ctx, id);
  });
}

function closeOtherTabsInSession(ctx: SessionCtx, keepPath: string): void {
  const targets = ctx.tabs.tabs().map((t) => t.path()).filter((p) => p !== keepPath);
  closeMultipleTabsInSession(ctx, targets);
}

function closeTabsToRightInSession(ctx: SessionCtx, anchorPath: string): void {
  const paths = ctx.tabs.tabs().map((t) => t.path());
  const idx = paths.indexOf(anchorPath);
  if (idx >= 0) closeMultipleTabsInSession(ctx, paths.slice(idx + 1));
}

function createUntitledTabInSession(ctx: SessionCtx): void {
  ctx.nextUntitledSeq += 1;
  ctx.openError.set(null);
  ctx.tabs.openTab(createUntitledLoadedFile(ctx.nextUntitledSeq));
}

async function reopenClosedTabInSession(ctx: SessionCtx): Promise<void> {
  while (ctx.closedTabs.length > 0) {
    const popped = popClosedTab(ctx.closedTabs, new Set(ctx.tabs.openPaths()));
    setClosedTabs(ctx, popped.rest);
    if (!popped.path) return;
    if (await statDisk(popped.path)) {
      await openFileInSession(ctx, popped.path);
      return;
    }
  }
}

async function saveFileInSession(ctx: SessionCtx, filePath: string): Promise<SaveOutcome> {
  if (isUntitledPath(filePath)) return saveCopyAsInSession(ctx, filePath);
  const outcome = await saveInStore(ctx.tabs.fileStore, filePath, (file, text) =>
    saveFileText(file, text, ctx.workspaceRoot()),
  );
  if (outcome !== "saved") return outcome;
  if (ctx.tabs.getTab(filePath)?.doc.mode() === "diff") {
    await setFileModeInSession(ctx, filePath, "diff");
  }
  await refreshWorkspace(ctx);
  return outcome;
}

const DIRTY_TARGET_REASON = "close or save the unsaved open tab at this path first";

function reconcileLiveSaveAsTabs(
  ctx: SessionCtx,
  sourceId: string,
  target: string,
): string | null {
  const liveSource = ctx.tabs.getTabById(sourceId);
  if (!liveSource) return null;
  const liveExisting = ctx.tabs.getTab(target);
  if (liveExisting && liveExisting.id !== sourceId) {
    if (liveExisting.doc.dirty()) throw new Error(DIRTY_TARGET_REASON);
    ctx.tabs.closeTabById(liveExisting.id);
  }
  return liveSource.path();
}

async function finalizeMigratedSaveAs(
  ctx: SessionCtx,
  sourceId: string,
  target: string,
  saved: LoadedFile,
): Promise<boolean> {
  const curPath = reconcileLiveSaveAsTabs(ctx, sourceId, target);
  if (curPath === null) return false;
  if (target !== curPath) {
    ctx.tabs.migrateRenamedTabs([[curPath, target]], ctx.workspaceRoot());
    if (ctx.selectedPath() === curPath) ctx.selectedPath.set(target);
  }
  const latestTab = ctx.tabs.getTabById(sourceId);
  if (latestTab) {
    ctx.tabs.applySavedTab(target, settleSavedCopy(toLoadedFileSnapshot(latestTab), saved));
    if (latestTab.doc.mode() === "diff") await setFileModeInSession(ctx, target, "diff");
  }
  await refreshWorkspace(ctx);
  return true;
}

async function saveCopyAsInSession(ctx: SessionCtx, filePath: string): Promise<SaveOutcome> {
  const tab = ctx.tabs.getTab(filePath);
  if (!tab) return "skipped";
  const picked = await pickSavePath(toLoadedFileSnapshot(tab), ctx.workspaceRoot());
  if (!picked) return "cancelled";
  const target = path.normalize(picked);
  const existing = ctx.tabs.getTab(target);
  if (existing && existing.id !== tab.id && existing.doc.dirty()) {
    tab.doc.saveError.set(describeFailure("save", target, DIRTY_TARGET_REASON));
    return "failed";
  }
  const root = ctx.workspaceRoot();
  const prepared: LoadedFile = {
    ...relocateFile(toLoadedFileSnapshot(tab), target, root),
    classification: classifyFile(target),
    diskStamp: null,
    diskChanged: false,
  };
  tab.doc.saveError.set(null);
  try {
    const saved = await saveFileText(prepared, tab.doc.text(), root);
    return (await finalizeMigratedSaveAs(ctx, tab.id, target, saved)) ? "saved" : "skipped";
  } catch (err) {
    ctx.tabs.getTabById(tab.id)?.doc.saveError.set(describeFailure("save", target, err));
    return "failed";
  }
}

async function resolveConflictInSession(
  ctx: SessionCtx,
  choice: "reload" | "keep",
): Promise<void> {
  const filePath = ctx.tabs.activePath();
  const tab = filePath ? ctx.tabs.getTab(filePath) : undefined;
  if (!filePath || !tab) return;
  if (choice === "keep") {
    const stamp = (await readDiskStamp(filePath)) ?? tab.doc.diskStamp();
    ctx.tabs.keepTabEdits(filePath, stamp);
    return;
  }
  const fresh = await reloadFromDisk(toLoadedFileSnapshot(tab), ctx.workspaceRoot());
  if (fresh) ctx.tabs.reloadTab(filePath, fresh);
}

interface GuardTarget {
  id: string | null;
  initialPath: string;
}

function resolveGuardTargets(ctx: SessionCtx, guard: PendingUnsavedGuard): GuardTarget[] {
  const ids = guard.dirtyTabIds;
  return guard.dirtyPaths.map((initialPath, idx) => ({
    id: ids && ids.length === guard.dirtyPaths.length
      ? ids[idx]
      : (ctx.tabs.getTab(initialPath)?.id ?? null),
    initialPath,
  }));
}

function findTargetTab(ctx: SessionCtx, target: GuardTarget): TabEntry | undefined {
  return target.id ? ctx.tabs.getTabById(target.id) : ctx.tabs.getTab(target.initialPath);
}

function dismissPendingGuard(ctx: SessionCtx, guard: PendingUnsavedGuard | null): void {
  ctx.pendingUnsaved.set(null);
  if (guard?.action === "quit" && desktopAvailable) {
    Application.cancelQuitRequest();
  }
}

async function saveAllAndProceed(ctx: SessionCtx, guard: PendingUnsavedGuard): Promise<void> {
  const targets = resolveGuardTargets(ctx, guard);
  for (const target of targets) {
    const tab = findTargetTab(ctx, target);
    if (!tab) continue;
    const outcome = await saveFileInSession(ctx, tab.path());
    const latest = findTargetTab(ctx, target);
    if (outcome === "failed" || outcome === "cancelled" || latest?.doc.dirty()) {
      dismissPendingGuard(ctx, guard);
      if (latest) selectTabInSession(ctx, latest.path());
      return;
    }
  }
  ctx.pendingUnsaved.set(null);
  guard.onProceed();
}

function bindWorkspaceDiskPoller(ctx: SessionCtx): void {
  let lastStamp = "";
  let lastRoot = "";

  watchActiveInterval({
    baseMs: WORKSPACE_POLL_MS,
    maxMs: WORKSPACE_POLL_MAX_MS,
    lifecycle,
    enabled: () => ctx.workspaceRoot().length > 0,
    onResume: () => void refreshWorkspace(ctx),
    tick: async () => {
      const root = ctx.workspaceRoot();
      if (!root) return false;
      if (root !== lastRoot) {
        lastRoot = root;
        lastStamp = "";
      }
      const stamp = await readFolderStamps([root, ...ctx.expandedIds()]);
      if (stamp !== lastStamp) {
        lastStamp = stamp;
        await refreshWorkspace(ctx);
        return true;
      }
      const current = ctx.snapshot();
      if (!current.isGitRepo) return false;
      const gitStatusMap = await readGitStatus(root);
      if (ctx.workspaceRoot() !== root || current.root !== root) return false;
      if (sameGitStatus(gitStatusMap, current.gitStatusMap)) return false;
      ctx.snapshot.set(withGitStatus(current, gitStatusMap));
      ctx.tabs.syncGitStatus(root, gitStatusMap);
      return true;
    },
  });
}

function bindActiveTabDiskPoller(ctx: SessionCtx): void {
  const runCheck = watchActiveInterval({
    baseMs: DISK_CHECK_MS,
    maxMs: DISK_CHECK_MS,
    lifecycle,
    enabled: () => ctx.tabs.activePath() !== null,
    tick: async () => {
      const filePath = ctx.tabs.activePath();
      if (!filePath || isUntitledPath(filePath) || !ctx.tabs.getTab(filePath)) return false;
      const disk = await statDisk(filePath);
      return ctx.tabs.reconcileTabDisk(filePath, disk, (t, d) =>
        reloadFromDisk(toLoadedFileSnapshot(t), ctx.workspaceRoot(), d),
      );
    },
  });
  effect(() => {
    const active = ctx.tabs.activePath();
    if (!active) return;
    untracked(() => void runCheck());
  });
}

function bindDesktopOpenFiles(ctx: SessionCtx): void {
  if (!desktopAvailable) return;
  const stopOpenFiles = Application.on("openFiles", ({ paths }) => {
    void (async () => {
      for (const filePath of paths) {
        const origin: ExternalOrigin = ctx.workspaceRoot() ? "drop" : "click";
        await openExternalInSession(ctx, filePath, origin);
      }
      ctx.mainWindow?.focus();
    })();
  });
  cleanup(stopOpenFiles);
}

function bindColdStartAndQueueEffects(
  ctx: SessionCtx,
  initialRoot: string,
  initialThemeId: string,
  drainFinderOpenQueue: () => Promise<void>,
): void {
  let initialized = false;
  effect(() => {
    if (initialized) return;
    initialized = true;
    void initUserPreferences(ctx.prefs, initialThemeId);
    if (initialRoot) ctx.rememberWorkspace(initialRoot);
    deferOutOfEffect(() => void refreshWorkspace(ctx));
    void (async () => {
      const initFile = getInitialOpenFile();
      if (initFile) await openExternalInSession(ctx, initFile, "click");
      await drainFinderOpenQueue();
    })();
  });

  bindDesktopOpenFiles(ctx);

  effect(() => {
    const stopHostQueue = host.on("enqueueFinderOpen", (payload) => {
      if (typeof payload === "string" && payload.length > 0) {
        void openExternalInSession(ctx, payload, "click");
      }
    });
    if (!resolveFinderQueueDir()) {
      cleanup(() => stopHostQueue());
      return;
    }
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      void drainFinderOpenQueue();
      if (ticks >= 16) clearInterval(timer);
    }, 150);
    cleanup(() => {
      stopHostQueue();
      clearInterval(timer);
    });
  });
}

interface PreferenceControls {
  setFontFamily: (next: string) => void;
  adjustFontSize: (delta: number) => void;
  selectTheme: (nextId: string) => void;
  cycleTheme: () => void;
  resetFont: () => void;
}

function createPreferenceControls(prefs: PreferenceSignals): PreferenceControls {
  const selectTheme = (nextId: string) => {
    const resolved = getThemeById(nextId);
    prefs.themeId.set(resolved.id);
    Storage.setItem("aed.theme", resolved.id);
  };
  return {
    setFontFamily: (next) => {
      prefs.fontFamily.set(next);
      Storage.setItem("aed.fontFamily", next);
    },
    adjustFontSize: (delta) => {
      const clamped = Math.max(9, Math.min(28, prefs.fontSize() + delta));
      prefs.fontSize.set(clamped);
      Storage.setItem("aed.fontSize", String(clamped));
    },
    selectTheme,
    cycleTheme: () => {
      const idx = EDITOR_THEMES.findIndex((t) => t.id === prefs.themeId());
      selectTheme(EDITOR_THEMES[(idx + 1) % EDITOR_THEMES.length].id);
    },
    resetFont: () => {
      prefs.fontSize.set(DEFAULT_FONT_SIZE);
      Storage.setItem("aed.fontSize", String(DEFAULT_FONT_SIZE));
    },
  };
}

function selectTabByIndexInSession(ctx: SessionCtx, idx: number): void {
  const list = ctx.tabs.tabs();
  if (list.length === 0) return;
  const targetIdx = idx === 8 && list.length > 9 ? list.length - 1 : idx;
  const target = list[targetIdx];
  if (target) selectTabInSession(ctx, target.path());
}

function cycleTabInSession(ctx: SessionCtx, delta: -1 | 1): void {
  const list = ctx.tabs.tabs();
  const cur = ctx.tabs.activePath();
  const activeIdx = cur ? list.findIndex((t) => t.path() === cur) : -1;
  const nextIdx = stepTabIndex(list.length, activeIdx, delta);
  if (nextIdx >= 0) selectTabInSession(ctx, list[nextIdx].path());
}

function togglePreviewSourceInSession(ctx: SessionCtx): void {
  const tab = ctx.tabs.activeTab();
  if (!tab) return;
  const { classification } = tab.doc.file();
  if (!allowsMode(classification, "preview") || !allowsMode(classification, "source")) return;
  const next: PreviewMode = tab.doc.mode() === "preview" ? "source" : "preview";
  void setFileModeInSession(ctx, tab.path(), next);
}

function toggleSoftWrapInSession(ctx: SessionCtx): void {
  const tab = ctx.tabs.activeTab();
  if (!tab) return;
  const defaultWrap = resolveEditorLayout(
    tab.doc.file().classification,
    ctx.prefs.fontSize(),
  ).softWrap;
  ctx.tabs.toggleTabSoftWrap(tab.path(), defaultWrap);
}

async function saveAllDirtyTabs(ctx: SessionCtx): Promise<void> {
  const targets = ctx.tabs
    .dirtyPaths()
    .map((p) => ctx.tabs.getTab(p)?.id)
    .filter((id): id is string => Boolean(id));
  let focusId: string | null = null;
  for (const id of targets) {
    const tab = ctx.tabs.getTabById(id);
    if (!tab) continue;
    const outcome = await saveFileInSession(ctx, tab.path());
    if (outcome === "failed" && focusId === null) focusId = id;
  }
  const focusTab = focusId ? ctx.tabs.getTabById(focusId) : undefined;
  if (focusTab) selectTabInSession(ctx, focusTab.path());
}

function isDirectoryInEntries(
  entries: readonly { path: string; isDirectory: boolean; children?: readonly { path: string; isDirectory: boolean; children?: unknown[] }[] }[],
  targetPath: string,
): boolean {
  for (const e of entries) {
    if (e.path === targetPath) return e.isDirectory;
    if (e.children && isDirectoryInEntries(e.children as typeof entries, targetPath)) return true;
  }
  return false;
}

function expandAncestorDirs(ctx: SessionCtx, entryPath: string): void {
  const root = ctx.workspaceRoot();
  if (!root) return;
  const toAdd: string[] = [];
  let cur = path.dirname(entryPath);
  while (cur.length > root.length && isPathOrDescendant(cur, root)) {
    toAdd.push(cur);
    cur = path.dirname(cur);
  }
  if (toAdd.length === 0) return;
  ctx.expandedIds.update((prev) => {
    const next = new Set(prev);
    for (const dir of toAdd) next.add(dir);
    return Array.from(next);
  });
}

function openCreatePromptInSession(
  ctx: SessionCtx,
  kind: "new-file" | "new-folder",
  explicitParent?: string,
  knownIsFolder?: boolean,
): void {
  const root = ctx.workspaceRoot();
  if (!root) return;
  const sel = explicitParent ?? ctx.selectedPath();
  const isFolder =
    explicitParent !== undefined
      ? (knownIsFolder ?? (explicitParent === root || isDirectoryInEntries(ctx.snapshot().entries, explicitParent)))
      : sel === null || sel === root || isDirectoryInEntries(ctx.snapshot().entries, sel);
  const parentDir = resolveParentDirForTarget(root, sel, isFolder);
  ctx.filePrompt.set({ kind, targetPath: parentDir, initialName: "" });
}

function openRenamePromptInSession(ctx: SessionCtx, explicitPath?: string): void {
  const root = ctx.workspaceRoot();
  const target = explicitPath ?? ctx.selectedPath();
  if (!root || !target || target === root || isUntitledPath(target)) return;
  ctx.filePrompt.set({ kind: "rename", targetPath: target, initialName: path.basename(target) });
}

function requestTrashInSession(
  ctx: SessionCtx,
  explicitPath?: string,
  knownIsFolder?: boolean,
): void {
  const root = ctx.workspaceRoot();
  const target = explicitPath ?? ctx.selectedPath();
  if (!root || !target || target === root || isUntitledPath(target)) return;
  const affected = ctx.tabs.tabs().filter((t) => isPathOrDescendant(t.path(), target));
  const isFolder = knownIsFolder ?? isDirectoryInEntries(ctx.snapshot().entries, target);
  ctx.trashConfirm.set({
    targetPath: target,
    isFolder,
    dirtyTabNames: affected.filter((t) => t.doc.dirty()).map((t) => t.doc.file().name),
  });
}

async function submitFilePromptInSession(
  ctx: SessionCtx,
  req: FilePromptRequest,
  rawName: string,
): Promise<string | null> {
  try {
    if (req.kind === "new-file") {
      const created = await createWorkspaceEntry(req.targetPath, rawName, "file");
      expandAncestorDirs(ctx, created);
      await refreshWorkspace(ctx);
      await openFileInSession(ctx, created);
      return null;
    }
    if (req.kind === "new-folder") {
      const created = await createWorkspaceEntry(req.targetPath, rawName, "folder");
      expandAncestorDirs(ctx, created);
      ctx.selectedPath.set(created);
      ctx.expandedIds.update((xs) => (xs.includes(created) ? xs : [...xs, created]));
      await refreshWorkspace(ctx);
      return null;
    }
    const renamed = await renameWorkspaceEntry(req.targetPath, rawName);
    if (renamed !== req.targetPath) {
      applyTreeRenames(ctx, [[req.targetPath, renamed]], ctx.workspaceRoot());
      setClosedTabs(ctx, migrateClosedTabs(ctx.closedTabs, req.targetPath, renamed));
      await refreshWorkspace(ctx);
    }
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

async function confirmTrashInSession(ctx: SessionCtx, req: TrashConfirmRequest): Promise<void> {
  try {
    await trashWorkspaceEntry(req.targetPath, { testTrashDir: getTestTrashDir() });
  } catch (err) {
    ctx.openError.set(describeFailure("open", path.basename(req.targetPath), err));
    return;
  }
  for (const tab of ctx.tabs.tabs().filter((t) => isPathOrDescendant(t.path(), req.targetPath))) {
    ctx.tabs.closeTab(tab.path());
  }
  const curSel = ctx.selectedPath();
  if (curSel && isPathOrDescendant(curSel, req.targetPath)) {
    ctx.selectedPath.set(ctx.tabs.activePath());
  }
  ctx.expandedIds.update((xs) => xs.filter((id) => !isPathOrDescendant(id, req.targetPath)));
  setClosedTabs(ctx, pruneClosedTabs(ctx.closedTabs, req.targetPath));
  await refreshWorkspace(ctx);
}

async function duplicateFileInSession(ctx: SessionCtx, targetPath: string): Promise<void> {
  try {
    const copyPath = await duplicateWorkspaceFile(targetPath);
    expandAncestorDirs(ctx, copyPath);
    await refreshWorkspace(ctx);
    await openFileInSession(ctx, copyPath);
  } catch (err) {
    ctx.openError.set(describeFailure("save", path.basename(targetPath), err));
  }
}

function copyPathInSession(ctx: SessionCtx, targetPath: string | null | undefined, relative: boolean): void {
  if (!targetPath || isUntitledPath(targetPath)) return;
  const root = ctx.workspaceRoot();
  const value = relative && root ? relativePath(root, targetPath) : targetPath;
  void Clipboard.writeText(value);
}

function revealPathInSession(ctx: SessionCtx, targetPath: string | null | undefined): void {
  if (!targetPath || isUntitledPath(targetPath)) return;
  void revealPathInFinder(targetPath, { suppress: isFinderRevealSuppressed() }).catch((err) =>
    ctx.openError.set(describeFailure("open", path.basename(targetPath), err)),
  );
}

function openSidebarRowContextMenuInSession(
  ctx: SessionCtx,
  targetPath: string,
  isFolder: boolean,
  at: Point,
): void {
  if (!desktopAvailable) return;
  const root = ctx.workspaceRoot();
  const isRoot = targetPath === root;
  const items = resolveSidebarContextMenuItems({
    isRoot,
    isFolder,
    onNewFile: () => openCreatePromptInSession(ctx, "new-file", targetPath, isFolder),
    onNewFolder: () => openCreatePromptInSession(ctx, "new-folder", targetPath, isFolder),
    onRename: isRoot ? undefined : () => openRenamePromptInSession(ctx, targetPath),
    onDuplicate: isRoot || isFolder ? undefined : () => void duplicateFileInSession(ctx, targetPath),
    onTrash: isRoot ? undefined : () => requestTrashInSession(ctx, targetPath, isFolder),
    onCopyPath: () => copyPathInSession(ctx, targetPath, false),
    onCopyRelativePath: isRoot ? undefined : () => copyPathInSession(ctx, targetPath, true),
    onRevealInFinder: () => revealPathInSession(ctx, targetPath),
  });
  void DesktopMenu.popup(items, at);
}

function openTabContextMenuInSession(ctx: SessionCtx, tabPath: string, at: Point): void {
  if (!desktopAvailable) return;
  const list = ctx.tabs.tabs();
  const idx = list.findIndex((t) => t.path() === tabPath);
  if (idx < 0) return;
  const items = resolveTabContextMenuItems({
    untitled: isUntitledPath(tabPath),
    canCloseOthers: list.length > 1,
    canCloseRight: idx < list.length - 1,
    onClose: () => closeTabInSession(ctx, tabPath),
    onCloseOthers: () => closeOtherTabsInSession(ctx, tabPath),
    onCloseRight: () => closeTabsToRightInSession(ctx, tabPath),
    onCopyPath: () => copyPathInSession(ctx, tabPath, false),
    onCopyRelativePath: () => copyPathInSession(ctx, tabPath, true),
    onRevealInFinder: () => revealPathInSession(ctx, tabPath),
  });
  void DesktopMenu.popup(items, at);
}

function buildSessionActions(
  ctx: SessionCtx,
  prefControls: PreferenceControls,
  handleOpenFolder: () => Promise<void>,
  quit: () => void,
): AppActions {
  const withActive = (fn: (p: string) => void) => () => {
    const cur = ctx.tabs.activePath();
    if (cur) fn(cur);
  };
  return {
    toggleSidebar: () => {
      if (!canToggleSidebar(ctx.workspaceRoot())) return;
      animatePanelToggle();
      batch(() => {
        ctx.sidebarAutoCollapsed.set(false);
        ctx.sidebarOpen.update((v) => !v);
      });
    },
    toggleTerminal: () => {
      ctx.terminalOpen.update((v) => !v);
    },
    newTerminalTab: () => {
      if (!ctx.terminalOpen()) {
        ctx.terminalOpen.set(true);
      }
      ctx.newTerminalTabRequest.update((n) => n + 1);
    },
    openFolder: () => void handleOpenFolder(),
    closeFolder: () => closeWorkspace(ctx),
    openQuickOpen: () => {
      ctx.commandInitialQuery.set("");
      ctx.commandMode.set("files");
      ctx.commandOpen.set(true);
    },
    openCommandPalette: () => {
      ctx.commandInitialQuery.set("");
      ctx.commandMode.set("commands");
      ctx.commandOpen.set(true);
    },
    openGoToLine: () => {
      if (!ctx.tabs.activeTab()) return;
      ctx.commandInitialQuery.set(":");
      ctx.commandMode.set("files");
      ctx.commandOpen.set(true);
    },
    openFontSettings: () => ctx.fontDialogOpen.set(true),
    adjustFontSize: prefControls.adjustFontSize,
    resetFont: prefControls.resetFont,
    newUntitled: () => createUntitledTabInSession(ctx),
    newWorkspaceFile: () => openCreatePromptInSession(ctx, "new-file"),
    newWorkspaceFolder: () => openCreatePromptInSession(ctx, "new-folder"),
    renameSelectedFile: () => openRenamePromptInSession(ctx),
    trashSelectedFile: () => requestTrashInSession(ctx),
    copyCurrentPath: (relative) => copyPathInSession(ctx, ctx.tabs.activePath(), relative),
    revealCurrentInFinder: () => revealPathInSession(ctx, ctx.tabs.activePath()),
    saveCurrent: withActive((p) => void saveFileInSession(ctx, p)),
    saveAsCurrent: withActive((p) => {
      const tab = ctx.tabs.getTab(p);
      if (tab && canSaveFile(toLoadedFileSnapshot(tab))) void saveCopyAsInSession(ctx, p);
    }),
    saveAll: () => void saveAllDirtyTabs(ctx),
    closeCurrent: withActive((p) => closeTabInSession(ctx, p)),
    reopenClosedTab: () => void reopenClosedTabInSession(ctx),
    selectTabByIndex: (idx) => selectTabByIndexInSession(ctx, idx),
    cycleTab: (delta) => cycleTabInSession(ctx, delta),
    toggleTheme: prefControls.cycleTheme,
    togglePreviewSource: () => togglePreviewSourceInSession(ctx),
    toggleSoftWrap: () => toggleSoftWrapInSession(ctx),
    refresh: () => void refreshWorkspace(ctx),
    setMode: (mode) => withActive((p) => void setFileModeInSession(ctx, p, mode))(),
    quit,
  };
}

const HOME_DIR = os.homedir();

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusKindDetail(file: LoadedFile): string | null {
  const kind = file.classification.kind;
  if (kind === "image" || kind === "video" || kind === "audio") return formatMediaMeta(file);
  if (kind === "quicklook") return (file.name.split(".").pop() || "PDF").toUpperCase();
  if (kind === "table" || kind === "binary") return null;
  return file.classification.language || kind;
}

function formatStatusFilePath(file: LoadedFile, root: string): string {
  if (isUntitledPath(file.path)) return file.name;
  return root ? file.relPath : shortenHomePath(file.path, HOME_DIR);
}

function formatStatusSize(file: LoadedFile): string {
  if (file.classification.kind === "table") {
    return `${file.tableData?.rows.length ?? 0} rows`;
  }
  return formatBytes(file.size);
}

function buildStatusSegments(
  file: LoadedFile | undefined,
  root: string,
  cursor: { line: number; col: number },
  caretCount = 1,
): string[] {
  if (!file) return [];
  const out = [formatStatusFilePath(file, root), formatStatusSize(file)];
  if (getActiveView(file) === "editor") {
    const caretSuffix = caretCount > 1 ? ` · ${caretCount} carets` : "";
    out.push(`Ln ${cursor.line}, Col ${cursor.col}${caretSuffix}`);
  }
  const detail = statusKindDetail(file);
  if (detail) out.push(detail);
  return out;
}

function formatFolderLabel(root: string): string {
  if (!root) return "Quick Open";
  return root.split("/").filter(Boolean).pop() || "workspace";
}

function computeActiveReveal(tab: TabEntry | undefined): FileLocation | null {
  const rev = tab?.view.pendingReveal();
  return tab && rev ? { path: tab.path(), line: rev.line, column: rev.column } : null;
}

function computeActiveFile(tab: TabEntry | undefined): LoadedFile | undefined {
  return tab ? toLoadedFileSnapshot(tab) : undefined;
}

function computeActiveCursor(tab: TabEntry | undefined): { line: number; col: number } {
  return tab ? tab.view.cursor() : { line: 1, col: 1 };
}

function selectFilteredTree(mode: "all" | "changed", snap: WorkspaceSnapshot): TreeItem[] {
  return mode === "all" ? snap.treeItemsAll : snap.treeItemsChanged;
}

function setActiveTabCursor(ctx: SessionCtx, line: number, col: number, caretCount = 1): void {
  const tab = ctx.tabs.activeTab();
  if (!tab) return;
  tab.view.cursor.set({ line: line + 1, col: col + 1 });
  tab.view.caretCount.set(Math.max(1, caretCount));
}

function clearActiveTabReveal(ctx: SessionCtx): void {
  const tab = ctx.tabs.activeTab();
  if (tab) tab.view.pendingReveal.set(null);
}

function dismissActiveSaveError(ctx: SessionCtx): void {
  const cur = ctx.tabs.activePath();
  if (cur) ctx.tabs.setTabSaveError(cur, null);
}

async function pickAndSwitchWorkspace(ctx: SessionCtx): Promise<void> {
  const chosen = await pickWorkspaceFolder(ctx.workspaceRoot());
  if (chosen) switchToWorkspace(ctx, chosen);
}

function routePaletteSelection(
  ctx: SessionCtx,
  itemId: string,
  handleOpenFolder: () => Promise<void>,
): void {
  if (itemId === OPEN_FOLDER_CMD_ID) void handleOpenFolder();
  else if (itemId.startsWith("recent:")) switchToWorkspace(ctx, itemId.slice(7));
  else if (itemId.startsWith("goto:")) {
    const [, lineStr, colStr] = itemId.split(":");
    const line = Number.parseInt(lineStr ?? "", 10);
    const column = Number.parseInt(colStr ?? "1", 10);
    const active = ctx.tabs.activeTab();
    if (active && line > 0) applyTabLocation(active, { line, column: column > 0 ? column : 1 });
  } else void openFileInSession(ctx, itemId);
}

function createInitialSessionCtx(
  initialRoot: string,
  mainWindow: WindowRef | null,
  initialThemeId: string,
): SessionCtx {
  const recentWorkspaces = signal<string[]>([]);
  const recentLoaded = getStorageWithFallback("recentWorkspaces").then((raw) =>
    recentWorkspaces.set(parseRecentWorkspaces(raw)),
  );
  const prefs: PreferenceSignals = {
    fontFamily: signal<string>(DEFAULT_FONT_FAMILY),
    fontSize: signal<number>(DEFAULT_FONT_SIZE),
    themeId: signal<string>(initialThemeId),
  };
  return {
    mainWindow,
    workspaceRoot: signal<string>(initialRoot),
    recentWorkspaces,
    snapshot: signal<WorkspaceSnapshot>(emptySnapshot()),
    filterMode: signal<"all" | "changed">("all"),
    expandedIds: signal<string[]>([]),
    selectedPath: signal<string | null>(null),
    tabs: createTabStore(),
    sidebarOpen: signal<boolean>(true),
    sidebarAutoCollapsed: signal<boolean>(false),
    sidebarWidth: signal<number>(240),
    terminalOpen: signal<boolean>(false),
    terminalHeight: signal<number>(224),
    newTerminalTabRequest: signal<number>(0),
    commandOpen: signal<boolean>(false),
    commandMode: signal<"files" | "commands">("files"),
    commandInitialQuery: signal<string>(""),
    prefs,
    fontDialogOpen: signal<boolean>(false),
    pendingUnsaved: signal<PendingUnsavedGuard | null>(null),
    openError: signal<string | null>(null),
    filePrompt: signal<FilePromptRequest | null>(null),
    trashConfirm: signal<TrashConfirmRequest | null>(null),
    closedTabs: [],
    closedTabCount: signal<number>(0),
    nextUntitledSeq: 0,
    scanGen: { value: 0 },
    rememberWorkspace: (folderPath) =>
      void recentLoaded.then(() => recordRecentWorkspace(recentWorkspaces, folderPath)),
  };
}

export interface WorkspaceSession {
  workspaceRoot: Signal<string>;
  folderLabel: Accessor<string>;
  recentWorkspaces: Signal<string[]>;
  snapshot: Signal<WorkspaceSnapshot>;
  filterMode: Signal<"all" | "changed">;
  expandedIds: Signal<string[]>;
  selectedPath: Signal<string | null>;
  tabs: TabStore;
  activeTab: Accessor<TabEntry | undefined>;
  activeFile: Accessor<LoadedFile | undefined>;
  activeModeItems: Accessor<SegmentedItem<PreviewMode>[]>;
  activeReveal: Accessor<FileLocation | null>;
  activeCursor: Accessor<{ line: number; col: number }>;
  statusSegments: Accessor<string[]>;
  sessionMode: Accessor<WindowMode>;
  editorSurface: Accessor<EditorSurface>;
  sidebarOpen: Signal<boolean>;
  sidebarAutoCollapsed: Accessor<boolean>;
  sidebarWidth: Signal<number>;
  terminalOpen: Signal<boolean>;
  terminalHeight: Signal<number>;
  newTerminalTabRequest: Accessor<number>;
  /** Rises each time the keyboard should go back to the editor. */
  editorFocusRequest: Accessor<number>;
  menuPanelState: Accessor<PanelState>;
  commandOpen: Signal<boolean>;
  commandMode: Signal<"files" | "commands">;
  commandInitialQuery: Signal<string>;
  fontFamily: Signal<string>;
  fontSize: Signal<number>;
  themeId: Signal<string>;
  activeTheme: Accessor<EditorTheme>;
  fontDialogOpen: Signal<boolean>;
  pendingUnsaved: Signal<PendingUnsavedGuard | null>;
  openError: Signal<string | null>;
  filePrompt: Signal<FilePromptRequest | null>;
  trashConfirm: Signal<TrashConfirmRequest | null>;
  changedCount: Accessor<number>;
  treeItems: Accessor<TreeItem[]>;
  paletteFileItems: Accessor<CommandItem[]>;
  edited: Accessor<boolean>;
  actions: AppActions;
  setFontFamily: (next: string) => void;
  adjustFontSize: (delta: number) => void;
  selectTheme: (nextId: string) => void;
  resetFont: () => void;
  switchToWorkspace: (folderPath: string) => void;
  closeWorkspace: () => void;
  handleOpenFolder: () => Promise<void>;
  selectTab: (filePath: string) => void;
  closeTab: (filePath: string) => void;
  openTabContextMenu: (tabPath: string, at: Point) => void;
  openSidebarRowContextMenu: (targetPath: string, isFolder: boolean, at: Point) => void;
  openSidebarRootContextMenu: (at: Point) => void;
  requestRenameFile: (targetPath: string) => void;
  requestTrashFile: (targetPath: string) => void;
  submitFilePrompt: (req: FilePromptRequest, rawName: string) => Promise<string | null>;
  confirmTrash: (req: TrashConfirmRequest) => Promise<void>;
  copyPath: (targetPath: string, relative?: boolean) => void;
  revealInFinder: (targetPath: string) => void;
  openFileInTab: (filePath: string, opts?: OpenFileRequest) => Promise<void>;
  openFileFromTerminal: (filePath: string, loc?: TabLocation | null) => Promise<void>;
  requestEditorFocus: () => void;
  openExternalFile: (rawRef: string, origin?: ExternalOrigin) => Promise<void>;
  handlePaletteSelectFile: (itemId: string) => void;
  handleTextChange: (filePath: string, nextText: string) => void;
  handleCursorChange: (line: number, col: number) => void;
  handleSelectionMetaChange: (line: number, col: number, caretCount: number) => void;
  clearActiveReveal: () => void;
  setFileMode: (filePath: string, mode: PreviewMode) => Promise<void>;
  saveFile: (filePath: string) => Promise<SaveOutcome>;
  saveCopyAs: (filePath: string) => Promise<void>;
  resolveConflict: (choice: "reload" | "keep") => Promise<void>;
  dismissSaveError: () => void;
  handleSaveAndProceed: (guard: PendingUnsavedGuard) => Promise<void>;
  handleDiscardAndProceed: (guard: PendingUnsavedGuard) => void;
  handleCancelUnsavedGuard: () => void;
}

/**
 * However the terminal hides (⌘J, its hide button, its last tab closing, `exit`), the keyboard goes
 * back to the editor, as Peek and Xcode hand it back from their consoles: the count rises once per hide.
 */
export function bindEditorFocusOnTerminalHide(
  terminalOpen: Accessor<boolean>,
  requests: Signal<number> = signal(0),
): Accessor<number> {
  let wasOpen = untracked(terminalOpen);
  effect(() => {
    const open = terminalOpen();
    if (wasOpen && !open) requests.update((n) => n + 1);
    wasOpen = open;
  });
  return requests;
}

function computeTabMenuCapabilities(snap: LoadedFile | undefined) {
  if (!snap) {
    return {
      canSave: false,
      canSaveAs: false,
      canGoToLine: false,
      canTogglePreview: false,
      canToggleWordWrap: false,
    };
  }
  const saveable = canSaveFile(snap);
  const allowsSource = allowsMode(snap.classification, "source");
  return {
    canSave: saveable && (snap.dirty || isUntitledPath(snap.path)),
    canSaveAs: saveable,
    canGoToLine: allowsSource,
    canTogglePreview: allowsSource && allowsMode(snap.classification, "preview"),
    canToggleWordWrap: allowsSource,
  };
}

function computeMenuPanelState(ctx: SessionCtx): PanelState {
  const hasFolder = ctx.workspaceRoot().length > 0;
  const tab = ctx.tabs.activeTab();
  const snap = tab ? toLoadedFileSnapshot(tab) : undefined;
  return {
    sidebar: ctx.sidebarOpen() && hasFolder,
    terminal: ctx.terminalOpen(),
    hasFolder,
    tabCount: ctx.tabs.tabs().length,
    hasDirty: ctx.tabs.hasDirtyTabs(),
    canReopenClosedTab: ctx.closedTabCount() > 0,
    ...computeTabMenuCapabilities(snap),
  };
}

export function createWorkspaceSession(mainWindow: WindowRef | null = null): WorkspaceSession {
  const initialRoot = getInitialWorkspaceRoot();
  const initialThemeId = defaultThemeIdForScheme(untracked(colorScheme));
  const ctx = createInitialSessionCtx(initialRoot, mainWindow, initialThemeId);
  const prefs = ctx.prefs;

  const activeTheme = computed(() => getThemeById(prefs.themeId()));
  effect(() => {
    const theme = activeTheme();
    setColorScheme(theme.appearance);
    void syncThemeTokens(theme);
  });

  const sessionMode = computed(() =>
    deriveWindowMode(ctx.workspaceRoot(), ctx.tabs.tabs().length),
  );

  const drainFinderOpenQueue = serialize(async () => {
    const queued = await consumeFinderOpenQueue();
    for (const ref of queued) await openExternalInSession(ctx, ref, "click");
  });

  bindColdStartAndQueueEffects(ctx, initialRoot, initialThemeId, drainFinderOpenQueue);
  bindActiveTabDiskPoller(ctx);
  bindWorkspaceDiskPoller(ctx);
  bindSidebarAutoCollapse({
    hasFolder: () => ctx.workspaceRoot().length > 0,
    windowWidth: () => windowSize().width,
    sidebarWidth: ctx.sidebarWidth,
    sidebarOpen: ctx.sidebarOpen,
    sidebarAutoCollapsed: ctx.sidebarAutoCollapsed,
    onTransition: animatePanelToggle,
  });
  bindLayoutPersistence(ctx);

  const handleOpenFolder = () => pickAndSwitchWorkspace(ctx);
  const prefControls = createPreferenceControls(prefs);
  const quitting = createQuitController(
    (act, dirty, proceed) => withUnsavedGuard(ctx, act, dirty, proceed),
    () => ctx.tabs.dirtyPaths(),
  );
  const actions = buildSessionActions(
    ctx,
    prefControls,
    handleOpenFolder,
    quitting.quit,
  );
  const activeFile = computed(() => computeActiveFile(ctx.tabs.activeTab()));
  const activeCursor = computed(() => computeActiveCursor(ctx.tabs.activeTab()));
  const editorFocusRequests = signal(0);
  const editorFocusRequest = bindEditorFocusOnTerminalHide(ctx.terminalOpen, editorFocusRequests);
  const requestEditorFocus = () => editorFocusRequests.update((n) => n + 1);
  const menuPanelState = computed(() => computeMenuPanelState(ctx));

  return {
    workspaceRoot: ctx.workspaceRoot,
    folderLabel: computed(() => formatFolderLabel(ctx.workspaceRoot())),
    recentWorkspaces: ctx.recentWorkspaces,
    snapshot: ctx.snapshot,
    filterMode: ctx.filterMode,
    expandedIds: ctx.expandedIds,
    selectedPath: ctx.selectedPath,
    tabs: ctx.tabs,
    activeTab: ctx.tabs.activeTab,
    activeFile,
    activeModeItems: computed(() => computeTabModeItems(ctx.tabs.activeTab())),
    activeReveal: computed(() => computeActiveReveal(ctx.tabs.activeTab())),
    activeCursor,
    statusSegments: computed(() =>
      buildStatusSegments(
        activeFile(),
        ctx.workspaceRoot(),
        activeCursor(),
        ctx.tabs.activeTab()?.view.caretCount() ?? 1,
      ),
    ),
    sessionMode,
    editorSurface: computed(() =>
      deriveEditorSurface(ctx.workspaceRoot(), ctx.tabs.activeTab() !== undefined),
    ),
    sidebarOpen: ctx.sidebarOpen,
    sidebarAutoCollapsed: ctx.sidebarAutoCollapsed,
    sidebarWidth: ctx.sidebarWidth,
    terminalOpen: ctx.terminalOpen,
    terminalHeight: ctx.terminalHeight,
    newTerminalTabRequest: ctx.newTerminalTabRequest,
    editorFocusRequest,
    menuPanelState,
    commandOpen: ctx.commandOpen,
    commandMode: ctx.commandMode,
    commandInitialQuery: ctx.commandInitialQuery,
    fontFamily: prefs.fontFamily,
    fontSize: prefs.fontSize,
    themeId: prefs.themeId,
    activeTheme,
    fontDialogOpen: ctx.fontDialogOpen,
    pendingUnsaved: ctx.pendingUnsaved,
    openError: ctx.openError,
    filePrompt: ctx.filePrompt,
    trashConfirm: ctx.trashConfirm,
    changedCount: computed(() => Object.keys(ctx.snapshot().gitStatusMap).length),
    treeItems: computed(() => selectFilteredTree(ctx.filterMode(), ctx.snapshot())),
    paletteFileItems: computed(() =>
      buildQuickOpenItems(
        ctx.workspaceRoot(),
        ctx.snapshot().commandItems,
        ctx.recentWorkspaces(),
      ),
    ),
    edited: quitting.edited,
    actions,
    setFontFamily: prefControls.setFontFamily,
    adjustFontSize: prefControls.adjustFontSize,
    selectTheme: prefControls.selectTheme,
    resetFont: prefControls.resetFont,
    switchToWorkspace: (p) => switchToWorkspace(ctx, p),
    closeWorkspace: () => closeWorkspace(ctx),
    handleOpenFolder,
    selectTab: (p) => selectTabInSession(ctx, p),
    closeTab: (p) => closeTabInSession(ctx, p),
    openTabContextMenu: (p, at) => openTabContextMenuInSession(ctx, p, at),
    openSidebarRowContextMenu: (p, isFolder, at) =>
      openSidebarRowContextMenuInSession(ctx, p, isFolder, at),
    openSidebarRootContextMenu: (at) => {
      const root = ctx.workspaceRoot();
      if (root) openSidebarRowContextMenuInSession(ctx, root, true, at);
    },
    requestRenameFile: (p) => openRenamePromptInSession(ctx, p),
    requestTrashFile: (p) => requestTrashInSession(ctx, p),
    submitFilePrompt: (req, rawName) => submitFilePromptInSession(ctx, req, rawName),
    confirmTrash: (req) => confirmTrashInSession(ctx, req),
    copyPath: (p, rel = false) => copyPathInSession(ctx, p, rel),
    revealInFinder: (p) => revealPathInSession(ctx, p),
    openFileInTab: async (p, opts) => {
      await openFileInSession(ctx, p, opts);
    },
    openFileFromTerminal: async (p, loc) => {
      if (await openFileInSession(ctx, p, { location: loc })) requestEditorFocus();
    },
    requestEditorFocus,
    openExternalFile: (raw, origin) => openExternalInSession(ctx, raw, origin),
    handlePaletteSelectFile: (id) => routePaletteSelection(ctx, id, handleOpenFolder),
    handleTextChange: (p, text) => ctx.tabs.updateTabBufferText(p, text),
    handleCursorChange: (line, col) => setActiveTabCursor(ctx, line, col),
    handleSelectionMetaChange: (line, col, carets) => setActiveTabCursor(ctx, line, col, carets),
    clearActiveReveal: () => clearActiveTabReveal(ctx),
    setFileMode: (p, m) => setFileModeInSession(ctx, p, m),
    saveFile: (p) => saveFileInSession(ctx, p),
    saveCopyAs: async (p) => {
      await saveCopyAsInSession(ctx, p);
    },
    resolveConflict: (choice) => resolveConflictInSession(ctx, choice),
    dismissSaveError: () => dismissActiveSaveError(ctx),
    handleSaveAndProceed: (g) => saveAllAndProceed(ctx, g),
    handleDiscardAndProceed: (g) => {
      ctx.pendingUnsaved.set(null);
      g.onProceed();
    },
    handleCancelUnsavedGuard: () => dismissPendingGuard(ctx, ctx.pendingUnsaved()),
  };
}
