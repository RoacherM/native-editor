import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2], out = process.argv[3];
const names = {
  sidebar: "panel-left", "panel-bottom": "panel-bottom", search: "search", folder: "folder",
  "folder-open": "folder-open", "folder-plus": "folder-plus", file: "file", "file-text": "file-text",
  "file-code": "file-code", "file-image": "file-image", "file-video": "file-play", "file-audio": "file-music",
  "file-table": "file-spreadsheet", "file-diff": "file-diff", "file-json": "file-braces", "file-binary": "binary",
  "file-chart": "workflow", "file-unknown": "file-question-mark", "chevron-right": "chevron-right",
  "chevron-down": "chevron-down", "chevron-up": "chevron-up", close: "x", plus: "plus", minus: "minus",
  branch: "git-branch", "zoom-in": "zoom-in", "zoom-out": "zoom-out", check: "check", play: "play",
  refresh: "refresh-cw", external: "external-link", settings: "settings", terminal: "square-terminal",
  info: "info", warning: "triangle-exclamation-point", error: "circle-x", copy: "copy", clock: "clock",
  eye: "eye", code: "code", diff: "git-compare", image: "image", sun: "sun", moon: "moon", monitor: "monitor",
  more: "ellipsis", reset: "rotate-ccw", grid: "grid-2x2", files: "files",
};
const entries = [];
for (const [name, file] of Object.entries(names)) {
  const src = fs.readFileSync(path.join(dir, `${file}.mjs`), "utf8");
  const body = src.slice(src.indexOf("= [") + 2, src.lastIndexOf("];") + 1);
  entries.push(`  ${JSON.stringify(name)}: ${body.replace(/\n\s*/g, " ")},`);
}
const header = `// Generated from lucide ${JSON.parse(fs.readFileSync(path.join(dir, "../../../package.json"), "utf8")).version} (ISC, © Lucide Icons and Contributors; see vendor/lucide/LICENSE).
// Each icon is lucide's own node: SVG elements in a 24-unit box, drawn by src/ui/icon.tsx.
// Regenerate with scripts/build-icons.mjs <lucide>/dist/esm/icons; do not edit by hand.
`;
fs.writeFileSync(out, `${header}
export type IconElement = readonly [tag: string, attrs: Readonly<Record<string, string>>];

export const ICONS = {
${entries.join("\n")}
} as const satisfies Record<string, readonly IconElement[]>;

export type IconName = keyof typeof ICONS;
`);
console.log(entries.length, "icons");
