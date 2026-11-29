import { describe, expect, test } from "nsh/test";
import type { EditorCommand } from "nsh/base";
import type { MenuItem } from "nsh/desktop";
import {
  computeGutterDiffDecorations,
  computeGutterDiffDecorationsJs,
  computeLineSelectionRange,
  parseGotoLineQuery,
  resolveEditorContextMenuItems,
  resolveSidebarContextMenuItems,
  resolveTabContextMenuItems,
  stepTabIndex,
} from "./editorExtras";

type ActionMenuItem = Exclude<MenuItem, { type: "separator" }>;

function isActionItem(item: MenuItem): item is ActionMenuItem {
  return !("type" in item);
}

function menuLabel(item: MenuItem): string {
  return isActionItem(item) ? (item.label ?? "") : item.type;
}

describe("editorExtras pure helpers", () => {
  test("computeGutterDiffDecorations returns empty for identical buffers", () => {
    expect(computeGutterDiffDecorations("a\nb\nc\n", "a\nb\nc\n", "dark")).toEqual([]);
    expect(computeGutterDiffDecorations("", "", "light")).toEqual([]);
  });

  test("computeGutterDiffDecorations emits added, modified, and deleted gutter + overviewRuler marks", () => {
    // Pure insertion after line 1
    const addedDark = computeGutterDiffDecorations("a\nc\n", "a\nb\nc\n", "dark");
    expect(addedDark).toHaveLength(1);
    expect(addedDark[0]).toMatchObject({
      range: { start: { line: 1, column: 0 }, end: { line: 2, column: 0 } },
      gutter: { style: { backgroundColor: "#4cc38a" } },
      overviewRuler: { lane: "left", style: { backgroundColor: "#4cc38a" } },
    });

    const addedLight = computeGutterDiffDecorations("a\nc\n", "a\nb\nc\n", "light");
    expect(addedLight[0]).toMatchObject({
      gutter: { style: { backgroundColor: "#16a34a" } },
    });

    // Modified line 2
    const modDark = computeGutterDiffDecorations("a\nb\nc\n", "a\nB\nc\n", "dark");
    expect(modDark).toHaveLength(1);
    expect(modDark[0]).toMatchObject({
      range: { start: { line: 1, column: 0 }, end: { line: 2, column: 0 } },
      gutter: { style: { backgroundColor: "#e0a96d" } },
    });
    expect(computeGutterDiffDecorations("a\nb\nc\n", "a\nB\nc\n", "light")[0]).toMatchObject({
      gutter: { style: { backgroundColor: "#b45309" } },
    });

    // Deleted line 2
    const delDark = computeGutterDiffDecorations("a\nb\nc\n", "a\nc\n", "dark");
    expect(delDark).toHaveLength(1);
    expect(delDark[0]).toMatchObject({
      range: { start: { line: 1, column: 0 }, end: { line: 1, column: 0 } },
      gutter: { placement: "before", style: { backgroundColor: "#e5484d" } },
      overviewRuler: { lane: "left", style: { backgroundColor: "#e5484d" } },
    });
    expect(computeGutterDiffDecorations("a\nb\nc\n", "a\nc\n", "light")[0]).toMatchObject({
      gutter: { style: { backgroundColor: "#dc2626" } },
    });
  });

  test("computeGutterDiffDecorations isolates multi-hunk edits and falls back on huge diffs", () => {
    const base = ["l1", "l2", "l3", "l4", "l5"].join("\n");
    const edited = ["L1", "l2", "l3", "l4", "L5"].join("\n");
    const decos = computeGutterDiffDecorations(base, edited, "dark");
    expect(decos.map((d) => d.range)).toEqual([
      { start: { line: 0, column: 0 }, end: { line: 1, column: 0 } },
      { start: { line: 4, column: 0 }, end: { line: 5, column: 0 } },
    ]);

    const hugeBase = Array.from({ length: 450 }, (_, i) => `old-${i}`).join("\n");
    const hugeEdited = Array.from({ length: 450 }, (_, i) => `new-${i}`).join("\n");
    const hugeDecos = computeGutterDiffDecorations(hugeBase, hugeEdited, "dark");
    expect(hugeDecos).toHaveLength(1);
    expect(hugeDecos[0].range).toEqual({
      start: { line: 0, column: 0 },
      end: { line: 450, column: 0 },
    });
  });

  test("Rust gutterDiff matches JS reference computeGutterDiffDecorationsJs across edge cases and seeded multi-hunk mutations", () => {
    const cases: Array<[string, string]> = [
      ["", ""],
      ["", "added"],
      ["removed", ""],
      ["a", "a\n"],
      ["a\n", "a"],
      ["a\r\nb\r\nc", "a\r\nX\r\nc"],
      ["你好\n🚀\nend", "你好\n🎉\nextra\nend"],
      ["h\nold\nt", "h\nm1\na1\na2\nt"],
      ["h\nr1\nr2\nr3\nt", "h\nm1\nt"],
      ["dup\ndup\nx\ndup\n", "dup\ny\ndup\ndup\n"],
      [
        Array.from({ length: 300 }, (_, i) => `L-${i}`).join("\n"),
        Array.from({ length: 300 }, (_, i) => (i === 50 ? "MOD-50" : i === 250 ? "MOD-250" : `L-${i}`)).join("\n"),
      ],
      [
        Array.from({ length: 3200 }, (_, i) => `row-${i}`).join("\n"),
        Array.from({ length: 3200 }, (_, i) => (i === 3100 ? "changed-after-3000" : `row-${i}`)).join("\n"),
      ],
    ];

    // Deterministic seeded fuzzy edits across repeated + unique lines
    let seed = 0x9e3779b9;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed;
    };
    for (let trial = 0; trial < 16; trial += 1) {
      const baseLines = Array.from({ length: 80 }, (_, idx) => `item-${idx % 17}-${idx}`);
      const curLines = [...baseLines];
      for (let op = 0; op < 6; op += 1) {
        const at = nextRand() % Math.max(1, curLines.length);
        const kind = nextRand() % 3;
        if (kind === 0) curLines[at] = `edited-${trial}-${op}`;
        else if (kind === 1) curLines.splice(at, 0, `inserted-${trial}-${op}`);
        else if (curLines.length > 5) curLines.splice(at, 1);
      }
      cases.push([baseLines.join("\n"), curLines.join("\n")]);
    }

    for (const [base, cur] of cases) {
      for (const app of ["light", "dark"] as const) {
        expect(computeGutterDiffDecorations(base, cur, app)).toEqual(
          computeGutterDiffDecorationsJs(base, cur, app),
        );
      }
    }
  });

  test("parseGotoLineQuery validates :line and :line:column queries", () => {
    expect(parseGotoLineQuery(":42")).toEqual({ line: 42, column: 1 });
    expect(parseGotoLineQuery(":42:10")).toEqual({ line: 42, column: 10 });
    expect(parseGotoLineQuery("  :7:3  ")).toEqual({ line: 7, column: 3 });

    expect(parseGotoLineQuery(":0")).toBeNull();
    expect(parseGotoLineQuery(":42:0")).toBeNull();
    expect(parseGotoLineQuery(":abc")).toBeNull();
    expect(parseGotoLineQuery("42")).toBeNull();
    expect(parseGotoLineQuery("")).toBeNull();
  });

  test("stepTabIndex cycles tabs with wrap-around and handles empty/unselected state", () => {
    expect(stepTabIndex(0, 0, 1)).toBe(-1);
    expect(stepTabIndex(0, -1, -1)).toBe(-1);
    expect(stepTabIndex(3, -1, 1)).toBe(0);
    expect(stepTabIndex(3, -1, -1)).toBe(2);
    expect(stepTabIndex(3, 0, 1)).toBe(1);
    expect(stepTabIndex(3, 2, 1)).toBe(0);
    expect(stepTabIndex(3, 0, -1)).toBe(2);
    expect(stepTabIndex(3, 2, -1)).toBe(1);
  });

  test("resolveEditorContextMenuItems filters mutating actions in readOnly mode", () => {
    const ran: EditorCommand[] = [];
    const openedFind: boolean[] = [];

    const writableLabels = resolveEditorContextMenuItems({
      readOnly: false,
      run: (cmd) => ran.push(cmd),
      onToggleSoftWrap: () => undefined,
      onOpenFind: (replace) => openedFind.push(replace),
    }).map(menuLabel);

    expect(writableLabels).toContain("Cut");
    expect(writableLabels).toContain("Copy");
    expect(writableLabels).toContain("Paste");
    expect(writableLabels).toContain("Select Line");
    expect(writableLabels).toContain("Toggle Comment");
    expect(writableLabels).toContain("Toggle Word Wrap");
    expect(writableLabels).toContain("Find…");
    expect(writableLabels).toContain("Find and Replace…");

    const roItems = resolveEditorContextMenuItems({
      readOnly: true,
      untitled: false,
      run: (cmd) => ran.push(cmd),
      onOpenFind: (replace) => openedFind.push(replace),
      onCopyPath: () => undefined,
      onRevealInFinder: () => undefined,
    });
    const roLabels = roItems.map(menuLabel);
    expect(roLabels).not.toContain("Cut");
    expect(roLabels).not.toContain("Paste");
    expect(roLabels).not.toContain("Toggle Comment");
    expect(roLabels).not.toContain("Toggle Word Wrap");
    expect(roLabels).not.toContain("Find and Replace…");
    expect(roLabels).toContain("Copy");
    expect(roLabels).toContain("Select All");
    expect(roLabels).toContain("Select Line");
    expect(roLabels).toContain("Fold All");
    expect(roLabels).toContain("Unfold All");
    expect(roLabels).toContain("Find…");
    expect(roLabels).toContain("Copy Path");
    expect(roLabels).toContain("Reveal in Finder");

    roItems.filter(isActionItem).find((i) => i.label === "Copy")?.onSelect?.();
    roItems.filter(isActionItem).find((i) => i.label === "Select Line")?.onSelect?.();
    roItems.filter(isActionItem).find((i) => i.label === "Find…")?.onSelect?.();
    expect(ran).toEqual(["copy", "selectLine"]);
    expect(openedFind).toEqual([false]);
  });

  test("computeLineSelectionRange selects full line including newline and handles CRLF/EOF", () => {
    expect(computeLineSelectionRange("first\nsecond\r\nthird", 0)).toEqual({
      anchor: { line: 0, column: 0 },
      head: { line: 1, column: 0 },
    });
    expect(computeLineSelectionRange("first\nsecond\r\nthird", 1)).toEqual({
      anchor: { line: 1, column: 0 },
      head: { line: 2, column: 0 },
    });
    expect(computeLineSelectionRange("first\nsecond\r\nthird", 2)).toEqual({
      anchor: { line: 2, column: 0 },
      head: { line: 2, column: 5 },
    });
    expect(computeLineSelectionRange("only\r\n", 1)).toEqual({
      anchor: { line: 1, column: 0 },
      head: { line: 1, column: 0 },
    });
    expect(computeLineSelectionRange("only", 99)).toEqual({
      anchor: { line: 0, column: 0 },
      head: { line: 0, column: 4 },
    });
  });

  test("resolveTabContextMenuItems and resolveSidebarContextMenuItems tailor items per target", () => {
    const noop = () => undefined;
    const diskTabItems = resolveTabContextMenuItems({
      untitled: false,
      canCloseOthers: true,
      canCloseRight: false,
      onClose: noop,
      onCloseOthers: noop,
      onCloseRight: noop,
      onCopyPath: noop,
      onCopyRelativePath: noop,
      onRevealInFinder: noop,
    });
    expect(diskTabItems.map(menuLabel)).toEqual([
      "Close",
      "Close Others",
      "Close to the Right",
      "separator",
      "Copy Path",
      "Copy Relative Path",
      "Reveal in Finder",
    ]);
    expect(diskTabItems.filter(isActionItem).find((i) => i.label === "Close to the Right")?.disabled).toBe(true);

    const untitledTabItems = resolveTabContextMenuItems({
      untitled: true,
      canCloseOthers: false,
      canCloseRight: false,
      onClose: noop,
      onCloseOthers: noop,
      onCloseRight: noop,
      onCopyPath: noop,
      onCopyRelativePath: noop,
      onRevealInFinder: noop,
    });
    expect(untitledTabItems.map(menuLabel)).toEqual(["Close", "Close Others", "Close to the Right"]);

    const fileSidebarLabels = resolveSidebarContextMenuItems({
      isRoot: false,
      isFolder: false,
      onNewFile: noop,
      onNewFolder: noop,
      onRename: noop,
      onDuplicate: noop,
      onTrash: noop,
      onCopyPath: noop,
      onCopyRelativePath: noop,
      onRevealInFinder: noop,
    }).map(menuLabel);
    expect(fileSidebarLabels).toContain("Rename…");
    expect(fileSidebarLabels).toContain("Duplicate");
    expect(fileSidebarLabels).toContain("Move to Trash");
    expect(fileSidebarLabels).toContain("Copy Relative Path");

    const rootSidebarLabels = resolveSidebarContextMenuItems({
      isRoot: true,
      isFolder: true,
      onNewFile: noop,
      onNewFolder: noop,
      onCopyPath: noop,
      onRevealInFinder: noop,
    }).map(menuLabel);
    expect(rootSidebarLabels).not.toContain("Move to Trash");
    expect(rootSidebarLabels).not.toContain("Duplicate");
    expect(rootSidebarLabels).toContain("New File…");
    expect(rootSidebarLabels).toContain("Reveal in Finder");
  });
});
