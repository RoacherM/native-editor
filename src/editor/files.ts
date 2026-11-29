// One window's open files and their copies on disk (DESIGN.md「状态机清单」#3,
// #4, #14): loading and reusing a tab's copy, edits, modes, saving, the disk
// checks of the active tab and of the folder, renames made outside Aed.
import { cleanup, effect, lifecycle, type Accessor, type Signal } from "nsh";
import type { PreviewMode } from "../classify";
import { serialize } from "../session";
import { saveInStore, type FileStore, type SaveOutcome } from "../saving";
import {
  allowsMode,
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
  openInDiff?: boolean
): Promise<LoadedFile> {
  const syncHit = tryReuseLoadedFileSync(current, filePath, root, statusMap, openInDiff);
  if (syncHit) return syncHit;
  const gitStatus = lookupGitStatus(filePath, root, statusMap);
  const existing = current[filePath];
  if (!existing) {
    return loadTabFile(filePath, root, openInDiff ? "diff" : undefined, gitStatus);
  }
  return resolveModeFile({ ...existing, gitStatus }, "diff", root);
}

export async function resolveModeFile(
  file: LoadedFile,
  mode: PreviewMode,
  root: string
): Promise<LoadedFile> {
  if (!allowsMode(file.classification, mode)) return file;
  const diffPatch =
    mode === "diff" && !file.diffPatch
      ? await getFileDiffPatch(file.path, root)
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

export async function updateFileModeInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  mode: PreviewMode,
  root: string
): Promise<void> {
  const file = loadedFiles()[filePath];
  if (!file || !allowsMode(file.classification, mode)) return;
  const { diffPatch } = await resolveModeFile(file, mode, root);
  // Only the mode changes: edits made while the patch loaded stay; a closed tab stays closed.
  const latest = loadedFiles()[filePath];
  if (!latest) return;
  loadedFiles.set({ ...loadedFiles(), [filePath]: { ...latest, mode, diffPatch } });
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

/** Move open tabs, their copies, the selection and expanded folders along `renames`. */
export function migrateOpenPaths(state: OpenPathState, renames: readonly Rename[], root: string): void {
  if (renames.length === 0) return;
  const move = (p: string) => migratePath(p, renames);
  const moveOrNull = (p: string | null) => (p === null ? null : move(p));
  const files: Record<string, LoadedFile> = {};
  for (const [p, file] of Object.entries(state.loadedFiles())) {
    const next = move(p);
    files[next] = next === p ? file : { ...relocateFile(file, next, root), diskMissing: false };
  }
  state.loadedFiles.set(files);
  state.openTabs.set(state.openTabs().map(move));
  state.activeFilePath.set(moveOrNull(state.activeFilePath()));
  state.selectedPath.set(moveOrNull(state.selectedPath()));
  state.expandedIds.set(state.expandedIds().map(move));
}

/** A rename seen between two scans of the same folder moves what App keys by path. */
export function followRenames(state: OpenPathState, before: WorkspaceSnapshot, after: WorkspaceSnapshot): void {
  if (before.root !== after.root) return;
  migrateOpenPaths(state, detectRenames(after.root, before.entries, after.entries), after.root);
}

/**
 * Save As for a tab whose file is gone: the tab moves to the path the user
 * picks (as a rename would) and its whole text is written there.
 */
export async function saveCopyAs(
  state: OpenPathState,
  filePath: string,
  root: string,
  save: (filePath: string) => Promise<SaveOutcome>
): Promise<void> {
  const file = state.loadedFiles()[filePath];
  const target = file ? await pickSavePath(file) : null;
  if (!target) return;
  migrateOpenPaths(state, [[filePath, target]], root);
  const moved = state.loadedFiles()[target];
  if (!moved) return;
  // Not read from `target`: no stamp to guard, and written even when clean.
  state.loadedFiles.set({
    ...state.loadedFiles(),
    [target]: { ...moved, diskStamp: null, dirty: true, saveError: null },
  });
  await save(target);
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

/** Save one tab (src/saving.ts rules); a tab in diff mode fetches its patch again. */
export async function saveFileInMap(
  loadedFiles: Signal<Record<string, LoadedFile>>,
  filePath: string,
  root: string,
  refresh: () => Promise<void>
): Promise<SaveOutcome> {
  const outcome = await saveInStore(fileStoreOf(loadedFiles), filePath, (file, text) =>
    saveFileText(file, text, root)
  );
  if (outcome !== "saved") return outcome;
  if (loadedFiles()[filePath]?.mode === "diff") {
    await updateFileModeInMap(loadedFiles, filePath, "diff", root);
  }
  await refresh();
  return outcome;
}

