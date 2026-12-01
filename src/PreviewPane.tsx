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
  type InputRef,
  type JSX,
  type Signal,
} from "nsh";
// Content views (the editor, a diff, a table, a web page, media) are
// nsh/base's own, styled from the theme through their `styles` / `classes`;
// every control around them comes from the `ui` layer (DESIGN.md「组件库」).
import {
  DataTable,
  DiffView,
  Editor,
  type DataTableColumn,
  type DataTableSort,
  type DiffLayout,
  type EditorRef,
  type EditorSearch,
  type EditorSearchResult,
} from "nsh/base";
import type { PreviewMode } from "./classify";
import {
  canReplaceInFile,
  DEFAULT_FIND_OPTIONS,
  describeFindStatus,
  EMPTY_SEARCH_RESULT,
  shouldAdvanceBeforeReplace,
  toEditorSearch,
  type FindOptions,
  type FindRequest,
  type FindStatus,
} from "./find";
import { Button, CodeToggle, GlassPanel, Icon, IconButton, TEXT, TextField, ZoomBar } from "./ui";
import { MarkdownPreview } from "./MarkdownPreview";
import { MermaidDiagramBlock, MermaidRendererHost } from "./mermaid";
import {
  buildEditorThemeStyles,
  computeSyntaxDecorations,
  EDITOR_THEMES,
  type EditorTheme,
} from "./themes";
import { type FileLocation, type LoadedFile } from "./workspace";

export interface PreviewPaneProps {
  file: Accessor<LoadedFile | undefined>;
  workspaceRoot: Accessor<string>;
  fontFamily?: Accessor<string>;
  fontSize?: Accessor<number>;
  theme?: Accessor<EditorTheme>;
  onTextChange: (filePath: string, newText: string) => void;
  onSave: (filePath: string) => void;
  onModeChange?: (filePath: string, mode: PreviewMode) => void;
  /** Receives an already-resolved absolute path (markdown links, file links). */
  onOpenRelativeLink: (resolvedPath: string) => void;
  onCursorChange?: (line: number, column: number) => void;
  /** A place to move the caret to once this file is in the editor. */
  reveal?: Accessor<FileLocation | null>;
  onRevealed?: () => void;
  /** Opens the Find or Replace bar from the menu bar or command palette. */
  findRequest?: Accessor<FindRequest | null>;
}

/** Empty cells first, then numbers, then text: one order however a mixed column starts. */
function cellRank(value: string | number | undefined): number {
  if (value == null) return 0;
  return typeof value === "number" ? 1 : 2;
}

/** Ascending order of two cells. */
function compareCells(va: string | number | undefined, vb: string | number | undefined): number {
  const rank = cellRank(va) - cellRank(vb);
  if (rank !== 0 || va == null) return rank;
  if (typeof va === "number") return va - (vb as number);
  return String(va).localeCompare(String(vb));
}

export function sortRows(
  rows: (string | number)[][],
  columns: DataTableColumn[],
  sort: DataTableSort | null
): (string | number)[][] {
  if (!sort) return rows;
  const colIdx = columns.findIndex((c) => c.key === sort.key);
  if (colIdx < 0) return rows;
  const sign = sort.direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => compareCells(a[colIdx], b[colIdx]) * sign);
}

interface FindBarProps {
  findOpen: Signal<boolean>;
  findQuery: Signal<string>;
  replaceText: Signal<string>;
  findOptions: Signal<FindOptions>;
  replaceShown: Accessor<boolean>;
  canReplace: Accessor<boolean>;
  status: Accessor<FindStatus>;
  onFindInputRef: (ref: InputRef | null) => void;
  onReplaceInputRef: (ref: InputRef | null) => void;
  onStep: (dir: "next" | "prev") => void;
  onToggleReplace: () => void;
  onReplaceOne: () => void;
  onReplaceAll: () => void;
}

/** The editor's Find & Replace bar, floating at the editor's top end. */
function FindBar(props: FindBarProps): JSX.Element {
  const findFieldFocused = signal(false);
  const toggleOption = (key: keyof FindOptions) =>
    props.findOptions.update((o) => ({ ...o, [key]: !o[key] }));

  cleanup(() => {
    props.onFindInputRef(null);
    props.onReplaceInputRef(null);
  });
  cleanup(
    keymap.bind(
      {
        escape: () => props.findOpen.set(false),
        "mod+g": () => props.onStep("next"),
        f3: () => props.onStep("next"),
        "mod+shift+g": () => props.onStep("prev"),
        "shift+f3": () => props.onStep("prev"),
        "mod+alt+c": () => toggleOption("caseSensitive"),
        "mod+alt+w": () => toggleOption("wholeWord"),
        "mod+alt+r": () => toggleOption("regex"),
        "mod+alt+enter": () => {
          if (props.replaceShown()) props.onReplaceAll();
        },
      },
      { when: "always" }
    )
  );
  effect(() => {
    if (!findFieldFocused()) return;
    cleanup(keymap.bind("shift+enter", () => props.onStep("prev"), { when: "always", forFocus: true }));
  });
  effect(() => {
    if (!props.replaceShown()) props.onReplaceInputRef(null);
  });

  return (
    <View class="absolute top-2 end-4 z-10 max-w-[92%]">
      <GlassPanel testID="editor-find-bar" class="w-[464px] max-w-full p-1.5 gap-1.5">
        <View class="flex-row items-center gap-1">
          <View class={`transition-transform duration-200 ease-in-out motion-reduce:transition-none ${props.replaceShown() ? "rotate-90" : ""}`}>
            <IconButton
              testID="find-toggle-replace"
              icon="chevron-right"
              label="Toggle Replace"
              shortcut="⌥⌘F"
              size="sm"
              selected={props.replaceShown()}
              disabled={!props.canReplace()}
              onPress={props.onToggleReplace}
            />
          </View>
          <View class="flex-1 min-w-[132px]">
            <TextField
              testID="editor-find-input"
              inputRef={props.onFindInputRef}
              label="Find"
              autoFocus
              value={props.findQuery()}
              placeholder="Find"
              invalid={props.status().invalid}
              onChange={(value) => props.findQuery.set(value)}
              onSubmit={() => props.onStep("next")}
              onFocus={() => findFieldFocused.set(true)}
              onBlur={() => findFieldFocused.set(false)}
            />
          </View>
          <CodeToggle
            testID="find-case"
            code="Aa"
            label="Match Case"
            shortcut="⌥⌘C"
            selected={props.findOptions().caseSensitive}
            onPress={() => toggleOption("caseSensitive")}
          />
          <CodeToggle
            testID="find-word"
            code="ab"
            label="Match Whole Word"
            shortcut="⌥⌘W"
            selected={props.findOptions().wholeWord}
            onPress={() => toggleOption("wholeWord")}
          />
          <CodeToggle
            testID="find-regex"
            code=".*"
            label="Use Regular Expression"
            shortcut="⌥⌘R"
            selected={props.findOptions().regex}
            onPress={() => toggleOption("regex")}
          />
          <If when={props.status().countLabel.length > 0}>
            <Text
              testID="find-count"
              class={`px-1 ${TEXT.caption} tabular-nums shrink-0 ${props.status().invalid ? "text-destructive" : "text-muted-foreground"}`}
            >
              {props.status().countLabel}
            </Text>
          </If>
          <IconButton
            testID="find-prev"
            icon="chevron-up"
            label="Previous Match"
            shortcut="⇧⌘G"
            size="sm"
            disabled={!props.status().hasMatches}
            onPress={() => props.onStep("prev")}
          />
          <IconButton
            testID="find-next"
            icon="chevron-down"
            label="Next Match"
            shortcut="⌘G"
            size="sm"
            disabled={!props.status().hasMatches}
            onPress={() => props.onStep("next")}
          />
          <IconButton
            testID="find-close"
            icon="close"
            label="Close Find"
            shortcut="⎋"
            size="sm"
            onPress={() => props.findOpen.set(false)}
          />
        </View>
        <If when={props.replaceShown()}>
          <View class="ps-7 flex-row items-center gap-1">
            <View class="flex-1 min-w-[132px]">
              <TextField
                testID="editor-replace-input"
                inputRef={props.onReplaceInputRef}
                label="Replace"
                value={props.replaceText()}
                placeholder="Replace"
                onChange={(value) => props.replaceText.set(value)}
                onSubmit={props.onReplaceOne}
              />
            </View>
            <Button
              testID="find-replace-one"
              size="sm"
              variant="secondary"
              label="Replace"
              shortcut="↩"
              disabled={!props.status().hasMatches}
              onPress={props.onReplaceOne}
            />
            <Button
              testID="find-replace-all"
              size="sm"
              variant="secondary"
              label="Replace All"
              shortcut="⌥⌘↩"
              disabled={!props.status().hasMatches}
              onPress={props.onReplaceAll}
            />
          </View>
        </If>
        <If when={props.status().errorMessage}>
          {(msg) => (
            <View testID="find-error" class="ps-7 pe-1 flex-row items-center gap-1.5">
              <Icon name="error" size={12} tone="destructive" />
              <Text class={`${TEXT.caption} text-destructive flex-1 truncate`}>{msg()}</Text>
            </View>
          )}
        </If>
      </GlassPanel>
    </View>
  );
}

function resolveDiffOldValue(file: LoadedFile): string | undefined {
  if (file.diffPatch) return undefined;
  if (file.gitStatus === "U" || file.gitStatus === "A") return "";
  return file.savedText;
}

function DiffBody(props: {
  file: Accessor<LoadedFile>;
  diffLayout: Signal<DiffLayout>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const f = props.file;
  const oldVal = computed(() => resolveDiffOldValue(f()));
  const newVal = computed(() => (f().diffPatch ? undefined : f().text));
  const statusText = computed(() => {
    if (f().diffPatch) return "Git diff vs HEAD";
    if (f().gitStatus === "U") return "Untracked file";
    if (f().gitStatus === "A") return "Staged new file";
    if (f().dirty) return "Unsaved changes";
    return "Working tree clean";
  });

  return (
    <View class="flex-1 relative bg-background">
      <DiffView
        testID="preview-diff"
        patch={f().diffPatch || undefined}
        oldValue={oldVal()}
        newValue={newVal()}
        language={f().classification.language}
        layout={props.diffLayout()}
        softWrap
        fontFamily={props.fontStyle().fontFamily}
        fontSize={props.fontStyle().fontSize}
        lineHeight={Math.round(props.fontStyle().fontSize * 1.65)}
        styles={{
          gutter: { backgroundColor: props.theme().ui.gutter },
          lineNumber: { color: props.theme().ui.mutedForeground },
          content: {
            backgroundColor: props.theme().ui.background,
            color: props.theme().ui.foreground,
          },
        }}
        classes={{
          line: "whitespace-nowrap",
        }}
        class="flex-1 bg-background"
      />
      <View class="absolute bottom-3 end-4">
        <GlassPanel class="h-9 ps-3 pe-1.5 flex-row items-center gap-2 select-none">
          <Text class={`${TEXT.caption} text-muted-foreground`}>{statusText()}</Text>
          <Button
            testID="diff-layout-toggle"
            size="sm"
            variant="ghost"
            label={props.diffLayout() === "split" ? "Unified View" : "Split View"}
            onPress={() => props.diffLayout.update((l) => (l === "split" ? "unified" : "split"))}
          />
        </GlassPanel>
      </View>
    </View>
  );
}

function bindEditorDecorationEffect(
  file: Accessor<LoadedFile>,
  theme: Accessor<EditorTheme>,
  decorations: Signal<ReturnType<typeof computeSyntaxDecorations>>
): void {
  let lastPath = file().path;
  let lastTheme = theme().id;
  let lastText = file().text;

  effect(() => {
    const curFile = file();
    const curTheme = theme();
    const text = curFile.text;
    const lang = curFile.classification.language;
    const isSameContext = curFile.path === lastPath && curTheme.id === lastTheme;
    if (isSameContext && text === lastText) return;
    if (!isSameContext) {
      lastPath = curFile.path;
      lastTheme = curTheme.id;
      lastText = text;
      decorations.set(computeSyntaxDecorations(text, lang, curTheme.syntaxClasses));
      return;
    }
    const timer = setTimeout(() => {
      lastText = text;
      decorations.set(computeSyntaxDecorations(text, lang, curTheme.syntaxClasses));
    }, 16);
    return () => clearTimeout(timer);
  });
}

/**
 * Puts the caret of `editor` at `target` (1-based) when it names the file shown, clamped inside the
 * text: past the end is the last line, past a line's end its end. Returns whether it moved the caret.
 */
function revealInEditor(editor: EditorRef | null, file: LoadedFile, target: FileLocation | null | undefined): boolean {
  if (!editor || !target || target.path !== file.path) return false;
  const lines = file.text.split("\n");
  const line = Math.min(Math.max(target.line - 1, 0), lines.length - 1);
  const at = { line, column: Math.min(Math.max(target.column - 1, 0), lines[line].length) };
  editor.setSelections([{ anchor: at, head: at }]);
  return true;
}

function EditorBody(props: {
  file: Accessor<LoadedFile>;
  search: Accessor<EditorSearch | undefined>;
  findShown: Accessor<boolean>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme: Accessor<EditorTheme>;
  onTextChange: (val: string) => void;
  onCursorChange?: (line: number, col: number) => void;
  reveal?: Accessor<FileLocation | null>;
  onRevealed?: () => void;
  onFocusChange: (focused: boolean) => void;
  onEditorReady: (ref: EditorRef | null) => void;
  onSearchChange: (result: EditorSearchResult) => void;
  onFindWithSelection: (query: string) => void;
}): JSX.Element {
  const f = props.file;
  let editorRef: EditorRef | null = null;
  cleanup(() => props.onEditorReady(null));
  const applyReveal = () => {
    if (revealInEditor(editorRef, f(), props.reveal?.())) props.onRevealed?.();
  };
  effect(applyReveal);
  const editorStyles = computed(() => buildEditorThemeStyles(props.theme()));
  const decorations = signal(
    computeSyntaxDecorations(
      f().text,
      f().classification.language,
      props.theme().syntaxClasses
    )
  );
  bindEditorDecorationEffect(f, props.theme, decorations);

  effect(() => {
    void f().path;
    void f().mode;
    editorRef?.focus();
  });
  // The find bar closing hands the keyboard back to the text.
  effect(() => {
    if (!props.findShown()) editorRef?.focus();
  });

  return (
    <Editor
      testID="preview-editor"
      ref={(r) => {
        editorRef = r;
        props.onEditorReady(r);
        r?.focus();
        applyReveal();
      }}
      autoFocus
      readOnly={f().readOnly !== null}
      value={f().text}
      language={f().classification.language}
      onChange={({ value }) => props.onTextChange(value)}
      onFocus={() => props.onFocusChange(true)}
      onBlur={() => props.onFocusChange(false)}
      onSelectionChange={({ selections }) => {
        const last = selections[selections.length - 1];
        if (last && props.onCursorChange) {
          props.onCursorChange(last.head.line, last.head.column);
        }
      }}
      onSearchChange={({ result }) => props.onSearchChange(result)}
      onFindWithSelection={({ query }) => props.onFindWithSelection(query)}
      search={props.search()}
      decorations={decorations()}
      styles={editorStyles()}
      lineNumbers
      softWrap
      highlighting
      autoClose
      autoIndent
      activeLine
      fontFamily={props.fontStyle().fontFamily}
      fontSize={props.fontStyle().fontSize}
      lineHeight={Math.round(props.fontStyle().fontSize * 1.65)}
      classes={{
        line: "whitespace-nowrap",
      }}
      class="flex-1 bg-background"
    />
  );
}

/**
 * The CSP an `.html` preview runs under: no scripts and nothing fetched from
 * outside the file (inline styles and `data:` images, fonts and media only).
 * WebKit applies the first CSP `<meta>` it parses before any later tag, so it
 * goes in front of the page's own markup (after a doctype, to keep the mode).
 */
const HTML_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'";

export function withPreviewCsp(html: string): string {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? "";
  const meta = `<meta http-equiv="Content-Security-Policy" content="${HTML_PREVIEW_CSP}">`;
  return doctype + meta + html.slice(doctype.length);
}

/** What the table says about JSONL lines it left out, or null. */
function invalidLinesNotice(lines: readonly number[]): string | null {
  if (lines.length === 0) return null;
  const listed = lines.slice(0, 8).join(", ") + (lines.length > 8 ? ", …" : "");
  const noun = lines.length === 1 ? "line" : "lines";
  return `Skipped ${lines.length} ${noun} that ${lines.length === 1 ? "is" : "are"} not a JSON object: ${listed}`;
}

/** One file's table; PreviewBody makes a new one per file, so its sort starts unsorted. */
function TableBody(props: {
  file: Accessor<LoadedFile>;
  theme: Accessor<EditorTheme>;
}): JSX.Element {
  const f = props.file;
  const sort = signal<DataTableSort | null>(null);
  const sortedTableRows = computed(() =>
    sortRows(f().tableData?.rows ?? [], f().tableData?.columns ?? [], sort())
  );
  const notice = computed(() => invalidLinesNotice(f().tableData?.invalidLines ?? []));

  return (
    <View class="flex-1">
      <If when={notice()}>
        {(text) => (
          <Text testID="table-invalid-lines" class={`px-3 py-1.5 ${TEXT.footnote} text-muted-foreground truncate`}>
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
        classes={{
          headerCell: "text-[13px] text-foreground font-semibold bg-chrome border-b border-e border-border px-3",
          cell: "text-[13px] text-foreground border-e border-border/50 px-3",
          rowOdd: "bg-muted",
          rowHover: "bg-hover",
          rowHeader: "text-[11px] text-muted-foreground bg-chrome border-e border-border px-2 tabular-nums",
          rowHeaderCorner: "bg-chrome border-b border-e border-border",
        }}
        class="flex-1 bg-background"
      />
    </View>
  );
}

function QuickLookBody(props: { file: Accessor<LoadedFile> }): JSX.Element {
  const f = props.file;
  const zoom = signal<number>(100);
  const sheetWidth = computed(() => Math.round(580 * (zoom() / 100)));
  const sheetHeight = computed(() => Math.round(750 * (zoom() / 100)));

  return (
    <View class="flex-1 relative bg-muted">
      <If when={f().quickLookUrl}>
        {(url) => (
          <View class="flex-1">
            <Scroll class="flex-1">
              <View class="flex-1 min-h-full items-center justify-center p-8">
                <View
                  testID="preview-quicklook-sheet"
                  style={{ width: sheetWidth(), height: sheetHeight() }}
                  class="bg-paper rounded-(--radius-sm) shadow-xl items-center justify-center overflow-hidden"
                >
                  <Image
                    testID="preview-quicklook"
                    src={url()}
                    style={{ width: sheetWidth(), height: sheetHeight(), objectFit: "contain" }}
                  />
                </View>
              </View>
            </Scroll>
            <View class="absolute bottom-4 self-center">
              <ZoomBar
                idPrefix="quicklook"
                zoom={zoom()}
                onZoom={(d) => zoom.update((z) => Math.max(50, Math.min(300, z + d)))}
                onReset={() => zoom.set(100)}
              />
            </View>
          </View>
        )}
      </If>
      <If when={!f().quickLookUrl}>
        <View class="flex-1 items-center justify-center p-6 gap-2">
          <Icon name="file" size={32} tone="muted" />
          <Text class={`${TEXT.body} text-muted-foreground`}>Preview Unavailable</Text>
        </View>
      </If>
    </View>
  );
}

function getActiveView(file: LoadedFile): string {
  if (file.mode === "diff") return "diff";
  if (file.mode === "source" || file.classification.kind === "code") return "editor";
  return file.classification.kind;
}

export function formatMediaMeta(file: LoadedFile): string {
  const dim = file.dimensions;
  const dimText = dim ? `${dim.width} × ${dim.height} · ` : "";
  return `${dimText}${file.classification.mimeType}`;
}

function ImageBody(props: { file: Accessor<LoadedFile> }): JSX.Element {
  const zoom = signal(100);
  const lightBg = signal(false);
  const metaText = computed(() => formatMediaMeta(props.file()));
  const clampZoom = (next: number) => Math.max(25, Math.min(400, next));

  return (
    <View
      testID="preview-image-container"
      class={`flex-1 relative items-center justify-center p-6 transition-colors duration-200 motion-reduce:transition-none ${lightBg() ? "bg-paper" : "bg-background"}`}
    >
      <If when={props.file().blobUrl}>
        {(url) => (
          <View class="items-center justify-center" style={{ width: `${zoom()}%`, height: `${zoom()}%` }}>
            <Image testID="preview-image" src={url()} class="w-full h-full" style={{ objectFit: "contain" }} />
          </View>
        )}
      </If>
      <View class="absolute bottom-4 self-center">
        <ZoomBar
          idPrefix="image"
          zoom={zoom()}
          onZoom={(d) => zoom.update((z) => clampZoom(z + d))}
          onReset={() => zoom.set(100)}
          trailing={
            <IconButton
              testID="image-bg-toggle"
              icon={lightBg() ? "moon" : "sun"}
              label={lightBg() ? "Dark Background" : "Light Background"}
              selected={lightBg()}
              size="sm"
              onPress={() => lightBg.update((v) => !v)}
            />
          }
        >
          <Text class={`${TEXT.caption} text-muted-foreground px-1.5 tabular-nums`}>{metaText()}</Text>
        </ZoomBar>
      </View>
    </View>
  );
}

function VideoBody(props: {
  file: Accessor<LoadedFile>;
}): JSX.Element {
  return (
    <View
      testID="preview-video-container"
      class="flex-1 relative items-center justify-center p-4 bg-media"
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

function AudioBody(props: { file: Accessor<LoadedFile> }): JSX.Element {
  const metaText = computed(() => props.file().classification.mimeType);
  return (
    <View testID="preview-audio-container" class="flex-1 relative items-center justify-center p-8 bg-background">
      <View class="w-[480px] max-w-full p-6 rounded-(--radius-lg) bg-card border border-border items-center gap-4">
        <View class="w-12 h-12 rounded-(--radius) bg-secondary items-center justify-center">
          <Icon name="file-audio" size={20} tone="primary" />
        </View>
        <View class="items-center gap-1">
          <Text class={`${TEXT.headline} text-foreground`}>{props.file().name}</Text>
          <Text class={`${TEXT.footnote} text-muted-foreground`}>{metaText()}</Text>
        </View>
        <View class="w-full h-28 rounded-(--radius) bg-secondary overflow-hidden">
          <Video testID="preview-audio" src={props.file().path} controls class="w-full h-28" />
        </View>
      </View>
    </View>
  );
}

function PreviewBody(props: {
  file: Accessor<LoadedFile>;
  root: Accessor<string>;
  diffLayout: Signal<DiffLayout>;
  search: Accessor<EditorSearch | undefined>;
  findShown: Accessor<boolean>;
  theme: Accessor<EditorTheme>;
  paneProps: PreviewPaneProps;
  onEditorFocusChange: (focused: boolean) => void;
  onEditorReady: (ref: EditorRef | null) => void;
  onSearchChange: (result: EditorSearchResult) => void;
  onFindWithSelection: (query: string) => void;
}): JSX.Element {
  const activeView = computed(() => getActiveView(props.file()));
  const markdownMounted = signal(false);
  effect(() => {
    if (activeView() === "markdown") markdownMounted.set(true);
  });
  const fontStyle = computed(() => ({
    fontFamily: props.paneProps.fontFamily?.() || undefined,
    fontSize: props.paneProps.fontSize?.() ?? 13,
  }));

  return (
    <View class="flex-1 bg-background">
      <If when={activeView() === "diff"}>
        <DiffBody
          file={props.file}
          diffLayout={props.diffLayout}
          fontStyle={fontStyle}
          theme={props.theme}
        />
      </If>
      <If when={activeView() === "quicklook"}>
        <QuickLookBody file={props.file} />
      </If>
      <If when={activeView() === "table"}>
        <Each of={[props.file().path]} key={(p) => p}>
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
          fontFamily={fontStyle().fontFamily}
          fontSize={fontStyle().fontSize}
          lineHeight={Math.round(fontStyle().fontSize * 1.65)}
          styles={buildEditorThemeStyles(props.theme())}
          classes={{ line: "whitespace-nowrap" }}
          class="flex-1 bg-background"
        />
      </If>
      {/* The markdown preview WebView stays mounted once first shown: hiding
          it (display: none) preserves the page, scroll and loaded runtime. */}
      <View
        style={{
          display: activeView() === "markdown" ? "flex" : "none",
          flex: 1,
          flexDirection: "column",
        }}
      >
        <If when={markdownMounted()}>
          <MarkdownPreview
            file={props.file}
            theme={props.theme}
            fontStyle={fontStyle}
            onOpenRelativeLink={props.paneProps.onOpenRelativeLink}
          />
        </If>
      </View>
      <If when={activeView() === "mermaid"}>
        <Scroll
          testID="preview-mermaid"
          class="flex-1 bg-background"
          contentClass="p-6"
        >
          <MermaidDiagramBlock
            code={() => props.file().text}
            fontStyle={fontStyle}
            theme={props.theme}
          />
        </Scroll>
      </If>
      <If when={activeView() === "html"}>
        <WebView
          testID="preview-webview"
          html={withPreviewCsp(props.file().text)}
          javaScriptEnabled={false}
          class="flex-1"
        />
      </If>
      <If when={activeView() === "image"}>
        <ImageBody file={props.file} />
      </If>
      <If when={activeView() === "video"}>
        <VideoBody file={props.file} />
      </If>
      <If when={activeView() === "audio"}>
        <AudioBody file={props.file} />
      </If>
      <If when={activeView() === "editor"}>
        <EditorBody
          file={props.file}
          search={props.search}
          findShown={props.findShown}
          fontStyle={fontStyle}
          theme={props.theme}
          onTextChange={(val) => props.paneProps.onTextChange(props.file().path, val)}
          onCursorChange={props.paneProps.onCursorChange}
          reveal={props.paneProps.reveal}
          onRevealed={props.paneProps.onRevealed}
          onFocusChange={props.onEditorFocusChange}
          onEditorReady={props.onEditorReady}
          onSearchChange={props.onSearchChange}
          onFindWithSelection={props.onFindWithSelection}
        />
      </If>
    </View>
  );
}

interface FindPaneState {
  findOpen: Signal<boolean>;
  replaceOpen: Signal<boolean>;
  findQuery: Signal<string>;
  replaceText: Signal<string>;
  findOptions: Signal<FindOptions>;
  searchResult: Signal<EditorSearchResult>;
  canReplace: Accessor<boolean>;
  findShown: Accessor<boolean>;
  replaceShown: Accessor<boolean>;
  searchParam: Accessor<EditorSearch | undefined>;
  status: Accessor<FindStatus>;
}

interface FindInputRefs {
  find: () => InputRef | null;
  replace: () => InputRef | null;
}

function isEditorFindShown(open: boolean, file: LoadedFile | undefined): boolean {
  return open && !!file && getActiveView(file) === "editor";
}

function computeFindStatus(
  query: string,
  search: EditorSearch | undefined,
  result: EditorSearchResult
): FindStatus {
  return describeFindStatus(query, search ? result : EMPTY_SEARCH_RESULT);
}

function createFindPaneState(file: Accessor<LoadedFile | undefined>): FindPaneState {
  const findOpen = signal(false);
  const replaceOpen = signal(false);
  const findQuery = signal("");
  const replaceText = signal("");
  const findOptions = signal<FindOptions>(DEFAULT_FIND_OPTIONS);
  const searchResult = signal<EditorSearchResult>(EMPTY_SEARCH_RESULT);
  const canReplace = computed(() => canReplaceInFile(file()));
  const findShown = computed(() => isEditorFindShown(findOpen(), file()));
  const replaceShown = computed(() => findShown() && replaceOpen() && canReplace());
  const searchParam = computed(() => (findShown() ? toEditorSearch(findQuery(), findOptions()) : undefined));
  const status = computed(() => computeFindStatus(findQuery(), searchParam(), searchResult()));
  effect(() => {
    if (!searchParam()) searchResult.set(EMPTY_SEARCH_RESULT);
  });
  return {
    findOpen,
    replaceOpen,
    findQuery,
    replaceText,
    findOptions,
    searchResult,
    canReplace,
    findShown,
    replaceShown,
    searchParam,
    status,
  };
}

function stepEditorMatch(editor: EditorRef | null, find: FindPaneState, dir: "next" | "prev"): void {
  if (!find.findShown() || !find.status().hasMatches) return;
  editor?.run(dir === "next" ? "findNext" : "findPrevious");
}

function toggleReplaceRow(find: FindPaneState, refs: FindInputRefs): void {
  if (!find.canReplace()) return;
  const next = !find.replaceOpen();
  find.replaceOpen.set(next);
  setTimeout(() => (next ? refs.replace() : refs.find())?.focus(), 0);
}

function replaceSingleMatch(editor: EditorRef | null, find: FindPaneState): void {
  if (!find.replaceShown() || !find.status().hasMatches || !editor) return;
  if (shouldAdvanceBeforeReplace(find.searchResult())) editor.run("findNext");
  editor.replace(find.replaceText());
}

function replaceEveryMatch(editor: EditorRef | null, find: FindPaneState): void {
  if (!find.replaceShown() || !find.status().hasMatches || !editor) return;
  void editor.replaceAll(find.replaceText());
}

function applyFindRequest(
  find: FindPaneState,
  req: FindRequest,
  file: Accessor<LoadedFile | undefined>,
  refs: FindInputRefs
): void {
  const cur = untracked(file);
  if (!cur || getActiveView(cur) !== "editor") return;
  const showReplace = req.mode === "replace" && untracked(find.canReplace);
  const alreadyShown = untracked(find.findShown);
  const focusReplace = showReplace && (alreadyShown || untracked(find.findQuery).length > 0);
  find.replaceOpen.set(showReplace);
  find.findOpen.set(true);
  setTimeout(() => (focusReplace ? refs.replace() : refs.find())?.focus(), 0);
}

function watchFindRequests(
  findRequest: Accessor<FindRequest | null> | undefined,
  find: FindPaneState,
  file: Accessor<LoadedFile | undefined>,
  refs: FindInputRefs
): void {
  let lastFindSeq = findRequest?.()?.seq ?? 0;
  effect(() => {
    const req = findRequest?.();
    if (!req || req.seq === lastFindSeq) return;
    lastFindSeq = req.seq;
    applyFindRequest(find, req, file, refs);
  });
}

function handleReplaceShortcut(find: FindPaneState, editorFocused: Accessor<boolean>, refs: FindInputRefs): void {
  if (!find.findShown()) {
    if (!editorFocused()) return;
    find.replaceOpen.set(find.canReplace());
    find.findOpen.set(true);
    return;
  }
  if (!find.canReplace()) refs.find()?.focus();
  else toggleReplaceRow(find, refs);
}

function bindPreviewFindShortcuts(find: FindPaneState, editorFocused: Accessor<boolean>, refs: FindInputRefs): void {
  // ⌘F opens the bar only from the focused editor (not from the terminal or a
  // preview), and closes it wherever it shows.
  cleanup(
    keymap.bind({
      "mod+f": () => {
        if (find.findShown()) find.findOpen.set(false);
        else if (editorFocused()) find.findOpen.set(true);
      },
      "mod+alt+f": () => handleReplaceShortcut(find, editorFocused, refs),
    })
  );
}

function openFindWithSelection(find: FindPaneState, refs: FindInputRefs, query: string): void {
  if (!query) return;
  find.findQuery.set(query);
  find.findOpen.set(true);
  setTimeout(() => refs.find()?.focus(), 0);
}

export function PreviewPane(props: PreviewPaneProps): JSX.Element {
  const find = createFindPaneState(props.file);
  const editorFocused = signal(false);
  const diffLayout = signal<DiffLayout>("split");
  let editorRef: EditorRef | null = null;
  let findInputRef: InputRef | null = null;
  let replaceInputRef: InputRef | null = null;
  const refs: FindInputRefs = { find: () => findInputRef, replace: () => replaceInputRef };
  const activeTheme = computed(() => props.theme?.() ?? EDITOR_THEMES[0]);

  watchFindRequests(props.findRequest, find, props.file, refs);
  bindPreviewFindShortcuts(find, editorFocused, refs);

  return (
    <View class="flex-1 bg-background">
      <MermaidRendererHost />
      <If when={props.file()}>
        {(currentFile) => (
          <View class="flex-1">
            <If when={find.findShown()}>
              <FindBar
                findOpen={find.findOpen}
                findQuery={find.findQuery}
                replaceText={find.replaceText}
                findOptions={find.findOptions}
                replaceShown={find.replaceShown}
                canReplace={find.canReplace}
                status={find.status}
                onFindInputRef={(ref) => (findInputRef = ref)}
                onReplaceInputRef={(ref) => (replaceInputRef = ref)}
                onStep={(dir) => stepEditorMatch(editorRef, find, dir)}
                onToggleReplace={() => toggleReplaceRow(find, refs)}
                onReplaceOne={() => replaceSingleMatch(editorRef, find)}
                onReplaceAll={() => replaceEveryMatch(editorRef, find)}
              />
            </If>
            <PreviewBody
              file={currentFile}
              root={props.workspaceRoot}
              diffLayout={diffLayout}
              search={find.searchParam}
              findShown={find.findShown}
              theme={activeTheme}
              paneProps={props}
              onEditorFocusChange={(focused) => editorFocused.set(focused)}
              onEditorReady={(ref) => (editorRef = ref)}
              onSearchChange={(result) => find.searchResult.set(result)}
              onFindWithSelection={(query) => openFindWithSelection(find, refs, query)}
            />
          </View>
        )}
      </If>
    </View>
  );
}
