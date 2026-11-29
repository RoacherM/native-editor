import {
  cleanup,
  computed,
  effect,
  Image,
  keymap,
  Scroll,
  signal,
  Text,
  untracked,
  Video,
  View,
  WebView,
  type Accessor,
  type JSX,
  type Signal,
} from "nsh";
import {
  DataTable,
  DiffView,
  Editor,
  Input,
  type DataTableColumn,
  type DataTableSort,
  type DataTableStyles,
  type DiffLayout,
  type DiffStats,
  type DiffViewRef,
  type EditorCommand,
  type EditorDecoration,
  type EditorRef,
  type EditorSearch,
  type EditorSearchResult,
  type EditorSelection,
} from "nsh/base";
import { isAvailable as desktopAvailable, Menu as DesktopMenu } from "nsh/desktop";
import type { PreviewMode } from "./classify";
import {
  computeGutterDiffDecorations,
  computeLineSelectionRange,
  resolveEditorContextMenuItems,
} from "./editorExtras";
import { isUntitledPath } from "./fileOps";
import { Icon } from "./icons";
import { MarkdownPreview } from "./MarkdownPreview";
import { toLoadedFileSnapshot, type TabEntry } from "./tabs";
import {
  buildEditorThemeStyles,
  computeInitialSyntaxDecorations,
  decodeCachedNativeSyntax,
  EDITOR_THEMES,
  highlightSyntaxAsync,
  type EditorTheme,
} from "./themes";
import { createZoom, IconButton, SurfaceButton, ToggleButton, ViewportPill } from "./ui";
import { type FileLocation, type LoadedFile } from "./workspace";

export interface PreviewPaneProps {
  file: Accessor<LoadedFile | undefined>;
  tab?: Accessor<TabEntry | undefined>;
  tabs?: Accessor<TabEntry[]>;
  workspaceRoot: Accessor<string>;
  fontFamily?: Accessor<string>;
  fontSize?: Accessor<number>;
  theme?: Accessor<EditorTheme>;
  onTextChange: (filePath: string, newText: string) => void;
  onSave: (filePath: string) => void;
  onModeChange?: (filePath: string, mode: PreviewMode) => void;
  onToggleSoftWrap?: (filePath: string) => void;
  /** Receives an already-resolved absolute path (and optional 1-based location). */
  onOpenRelativeLink: (
    resolvedPath: string,
    loc?: { line?: number; column?: number },
  ) => void;
  onCursorChange?: (line: number, column: number) => void;
  onSelectionMetaChange?: (line: number, column: number, caretCount: number) => void;
  onCopyPath?: (filePath: string) => void;
  onRevealInFinder?: (filePath: string) => void;
  /** A place to move the caret to once this file is in the editor. */
  reveal?: Accessor<FileLocation | null>;
  onRevealed?: () => void;
  /** Rises each time the keyboard should come back to the editor (the terminal hid). */
  focusRequest?: Accessor<number>;
}

const CELL_COLLATOR =
  typeof Intl !== "undefined" && typeof Intl.Collator === "function"
    ? new Intl.Collator()
    : null;

/** Empty cells first, then numbers, then text: one order however a mixed column starts. */
function cellRank(value: string | number | undefined): number {
  if (value == null) return 0;
  return typeof value === "number" ? 1 : 2;
}

function compareText(a: string, b: string): number {
  return CELL_COLLATOR ? CELL_COLLATOR.compare(a, b) : a.localeCompare(b);
}

/** Ascending order of two cells. */
function compareCells(va: string | number | undefined, vb: string | number | undefined): number {
  const rank = cellRank(va) - cellRank(vb);
  if (rank !== 0 || va == null) return rank;
  if (typeof va === "number") return va - (vb as number);
  return compareText(String(va), String(vb));
}

export function sortRows(
  rows: (string | number)[][],
  columns: DataTableColumn[],
  sort: DataTableSort | null,
): (string | number)[][] {
  if (!sort) return rows;
  const colIdx = columns.findIndex((c) => c.key === sort.key);
  if (colIdx < 0) return rows;
  const sign = sort.direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => compareCells(a[colIdx], b[colIdx]) * sign);
}

/** Format `EditorSearchResult` as `current+1/count` (`0/0` when no query or zero matches). */
export function formatSearchCount(
  result: EditorSearchResult | null,
  hasQuery: boolean,
): string {
  if (hasQuery && result?.error) return "Invalid regex";
  if (!hasQuery || !result || result.count <= 0) return "0/0";
  return `${(result.current ?? 0) + 1}/${result.count}`;
}

function FindOptionButton(props: {
  label: string;
  accessibilityLabel: string;
  testID: string;
  active: Signal<boolean>;
}): JSX.Element {
  return (
    <ToggleButton
      mono
      pressed={props.active()}
      label={props.label}
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={props.accessibilityLabel}
      onChange={(next) => props.active.set(next)}
    />
  );
}

/** The editor's find & replace bar while shown; Escape closes it. */
function FindBar(props: {
  findOpen: Signal<boolean>;
  findQuery: Signal<string>;
  replaceOpen: Signal<boolean>;
  replaceQuery: Signal<string>;
  caseSensitive: Signal<boolean>;
  wholeWord: Signal<boolean>;
  regex: Signal<boolean>;
  canReplace: Accessor<boolean>;
  searchResult: Accessor<EditorSearchResult | null>;
  theme: Accessor<EditorTheme>;
  onRunEditorCmd: (cmd: EditorCommand) => void;
  onReplace: (text: string) => void;
  onReplaceAll: (text: string) => void;
}): JSX.Element {
  cleanup(keymap.bind("escape", () => props.findOpen.set(false), { when: "always" }));
  const matchLabel = computed(() =>
    formatSearchCount(props.searchResult(), props.findQuery().length > 0),
  );
  const hasMatches = computed(
    () => props.findQuery().length > 0 && (props.searchResult()?.count ?? 0) > 0,
  );
  const fieldStyle = computed(() => ({
    height: 24,
    backgroundColor: props.theme().ui.background,
    color: props.theme().ui.foreground,
    borderWidth: 1,
    borderColor: props.theme().ui.border,
  }));

  return (
    <View
      style={{
        backgroundColor: props.theme().ui.sidebar,
        borderBottomWidth: 1,
        borderBottomColor: props.theme().ui.border,
      }}
      class="px-3 py-1 gap-1 shrink-0 select-none border-b border-border"
    >
      <View class="h-6 flex-row items-center gap-1.5">
        <If when={props.canReplace()}>
          <IconButton
            icon="chevron-right"
            iconSize={12}
            accessibilityLabel="Toggle replace"
            tooltip="Toggle replace"
            testID="find-toggle-replace-btn"
            selected={props.replaceOpen()}
            onPress={() => props.replaceOpen.update((v) => !v)}
            class={props.replaceOpen() ? "rotate-90" : ""}
          />
        </If>
        <Input
          testID="editor-find-input"
          accessibilityLabel="Find"
          autoFocus
          value={props.findQuery()}
          onChange={({ value }) => props.findQuery.set(value)}
          onSubmit={() => props.onRunEditorCmd("findNext")}
          placeholder="Find"
          style={fieldStyle()}
          class="flex-1 h-6 px-2 text-xs text-foreground placeholder:text-muted-foreground rounded border border-border"
        />
        <Text
          testID="find-match-count"
          style={{ color: props.theme().ui.mutedForeground }}
          class="text-[11px] font-mono tabular-nums px-1 shrink-0"
        >
          {matchLabel()}
        </Text>
        <FindOptionButton
          label="Aa"
          accessibilityLabel="Match case"
          testID="find-case-btn"
          active={props.caseSensitive}
        />
        <FindOptionButton
          label="W"
          accessibilityLabel="Whole word"
          testID="find-whole-word-btn"
          active={props.wholeWord}
        />
        <FindOptionButton
          label=".*"
          accessibilityLabel="Regular expression"
          testID="find-regex-btn"
          active={props.regex}
        />
        <IconButton
          icon="chevron-down"
          iconSize={12}
          accessibilityLabel="Previous match"
          testID="find-prev-btn"
          disabled={!hasMatches()}
          onPress={() => props.onRunEditorCmd("findPrevious")}
          class="rotate-180"
        />
        <IconButton
          icon="chevron-down"
          iconSize={12}
          accessibilityLabel="Next match"
          testID="find-next-btn"
          disabled={!hasMatches()}
          onPress={() => props.onRunEditorCmd("findNext")}
        />
        <IconButton
          icon="close"
          iconSize={12}
          accessibilityLabel="Close find"
          testID="find-close-btn"
          onPress={() => props.findOpen.set(false)}
        />
      </View>
      <If when={props.canReplace() && props.replaceOpen()}>
        <View class="h-6 flex-row items-center gap-1.5 pl-7">
          <Input
            testID="editor-replace-input"
            accessibilityLabel="Replace"
            value={props.replaceQuery()}
            onChange={({ value }) => props.replaceQuery.set(value)}
            onSubmit={() => props.onReplace(props.replaceQuery())}
            placeholder="Replace"
            style={fieldStyle()}
            class="flex-1 h-6 px-2 text-xs text-foreground placeholder:text-muted-foreground rounded border border-border"
          />
          <SurfaceButton
            size="sm"
            testID="find-replace-btn"
            label="Replace"
            disabled={!hasMatches()}
            onPress={() => props.onReplace(props.replaceQuery())}
          />
          <SurfaceButton
            size="sm"
            testID="find-replace-all-btn"
            label="All"
            disabled={!hasMatches()}
            onPress={() => props.onReplaceAll(props.replaceQuery())}
          />
        </View>
      </If>
    </View>
  );
}

const HUNK_HEADER_RE = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function parseNewHunkStart(line: string): number | null {
  const m = HUNK_HEADER_RE.exec(line);
  return m ? Math.max(1, Number(m[1])) : null;
}

function stepReverseHunkLine(
  prefix: string,
  rest: string,
  oldLines: string[],
  cursor: number,
): number {
  if (prefix === " ") {
    oldLines.push(rest);
    return cursor + 1;
  }
  if (prefix === "-") {
    oldLines.push(rest);
    return cursor;
  }
  return prefix === "+" ? cursor + 1 : cursor;
}

function collectReversedLines(newLines: readonly string[], patch: string): string[] | null {
  const oldLines: string[] = [];
  let cursor = 0;
  let inHunk = false;
  for (const raw of patch.split("\n")) {
    const start = parseNewHunkStart(raw);
    if (start !== null) {
      const targetIdx = Math.min(newLines.length, start - 1);
      while (cursor < targetIdx) oldLines.push(newLines[cursor++]);
      inHunk = true;
    } else if (inHunk && raw.length > 0) {
      cursor = stepReverseHunkLine(raw[0], raw.slice(1), oldLines, cursor);
    }
  }
  if (!inHunk) return null;
  while (cursor < newLines.length) oldLines.push(newLines[cursor++]);
  return oldLines;
}

/** Reconstruct `HEAD` base text by reversing a single-file unified `patch` against `savedText`. */
export function reconstructBaseFromPatch(savedText: string, patch: string): string {
  if (!patch) return savedText;
  const hasTrailingNl = savedText.endsWith("\n");
  const body = hasTrailingNl ? savedText.slice(0, -1) : savedText;
  const newLines = body.length > 0 ? body.split("\n") : [];
  const oldLines = collectReversedLines(newLines, patch);
  if (!oldLines) return savedText;
  const joined = oldLines.join("\n");
  return hasTrailingNl && joined.length > 0 ? `${joined}\n` : joined;
}

interface DiffInputs {
  patch: string | undefined;
  oldValue: string | undefined;
  newValue: string | undefined;
  status: string;
}

function resolveDirtyDiffInputs(file: LoadedFile): DiffInputs {
  if (file.gitStatus === "U" || file.gitStatus === "A") {
    return { patch: undefined, oldValue: "", newValue: file.text, status: "Unsaved changes" };
  }
  const base = file.diffPatch
    ? reconstructBaseFromPatch(file.savedText, file.diffPatch)
    : file.savedText;
  const status = file.diffPatch ? "Git diff vs HEAD (unsaved)" : "Unsaved changes";
  return { patch: undefined, oldValue: base, newValue: file.text, status };
}

export function resolveDiffInputs(file: LoadedFile): DiffInputs {
  if (file.classification.kind === "diff") {
    return { patch: file.text, oldValue: undefined, newValue: undefined, status: "Patch preview" };
  }
  if (file.dirty) return resolveDirtyDiffInputs(file);
  if (file.diffPatch) {
    if (file.readOnly === null) {
      return {
        patch: undefined,
        oldValue: reconstructBaseFromPatch(file.savedText, file.diffPatch),
        newValue: file.text,
        status: "Git diff vs HEAD",
      };
    }
    return { patch: file.diffPatch, oldValue: undefined, newValue: undefined, status: "Git diff vs HEAD" };
  }
  if (file.gitStatus === "U") {
    return { patch: undefined, oldValue: "", newValue: file.text, status: "Untracked file" };
  }
  if (file.gitStatus === "A") {
    return { patch: undefined, oldValue: "", newValue: file.text, status: "Staged new file" };
  }
  return { patch: undefined, oldValue: file.savedText, newValue: file.text, status: "Working tree clean" };
}

function buildDiffViewStyles(theme: EditorTheme) {
  return {
    gutter: { backgroundColor: theme.ui.background },
    lineNumber: {
      color: `${theme.ui.mutedForeground.slice(0, 7)}99`,
      fontVariant: ["tabular-nums"] as Array<"tabular-nums">,
    },
    content: {
      backgroundColor: theme.ui.background,
      color: theme.ui.foreground,
    },
  };
}

function DiffViewportControls(props: {
  pillMeta: Accessor<string>;
  diffLayout: Signal<DiffLayout>;
  stats: Accessor<DiffStats>;
  expandedAll: Signal<boolean>;
  getDiffRef: () => DiffViewRef | undefined;
}): JSX.Element {
  const toggleLabel = computed(() =>
    props.diffLayout() === "split" ? "Unified View" : "Split View",
  );
  return (
    <ViewportPill meta={props.pillMeta()}>
      <IconButton
        icon="chevron-down"
        iconSize={12}
        testID="diff-prev-hunk"
        accessibilityLabel="Previous change"
        tooltip="Previous change"
        disabled={props.stats().hunks === 0}
        onPress={() => void props.getDiffRef()?.previousHunk()}
        class="rotate-180"
      />
      <IconButton
        icon="chevron-down"
        iconSize={12}
        testID="diff-next-hunk"
        accessibilityLabel="Next change"
        tooltip="Next change"
        disabled={props.stats().hunks === 0}
        onPress={() => void props.getDiffRef()?.nextHunk()}
      />
      <SurfaceButton
        size="sm"
        testID="diff-expand-toggle"
        label={props.expandedAll() ? "Collapse" : "Expand"}
        onPress={() => {
          const next = !props.expandedAll();
          props.expandedAll.set(next);
          const ref = props.getDiffRef();
          if (ref) void (next ? ref.expandAll() : ref.collapseAll());
        }}
      />
      <SurfaceButton
        size="sm"
        testID="diff-layout-toggle"
        label={toggleLabel()}
        onPress={() => props.diffLayout.update((l) => (l === "split" ? "unified" : "split"))}
      />
    </ViewportPill>
  );
}

function DiffBody(props: {
  file: Accessor<LoadedFile>;
  diffLayout: Signal<DiffLayout>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme: Accessor<EditorTheme>;
  onRevertChange: (filePath: string, nextText: string) => void;
}): JSX.Element {
  let diffRef: DiffViewRef | undefined;
  const stats = signal<DiffStats>({ added: 0, deleted: 0, hunks: 0 });
  const expandedAll = signal(false);
  const inputs = computed(() => resolveDiffInputs(props.file()));
  const canRevertHunk = computed(
    () => inputs().patch === undefined && props.file().readOnly === null,
  );
  const pillMeta = computed(() => {
    const s = stats();
    const base = inputs().status;
    return s.hunks > 0 ? `${base} · +${s.added} −${s.deleted}` : base;
  });

  return (
    <View class="flex-1 relative" style={{ backgroundColor: props.theme().ui.background }}>
      <DiffView
        ref={(r) => (diffRef = r)}
        testID="preview-diff"
        patch={inputs().patch}
        oldValue={inputs().oldValue}
        newValue={inputs().newValue}
        language={props.file().classification.language}
        layout={props.diffLayout()}
        softWrap
        fontFamily={props.fontStyle().fontFamily}
        fontSize={props.fontStyle().fontSize}
        lineHeight={Math.round(props.fontStyle().fontSize * 1.54)}
        onStatsChange={({ stats: next }) => stats.set(next)}
        renderHunkActions={
          canRevertHunk()
            ? (hunk) => (
                <SurfaceButton
                  size="sm"
                  testID={`diff-revert-hunk-${hunk.index}`}
                  label="Revert"
                  onPress={() => diffRef?.revertHunk(hunk.index)}
                />
              )
            : undefined
        }
        onChange={({ change }) => props.onRevertChange(props.file().path, change.newValue)}
        styles={buildDiffViewStyles(props.theme())}
        classes={{ line: "whitespace-nowrap" }}
        style={{ backgroundColor: props.theme().ui.background }}
        class="flex-1"
      />
      <DiffViewportControls
        pillMeta={pillMeta}
        diffLayout={props.diffLayout}
        stats={stats}
        expandedAll={expandedAll}
        getDiffRef={() => diffRef}
      />
    </View>
  );
}

const INERT_ANCHOR_DECO: EditorDecoration = {
  range: { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } },
};

/**
 * Shift decoration item indices by 1 on alternating updates so `nsh-base` 0.4.0 `RowContent`
 * (`PartialEq` over `decorations: Vec<usize>`) refreshes span styles in a single atomic frame
 * without ever flashing `[]`.
 */
function stampDecorations(decos: EditorDecoration[], odd: boolean): EditorDecoration[] {
  return odd && decos.length > 0 ? [INERT_ANCHOR_DECO, ...decos] : decos;
}

function bindEditorDecorationEffect(
  file: Accessor<LoadedFile>,
  theme: Accessor<EditorTheme>,
  decorations: Signal<EditorDecoration[]>,
): void {
  let lastTheme = "";
  let lastText = "";
  let initialized = false;
  let reqSeq = 0;
  let odd = false;
  let alive = true;
  cleanup(() => {
    alive = false;
    reqSeq += 1;
  });

  const applyDecos = (next: EditorDecoration[]) => {
    odd = !odd;
    decorations.set(stampDecorations(next, odd));
  };

  const upgradeAsync = (text: string, lang: string, curTheme: EditorTheme, cacheKey: string) => {
    const seq = (reqSeq += 1);
    void highlightSyntaxAsync(text, lang, curTheme, cacheKey).then((next) => {
      if (alive && seq === reqSeq) applyDecos(next);
    });
  };

  effect(() => {
    const curFile = file();
    const curTheme = theme();
    const text = curFile.text;
    const lang = curFile.classification.language;
    const cacheKey = `${curFile.path}\0${curTheme.id}`;
    if (!initialized) {
      initialized = true;
      lastTheme = curTheme.id;
      lastText = text;
      upgradeAsync(text, lang, curTheme, cacheKey);
      return;
    }
    if (curTheme.id !== lastTheme) {
      lastTheme = curTheme.id;
      lastText = text;
      reqSeq += 1;
      const cached = decodeCachedNativeSyntax(text, lang, curTheme, cacheKey);
      if (cached !== null) {
        applyDecos(cached);
        return;
      }
      applyDecos(computeInitialSyntaxDecorations(text, lang, curTheme, cacheKey));
      upgradeAsync(text, lang, curTheme, cacheKey);
      return;
    }
    if (text === lastText) return;
    reqSeq += 1;
    const timer = setTimeout(() => {
      lastText = text;
      upgradeAsync(text, lang, curTheme, cacheKey);
    }, 16);
    return () => clearTimeout(timer);
  });
}

/**
 * Scan `\n` up to `targetLine` (1-based) without `text.split("\n")` allocations,
 * clamping past the last line or past the line's length.
 */
export function clampRevealPosition(
  text: string,
  targetLine: number,
  targetCol: number,
): { line: number; column: number } {
  const wantLine = Math.max(0, targetLine - 1);
  let lineIdx = 0;
  let lineStart = 0;
  while (lineIdx < wantLine) {
    const nl = text.indexOf("\n", lineStart);
    if (nl < 0) break;
    lineStart = nl + 1;
    lineIdx += 1;
  }
  const lineEndNl = text.indexOf("\n", lineStart);
  let lineLen = (lineEndNl < 0 ? text.length : lineEndNl) - lineStart;
  if (lineLen > 0 && text.charCodeAt(lineStart + lineLen - 1) === 13) lineLen -= 1;
  return {
    line: lineIdx,
    column: Math.min(Math.max(0, targetCol - 1), lineLen),
  };
}

function revealInEditor(
  editor: EditorRef | null,
  file: LoadedFile,
  target: FileLocation | null | undefined,
): boolean {
  if (!editor || !target || target.path !== file.path) return false;
  const at = clampRevealPosition(file.text, target.line, target.column);
  editor.setSelections([{ anchor: at, head: at }]);
  editor.revealPosition(at, true);
  return true;
}

function bindFocusRequestEffect(
  active: Accessor<boolean>,
  getRef: () => EditorRef | null,
  focusRequest?: Accessor<number>,
): void {
  if (!focusRequest) return;
  let seen = untracked(focusRequest);
  effect(() => {
    const n = focusRequest();
    if (n !== seen && untracked(active)) getRef()?.focus();
    seen = n;
  });
}

function bindActiveEditorFocus(
  active: Accessor<boolean>,
  file: Accessor<LoadedFile>,
  findShown: Accessor<boolean>,
  getRef: () => EditorRef | null,
  focusRequest?: Accessor<number>,
): void {
  bindFocusRequestEffect(active, getRef, focusRequest);
  const focusKey = computed(() => (active() ? `${file().path}\0${file().mode}` : ""));
  effect(() => {
    if (!focusKey()) return;
    getRef()?.focus();
  });
  let wasFindShown = untracked(findShown);
  effect(() => {
    const shown = findShown();
    if (wasFindShown && !shown && untracked(active)) getRef()?.focus();
    wasFindShown = shown;
  });
}

export interface EditorLayoutConfig {
  softWrap: boolean;
  lineHeight: number;
  scrollBeyondLastLine: number;
  classes: { line: string } | undefined;
}

/**
 * Prose & Markdown source wrap softly at window edge with airy 1.68x leading;
 * structured code stays unwrapped at crisp 1.54x leading with horizontal scroll.
 */
export function resolveEditorLayout(
  classification: { kind: string; language: string },
  fontSize: number,
  softWrapOverride?: boolean | null,
): EditorLayoutConfig {
  const defaultWrap =
    classification.kind === "markdown" || classification.language === "plaintext";
  const softWrap = softWrapOverride ?? defaultWrap;
  return {
    softWrap,
    lineHeight: Math.round(fontSize * (softWrap ? 1.68 : 1.54)),
    scrollBeyondLastLine: 8,
    classes: softWrap ? undefined : { line: "whitespace-nowrap" },
  };
}

interface EditorBodyProps {
  file: Accessor<LoadedFile>;
  active: Accessor<boolean>;
  softWrapOverride?: Accessor<boolean | null>;
  search: Accessor<EditorSearch | undefined>;
  findShown: Accessor<boolean>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme: Accessor<EditorTheme>;
  onTextChange: (val: string) => void;
  onCursorChange?: (line: number, col: number) => void;
  onSelectionMetaChange?: (line: number, col: number, caretCount: number) => void;
  onHasSelectionChange?: (hasSelection: boolean) => void;
  onToggleSoftWrap?: () => void;
  onOpenFind: (replace: boolean) => void;
  onFindWithSelection: (query: string) => void;
  onSearchResult: (res: EditorSearchResult) => void;
  onEditorRef: (ref: EditorRef, mounted: boolean) => void;
  onCopyPath?: () => void;
  onRevealInFinder?: () => void;
  reveal?: Accessor<FileLocation | null>;
  onRevealed?: () => void;
  focusRequest?: Accessor<number>;
  onFocusChange: (focused: boolean) => void;
}

interface EditorRefState {
  ref: EditorRef | null;
  lastSyncedText: string;
}

function createBaseResolver(): (file: LoadedFile) => string {
  let hasCached = false;
  let lastSaved = "";
  let lastPatch = "";
  let lastBase = "";
  return (file) => {
    if (!file.diffPatch) return file.savedText;
    if (hasCached && file.savedText === lastSaved && file.diffPatch === lastPatch) {
      return lastBase;
    }
    hasCached = true;
    lastSaved = file.savedText;
    lastPatch = file.diffPatch;
    lastBase = reconstructBaseFromPatch(file.savedText, file.diffPatch);
    return lastBase;
  };
}

function syncEditorValueIfChanged(state: EditorRefState, nextText: string): void {
  if (state.ref && nextText !== state.lastSyncedText) {
    state.lastSyncedText = nextText;
    state.ref.setValue(nextText);
  }
}

function handleEditorRefMount(
  r: EditorRef | null,
  props: EditorBodyProps,
  state: EditorRefState,
  applyReveal: () => void,
): void {
  state.ref = r;
  if (!r) return;
  syncEditorValueIfChanged(state, untracked(props.file).text);
  if (untracked(props.active)) {
    props.onEditorRef(r, true);
    r.focus();
    applyReveal();
  }
}

function bindEditorRevealEffect(
  props: EditorBodyProps,
  getRef: () => EditorRef | null,
): () => void {
  const applyReveal = () => {
    if (untracked(props.active) && revealInEditor(getRef(), props.file(), props.reveal?.())) {
      props.onRevealed?.();
    }
  };
  effect(() => {
    void props.file();
    void props.reveal?.();
    applyReveal();
  });
  return applyReveal;
}

function bindEditorActiveEffect(
  props: EditorBodyProps,
  getRef: () => EditorRef | null,
  applyReveal: () => void,
): void {
  let wasActive = untracked(props.active);
  cleanup(() => {
    const ref = getRef();
    if (ref) props.onEditorRef(ref, false);
  });
  effect(() => {
    const isActive = props.active();
    const ref = getRef();
    if (ref) {
      if (isActive) {
        props.onEditorRef(ref, true);
        if (!wasActive) applyReveal();
      } else if (wasActive) {
        props.onEditorRef(ref, false);
      }
    }
    wasActive = isActive;
  });
}

function bindEditorRefAndReveal(
  props: EditorBodyProps,
  state: EditorRefState,
): (r: EditorRef | null) => void {
  const applyReveal = bindEditorRevealEffect(props, () => state.ref);
  bindEditorActiveEffect(props, () => state.ref, applyReveal);
  effect(() => syncEditorValueIfChanged(state, props.file().text));
  return (r) => handleEditorRefMount(r, props, state, applyReveal);
}

function selectEditorLine(ref: EditorRef | null, text: string, line: number): void {
  if (!ref) return;
  ref.focus();
  ref.setSelections([computeLineSelectionRange(text, line)]);
}

function openEditorContextMenu(
  props: EditorBodyProps,
  curRef: EditorRef | null,
  at: { x: number; y: number },
): void {
  if (!desktopAvailable || !curRef) return;
  const curFile = props.file();
  const items = resolveEditorContextMenuItems({
    readOnly: curFile.readOnly !== null,
    untitled: isUntitledPath(curFile.path),
    run: (cmd) => curRef.run(cmd),
    onToggleSoftWrap: props.onToggleSoftWrap,
    onOpenFind: props.onOpenFind,
    onCopyPath: props.onCopyPath,
    onRevealInFinder: props.onRevealInFinder,
  });
  void DesktopMenu.popup(items, at);
}

function handleEditorSelectionChange(
  props: EditorBodyProps,
  selections: readonly EditorSelection[],
): void {
  if (!props.active()) return;
  const last = selections[selections.length - 1];
  const hasSel = selections.some(
    (s) => s.anchor.line !== s.head.line || s.anchor.column !== s.head.column,
  );
  props.onHasSelectionChange?.(hasSel);
  if (last) {
    props.onSelectionMetaChange?.(last.head.line, last.head.column, selections.length);
    props.onCursorChange?.(last.head.line, last.head.column);
  }
}

function EditorBody(props: EditorBodyProps): JSX.Element {
  const f = props.file;
  const initialSnapshot = untracked(f);
  const initialTheme = untracked(props.theme);
  const state: EditorRefState = { ref: null, lastSyncedText: initialSnapshot.text };
  const onRef = bindEditorRefAndReveal(props, state);

  const editorStyles = computed(() => buildEditorThemeStyles(props.theme()));
  const layout = computed(() =>
    resolveEditorLayout(
      f().classification,
      props.fontStyle().fontSize,
      props.softWrapOverride?.(),
    ),
  );
  const syntaxDecorations = signal(
    computeInitialSyntaxDecorations(
      initialSnapshot.text,
      initialSnapshot.classification.language,
      initialTheme,
      `${initialSnapshot.path}\0${initialTheme.id}`,
    ),
  );
  bindEditorDecorationEffect(f, props.theme, syntaxDecorations);
  const resolveBase = createBaseResolver();
  const gutterDiffDecorations = computed(() => {
    const curFile = f();
    const appearance = props.theme().appearance;
    if (curFile.readOnly !== null) return [];
    return computeGutterDiffDecorations(resolveBase(curFile), curFile.text, appearance);
  });
  const decorations = computed(() => [...syntaxDecorations(), ...gutterDiffDecorations()]);
  bindActiveEditorFocus(props.active, f, props.findShown, () => state.ref, props.focusRequest);

  return (
    <Editor
      testID={props.active() ? "preview-editor" : undefined}
      ref={onRef}
      autoFocus={untracked(props.active)}
      readOnly={f().readOnly !== null}
      defaultValue={initialSnapshot.text}
      language={f().classification.language}
      onChange={({ value }) => {
        state.lastSyncedText = value;
        props.onTextChange(value);
      }}
      onFocus={() => {
        if (props.active()) props.onFocusChange(true);
      }}
      onBlur={() => {
        if (props.active()) props.onFocusChange(false);
      }}
      onSearchChange={({ result }) => {
        if (props.active()) props.onSearchResult(result);
      }}
      onFindWithSelection={({ query }) => {
        if (props.active()) props.onFindWithSelection(query);
      }}
      onLineNumberPress={({ line }) => selectEditorLine(state.ref, untracked(f).text, line)}
      onContextMenu={(e) => openEditorContextMenu(props, state.ref, { x: e.x, y: e.y })}
      onSelectionChange={({ selections }) => handleEditorSelectionChange(props, selections)}
      search={props.active() ? props.search() : undefined}
      decorations={decorations()}
      gutterDecorationsWidth={3}
      styles={editorStyles()}
      lineNumbers
      softWrap={layout().softWrap}
      scrollBeyondLastLine={layout().scrollBeyondLastLine}
      highlighting={false}
      autoClose
      autoIndent
      activeLine
      fontFamily={props.fontStyle().fontFamily}
      fontSize={props.fontStyle().fontSize}
      lineHeight={layout().lineHeight}
      classes={layout().classes}
      style={{ backgroundColor: props.theme().ui.background }}
      class="flex-1"
    />
  );
}

const HTML_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'";

export function withPreviewCsp(html: string): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  const meta = `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">`;
  return doctype + meta + html.slice(doctype.length);
}

function invalidLinesNotice(lines: readonly number[]): string | null {
  if (lines.length === 0) return null;
  const listed = lines.slice(0, 8).join(", ") + (lines.length > 8 ? ", …" : "");
  const noun = lines.length === 1 ? "line" : "lines";
  return `Skipped ${lines.length} ${noun} that ${lines.length === 1 ? "is" : "are"} not a JSON object: ${listed}`;
}

function buildTableStyles(theme: EditorTheme): DataTableStyles {
  const ui = theme.ui;
  return {
    root: { backgroundColor: ui.background, borderColor: ui.border },
    header: { backgroundColor: ui.sidebar },
    headerCell: { backgroundColor: ui.sidebar, color: ui.foreground, borderColor: ui.border },
    headerCellSorted: { backgroundColor: ui.card, color: ui.foreground },
    sortIndicator: { color: ui.mutedForeground },
    resizeHandle: { backgroundColor: ui.border },
    row: { backgroundColor: ui.background },
    rowOdd: { backgroundColor: ui.card },
    rowHover: { backgroundColor: ui.activeLine },
    rowSelected: { backgroundColor: ui.selection },
    cell: { color: ui.foreground, borderColor: ui.border },
    rowHeader: { backgroundColor: ui.sidebar, color: ui.mutedForeground, borderColor: ui.border },
    rowHeaderCorner: { backgroundColor: ui.sidebar, borderColor: ui.border },
    empty: { color: ui.mutedForeground },
  };
}

/** One file's table; PreviewBody makes a new one per file, so its sort starts unsorted. */
function TableBody(props: {
  file: Accessor<LoadedFile>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const f = props.file;
  const sort = signal<DataTableSort | null>(null);
  const sortedTableRows = computed(() =>
    sortRows(f().tableData?.rows ?? [], f().tableData?.columns ?? [], sort()),
  );
  const notice = computed(() => invalidLinesNotice(f().tableData?.invalidLines ?? []));
  const tableStyles = computed(() => buildTableStyles(props.theme()));

  return (
    <View class="flex-1" style={{ backgroundColor: props.theme().ui.background }}>
      <If when={notice()}>
        {(text) => (
          <Text
            testID="table-invalid-lines"
            style={{ color: props.theme().ui.mutedForeground }}
            class="px-3 py-1.5 text-xs truncate"
          >
            {text()}
          </Text>
        )}
      </If>
      <DataTable
        testID="preview-table"
        columns={f().tableData?.columns ?? []}
        data={sortedTableRows()}
        rowCount={sortedTableRows().length}
        sort={sort()}
        onSortChange={({ sort: next }) => sort.set(next)}
        stripe
        rowHeader
        styles={tableStyles()}
        classes={{
          headerCell: "font-medium border-b border-r px-3",
          cell: "border-b border-r px-3",
          rowHeader: "border-b border-r px-2",
          rowHeaderCorner: "border-b border-r",
        }}
        style={{ backgroundColor: props.theme().ui.background }}
        class="flex-1"
      />
    </View>
  );
}

function QuickLookBody(props: {
  file: Accessor<LoadedFile>;
  tab?: Accessor<TabEntry | undefined>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const initialZoom = untracked(() => props.tab?.()?.view.zoom() ?? 100);
  const zoom = createZoom(50, 300, 25, initialZoom);
  effect(() => {
    const z = zoom.value();
    untracked(() => props.tab?.()?.view.zoom.set(z));
  });
  const sheetWidth = computed(() => Math.round(580 * (zoom.value() / 100)));
  const sheetHeight = computed(() => Math.round(750 * (zoom.value() / 100)));

  return (
    <View style={{ backgroundColor: props.theme().ui.background }} class="flex-1 relative">
      <If
        when={props.file().quickLookUrl}
        else={
          <View class="flex-1 items-center justify-center p-6 gap-2">
            <Text style={{ color: props.theme().ui.mutedForeground }} class="text-xs">
              Preview unavailable
            </Text>
          </View>
        }
      >
        {(url) => (
          <View class="flex-1">
            <Scroll class="flex-1" contentClass="grow items-center justify-center p-6">
              <View
                testID="preview-quicklook-sheet"
                style={{
                  backgroundColor: "#f7f4ee",
                  width: sheetWidth(),
                  height: sheetHeight(),
                }}
                class="rounded shadow-2xl items-center justify-center overflow-hidden"
              >
                <Image
                  testID="preview-quicklook"
                  src={url()}
                  style={{
                    width: sheetWidth(),
                    height: sheetHeight(),
                    objectFit: "contain",
                  }}
                />
              </View>
            </Scroll>
            <ViewportPill zoom={zoom} zoomTestIdPrefix="quicklook" />
          </View>
        )}
      </If>
    </View>
  );
}

export function getActiveView(file: LoadedFile): string {
  if (file.mode === "diff") return "diff";
  if (file.mode === "source" || file.classification.kind === "code") return "editor";
  return file.classification.kind;
}

export function formatMediaMeta(file: LoadedFile): string {
  const dim = file.dimensions;
  const dimText = dim ? `${dim.width} × ${dim.height} · ` : "";
  return `${dimText}${file.classification.mimeType}`;
}

/** Resolve backdrop color and action label so `"Dark BG"` / `"Light BG"` always names the target polarity. */
export function resolveImageBackdrop(
  appearance: "light" | "dark",
  defaultBg: string,
  contrast: boolean,
): { backgroundColor: string; toggleLabel: "Dark BG" | "Light BG" } {
  if (!contrast) {
    return {
      backgroundColor: defaultBg,
      toggleLabel: appearance === "light" ? "Dark BG" : "Light BG",
    };
  }
  return appearance === "light"
    ? { backgroundColor: "#1d1c1a", toggleLabel: "Light BG" }
    : { backgroundColor: "#f7f4ee", toggleLabel: "Dark BG" };
}

function readInitialImageView(tab?: Accessor<TabEntry | undefined>): {
  zoom: number;
  contrast: boolean;
} {
  const t = tab?.();
  return { zoom: t ? t.view.zoom() : 100, contrast: t ? t.view.contrastBg() : false };
}

function writeTabImageView(
  tab: Accessor<TabEntry | undefined> | undefined,
  zoom: number,
  contrast: boolean,
): void {
  const t = tab?.();
  if (!t) return;
  t.view.zoom.set(zoom);
  t.view.contrastBg.set(contrast);
}

function ImageBody(props: {
  file: Accessor<LoadedFile>;
  tab?: Accessor<TabEntry | undefined>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const init = untracked(() => readInitialImageView(props.tab));
  const zoom = createZoom(25, 400, 25, init.zoom);
  const contrastBg = signal(init.contrast);
  effect(() => {
    const z = zoom.value();
    const c = contrastBg();
    untracked(() => writeTabImageView(props.tab, z, c));
  });

  const backdrop = computed(() =>
    resolveImageBackdrop(
      props.theme().appearance,
      props.theme().ui.background,
      contrastBg(),
    ),
  );
  const scaledSize = computed(() => {
    const dim = props.file().dimensions;
    const ratio = zoom.value() / 100;
    return {
      width: Math.round((dim ? dim.width : 640) * ratio),
      height: Math.round((dim ? dim.height : 480) * ratio),
    };
  });

  return (
    <View
      testID="preview-image-container"
      style={{ backgroundColor: backdrop().backgroundColor }}
      class="flex-1 relative"
    >
      <Scroll class="flex-1" contentClass="grow items-center justify-center p-6">
        <Scroll horizontal contentClass="grow items-center justify-center">
          <If when={props.file().blobUrl}>
            {(url) => (
              <View class="items-center justify-center" style={scaledSize()}>
                <Image
                  testID="preview-image"
                  src={url()}
                  class="w-full h-full"
                  style={{ objectFit: "contain" }}
                />
              </View>
            )}
          </If>
        </Scroll>
      </Scroll>
      <ViewportPill zoom={zoom} zoomTestIdPrefix="image">
        <SurfaceButton
          size="sm"
          testID="image-bg-toggle"
          label={backdrop().toggleLabel}
          onPress={() => contrastBg.update((v) => !v)}
        />
      </ViewportPill>
    </View>
  );
}

function VideoBody(props: { file: Accessor<LoadedFile> }): JSX.Element {
  return (
    <View
      testID="preview-video-container"
      class="flex-1 relative items-center justify-center p-4 bg-black/90"
    >
      <Video
        testID="preview-video"
        src={props.file().path}
        controls
        class="w-full h-full flex-1"
      />
    </View>
  );
}

function AudioBody(props: {
  file: Accessor<LoadedFile>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const metaText = computed(() => props.file().classification.mimeType);
  return (
    <View
      testID="preview-audio-container"
      style={{ backgroundColor: props.theme().ui.background }}
      class="flex-1 relative items-center justify-center p-8"
    >
      <View
        style={{ backgroundColor: props.theme().ui.card }}
        class="w-[520px] max-w-full p-6 rounded-xl items-center gap-4"
      >
        <View
          style={{ backgroundColor: props.theme().ui.sidebar }}
          class="w-12 h-12 rounded-lg items-center justify-center"
        >
          <Icon name="music" size={20} tint={() => props.theme().ui.accent} />
        </View>
        <View class="items-center gap-1">
          <Text style={{ color: props.theme().ui.foreground }} class="text-sm font-medium">
            {props.file().name}
          </Text>
          <Text style={{ color: props.theme().ui.mutedForeground }} class="text-xs font-mono">
            {metaText()}
          </Text>
        </View>
        <View
          style={{ backgroundColor: props.theme().ui.sidebar }}
          class="w-full h-28 rounded-lg overflow-hidden"
        >
          <Video
            testID="preview-audio"
            src={props.file().path}
            controls
            class="w-full h-28"
          />
        </View>
      </View>
    </View>
  );
}

function resolveEditorInstanceKey(
  file: LoadedFile,
  tab: TabEntry | undefined,
): string {
  return tab ? `${tab.id}\u0000${tab.doc.reloadSeq()}` : `${file.path}\u00000`;
}

const MONO_FALLBACKS = ["SF Mono", "Menlo", "monospace"] as const;
const quoteFamily = (f: string) => (/^[\w-]+$/.test(f) ? f : `'${f}'`);

/**
 * The user's code font, then macOS's monospaced fonts: a family that is not installed (a preset such
 * as "Cascadia Code") must fall back to monospace, never to the proportional system font.
 */
export function codeFontStack(family?: string): string {
  const chosen = family?.trim() ?? "";
  const chain = [chosen, ...MONO_FALLBACKS.filter((f) => f !== chosen)].filter(Boolean);
  return chain.map(quoteFamily).join(", ");
}

function resolvePaneFontStyle(paneProps: PreviewPaneProps): {
  fontFamily?: string;
  fontSize: number;
} {
  return {
    fontFamily: codeFontStack(paneProps.fontFamily?.()),
    fontSize: paneProps.fontSize?.() ?? 14,
  };
}

function resolveTabKey(file: LoadedFile, tab: TabEntry | undefined): string {
  return tab ? tab.id : file.path;
}

function isEditorFindVisible(open: boolean, file: LoadedFile | undefined): boolean {
  return open && file !== undefined && getActiveView(file) === "editor";
}

function buildSearchQuery(
  open: boolean,
  query: string,
  caseSensitive: boolean,
  wholeWord: boolean,
  regex: boolean,
): EditorSearch | undefined {
  return open && query.length > 0 ? { query, caseSensitive, wholeWord, regex } : undefined;
}

function bindPathAction(
  handler: ((filePath: string) => void) | undefined,
  getPath: () => string,
): (() => void) | undefined {
  return handler ? () => handler(getPath()) : undefined;
}

function EditorHost(props: {
  file: Accessor<LoadedFile>;
  active: Accessor<boolean>;
  softWrapOverride: Accessor<boolean | null>;
  search: Accessor<EditorSearch | undefined>;
  findShown: Accessor<boolean>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme: Accessor<EditorTheme>;
  paneProps: PreviewPaneProps;
  onHasSelectionChange: (hasSelection: boolean) => void;
  onOpenFind: (replace: boolean) => void;
  onFindWithSelection: (query: string) => void;
  onSearchResult: (res: EditorSearchResult) => void;
  onEditorRef: (ref: EditorRef, mounted: boolean) => void;
  onEditorFocusChange: (focused: boolean) => void;
}): JSX.Element {
  const getPath = () => props.file().path;
  return (
    <EditorBody
      file={props.file}
      active={props.active}
      softWrapOverride={props.softWrapOverride}
      search={props.search}
      findShown={props.findShown}
      fontStyle={props.fontStyle}
      theme={props.theme}
      onTextChange={(val) => props.paneProps.onTextChange(getPath(), val)}
      onCursorChange={props.paneProps.onCursorChange}
      onSelectionMetaChange={props.paneProps.onSelectionMetaChange}
      onHasSelectionChange={props.onHasSelectionChange}
      onToggleSoftWrap={bindPathAction(props.paneProps.onToggleSoftWrap, getPath)}
      onOpenFind={props.onOpenFind}
      onFindWithSelection={props.onFindWithSelection}
      onSearchResult={props.onSearchResult}
      onEditorRef={props.onEditorRef}
      onCopyPath={bindPathAction(props.paneProps.onCopyPath, getPath)}
      onRevealInFinder={bindPathAction(props.paneProps.onRevealInFinder, getPath)}
      reveal={props.paneProps.reveal}
      onRevealed={props.paneProps.onRevealed}
      focusRequest={props.paneProps.focusRequest}
      onFocusChange={props.onEditorFocusChange}
    />
  );
}

function EditorStack(props: {
  activeView: Accessor<string>;
  file: Accessor<LoadedFile>;
  tab?: Accessor<TabEntry | undefined>;
  tabs?: Accessor<TabEntry[]>;
  search: Accessor<EditorSearch | undefined>;
  findShown: Accessor<boolean>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme: Accessor<EditorTheme>;
  paneProps: PreviewPaneProps;
  onHasSelectionChange: (hasSelection: boolean) => void;
  onOpenFind: (replace: boolean) => void;
  onFindWithSelection: (query: string) => void;
  onSearchResult: (res: EditorSearchResult) => void;
  onEditorRef: (ref: EditorRef, mounted: boolean) => void;
  onEditorFocusChange: (focused: boolean) => void;
}): JSX.Element {
  const mountedEditorTabs = computed(() =>
    props.tabs ? props.tabs().filter((t) => t.doc.editorMounted()) : [],
  );
  const editorKey = computed(() => resolveEditorInstanceKey(props.file(), props.tab?.()));

  return (
    <If
      when={Boolean(props.tabs)}
      else={
        <If when={props.activeView() === "editor"}>
          <Each of={[editorKey()]} key={(k) => k}>
            {() => (
              <EditorHost
                file={props.file}
                active={() => true}
                softWrapOverride={() => props.tab?.()?.doc.softWrapOverride() ?? null}
                search={props.search}
                findShown={props.findShown}
                fontStyle={props.fontStyle}
                theme={props.theme}
                paneProps={props.paneProps}
                onHasSelectionChange={props.onHasSelectionChange}
                onOpenFind={props.onOpenFind}
                onFindWithSelection={props.onFindWithSelection}
                onSearchResult={props.onSearchResult}
                onEditorRef={props.onEditorRef}
                onEditorFocusChange={props.onEditorFocusChange}
              />
            )}
          </Each>
        </If>
      }
    >
      {/* Keep-alive `<Editor>` per mounted tab preserves per-tab undo stack & scroll offset. */}
      <Each of={mountedEditorTabs()} key={(t) => `${t.id}\u0000${t.doc.reloadSeq()}`}>
        {(tabEntry) => {
          const tabFile = computed(() => toLoadedFileSnapshot(tabEntry()));
          const isActive = computed(
            () => props.activeView() === "editor" && tabEntry().path() === props.file().path,
          );
          return (
            <View
              style={{
                display: isActive() ? "flex" : "none",
                flex: 1,
                flexDirection: "column",
              }}
            >
              <EditorHost
                file={tabFile}
                active={isActive}
                softWrapOverride={() => tabEntry().doc.softWrapOverride()}
                search={props.search}
                findShown={props.findShown}
                fontStyle={props.fontStyle}
                theme={props.theme}
                paneProps={props.paneProps}
                onHasSelectionChange={props.onHasSelectionChange}
                onOpenFind={props.onOpenFind}
                onFindWithSelection={props.onFindWithSelection}
                onSearchResult={props.onSearchResult}
                onEditorRef={props.onEditorRef}
                onEditorFocusChange={props.onEditorFocusChange}
              />
            </View>
          );
        }}
      </Each>
    </If>
  );
}

function PreviewBody(props: {
  file: Accessor<LoadedFile>;
  tab?: Accessor<TabEntry | undefined>;
  diffLayout: Signal<DiffLayout>;
  search: Accessor<EditorSearch | undefined>;
  findShown: Accessor<boolean>;
  theme: Accessor<EditorTheme>;
  paneProps: PreviewPaneProps;
  onHasSelectionChange: (hasSelection: boolean) => void;
  onOpenFind: (replace: boolean) => void;
  onFindWithSelection: (query: string) => void;
  onSearchResult: (res: EditorSearchResult) => void;
  onEditorRef: (ref: EditorRef, mounted: boolean) => void;
  onEditorFocusChange: (focused: boolean) => void;
}): JSX.Element {
  const activeView = computed(() => getActiveView(props.file()));
  const isVectorPreview = computed(
    () => activeView() === "markdown" || activeView() === "mermaid",
  );
  const previewMounted = signal(false);
  effect(() => {
    if (isVectorPreview()) previewMounted.set(true);
  });

  const fontStyle = computed(() => resolvePaneFontStyle(props.paneProps));
  const currentTab = () => (props.tab ? props.tab() : undefined);
  const tabKey = computed(() => resolveTabKey(props.file(), currentTab()));

  return (
    <View class="flex-1" style={{ backgroundColor: props.theme().ui.background }}>
      <If when={activeView() === "diff"}>
        <DiffBody
          file={props.file}
          diffLayout={props.diffLayout}
          fontStyle={fontStyle}
          theme={props.theme}
          onRevertChange={props.paneProps.onTextChange}
        />
      </If>
      <If when={activeView() === "quicklook"}>
        <Each of={[tabKey()]} key={(k) => k}>
          {() => <QuickLookBody file={props.file} tab={props.tab} theme={props.theme} />}
        </Each>
      </If>
      <If when={activeView() === "table"}>
        <Each of={[tabKey()]} key={(k) => k}>
          {() => <TableBody file={props.file} theme={props.theme} />}
        </Each>
      </If>
      <If when={activeView() === "binary"}>
        <Editor
          testID="preview-hex"
          value={props.file().hexDump}
          readOnly
          language="plaintext"
          lineNumbers={false}
          scrollBeyondLastLine={8}
          fontFamily={fontStyle().fontFamily}
          fontSize={fontStyle().fontSize}
          lineHeight={Math.round(fontStyle().fontSize * 1.54)}
          styles={buildEditorThemeStyles(props.theme())}
          classes={{ line: "whitespace-nowrap" }}
          style={{ backgroundColor: props.theme().ui.background }}
          class="flex-1"
        />
      </If>
      {/* Single keep-alive sandboxed vector WebView serving both `.md` and `.mmd`. */}
      <View
        style={{
          display: isVectorPreview() ? "flex" : "none",
          flex: 1,
          flexDirection: "column",
        }}
      >
        <If when={previewMounted()}>
          <MarkdownPreview
            file={props.file}
            theme={props.theme}
            fontStyle={fontStyle}
            zoom={currentTab()?.view.zoom}
            onOpenRelativeLink={props.paneProps.onOpenRelativeLink}
          />
        </If>
      </View>
      <If when={activeView() === "html"}>
        <WebView
          testID="preview-webview"
          html={withPreviewCsp(props.file().text)}
          javaScriptEnabled={false}
          class="flex-1"
        />
      </If>
      <If when={activeView() === "image"}>
        <Each of={[tabKey()]} key={(k) => k}>
          {() => <ImageBody file={props.file} tab={props.tab} theme={props.theme} />}
        </Each>
      </If>
      <If when={activeView() === "video"}>
        <VideoBody file={props.file} />
      </If>
      <If when={activeView() === "audio"}>
        <AudioBody file={props.file} theme={props.theme} />
      </If>
      <EditorStack
        activeView={activeView}
        file={props.file}
        tab={props.tab}
        tabs={props.paneProps.tabs}
        search={props.search}
        findShown={props.findShown}
        fontStyle={fontStyle}
        theme={props.theme}
        paneProps={props.paneProps}
        onHasSelectionChange={props.onHasSelectionChange}
        onOpenFind={props.onOpenFind}
        onFindWithSelection={props.onFindWithSelection}
        onSearchResult={props.onSearchResult}
        onEditorRef={props.onEditorRef}
        onEditorFocusChange={props.onEditorFocusChange}
      />
    </View>
  );
}

interface ActiveEditorState {
  ref: EditorRef | null;
  hasSelection: boolean;
}

function updateActiveEditorRef(
  state: ActiveEditorState,
  editorFocused: Signal<boolean>,
  r: EditorRef,
  mounted: boolean,
): void {
  if (mounted) {
    state.ref = r;
  } else if (state.ref === r) {
    state.ref = null;
    editorFocused.set(false);
    state.hasSelection = false;
  }
}

function openEditorFindBar(
  state: ActiveEditorState,
  canReplace: boolean,
  findShown: boolean,
  replaceOpen: Signal<boolean>,
  findOpen: Signal<boolean>,
  withReplace: boolean,
): void {
  if (withReplace && canReplace) replaceOpen.set(true);
  if (!findShown && state.hasSelection) state.ref?.run("findWithSelection");
  findOpen.set(true);
}

function bindFindBarKeymap(
  findShown: Accessor<boolean>,
  editorFocused: Accessor<boolean>,
  findOpen: Signal<boolean>,
  openFindBar: (withReplace: boolean) => void,
): void {
  cleanup(
    keymap.bind({
      "mod+f": () => {
        if (findShown()) findOpen.set(false);
        else if (editorFocused()) openFindBar(false);
      },
      "mod+alt+f": () => {
        if (editorFocused() || findShown()) openFindBar(true);
      },
    }),
  );
}

export function PreviewPane(props: PreviewPaneProps): JSX.Element {
  const findOpen = signal(false);
  const findQuery = signal("");
  const replaceOpen = signal(false);
  const replaceQuery = signal("");
  const caseSensitive = signal(false);
  const wholeWord = signal(false);
  const regex = signal(false);
  const searchResult = signal<EditorSearchResult | null>(null);
  const editorFocused = signal(false);
  const diffLayout = signal<DiffLayout>("split");
  const state: ActiveEditorState = { ref: null, hasSelection: false };

  const activeTheme = computed(() => (props.theme ? props.theme() : EDITOR_THEMES[0]));
  const findShown = computed(() => isEditorFindVisible(findOpen(), props.file()));
  const canReplace = computed(() => props.file()?.readOnly === null);
  const searchParam = computed(() =>
    buildSearchQuery(findOpen(), findQuery(), caseSensitive(), wholeWord(), regex()),
  );
  const openFindBar = (withReplace: boolean) =>
    openEditorFindBar(state, canReplace(), findShown(), replaceOpen, findOpen, withReplace);

  bindFindBarKeymap(findShown, editorFocused, findOpen, openFindBar);
  effect(() => {
    if (!findQuery()) searchResult.set(null);
  });

  const currentFile = () => props.file()!;

  return (
    <View class="flex-1" style={{ backgroundColor: activeTheme().ui.background }}>
      <If when={props.file() !== undefined}>
        <View class="flex-1">
          <If when={findShown()}>
            <FindBar
              findOpen={findOpen}
              findQuery={findQuery}
              replaceOpen={replaceOpen}
              replaceQuery={replaceQuery}
              caseSensitive={caseSensitive}
              wholeWord={wholeWord}
              regex={regex}
              canReplace={canReplace}
              searchResult={searchResult}
              theme={activeTheme}
              onRunEditorCmd={(cmd) => state.ref?.run(cmd)}
              onReplace={(text) => state.ref?.replace(text)}
              onReplaceAll={(text) => void state.ref?.replaceAll(text)}
            />
          </If>
          <PreviewBody
            file={currentFile}
            tab={props.tab}
            diffLayout={diffLayout}
            search={searchParam}
            findShown={findShown}
            theme={activeTheme}
            paneProps={props}
            onHasSelectionChange={(hasSel) => {
              state.hasSelection = hasSel;
            }}
            onOpenFind={openFindBar}
            onFindWithSelection={(q) => {
              findQuery.set(q);
              findOpen.set(true);
            }}
            onSearchResult={(res) => searchResult.set(res)}
            onEditorRef={(r, mounted) => updateActiveEditorRef(state, editorFocused, r, mounted)}
            onEditorFocusChange={(focused) => editorFocused.set(focused)}
          />
        </View>
      </If>
    </View>
  );
}
