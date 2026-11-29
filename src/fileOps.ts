import { exists, mkdir, readdir, readFile, rename, writeFile } from "fs/promises";
import * as path from "path";
import { fileId, revealInFinder, trashItem } from "aed/native";
import { isAvailable as desktopAvailable } from "nsh/desktop";
import { classifyFile } from "./classify";
import type { LoadedFile } from "./workspace";

export const UNTITLED_PREFIX = "untitled:";
export const MAX_CLOSED_TABS = 20;

export function isUntitledPath(filePath: string): boolean {
  return filePath.startsWith(UNTITLED_PREFIX);
}

/** Build a fresh in-memory untitled buffer (`untitled:N`) that prompts Save As on ⌘S. */
export function createUntitledLoadedFile(seq: number): LoadedFile {
  const name = `Untitled-${seq}`;
  return {
    path: `${UNTITLED_PREFIX}${seq}`,
    relPath: name,
    name,
    size: 0,
    classification: classifyFile("Untitled.txt"),
    mode: "source",
    text: "",
    savedText: "",
    dirty: false,
    blobUrl: null,
    quickLookUrl: null,
    dimensions: null,
    tableData: null,
    hexDump: "",
    diffPatch: "",
    diskStamp: null,
    diskChanged: false,
    diskMissing: false,
    bom: false,
    readOnly: null,
    saveError: null,
  };
}

export function isPathOrDescendant(candidate: string, ancestor: string): boolean {
  if (candidate === ancestor) return true;
  const prefix = ancestor === "/" ? "/" : `${ancestor.replace(/\/+$/, "")}/`;
  return candidate.startsWith(prefix);
}

/** Record a closed disk file at the top of the `⇧⌘T` reopen stack (ignoring untitled buffers). */
export function pushClosedTab(history: readonly string[], filePath: string): string[] {
  if (!filePath || isUntitledPath(filePath)) return [...history];
  return [filePath, ...history.filter((p) => p !== filePath)].slice(0, MAX_CLOSED_TABS);
}

/** Pop the most recently closed path that is not currently open in any tab. */
export function popClosedTab(
  history: readonly string[],
  openPaths: ReadonlySet<string>,
): { path: string | null; rest: string[] } {
  const idx = history.findIndex((p) => !openPaths.has(p));
  if (idx < 0) return { path: null, rest: [...history] };
  return {
    path: history[idx],
    rest: history.filter((_, i) => i !== idx),
  };
}

/** Update paths stored in the closed-tab stack when a file or folder is renamed. */
export function migrateClosedTabs(
  history: readonly string[],
  fromPath: string,
  toPath: string,
): string[] {
  const fromNorm = fromPath.replace(/\/+$/, "");
  const toNorm = toPath.replace(/\/+$/, "");
  return history.map((p) => {
    if (p === fromNorm) return toNorm;
    if (p.startsWith(`${fromNorm}/`)) return `${toNorm}${p.slice(fromNorm.length)}`;
    return p;
  });
}

/** Drop entries from the closed-tab stack that were moved to Trash. */
export function pruneClosedTabs(history: readonly string[], removedPath: string): string[] {
  return history.filter((p) => !isPathOrDescendant(p, removedPath));
}

function validatePathStructure(trimmed: string): string | null {
  if (trimmed.startsWith("/") || trimmed.endsWith("/")) {
    return "Path cannot start or end with '/'.";
  }
  const segments = trimmed.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    return "Name contains an invalid path segment.";
  }
  return null;
}

export function validateEntryName(
  rawName: string,
  allowNested: boolean,
): { name: string } | { error: string } {
  const trimmed = rawName.trim();
  if (!trimmed) return { error: "Name cannot be empty." };
  if (trimmed.includes("\0") || trimmed.includes("\\")) {
    return { error: "Name contains invalid characters." };
  }
  if (!allowNested && trimmed.includes("/")) {
    return { error: "Name cannot contain '/'." };
  }
  const structureErr = validatePathStructure(trimmed);
  if (structureErr) return { error: structureErr };
  return { name: trimmed };
}

export function resolveCreateTarget(
  parentDir: string,
  rawName: string,
): { path: string; parentDir: string } | { error: string } {
  const valid = validateEntryName(rawName, true);
  if ("error" in valid) return valid;
  const target = path.join(parentDir, valid.name);
  if (!isPathOrDescendant(target, parentDir) || target === parentDir) {
    return { error: "Invalid target path." };
  }
  return { path: target, parentDir: path.dirname(target) };
}

export function resolveRenameTarget(
  targetPath: string,
  rawNewName: string,
): { path: string } | { error: string } {
  const valid = validateEntryName(rawNewName, false);
  if ("error" in valid) return valid;
  return { path: path.join(path.dirname(targetPath), valid.name) };
}

export function nextDuplicateName(baseName: string, existingNames: ReadonlySet<string>): string {
  const dot = baseName.lastIndexOf(".");
  const hasExt = dot > 0;
  const stem = hasExt ? baseName.slice(0, dot) : baseName;
  const ext = hasExt ? baseName.slice(dot) : "";
  const first = `${stem} copy${ext}`;
  if (!existingNames.has(first)) return first;
  for (let i = 2; ; i += 1) {
    const candidate = `${stem} copy ${i}${ext}`;
    if (!existingNames.has(candidate)) return candidate;
  }
}

export function resolveParentDirForTarget(
  root: string,
  targetPath: string | null,
  isFolder: boolean,
): string {
  if (!targetPath) return root;
  return isFolder ? targetPath : path.dirname(targetPath);
}

export interface FileOpsIo {
  exists(targetPath: string): Promise<boolean>;
  fileId?(targetPath: string): string | null;
  mkdir(dirPath: string, opts?: { recursive?: boolean }): Promise<void>;
  readFile(filePath: string): Promise<Uint8Array>;
  writeFile(filePath: string, data: string | Uint8Array): Promise<void>;
  rename(fromPath: string, toPath: string): Promise<void>;
  readdir(dirPath: string): Promise<string[]>;
  trashItem(targetPath: string): Promise<string>;
  revealInFinder(targetPath: string): Promise<string>;
}

const DEFAULT_FILE_OPS_IO: FileOpsIo = {
  exists,
  fileId: (targetPath) => fileId(targetPath),
  mkdir: async (dirPath, opts) => {
    await mkdir(dirPath, opts);
  },
  readFile,
  writeFile,
  rename,
  readdir: (dirPath) => readdir(dirPath),
  trashItem,
  revealInFinder,
};

export async function createWorkspaceEntry(
  parentDir: string,
  rawName: string,
  kind: "file" | "folder",
  io: FileOpsIo = DEFAULT_FILE_OPS_IO,
): Promise<string> {
  const target = resolveCreateTarget(parentDir, rawName);
  if ("error" in target) throw new Error(target.error);
  if (await io.exists(target.path)) {
    throw new Error("A file or folder with that name already exists.");
  }
  if (kind === "file") {
    await io.mkdir(target.parentDir, { recursive: true });
    await io.writeFile(target.path, "");
  } else {
    await io.mkdir(target.path, { recursive: true });
  }
  return target.path;
}

function isSameExistingInode(fromPath: string, toPath: string, io: FileOpsIo): boolean {
  const fromId = io.fileId?.(fromPath) ?? null;
  const toId = io.fileId?.(toPath) ?? null;
  return Boolean(fromId && toId && fromId === toId);
}

export async function renameWorkspaceEntry(
  fromPath: string,
  rawNewName: string,
  io: FileOpsIo = DEFAULT_FILE_OPS_IO,
): Promise<string> {
  const target = resolveRenameTarget(fromPath, rawNewName);
  if ("error" in target) throw new Error(target.error);
  if (target.path === fromPath) return fromPath;
  if ((await io.exists(target.path)) && !isSameExistingInode(fromPath, target.path, io)) {
    throw new Error("A file or folder with that name already exists.");
  }
  await io.rename(fromPath, target.path);
  return target.path;
}

export async function duplicateWorkspaceFile(
  srcPath: string,
  io: FileOpsIo = DEFAULT_FILE_OPS_IO,
): Promise<string> {
  const parentDir = path.dirname(srcPath);
  const existing = new Set(await io.readdir(parentDir));
  const dstPath = path.join(parentDir, nextDuplicateName(path.basename(srcPath), existing));
  const bytes = await io.readFile(srcPath);
  await io.writeFile(dstPath, bytes);
  return dstPath;
}

export async function trashWorkspaceEntry(
  targetPath: string,
  opts?: { testTrashDir?: string | null },
  io: FileOpsIo = DEFAULT_FILE_OPS_IO,
): Promise<void> {
  const testTrashDir = opts?.testTrashDir;
  if (testTrashDir) {
    await io.mkdir(testTrashDir, { recursive: true });
    let siblings: string[] = [];
    try {
      siblings = await io.readdir(testTrashDir);
    } catch {
      siblings = [];
    }
    const base = path.basename(targetPath);
    const existing = new Set(siblings);
    const destName = existing.has(base) ? nextDuplicateName(base, existing) : base;
    await io.rename(targetPath, path.join(testTrashDir, destName));
    return;
  }
  const err = await io.trashItem(targetPath);
  if (err) throw new Error(err);
}

export async function revealPathInFinder(
  targetPath: string,
  opts?: { suppress?: boolean },
  io: FileOpsIo = DEFAULT_FILE_OPS_IO,
): Promise<void> {
  if (opts?.suppress || !desktopAvailable || isUntitledPath(targetPath)) return;
  const err = await io.revealInFinder(targetPath);
  if (err) throw new Error(err);
}
