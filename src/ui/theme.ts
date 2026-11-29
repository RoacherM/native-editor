// Aed's design tokens (DESIGN.md「界面设计语言（macOS）」): every color the
// interface draws is one of these roles, made from the theme picked
// (src/themes.ts) and handed to NSH with `setTheme`, so classes such as
// `bg-chrome` or `text-muted-foreground` follow a theme change at once.
// Raw colors live only here and in src/themes.ts.
import type { Theme } from "nsh";
import { EDITOR_THEMES, MACOS_THEMES, SYSTEM_THEME_ID, type EditorTheme } from "../themes";

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

function toHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/** `color` at `opacity` (0–1), as `#rrggbbaa`. */
export function withAlpha(color: string, opacity: number): string {
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255);
  return `${toHex(parseHex(color))}${a.toString(16).padStart(2, "0")}`;
}

/** `a` moved toward `b` by `t` (0–1), opaque. */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a);
  const y = parseHex(b);
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as Rgb);
}

/** Relative luminance (WCAG), 0 black to 1 white. */
export function luminance(color: string): number {
  const [r, g, b] = parseHex(color).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two opaque colors. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * `color` moved toward `toward` just far enough to read at `min`:1 on every
 * plane in `on` (a theme's muted text on its content and its chrome); the
 * theme's hue is kept, only its strength rises.
 */
export function readable(color: string, toward: string, on: readonly string[], min = 4.5): string {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const c = mix(color, toward, t);
    if (on.every((plane) => contrast(c, plane) >= min)) return c;
  }
  return toward;
}

const SYSTEM_RED = { light: "#d70015", dark: "#ff453a" } as const;
const SYSTEM_ORANGE = { light: "#c93400", dark: "#ff9f0a" } as const;
const SYSTEM_GREEN = { light: "#248a3d", dark: "#30d158" } as const;
const INK = "#000000";
const PAPER = "#ffffff";

/** The token roles and their values for one theme. Names are the classes' (`bg-<name>`). */
export function themeTokens(t: EditorTheme): Record<string, string> {
  const ui = t.ui;
  const dark = t.appearance === "dark";
  const fg = ui.foreground;
  const chrome = ui.chrome ?? ui.sidebar;
  // White on the accent as macOS draws it (bold control text needs 3:1), else ink for pale accents.
  const onPrimary = contrast(PAPER, ui.accent) >= 3 ? PAPER : mix(INK, ui.accent, 0.1);
  const destructive = ui.destructive ?? SYSTEM_RED[t.appearance];
  const statusBar = ui.statusBar ?? chrome;
  const muted = readable(ui.mutedForeground, fg, [ui.background, chrome, ui.card]);
  return {
    background: ui.background,
    foreground: fg,
    card: ui.card,
    "card-foreground": fg,
    popover: ui.card,
    "popover-foreground": fg,
    primary: ui.accent,
    "primary-foreground": onPrimary,
    secondary: mix(ui.background, fg, dark ? 0.12 : 0.07),
    "secondary-foreground": fg,
    muted: mix(ui.background, fg, dark ? 0.07 : 0.04),
    "muted-foreground": muted,
    accent: withAlpha(fg, dark ? 0.08 : 0.06),
    "accent-foreground": fg,
    destructive,
    "destructive-foreground": PAPER,
    border: ui.border,
    input: ui.border,
    ring: withAlpha(ui.accent, 0.55),
    // The sidebar is clear over the system's material, else its own plane.
    sidebar: ui.sidebarMaterial ? withAlpha(ui.sidebar, 0) : ui.sidebar,
    "sidebar-foreground": fg,
    "sidebar-primary": ui.accent,
    "sidebar-primary-foreground": onPrimary,
    "sidebar-accent": withAlpha(fg, dark ? 0.1 : 0.07),
    "sidebar-accent-foreground": fg,
    "sidebar-border": ui.border,
    "sidebar-ring": withAlpha(ui.accent, 0.55),
    chrome,
    "chrome-foreground": fg,
    // Interaction washes, one hue at rising strength (DESIGN.md「组件库（`src/ui/`）」).
    hover: withAlpha(fg, dark ? 0.08 : 0.06),
    pressed: withAlpha(fg, dark ? 0.16 : 0.12),
    selected: withAlpha(fg, dark ? 0.12 : 0.09),
    "selected-strong": withAlpha(ui.accent, dark ? 0.32 : 0.18),
    selection: ui.selection,
    "active-line": ui.activeLine,
    gutter: ui.gutter,
    "status-bar": statusBar,
    "status-bar-foreground": readable(ui.statusBarForeground ?? ui.mutedForeground, fg, [statusBar]),
    warning: SYSTEM_ORANGE[t.appearance],
    success: SYSTEM_GREEN[t.appearance],
    info: ui.accent,
    scrim: withAlpha(INK, dark ? 0.5 : 0.25),
    // Content that keeps its own colors: a document page, the letterbox of a video.
    paper: PAPER,
    media: INK,
    // Floating surfaces over content: Liquid Glass tints them; elsewhere the blur shows through.
    glass: withAlpha(ui.card, 0.78),
    "glass-border": withAlpha(fg, dark ? 0.14 : 0.1),
    shadow: withAlpha(INK, dark ? 0.5 : 0.16),
    "syntax-keyword": t.syntax.keyword,
    "syntax-string": t.syntax.string,
    "syntax-number": t.syntax.number,
    "syntax-comment": t.syntax.comment,
    "syntax-property": t.syntax.property,
    "syntax-type": t.syntax.type,
    "syntax-function": t.syntax.function,
    "syntax-constant": t.syntax.constant,
    "syntax-operator": t.syntax.operator,
    "syntax-tag": t.syntax.tag,
  };
}

/** The shape tokens every theme shares (points). */
export const SHAPE_TOKENS = {
  radius: "6px",
  "radius-sm": "4px",
  "radius-lg": "10px",
} as const;

/**
 * What `setTheme` takes for the theme `id`: both appearances for the system
 * theme, the one appearance of a fixed theme in both (its `setColorScheme`
 * pins the appearance too).
 */
export function nshThemeFor(id: string): Theme {
  if (id === SYSTEM_THEME_ID || !EDITOR_THEMES.some((t) => t.id === id)) {
    return {
      cssVars: {
        theme: { ...SHAPE_TOKENS },
        light: themeTokens(MACOS_THEMES.light),
        dark: themeTokens(MACOS_THEMES.dark),
      },
    };
  }
  const fixed = EDITOR_THEMES.find((t) => t.id === id)!;
  return { cssVars: { theme: { ...SHAPE_TOKENS, ...themeTokens(fixed) } } };
}

/** The appearance `setColorScheme` gets for the theme `id`. */
export function schemeFor(id: string): "light" | "dark" | "system" {
  return EDITOR_THEMES.find((t) => t.id === id)?.appearance ?? "system";
}
