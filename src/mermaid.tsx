import { Buffer } from "buffer";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import {
  cleanup,
  Clipboard,
  colorScheme,
  computed,
  effect,
  Image,
  Scroll,
  signal,
  Text,
  View,
  WebView,
  type Accessor,
  type JSX,
  type WebViewRef,
} from "nsh";
import { Button } from "nsh/base";
import { createBlobUrl } from "./classify";
import { Icon } from "./icons";
import { EDITOR_THEMES, type EditorTheme, type ThemeUiColors } from "./themes";

export interface MermaidRenderResult {
  blobUrl: string;
  width: number;
  height: number;
}

interface PendingJob {
  id: number;
  /** The worker generation this job was queued for (see `planJobTimeout`). */
  generation: number;
  code: string;
  theme: "dark" | "light";
  palette: ThemeUiColors;
  fontFamily: string;
  mermaidConfig: MermaidInitConfig;
  resolve: (res: MermaidRenderResult) => void;
  reject: (err: Error) => void;
}

interface WorkerMessage {
  type: "ready" | "rendered";
  id?: number;
  ok?: boolean;
  pngBase64?: string;
  width?: number;
  height?: number;
  error?: string;
}

// DESIGN.md「文件预览与 Mermaid 渲染契约」
const MERMAID_START_MARKER = "var __esbuild_esm_mermaid_nm;";
const MERMAID_END_MARKER =
  'globalThis["mermaid"] = globalThis.__esbuild_esm_mermaid_nm["mermaid"].default;';

/** Rendered diagrams kept, newest last; an older one's `blob:` URL is revoked as it leaves. */
const renderCache = new Map<string, MermaidRenderResult>();
const RENDER_CACHE_SIZE = 24;
const inflightRequests = new Map<string, Promise<MermaidRenderResult>>();
const pendingQueue: PendingJob[] = [];
const activeJobs = new Map<number, PendingJob>();

const workerHtmlSignal = signal<string>("");
/**
 * The renderer hosts mounted, one per window, oldest first. Only the first
 * shows the worker WebView; when its window closes, the next one takes over
 * and the jobs of the old worker go back to the queue (`requeueOrphanedJobs`).
 */
const rendererHosts = signal<readonly symbol[]>([]);
let activeWebViewRef: WebViewRef | null = null;
let workerReady = false;
let jobCounter = 0;
let initStarted = false;
/** Counts the workers started; a timeout only drops the worker its job waited on. */
let workerGeneration = 0;

/** Extract a concise diagram type badge (e.g. "flowchart TB", "sequenceDiagram") from Mermaid source. */
export function detectMermaidKind(code: string): string {
  const lines = code.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("%%")) continue;
    const match = trimmed.match(
      /^(flowchart(?:\s+[A-Z]{2})?|graph(?:\s+[A-Z]{2})?|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|gitGraph|mindmap|timeline|journey|quadrantChart|xychart-beta)/
    );
    return match ? match[1] : "mermaid";
  }
  return "mermaid";
}

/** Normalize escaped newlines and multiline double-quoted node labels into <br/> for Mermaid HTML layout. */
export function preprocessMermaidCode(raw: string): string {
  const trimmed = raw.trim().replace(/\\n/g, "<br/>");
  return trimmed.replace(/"([^"]*)"/g, (_, inner: string) => {
    const joined = inner.replace(/\r?\n[ \t]*/g, "<br/>");
    return `"${joined}"`;
  });
}

function extractInlineMermaidFromHtml(html: string): string | null {
  const start = html.indexOf(MERMAID_START_MARKER);
  if (start < 0) return null;
  const end = html.indexOf(MERMAID_END_MARKER, start);
  if (end < 0) return null;
  return html.slice(start, end + MERMAID_END_MARKER.length);
}

async function readMermaidFromDocuMd(
  extRoot: string,
  entry: string
): Promise<string | null> {
  if (!entry.startsWith("xicilion.markdown-viewer-extension-")) return null;
  const htmlPath = path.join(extRoot, entry, "webview", "iframe-render.html");
  const html = await fs.readFile(htmlPath, "utf8");
  return extractInlineMermaidFromHtml(html);
}

async function scanExtensionRoot(extRoot: string): Promise<string | null> {
  try {
    const entries = await fs.readdir(extRoot);
    for (const entry of entries) {
      const found = await readMermaidFromDocuMd(extRoot, entry);
      if (found) return found;
    }
  } catch {
    // Ignore missing extension directory.
  }
  return null;
}

export interface MermaidInitConfig {
  startOnLoad: boolean;
  securityLevel: string;
  theme: string;
  look: string;
  fontFamily: string;
  flowchart: { htmlLabels: boolean; curve: string; padding: number };
  sequence: { useMaxWidth: boolean };
  themeVariables: Record<string, unknown>;
}

/**
 * The `mermaid.initialize(...)` config shared by the offscreen .mmd worker and
 * the markdown preview page.
 */
export function buildMermaidConfig(
  theme: EditorTheme,
  fontFamily: string,
): MermaidInitConfig {
  const ui = theme.ui;
  const isDark = theme.appearance !== "light";
  const font =
    (fontFamily ? fontFamily + ", " : "") +
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif';
  return {
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    look: "classic",
    fontFamily: font,
    flowchart: { htmlLabels: true, curve: "basis", padding: 14 },
    sequence: { useMaxWidth: false },
    themeVariables: {
      darkMode: isDark,
      fontFamily: font,
      fontSize: "13px",
      background: "transparent",
      primaryColor: ui.card,
      primaryTextColor: ui.foreground,
      primaryBorderColor: ui.border,
      lineColor: ui.mutedForeground,
      secondaryColor: ui.sidebar,
      tertiaryColor: ui.background,
      clusterBkg: ui.sidebar,
      clusterBorder: ui.border,
      edgeLabelBackground: ui.card,
      actorBkg: ui.card,
      actorBorder: ui.border,
      actorTextColor: ui.foreground,
      signalColor: ui.foreground,
      noteBkgColor: ui.sidebar,
      noteTextColor: ui.foreground,
      noteBorderColor: ui.border,
    },
  };
}

/** The bundle found by this process, kept in memory only (never written to disk). */
let bundleLookup: Promise<string | null> | null = null;

/** Mermaid's JS from an installed editor extension, found once per process; null when none has it. */
export function loadMermaidBundleJs(): Promise<string | null> {
  bundleLookup ??= findMermaidBundleJs().then((found) => {
    if (!found) bundleLookup = null;
    return found;
  });
  return bundleLookup;
}

async function findMermaidBundleJs(): Promise<string | null> {
  const home = os.homedir();
  const roots = [
    path.join(home, ".vscode", "extensions"),
    path.join(home, ".cursor", "extensions"),
    path.join(home, ".antigravity", "extensions"),
  ];

  for (const root of roots) {
    const found = await scanExtensionRoot(root);
    if (found) return found;
  }
  return null;
}

function buildWorkerRuntimeScript(): string {
  return `
function parseSvgLines(el) {
  const clone = el.cloneNode(true);
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\\n"));
  clone.querySelectorAll("p, div, li").forEach((blk, i) => {
    if (i > 0) blk.prepend("\\n");
  });
  return (clone.textContent || "")
    .split(/\\r?\\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolveLegibleTextColor(raw, isDark, fallback) {
  if (!raw || raw === "none" || raw === "rgba(0, 0, 0, 0)" || raw === "transparent") {
    return fallback;
  }
  if (
    isDark &&
    (raw === "rgb(0, 0, 0)" ||
      raw === "rgb(51, 51, 51)" ||
      raw === "#000" ||
      raw === "#000000" ||
      raw === "#333" ||
      raw === "#333333")
  ) {
    return fallback;
  }
  return raw;
}

function inlineForeignObjects(svgEl, isDark, textHex, bgHex) {
  const ns = "http://www.w3.org/2000/svg";
  const defaultColor = textHex || (isDark ? "#ede8de" : "#141414");
  const edgeBg = bgHex || (isDark ? "#232220" : "#f7f4ee");
  svgEl.querySelectorAll("foreignObject").forEach((fo) => {
    const lines = parseSvgLines(fo);
    if (lines.length === 0) {
      fo.remove();
      return;
    }
    const x = parseFloat(fo.getAttribute("x") || "0") || 0;
    const y = parseFloat(fo.getAttribute("y") || "0") || 0;
    const w = parseFloat(fo.getAttribute("width") || "0") || fo.clientWidth || 140;
    const h = parseFloat(fo.getAttribute("height") || "0") || fo.clientHeight || 36;
    const targetEl = fo.querySelector(".nodeLabel, .edgeLabel, .cluster-label, span, div") || fo;
    const cs = window.getComputedStyle(targetEl);
    const fontSize = parseFloat(cs.fontSize || "13") || 13;
    const lineHeight = fontSize * 1.35;
    const color = resolveLegibleTextColor(cs.color, isDark, defaultColor);
    const fontFamily = cs.fontFamily || '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    const fontWeight = cs.fontWeight || "500";
    const g = document.createElementNS(ns, "g");
    if (fo.closest(".edgeLabel")) {
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(x - 4));
      rect.setAttribute("y", String(y - 2));
      rect.setAttribute("width", String(w + 8));
      rect.setAttribute("height", String(h + 4));
      rect.setAttribute("rx", "4");
      rect.setAttribute("fill", edgeBg);
      rect.setAttribute("fill-opacity", "0.94");
      g.appendChild(rect);
    }
    const textEl = document.createElementNS(ns, "text");
    const cx = x + w / 2;
    const cy = y + h / 2;
    textEl.setAttribute("x", String(cx));
    textEl.setAttribute("y", String(cy));
    textEl.setAttribute("text-anchor", "middle");
    textEl.setAttribute("dominant-baseline", "central");
    textEl.setAttribute("fill", color);
    textEl.setAttribute("font-family", fontFamily);
    textEl.setAttribute("font-size", fontSize + "px");
    textEl.setAttribute("font-weight", fontWeight);
    lines.forEach((line, idx) => {
      const tspan = document.createElementNS(ns, "tspan");
      const lineY = cy + (idx - (lines.length - 1) / 2) * lineHeight;
      tspan.setAttribute("x", String(cx));
      tspan.setAttribute("y", String(lineY));
      tspan.setAttribute("dominant-baseline", "central");
      tspan.textContent = line;
      textEl.appendChild(tspan);
    });
    g.appendChild(textEl);
    fo.replaceWith(g);
  });
}

function inlineExistingTextStyles(svgEl, isDark, textHex) {
  const fallback = textHex || (isDark ? "#ede8de" : "#141414");
  svgEl.querySelectorAll("text").forEach((t) => {
    const cs = window.getComputedStyle(t);
    const existingFill = t.getAttribute("fill");
    t.setAttribute("fill", resolveLegibleTextColor(existingFill || cs.fill, isDark, fallback));
    if (!t.getAttribute("font-family") && cs.fontFamily) {
      t.setAttribute("font-family", cs.fontFamily);
    }
    if (!t.getAttribute("font-size") && cs.fontSize) {
      t.setAttribute("font-size", cs.fontSize);
    }
  });
}

function rasterizeSvgToPng(svgEl) {
  return new Promise((resolve, reject) => {
    const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
    let vx = vb && vb.width ? vb.x : 0;
    let vy = vb && vb.height ? vb.y : 0;
    let vw = vb && vb.width ? vb.width : svgEl.clientWidth || 640;
    let vh = vb && vb.height ? vb.height : svgEl.clientHeight || 360;
    try {
      const bb = svgEl.getBBox();
      if (bb && bb.width > 0 && bb.height > 0) {
        const minX = Math.min(vx, bb.x);
        const minY = Math.min(vy, bb.y);
        const maxX = Math.max(vx + vw, bb.x + bb.width);
        const maxY = Math.max(vy + vh, bb.y + bb.height);
        vx = minX;
        vy = minY;
        vw = maxX - minX;
        vh = maxY - minY;
      }
    } catch (_) {}
    const pad = 16;
    vx -= pad;
    vy -= pad;
    vw = Math.max(64, Math.ceil(vw + pad * 2));
    vh = Math.max(48, Math.ceil(vh + pad * 2));
    svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svgEl.setAttribute("viewBox", vx + " " + vy + " " + vw + " " + vh);
    svgEl.setAttribute("width", String(vw));
    svgEl.setAttribute("height", String(vh));
    svgEl.style.maxWidth = "none";
    const xml = new XMLSerializer().serializeToString(svgEl);
    const b64 = btoa(unescape(encodeURIComponent(xml)));
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(2, 3840 / Math.max(vw, vh, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vw * scale);
      canvas.height = Math.round(vh * scale);
      const ctx = canvas.getContext("2d");
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, vw, vh);
      const dataUrl = canvas.toDataURL("image/png");
      resolve({
        pngBase64: dataUrl.replace(/^data:image\\/png;base64,/, ""),
        width: vw,
        height: vh,
      });
    };
    img.onerror = () => reject(new Error("SVG image rasterization failed"));
    img.src = "data:image/svg+xml;base64," + b64;
  });
}

window.__nshRenderMermaid = async function(req) {
  const stage = document.getElementById("stage");
  try {
    const isDark = req.theme !== "light";
    const p = req.palette || {};
    const fg = p.foreground || (isDark ? "#ede8de" : "#141414");
    const card = p.card || (isDark ? "#232220" : "#f7f4ee");
    mermaid.initialize(req.mermaidConfig || {});
    const out = await mermaid.render("nsh-mmd-" + req.id, req.code);
    stage.innerHTML = out.svg;
    const svgEl = stage.querySelector("svg");
    if (!svgEl) throw new Error("Mermaid did not produce an SVG element");
    inlineForeignObjects(svgEl, isDark, fg, card);
    inlineExistingTextStyles(svgEl, isDark, fg);
    const png = await rasterizeSvgToPng(svgEl);
    stage.innerHTML = "";
    window.nsh.postMessage(JSON.stringify({
      type: "rendered",
      id: req.id,
      ok: true,
      pngBase64: png.pngBase64,
      width: png.width,
      height: png.height,
    }));
  } catch (err) {
    stage.innerHTML = "";
    window.nsh.postMessage(JSON.stringify({
      type: "rendered",
      id: req.id,
      ok: false,
      error: err && err.message ? err.message : String(err),
    }));
  }
};

window.addEventListener("load", () => {
  if (window.nsh && window.nsh.postMessage) {
    window.nsh.postMessage(JSON.stringify({ type: "ready" }));
  }
});
`;
}

function buildWorkerHtml(bundleJs: string | null): string {
  const scriptTag = bundleJs
    ? `<script>${bundleJs}</script>`
    : `<script src="https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js"></script>`;
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
  #stage { position: absolute; left: 0; top: 0; width: 2400px; visibility: hidden; pointer-events: none; }
</style>
${scriptTag}
</head>
<body>
<div id="stage"></div>
<script>${buildWorkerRuntimeScript()}</script>
</body>
</html>`;
}

/**
 * Worker lifecycle: idle → loading (bundle read) → mounted → ready → idle on
 * unmount. Jobs sent to a WebView that unmounts get no reply; put them back
 * at the front of the queue so the next WebView renders them, instead of
 * leaving their promises (and `inflightRequests` dedupe) stuck forever.
 */
export function requeueOrphanedJobs<T>(active: Map<number, T>, pending: T[]): void {
  pending.unshift(...active.values());
  active.clear();
}

/**
 * A render with no reply after this long fails, so a diagram never stays
 * blank: a stalled CDN script (no offline bundle), or a WebView that never
 * posts `ready` or never answers.
 */
const RENDER_TIMEOUT_MS = 20_000;

/** Remove job `id` from whichever queue holds it (in flight first); undefined when already settled. */
export function takeJob<T extends { id: number }>(
  id: number,
  active: Map<number, T>,
  pending: T[]
): T | undefined {
  const job = active.get(id);
  if (job) {
    active.delete(id);
    return job;
  }
  const index = pending.findIndex((p) => p.id === id);
  return index >= 0 ? pending.splice(index, 1)[0] : undefined;
}

/**
 * What a render timeout does. The job always fails. The worker is dropped only
 * when it is the one the job waited on (same generation): a worker that hangs
 * after `ready` is replaced too, but an older job's timeout never kills a
 * newer worker that is still starting.
 */
export function planJobTimeout<T extends { id: number; generation: number }>(
  id: number,
  active: Map<number, T>,
  pending: T[],
  currentGeneration: number
): { job: T | undefined; dropWorker: boolean } {
  const job = takeJob(id, active, pending);
  return { job, dropWorker: job !== undefined && job.generation === currentGeneration };
}

function expireJob(id: number): void {
  const { job, dropWorker } = planJobTimeout(id, activeJobs, pendingQueue, workerGeneration);
  if (!job) return;
  if (dropWorker) {
    // Retire this generation; the next diagram starts a new worker.
    workerGeneration += 1;
    workerReady = false;
    initStarted = false;
    workerHtmlSignal.set("");
  }
  job.reject(
    new Error("The diagram renderer did not respond (offline?). Reopen the file to try again.")
  );
}

function flushPendingJobs(): void {
  if (!workerReady || !activeWebViewRef) return;
  while (pendingQueue.length > 0) {
    const job = pendingQueue.shift()!;
    activeJobs.set(job.id, job);
    const payload = JSON.stringify({
      id: job.id,
      code: job.code,
      theme: job.theme,
      palette: job.palette,
      fontFamily: job.fontFamily,
      mermaidConfig: job.mermaidConfig,
    });
    activeWebViewRef.injectJavaScript(`window.__nshRenderMermaid(${payload});`);
  }
}

function handleRenderedMessage(msg: WorkerMessage): void {
  if (msg.id == null) return;
  const job = activeJobs.get(msg.id);
  if (!job) return;
  activeJobs.delete(msg.id);

  if (msg.ok && msg.pngBase64) {
    const bytes = new Uint8Array(Buffer.from(msg.pngBase64, "base64"));
    const result: MermaidRenderResult = {
      blobUrl: createBlobUrl(bytes, "image/png"),
      width: msg.width ?? 640,
      height: msg.height ?? 360,
    };
    job.resolve(result);
  } else {
    job.reject(new Error(msg.error || "Mermaid render failed"));
  }
}

function handleWorkerMessage(rawData: string): void {
  try {
    const msg = JSON.parse(rawData) as WorkerMessage;
    if (msg.type === "ready") {
      workerReady = true;
      flushPendingJobs();
    } else if (msg.type === "rendered") {
      handleRenderedMessage(msg);
    }
  } catch {
    // Ignore malformed messages.
  }
}

function ensureWorkerInitialized(): void {
  if (initStarted) return;
  initStarted = true;
  workerGeneration += 1;
  const generation = workerGeneration;
  void loadMermaidBundleJs().then((bundle) => {
    // A worker dropped while its bundle loaded stays dropped.
    if (generation === workerGeneration) workerHtmlSignal.set(buildWorkerHtml(bundle));
  });
}

function revokeBlobUrl(res: MermaidRenderResult): void {
  URL.revokeObjectURL(res.blobUrl);
}

/** Put `key` last in `cache` (most recent); past `max` entries, drop the oldest and `evict` each. */
export function rememberRender<T>(
  cache: Map<string, T>,
  key: string,
  value: T,
  max: number,
  evict: (value: T) => void
): void {
  cache.delete(key);
  cache.set(key, value);
  for (const [oldKey, oldValue] of cache) {
    if (cache.size <= max) break;
    cache.delete(oldKey);
    evict(oldValue);
  }
}

/** Render Mermaid diagram source into a Retina PNG blob: URL via the hidden WebKit host. */
export function requestMermaidRender(
  rawCode: string,
  themeOrAppearance: "dark" | "light" | EditorTheme,
  fontFamily = ""
): Promise<MermaidRenderResult> {
  ensureWorkerInitialized();
  const resolvedTheme: EditorTheme =
    typeof themeOrAppearance === "string"
      ? themeOrAppearance === "light"
        ? EDITOR_THEMES[0]
        : EDITOR_THEMES[1]
      : themeOrAppearance;
  const normalized = preprocessMermaidCode(rawCode);
  const cacheKey = `${resolvedTheme.id}:${fontFamily}:${normalized}`;
  const cached = renderCache.get(cacheKey);
  if (cached) {
    rememberRender(renderCache, cacheKey, cached, RENDER_CACHE_SIZE, revokeBlobUrl);
    return Promise.resolve(cached);
  }

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing;

  const promise = new Promise<MermaidRenderResult>((resolve, reject) => {
    jobCounter += 1;
    const id = jobCounter;
    const timer = setTimeout(() => expireJob(id), RENDER_TIMEOUT_MS);
    pendingQueue.push({
      id,
      generation: workerGeneration,
      code: normalized,
      theme: resolvedTheme.appearance,
      palette: resolvedTheme.ui,
      fontFamily,
      mermaidConfig: buildMermaidConfig(resolvedTheme, fontFamily),
      resolve: (res) => {
        clearTimeout(timer);
        rememberRender(renderCache, cacheKey, res, RENDER_CACHE_SIZE, revokeBlobUrl);
        inflightRequests.delete(cacheKey);
        resolve(res);
      },
      reject: (err) => {
        clearTimeout(timer);
        inflightRequests.delete(cacheKey);
        reject(err);
      },
    });
    flushPendingJobs();
  });

  inflightRequests.set(cacheKey, promise);
  return promise;
}

/** Hidden offscreen WebView host that executes Mermaid layout and PNG rasterization on demand. */
export function MermaidRendererHost(): JSX.Element {
  const me = Symbol("mermaid-host");
  let mine: WebViewRef | null = null;
  rendererHosts.set([...rendererHosts(), me]);
  cleanup(() => rendererHosts.set(rendererHosts().filter((h) => h !== me)));
  return (
    <If when={rendererHosts()[0] === me && workerHtmlSignal().length > 0}>
      <View
        style={{
          position: "absolute",
          left: -10000,
          top: -10000,
          width: 1280,
          height: 900,
          opacity: 0,
          pointerEvents: "none",
        }}
      >
        <WebView
          ref={(r) => {
            // Another window's host may have taken over already: only the
            // WebView that is the worker now hands its jobs back.
            if (r) {
              mine = r;
              activeWebViewRef = r;
              workerReady = false; // until this page says `ready`
              return;
            }
            if (activeWebViewRef === mine) {
              activeWebViewRef = null;
              workerReady = false;
              requeueOrphanedJobs(activeJobs, pendingQueue);
            }
            mine = null;
          }}
          html={workerHtmlSignal()}
          onMessage={({ data }) => handleWorkerMessage(data)}
          style={{ width: 1280, height: 900 }}
        />
      </View>
    </If>
  );
}

function MermaidBlockToolbar(props: {
  kindLabel: Accessor<string>;
  zoom: Accessor<number>;
  showCode: Accessor<boolean>;
  copied: Accessor<boolean>;
  theme: Accessor<EditorTheme>;
  onZoomDelta: (delta: number) => void;
  onZoomReset: () => void;
  onCopy: () => void;
  onToggleCode: () => void;
}): JSX.Element {
  return (
    <View
      style={{ backgroundColor: props.theme().ui.sidebar }}
      class="h-8 px-3 flex-row items-center justify-between select-none"
    >
      <Text
        style={{ color: props.theme().ui.mutedForeground }}
        class="text-xs font-mono"
      >
        {props.kindLabel()}
      </Text>
      <View class="flex-row items-center gap-1">
        <If when={!props.showCode()}>
          <View class="flex-row items-center gap-1 mr-1">
            <Button
              testID="mermaid-zoom-out"
              accessibilityLabel="Zoom out"
              onPress={() => props.onZoomDelta(-25)}
              style={{ backgroundColor: props.theme().ui.card }}
              class="h-6 w-6 items-center justify-center rounded border-none shadow-none p-0"
            >
              <Icon
                name="zoom-out"
                size={12}
                tint={() => props.theme().ui.foreground}
              />
            </Button>
            <Button
              testID="mermaid-zoom-reset"
              onPress={props.onZoomReset}
              style={{ backgroundColor: props.theme().ui.card }}
              class="h-6 px-2 items-center justify-center rounded border-none shadow-none"
            >
              <Text
                style={{ color: props.theme().ui.foreground }}
                class="text-[11px] font-mono"
              >
                {`${props.zoom()}%`}
              </Text>
            </Button>
            <Button
              testID="mermaid-zoom-in"
              accessibilityLabel="Zoom in"
              onPress={() => props.onZoomDelta(25)}
              style={{ backgroundColor: props.theme().ui.card }}
              class="h-6 w-6 items-center justify-center rounded border-none shadow-none p-0"
            >
              <Icon
                name="zoom-in"
                size={12}
                tint={() => props.theme().ui.foreground}
              />
            </Button>
          </View>
        </If>
        <Button
          testID="mermaid-copy-code"
          onPress={props.onCopy}
          style={{ backgroundColor: props.theme().ui.card }}
          class="h-6 px-2 items-center justify-center rounded border-none shadow-none"
        >
          <Text
            style={{ color: props.theme().ui.foreground }}
            class="text-[11px] font-medium"
          >
            {props.copied() ? "Copied" : "Copy"}
          </Text>
        </Button>
        <Button
          testID="mermaid-toggle-code"
          onPress={props.onToggleCode}
          style={{ backgroundColor: props.theme().ui.card }}
          class="h-6 px-2 items-center justify-center rounded border-none shadow-none"
        >
          <Text
            style={{ color: props.theme().ui.foreground }}
            class="text-[11px] font-medium"
          >
            {props.showCode() ? "Diagram" : "Code"}
          </Text>
        </Button>
      </View>
    </View>
  );
}

/** Interactive Mermaid diagram block with zoom controls and Diagram/Code toggle (inspired by docu.md). */
/**
 * Follow a series of renders where only the newest counts: each call reports
 * `start` (the loading state) and then the outcome of its own promise, unless a
 * newer call came meanwhile, whose outcome is the one that lands.
 */
export function followLatest<T>(sink: {
  start: () => void;
  done: (value: T) => void;
  fail: (err: unknown) => void;
}): (pending: Promise<T>) => void {
  let latest = 0;
  return (pending) => {
    latest += 1;
    const mine = latest;
    sink.start();
    pending.then(
      (value) => {
        if (mine === latest) sink.done(value);
      },
      (err: unknown) => {
        if (mine === latest) sink.fail(err);
      }
    );
  };
}

export function MermaidDiagramBlock(props: {
  code: string | Accessor<string>;
  fontStyle: Accessor<{ fontFamily?: string; fontSize: number }>;
  theme?: Accessor<EditorTheme>;
}): JSX.Element {
  const rawCode = computed(() =>
    typeof props.code === "function" ? props.code() : props.code
  );
  const activeTheme = computed(
    () =>
      props.theme?.() ??
      (colorScheme() === "light" ? EDITOR_THEMES[0] : EDITOR_THEMES[1])
  );
  const kindLabel = computed(() => detectMermaidKind(rawCode()));
  const zoom = signal(100);
  const showCode = signal(false);
  const copied = signal(false);
  const rendered = signal<MermaidRenderResult | null>(null);
  const errorMsg = signal<string | null>(null);
  const clampZoom = (next: number) => Math.max(50, Math.min(250, next));

  const copySource = () => {
    void Clipboard.writeText(rawCode().trim()).then(() => {
      copied.set(true);
      setTimeout(() => copied.set(false), 1500);
    });
  };

  const followRender = followLatest<MermaidRenderResult>({
    start: () => {
      rendered.set(null);
      errorMsg.set(null);
    },
    done: (res) => rendered.set(res),
    fail: (err) => errorMsg.set(err instanceof Error ? err.message : String(err)),
  });
  effect(() => {
    const code = rawCode();
    const currentTheme = activeTheme();
    const font = props.fontStyle().fontFamily ?? "";
    followRender(requestMermaidRender(code, currentTheme, font));
  });

  const displayDimensions = computed(() => {
    const res = rendered();
    if (!res) return { width: 640, height: 220 };
    const fitScale = Math.min(1, 880 / Math.max(res.width, 1));
    const factor = fitScale * (zoom() / 100);
    return {
      width: Math.max(120, Math.round(res.width * factor)),
      height: Math.max(80, Math.round(res.height * factor)),
    };
  });

  return (
    <View
      testID="mermaid-block"
      style={{ backgroundColor: activeTheme().ui.card }}
      class="w-full my-4 rounded-lg overflow-hidden"
    >
      <MermaidBlockToolbar
        kindLabel={kindLabel}
        zoom={zoom}
        showCode={showCode}
        copied={copied}
        theme={activeTheme}
        onZoomDelta={(d) => zoom.update((z) => clampZoom(z + d))}
        onZoomReset={() => zoom.set(100)}
        onCopy={copySource}
        onToggleCode={() => showCode.update((v) => !v)}
      />

      <If when={showCode() || !!errorMsg()}>
        <View
          style={{ backgroundColor: activeTheme().ui.card }}
          class="p-4 gap-2"
        >
          <If when={errorMsg()}>
            {(err) => (
              <Text class="text-xs font-mono text-destructive">{err()}</Text>
            )}
          </If>
          <Text
            testID="mermaid-code-view"
            style={{
              ...props.fontStyle(),
              color: activeTheme().ui.foreground,
            }}
            class="select-text text-xs font-mono"
          >
            {rawCode().trim()}
          </Text>
        </View>
      </If>

      <If when={!showCode() && !errorMsg()}>
        <View
          style={{ backgroundColor: activeTheme().ui.card }}
          class="w-full items-center justify-center p-4"
        >
          <If when={rendered()}>
            {(res) => (
              <Scroll horizontal class="w-full">
                <View class="min-w-full items-center justify-center">
                  <Image
                    testID="mermaid-diagram-image"
                    src={res().blobUrl}
                    style={{
                      width: displayDimensions().width,
                      height: displayDimensions().height,
                      objectFit: "contain",
                    }}
                  />
                </View>
              </Scroll>
            )}
          </If>
          <If when={!rendered()}>
            <View
              testID="mermaid-loading"
              class="w-full py-6 items-center justify-center gap-2"
            >
              <Text
                style={{ color: activeTheme().ui.mutedForeground }}
                class="text-xs font-mono"
              >
                {`Rendering ${kindLabel()}`}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
