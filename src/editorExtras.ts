import { gutterDiff as nativeGutterDiff } from "aed/native";
import type { EditorCommand, EditorDecoration, EditorPosition, EditorSelection } from "nsh/base";
import type { MenuItem } from "nsh/desktop";

interface GutterColors {
  added: string;
  modified: string;
  deleted: string;
}

const GUTTER_LIGHT: GutterColors = {
  added: "#16a34a",
  modified: "#b45309",
  deleted: "#dc2626",
};

const GUTTER_DARK: GutterColors = {
  added: "#4cc38a",
  modified: "#e0a96d",
  deleted: "#e5484d",
};

const MAX_GUTTER_DIFF_LINES = 3000;
const MAX_LCS_SPAN = 400;
const GUTTER_KIND_MODIFIED = 1;
const GUTTER_KIND_ADDED = 2;
const GUTTER_KIND_DELETED = 3;

function splitLimitedLines(text: string, maxLines: number): string[] {
  const lines: string[] = [];
  let pos = 0;
  while (lines.length < maxLines) {
    const nl = text.indexOf("\n", pos);
    if (nl < 0) {
      lines.push(text.slice(pos));
      break;
    }
    lines.push(text.slice(pos, nl));
    pos = nl + 1;
  }
  return lines;
}

function makeGutterMark(
  startLine: number,
  endLine: number,
  color: string,
  placement?: "before",
): EditorDecoration {
  return {
    range: { start: { line: startLine, column: 0 }, end: { line: endLine, column: 0 } },
    gutter: { style: { backgroundColor: color }, ...(placement ? { placement } : {}) },
    overviewRuler: { lane: "left", style: { backgroundColor: color } },
  };
}

function pushBlockDiff(
  out: EditorDecoration[],
  curStart: number,
  removed: number,
  added: number,
  colors: GutterColors,
): void {
  const modified = Math.min(removed, added);
  if (modified > 0) out.push(makeGutterMark(curStart, curStart + modified, colors.modified));
  if (added > removed) out.push(makeGutterMark(curStart + modified, curStart + added, colors.added));
  if (removed > added) {
    out.push(makeGutterMark(curStart + added, curStart + added, colors.deleted, "before"));
  }
}

function commonLineEdges(a: readonly string[], b: readonly string[]): { head: number; tail: number } {
  let head = 0;
  const maxHead = Math.min(a.length, b.length);
  while (head < maxHead && a[head] === b[head]) head += 1;
  let tail = 0;
  const maxTail = Math.min(a.length - head, b.length - head);
  while (tail < maxTail && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return { head, tail };
}

function buildLcsTable(
  a: readonly string[],
  b: readonly string[],
  head: number,
  m: number,
  n: number,
): Int32Array {
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i * cols + j] =
        a[head + i] === b[head + j]
          ? dp[(i + 1) * cols + (j + 1)] + 1
          : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)]);
    }
  }
  return dp;
}

function collectLcsAnchors(
  a: readonly string[],
  b: readonly string[],
  head: number,
  m: number,
  n: number,
): Array<[number, number]> {
  const dp = buildLcsTable(a, b, head, m, n);
  const cols = n + 1;
  const anchors: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[head + i] === b[head + j]) {
      anchors.push([head + i, head + j]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  anchors.push([head + m, head + n]);
  return anchors;
}

function emitAnchoredDiffMarks(
  before: readonly string[],
  after: readonly string[],
  head: number,
  m: number,
  n: number,
  colors: GutterColors,
): EditorDecoration[] {
  const out: EditorDecoration[] = [];
  let prevA = head;
  let prevB = head;
  for (const [anchorA, anchorB] of collectLcsAnchors(before, after, head, m, n)) {
    const removed = anchorA - prevA;
    const added = anchorB - prevB;
    if (removed > 0 || added > 0) pushBlockDiff(out, prevB, removed, added, colors);
    prevA = anchorA + 1;
    prevB = anchorB + 1;
  }
  return out;
}

/**
 * Pure JS reference implementation of per-line gutter & overview-ruler diff decorations
 * (retained for differential equivalence verification against `aed/native` `gutterDiff`).
 */
export function computeGutterDiffDecorationsJs(
  baseText: string,
  currentText: string,
  appearance: "light" | "dark",
): EditorDecoration[] {
  if (baseText === currentText) return [];
  const before = splitLimitedLines(baseText, MAX_GUTTER_DIFF_LINES);
  const after = splitLimitedLines(currentText, MAX_GUTTER_DIFF_LINES);
  const { head, tail } = commonLineEdges(before, after);
  const m = before.length - head - tail;
  const n = after.length - head - tail;
  if (m === 0 && n === 0) return [];

  const colors = appearance === "light" ? GUTTER_LIGHT : GUTTER_DARK;
  if (m > MAX_LCS_SPAN || n > MAX_LCS_SPAN) {
    const out: EditorDecoration[] = [];
    pushBlockDiff(out, head, m, n, colors);
    return out;
  }
  return emitAnchoredDiffMarks(before, after, head, m, n, colors);
}

function decodeGutterDiffTriples(
  triples: readonly number[],
  appearance: "light" | "dark",
): EditorDecoration[] {
  if (triples.length < 3) return [];
  const colors = appearance === "light" ? GUTTER_LIGHT : GUTTER_DARK;
  const out: EditorDecoration[] = [];
  for (let i = 0; i + 2 < triples.length; i += 3) {
    const start = triples[i];
    const end = triples[i + 1];
    const kind = triples[i + 2];
    if (kind === GUTTER_KIND_MODIFIED) {
      out.push(makeGutterMark(start, end, colors.modified));
    } else if (kind === GUTTER_KIND_ADDED) {
      out.push(makeGutterMark(start, end, colors.added));
    } else if (kind === GUTTER_KIND_DELETED) {
      out.push(makeGutterMark(start, end, colors.deleted, "before"));
    }
  }
  return out;
}

/**
 * Compute per-line gutter & overview-ruler diff decorations between `baseText` and `currentText`
 * via `aed/native` `gutterDiff` (exact LCS up to `MAX_LCS_SPAN=400`, trimmed block fallback above).
 */
export function computeGutterDiffDecorations(
  baseText: string,
  currentText: string,
  appearance: "light" | "dark",
): EditorDecoration[] {
  if (baseText === currentText) return [];
  return decodeGutterDiffTriples(nativeGutterDiff(baseText, currentText), appearance);
}

const GOTO_LINE_RE = /^:(\d+)(?::(\d+))?$/;

/** Parse Quick Open / Go-to-Line queries such as `:42` or `:42:10` (1-based). */
export function parseGotoLineQuery(raw: string): { line: number; column: number } | null {
  const match = GOTO_LINE_RE.exec(raw.trim());
  if (!match) return null;
  const line = Number.parseInt(match[1], 10);
  const column = match[2] ? Number.parseInt(match[2], 10) : 1;
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) || column < 1) {
    return null;
  }
  return { line, column };
}

/** Step forward/backward across open tabs with wrap-around; `-1` when `count <= 0`. */
export function stepTabIndex(count: number, activeIdx: number, delta: -1 | 1): number {
  if (count <= 0) return -1;
  if (activeIdx < 0) return delta > 0 ? 0 : count - 1;
  return (((activeIdx + delta) % count) + count) % count;
}

export interface EditorContextMenuOptions {
  readOnly: boolean;
  untitled?: boolean;
  run: (cmd: EditorCommand) => void;
  onToggleSoftWrap?: () => void;
  onOpenFind: (replace: boolean) => void;
  onCopyPath?: () => void;
  onRevealInFinder?: () => void;
}

/**
 * Compute an `EditorSelection` spanning full 0-based `lineIndex` (including trailing `\n`
 * when present, or end-of-line on the final line).
 */
export function computeLineSelectionRange(text: string, lineIndex: number): EditorSelection {
  const target = Math.max(0, lineIndex);
  let curLine = 0;
  let lineStart = 0;
  while (curLine < target) {
    const nl = text.indexOf("\n", lineStart);
    if (nl < 0) break;
    lineStart = nl + 1;
    curLine += 1;
  }
  const nlAfter = text.indexOf("\n", lineStart);
  if (nlAfter >= 0) {
    const anchor: EditorPosition = { line: curLine, column: 0 };
    const head: EditorPosition = { line: curLine + 1, column: 0 };
    return { anchor, head };
  }
  let lineLen = text.length - lineStart;
  if (lineLen > 0 && text.charCodeAt(lineStart + lineLen - 1) === 13) lineLen -= 1;
  return {
    anchor: { line: curLine, column: 0 },
    head: { line: curLine, column: lineLen },
  };
}

/** Build native macOS context menu items for `Editor` (`nsh/desktop` `Menu.popup`). */
export function resolveEditorContextMenuItems(opts: EditorContextMenuOptions): MenuItem[] {
  const editItems: MenuItem[] = opts.readOnly
    ? [
        { label: "Copy", shortcut: "mod+c", onSelect: () => opts.run("copy") },
        { label: "Select All", shortcut: "mod+a", onSelect: () => opts.run("selectAll") },
        { label: "Select Line", shortcut: "mod+l", onSelect: () => opts.run("selectLine") },
      ]
    : [
        { label: "Cut", shortcut: "mod+x", onSelect: () => opts.run("cut") },
        { label: "Copy", shortcut: "mod+c", onSelect: () => opts.run("copy") },
        { label: "Paste", shortcut: "mod+v", onSelect: () => opts.run("paste") },
        { label: "Select All", shortcut: "mod+a", onSelect: () => opts.run("selectAll") },
        { label: "Select Line", shortcut: "mod+l", onSelect: () => opts.run("selectLine") },
      ];

  const codeItems: MenuItem[] = [
    ...(opts.readOnly
      ? []
      : [{ label: "Toggle Comment", shortcut: "mod+/", onSelect: () => opts.run("toggleComment") }]),
    ...(opts.onToggleSoftWrap
      ? [{ label: "Toggle Word Wrap", shortcut: "alt+z", onSelect: opts.onToggleSoftWrap }]
      : []),
    { label: "Fold All", onSelect: () => opts.run("foldAll") },
    { label: "Unfold All", onSelect: () => opts.run("unfoldAll") },
  ];

  const findItems: MenuItem[] = [
    { label: "Find…", shortcut: "mod+f", onSelect: () => opts.onOpenFind(false) },
    ...(opts.readOnly
      ? []
      : [{ label: "Find and Replace…", shortcut: "mod+alt+f", onSelect: () => opts.onOpenFind(true) }]),
  ];

  const pathItems: MenuItem[] = !opts.untitled
    ? [
        ...(opts.onCopyPath ? [{ label: "Copy Path", onSelect: opts.onCopyPath }] : []),
        ...(opts.onRevealInFinder
          ? [{ label: "Reveal in Finder", onSelect: opts.onRevealInFinder }]
          : []),
      ]
    : [];

  return [
    ...editItems,
    { type: "separator" },
    ...codeItems,
    { type: "separator" },
    ...findItems,
    ...(pathItems.length > 0 ? [{ type: "separator" as const }, ...pathItems] : []),
  ];
}

export interface TabContextMenuOptions {
  untitled: boolean;
  canCloseOthers: boolean;
  canCloseRight: boolean;
  onClose: () => void;
  onCloseOthers: () => void;
  onCloseRight: () => void;
  onCopyPath: () => void;
  onCopyRelativePath: () => void;
  onRevealInFinder: () => void;
}

/** Build native context menu items for a tab chip in `TabStrip`. */
export function resolveTabContextMenuItems(opts: TabContextMenuOptions): MenuItem[] {
  const closeGroup: MenuItem[] = [
    { label: "Close", shortcut: "mod+w", onSelect: opts.onClose },
    { label: "Close Others", disabled: !opts.canCloseOthers, onSelect: opts.onCloseOthers },
    { label: "Close to the Right", disabled: !opts.canCloseRight, onSelect: opts.onCloseRight },
  ];
  if (opts.untitled) return closeGroup;
  return [
    ...closeGroup,
    { type: "separator" },
    { label: "Copy Path", onSelect: opts.onCopyPath },
    { label: "Copy Relative Path", onSelect: opts.onCopyRelativePath },
    { label: "Reveal in Finder", onSelect: opts.onRevealInFinder },
  ];
}

export interface SidebarContextMenuOptions {
  isRoot: boolean;
  isFolder: boolean;
  onNewFile: () => void;
  onNewFolder: () => void;
  onRename?: () => void;
  onDuplicate?: () => void;
  onTrash?: () => void;
  onCopyPath: () => void;
  onCopyRelativePath?: () => void;
  onRevealInFinder: () => void;
}

/** Build native context menu items for workspace tree rows and background. */
export function resolveSidebarContextMenuItems(opts: SidebarContextMenuOptions): MenuItem[] {
  const createItems: MenuItem[] = [
    { label: "New File…", onSelect: opts.onNewFile },
    { label: "New Folder…", onSelect: opts.onNewFolder },
  ];
  const editItems: MenuItem[] = opts.isRoot
    ? []
    : [
        ...(opts.onRename ? [{ label: "Rename…", onSelect: opts.onRename }] : []),
        ...(!opts.isFolder && opts.onDuplicate
          ? [{ label: "Duplicate", onSelect: opts.onDuplicate }]
          : []),
        ...(opts.onTrash ? [{ label: "Move to Trash", onSelect: opts.onTrash }] : []),
      ];
  const pathItems: MenuItem[] = [
    { label: "Copy Path", onSelect: opts.onCopyPath },
    ...(!opts.isRoot && opts.onCopyRelativePath
      ? [{ label: "Copy Relative Path", onSelect: opts.onCopyRelativePath }]
      : []),
    { label: "Reveal in Finder", onSelect: opts.onRevealInFinder },
  ];
  return [
    ...createItems,
    ...(editItems.length > 0 ? [{ type: "separator" as const }, ...editItems] : []),
    { type: "separator" },
    ...pathItems,
  ];
}
