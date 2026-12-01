import type { EditorDecoration, EditorStyles, EditorToken } from "nsh/base";

export interface SyntaxPalette {
  keyword: string;
  string: string;
  number: string;
  comment: string;
  property: string;
  type: string;
  function: string;
  constant: string;
  operator: string;
  tag: string;
}

export interface ThemeUiColors {
  background: string;
  sidebar: string;
  card: string;
  border: string;
  foreground: string;
  mutedForeground: string;
  accent: string;
  gutter: string;
  activeLine: string;
  selection: string;
  /** The status bar's plane and text; without them it takes `sidebar` and `mutedForeground`. */
  statusBar?: string;
  statusBarForeground?: string;
  /** The toolbar, tab bar and status bar plane; without it `sidebar`. */
  chrome?: string;
  /** The sidebar is the system's material (macOS): its own fill stays clear over it. */
  sidebarMaterial?: boolean;
  /** Errors and destructive actions; without it the appearance's system red. */
  destructive?: string;
}

export interface SyntaxClasses {
  keyword: string;
  string: string;
  number: string;
  comment: string;
  property: string;
  type: string;
  function: string;
  constant: string;
  operator: string;
  tag: string;
}

export interface EditorTheme {
  id: string;
  name: string;
  appearance: "dark" | "light";
  ui: ThemeUiColors;
  syntax: SyntaxPalette;
  syntaxClasses: SyntaxClasses;
}

/** A font family's short display name: Nerd Font patch suffixes dropped. */
export function fontDisplayName(family: string): string {
  const name = family.replace(/\s+Nerd Font(?:\s+(?:Mono|Propo))?$/i, "").trim();
  return name || "Mono";
}

/** The theme that follows the system's appearance: `macos-light` or `macos-dark`. */
export const SYSTEM_THEME_ID = "macos";
export const DEFAULT_THEME_ID = SYSTEM_THEME_ID;

/**
 * The syntax classes of every theme: token classes (`text-syntax-keyword`),
 * whose colors come from the theme shown (src/ui/theme.ts), so a decoration
 * computed under one theme reads right under another.
 */
const SYNTAX_CLASSES: SyntaxClasses = {
  keyword: "text-syntax-keyword font-semibold",
  string: "text-syntax-string",
  number: "text-syntax-number",
  comment: "text-syntax-comment italic",
  property: "text-syntax-property",
  type: "text-syntax-type font-semibold",
  function: "text-syntax-function",
  constant: "text-syntax-constant",
  operator: "text-syntax-operator",
  tag: "text-syntax-tag",
};

// DESIGN.md「界面设计语言（macOS）」: the system's palette (labelColor,
// textBackgroundColor, separatorColor, controlAccentColor's blue) and
// Xcode's Default syntax colors.
const MACOS_LIGHT: EditorTheme = {
  id: "macos-light",
  name: "macOS Light",
  appearance: "light",
  ui: {
    background: "#ffffff",
    sidebar: "#e9e9eb",
    chrome: "#ececec",
    card: "#ffffff",
    border: "#d9d9db",
    foreground: "#1d1d1f",
    mutedForeground: "#6b6b70",
    accent: "#007aff",
    gutter: "#ffffff",
    activeLine: "#f3f6fb",
    selection: "#b3d7ff",
    statusBar: "#ececec",
    statusBarForeground: "#6b6b70",
    sidebarMaterial: true,
    destructive: "#d70015",
  },
  syntax: {
    keyword: "#9b2393",
    string: "#c41a16",
    number: "#1c00cf",
    comment: "#5d6c79",
    property: "#326d74",
    type: "#0b4f79",
    function: "#0f68a0",
    constant: "#6c36a9",
    operator: "#1d1d1f",
    tag: "#9b2393",
  },
  syntaxClasses: SYNTAX_CLASSES,
};

const MACOS_DARK: EditorTheme = {
  id: "macos-dark",
  name: "macOS Dark",
  appearance: "dark",
  ui: {
    background: "#1e1e1e",
    sidebar: "#2a2a2c",
    chrome: "#2b2b2b",
    card: "#2c2c2e",
    border: "#3a3a3c",
    foreground: "#e5e5e7",
    mutedForeground: "#98989d",
    accent: "#0a84ff",
    gutter: "#1e1e1e",
    activeLine: "#252830",
    selection: "#3f638b",
    statusBar: "#2b2b2b",
    statusBarForeground: "#98989d",
    sidebarMaterial: true,
    destructive: "#ff453a",
  },
  syntax: {
    keyword: "#fc5fa3",
    string: "#fc6a5d",
    number: "#d0bf69",
    comment: "#7f8c98",
    property: "#67b7a4",
    type: "#5dd8ff",
    function: "#67b7a4",
    constant: "#a167e6",
    operator: "#e5e5e7",
    tag: "#fc5fa3",
  },
  syntaxClasses: SYNTAX_CLASSES,
};

/** The two appearances of the `macos` theme. */
export const MACOS_THEMES = { light: MACOS_LIGHT, dark: MACOS_DARK } as const;

/** A theme the user can pick: the system one, then the fixed ones. */
export interface ThemeChoice {
  id: string;
  name: string;
  /** What its swatch shows in each appearance. */
  preview: { light: EditorTheme; dark: EditorTheme };
}

export const EDITOR_THEMES: readonly EditorTheme[] = [
  // DESIGN.md「界面设计语言（macOS）」: paper, ink, one signal red, stone.
  {
    id: "industrial-paper",
    name: "Industrial Paper",
    appearance: "light",
    ui: {
      background: "#efebe3",
      sidebar: "#e5e0d5",
      card: "#f7f4ee",
      border: "#cfc8bb",
      foreground: "#141414",
      mutedForeground: "#6d685f",
      accent: "#d7381e",
      gutter: "#efebe3",
      activeLine: "#e7e2d8",
      selection: "#d7381e2e",
      statusBar: "#141414",
      statusBarForeground: "#d9d3c7",
    },
    syntax: {
      keyword: "#c62d14",
      string: "#4d5e2e",
      number: "#b45309",
      comment: "#8c8578",
      property: "#2f4b63",
      type: "#141414",
      function: "#141414",
      constant: "#c62d14",
      operator: "#6d685f",
      tag: "#c62d14",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "industrial-carbon",
    name: "Industrial Carbon",
    appearance: "dark",
    ui: {
      background: "#161514",
      sidebar: "#1d1c1a",
      card: "#232220",
      border: "#33312d",
      foreground: "#ede8de",
      mutedForeground: "#8f897e",
      accent: "#e8462b",
      gutter: "#161514",
      activeLine: "#1e1d1b",
      selection: "#e8462b33",
      statusBar: "#0e0e0d",
      statusBarForeground: "#a39c90",
    },
    syntax: {
      keyword: "#f06a4f",
      string: "#b5c28f",
      number: "#e0a96d",
      comment: "#6f6a61",
      property: "#9fb4c7",
      type: "#ede8de",
      function: "#ede8de",
      constant: "#f06a4f",
      operator: "#8f897e",
      tag: "#f06a4f",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "kanagawa-dragon",
    name: "Kanagawa Dragon",
    appearance: "dark",
    ui: {
      background: "#181616",
      sidebar: "#121111",
      card: "#201d1d",
      border: "#2d2a2a",
      foreground: "#c5c9c5",
      mutedForeground: "#737c73",
      accent: "#8ba4b0",
      gutter: "#151313",
      activeLine: "#221f1f",
      selection: "#2d4f6780",
    },
    syntax: {
      keyword: "#c4746e",
      string: "#8a9a7b",
      number: "#a292a3",
      comment: "#737c73",
      property: "#7aa89f",
      type: "#e6c384",
      function: "#8ba4b0",
      constant: "#b6927b",
      operator: "#c4b28a",
      tag: "#e46876",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    appearance: "dark",
    ui: {
      background: "#1a1b26",
      sidebar: "#16161e",
      card: "#24283b",
      border: "#292e42",
      foreground: "#c0caf5",
      mutedForeground: "#565f89",
      accent: "#7aa2f7",
      gutter: "#171822",
      activeLine: "#222436",
      selection: "#33467c88",
    },
    syntax: {
      keyword: "#bb9af7",
      string: "#9ece6a",
      number: "#ff9e64",
      comment: "#565f89",
      property: "#7dcfff",
      type: "#2ac3de",
      function: "#7aa2f7",
      constant: "#ff9e64",
      operator: "#89ddff",
      tag: "#f7768e",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    appearance: "dark",
    ui: {
      background: "#1e1e2e",
      sidebar: "#181825",
      card: "#262639",
      border: "#313244",
      foreground: "#cdd6f4",
      mutedForeground: "#6c7086",
      accent: "#cba6f7",
      gutter: "#1a1a29",
      activeLine: "#27273a",
      selection: "#45475a88",
    },
    syntax: {
      keyword: "#cba6f7",
      string: "#a6e3a1",
      number: "#fab387",
      comment: "#6c7086",
      property: "#89dceb",
      type: "#f9e2af",
      function: "#89b4fa",
      constant: "#f5c2e7",
      operator: "#94e2d5",
      tag: "#f38ba8",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "one-dark",
    name: "One Dark Pro",
    appearance: "dark",
    ui: {
      background: "#282c34",
      sidebar: "#21252b",
      card: "#2c313a",
      border: "#343942",
      foreground: "#abb2bf",
      mutedForeground: "#5c6370",
      accent: "#61afef",
      gutter: "#242830",
      activeLine: "#2c313c",
      selection: "#3e445199",
    },
    syntax: {
      keyword: "#c678dd",
      string: "#98c379",
      number: "#d19a66",
      comment: "#5c6370",
      property: "#e06c75",
      type: "#e5c07b",
      function: "#61afef",
      constant: "#d19a66",
      operator: "#56b6c2",
      tag: "#e06c75",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    appearance: "dark",
    ui: {
      background: "#191724",
      sidebar: "#1f1d2e",
      card: "#26233a",
      border: "#2e2b44",
      foreground: "#e0def4",
      mutedForeground: "#6e6a86",
      accent: "#c4a7e7",
      gutter: "#171521",
      activeLine: "#232034",
      selection: "#403d5288",
    },
    syntax: {
      keyword: "#31748f",
      string: "#f6c177",
      number: "#ebbcba",
      comment: "#6e6a86",
      property: "#9ccfd8",
      type: "#f6c177",
      function: "#c4a7e7",
      constant: "#ebbcba",
      operator: "#908caa",
      tag: "#eb6f92",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
  {
    id: "github-light",
    name: "GitHub Light",
    appearance: "light",
    ui: {
      background: "#ffffff",
      sidebar: "#f6f8fa",
      card: "#f0f3f6",
      border: "#d0d7de",
      foreground: "#1f2328",
      mutedForeground: "#656d76",
      accent: "#0969da",
      gutter: "#f6f8fa",
      activeLine: "#f0f4f8",
      selection: "#0969da28",
    },
    syntax: {
      keyword: "#cf222e",
      string: "#0a3069",
      number: "#0550ae",
      comment: "#6e7781",
      property: "#116329",
      type: "#953800",
      function: "#8250df",
      constant: "#0550ae",
      operator: "#cf222e",
      tag: "#116329",
    },
    syntaxClasses: SYNTAX_CLASSES,
  },
];

/** The themes the user picks from: `macOS` (follows the system) first. */
export const THEME_CHOICES: readonly ThemeChoice[] = [
  { id: SYSTEM_THEME_ID, name: "macOS", preview: MACOS_THEMES },
  ...EDITOR_THEMES.map((t) => ({ id: t.id, name: t.name, preview: { light: t, dark: t } })),
];

/** Whether `id` names a theme Aed has (the system one included). */
export function isKnownThemeId(id: string): boolean {
  return THEME_CHOICES.some((c) => c.id === id);
}

/**
 * The colors `id` shows in `scheme`: the system theme's light or dark half,
 * else the fixed theme (its own appearance whatever `scheme` says), else the
 * system theme for an id Aed does not know.
 */
export function getThemeById(id: string | null | undefined, scheme: "light" | "dark" = "light"): EditorTheme {
  const fixed = EDITOR_THEMES.find((t) => t.id === id?.trim().toLowerCase());
  return fixed ?? MACOS_THEMES[scheme];
}

export function buildEditorThemeStyles(theme: EditorTheme): EditorStyles {
  return {
    gutter: {
      backgroundColor: theme.ui.gutter,
    },
    lineNumber: {
      color: theme.ui.mutedForeground,
    },
    activeLineNumber: {
      color: theme.ui.foreground,
      fontWeight: "bold",
    },
    content: {
      backgroundColor: theme.ui.background,
    },
    activeLine: {
      backgroundColor: theme.ui.activeLine,
    },
    selection: {
      backgroundColor: theme.ui.selection,
    },
    searchMatch: {
      backgroundColor: theme.appearance === "dark" ? "#ffd60a38" : "#ffcc0047",
    },
    currentSearchMatch: {
      backgroundColor: theme.appearance === "dark" ? "#ff9f0a73" : "#ff950080",
    },
    caret: {
      backgroundColor: theme.ui.accent,
    },
    indentGuide: {
      backgroundColor: theme.ui.border,
    },
  };
}

const CODE_KEYWORDS = new Set([
  "import", "export", "from", "default", "as", "const", "let", "var",
  "function", "return", "if", "else", "for", "while", "do", "switch",
  "case", "break", "continue", "try", "catch", "finally", "throw",
  "new", "typeof", "instanceof", "in", "of", "void", "delete",
  "async", "await", "yield", "class", "extends", "implements",
  "interface", "type", "enum", "namespace", "module", "declare",
  "public", "private", "protected", "readonly", "static", "abstract",
  "fn", "pub", "mod", "use", "crate", "super", "struct", "impl",
  "trait", "where", "match", "mut", "ref", "move", "unsafe", "extern",
  "def", "elif", "except", "lambda", "pass", "raise", "with", "global",
  "nonlocal", "assert", "del", "package", "func", "chan", "defer",
  "go", "select", "fallthrough", "range", "map", "local", "then",
  "end", "elseif", "repeat", "until", "select", "from", "where",
  "insert", "into", "values", "update", "set", "join", "left",
  "right", "inner", "outer", "on", "group", "by", "order", "limit",
  "create", "table", "drop", "alter", "index", "view", "and", "or", "not",
]);

const CODE_CONSTANTS = new Set([
  "true", "false", "null", "undefined", "NaN", "Infinity",
  "True", "False", "None", "self", "this", "super", "nil", "iota",
]);

const CODE_TYPES = new Set([
  "string", "number", "boolean", "any", "unknown", "never", "object",
  "symbol", "bigint", "int", "float", "double", "char", "bool",
  "u8", "u16", "u32", "u64", "u128", "usize", "i8", "i16", "i32", "i64", "i128", "isize",
  "f32", "f64", "str", "String", "Vec", "Option", "Result", "Box", "Arc", "Rc",
  "Promise", "Record", "Array", "Map", "Set", "Readonly", "Partial",
  "Signal", "Accessor", "JSX", "Element",
]);

const MAX_DECORATED_LINES = 600;
const MAX_DECORATIONS = 4000;

function makeDeco(
  line: number,
  startCol: number,
  endCol: number,
  colorOrClass: string,
  token: EditorToken,
  extra?: { italic?: boolean; bold?: boolean }
): EditorDecoration {
  const deco: EditorDecoration = {
    range: {
      start: { line, column: startCol },
      end: { line, column: endCol },
    },
    token,
  };
  if (colorOrClass.startsWith("text-")) {
    const classParts = [colorOrClass];
    if (extra?.italic && !colorOrClass.includes("italic")) classParts.push("italic");
    if (extra?.bold && !colorOrClass.includes("font-")) classParts.push("font-semibold");
    deco.class = classParts.join(" ");
  }
  return deco;
}

function pushRegexMatches(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  regex: RegExp,
  color: string,
  token: EditorToken,
  extra?: { italic?: boolean; bold?: boolean; group?: number }
): void {
  regex.lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(lineText);
  while (match !== null && out.length < MAX_DECORATIONS) {
    const grp = extra?.group ?? 0;
    const text = match[grp];
    if (text && text.length > 0) {
      const offsetInMatch = grp > 0 ? match[0].indexOf(text) : 0;
      const start = match.index + Math.max(0, offsetInMatch);
      out.push(makeDeco(lineIdx, start, start + text.length, color, token, extra));
    }
    if (match[0].length === 0) regex.lastIndex += 1;
    match = regex.exec(lineText);
  }
}

const JSON_STRING_REGEX = /("(?:[^"\\]|\\.)*")(\s*:)?/g;
const JSON_NUMBER_REGEX = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const JSON_CONST_REGEX = /\b(?:true|false|null)\b/g;
const CONFIG_KEY_REGEX = /^(\s*[\w.-]+)\s*[:=]/g;
const CONFIG_STRING_REGEX = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;
const CONFIG_NUMBER_REGEX = /\b-?\d+(?:\.\d+)?\b/g;
const CONFIG_CONST_REGEX = /\b(?:true|false|null|yes|no|on|off)\b/gi;
const MD_HEADING_REGEX = /^\s*#{1,6}\s/;
const MD_FENCE_REGEX = /^\s*```/;
const MD_INLINE_CODE_REGEX = /`[^`]+`/g;
const MD_LINK_REGEX = /\[([^\]]+)\]\(([^)]+)\)/g;
const MD_BOLD_REGEX = /\*\*[^*]+\*\*/g;
const SUBTITLE_INDEX_REGEX = /^\d+\s*$/;
const CODE_PASCAL_REGEX = /^[A-Z][A-Za-z0-9_]*$/;
const CODE_TOKEN_HASH_REGEX = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\/\/.*|#.*)/g;
const CODE_TOKEN_SLASH_REGEX = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\/\/.*)/g;
const CODE_TAG_REGEX = /<\/?[A-Za-z][A-Za-z0-9._-]*/g;
const CODE_NUMBER_REGEX = /\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b/gi;
const CODE_WORD_REGEX = /\b[A-Za-z_$][A-Za-z0-9_$]*\b/g;

function decorateJsonLine(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  palette: SyntaxPalette
): void {
  JSON_STRING_REGEX.lastIndex = 0;
  const maskedLine = lineText.replace(
    JSON_STRING_REGEX,
    (full, quoted: string, colon: string | undefined, offset: number) => {
      if (out.length < MAX_DECORATIONS) {
        const isKey = Boolean(colon);
        out.push(
          makeDeco(
            lineIdx,
            offset,
            offset + quoted.length,
            isKey ? palette.property : palette.string,
            isKey ? "built" : "string"
          )
        );
      }
      return " ".repeat(full.length);
    }
  );
  pushRegexMatches(
    out,
    lineIdx,
    maskedLine,
    JSON_NUMBER_REGEX,
    palette.number,
    "number"
  );
  pushRegexMatches(
    out,
    lineIdx,
    maskedLine,
    JSON_CONST_REGEX,
    palette.constant,
    "built",
    { bold: true }
  );
}

function decorateConfigLine(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  palette: SyntaxPalette
): void {
  const trimmed = lineText.trimStart();
  const indent = lineText.length - trimmed.length;
  if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
    out.push(makeDeco(lineIdx, indent, lineText.length, palette.comment, "comment", { italic: true }));
    return;
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    out.push(makeDeco(lineIdx, indent, lineText.length, palette.tag, "title", { bold: true }));
    return;
  }
  pushRegexMatches(out, lineIdx, lineText, CONFIG_KEY_REGEX, palette.property, "attr", {
    group: 1,
  });
  pushRegexMatches(out, lineIdx, lineText, CONFIG_STRING_REGEX, palette.string, "string");
  pushRegexMatches(out, lineIdx, lineText, CONFIG_NUMBER_REGEX, palette.number, "number");
  pushRegexMatches(out, lineIdx, lineText, CONFIG_CONST_REGEX, palette.constant, "built");
}

function decorateMarkdownLine(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  palette: SyntaxPalette
): void {
  if (MD_HEADING_REGEX.test(lineText)) {
    out.push(makeDeco(lineIdx, 0, lineText.length, palette.keyword, "title", { bold: true }));
    return;
  }
  if (MD_FENCE_REGEX.test(lineText)) {
    out.push(makeDeco(lineIdx, 0, lineText.length, palette.property, "keyword"));
    return;
  }
  pushRegexMatches(out, lineIdx, lineText, MD_INLINE_CODE_REGEX, palette.string, "string");
  pushRegexMatches(out, lineIdx, lineText, MD_LINK_REGEX, palette.function, "attr");
  pushRegexMatches(out, lineIdx, lineText, MD_BOLD_REGEX, palette.type, "title", { bold: true });
}

function decorateSubtitleLine(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  palette: SyntaxPalette
): void {
  if (SUBTITLE_INDEX_REGEX.test(lineText)) {
    out.push(makeDeco(lineIdx, 0, lineText.length, palette.number, "number", { bold: true }));
    return;
  }
  if (lineText.includes("-->")) {
    out.push(makeDeco(lineIdx, 0, lineText.length, palette.property, "attr"));
  }
}

function classifyCodeIdentifier(
  word: string,
  lineText: string,
  endCol: number,
  palette: SyntaxPalette
): { color: string; token: EditorToken; bold?: boolean } | null {
  const after = lineText.slice(endCol).trimStart();
  if (after[0] === ":" && after[1] !== ":") {
    return { color: palette.property, token: "attr" };
  }
  if (CODE_KEYWORDS.has(word)) {
    return { color: palette.keyword, token: "keyword" };
  }
  if (CODE_CONSTANTS.has(word)) {
    return { color: palette.constant, token: "built" };
  }
  if (CODE_TYPES.has(word) || CODE_PASCAL_REGEX.test(word)) {
    return { color: palette.type, token: "built" };
  }
  if (lineText[endCol] === "(") {
    return { color: palette.function, token: "title" };
  }
  return null;
}

const HASH_COMMENT_LANGS = new Set([
  "python",
  "bash",
  "ruby",
  "dockerfile",
  "makefile",
  "perl",
  "r",
]);

function extractStringsAndComments(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  language: string,
  palette: SyntaxPalette
): string {
  const tokenRegex = HASH_COMMENT_LANGS.has(language)
    ? CODE_TOKEN_HASH_REGEX
    : CODE_TOKEN_SLASH_REGEX;
  tokenRegex.lastIndex = 0;

  return lineText.replace(
    tokenRegex,
    (full, strToken: string | undefined, commentToken: string | undefined, offset: number) => {
      if (out.length < MAX_DECORATIONS) {
        if (strToken) {
          out.push(makeDeco(lineIdx, offset, offset + full.length, palette.string, "string"));
        } else if (commentToken) {
          out.push(
            makeDeco(lineIdx, offset, offset + full.length, palette.comment, "comment", {
              italic: true,
            })
          );
        }
      }
      return " ".repeat(full.length);
    }
  );
}

function decorateCodeLine(
  out: EditorDecoration[],
  lineIdx: number,
  lineText: string,
  language: string,
  palette: SyntaxPalette
): void {
  const maskedCode = extractStringsAndComments(out, lineIdx, lineText, language, palette);

  // JSX / HTML / XML tags
  pushRegexMatches(
    out,
    lineIdx,
    maskedCode,
    CODE_TAG_REGEX,
    palette.tag,
    "keyword"
  );

  // Numbers
  pushRegexMatches(
    out,
    lineIdx,
    maskedCode,
    CODE_NUMBER_REGEX,
    palette.number,
    "number"
  );

  // Identifiers (properties, keywords, types, constants, functions)
  CODE_WORD_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = CODE_WORD_REGEX.exec(maskedCode);
  while (match !== null && out.length < MAX_DECORATIONS) {
    const word = match[0];
    const endCol = match.index + word.length;
    const hit = classifyCodeIdentifier(word, maskedCode, endCol, palette);
    if (hit) {
      out.push(makeDeco(lineIdx, match.index, endCol, hit.color, hit.token, { bold: hit.bold }));
    }
    match = CODE_WORD_REGEX.exec(maskedCode);
  }
}

type LineDecorator = (
  out: EditorDecoration[],
  lineIdx: number,
  line: string,
  palette: SyntaxPalette
) => void;

const SPECIAL_LINE_DECORATORS: Record<string, LineDecorator> = {
  json: decorateJsonLine,
  jsonl: decorateJsonLine,
  yaml: decorateConfigLine,
  toml: decorateConfigLine,
  ini: decorateConfigLine,
  dotenv: decorateConfigLine,
  gitignore: decorateConfigLine,
  markdown: decorateMarkdownLine,
  srt: decorateSubtitleLine,
  vtt: decorateSubtitleLine,
};

const MAX_DECORATION_CACHE_ENTRIES = 48;
const MAX_CACHEABLE_TEXT_LEN = 200_000;
const SYNTAX_DECORATION_CACHE = new Map<string, EditorDecoration[]>();

function getCachedSyntaxDecorations(key: string): EditorDecoration[] | undefined {
  const hit = SYNTAX_DECORATION_CACHE.get(key);
  if (!hit) return undefined;
  SYNTAX_DECORATION_CACHE.delete(key);
  SYNTAX_DECORATION_CACHE.set(key, hit);
  return hit;
}

function setCachedSyntaxDecorations(key: string, value: EditorDecoration[]): void {
  if (SYNTAX_DECORATION_CACHE.size >= MAX_DECORATION_CACHE_ENTRIES) {
    const oldestKey = SYNTAX_DECORATION_CACHE.keys().next().value;
    if (oldestKey !== undefined) SYNTAX_DECORATION_CACHE.delete(oldestKey);
  }
  SYNTAX_DECORATION_CACHE.set(key, value);
}

function decorateBoundedLines(
  text: string,
  lang: string,
  palette: SyntaxPalette
): EditorDecoration[] {
  const special = SPECIAL_LINE_DECORATORS[lang];
  const decorateLine: LineDecorator =
    special ?? ((acc, idx, line, pal) => decorateCodeLine(acc, idx, line, lang, pal));
  const out: EditorDecoration[] = [];
  let pos = 0;
  let lineIdx = 0;

  while (lineIdx < MAX_DECORATED_LINES && out.length < MAX_DECORATIONS) {
    const nl = text.indexOf("\n", pos);
    const end = nl < 0 ? text.length : nl;
    const rawLine = text.slice(pos, end).replace(/\r$/, "");
    if (rawLine.length > 0 && rawLine.length <= 1000) {
      decorateLine(out, lineIdx, rawLine, palette);
    }
    if (nl < 0) break;
    pos = nl + 1;
    lineIdx += 1;
  }
  return out;
}

export function computeSyntaxDecorations(
  text: string,
  language: string,
  palette: SyntaxPalette
): EditorDecoration[] {
  if (!text || language === "plaintext") return [];
  const lang = language.toLowerCase();
  if (text.length > MAX_CACHEABLE_TEXT_LEN) {
    return decorateBoundedLines(text, lang, palette);
  }
  const cacheKey = `${lang}\0${palette.keyword}\0${palette.string}\0${text}`;
  const cached = getCachedSyntaxDecorations(cacheKey);
  if (cached) return cached;

  const out = decorateBoundedLines(text, lang, palette);
  setCachedSyntaxDecorations(cacheKey, out);
  return out;
}
