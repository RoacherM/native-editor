import { computed, Image, token, View, type Accessor, type ImageAsset, type JSX } from "nsh";
import { classifyFile, extensionOf, isKnownCodeExtension, type FileKind } from "./classify";
// One icon family, Lucide (ISC, vendored as SVG under assets/icons/ by scripts/vendor-lucide-icons.sh),
// drawn by NSH's own <Image> and tinted from tokens: the official "Icons are drawn, never typed" rule.
import branch from "../assets/icons/branch.svg";
import check from "../assets/icons/check.svg";
import chevronDown from "../assets/icons/chevron-down.svg";
import chevronRight from "../assets/icons/chevron-right.svg";
import close from "../assets/icons/close.svg";
import diagram from "../assets/icons/diagram.svg";
import file from "../assets/icons/file.svg";
import fileCode from "../assets/icons/file-code.svg";
import fileDiff from "../assets/icons/file-diff.svg";
import fileJson from "../assets/icons/file-json.svg";
import filePdf from "../assets/icons/file-pdf.svg";
import filePlus from "../assets/icons/file-plus.svg";
import fileText from "../assets/icons/file-text.svg";
import files from "../assets/icons/files.svg";
import folder from "../assets/icons/folder.svg";
import image from "../assets/icons/image.svg";
import music from "../assets/icons/music.svg";
import panelBottom from "../assets/icons/panel-bottom.svg";
import plus from "../assets/icons/plus.svg";
import search from "../assets/icons/search.svg";
import sidebar from "../assets/icons/sidebar.svg";
import table from "../assets/icons/table.svg";
import terminal from "../assets/icons/terminal.svg";
import video from "../assets/icons/video.svg";
import zoomIn from "../assets/icons/zoom-in.svg";
import zoomOut from "../assets/icons/zoom-out.svg";

export const ICON_ASSETS = {
  sidebar,
  "panel-bottom": panelBottom,
  files,
  folder,
  "file-plus": filePlus,
  terminal,
  search,
  "chevron-right": chevronRight,
  "chevron-down": chevronDown,
  close,
  plus,
  branch,
  music,
  "zoom-in": zoomIn,
  "zoom-out": zoomOut,
  check,
  file,
  "file-code": fileCode,
  "file-text": fileText,
  "file-diff": fileDiff,
  image,
  video,
  table,
  diagram,
  "file-json": fileJson,
  "file-pdf": filePdf,
} satisfies Record<string, ImageAsset>;

export type IconName = keyof typeof ICON_ASSETS;

/** A Lucide icon at `size` points, tinted (default `muted-foreground`); never a stop of the pointer. */
export function Icon(props: {
  name: IconName;
  size?: number;
  tint?: string | Accessor<string>;
}): JSX.Element {
  const size = () => props.size ?? 14;
  const tint = (): string =>
    (typeof props.tint === "function" ? props.tint() : props.tint) ?? token("muted-foreground");
  return (
    <Image
      src={ICON_ASSETS[props.name]}
      accessible={false}
      style={{ pointerEvents: "none", width: size(), height: size(), tintColor: tint() }}
    />
  );
}

const ICON_BY_KIND: Record<FileKind, IconName> = {
  code: "file-code",
  markdown: "file-text",
  mermaid: "diagram",
  html: "file-code",
  table: "table",
  diff: "file-diff",
  image: "image",
  video: "video",
  audio: "music",
  quicklook: "file-pdf",
  binary: "file",
};

/** One monochrome line glyph per file kind; extensionless names get the plain page, prose `file-text`. */
export function fileIconForPath(filePath: string): IconName {
  if (!extensionOf(filePath)) return "file";
  const c = classifyFile(filePath);
  if (c.language === "json" || c.language === "jsonl") return "file-json";
  if (c.kind === "code" && c.language === "plaintext") return "file-text";
  // An extension no language claims (`.bin`, `.dat`): the plain page, not the code glyph.
  if (c.kind === "code" && !isKnownCodeExtension(extensionOf(filePath))) return "file";
  return ICON_BY_KIND[c.kind];
}

/** A file's kind as a fixed square slot (`size`, 14pt by default) holding its `Icon`, so labels keep one leading spine. */
export function FileBadge(props: {
  name: string | Accessor<string>;
  color?: string | Accessor<string>;
  size?: number;
}): JSX.Element {
  const icon = computed(() =>
    fileIconForPath(typeof props.name === "function" ? props.name() : props.name),
  );
  const size = () => props.size ?? 14;
  return (
    <View class="items-center justify-center shrink-0" style={{ width: size(), height: size() }}>
      <Icon name={icon()} size={size()} tint={props.color} />
    </View>
  );
}
