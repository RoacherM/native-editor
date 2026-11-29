import * as path from "path";
import { describe, expect, test } from "nsh/test";
import {
  createUntitledLoadedFile,
  createWorkspaceEntry,
  duplicateWorkspaceFile,
  isPathOrDescendant,
  isUntitledPath,
  migrateClosedTabs,
  nextDuplicateName,
  popClosedTab,
  pruneClosedTabs,
  pushClosedTab,
  renameWorkspaceEntry,
  resolveCreateTarget,
  resolveParentDirForTarget,
  resolveRenameTarget,
  trashWorkspaceEntry,
  validateEntryName,
  type FileOpsIo,
} from "./fileOps";

function createMemoryIo(initialDirs: string[] = []): {
  io: FileOpsIo;
  files: Map<string, Uint8Array>;
  dirs: Set<string>;
} {
  const dirs = new Set<string>(["/", ...initialDirs]);
  const files = new Map<string, Uint8Array>();

  const ensureParents = (dirPath: string, recursive?: boolean) => {
    const clean = path.normalize(dirPath);
    if (dirs.has(clean)) return;
    if (!recursive && !dirs.has(path.dirname(clean))) {
      throw new Error(`ENOENT: ${clean}`);
    }
    let cur = clean;
    while (cur && cur !== "/") {
      dirs.add(cur);
      cur = path.dirname(cur);
    }
  };

  const io: FileOpsIo = {
    exists: async (p) => files.has(p) || dirs.has(p),
    mkdir: async (p, opts) => {
      ensureParents(p, opts?.recursive);
    },
    readFile: async (p) => {
      const data = files.get(p);
      if (!data) throw new Error(`ENOENT: ${p}`);
      return data;
    },
    writeFile: async (p, data) => {
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
      files.set(p, bytes);
    },
    rename: async (fromPath, toPath) => {
      if (files.has(fromPath)) {
        files.set(toPath, files.get(fromPath)!);
        files.delete(fromPath);
        return;
      }
      if (!dirs.has(fromPath)) throw new Error(`ENOENT: ${fromPath}`);
      const nextDirs = new Set<string>();
      for (const d of dirs) {
        nextDirs.add(isPathOrDescendant(d, fromPath) ? `${toPath}${d.slice(fromPath.length)}` : d);
      }
      dirs.clear();
      for (const d of nextDirs) dirs.add(d);
      for (const [k, v] of Array.from(files.entries())) {
        if (isPathOrDescendant(k, fromPath)) {
          files.delete(k);
          files.set(`${toPath}${k.slice(fromPath.length)}`, v);
        }
      }
    },
    readdir: async (dirPath) => {
      const prefix = `${dirPath.replace(/\/+$/, "")}/`;
      const names = new Set<string>();
      for (const p of [...files.keys(), ...dirs]) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        if (rest && !rest.includes("/")) names.add(rest);
      }
      return Array.from(names);
    },
    trashItem: async (targetPath) => {
      files.delete(targetPath);
      return "";
    },
    revealInFinder: async () => "",
  };

  return { io, files, dirs };
}

describe("fileOps pure helpers & workspace CRUD", () => {
  test("untitled helpers produce writable untitled buffers distinct from disk paths", () => {
    expect(isUntitledPath("untitled:1")).toBe(true);
    expect(isUntitledPath("/tmp/a.ts")).toBe(false);

    const file = createUntitledLoadedFile(2);
    expect(file.path).toBe("untitled:2");
    expect(file.name).toBe("Untitled-2");
    expect(file.mode).toBe("source");
    expect(file.readOnly).toBeNull();
    expect(file.diskStamp).toBeNull();
    expect(file.dirty).toBe(false);
  });

  test("closed tab stack ignores untitled, deduplicates, migrates, and prunes", () => {
    let stack: string[] = [];
    stack = pushClosedTab(stack, "untitled:1");
    expect(stack).toEqual([]);

    stack = pushClosedTab(stack, "/w/a.ts");
    stack = pushClosedTab(stack, "/w/dir/b.ts");
    stack = pushClosedTab(stack, "/w/a.ts");
    expect(stack).toEqual(["/w/a.ts", "/w/dir/b.ts"]);

    stack = migrateClosedTabs(stack, "/w/dir", "/w/renamed");
    expect(stack).toEqual(["/w/a.ts", "/w/renamed/b.ts"]);

    const popped = popClosedTab(stack, new Set(["/w/a.ts"]));
    expect(popped).toEqual({ path: "/w/renamed/b.ts", rest: ["/w/a.ts"] });

    expect(pruneClosedTabs(["/w/dir/a.ts", "/w/dir2/b.ts"], "/w/dir")).toEqual(["/w/dir2/b.ts"]);
    expect(isPathOrDescendant("/w/dir/sub", "/w/dir")).toBe(true);
    expect(isPathOrDescendant("/w/dir2/sub", "/w/dir")).toBe(false);
  });

  test("validateEntryName, targets, parent selection, and nextDuplicateName handle edge cases", () => {
    expect("error" in validateEntryName("", true)).toBe(true);
    expect("error" in validateEntryName("   ", false)).toBe(true);
    expect("error" in validateEntryName("a/b.ts", false)).toBe(true);
    expect("error" in validateEntryName("../escape.ts", true)).toBe(true);
    expect("error" in validateEntryName("/abs.ts", true)).toBe(true);
    expect(validateEntryName("nested/new.ts", true)).toEqual({ name: "nested/new.ts" });

    expect(resolveCreateTarget("/w", "sub/file.ts")).toEqual({
      path: "/w/sub/file.ts",
      parentDir: "/w/sub",
    });
    expect(resolveRenameTarget("/w/sub/old.ts", "new.ts")).toEqual({
      path: "/w/sub/new.ts",
    });
    expect(resolveParentDirForTarget("/w", null, false)).toBe("/w");
    expect(resolveParentDirForTarget("/w", "/w/src", true)).toBe("/w/src");
    expect(resolveParentDirForTarget("/w", "/w/src/a.ts", false)).toBe("/w/src");

    expect(nextDuplicateName("app.ts", new Set(["app.ts"]))).toBe("app copy.ts");
    expect(nextDuplicateName("app.ts", new Set(["app.ts", "app copy.ts"]))).toBe("app copy 2.ts");
    expect(nextDuplicateName(".env", new Set([".env"]))).toBe(".env copy");
    expect(nextDuplicateName("Makefile", new Set(["Makefile"]))).toBe("Makefile copy");
  });

  test("create, folder, rename, duplicate, and isolated trash operations behave consistently", async () => {
    const tmpRoot = "/w";
    const trashDir = "/w/.trash";
    const { io, files, dirs } = createMemoryIo([tmpRoot]);

    const created = await createWorkspaceEntry(tmpRoot, "nested/hello.ts", "file", io);
    expect(created).toBe("/w/nested/hello.ts");
    expect(files.has(created)).toBe(true);
    await expect(createWorkspaceEntry(tmpRoot, "nested/hello.ts", "file", io)).rejects.toThrow();

    await io.writeFile(created, "export const v = 1;\n");
    const folder = await createWorkspaceEntry(tmpRoot, "assets/icons", "folder", io);
    expect(dirs.has(folder)).toBe(true);

    const renamed = await renameWorkspaceEntry(created, "world.ts", io);
    expect(renamed).toBe("/w/nested/world.ts");
    expect(files.has(created)).toBe(false);
    expect(files.has(renamed)).toBe(true);

    const caseRenamed = await renameWorkspaceEntry(renamed, "World.ts", io);
    expect(path.basename(caseRenamed)).toBe("World.ts");

    const dup = await duplicateWorkspaceFile(caseRenamed, io);
    expect(path.basename(dup)).toBe("World copy.ts");
    expect(new TextDecoder().decode(await io.readFile(dup))).toBe("export const v = 1;\n");

    await trashWorkspaceEntry(dup, { testTrashDir: trashDir }, io);
    expect(files.has(dup)).toBe(false);
    expect(files.has("/w/.trash/World copy.ts")).toBe(true);
  });

  test("renameWorkspaceEntry refuses case-only collision on distinct inodes while allowing same-inode case change", async () => {
    const { io, files } = createMemoryIo(["/w"]);
    await io.writeFile("/w/foo.ts", "lower");
    await io.writeFile("/w/Foo.ts", "UPPER_DISTINCT");

    // Distinct files (case-sensitive volume): must reject rather than overwriting /w/Foo.ts!
    await expect(renameWorkspaceEntry("/w/foo.ts", "Foo.ts", io)).rejects.toThrow(/already exists/);
    expect(new TextDecoder().decode(await io.readFile("/w/Foo.ts"))).toBe("UPPER_DISTINCT");

    // Case-insensitive volume where both spellings resolve to the same dev:ino: allowed!
    const caseInsensitiveIo: FileOpsIo = {
      ...io,
      exists: async () => true,
      fileId: () => "1:999",
    };
    const renamed = await renameWorkspaceEntry("/w/foo.ts", "FOO.ts", caseInsensitiveIo);
    expect(renamed).toBe("/w/FOO.ts");
    expect(files.has("/w/FOO.ts")).toBe(true);
  });
});
