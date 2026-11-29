// The one icon component (DESIGN.md「组件库（`src/ui/`）」): lucide's nodes (icons.generated.ts)
// stroked on a canvas in a token color, so a theme change redraws them.
import { Canvas, Path2D, token, type Accessor, type Tokens } from "nsh";
import { ICONS, type IconElement, type IconName } from "./icons.generated";

export type { IconName } from "./icons.generated";

/** The roles an icon is drawn in: the token of each. */
export type IconTone =
  | "foreground"
  | "muted"
  | "primary"
  | "on-primary"
  | "destructive"
  | "warning"
  | "success"
  | "status";

const TONE_TOKEN: Record<IconTone, keyof Tokens | string> = {
  foreground: "foreground",
  muted: "muted-foreground",
  primary: "primary",
  "on-primary": "primary-foreground",
  destructive: "destructive",
  warning: "warning",
  success: "success",
  status: "status-bar-foreground",
};

/** Sizes on the scale: 12 inside captions, 14 in compact controls, 16 by default. */
export type IconSize = 12 | 14 | 16 | 20 | 32 | 48;

const BOX = 24;
const paths = new Map<string, Path2D>();

function pathOf(d: string): Path2D {
  let p = paths.get(d);
  if (!p) {
    p = new Path2D(d);
    paths.set(d, p);
  }
  return p;
}

type Ctx = Parameters<NonNullable<Parameters<typeof Canvas>[0]["draw"]>>[0];

function drawElement(cx: Ctx, [tag, a]: IconElement): void {
  const n = (k: string) => Number(a[k] ?? 0);
  if (tag === "path") {
    cx.stroke(pathOf(a.d));
  } else if (tag === "circle") {
    cx.beginPath();
    cx.arc(n("cx"), n("cy"), n("r"), 0, Math.PI * 2);
    cx.stroke();
  } else if (tag === "line") {
    cx.beginPath();
    cx.moveTo(n("x1"), n("y1"));
    cx.lineTo(n("x2"), n("y2"));
    cx.stroke();
  } else if (tag === "rect") {
    cx.beginPath();
    cx.roundRect(n("x"), n("y"), n("width"), n("height"), n("rx"));
    cx.stroke();
  }
}

/**
 * An icon of lucide's set at `size`, in `tone` (a token role; an accessor
 * follows state, as a toggle's on and off). Decorative: the control around it
 * carries the name screen readers hear.
 */
export function Icon(props: {
  name: IconName | Accessor<IconName>;
  size?: IconSize;
  tone?: IconTone | Accessor<IconTone>;
  /** The stroke in the 24-unit box: 2 is lucide's; 1.75 reads right at 14–16pt. */
  weight?: number;
}) {
  const size = props.size ?? 16;
  const name = () => (typeof props.name === "function" ? props.name() : props.name);
  const tone = () => {
    const t = props.tone ?? "foreground";
    return typeof t === "function" ? t() : t;
  };
  return (
    <Canvas
      accessibilityElementsHidden
      style={{ width: size, height: size, pointerEvents: "none", flexShrink: 0 }}
      draw={(cx, { width }) => {
        const ink = token(TONE_TOKEN[tone()] as keyof Tokens) as unknown as string;
        cx.scale(width / BOX, width / BOX);
        cx.strokeStyle = ink;
        cx.lineWidth = props.weight ?? (size <= 16 ? 1.75 : 1.5);
        cx.lineCap = "round";
        cx.lineJoin = "round";
        for (const el of ICONS[name()]) drawElement(cx, el);
      }}
    />
  );
}
