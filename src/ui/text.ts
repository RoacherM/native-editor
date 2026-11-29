// Aed's type scale (DESIGN.md「界面设计语言（macOS）」): macOS's own steps, the
// system font for the interface. Feature code picks a role, never a size.
export const TEXT = {
  /** Badges, keycaps, the status bar. */
  caption: "text-[11px] leading-[14px]",
  /** Secondary lines: paths, descriptions. */
  footnote: "text-xs",
  /** Controls, rows, body text of the chrome (macOS's 13pt). */
  body: "text-[13px] leading-4",
  /** A toolbar's or a section's title. */
  headline: "text-[13px] leading-4 font-semibold",
  /** A dialog's or a panel's title. */
  title: "text-[15px] leading-5 font-semibold",
  /** The welcome page's name. */
  display: "text-[26px] leading-8 font-bold tracking-tight",
} as const;

/** Monospace for code, identifiers, shortcuts and aligned numbers only. */
export const MONO = "font-mono tabular-nums";
