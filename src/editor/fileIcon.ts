// Which icon a file wears (tabs, the file tree, the palette): by its kind once
// it is loaded, by its extension before. One family (lucide), never colored by
// type (DESIGN.md「界面设计语言（macOS）」: one accent).
import type { IconName } from "../ui";

const BY_EXTENSION: Record<string, IconName> = {
  md: "file-text", markdown: "file-text", mdx: "file-text", txt: "file-text", text: "file-text",
  log: "file-text", rst: "file-text", adoc: "file-text", srt: "file-text", vtt: "file-text",
  json: "file-json", jsonc: "file-json", toml: "file-json", yaml: "file-json", yml: "file-json",
  ini: "file-json", plist: "file-json", xml: "file-code",
  jsonl: "file-table", ndjson: "file-table", csv: "file-table", tsv: "file-table",
  mmd: "file-chart", mermaid: "file-chart",
  diff: "file-diff", patch: "file-diff",
  png: "file-image", jpg: "file-image", jpeg: "file-image", gif: "file-image", webp: "file-image",
  avif: "file-image", svg: "file-image", bmp: "file-image", ico: "file-image", tiff: "file-image",
  mp4: "file-video", mov: "file-video", m4v: "file-video", webm: "file-video",
  wav: "file-audio", mp3: "file-audio", m4a: "file-audio", aac: "file-audio", flac: "file-audio", ogg: "file-audio",
  pdf: "file-text",
  bin: "file-binary", exe: "file-binary", dylib: "file-binary", so: "file-binary", o: "file-binary",
  zip: "file-binary", gz: "file-binary", dmg: "file-binary",
};

const CODE = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rs", "go", "c", "h", "cpp", "hpp", "cc", "m", "mm",
  "swift", "java", "kt", "rb", "php", "lua", "zig", "sql", "graphql", "gql", "proto", "css", "scss",
  "less", "html", "sh", "bash", "zsh", "fish", "vue", "svelte", "dart", "ex", "exs", "hs", "scala",
]);

/** The icon of a file named `name`. */
export function iconForFileName(name: string): IconName {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (BY_EXTENSION[ext]) return BY_EXTENSION[ext];
  if (CODE.has(ext)) return "file-code";
  return "file";
}
