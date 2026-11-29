// Aed's motion tokens (DESIGN.md「动效清单（每个界面，写在代码之前；2026-11-28 实现）」): every transition picks one of these
// durations and easings. Keep them short: desktop pointer feedback under 200ms.
// `motion-reduce:` in the classes, or `reduceMotion()`, turns them off.

/** Milliseconds, for animated values and motions. */
export const DURATION = {
  /** A hover wash, a color change. */
  instant: 100,
  /** A press, a control's state. */
  fast: 150,
  /** Moving into place: a selection sliding, an icon swapping, a popup leaving. */
  base: 200,
  /** Reveals: a popup or panel opening. */
  slow: 300,
} as const;

/** The same, as transition classes (Tailwind's duration steps). */
export const TRANSITION = {
  instant: "transition duration-100 ease-out motion-reduce:transition-none",
  fast: "transition duration-150 ease-out motion-reduce:transition-none",
  base: "transition duration-200 ease-in-out motion-reduce:transition-none",
} as const;

/** A press: the control settles to 0.97 (an icon button to 0.95). */
export const PRESS = {
  control: "active:scale-[0.97] motion-reduce:active:scale-100",
  icon: "active:scale-[0.95] motion-reduce:active:scale-100",
} as const;

/** A popup grows from its trigger: from 0.97 and clear, 4pt toward it; leaves faster. */
export const POPUP_MOTION = {
  class: "transition duration-200 ease-out motion-reduce:transition-none",
  starting: "opacity-0 scale-[0.97] -translate-y-1",
  ending: "opacity-0 scale-[0.98] duration-150 ease-in",
} as const;
