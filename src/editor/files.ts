// One window's open files and their copies on disk (DESIGN.md「状态机清单」#3,
// #4, #14): loading and reusing a tab's copy, edits, modes, saving, the disk
// checks of the active tab and of the folder, renames made outside Aed.
import path from "path";
import { cleanup, effect, lifecycle, type Accessor, type Signal } from "nsh";
import type { PreviewMode } from "../classify";
import {
  createModeTracker,
  createTabActivationTracker,
  serialize,
  type ModeTracker,
  type TabActivationTracker,
} from "../session";
import { describeFailure, saveInStore, settleSavedCopy, type FileStore, type SaveOutcome } from "../saving";
import {
  allowsMode,
  canSaveFile,
  detectRenames,
  getFileDiffPatch,
  getPreloadedFile,
  hasChangedOnDisk,
  loadTabFile,
  lookupGitStatus,
  migratePath,
  pickSavePath,
  readDiskStamp,
  readFolderStamps,
  readGitStatus,
  relocateFile,
  reloadFromDisk,
  reloadIfChangedOnDisk,
  sameGitStatus,
  saveFileText,
  withGitStatus,
  type GitStatusCode,
  type LoadedFile,
  type Rename,
  type WorkspaceSnapshot,
} from "../workspace";

export type DiffFetcher = (filePath: string, root: string) => Promise<string>;

export function tryReuseLoadedFileSync(
  current: Record<string, LoadedFile>,
  filePath: string,
  root: string,
  statusMap: Record<string, GitStatusCode>,
  openInDiff?: boolean
): LoadedFile | null {
  const gitStatus = lookupGitStatus(filePath, root, statusMap);
  const existing = current[filePath];
  if (!existing) {
    return getPreloadedFile(filePath, root, gitStatus, openInDiff);
  }
  if (openInDiff && existing.mode !== "diff") {
    if (!existing.diffPatch) return null;
    return { ...existing, mode: "diff", gitStatus };
  }
  if (!openInDiff && existing.mode === "diff" && existing.classification.kind !== "diff") {
    return { ...existing, mode: existing.classification.defaultMode, gitStatus };
  }
  if (existing.gitStatus === gitStatus) return existing;
  return { ...existing, gitStatus };
}

export async function fetchOrReuseLoadedFile(
  current: Record<string, LoadedFile>,
  filePath: string,
  root: string,
  statusMap: Record<string, GitStatusCode>,
  openInDiff?: boolean,
  fetchDiff: DiffFetcher = getFileDiffPatch
): Promise<LoadedFile> {
  const syncHit = tryReuseLoadedFileSync(current, filePath, root, statusMap, openInDiff);
  if (syncHit) return syncHit;
  const gitStatus = lookupGitStatus(filePath, root, statusMap);
  const existing = current[filePath];
  if (!existing) {
    return loadTabFile(filePath, root, openInDiff ? "diff" : undefined, gitStatus);
  }
  return resolveModeFile({ ...existing, gitStatus }, "diff", root, fetchDiff);
}

export async function resolveModeFile(
  file: LoadedFile,
  mode: PreviewMode,
  root: string,
  fetchDiff: DiffFetcher = getFileDiffPatch
): Promise<LoadedFile> {
  if (!allowsMode(file.classification, mode)) return file;
  const diffPatch =
    mode === "diff" && !file.diffPatch
      ? await fetchDiff(file.path, root)
      : file.diffPatch;
  return { ...file, mode, diffPatch };
}

export function updateFileTextInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  newText: string
): void {
  const file = loadedFiles()[filePath];
  if (!file) return;
  loadedFiles.set({
    ...loadedFiles(),
    [filePath]: { ...file, text: newText, dirty: newText !== file.savedText },
  });
}

const defaultModeTracker = createModeTracker();

/** Cache a resolved diff patch on a copy when a newer mode switch superseded the transition. */
function applySupersededDiffPatch(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  expectedSavedText: string,
  diffPatch: string
): void {
  if (!diffPatch) return;
  const latest = loadedFiles()[filePath];
  if (!latest || latest.diffPatch || latest.savedText !== expectedSavedText) return;
  loadedFiles.set({ ...loadedFiles(), [filePath]: { ...latest, diffPatch } });
}

async function fetchModeResolved(
  file: LoadedFile,
  mode: PreviewMode,
  root: string,
  fetchDiff: DiffFetcher | undefined,
  isLatest: () => boolean
): Promise<LoadedFile | null> {
  try {
    return await resolveModeFile(file, mode, root, fetchDiff);
  } catch (error) {
    if (!isLatest()) return null;
    throw error;
  }
}

function applyResolvedMode(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  expectedSavedText: string,
  mode: PreviewMode,
  diffPatch: string,
  isLatest: () => boolean
): void {
  const latest = loadedFiles()[filePath];
  if (!latest) return;
  if (!isLatest()) {
    applySupersededDiffPatch(loadedFiles, filePath, expectedSavedText, diffPatch);
    return;
  }
  loadedFiles.set({ ...loadedFiles(), [filePath]: { ...latest, mode, diffPatch } });
}

export async function updateFileModeInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  mode: PreviewMode,
  root: string,
  opts: { modeTracker?: ModeTracker; fetchDiff?: DiffFetcher } = {}
): Promise<void> {
  const file = loadedFiles()[filePath];
  if (!file || !allowsMode(file.classification, mode)) return;
  const isLatest = (opts.modeTracker ?? defaultModeTracker).begin(filePath);
  if (mode !== "diff" || file.diffPatch) {
    loadedFiles.set({ ...loadedFiles(), [filePath]: { ...file, mode } });
    return;
  }
  const resolved = await fetchModeResolved(file, mode, root, opts.fetchDiff, isLatest);
  if (!resolved) return;
  applyResolvedMode(loadedFiles, filePath, file.savedText, mode, resolved.diffPatch, isLatest);
}

export type TabModeChoice = "fetched" | "existing";

/** Merge a freshly loaded tab copy without discarding edits, undos, or saves made meanwhile. */
export function mergeLoadedTab(
  existing: LoadedFile | undefined,
  fetched: LoadedFile,
  modeChoice: TabModeChoice
): LoadedFile {
  if (!existing) return fetched;
  const sameDiskCopy = existing.savedText === fetched.savedText;
  const diffPatch = sameDiskCopy ? fetched.diffPatch || existing.diffPatch : existing.diffPatch;
  return {
    ...existing,
    gitStatus: fetched.gitStatus ?? existing.gitStatus,
    diffPatch,
    mode: modeChoice === "fetched" ? fetched.mode : existing.mode,
  };
}

function placeLoadedTab(
  opts: TabOpenerOpts,
  filePath: string,
  file: LoadedFile,
  modeChoice: TabModeChoice
): void {
  const current = opts.loadedFiles();
  const merged = mergeLoadedTab(current[filePath], file, modeChoice);
  if (current[filePath] !== merged) {
    opts.loadedFiles.set({ ...current, [filePath]: merged });
  }
  if (!opts.openTabs().includes(filePath)) {
    opts.openTabs.update((tabs) => [...tabs, filePath]);
  }
}

async function tryLoadTabFile(
  opts: TabOpenerOpts,
  fetchFile: typeof fetchOrReuseLoadedFile,
  filePath: string,
  root: string,
  openInDiff: boolean | undefined,
  showError: () => boolean
): Promise<LoadedFile | null> {
  try {
    return await fetchFile(
      opts.loadedFiles(),
      filePath,
      root,
      opts.gitStatusMap(),
      openInDiff
    );
  } catch (err) {
    if (showError()) {
      opts.openError.set(describeFailure("open", path.basename(filePath), err));
    }
    return null;
  }
}

function applyTabActivation(
  opts: TabOpenerOpts,
  tracker: TabActivationTracker,
  modeTracker: ModeTracker,
  filePath: string,
  file: LoadedFile,
  modeChoice: TabModeChoice
): void {
  opts.openError.set(null);
  placeLoadedTab(opts, filePath, file, modeChoice);
  tracker.noteChange();
  if (modeChoice === "fetched") modeTracker.invalidate(filePath);
  opts.activeFilePath.set(filePath);
  opts.selectedPath.set(filePath);
}

async function finishAsyncTabOpen(
  opts: TabOpenerOpts,
  tracker: TabActivationTracker,
  modeTracker: ModeTracker,
  fetchFile: typeof fetchOrReuseLoadedFile,
  filePath: string,
  openInDiff: boolean | undefined
): Promise<void> {
  const root = opts.workspaceRoot();
  const settle = tracker.begin();
  const isLatestMode = modeTracker.begin(filePath);
  const wasOpen = opts.openTabs().includes(filePath);
  const file = await tryLoadTabFile(
    opts,
    fetchFile,
    filePath,
    root,
    openInDiff,
    () => settle() === "active" && isLatestMode()
  );
  if (!file) return;
  const landing = settle();
  if (landing === "stale") return;
  if (wasOpen && !opts.openTabs().includes(filePath)) return;
  if (landing === "background") {
    placeLoadedTab(opts, filePath, file, "existing");
    return;
  }
  const modeChoice: TabModeChoice = isLatestMode() ? "fetched" : "existing";
  applyTabActivation(opts, tracker, modeTracker, filePath, file, modeChoice);
}

export interface TabOpenerOpts {
  loadedFiles: Signal<Record<string, LoadedFile>>;
  openTabs: Signal<string[]>;
  activeFilePath: Signal<string | null>;
  selectedPath: Signal<string | null>;
  openError: Signal<string | null>;
  workspaceRoot: Accessor<string>;
  gitStatusMap: Accessor<Record<string, GitStatusCode>>;
  modeTracker?: ModeTracker;
  fetchFile?: typeof fetchOrReuseLoadedFile;
  reuseSync?: typeof tryReuseLoadedFileSync;
}

export interface TabOpener {
  openFileInTab: (filePath: string, openInDiff?: boolean) => Promise<void>;
  activateLoadedTab: (filePath: string, file: LoadedFile) => void;
  loadForTab: (
    filePath: string,
    root: string,
    openInDiff?: boolean,
    showError?: () => boolean
  ) => Promise<LoadedFile | null>;
  selectTab: (filePath: string) => void;
  beginOpen: () => () => "active" | "background" | "stale";
  resetSession: () => void;
}

/** Coordinates loading, activating, and switching file tabs without letting stale loads steal focus or mode. */
export function createTabOpener(opts: TabOpenerOpts): TabOpener {
  const fetchFile = opts.fetchFile ?? fetchOrReuseLoadedFile;
  const reuseSync = opts.reuseSync ?? tryReuseLoadedFileSync;
  const tracker = createTabActivationTracker();
  const modeTracker = opts.modeTracker ?? defaultModeTracker;

  const activateLoadedTab = (filePath: string, file: LoadedFile) => {
    applyTabActivation(opts, tracker, modeTracker, filePath, file, "fetched");
  };

  const openFileInTab = async (filePath: string, openInDiff?: boolean) => {
    const syncHit = reuseSync(
      opts.loadedFiles(),
      filePath,
      opts.workspaceRoot(),
      opts.gitStatusMap(),
      openInDiff
    );
    if (syncHit) {
      activateLoadedTab(filePath, syncHit);
      return;
    }
    await finishAsyncTabOpen(opts, tracker, modeTracker, fetchFile, filePath, openInDiff);
  };

  return {
    openFileInTab,
    activateLoadedTab,
    loadForTab: (filePath, root, openInDiff, showError = () => true) =>
      tryLoadTabFile(opts, fetchFile, filePath, root, openInDiff, showError),
    selectTab: (filePath) => {
      tracker.noteChange();
      opts.activeFilePath.set(filePath);
      opts.selectedPath.set(filePath);
    },
    beginOpen: () => tracker.begin(),
    resetSession: () => tracker.nextSession(),
  };
}

/** A clean open tab whose file changed on disk picks up the new bytes; a dirty tab keeps the user's edits. */
export async function revalidateTabInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  openTabs: Accessor<string[]>,
  filePath: string,
  root: string
): Promise<void> {
  const current = loadedFiles()[filePath];
  if (!current) return;
  const fresh = await reloadIfChangedOnDisk(current, root);
  const latest = loadedFiles()[filePath];
  if (!fresh || latest?.dirty !== false || !openTabs().includes(filePath)) return;
  loadedFiles.set({ ...loadedFiles(), [filePath]: fresh });
}

/** How often the active tab is compared with the disk (one `stat`). */
export const DISK_CHECK_MS = 1500;

/**
 * Compare an open tab with the disk. A clean tab takes the new bytes; a dirty
 * tab keeps the user's edits and is marked `diskChanged`, a conflict the user
 * resolves (DiskConflictBanner).
 */
export async function checkTabAgainstDisk(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  openTabs: Accessor<string[]>,
  filePath: string,
  root: string
): Promise<void> {
  const file = loadedFiles()[filePath];
  if (!file) return;
  if (await markMissingInMap(loadedFiles, file)) return;
  if (!file.dirty) return revalidateTabInMap(loadedFiles, openTabs, filePath, root);
  if (file.diskChanged || !(await hasChangedOnDisk(file))) return;
  const latest = loadedFiles()[filePath];
  // Only the copy that was checked: not a newer read of the file.
  if (!latest?.dirty || latest.diskStamp !== file.diskStamp) return;
  loadedFiles.set({ ...loadedFiles(), [filePath]: { ...latest, diskChanged: true } });
}

/**
 * Mark whether `file`'s source is gone (moved or deleted outside Aed): its
 * tab then says so (FileNoticeBanner) and a save never recreates it. A copy
 * never read from disk (`diskStamp` null) is not missing. True when gone.
 */
export async function markMissingInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  file: LoadedFile
): Promise<boolean> {
  const missing = file.diskStamp !== null && (await readDiskStamp(file.path)) === null;
  const latest = loadedFiles()[file.path];
  if (latest && latest.diskMissing !== missing) {
    loadedFiles.set({ ...loadedFiles(), [file.path]: { ...latest, diskMissing: missing } });
  }
  return missing;
}

/** The disk check of the active tab; it never overlaps itself (`serialize`). */
export function createActiveTabDiskCheck(opts: {
  loadedFiles: Signal<Record<string, LoadedFile>>;
  openTabs: Accessor<string[]>;
  activeFilePath: Accessor<string | null>;
  workspaceRoot: Accessor<string>;
}): () => Promise<void> {
  return serialize(async () => {
    const filePath = opts.activeFilePath();
    if (!filePath) return;
    await checkTabAgainstDisk(opts.loadedFiles, opts.openTabs, filePath, opts.workspaceRoot());
  });
}

/** How often the folders the tree shows, and git status, are compared with the disk. */
export const WORKSPACE_POLL_MS = 2000;

/**
 * The disk check of the workspace (DESIGN.md「状态机清单」#14): the root and
 * the expanded folders are `stat`ed; when one changed (a child added,
 * removed or renamed) the workspace is scanned again, else only git status
 * is read. It never overlaps itself (`serialize`) and never throws.
 */
export function createWorkspaceDiskCheck(opts: {
  workspaceRoot: Accessor<string>;
  expandedIds: Accessor<string[]>;
  snapshot: Signal<WorkspaceSnapshot>;
  refresh: () => Promise<void>;
}): () => Promise<void> {
  let lastStamp = "";
  return serialize(async () => {
    const root = opts.workspaceRoot();
    if (!root) return;
    try {
      const stamp = await readFolderStamps([root, ...opts.expandedIds()]);
      if (stamp !== lastStamp) {
        lastStamp = stamp;
        await opts.refresh();
        return;
      }
      const gitStatusMap = await readGitStatus(root);
      const current = opts.snapshot();
      if (opts.workspaceRoot() !== root || current.root !== root) return;
      // git could not tell (a timeout, a folder runGit refuses): the badges shown stay.
      if (gitStatusMap === null) return;
      if (!sameGitStatus(gitStatusMap, current.gitStatusMap)) {
        opts.snapshot.set(withGitStatus(current, gitStatusMap));
      }
    } catch {
      // The next poll tries again.
    }
  });
}

/**
 * While the window is active, run `check` every WORKSPACE_POLL_MS; coming
 * back to the window (`lifecycle()` active again) scans the workspace once.
 */
export function watchWorkspaceDisk(check: () => Promise<void>, refresh: () => Promise<void>): void {
  let runs = 0;
  effect(() => {
    const returning = (runs += 1) > 1;
    if (lifecycle() !== "active") return;
    // Out of the effect's run: its git processes would end when it runs again (DESIGN.md 踩坑 8).
    const kick = setTimeout(() => {
      if (returning) void refresh();
    }, 0);
    const timer = setInterval(() => void check(), WORKSPACE_POLL_MS);
    cleanup(() => {
      clearTimeout(kick);
      clearInterval(timer);
    });
  });
}

/** What App keys by path: it all moves when a file or folder is renamed. */
export interface OpenPathState {
  openTabs: Signal<string[]>;
  activeFilePath: Signal<string | null>;
  selectedPath: Signal<string | null>;
  expandedIds: Signal<string[]>;
  loadedFiles: Signal<Record<string, LoadedFile>>;
}

function migrateLoadedEntries(
  loadedFiles: Record<string, LoadedFile>,
  renames: readonly Rename[],
  root: string
): Record<string, LoadedFile> {
  const files: Record<string, LoadedFile> = {};
  for (const [p, file] of Object.entries(loadedFiles)) {
    const next = migratePath(p, renames);
    if (next !== p) {
      files[next] = { ...relocateFile(file, next, root), diskMissing: false };
    } else if (!(next in files)) {
      files[next] = file;
    }
  }
  return files;
}

/** Move open tabs, their copies, the selection and expanded folders along `renames`. */
export function migrateOpenPaths(
  state: OpenPathState,
  renames: readonly Rename[],
  root: string,
  modeTracker?: ModeTracker
): void {
  if (renames.length === 0) return;
  for (const [from, to] of renames) modeTracker?.move(from, to);
  const move = (p: string) => migratePath(p, renames);
  const active = state.activeFilePath();
  const selected = state.selectedPath();
  state.loadedFiles.set(migrateLoadedEntries(state.loadedFiles(), renames, root));
  state.openTabs.set([...new Set(state.openTabs().map(move))]);
  state.activeFilePath.set(active === null ? null : move(active));
  state.selectedPath.set(selected === null ? null : move(selected));
  state.expandedIds.set([...new Set(state.expandedIds().map(move))]);
}

/** A rename seen between two scans of the same folder moves what App keys by path. */
export function followRenames(
  state: OpenPathState,
  before: WorkspaceSnapshot,
  after: WorkspaceSnapshot,
  modeTracker?: ModeTracker
): void {
  if (before.root !== after.root) return;
  migrateOpenPaths(state, detectRenames(after.root, before.entries, after.entries), after.root, modeTracker);
}

export type DiffErrorHandler = (filePath: string, error: unknown) => void;

export interface SaveCopyAsDeps {
  refresh: () => Promise<void>;
  pickPath?: (file: LoadedFile) => Promise<string | null>;
  write?: (file: LoadedFile, text: string, root: string) => Promise<LoadedFile>;
  modeTracker?: ModeTracker;
  onDiffError?: DiffErrorHandler;
}

export interface SaveFileOpts {
  modeTracker?: ModeTracker;
  onDiffError?: DiffErrorHandler;
}

async function safeRefresh(refresh: () => Promise<void>): Promise<void> {
  try {
    await refresh();
  } catch (error) {
    console.warn(`workspace refresh after save failed: ${String(error)}`);
  }
}

async function refreshDiffAfterSave(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  root: string,
  opts: SaveFileOpts
): Promise<void> {
  if (loadedFiles()[filePath]?.mode !== "diff") return;
  try {
    await updateFileModeInMap(loadedFiles, filePath, "diff", root, { modeTracker: opts.modeTracker });
  } catch (error) {
    if (opts.onDiffError) opts.onDiffError(filePath, error);
    else console.warn(`diff refresh for ${filePath}: ${String(error)}`);
  }
}

function dirtyTargetError(target: string): Error {
  return new Error(`${path.basename(target) || target} is open with unsaved changes`);
}

function failSaveAsOnSource(
  state: OpenPathState,
  filePath: string,
  target: string,
  error: unknown
): SaveOutcome {
  const latest = state.loadedFiles()[filePath];
  if (latest) {
    state.loadedFiles.set({
      ...state.loadedFiles(),
      [filePath]: { ...latest, saveError: describeFailure("save", target, error) },
    });
  }
  return "failed";
}

function rejectConcurrentDirtyTarget(
  state: OpenPathState,
  filePath: string,
  target: string
): SaveOutcome {
  const targetCopy = state.loadedFiles()[target];
  if (targetCopy) {
    state.loadedFiles.set({
      ...state.loadedFiles(),
      [target]: { ...targetCopy, diskChanged: targetCopy.diskStamp !== null },
    });
  }
  return failSaveAsOnSource(state, filePath, target, dirtyTargetError(target));
}

async function writeSaveTarget(
  state: OpenPathState,
  filePath: string,
  target: string,
  file: LoadedFile,
  root: string,
  write: (file: LoadedFile, text: string, root: string) => Promise<LoadedFile>
): Promise<LoadedFile | null> {
  // Not read from `target`: clear `diskStamp` and `diskMissing` before writing.
  const draft: LoadedFile = {
    ...relocateFile(file, target, root),
    diskStamp: null,
    diskMissing: false,
    saveError: null,
  };
  try {
    return await write(draft, file.text, root);
  } catch (error) {
    failSaveAsOnSource(state, filePath, target, error);
    return null;
  }
}

async function commitSaveTarget(
  state: OpenPathState,
  filePath: string,
  target: string,
  saved: LoadedFile,
  root: string,
  deps: SaveCopyAsDeps
): Promise<SaveOutcome> {
  if (!state.loadedFiles()[filePath]) return "skipped";
  if (target !== filePath && state.loadedFiles()[target]?.dirty) {
    await safeRefresh(deps.refresh);
    return rejectConcurrentDirtyTarget(state, filePath, target);
  }
  if (target !== filePath) {
    migrateOpenPaths(state, [[filePath, target]], root, deps.modeTracker);
  }
  const latest = state.loadedFiles()[target];
  if (!latest) return "skipped";
  const settled = settleSavedCopy(latest, saved);
  state.loadedFiles.set({ ...state.loadedFiles(), [target]: settled });
  await refreshDiffAfterSave(state.loadedFiles, target, root, deps);
  return "saved";
}

async function pickSavableTarget(
  loadedFiles: Accessor<Record<string, LoadedFile>>,
  filePath: string,
  pickPath: (file: LoadedFile) => Promise<string | null>
): Promise<{ target: string; current: LoadedFile } | null> {
  const initial = loadedFiles()[filePath];
  if (!initial || !canSaveFile(initial)) return null;
  const target = await pickPath(initial);
  if (!target) return null;
  const current = loadedFiles()[filePath];
  return current && canSaveFile(current) ? { target, current } : null;
}

/**
 * Save As for a savable copy (typically after the original moved or was deleted):
 * refuse to overwrite another dirty open tab, write first, and migrate only after success.
 */
export async function saveCopyAs(
  state: OpenPathState,
  filePath: string,
  root: string,
  deps: SaveCopyAsDeps
): Promise<SaveOutcome> {
  const chosen = await pickSavableTarget(state.loadedFiles, filePath, deps.pickPath ?? pickSavePath);
  if (!chosen) return "skipped";
  if (chosen.target !== filePath && state.loadedFiles()[chosen.target]?.dirty) {
    return failSaveAsOnSource(state, filePath, chosen.target, dirtyTargetError(chosen.target));
  }
  const saved = await writeSaveTarget(
    state,
    filePath,
    chosen.target,
    chosen.current,
    root,
    deps.write ?? saveFileText
  );
  if (!saved) return "failed";
  const outcome = await commitSaveTarget(state, filePath, chosen.target, saved, root, deps);
  if (outcome !== "saved") return outcome;
  await safeRefresh(deps.refresh);
  return "saved";
}

/**
 * The user's answer to a disk conflict. `reload` drops the edits and shows the
 * disk version; `keep` keeps the edits and takes the disk version as this
 * copy's, so the next save overwrites it and a later disk change asks again.
 */
export async function resolveDiskConflict(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string | null,
  choice: "reload" | "keep",
  root: string
): Promise<void> {
  const file = filePath ? loadedFiles()[filePath] : undefined;
  if (!filePath || !file) return;
  const next =
    choice === "keep"
      ? { diskStamp: (await readDiskStamp(filePath)) ?? file.diskStamp }
      : await reloadFromDisk(file, root);
  const latest = loadedFiles()[filePath];
  if (!next || !latest) return;
  loadedFiles.set({ ...loadedFiles(), [filePath]: { ...latest, ...next, diskChanged: false } });
}

export function fileStoreOf(loadedFiles: Signal<Record<string, LoadedFile>>): FileStore {
  return {
    get: (filePath) => loadedFiles()[filePath],
    set: (filePath, file) => loadedFiles.set({ ...loadedFiles(), [filePath]: file }),
  };
}

/** Save one tab (src/saving.ts rules); diff/tree refresh errors never undo a finished write. */
export async function saveFileInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  root: string,
  refresh: () => Promise<void>,
  opts: SaveFileOpts = {}
): Promise<SaveOutcome> {
  const outcome = await saveInStore(fileStoreOf(loadedFiles), filePath, (file, text) =>
    saveFileText(file, text, root)
  );
  if (outcome !== "saved") return outcome;
  await refreshDiffAfterSave(loadedFiles, filePath, root, opts);
  await safeRefresh(refresh);
  return outcome;
}

