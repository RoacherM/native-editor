import path from "path";
import { signal } from "nsh";
import { afterAll, describe, expect, open as openApp, test } from "nsh/test";
import {
  classifyFile,
  formatHexDump,
  parseTableData,
  probeImageDimensions,
} from "./src/classify";
import {
  detectMermaidKind,
  followLatest,
  preprocessMermaidCode,
  planJobTimeout,
  requeueOrphanedJobs,
  takeJob,
} from "./src/mermaid";
import {
  createModeTracker,
  createTabActivationTracker,
  decideGuard,
  latestScans,
  deriveEditorSurface,
  deriveWindowMode,
  externalOpenKeepsTree,
  type ExternalOrigin,
  nextActiveAfterClose,
  planWorkspaceIntent,
  serialize,
  windowTitle,
  WINDOW_TRANSITIONS,
  type WindowEvent,
  type WindowMode,
} from "./src/session";
import { createInputGate, parseGhosttyConfig, shouldFollowCwd } from "./src/TerminalPane";
import { paletteInsets } from "./src/Sidebar";
import { sortRows } from "./src/PreviewPane";
import manifest from "./nsh.json";
import {
  computeSyntaxDecorations,
  DEFAULT_THEME_ID,
  EDITOR_THEMES,
  fontDisplayName,
  getThemeById,
  THEME_CHOICES,
} from "./src/themes";
import { contrast, nshThemeFor, themeTokens } from "./src/ui/theme";
import {
  externalFileCandidates,
  folderPathOf,
  gitOverridesFor,
  repoCommandKeys,
  isBehindDisk,
  normalizeExternalFilePath,
  parseOpenLink,
  shortenHomePath,
  type LoadedFile,
} from "./src/workspace";
import {
  batchArrivals,
  createQuit,
  createWindowRegistry,
  planExternalOpen,
  queueRuns,
  type AppActions,
  type EditorWindowHandle,
} from "./src/windows";
import { runGuardedSave, saveInStore } from "./src/saving";
import {
  createTabOpener,
  resolveModeFile,
  saveCopyAs,
  updateFileModeInMap,
  updateFileTextInMap,
} from "./src/editor/files";
import {
  canReplaceInFile,
  describeFindStatus,
  EMPTY_SEARCH_RESULT,
  shouldAdvanceBeforeReplace,
  toEditorSearch,
} from "./src/find";
import * as fs from "fs/promises";
import * as os from "os";
import { withPreviewCsp } from "./src/PreviewPane";
import {
  buildPreviewShellHtml,
  buildPreviewThemeCss,
  classifyPreviewLink,
  handlePreviewMessage,
  parsePreviewMessage,
  resolvePreviewImagePath,
  type PreviewBridgeDeps,
  type PreviewMessage,
} from "./src/markdownPage";
import { buildMermaidConfig, rememberRender } from "./src/mermaid";
import { MARKDOWN_RUNTIME_JS } from "./src/markdownVendor.generated";
import { XTERM_BUILD_ID, XTERM_CSS, XTERM_RUNTIME_JS } from "./src/xtermVendor.generated";
import xtermBuild from "./vendor/xterm/dist/build.json";
import {
  ANSI_NAMES,
  ANSI_PALETTES,
  binaryStringBytes,
  buildTerminalOptions,
  buildTerminalShellHtml,
  buildXtermTheme,
  createLineSplitter,
  createOutputHistory,
  createTextMirror,
  createUtf8Stream,
  cssFontStack,
  decodeBase64,
  encodeInputFrame,
  encodeResizeFrame,
  isTerminalReport,
  pageCall,
  parseBridgeLine,
  parseTerminalPageMessage,
  TERMINAL_CSP,
  textChunk,
} from "./src/terminalPage";

// `path.resolve` in a test resolves against the app's directory (nsh 0.6.1).
const FIXTURE_ROOT = path.resolve("fixtures");

/**
 * The terminal shells of every app a test opens get this HOME and HISTFILE
 * (`host.params.terminalHome`), so test commands never reach the user's
 * `~/.zsh_history` or run the user's shell start-up files (I-021).
 */
const TERMINAL_HOME = `/tmp/aed-e2e-home-${Date.now().toString(36)}`;

type OpenOptions = NonNullable<Parameters<typeof openApp>[1]>;

/** `open` from `nsh/test`, with the test terminal home added to the host params. */
function open(entry: string, options: OpenOptions) {
  const host = options.host ?? {};
  return openApp(entry, { ...options, host: { ...host, params: { terminalHome: TERMINAL_HOME, ...host.params } } });
}

describe("classify, multimedia probes & Ghostty config verification", () => {
  test("classifies markdown, code, table, diff, image, video, audio, quicklook, and binary files", () => {
    expect(classifyFile("README.md").kind).toBe("markdown");
    expect(classifyFile("architecture.mmd").kind).toBe("mermaid");
    expect(classifyFile("diagram.mermaid").kind).toBe("mermaid");
    expect(classifyFile("index.tsx").kind).toBe("code");
    expect(classifyFile("index.tsx").language).toBe("tsx");
    expect(classifyFile("Dockerfile").language).toBe("dockerfile");
    expect(classifyFile("data.csv").kind).toBe("table");
    expect(classifyFile("data.tsv").kind).toBe("table");
    expect(classifyFile("data.jsonl").kind).toBe("table");
    expect(classifyFile("fix.patch").kind).toBe("diff");
    expect(classifyFile("photo.png").kind).toBe("image");
    expect(classifyFile("photo.webp").kind).toBe("image");
    expect(classifyFile("photo.avif").kind).toBe("image");
    expect(classifyFile("vector.svg").language).toBe("xml");
    expect(classifyFile("clip.mp4").kind).toBe("video");
    expect(classifyFile("movie.mov").kind).toBe("video");
    expect(classifyFile("tone.wav").kind).toBe("audio");
    expect(classifyFile("song.mp3").kind).toBe("audio");
    expect(classifyFile("track.flac").kind).toBe("audio");
    expect(classifyFile("report.pdf").kind).toBe("quicklook");

    const binBytes = new Uint8Array([0x89, 0x00, 0x48, 0x65]);
    expect(classifyFile("unknown.dat", binBytes).kind).toBe("binary");
  });

  test("probes PNG and SVG dimensions and parses Ghostty config", () => {
    const svgDim = probeImageDimensions(
      new Uint8Array(0),
      '<svg viewBox="0 0 320 180"></svg>'
    );
    expect(svgDim).toEqual({ width: 320, height: 180 });

    const cfg = parseGhosttyConfig(
      'theme = Kanagawa Dragon\nfont-family = JetBrainsMono Nerd Font Mono\nfont-size = 13.5\n'
    );
    expect(cfg.theme).toBe("Kanagawa Dragon");
    expect(cfg.fontFamily).toBe("JetBrainsMono Nerd Font Mono");
    expect(cfg.fontSize).toBe(13.5);

    expect(detectMermaidKind("%% comment\nflowchart TB\nA-->B")).toBe("flowchart TB");
    expect(detectMermaidKind("sequenceDiagram\nA->>B: hi")).toBe("sequenceDiagram");
    expect(
      preprocessMermaidCode('flowchart TB\n  A["line1\n    line2"]')
    ).toBe('flowchart TB\n  A["line1<br/>line2"]');
  });

  test("parses CSV, TSV, and JSONL into DataTable columns and rows", () => {
    const csv = parseTableData(
      'name,score,note\nAlice,95,"fast, ""clean"" path"\nBob,88,plain\n',
      "scores.csv"
    );
    expect(csv.columns).toHaveLength(3);
    expect(csv.columns[0].title).toBe("name");
    expect(csv.rows).toEqual([
      ["Alice", 95, 'fast, "clean" path'],
      ["Bob", 88, "plain"],
    ]);

    const jsonl = parseTableData(
      '{"host":"node-1","cpu":42}\n{"host":"node-2","cpu":19}\n',
      "nodes.jsonl"
    );
    expect(jsonl.columns.map((c) => c.title)).toEqual(["host", "cpu"]);
    expect(jsonl.rows).toEqual([
      ["node-1", 42],
      ["node-2", 19],
    ]);
  });

  test("formats binary bytes as hex + ASCII dump and computes syntax decorations across themes", () => {
    const dump = formatHexDump(new Uint8Array([0x48, 0x69, 0x00, 0x21]));
    expect(dump).toContain("00000000");
    expect(dump).toContain("48 69 00 21");
    expect(dump).toContain("|Hi.!|");

    expect(EDITOR_THEMES.length).toBeGreaterThanOrEqual(6);
    const tokyo = getThemeById("tokyo-night");
    expect(tokyo.name).toBe("Tokyo Night");
    expect(classifyFile("subtitles.srt").language).toBe("srt");
    expect(classifyFile(".prettierrc").language).toBe("json");

    const jsonDecos = computeSyntaxDecorations(
      '{\n  "schema_version": "v1",\n  "duration": 50.27,\n  "active": true\n}',
      "json",
      tokyo.syntax
    );
    expect(jsonDecos.length).toBeGreaterThanOrEqual(4);

    const tsSource =
      'export function greet(name: string): string {\n  // hello\n  return "hi";\n}';
    const tsDecos = computeSyntaxDecorations(
      tsSource,
      "typescript",
      tokyo.syntax
    );
    expect(tsDecos.length).toBeGreaterThanOrEqual(5);
    expect(
      computeSyntaxDecorations(tsSource, "typescript", tokyo.syntax)
    ).toBe(tsDecos);
  });

  test("shortens home paths and names fonts without Nerd Font suffixes", () => {
    expect(shortenHomePath("/Users/me/Projects/x", "/Users/me")).toBe("~/Projects/x");
    expect(shortenHomePath("/Users/me", "/Users/me")).toBe("~");
    expect(shortenHomePath("/Users/meow/x", "/Users/me")).toBe("/Users/meow/x");
    expect(shortenHomePath("/tmp/x", "")).toBe("/tmp/x");
    expect(fontDisplayName("JetBrainsMono Nerd Font Mono")).toBe("JetBrainsMono");
    expect(fontDisplayName("SF Mono")).toBe("SF Mono");
    expect(fontDisplayName("Fira Code")).toBe("Fira Code");
    expect(fontDisplayName("")).toBe("Mono");
  });

  test("nsh.json's static tokens are the default macOS theme's, both appearances", () => {
    expect(DEFAULT_THEME_ID).toBe("macos");
    expect(manifest.theme.cssVars).toEqual(nshThemeFor("macos").cssVars);
    expect(getThemeById("macos", "light").id).toBe("macos-light");
    expect(getThemeById("macos", "dark").id).toBe("macos-dark");
    expect(getThemeById("tokyo-night", "light").id).toBe("tokyo-night");
    expect(getThemeById("no-such-theme", "dark").id).toBe("macos-dark");
  });

  test("every theme's tokens keep text readable and name every role the interface uses", () => {
    const roles = Object.keys(themeTokens(getThemeById("macos", "light")));
    for (const choice of THEME_CHOICES) {
      for (const t of [choice.preview.light, choice.preview.dark]) {
        const tokens = themeTokens(t);
        expect(Object.keys(tokens)).toEqual(roles);
        expect(contrast(tokens.foreground, tokens.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens["primary-foreground"], tokens.primary)).toBeGreaterThanOrEqual(3);
        expect(contrast(tokens["muted-foreground"], tokens.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens["muted-foreground"], tokens.chrome)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens["status-bar-foreground"], tokens["status-bar"])).toBeGreaterThanOrEqual(4.5);
      }
    }
    // The sidebar is clear over the system's material only in the macOS theme.
    expect(themeTokens(getThemeById("macos", "light")).sidebar.endsWith("00")).toBe(true);
    expect(themeTokens(getThemeById("industrial-paper")).sidebar).toBe(getThemeById("industrial-paper").ui.sidebar);
  });

  test("enforces least-privilege process.execute allowlist and Aed bundle identity in nsh.json", () => {
    expect(manifest.name).toBe("Aed");
    expect(manifest.id).toBe("dev.byronwayne.aed");
    expect(manifest.capabilities.process.execute).toEqual([
      "git",
      "python3",
      "sips",
      "osascript",
    ]);
  });
});

interface SessionSim {
  root: string;
  tabs: string[];
}

const SIM_STATES: Record<WindowMode, SessionSim> = {
  home: { root: "", tabs: [] },
  workspace: { root: "/w/cur", tabs: ["/w/cur/a.ts"] },
  loose: { root: "", tabs: ["/elsewhere/n.md"] },
};

function openExternal(s: SessionSim, file: string, origin: ExternalOrigin): SessionSim {
  const root = externalOpenKeepsTree(origin) ? s.root : "";
  return { root, tabs: [...s.tabs, file] };
}

function applyWorkspace(s: SessionSim, plan: ReturnType<typeof planWorkspaceIntent>): SessionSim {
  return plan.action === "reset" ? { root: plan.nextRoot, tabs: [] } : s;
}

/** Replays one event through the same session.ts rules App.tsx runs. */
function applySessionEvent(s: SessionSim, event: WindowEvent): SessionSim {
  switch (event) {
    case "open-folder":
      return applyWorkspace(s, planWorkspaceIntent(s.root, s.tabs.length, { kind: "open", root: "/w/other/" }));
    case "reopen-current-folder":
      return applyWorkspace(s, planWorkspaceIntent(s.root, s.tabs.length, { kind: "open", root: s.root || "/w/cur" }));
    case "close-folder":
      return applyWorkspace(s, planWorkspaceIntent(s.root, s.tabs.length, { kind: "close" }));
    case "drop-file":
      return openExternal(s, "/elsewhere/dropped.md", "drop");
    case "click-file":
      // Even a file from inside the open folder: clicks are tree-less (I-007).
      return openExternal(s, `${s.root || "/w/cur"}/b.ts`, "click");
    case "close-last-tab":
      return { root: s.root, tabs: [] };
  }
}

describe("window session state machine (src/session.ts)", () => {
  test("every WINDOW_TRANSITIONS cell matches the rules App.tsx runs", () => {
    for (const mode of Object.keys(WINDOW_TRANSITIONS) as WindowMode[]) {
      const start = SIM_STATES[mode];
      expect(deriveWindowMode(start.root, start.tabs.length)).toBe(mode);
      for (const event of Object.keys(WINDOW_TRANSITIONS[mode]) as WindowEvent[]) {
        const end = applySessionEvent(start, event);
        expect(`${mode} --${event}--> ${deriveWindowMode(end.root, end.tabs.length)}`).toBe(
          `${mode} --${event}--> ${WINDOW_TRANSITIONS[mode][event]}`
        );
      }
    }
    // Reopening the open folder keeps its tabs instead of resetting them.
    expect(applySessionEvent(SIM_STATES.workspace, "reopen-current-folder").tabs).toEqual(["/w/cur/a.ts"]);
  });

  test("workspace intents, editor surface, guard and tab-close rules", () => {
    expect(planWorkspaceIntent("/w/cur", 2, { kind: "open", root: "/w/cur/" })).toEqual({ action: "refresh" });
    expect(planWorkspaceIntent("/w/cur", 2, { kind: "open", root: "/" })).toEqual({ action: "ignore" });
    expect(planWorkspaceIntent("", 0, { kind: "close" })).toEqual({ action: "ignore" });
    expect(planWorkspaceIntent("", 1, { kind: "close" })).toEqual({ action: "reset", nextRoot: "" });
    expect(externalOpenKeepsTree("drop")).toBe(true);
    expect(externalOpenKeepsTree("click")).toBe(false);

    expect(deriveEditorSurface("", false)).toBe("welcome");
    expect(deriveEditorSurface("/w", false)).toBe("workspace-empty");
    expect(deriveEditorSurface("", true)).toBe("file");

    const pending = { action: "close-tab" as const, dirtyPaths: ["/w/a.ts"], onProceed: () => {} };
    expect(decideGuard(null, [])).toBe("run");
    expect(decideGuard(null, ["/w/a.ts"])).toBe("confirm");
    expect(decideGuard(pending, [])).toBe("busy");

    expect(nextActiveAfterClose(["a", "b", "c"], "b", "b")).toBe("c");
    expect(nextActiveAfterClose(["a", "b", "c"], "c", "c")).toBe("b");
    expect(nextActiveAfterClose(["a", "b"], "a", "b")).toBe("b");
    expect(nextActiveAfterClose(["a", "b"], "b", "b")).toBe("a");
    expect(nextActiveAfterClose(["a"], "a", "a")).toBeNull();
  });

  test("Mermaid jobs orphaned by an unmounted WebView go back to the front of the queue", () => {
    const active = new Map([[1, "job-1"], [2, "job-2"]]);
    const pending = ["job-3"];
    requeueOrphanedJobs(active, pending);
    expect(pending).toEqual(["job-1", "job-2", "job-3"]);
    expect(active.size).toBe(0);
  });

  test("a timed-out Mermaid job leaves whichever queue holds it, once", () => {
    const active = new Map([[1, { id: 1 }]]);
    const pending = [{ id: 2 }, { id: 3 }];
    expect(takeJob(1, active, pending)).toEqual({ id: 1 });
    expect(active.size).toBe(0);
    expect(takeJob(3, active, pending)).toEqual({ id: 3 });
    expect(pending).toEqual([{ id: 2 }]);
    expect(takeJob(3, active, pending)).toBeUndefined();
    expect(takeJob(9, active, pending)).toBeUndefined();
    expect(pending).toEqual([{ id: 2 }]);
    expect(takeJob(2, active, pending)).toEqual({ id: 2 });
    expect(pending).toEqual([]);
  });

  test("a Mermaid timeout drops only the worker its job waited on", () => {
    // A: the current worker (ready or not) never answered: drop it.
    const active = new Map([[1, { id: 1, generation: 3 }]]);
    expect(planJobTimeout(1, active, [], 3)).toEqual({ job: { id: 1, generation: 3 }, dropWorker: true });
    // B: an older job's timeout must not kill the newer worker that is still starting.
    const pending = [{ id: 2, generation: 3 }];
    expect(planJobTimeout(2, new Map(), pending, 4)).toEqual({ job: { id: 2, generation: 3 }, dropWorker: false });
    // Already settled: nothing to fail, nothing to drop.
    expect(planJobTimeout(2, new Map(), pending, 4)).toEqual({ job: undefined, dropWorker: false });
  });

  test("a copy is behind the disk only when both stamps are known and differ", () => {
    expect(isBehindDisk("1:5", "1:5")).toBe(false);
    expect(isBehindDisk("1:5", "2:5")).toBe(true);
    expect(isBehindDisk(null, "2:5")).toBe(false);
    expect(isBehindDisk("1:5", null)).toBe(false);
  });

  test("terminal input waits until the shell has drawn its prompt", () => {
    const written: string[] = [];
    const timers: Array<{ fn: () => void; ms: number; live: boolean }> = [];
    const gate = createInputGate(
      (text) => written.push(text),
      (fn, ms) => {
        const t = { fn, ms, live: true };
        timers.push(t);
        return t;
      },
      (t) => {
        if (t) (t as { live: boolean }).live = false;
      }
    );
    const fireLast = () => {
      const t = timers[timers.length - 1];
      if (t.live) t.fn();
    };
    const fallback = timers[0]; // SHELL_READY_MAX_MS, set when the gate is made
    expect(fallback.ms).toBe(3000);
    gate.send("echo early\n");
    expect(written).toEqual([]); // the shell has printed nothing yet
    gate.output();
    gate.output(); // more startup output restarts the quiet wait
    expect(timers.filter((t) => t.live).length).toBe(2);
    expect(written).toEqual([]);
    fireLast(); // quiet after output: the prompt is drawn
    expect(written).toEqual(["echo early\n"]);
    gate.send("echo late\n");
    expect(written).toEqual(["echo early\n", "echo late\n"]);
    expect(fallback.live).toBe(false); // opened: the fallback is cancelled
    // A shell that prints nothing still gets its input after SHELL_READY_MAX_MS.
    const silentWritten: string[] = [];
    const silentTimers: Array<() => void> = [];
    const silent = createInputGate(
      (text) => silentWritten.push(text),
      (fn) => silentTimers.push(fn),
      () => undefined
    );
    silent.send("echo quiet\n");
    expect(silentWritten).toEqual([]);
    silentTimers[0]();
    expect(silentWritten).toEqual(["echo quiet\n"]);
  });

  test("the disk check never overlaps itself and runs once more after calls made meanwhile", async () => {
    let runs = 0;
    let release: () => void = () => undefined;
    const check = serialize(() => {
      runs += 1;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const first = check();
    await check(); // returns at once: a run is in flight
    await check();
    expect(runs).toBe(1);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs).toBe(2); // the calls made meanwhile give exactly one more run
    release();
    await first;
    expect(runs).toBe(2);
  });

  test("only a terminal the user has not typed into follows the open folder", () => {
    expect(shouldFollowCwd({ cwd: "/home", used: false }, "/w/cur")).toBe(true);
    expect(shouldFollowCwd({ cwd: "/home", used: true }, "/w/cur")).toBe(false);
    expect(shouldFollowCwd({ cwd: "/w/cur", used: false }, "/w/cur")).toBe(false);
    expect(shouldFollowCwd(undefined, "/w/cur")).toBe(false);
  });
});

type TestApp = Awaited<ReturnType<typeof open>>;

/**
 * Scratch folders for disk-change tests (the test sandbox cannot write files, so the
 * app's own PTY does). One folder per test and run, removed when the test ends.
 */
const SCRATCH_RUN = `/tmp/aed-e2e-disk-${Date.now().toString(36)}`;
let scratchCount = 0;

/**
 * A terminal page message, as the xterm page would post it (headless tests run no
 * page JS): `aed.terminal.page`, the terminal's test channel. `tab` defaults to the
 * active tab; the first message turns on the plain-text mirror `app.texts()` reads.
 */
async function termPage(app: TestApp, message: Record<string, unknown>): Promise<void> {
  await app.host.send("aed.terminal.page", message);
}

/** Keys typed into the active terminal tab (`\r` is Enter). */
const termType = (app: TestApp, data: string) => termPage(app, { type: "input", data });

async function runInTerminal(app: TestApp, cmd: string, marker: string): Promise<void> {
  // The first window's terminal: links and Finder may have opened others.
  if (!app.shows("id:window-main >> id:terminal-pane")) {
    await app.press("id:window-main >> id:titlebar-toggle-terminal");
    await app.waitFor("id:window-main >> id:terminal-pane");
  }
  await termType(app, `${cmd} && echo ${marker}\r`);
  await app.waitUntil(
    () => app.texts().some((t) => t.includes(marker) && !t.includes("echo")),
    { timeout: 8000 }
  );
}

/**
 * `text` is a text on screen, or a line of the open editor: nsh 0.6.1 leaves an
 * `Editor`'s content out of `texts()`, `value()` reads it.
 */
const showsText = (app: TestApp, text: string) =>
  app.texts().some((t) => t === text) ||
  (app.value("id:preview-editor") ?? "").split("\n").includes(text);

/** The tab of an unsaved file shows its dot (`DocumentTabs`' `<prefix>-edited`). */
const showsEdited = (app: TestApp) => app.shows("id:tab-edited");

/**
 * Answer the system alerts the app shows from now on with `buttons`, in order,
 * and Cancel once they run out. Headless runs answer an alert at once, so a
 * step that shows one returns after it was answered.
 */
function answerAlerts(app: TestApp, ...buttons: string[]): void {
  const queue = [...buttons];
  app.onDialog(() => queue.shift() ?? "Cancel");
}

/** The title of the last system alert the app showed. */
const lastAlertTitle = (app: TestApp) => app.dialogs().at(-1)?.title ?? null;

/** The `aed://open` link `scripts/aed` makes for these references. */
const openLink = (...refs: string[]) =>
  `aed://open?${refs.map((r) => `ref=${encodeURIComponent(r)}`).join("&")}`;

/** Longer than one disk check (DISK_CHECK_MS = 1500), so a wrong banner would have appeared. */
const pastOneDiskCheck = () => new Promise((resolve) => setTimeout(resolve, 2000));

interface Scratch {
  app: TestApp;
  dir: string;
  write: (name: string, content: string) => Promise<void>;
  /** Run a shell command in the window's terminal and wait for it to succeed. */
  run: (cmd: string) => Promise<void>;
}

/**
 * Run `body` in a window on a fresh scratch folder holding `files` (name → one line),
 * with `files`' first name open. `extra` adds shell commands run after the files are
 * written and before the window opens (binary samples, git, chmod). The folder is
 * removed afterwards, also on failure.
 */
async function withScratch(
  files: Record<string, string>,
  body: (s: Scratch) => Promise<void>,
  extra: (dir: string) => string[] = () => []
) {
  const { dir, remove } = await makeScratch((d) => [
    ...Object.entries(files).map(([n, c]) => `printf '${c}\\n' > ${d}/${n}`),
    ...extra(d),
  ]);
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 800,
    host: { params: { workspaceRoot: dir } },
  });
  let step = 0;
  const write = (name: string, content: string) =>
    runInTerminal(app, `printf '${content}\\n' > ${dir}/${name}`, `WRITE_DONE_${(step += 1)}`);
  const run = (cmd: string) => runInTerminal(app, cmd, `RUN_DONE_${(step += 1)}`);
  try {
    const [first, content] = Object.entries(files)[0];
    await app.waitFor(`text:${first}`);
    await app.press(`text:${first}`);
    await app.waitUntil(() => showsText(app, content), { timeout: 5000 });
    await body({ app, dir, write, run });
  } finally {
    await remove();
  }
}

/**
 * A fresh scratch folder, filled by `commands(dir)` in a helper window's terminal (the
 * test sandbox cannot write files). `remove` deletes it; call it in a `finally`.
 */
async function makeScratch(
  commands: (dir: string) => string[]
): Promise<{ dir: string; remove: () => Promise<void> }> {
  scratchCount += 1;
  const dir = `${SCRATCH_RUN}-${scratchCount}`;
  const setup = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
  const all = [`rm -rf ${dir}`, `mkdir -p ${dir}`, ...commands(dir)];
  await runInTerminal(setup, all.join(" && "), "SETUP_DONE");
  // u+rwx first: a test may lock a folder (chmod 000).
  const remove = () => runInTerminal(setup, `chmod -R u+rwx ${dir} 2>/dev/null; rm -rf ${dir}`, "CLEAN_DONE");
  return { dir, remove };
}

/** Make the open tab dirty by typing `text`, and wait for its unsaved dot. */
async function editTab(app: TestApp, text: string): Promise<void> {
  await app.type("id:preview-editor", text);
  await app.waitUntil(() => showsEdited(app), { timeout: 3000 });
}

// The run's terminal homes go when the tests end: the test itself cannot write files, so an
// app's PTY does it, from a home of its own next to the ones it removes (it exists whether or
// not a terminal test ran; its history is written on exit, into a folder already gone; never
// the user's). `afterAll` waits for the promise its body returns.
afterAll((async () => {
  const app = await open("./App.tsx", {
    platform: "macos",
    width: 1280,
    height: 800,
    host: { params: { terminalHome: `${TERMINAL_HOME}-cleanup` } },
  });
  await runInTerminal(app, `cd / && rm -rf ${TERMINAL_HOME} ${TERMINAL_HOME}-link ${TERMINAL_HOME}-cleanup`, "HOME_REMOVED");
}) as () => void);

describe("Aed E2E desktop UI, multimedia preview & Ghostty terminal", () => {
  test("clean launch without workspace hides file tree, shows Aed welcome panel, and migrates legacy storage", async () => {
    const cleanApp = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: {
        // A theme picked after the macOS look came (themeVersion 2), under the key before the rename.
        "aed.themeVersion": "2",
        "native-editor.theme": "tokyo-night",
      },
    });
    await cleanApp.waitFor("id:welcome-panel");
    expect(cleanApp.shows("id:welcome-panel")).toBe(true);
    expect(cleanApp.shows("id:welcome-title")).toBe(true);
    expect(cleanApp.shows("id:welcome-open-folder")).toBe(true);
    expect(cleanApp.spanStyle("text:Aed").color).toBe("#c0caf5ff");
    expect(cleanApp.spanStyle("text:Aed").fontSize).toBe(26);
    expect(cleanApp.shows("id:workspace-tree")).toBe(false);
    expect(cleanApp.shows("id:theme-preset-tokyo-night")).toBe(false);
    expect(cleanApp.shows("id:sidebar-refresh")).toBe(false);
    expect(cleanApp.shows("id:statusbar-theme-trigger")).toBe(false);
    expect(cleanApp.shows("id:statusbar-font-trigger")).toBe(false);
    expect(cleanApp.shows("id:titlebar-toggle-theme")).toBe(false);
    expect(cleanApp.shows("text:main")).toBe(false);

    // A theme saved before the macOS look gives way to it once (themeVersion < 2).
    const migrated = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: { "aed.theme": "industrial-paper" },
    });
    await migrated.waitFor("id:welcome-title");
    const macInk = ["light", "dark"].map((a) => `${getThemeById("macos", a as "light" | "dark").ui.foreground}ff`);
    expect(macInk).toContain(migrated.spanStyle("text:Aed").color);

    // Subsequent launches with saved recentWorkspaces must stay on the welcome page
    // (listing recent workspaces for 1-click access) instead of forcibly opening the old folder.
    const returningApp = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: {
        "aed.recentWorkspaces": JSON.stringify([FIXTURE_ROOT]),
      },
    });
    await returningApp.waitFor("id:welcome-recent-fixtures");
    expect(returningApp.shows("id:welcome-panel")).toBe(true);
    expect(returningApp.shows("id:empty-editor-panel")).toBe(false);
    expect(returningApp.shows("id:workspace-tree")).toBe(false);
    await returningApp.press("id:welcome-recent-fixtures");
    await returningApp.waitFor("id:empty-editor-panel");
    expect(returningApp.shows("id:workspace-tree")).toBe(true);
  });

  test("renders multi-format & multimedia previews, switches modes, searches files, and runs PTY commands", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: {
        params: {
          workspaceRoot: FIXTURE_ROOT,
        },
      },
    });

    await app.waitFor("text:README.md");
    expect(app.shows("id:main-dock")).toBe(true);
    expect(app.shows("id:workspace-tree")).toBe(true);
    expect(app.shows("id:welcome-panel")).toBe(false);
    expect(app.shows("id:empty-editor-panel")).toBe(true);
    expect(app.shows("text:FIXTURES")).toBe(false);

    // 1. Markdown preview + Markdown raw source switch
    await app.press("text:README.md");
    await app.waitFor("id:preview-markdown");
    expect(app.shows("id:preview-markdown")).toBe(true);
    expect(app.shows("id:mode-preview")).toBe(true);
    expect(app.shows("id:mode-source")).toBe(true);

    await app.press("id:mode-source");
    await app.waitFor("id:preview-editor");
    expect(app.shows("id:preview-editor")).toBe(true);

    await app.press("id:mode-preview");
    await app.waitFor("id:preview-markdown");

    // 2. CSV Table preview + Code switch
    await app.press("text:metrics.csv");
    await app.waitFor("id:preview-table");
    expect(app.shows("id:preview-table")).toBe(true);
    await app.press("id:mode-source");
    await app.waitFor("id:preview-editor");
    await app.press("id:mode-preview");
    await app.waitFor("id:preview-table");

    // 3. Diff patch preview + Split/Unified toggle
    await app.press("text:changes.diff");
    await app.waitFor("id:preview-diff");
    expect(app.shows("id:preview-diff")).toBe(true);
    await app.press("id:diff-layout-toggle");
    await app.waitFor("text:Split View");

    // 4. Code editor preview (no redundant mode pills on normal code files)
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    expect(app.shows("id:preview-editor")).toBe(true);
    expect(app.shows("id:mode-preview")).toBe(false);
    expect(app.shows("id:mode-source")).toBe(false);
    expect(app.shows("id:mode-diff")).toBe(false);

    // 5. Multimedia: SVG & Raster PNG Image preview + zoom/backdrop controls
    await app.press("text:icon.svg");
    await app.waitFor("id:preview-image");
    expect(app.shows("id:preview-image")).toBe(true);
    await app.press("id:mode-source");
    await app.waitFor("id:preview-editor");

    await app.press("text:poster.png");
    await app.waitFor("id:preview-image");
    expect(app.shows("id:preview-image")).toBe(true);
    await app.keyboard.press("mod+f");
    expect(app.shows("id:editor-find-input")).toBe(false);
    await app.press("id:image-zoom-in");
    expect(app.shows("text:125%")).toBe(true);
    await app.press("id:image-zoom-reset");
    expect(app.shows("text:100%")).toBe(true);
    await app.press("id:image-bg-toggle");

    // 6. Multimedia: MP4 Video preview
    await app.press("text:clip.mp4");
    await app.waitFor("id:preview-video");
    expect(app.shows("id:preview-video")).toBe(true);

    // 7. Multimedia: WAV Audio preview
    await app.press("text:tone.wav");
    await app.waitFor("id:preview-audio");
    expect(app.shows("id:preview-audio")).toBe(true);

    // 8. Multimedia: PDF Quick Look preview (paper sheet + zoom controls)
    await app.press("text:manual.pdf");
    await app.waitFor("id:preview-quicklook");
    expect(app.shows("id:preview-quicklook")).toBe(true);
    expect(app.shows("id:preview-quicklook-sheet")).toBe(true);
    await app.press("id:quicklook-zoom-in");
    expect(app.shows("text:125%")).toBe(true);
    await app.press("id:quicklook-zoom-reset");
    expect(app.shows("text:100%")).toBe(true);

    // 9. Binary Hex dump preview (mode pills hidden)
    await app.press("text:sample.bin");
    await app.waitFor("id:preview-hex");
    expect(app.shows("id:preview-hex")).toBe(true);
    expect(app.shows("id:mode-source")).toBe(false);

    // 10. Tab switching and tab close button (×)
    await app.press("id:tab-select-README.md");
    await app.waitFor("id:preview-markdown");
    await app.press("id:tab-close-README.md");
    expect(app.shows("id:tab-select-README.md")).toBe(false);
    await app.waitFor("id:preview-hex");

    // 11. Sidebar toggle & Changed filter toggle
    await app.press("id:sidebar-filter-changed");
    await app.press("id:sidebar-filter-all");
    await app.press("id:titlebar-toggle-sidebar");
    expect(app.shows("id:workspace-tree")).toBe(false);
    await app.press("id:titlebar-toggle-sidebar");
    await app.waitFor("id:workspace-tree");

    // 12. Read-only StatusBar (no mystery refresh or accidental theme/font buttons) & Preferences dialog (mod+,)
    expect(app.shows("id:status-bar")).toBe(true);
    expect(app.shows("id:sidebar-refresh")).toBe(false);
    expect(app.shows("id:statusbar-theme-trigger")).toBe(false);
    expect(app.shows("id:statusbar-font-trigger")).toBe(false);
    expect(app.shows("id:titlebar-toggle-theme")).toBe(false);

    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    expect(app.shows("id:theme-preset-tokyo-night")).toBe(true);
    await app.press("id:theme-preset-tokyo-night");
    // The font is a pop-up button; Monaco is a row of its list.
    await app.press("id:font-family-select");
    await app.press("text:Monaco");
    expect(app.value("id:font-family-input")).toBe("Monaco");
    // The size starts from Ghostty's `font-size` where the machine sets one, else 13.
    const startPx = Number(app.texts().find((t) => /^\d+px$/.test(t))?.slice(0, -2));
    await app.press("id:font-size-inc");
    expect(app.shows(`text:${startPx + 1}px`)).toBe(true);
    await app.press("id:font-reset-btn");
    expect(app.shows("text:13px")).toBe(true);
    await app.window("settings").pressClose();
    expect(app.window("settings").state()).toBe(null);

    // 13. Quick Open + Markdown WebView preview & standalone .mmd Mermaid block + Copy
    expect(app.shows("text:fixtures")).toBe(true);
    await app.press("id:titlebar-quick-open");
    await app.waitFor("id:command-palette");
    await app.type("id:command-palette", "guide.md");
    await app.keyboard.press("enter");
    await app.waitFor("id:preview-markdown");
    expect(app.shows("id:preview-markdown")).toBe(true);

    await app.press("text:architecture.mmd");
    await app.waitFor("id:preview-mermaid");
    expect(app.shows("id:preview-mermaid")).toBe(true);
    await app.waitFor("id:mermaid-block >> nth=0");
    expect(app.shows("id:mermaid-block >> nth=0")).toBe(true);
    expect(app.shows("text:MERMAID")).toBe(false);
    await app.press("id:mermaid-copy-code >> nth=0");
    await app.press("id:mermaid-toggle-code >> nth=0");
    await app.waitFor("id:mermaid-code-view");
    await app.press("id:mermaid-toggle-code >> nth=0");
    await app.press("id:mode-source");
    await app.waitFor("id:preview-editor");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:editor-find-input");
    await app.type("id:editor-find-input", "flowchart");
    await app.keyboard.press("mod+f");
    await app.press("id:mode-preview");
    await app.waitFor("id:preview-mermaid");

    // 14. Dynamic Terminal (resizable pane + shell dropdown selector, no external button)
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    expect(app.shows("id:terminal-shell-select")).toBe(true);
    expect(app.shows("id:terminal-external-btn")).toBe(false);
    expect(app.shows("id:terminal-view")).toBe(true);
    expect(app.shows("id:terminal-input")).toBe(false);
    await termType(app, "echo NSH_PTY_OK_2026\r");
    await app.waitUntil(
      () => app.texts().some((t) => t.includes("NSH_PTY_OK_2026")),
      { timeout: 8000 }
    );
    await app.press("id:terminal-add-btn");
  });

  test("supports returning to welcome page, static sidebar title, dirty-tab guard, and loose external file without hijacking workspace", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: {
        params: {
          workspaceRoot: FIXTURE_ROOT,
        },
      },
    });

    await app.waitFor("id:sidebar-workspace-title");
    expect(app.shows("id:sidebar-workspace-title")).toBe(true);
    // The tree header holds only the folder name and the All / Changed filter.
    expect(app.shows("id:sidebar-open-folder")).toBe(false);
    expect(app.shows("id:sidebar-close-folder")).toBe(false);
    expect(app.shows("id:empty-editor-close-folder")).toBe(true);

    // Dirty file protection when closing a modified tab
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await app.type("id:preview-editor", "// unsaved edit\n");
    // The system's alert asks first; Cancel keeps the dirty tab open.
    answerAlerts(app, "Cancel", "Don't Save");
    await app.press("id:tab-close-main.ts");
    expect(lastAlertTitle(app)).toBe("Save changes to main.ts before closing?");
    expect(app.dialogs().at(-1)?.buttons).toEqual(["Save", "Don't Save", "Cancel"]);
    expect(app.shows("id:tab-select-main.ts")).toBe(true);

    // Don't Save closes the tab and drops its edits; clicking the file again opens it clean.
    await app.press("id:tab-close-main.ts");
    expect(app.dialogs().length).toBe(2);
    expect(app.shows("id:tab-select-main.ts")).toBe(false);

    await app.press("text:main.ts");
    await app.waitFor("id:tab-select-main.ts");
    expect(app.shows("id:tab-select-main.ts")).toBe(true);
    expect(app.shows("text:•")).toBe(false);

    // Dropping the already-open workspace directory refreshes without wiping open tabs
    await app.dropFiles("id:app-root", [`file://${FIXTURE_ROOT}`]);
    expect(app.shows("id:tab-select-main.ts")).toBe(true);

    // Close Folder returns to WelcomePanel poster and hides file tree
    await app.keyboard.press("mod+shift+w");
    await app.waitFor("id:welcome-panel");
    expect(app.shows("id:welcome-panel")).toBe(true);
    expect(app.shows("id:workspace-tree")).toBe(false);

    // Pressing mod+b on welcome screen must not hide sidebar when reopening recent workspace
    await app.keyboard.press("mod+b");
    await app.press("id:titlebar-quick-open");
    await app.waitFor("id:command-palette");
    await app.keyboard.press("escape");

    await app.press("id:welcome-recent-fixtures");
    await app.waitFor("id:workspace-tree");
    expect(app.shows("id:workspace-tree")).toBe(true);
    expect(app.shows("id:empty-editor-panel")).toBe(true);

    // An external click on a file while this window shows a folder opens a new,
    // tree-less window (I-007); this window keeps its folder.
    expect(
      normalizeExternalFilePath("file:///Users/byronwayne/Projects/sides/native-editor/CLAUDE.md:12:4")
    ).toBe("/Users/byronwayne/Projects/sides/native-editor/CLAUDE.md");
    expect(
      normalizeExternalFilePath("/Users/byronwayne/Projects/sides/native-editor/CLAUDE.md#L10-L20")
    ).toBe("/Users/byronwayne/Projects/sides/native-editor/CLAUDE.md");
    expect(
      normalizeExternalFilePath("/Users/byronwayne/Projects/C#_notes.md:10")
    ).toBe("/Users/byronwayne/Projects/C#_notes.md");
    await app.openWithUrl(openLink(`${FIXTURE_ROOT}/README.md:1:1`));
    await app.waitFor("id:preview-markdown", { timeout: 1500 });
    expect(app.window("aed-2").state()?.visible).toBe(true);
    expect(app.shows("id:workspace-tree")).toBe(true);
    expect(app.shows("id:empty-editor-panel")).toBe(true);

    // Loose external file launch does not hijack workspaceRoot or prevent returning to welcome
    const looseApp = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: {
        "aed.recentWorkspaces": "[]",
      },
      host: {
        params: {
          openFile: `${FIXTURE_ROOT}/README.md`,
        },
      },
    });
    await looseApp.waitFor("id:preview-markdown");
    expect(looseApp.shows("id:workspace-tree")).toBe(false);
    await looseApp.press("id:tab-close-README.md");
    await looseApp.waitFor("id:welcome-panel");
    expect(looseApp.shows("id:welcome-panel")).toBe(true);
  });
  test("dropping any file onto a workspace window opens it as a tab and keeps the file tree", async () => {
    await withScratch({ "note.txt": "NOTE_V1" }, async ({ app }) => {
      await app.dropFiles("id:app-root", [`file://${FIXTURE_ROOT}/main.ts`]);
      await app.waitFor("id:tab-select-main.ts");
      expect(app.shows("id:workspace-tree")).toBe(true);
      expect(app.shows("id:tab-select-note.txt")).toBe(true);
    });
  });

  // The prompt's busy state (a second guarded action is dropped while one is
  // asked) is pinned by `decideGuard` in "workspace intents, editor surface,
  // guard and tab-close rules": headless runs answer a system alert at once,
  // so no action can come while it shows.
  test("Don't Save on the prompt carries out only the action it was asked for", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await app.type("id:preview-editor", "// unsaved\n");
    answerAlerts(app, "Don't Save");
    await app.press("id:tab-close-main.ts");
    expect(app.dialogs().length).toBe(1);
    expect(app.shows("id:tab-select-main.ts")).toBe(false);
    expect(app.shows("id:workspace-tree")).toBe(true);
    expect(app.shows("id:welcome-panel")).toBe(false);
  });

  test("reopening a file shows changes made on disk after Aed first read it", async () => {
    await withScratch({ "note.txt": "STALE_V1" }, async ({ app, write }) => {
      await app.press("id:tab-close-note.txt");
      await write("note.txt", "FRESH_V2");
      await app.press("text:note.txt");
      await app.waitUntil(() => showsText(app, "FRESH_V2"), { timeout: 5000 });
      expect(showsText(app, "STALE_V1")).toBe(false);
    });
  });

  test("an open clean tab shows changes made on disk without reopening", async () => {
    await withScratch({ "note.txt": "OPEN_V1" }, async ({ app, write }) => {
      await write("note.txt", "OPEN_V2");
      await app.waitUntil(() => showsText(app, "OPEN_V2"), { timeout: 6000 });
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
    });
  });

  test("a tab with unsaved edits that changed on disk asks to keep the edits or reload", async () => {
    await withScratch({ "note.txt": "DISK_V1" }, async ({ app, write }) => {
      await editTab(app, "MINE ");
      // Unsaved edits alone are not a conflict.
      await pastOneDiskCheck();
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
      await write("note.txt", "DISK_V2");
      await app.waitFor("id:disk-conflict-banner");
      // Keep: the edits stay, the banner goes, and it stays gone.
      await app.press("id:disk-conflict-keep-btn");
      await app.waitUntil(() => !app.shows("id:disk-conflict-banner"), { timeout: 3000 });
      await pastOneDiskCheck();
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
      expect(showsEdited(app)).toBe(true);
      expect(showsText(app, "DISK_V2")).toBe(false);
      // A newer disk change asks again; Reload drops the edits and shows the disk.
      await write("note.txt", "DISK_V3");
      await app.waitFor("id:disk-conflict-banner");
      await app.press("id:disk-conflict-reload-btn");
      await app.waitUntil(() => showsText(app, "DISK_V3"), { timeout: 5000 });
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
      expect(showsEdited(app)).toBe(false);
    });
  });

  test("saving or closing a conflicted tab ends its conflict at once, not at the next disk check", async () => {
    await withScratch({ "note.txt": "SAVE_V1" }, async ({ app, write }) => {
      // Save over the disk change, then type again at once: no banner.
      await editTab(app, "MINE ");
      await write("note.txt", "SAVE_V2");
      await app.waitFor("id:disk-conflict-banner");
      await app.keyboard.press("mod+s");
      await app.waitUntil(() => !showsEdited(app), { timeout: 3000 });
      await editTab(app, "MORE ");
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
      await pastOneDiskCheck();
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
      // Close without saving, reopen, type at once: no banner left from the closed copy.
      await write("note.txt", "SAVE_V3");
      await app.waitFor("id:disk-conflict-banner");
      answerAlerts(app, "Don't Save");
      await app.press("id:tab-close-note.txt");
      await app.press("text:note.txt");
      await app.waitUntil(() => showsText(app, "SAVE_V3"), { timeout: 5000 });
      await editTab(app, "AGAIN ");
      expect(app.shows("id:disk-conflict-banner")).toBe(false);
    });
  });

  test("a tab that becomes active is checked against the disk at once; each tab keeps its own conflict", async () => {
    await withScratch({ "a.txt": "A_V1", "b.txt": "B_V1" }, async ({ app, write }) => {
      await app.press("text:b.txt");
      await app.waitUntil(() => showsText(app, "B_V1"), { timeout: 5000 });
      // Well under one DISK_CHECK_MS: the switch itself checks. Two rounds, so a
      // periodic check that happens to land in the window passes by luck only ~3%.
      for (const version of ["A_V2", "A_V3"]) {
        await write("a.txt", version);
        await pastOneDiskCheck();
        await app.press("id:tab-select-a.txt");
        await app.waitUntil(() => showsText(app, version), { timeout: 250 });
        await app.press("id:tab-select-b.txt");
        await app.waitUntil(() => showsText(app, "B_V1"), { timeout: 2000 });
      }
      await app.press("id:tab-select-a.txt");
      // Two conflicted tabs: each shows its own banner as soon as it is active.
      await editTab(app, "MINE_A ");
      await write("a.txt", "A_V4");
      await app.waitFor("id:disk-conflict-banner");
      await app.press("id:tab-select-b.txt");
      await editTab(app, "MINE_B ");
      await write("b.txt", "B_V2");
      await app.waitFor("id:disk-conflict-banner");
      await app.press("id:tab-select-a.txt");
      await app.waitUntil(() => app.shows("id:disk-conflict-banner"), { timeout: 300 });
    });
  });

  test("a terminal the user has not typed into moves to the folder that opens", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    await app.dropFiles("id:app-root", [`file://${FIXTURE_ROOT}`]);
    await app.waitFor("id:workspace-tree");
    await runInTerminal(app, "pwd", "PWD_DONE");
    expect(showsText(app, FIXTURE_ROOT)).toBe(true);
    // Once used, the shell keeps its directory (and screen) when the folder closes.
    await app.keyboard.press("mod+shift+w");
    await app.waitFor("id:welcome-panel");
    await runInTerminal(app, "pwd", "PWD_AGAIN");
    expect(app.texts().filter((t) => t === FIXTURE_ROOT).length).toBe(2);
  });

  test("a command submitted the moment the terminal opens still runs", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    await termType(app, "echo FIRST_CMD_RAN\r");
    await app.waitUntil(() => showsText(app, "FIRST_CMD_RAN"), { timeout: 8000 });
  });

  test("a command submitted after the shell ended starts a new shell", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    await runInTerminal(app, "true", "SHELL_UP");
    await termType(app, "exit\r");
    // The bridge's exit frame carries the shell's code.
    await app.waitUntil(() => app.texts().some((t) => t.endsWith("session ended (exit 0)")), { timeout: 8000 });
    await runInTerminal(app, "true", "SHELL_BACK");
  });

  test("a half-typed terminal command stays, with its shell, when a folder opens", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    // Keys go to the shell at once: a half-typed command is in its line editor.
    await termType(app, "echo DRAFT_KEPT");
    await app.dropFiles("id:app-root", [`file://${FIXTURE_ROOT}`]);
    await app.waitFor("id:workspace-tree");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await termType(app, "\r");
    await app.waitUntil(() => showsText(app, "DRAFT_KEPT"), { timeout: 8000 });
    await runInTerminal(app, "pwd", "PWD_DONE");
    expect(showsText(app, FIXTURE_ROOT)).toBe(false);
  });

});

/** Run a command palette entry by its label. */
async function runCommand(app: TestApp, label: string): Promise<void> {
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("id:command-palette");
  await app.type("id:command-palette", label);
  await app.keyboard.press("enter");
}

/** A clean in-memory copy of a text file, for the save rules. */
function textCopy(filePath: string, text: string): LoadedFile {
  return {
    path: filePath,
    relPath: filePath.split("/").pop() ?? filePath,
    name: filePath.split("/").pop() ?? filePath,
    size: text.length,
    classification: classifyFile(filePath),
    mode: "source",
    text,
    savedText: text,
    dirty: false,
    blobUrl: null,
    quickLookUrl: null,
    tableData: null,
    hexDump: "",
    diffPatch: "",
    diskStamp: "1:1",
    diskChanged: false,
    diskMissing: false,
    bom: false,
    readOnly: null,
    saveError: null,
  };
}

describe("file safety (I-015)", () => {
  test("saving an image, binary or PDF tab never writes to it", async () => {
    const opaque = ["poster.png", "sample.bin", "manual.pdf"];
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir }) => {
        for (const name of opaque) {
          await app.press(`text:${name}`);
          await app.waitFor(`id:tab-select-${name}`);
          await app.keyboard.press("mod+s");
          await runCommand(app, "File: Save Current File");
        }
        await app.wait(300);
        const same = opaque.map((n) => `cmp -s ${dir}/${n} ${FIXTURE_ROOT}/${n}`).join(" && ");
        await runInTerminal(app, same, "OPAQUE_UNTOUCHED");
      },
      (dir) => opaque.map((n) => `cp ${FIXTURE_ROOT}/${n} ${dir}/`)
    );
  });

  test("a file that is not UTF-8 opens read-only and is never rewritten", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir }) => {
        await app.press("text:latin1.txt");
        await app.waitFor("id:tab-select-latin1.txt");
        await app.keyboard.press("mod+s");
        await app.wait(300);
        await runInTerminal(app, `cmp -s ${dir}/latin1.txt ${dir}/.orig/latin1.txt`, "LATIN1_UNTOUCHED");
        await app.press("id:tab-select-latin1.txt");
        await app.waitFor("id:read-only-banner");
        // The editor takes no typing: the tab never becomes dirty.
        await app.type("id:preview-editor", "X").catch(() => undefined);
        await app.wait(100);
        expect(showsEdited(app)).toBe(false);
      },
      (dir) => [`printf 'caf\\xe9\\n' > ${dir}/latin1.txt`, `mkdir ${dir}/.orig`, `cp ${dir}/latin1.txt ${dir}/.orig/`]
    );
  });

  test("a UTF-8 BOM survives a save", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir }) => {
        await app.press("text:bom.txt");
        await app.waitUntil(() => showsText(app, "BOM_V1"), { timeout: 5000 });
        await editTab(app, "MORE");
        await app.keyboard.press("mod+s");
        await app.waitUntil(() => !showsEdited(app), { timeout: 3000 });
        await runInTerminal(app, `head -c 3 ${dir}/bom.txt | xxd -p | grep -qx efbbbf`, "BOM_KEPT");
      },
      (dir) => [`printf '\\xef\\xbb\\xbfBOM_V1\\n' > ${dir}/bom.txt`]
    );
  });

  test("source and diff modes are not offered for opaque files", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:poster.png");
    for (const [name, view] of [
      ["poster.png", "id:preview-image"],
      ["sample.bin", "id:preview-hex"],
    ]) {
      await app.press(`text:${name}`);
      await app.waitFor(view);
      for (const label of ["View: Switch to Source Mode", "View: Switch to Diff Mode"]) {
        await runCommand(app, label);
        await app.wait(200);
        expect(`${name} ${label}: ${app.shows(view)}`).toBe(`${name} ${label}: true`);
        expect(app.shows("id:preview-editor")).toBe(false);
        expect(app.shows("id:preview-diff")).toBe(false);
      }
    }
  });

  test("typing while a save is in flight stays dirty with the newest text", async () => {
    const files = new Map<string, LoadedFile>();
    const store = {
      get: (p: string) => files.get(p),
      set: (p: string, f: LoadedFile) => void files.set(p, f),
    };
    let finish: () => void = () => undefined;
    const write = (file: LoadedFile, text: string) =>
      new Promise<LoadedFile>((resolve) => {
        finish = () => resolve({ ...file, text, savedText: text, dirty: false });
      });
    const edit = (p: string, text: string) => {
      const cur = files.get(p) as LoadedFile;
      files.set(p, { ...cur, text, dirty: text !== cur.savedText });
    };
    files.set("/w/a.txt", textCopy("/w/a.txt", "v1"));
    edit("/w/a.txt", "v2");
    const saving = saveInStore(store, "/w/a.txt", write);
    edit("/w/a.txt", "v3"); // typed while the write is in flight
    finish();
    expect(await saving).toBe("saved");
    expect(files.get("/w/a.txt")).toMatchObject({ text: "v3", savedText: "v2", dirty: true });
    // A tab closed while its save was in flight is not written back.
    files.set("/w/b.txt", textCopy("/w/b.txt", "b1"));
    edit("/w/b.txt", "b2");
    const closing = saveInStore(store, "/w/b.txt", write);
    files.delete("/w/b.txt");
    finish();
    await closing;
    expect(files.has("/w/b.txt")).toBe(false);
    // A clean copy is never written.
    files.set("/w/c.txt", textCopy("/w/c.txt", "c1"));
    expect(await saveInStore(store, "/w/c.txt", write)).toBe("skipped");
  });

  test("a failed save says so and keeps the tab dirty", async () => {
    await withScratch(
      { "note.txt": "LOCKED_V1" },
      async ({ app, dir }) => {
        await editTab(app, "MINE ");
        await app.keyboard.press("mod+s");
        await app.waitFor("id:save-error-banner");
        expect(showsEdited(app)).toBe(true);
        expect(app.texts().some((t) => t.includes(`${dir}/note.txt`))).toBe(true);
      },
      (dir) => [`chmod 444 ${dir}/note.txt`]
    );
  });

  test("a saved SVG shows its new picture", async () => {
    const svg = (w: number, h: number) =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"></svg>`;
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:pic.svg");
        await app.waitUntil(() => showsText(app, "10 × 20 · image/svg+xml"), { timeout: 5000 });
        await app.press("id:mode-source");
        await app.waitFor("id:preview-editor");
        await app.clear("id:preview-editor");
        await app.paste("id:preview-editor", { text: svg(30, 40) });
        await app.waitUntil(() => showsEdited(app), { timeout: 3000 });
        await app.keyboard.press("mod+s");
        await app.waitUntil(() => !showsEdited(app), { timeout: 3000 });
        await app.press("id:mode-preview");
        await app.waitUntil(() => showsText(app, "30 × 40 · image/svg+xml"), { timeout: 3000 });
      },
      (dir) => [`printf '${svg(10, 20)}\\n' > ${dir}/pic.svg`]
    );
  });

  test("the diff view follows a save", async () => {
    await withScratch(
      { "a.txt": "A_V1", "note.txt": "DIFF_V1" },
      async ({ app }) => {
        // The launch scan's git status is in (it is not killed with its effect).
        await app.waitUntil(() => showsText(app, "M"), { timeout: 5000 });
        await app.press("id:sidebar-filter-changed");
        await app.press("text:note.txt");
        await app.waitFor("id:preview-diff");
        await runCommand(app, "View: Switch to Source Mode");
        await app.waitFor("id:preview-editor");
        await editTab(app, "SAVED_LINE");
        await app.keyboard.press("mod+s");
        await app.waitUntil(() => !showsEdited(app), { timeout: 3000 });
        await runCommand(app, "View: Switch to Diff Mode");
        await app.waitFor("id:preview-diff");
        await app.waitUntil(() => app.texts().some((t) => t.includes("SAVED_LINE")), { timeout: 3000 });
      },
      (dir) => [
        `git -C ${dir} init -q`,
        `git -C ${dir} add -A`,
        `git -C ${dir} -c user.name=t -c user.email=t@t commit -qm init`,
        `printf 'DIFF_V2\\n' > ${dir}/note.txt`,
      ]
    );
  });

  test("the unsaved-changes prompt names the action it guards", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await app.type("id:preview-editor", "// unsaved\n");
    answerAlerts(app); // Cancel each
    const asks = async (act: () => Promise<void>, question: string) => {
      const before = app.dialogs().length;
      await act();
      expect(app.dialogs().length).toBe(before + 1);
      expect(lastAlertTitle(app)).toBe(question);
      expect(app.shows("id:tab-select-main.ts")).toBe(true);
    };
    await asks(() => app.press("id:tab-close-main.ts"), "Save changes to main.ts before closing?");
    await asks(() => app.keyboard.press("mod+shift+w"), "Save changes to main.ts before closing the folder?");
    await asks(
      () => app.dropFiles("id:app-root", ["file:///tmp"]),
      "Save changes to main.ts before opening another folder?"
    );
  });
});

describe("quit guard (I-016)", () => {
  test("menu items act on the focused window, else the one focused last, else the newest", () => {
    const handle = (id: string): EditorWindowHandle => ({
      id,
      mode: () => "home",
      actions: {} as AppActions,
      openFiles: async () => undefined,
      openFolder: () => undefined,
      dirtyPaths: () => [],
      askBeforeQuit: () => "run",
      focus: () => undefined,
    });
    const a = handle("t-a");
    const b = handle("t-b");
    // A registry of the test's own: the app's (`registerWindow`, …) is left alone.
    const reg = createWindowRegistry();
    const removeA = reg.register(a);
    const removeB = reg.register(b);
    expect(reg.windows().map((w) => w.id)).toEqual(["t-a", "t-b"]);
    expect(reg.active(null)?.id).toBe("t-b");
    expect(reg.active("settings")?.id).toBe("t-b"); // a window that is not an editor window
    reg.noteFocus("t-a");
    expect(reg.active(null)?.id).toBe("t-a");
    expect(reg.active("t-b")?.id).toBe("t-b");
    removeA();
    expect(reg.windows().map((w) => w.id)).toEqual(["t-b"]);
    expect(reg.active(null)?.id).toBe("t-b");
    removeB();
    expect(reg.active(null)).toBe(undefined);
    expect(reg.nextId()).toBe("aed-2");
    expect(reg.nextId()).toBe("aed-3");
  });

  test("files that arrive one by one open as one batch once none came for the quiet time, or at the deadline", () => {
    // A fake clock: `schedule` keeps each timer with its due time, `advance` runs the due ones.
    let now = 0;
    let timers: { at: number; run: () => void; id: number }[] = [];
    let nextId = 0;
    const clock = {
      now: () => now,
      schedule: (run: () => void, ms: number) => {
        nextId += 1;
        timers.push({ at: now + ms, run, id: nextId });
        return nextId;
      },
      cancel: (id: unknown) => {
        timers = timers.filter((t) => t.id !== id);
      },
    };
    const advance = (ms: number) => {
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers = timers.filter((x) => x !== t);
        t.run();
      }
    };
    const batches: string[][] = [];
    const arrive = batchArrivals<string>({ quietMs: 120, maxMs: 1000 }, (b) => batches.push(b), clock);
    arrive(["/a"]);
    advance(100);
    arrive(["/b", "/c"]); // 100 ms after the first: the quiet time starts again
    advance(100);
    expect(batches).toEqual([]);
    advance(20);
    expect(batches).toEqual([["/a", "/b", "/c"]]);
    // A long selection that keeps arriving (one every 100 ms) still opens by the deadline:
    // f0 at 0 ms … f9 at 900 ms; the batch closes at 1000 ms, f10 and f11 make the next one.
    for (let i = 0; i < 12; i += 1) {
      arrive([`/f${i}`]);
      advance(100);
    }
    expect(batches.length).toBe(2);
    expect(batches[1]).toEqual(Array.from({ length: 10 }, (_, i) => `/f${i}`));
    advance(120);
    expect(batches[2]).toEqual(["/f10", "/f11"]);
  });

  test("external opens run one after another, in the order they came", async () => {
    const log: string[] = [];
    const gates: (() => void)[] = [];
    const run = queueRuns();
    const first = run(async () => {
      log.push("first starts");
      await new Promise<void>((resolve) => gates.push(resolve));
      log.push("first ends");
    });
    const second = run(async () => {
      log.push("second starts");
    });
    const third = run(async () => {
      throw new Error("third fails");
    });
    const fourth = run(async () => {
      log.push("fourth starts");
    });
    await Promise.resolve();
    expect(log).toEqual(["first starts"]);
    gates[0]();
    const thirdError = third.then(() => "resolved", (err: Error) => err.message);
    await Promise.all([first, second, thirdError, fourth]);
    expect(log).toEqual(["first starts", "first ends", "second starts", "fourth starts"]);
    expect(await thirdError).toBe("third fails");
  });

  test("a quit asks each window with unsaved tabs in turn, and any Cancel cancels it", () => {
    const log: string[] = [];
    const fake = (id: string, dirty: string[], answer: "save" | "cancel" | "busy"): EditorWindowHandle => ({
      id,
      mode: () => "workspace",
      actions: {} as AppActions,
      openFiles: async () => undefined,
      openFolder: () => undefined,
      dirtyPaths: () => dirty,
      askBeforeQuit: (onProceed, onCancel) => {
        log.push(`ask ${id}`);
        if (answer === "busy") return "busy";
        if (answer === "save") onProceed();
        else onCancel();
        return "confirm";
      },
      focus: () => log.push(`focus ${id}`),
    });
    const answer = { quit: () => log.push("quit"), cancel: () => log.push("cancel") };

    createQuit(() => [fake("a", ["/x"], "save"), fake("b", [], "save"), fake("c", ["/y"], "save")], answer)();
    expect(log).toEqual(["focus a", "ask a", "focus c", "ask c", "quit"]);
    log.length = 0;
    createQuit(() => [fake("a", ["/x"], "cancel"), fake("c", ["/y"], "save")], answer)();
    expect(log).toEqual(["focus a", "ask a", "cancel"]);
    log.length = 0;
    createQuit(() => [fake("a", ["/x"], "busy")], answer)();
    expect(log).toEqual(["focus a", "ask a", "cancel"]);
    log.length = 0;
    createQuit(() => [fake("a", [], "save")], answer)();
    expect(log).toEqual(["quit"]);
  });

  test("closing the window with unsaved edits asks first; closing the last window quits", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT }, ...quitHandlers },
    });
    await app.waitFor("text:main.ts");
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await app.type("id:preview-editor", "// unsaved\n");
    answerAlerts(app, "Cancel", "Don't Save");
    await app.window("main").pressClose();
    expect(lastAlertTitle(app)).toBe("Save changes to main.ts before closing the window?");
    expect(app.window("main").state()?.visible).toBe(true);
    expect(quitPosted(app)).toBe(false);
    await app.window("main").pressClose();
    await quitLeaves(app);
    // The app's first window hides rather than going (nsh keeps "main"); the quit is what ends it.
    expect(app.window("main").state()?.visible ?? false).toBe(false);
  });

  // ⌘Q is the menu's (headless runs have no menu bar); the palette runs the same action.
  // Headless runs carry out no Application.quit(): a quit shows as the post before it.
  const quitHandlers = { handlers: { "aed.quitting": null } };
  const quitPosted = (app: TestApp) => app.host.posts().some((p) => p.name === "aed.quitting");
  const quitLeaves = async (app: TestApp) => {
    await app.waitUntil(() => quitPosted(app), { timeout: 2000 });
  };

  test("quitting with unsaved edits asks first", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT }, ...quitHandlers },
    });
    await app.waitFor("text:main.ts");
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await app.type("id:preview-editor", "// unsaved\n");
    answerAlerts(app, "Cancel", "Don't Save");
    await runCommand(app, "File: Quit Aed");
    expect(lastAlertTitle(app)).toBe("Save changes to main.ts before quitting?");
    expect(app.shows("id:tab-select-main.ts")).toBe(true);
    expect(quitPosted(app)).toBe(false);
    await runCommand(app, "File: Quit Aed");
    await quitLeaves(app);
  });

  test("the window title names its folder or file, and says Edited while tabs are unsaved", () => {
    expect(windowTitle("", false)).toBe("Aed");
    expect(windowTitle("native-editor", false)).toBe("native-editor");
    expect(windowTitle("README.md", true)).toBe("README.md — Edited");
  });

  test("Close Other Tabs closes the clean ones at once and asks once about all the unsaved ones", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    for (const name of ["main.ts", "guide.md", "README.md", "metrics.csv"]) {
      await app.press(`text:${name}`);
      await app.waitFor(`id:tab-select-${name}`);
    }
    for (const name of ["main.ts", "guide.md"]) {
      await app.press(`id:tab-select-${name}`);
      if (name === "guide.md") await app.press("id:mode-source");
      await app.waitFor("id:preview-editor");
      await app.type("id:preview-editor", "// unsaved\n");
    }
    answerAlerts(app, "Don't Save");
    await app.rightClick("id:tab-select-README.md");
    await app.chooseMenuItem("Close Other Tabs");
    await app.waitUntil(() => !app.shows("id:tab-select-guide.md"), { timeout: 2000 });
    expect(app.dialogs().length).toBe(1);
    expect(lastAlertTitle(app)).toBe("Save changes to main.ts, guide.md before closing?");
    for (const gone of ["main.ts", "guide.md", "metrics.csv"]) expect(app.shows(`id:tab-select-${gone}`)).toBe(false);
    expect(app.shows("id:tab-select-README.md")).toBe(true);
  });

  test("a second quit while the first is asking is the same quit, not a cancel", () => {
    const log: string[] = [];
    let proceed = () => undefined as void;
    let prompting = false; // as the window's own guard: busy while its alert is open
    const win: EditorWindowHandle = {
      id: "a",
      mode: () => "workspace",
      actions: {} as AppActions,
      openFiles: async () => undefined,
      openFolder: () => undefined,
      dirtyPaths: () => ["/x"],
      askBeforeQuit: (onProceed) => {
        log.push("ask");
        if (prompting) return "busy";
        prompting = true;
        proceed = () => {
          prompting = false;
          onProceed();
        };
        return "confirm";
      },
      focus: () => undefined,
    };
    const quit = createQuit(() => [win], { quit: () => log.push("quit"), cancel: () => log.push("cancel") });
    quit();
    quit(); // ⌘Q again, or the Dock's Quit, while the alert is open
    expect(log).toEqual(["ask"]);
    proceed();
    expect(log).toEqual(["ask", "quit"]);
    quit(); // a quit after the first ended asks again
    expect(log).toEqual(["ask", "quit", "ask"]);
  });

  test("a quit reads the windows at each step: one closed meanwhile is skipped, one edited meanwhile is asked", () => {
    const log: string[] = [];
    const proceeds: (() => void)[] = [];
    const dirty: Record<string, string[]> = { a: ["/x"], b: [], c: ["/z"] };
    let open = ["a", "b", "c"];
    const win = (id: string): EditorWindowHandle => ({
      id,
      mode: () => "workspace",
      actions: {} as AppActions,
      openFiles: async () => undefined,
      openFolder: () => undefined,
      dirtyPaths: () => dirty[id],
      askBeforeQuit: (onProceed) => {
        log.push(`ask ${id}`);
        proceeds.push(onProceed);
        return "confirm";
      },
      focus: () => undefined,
    });
    const quit = createQuit(() => open.map(win), { quit: () => log.push("quit"), cancel: () => log.push("cancel") });
    quit();
    dirty.b = ["/y"]; // edited while a's alert is open
    open = ["a", "b"]; // c closed meanwhile
    proceeds.shift()!();
    proceeds.shift()!();
    expect(log).toEqual(["ask a", "ask b", "quit"]);
  });

  test("⌘W with Settings in front closes Settings, not a tab behind it", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.press("text:main.ts");
    await app.waitFor("id:tab-select-main.ts");
    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    await app.waitUntil(() => app.window("settings").state()?.focused === true, { timeout: 2000 });
    await app.keyboard.press("mod+w");
    await app.waitUntil(() => app.window("settings").state() === null, { timeout: 2000 });
    expect(app.shows("id:tab-select-main.ts")).toBe(true);
  });

  test("quitting with nothing unsaved quits at once", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT }, ...quitHandlers },
    });
    await app.waitFor("text:main.ts");
    await runCommand(app, "File: Quit Aed");
    await quitLeaves(app);
  });
});

describe("window chrome stays put", () => {
  test("the toolbar holds only the title, search and the two panel toggles; views switch in the tab row", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    expect(app.shows("id:toolbar-branch")).toBe(false); // the branch is the status bar's
    for (const id of ["toolbar-title", "titlebar-quick-open", "titlebar-toggle-sidebar", "titlebar-toggle-terminal"]) {
      expect(app.shows(`id:${id}`)).toBe(true);
    }
    await app.press("text:guide.md");
    await app.waitFor("id:tab-bar >> id:mode-preview");
    // A file with one view: the tab row has no switch, the toolbar keeps its search field.
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    expect(app.shows("id:mode-preview")).toBe(false);
    expect(app.shows("id:titlebar-quick-open")).toBe(true);
  });

  test("the ⌘P panel spans what the toolbar's search field centres in", () => {
    // Sidebar shown: the column starts after it, the toolbar adds its 8pt.
    expect(paletteInsets(260, 8, 12)).toEqual({ start: 268, end: 12 });
    // Sidebar hidden: the toolbar's start inset clears the traffic lights.
    expect(paletteInsets(0, 86, 12)).toEqual({ start: 86, end: 12 });
  });

  test("the welcome page has no status bar", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await app.waitFor("id:welcome-panel");
    expect(app.shows("id:status-bar")).toBe(false);
  });
});

describe("workspace follows the disk (I-014)", () => {
  /** Longer than two workspace polls (WORKSPACE_POLL_MS = 2000). */
  const pastPolls = { timeout: 7000 };
  const shown = (app: TestApp, text: string) => app.waitUntil(() => showsText(app, text), pastPolls);
  const gone = (app: TestApp, text: string) => app.waitUntil(() => !showsText(app, text), pastPolls);

  test("a folder renamed outside Aed shows its new name in the tree", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir, run }) => {
        await app.press("text:old-name");
        await shown(app, "a.txt");
        await app.press("text:a.txt");
        await app.waitFor("id:tab-select-a.txt");
        const rows = app.count("text:a.txt");
        await run(`mv ${dir}/old-name ${dir}/new-name`);
        await shown(app, "new-name");
        await gone(app, "old-name");
        // Still expanded, still selected, and the tab follows: the save lands at the new path.
        expect(app.count("text:a.txt")).toBe(rows);
        expect(app.shows("id:file-missing-banner")).toBe(false);
        await editTab(app, "EDITED");
        await app.keyboard.press("mod+s");
        await app.waitUntil(() => !showsEdited(app), { timeout: 3000 });
        await run(`grep -q EDITED ${dir}/new-name/a.txt && test ! -e ${dir}/old-name`);
      },
      (dir) => [`mkdir -p ${dir}/old-name`, `printf 'hello\\n' > ${dir}/old-name/a.txt`]
    );
  });

  test("an open tab whose file was moved or deleted says so and does not recreate it on save", async () => {
    await withScratch({ "note.txt": "NOTE_V1" }, async ({ app, dir, run }) => {
      await editTab(app, "MINE");
      await run(`rm ${dir}/note.txt`);
      await app.waitFor("id:file-missing-banner", pastPolls);
      await app.keyboard.press("mod+s");
      await app.waitFor("id:save-error-banner");
      await run(`test ! -e ${dir}/note.txt`);
      expect(showsEdited(app)).toBe(true);
    });
  });

  test("the Changed list follows git status changes made outside Aed", async () => {
    const git = (dir: string) => `git -C ${dir} -c user.name=t -c user.email=t@t`;
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir, run }) => {
        await app.press("id:sidebar-filter-changed");
        expect(showsText(app, "other.txt")).toBe(false);
        await run(`printf 'more\\n' >> ${dir}/other.txt`);
        await shown(app, "other.txt");
        await run(`${git(dir)} commit -qam next`);
        await gone(app, "other.txt");
      },
      (dir) => [
        `printf 'o\\n' > ${dir}/other.txt`,
        `${git(dir)} init -q`,
        `${git(dir)} add .`,
        `${git(dir)} commit -qm init`,
      ]
    );
  });

  test("a git status that fails keeps the Changed list it had, not an empty one", async () => {
    const git = (dir: string) => `git -C ${dir} -c user.name=t -c user.email=t@t`;
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir, run }) => {
        await app.press("id:sidebar-filter-changed");
        await shown(app, "other.txt");
        // A key `-c` cannot override (`=` in its name): Aed runs no git in this folder from now on.
        await run(`printf '[filter "a=b"]\\n\\tclean = cat\\n' >> ${dir}/.git/config`);
        await new Promise((resolve) => setTimeout(resolve, 4500)); // past two polls (WORKSPACE_POLL_MS = 2000)
        expect(showsText(app, "other.txt")).toBe(true);
      },
      (dir) => [
        `printf 'o\\n' > ${dir}/other.txt`,
        `${git(dir)} init -q`,
        `${git(dir)} add .`,
        `${git(dir)} commit -qm init`,
        `printf 'more\\n' >> ${dir}/other.txt`,
      ]
    );
  });

  test("an unreadable folder is shown as unreadable, not empty", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:locked");
        await shown(app, "Cannot read this folder");
      },
      (dir) => [`mkdir ${dir}/locked`, `printf 'x\\n' > ${dir}/locked/f.txt`, `chmod 000 ${dir}/locked`]
    );
  });

  test("ignored entries do not count toward the per-folder limit, and truncation is shown", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:big");
        await shown(app, "f001.txt");
        await app.scroll("id:workspace-tree", 6000);
        await shown(app, "5 more items not shown");
        expect(showsText(app, "f200.txt")).toBe(true);
        expect(showsText(app, "f201.txt")).toBe(false);
      },
      (dir) => [
        `mkdir ${dir}/big`,
        `mkdir ${dir}/big/.h{1..300}`,
        `touch ${dir}/big/f{001..205}.txt`,
      ]
    );
  });

  test("a workspace folder deleted outside Aed says so", async () => {
    await withScratch({ "note.txt": "NOTE_V1" }, async ({ app, dir, run }) => {
      await run(`rm -rf ${dir}`);
      await shown(app, "This folder was moved or deleted.");
      expect(app.shows("text:note.txt")).toBe(true); // the tab stays, with its own banner
    });
  });

  test("every icon-only button has an accessible name", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    await app.press("text:main.ts");
    await app.waitFor("id:tab-select-main.ts");
    const named = (labels: string[]) => {
      for (const label of labels) expect(`${label}: ${app.shows(`label:${label}`)}`).toBe(`${label}: true`);
    };
    named(["Close main.ts", "Toggle Sidebar", "Toggle Terminal", "Files to show"]);
    await app.press("text:poster.png");
    await app.waitFor("id:image-zoom-in");
    named(["Zoom Out", "Zoom In", "Actual Size", "Light Background"]);
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-add-btn");
    named(["New Terminal Tab", "Shell"]);
    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    named(["Font", "Font family", "Decrease font size", "Increase font size", "Shell"]);
  });
});

const PREVIEW_SPEC_MD = `# 文档标题

## 根因

正文段落，包含**加粗**与 \`inline code\`。

## 根因

> [!NOTE]
> 提示内容。

> [!WARNING]
> 警告内容。

- [x] 完成项
- [ ] 未完成项

脚注引用[^f1]。

[^f1]: 脚注说明。

行内公式 $E=mc^2$ 与块级公式：

$$
\\int_0^1 x^2\\,dx
$$

| A | B |
|---|---|
| 1 | 2 |

\`\`\`ts
const answer: number = 42;
\`\`\`

\`\`\`mermaid
graph TD; A--<B
\`\`\`

\`\`\`frobnicate
<raw> & text
\`\`\`
`;

interface RenderedMd {
  html: string;
  headings: { level: number; text: string; id: string }[];
}

async function evalMarkdownRuntime(): Promise<
  typeof globalThis.AedMarkdown
> {
  // QuickJS disables the Function constructor; importing the built artifact
  // runs the same IIFE that MARKDOWN_RUNTIME_JS injects into the page.
  await import("./vendor/markdown/dist/markdown-runtime.js");
  return globalThis.AedMarkdown;
}

function fakeDeps(overrides: Partial<PreviewBridgeDeps> = {}) {
  const calls = {
    openUrls: [] as string[],
    openFiles: [] as string[],
    readImages: [] as string[],
    injects: [] as string[],
    scrolls: [] as [string, number][],
    mermaidLoadCount: 0,
  };
  const deps: PreviewBridgeDeps = {
    basePath: () => "/ws/docs/guide.md",
    openUrl: (url) => {
      calls.openUrls.push(url);
    },
    openFile: (p) => {
      calls.openFiles.push(p);
    },
    readImageDataUrl: async (p) => {
      calls.readImages.push(p);
      return `data:image/png;base64,${p.length}`;
    },
    inject: (js) => {
      calls.injects.push(js);
    },
    loadMermaidJs: async () => {
      calls.mermaidLoadCount += 1;
      return "MERMAID_BUNDLE";
    },
    rememberScroll: (p, y) => {
      calls.scrolls.push([p, y]);
    },
    currentRenderId: () => 7,
    mermaidConfig: () => ({ theme: "base" }),
    ...overrides,
  };
  return { calls, deps };
}

describe("markdown preview runtime & bridge", () => {
  test("runtime evaluates without document and renders all features", async () => {
    let md: Awaited<ReturnType<typeof evalMarkdownRuntime>> | null = null;
    md = await evalMarkdownRuntime();
    const r = md.renderMarkdown(PREVIEW_SPEC_MD);

    // Duplicate CJK headings get deduped GitHub-style ids.
    const h = r.headings.filter((x) => x.text === "根因");
    expect(h).toEqual([
      { level: 2, text: "根因", id: "根因" },
      { level: 2, text: "根因", id: "根因-1" },
    ]);
    expect(r.headings[0]).toEqual({ level: 1, text: "文档标题", id: "文档标题" });

    expect(r.html).toContain('class="markdown-alert markdown-alert-note"');
    expect(r.html).toContain('class="markdown-alert markdown-alert-warning"');
    expect(r.html).toContain("task-list-item-checkbox");
    expect(r.html).toContain("disabled");
    expect(r.html).toContain('id="fnref1"');
    expect(r.html).toContain('id="fn1"');
    expect(r.html).toContain('class="katex"');
    expect(r.html).toContain('<pre class="mermaid">');
    expect(r.html).toContain("A--&lt;B");
    expect(r.html).toContain("hljs-keyword");
    expect(r.html).toContain("&lt;raw&gt; &amp; text");

    // The committed dist artifact and MARKDOWN_RUNTIME_JS share one build.
    expect(md.buildId).toMatch(/^[0-9a-f]{16}$/);
    expect(MARKDOWN_RUNTIME_JS).toContain(md.buildId);
  });

  test("classifyPreviewLink routes external/file/none", () => {
    const base = "/ws/docs/guide.md";
    expect(classifyPreviewLink("https://example.com/x", base)).toEqual({
      kind: "external",
      url: "https://example.com/x",
    });
    expect(classifyPreviewLink("http://a.b", base)).toEqual({
      kind: "external",
      url: "http://a.b",
    });
    expect(classifyPreviewLink("mailto:a@b.c", base)).toEqual({
      kind: "external",
      url: "mailto:a@b.c",
    });
    expect(classifyPreviewLink("HTTPS://EXAMPLE.COM", base)).toEqual({
      kind: "external",
      url: "HTTPS://EXAMPLE.COM",
    });
    expect(classifyPreviewLink("ssh://host/x", base)).toEqual({
      kind: "none",
    });
    expect(classifyPreviewLink("x-apple.systempreferences:", base)).toEqual({
      kind: "none",
    });
    expect(classifyPreviewLink("javascript:alert(1)", base)).toEqual({
      kind: "none",
    });
    expect(classifyPreviewLink("data:text/html,x", base)).toEqual({
      kind: "none",
    });
    expect(classifyPreviewLink("", base)).toEqual({ kind: "none" });
    expect(classifyPreviewLink("#frag", base)).toEqual({ kind: "none" });
    expect(classifyPreviewLink("./b.md#x", base)).toEqual({
      kind: "file",
      path: "/ws/docs/b.md",
    });
    expect(classifyPreviewLink("../docs/a%20b.md", base)).toEqual({
      kind: "file",
      path: "/ws/docs/a b.md",
    });
    expect(classifyPreviewLink("file:///tmp/x.md", base)).toEqual({
      kind: "file",
      path: "/tmp/x.md",
    });
    expect(classifyPreviewLink("/abs/y.md", base)).toEqual({
      kind: "file",
      path: "/abs/y.md",
    });
  });

  test("resolvePreviewImagePath accepts image paths only", () => {
    const base = "/ws/docs/guide.md";
    expect(resolvePreviewImagePath("poster.png", base)).toBe(
      "/ws/docs/poster.png",
    );
    expect(resolvePreviewImagePath("../img/a.jpeg", base)).toBe(
      "/ws/img/a.jpeg",
    );
    expect(resolvePreviewImagePath("/tmp/p.svg", base)).toBe("/tmp/p.svg");
    expect(resolvePreviewImagePath("file:///tmp/p.webp", base)).toBe(
      "/tmp/p.webp",
    );
    expect(resolvePreviewImagePath("my%20pic.png", base)).toBe(
      "/ws/docs/my pic.png",
    );
    expect(resolvePreviewImagePath("p.png?v=1", base)).toBe("/ws/docs/p.png");
    expect(resolvePreviewImagePath("p.png#x", base)).toBe("/ws/docs/p.png");
    expect(resolvePreviewImagePath("p.PNG", base)).toBe("/ws/docs/p.PNG");
    expect(resolvePreviewImagePath("https://x.io/p.png", base)).toBeNull();
    expect(resolvePreviewImagePath("data:image/png;base64,AA", base)).toBeNull();
    expect(resolvePreviewImagePath("notes.txt", base)).toBeNull();
    expect(resolvePreviewImagePath("", base)).toBeNull();
  });

  test("parsePreviewMessage validates shape strictly", () => {
    expect(parsePreviewMessage('{"type":"link","href":"https://a.b"}')).toEqual(
      { type: "link", href: "https://a.b" },
    );
    expect(
      parsePreviewMessage('{"type":"images","renderId":3,"srcs":["a.png"]}'),
    ).toEqual({ type: "images", renderId: 3, srcs: ["a.png"] });
    expect(
      parsePreviewMessage('{"type":"scroll","path":"/x.md","y":120}'),
    ).toEqual({ type: "scroll", path: "/x.md", y: 120 });
    expect(parsePreviewMessage('{"type":"needMermaid"}')).toEqual({
      type: "needMermaid",
    });
    expect(parsePreviewMessage("not json")).toBeNull();
    expect(parsePreviewMessage('{"type":"wat"}')).toBeNull();
    expect(parsePreviewMessage('{"type":"link","href":1}')).toBeNull();
    expect(
      parsePreviewMessage('{"type":"images","renderId":"3","srcs":[]}'),
    ).toBeNull();
    expect(parsePreviewMessage('{"type":"scroll","path":1,"y":2}')).toBeNull();
    const big = JSON.stringify({
      type: "images",
      renderId: 1,
      srcs: Array.from({ length: 250 }, (_, i) => `s${i}`),
    });
    const parsed = parsePreviewMessage(big);
    expect(parsed?.type).toBe("images");
    expect((parsed as { srcs: string[] }).srcs.length).toBe(200);
  });

  test("handlePreviewMessage routes link/images/scroll/mermaid", async () => {
    // https link → openUrl once, openFile never.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage(
        { type: "link", href: "https://example.com/x" },
        deps,
      );
      expect(calls.openUrls).toEqual(["https://example.com/x"]);
      expect(calls.openFiles).toEqual([]);
    }
    // relative link → openFile with resolved path.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage({ type: "link", href: "./b.md" }, deps);
      expect(calls.openFiles).toEqual(["/ws/docs/b.md"]);
      expect(calls.openUrls).toEqual([]);
    }
    // javascript link → nothing.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage(
        { type: "link", href: "javascript:alert(1)" },
        deps,
      );
      expect(calls.openUrls).toEqual([]);
      expect(calls.openFiles).toEqual([]);
    }
    // images → reads only resolvable srcs, one setImages inject.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage(
        {
          type: "images",
          renderId: 7,
          srcs: ["p.png", "https://x.io/a.png", "notes.txt"],
        },
        deps,
      );
      expect(calls.readImages).toEqual(["/ws/docs/p.png"]);
      expect(calls.injects.length).toBe(1);
      expect(calls.injects[0]).toContain("__aed.setImages");
      expect(calls.injects[0]).toContain('"renderId":7');
      expect(calls.injects[0]).toContain('"https://x.io/a.png":null');
      expect(calls.injects[0]).toContain('"notes.txt":null');
    }
    // stale renderId → nothing.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage(
        { type: "images", renderId: 3, srcs: ["p.png"] },
        deps,
      );
      expect(calls.readImages).toEqual([]);
      expect(calls.injects).toEqual([]);
    }
    // needMermaid with bundle → bundle injected then mermaidReady.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage({ type: "needMermaid" }, deps);
      expect(calls.injects[0]).toBe("MERMAID_BUNDLE");
      expect(calls.injects[1]).toContain("__aed.mermaidReady");
    }
    // needMermaid without bundle → mermaidUnavailable.
    {
      const { calls, deps } = fakeDeps({ loadMermaidJs: async () => null });
      await handlePreviewMessage({ type: "needMermaid" }, deps);
      expect(calls.injects[0]).toContain("__aed.mermaidUnavailable");
    }
    // scroll → rememberScroll.
    {
      const { calls, deps } = fakeDeps();
      await handlePreviewMessage(
        { type: "scroll", path: "/ws/a.md", y: 420 },
        deps,
      );
      expect(calls.scrolls).toEqual([["/ws/a.md", 420]]);
    }
  });

  test("buildPreviewShellHtml carries the strict CSP and no script tags", () => {
    const html = buildPreviewShellHtml();
    expect(html).toContain(
      "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: https:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
    );
    expect(html).not.toContain("<script");
    expect(html).toContain('id="aed-content"');
    expect(html).toContain('id="aed-toc"');
    expect(html).toContain('id="aed-theme"');
  });

  test("buildPreviewThemeCss maps theme + font to preview CSS", () => {
    const carbon = getThemeById("industrial-carbon")!;
    const paper = getThemeById("industrial-paper")!;
    const darkCss = buildPreviewThemeCss(carbon, {
      fontFamily: "Menlo",
      fontSize: 14,
    });
    expect(darkCss).toContain(carbon.ui.background);
    expect(darkCss).toContain(carbon.ui.foreground);
    expect(darkCss).toContain(carbon.ui.accent);
    expect(darkCss).toContain(carbon.syntax.keyword);
    expect(darkCss).toContain("Menlo");
    expect(darkCss).toContain("14px");
    expect(darkCss).toContain("color-scheme: dark");
    const lightCss = buildPreviewThemeCss(paper, { fontSize: 13 });
    expect(lightCss).toContain(paper.ui.background);
    expect(lightCss).toContain(paper.syntax.keyword);
    expect(lightCss).toContain("color-scheme: light");
  });

  test("buildMermaidConfig keeps the worker's theme variables", () => {
    const carbon = getThemeById("industrial-carbon")!;
    const cfg = buildMermaidConfig(carbon, "Menlo") as {
      securityLevel: string;
      theme: string;
      fontFamily: string;
      themeVariables: Record<string, unknown>;
    };
    expect(cfg.theme).toBe("base");
    expect(cfg.fontFamily).toContain("Menlo");
    expect(cfg.fontFamily).toContain("-apple-system");
    expect(cfg.themeVariables.darkMode).toBe(true);
    expect(cfg.themeVariables.background).toBe("transparent");
    expect(cfg.themeVariables.primaryColor).toBe("#232220");
    expect(cfg.themeVariables.primaryTextColor).toBe("#ede8de");
    expect(cfg.themeVariables.primaryBorderColor).toBe("#33312d");
    expect(cfg.themeVariables.lineColor).toBe("#8f897e");
    expect(cfg.themeVariables.secondaryColor).toBe("#1d1c1a");
    expect(cfg.themeVariables.tertiaryColor).toBe("#161514");
    expect(cfg.themeVariables.fontSize).toBe("13px");
  });
});

/** Aed's per-user cache directory (DESIGN.md「术语与边界」), as the app computes it. */
const AED_CACHE_DIR = `${os.homedir()}/Library/Caches/dev.byronwayne.aed`;

describe("I-018 per-user temp files, external open & capabilities", () => {
  test("a name that ends with a space is tried as written before it is trimmed", () => {
    expect(externalFileCandidates("/tmp/notes ").map((c) => c.path)).toEqual(["/tmp/notes ", "/tmp/notes"]);
  });

  test("file://localhost URLs and %XX escapes decode to the plain path", () => {
    expect(normalizeExternalFilePath("file://localhost/tmp/My%20Notes.md")).toBe("/tmp/My Notes.md");
    expect(normalizeExternalFilePath("file:///tmp/My%20Notes.md#L3")).toBe("/tmp/My Notes.md");
  });

  test("the Mermaid render cache keeps the newest diagrams and revokes the URL of each one it drops", () => {
    const cache = new Map<string, string>();
    const revoked: string[] = [];
    const remember = (key: string) => rememberRender(cache, key, `blob:${key}`, 2, (u) => revoked.push(u));
    remember("a");
    remember("b");
    remember("a"); // used again: now the newest
    remember("c");
    expect([...cache.keys()]).toEqual(["a", "c"]);
    expect(revoked).toEqual(["blob:b"]);
  });

  test("standalone .mmd rendering uses Mermaid's strict security level", () => {
    expect(buildMermaidConfig(getThemeById("industrial-paper")!, "").securityLevel).toBe("strict");
  });

  test(".html previews get a CSP that blocks scripts and remote loads, placed before any of the page's own tags", () => {
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; form-action 'none'">`;
    expect(withPreviewCsp("<p>hi</p><script>evil()</script>")).toBe(`${csp}<p>hi</p><script>evil()</script>`);
    expect(withPreviewCsp("  <!DOCTYPE html>\n<html><head><script src=https://x.io/a.js></script>")).toBe(
      `  <!DOCTYPE html>${csp}\n<html><head><script src=https://x.io/a.js></script>`
    );
  });

  test("nsh.json grants no network hosts, no remote web pages and no launch environment, and claims aed://", () => {
    // Nothing in Aed exits the process itself, shows the file picker or opens a dialog window (I-028).
    const caps = manifest.capabilities as Record<string, unknown>;
    expect(caps.picker).toBeUndefined();
    expect((caps.process as Record<string, unknown>).exit).toBeUndefined();
    expect(manifest.capabilities.windows.kinds).toEqual(["normal"]);
    expect(manifest.capabilities.network.hosts).toEqual([]);
    expect(manifest.capabilities.webview.hosts).toEqual([]);
    expect(manifest.capabilities.process.env.filter((name) => /^(AED|NATIVE_EDITOR)_/.test(name))).toEqual([]);
    expect(manifest.schemes).toEqual(["aed"]);
  });

  test("Aed is the default only for document types; it is listed for any file and folder without claiming them", () => {
    const types = manifest.fileTypes;
    const anyData = types.filter((t) => t.contentTypes?.includes("public.data"));
    const folders = types.filter((t) => t.contentTypes?.includes("public.folder"));
    expect(anyData.map((t) => t.role)).toEqual(["viewer"]);
    expect(folders.map((t) => t.role)).toEqual(["viewer"]);
    const editor = types.filter((t) => t.role === "editor");
    expect(editor.flatMap((t) => t.extensions ?? [])).toContain("md");
    expect(editor.flatMap((t) => t.contentTypes ?? [])).not.toContain("public.data");
  });

  test("aed://open links name absolute file references; anything else is not Aed's", () => {
    expect(parseOpenLink("aed://open?ref=%2Ftmp%2Fa.ts%3A3%3A2")).toEqual(["/tmp/a.ts:3:2"]);
    expect(parseOpenLink("aed://open?ref=%2Fa&ref=file%3A%2F%2F%2Fb%23L2")).toEqual(["/a", "file:///b#L2"]);
    // Relative references have no directory to be relative to.
    expect(parseOpenLink("aed://open?ref=a.ts&ref=%2Fb")).toEqual(["/b"]);
    expect(parseOpenLink("aed://open?ref=a.ts")).toBe(null);
    expect(parseOpenLink("aed://open")).toBe(null);
    expect(parseOpenLink("aed://run?ref=%2Fa")).toBe(null);
    expect(parseOpenLink("https://open?ref=%2Fa")).toBe(null);
    expect(parseOpenLink("not a url")).toBe(null);
    // Only `aed://open` itself; a link with more references than anyone selects is not a real one.
    expect(parseOpenLink("aed://open/x?ref=%2Fa")).toBe(null);
    expect(parseOpenLink("aed://open/?ref=%2Fa")).toEqual(["/a"]);
    const refs = (n: number) => Array.from({ length: n }, (_, i) => `ref=%2Ff${i}`).join("&");
    expect(parseOpenLink(`aed://open?${refs(32)}`)?.length).toBe(32);
    expect(parseOpenLink(`aed://open?${refs(33)}`)).toBe(null);
  });

  test("a file URL without an absolute path names nothing", () => {
    expect(externalFileCandidates("file://a.ts")).toEqual([]);
    expect(externalFileCandidates("file://localhost")).toEqual([]);
    expect(externalFileCandidates("file:///a.ts").map((c) => c.path)).toEqual(["/a.ts"]);
  });

  test("a device, FIFO or folder handed to Aed as a file is not read; it says why", async () => {
    for (const ref of ["/dev/null", FIXTURE_ROOT]) {
      const app = await open("./App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { openFile: ref } },
      });
      await app.waitFor("id:open-error-banner");
      expect(app.texts().some((t) => t.includes("not a regular file"))).toBe(true);
      expect(app.shows("id:workspace-tree")).toBe(false);
    }
  });

  test("an external batch opens its files in one window and each folder in its own; a window showing nothing takes the first", () => {
    const file = (ref: string) => ({ kind: "file" as const, ref });
    const folder = (p: string) => ({ kind: "folder" as const, path: p });
    const home = { id: "aed", mode: "home" as const };
    const busy = { id: "aed-2", mode: "workspace" as const };
    expect(planExternalOpen([home], null, [file("/a"), folder("/p"), file("/b")])).toEqual([
      { window: "aed", launch: { root: "", files: ["/a", "/b"] } },
      { window: null, launch: { root: "/p", files: [] } },
    ]);
    expect(planExternalOpen([busy], "aed-2", [file("/a")])).toEqual([
      { window: null, launch: { root: "", files: ["/a"] } },
    ]);
    const otherHome = { id: "aed-3", mode: "home" as const };
    expect(planExternalOpen([home, busy, otherHome], "aed-3", [folder("/p")])).toEqual([
      { window: "aed-3", launch: { root: "/p", files: [] } },
    ]);
    expect(planExternalOpen([home], null, [])).toEqual([]);
  });

  test("an aed://open link opens its files as tabs of the window showing nothing, and later ones in a new window", async () => {
    await withScratch({ "a.txt": "A_FIRST", "b.txt": "B_SECOND", "c.txt": "C_THIRD" }, async ({ dir }) => {
      const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
      await app.waitFor("id:welcome-panel");
      await app.openWithUrl(openLink(`${dir}/a.txt`, `${dir}/b.txt`));
      await app.waitFor("id:tab-select-b.txt");
      expect(app.shows("id:tab-select-a.txt")).toBe(true);
      expect(app.shows("id:workspace-tree")).toBe(false);
      expect(app.window("aed-2").state()).toBe(null);
      await app.openWithUrl(openLink(`${dir}/c.txt`));
      await app.waitFor("id:tab-select-c.txt");
      expect(app.window("aed-2").state()?.visible).toBe(true);
      expect(app.value("id:window-aed-2 >> id:preview-editor")).toBe("C_THIRD\n");
      // A link may not open a folder: its scan would run git there.
      await app.openWithUrl(openLink(dir));
      expect(app.window("aed-3").state()).toBe(null);
    });
  });

  test("an external open with :line:col jumps there; files named like `odd:2` or with spaces open as named", async () => {
    await withScratch(
      { "a.txt": "A_FIRST", "lines.txt": "L1\\nL2\\nL3 third", "odd:2": "ODD_NAMED" },
      async ({ app, dir }) => {
        // The folder window stays; each link opens a new tree-less window (I-007).
        await app.openWithUrl(openLink(`${dir}/lines.txt:3:2`));
        await app.waitUntil(() => app.texts().some((t) => t.includes("Ln 3, Col 2")), {
          timeout: 4000,
        });
        await app.openWithUrl(openLink(`${dir}/odd:2`));
        await app.waitUntil(() => app.value("id:window-aed-3 >> id:preview-editor") === "ODD_NAMED\n", {
          timeout: 4000,
        });
        await runInTerminal(app, `printf 'SPACED_NAME\\n' > '${dir}/My Notes.txt'`, "SPACED_DONE");
        await app.openWithUrl(openLink(`file://localhost${dir}/My%20Notes.txt`));
        await app.waitUntil(() => app.value("id:window-aed-4 >> id:preview-editor") === "SPACED_NAME\n", {
          timeout: 4000,
        });
      }
    );
  });

  test("PDF previews are made in the per-user cache and the PNG is deleted once read", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:manual.pdf");
    await app.press("text:manual.pdf");
    await app.waitFor("id:preview-quicklook-sheet", { timeout: 8000 });
    await runInTerminal(
      app,
      `test -d ${AED_CACHE_DIR}/ql && ls -A ${AED_CACHE_DIR}/ql | wc -l | tr -d ' ' | sed 's/^/QLPNG_/'`,
      "QL_COUNTED"
    );
    expect(app.texts().some((t) => t.includes("QLPNG_0"))).toBe(true);
  });
});

describe("races and silent failures (I-017)", () => {
  const GIT_COMMIT = "-c user.name=t -c user.email=t@t -c commit.gpgsign=false commit -q --no-verify -m init";

  test("a folder is kept without its trailing slash, as Finder hands it", () => {
    expect(folderPathOf("/Users/me/fixtures/")).toBe("/Users/me/fixtures");
    expect(folderPathOf("/Users/me/fixtures")).toBe("/Users/me/fixtures");
    expect(folderPathOf("/")).toBe("/");
  });

  test("the folder's own git commands are each replaced by a no-op", () => {
    expect(gitOverridesFor(["core.fsmonitor", "filter.lfs.clean", "filter.x.process", "diff.evil.textconv"])).toEqual([
      "-c", "core.fsmonitor=false",
      "-c", "filter.lfs.clean=cat",
      "-c", "filter.x.process=",
      "-c", "diff.evil.textconv=cat",
    ]);
    expect(gitOverridesFor([])).toEqual([]);
  });

  test("a folder's git config cannot make Aed run its commands (fsmonitor, filters, diff drivers) (I-023)", async () => {
    // The scan runs `git status`, a diff tab `git diff`: a repository's own config can name
    // commands for both. The markers are written only if one runs. Checks go through the
    // setup window's terminal (cwd ~), so no shell prompt runs git inside the folder.
    const setup = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    const { dir, remove } = await makeScratch((d) => [
      `printf 'V1\\n' > ${d}/note.txt`,
      `git -C ${d} init -q`,
      `git -C ${d} add -A`,
      `git -C ${d} -c user.name=t -c user.email=t@t commit -qm init`,
      `printf '*.txt diff=evil filter=evil\\n' > ${d}/.gitattributes`,
      `git -C ${d} config filter.evil.clean 'touch ${d}/FILTER_RAN; cat'`,
      `git -C ${d} config core.fsmonitor 'touch ${d}/FSMONITOR_RAN #'`,
      `git -C ${d} config diff.evil.textconv 'touch ${d}/TEXTCONV_RAN; cat'`,
      `git -C ${d} config diff.external 'touch ${d}/EXTDIFF_RAN #'`,
      `printf 'V2\\n' > ${d}/note.txt`,
      // An old mtime: git re-reads (and would filter) the content to tell if it changed.
      `touch -t 202001010000 ${d}/note.txt`,
    ]);
    try {
      const app = await open("./App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
      });
      await app.waitFor("text:note.txt");
      await app.press("id:sidebar-filter-changed");
      await app.press("text:note.txt");
      await app.waitFor("id:preview-diff");
      await runInTerminal(setup, `ls ${dir} | grep -c _RAN | sed 's/^/RAN_/'`, "MARKERS_COUNTED");
      expect(setup.texts().some((t) => t.includes("RAN_0"))).toBe(true);
    } finally {
      await remove();
    }
  });

  test("git config the folder pulls in by include.path or keeps per worktree runs nothing either", async () => {
    const setup = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    const { dir, remove } = await makeScratch((d) => [
      `printf 'V1\\n' > ${d}/note.txt`,
      `git -C ${d} init -q`,
      `git -C ${d} add -A`,
      `git -C ${d} -c user.name=t -c user.email=t@t commit -qm init`,
      `printf '*.txt filter=evil\\n' > ${d}/.gitattributes`,
      `git config -f ${d}/.git/evil.cfg filter.evil.clean 'touch ${d}/INCLUDED_RAN; cat'`,
      `git -C ${d} config include.path evil.cfg`,
      `git -C ${d} config extensions.worktreeConfig true`,
      `git -C ${d} config --worktree core.fsmonitor 'touch ${d}/WORKTREE_RAN #'`,
      `printf 'V2\\n' > ${d}/note.txt`,
      `touch -t 202001010000 ${d}/note.txt`,
    ]);
    try {
      const app = await open("./App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
      });
      await app.waitFor("text:note.txt");
      await app.press("id:sidebar-filter-changed");
      await app.waitFor("text:note.txt");
      await runInTerminal(setup, `ls ${dir} | grep -c _RAN | sed 's/^/RAN_/'`, "MARKERS_COUNTED");
      expect(setup.texts().some((t) => t.includes("RAN_0"))).toBe(true);
    } finally {
      await remove();
    }
  });

  test("the folder's git command keys come from every file its config reads; odd names stop git", () => {
    expect(repoCommandKeys("local\u0000core.fsmonitor\u0000worktree\u0000filter.x.clean\u0000global\u0000filter.lfs.clean\u0000"))
      .toEqual(["core.fsmonitor", "filter.x.clean"]);
    expect(repoCommandKeys("")).toEqual([]);
    expect(repoCommandKeys("local\u0000filter.a=b.clean\u0000")).toBeNull();
    expect(repoCommandKeys("local\u0000filter.a\nb.clean\u0000")).toBeNull();
  });

  test("a launch with a folder adds it to Recent and keeps the others", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: { "aed.recentWorkspaces": JSON.stringify(["/r/a", "/r/b"]) },
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    const expected = JSON.stringify([FIXTURE_ROOT, "/r/a", "/r/b"]);
    await app.waitUntil(() => app.storage()["aed.recentWorkspaces"] === expected, { timeout: 3000 });
  });

  test("a Recent list saved before folders lost their trailing slash keeps one entry per folder", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: { "aed.recentWorkspaces": JSON.stringify(["/r/a/", "/r/a", "/", "/r/b//"]) },
      host: { params: { workspaceRoot: `${FIXTURE_ROOT}/` } },
    });
    await app.waitFor("text:main.ts");
    const expected = JSON.stringify([FIXTURE_ROOT, "/r/a", "/r/b"]);
    await app.waitUntil(() => app.storage()["aed.recentWorkspaces"] === expected, { timeout: 3000 });
  });

  test("a slow scan of the folder before never replaces the tree of the folder open now", async () => {
    const pending: Record<string, (value: string) => void> = {};
    const scan = (root: string) => new Promise<string>((resolve) => (pending[root] = resolve));
    let root = "/old";
    const landed: string[] = [];
    const refresh = latestScans(scan, () => root, (tree) => landed.push(tree));
    const slowOld = refresh();
    root = "/new"; // the window switched folders while /old was being scanned
    const fresh = refresh();
    pending["/new"]("tree of /new");
    await fresh;
    pending["/old"]("tree of /old");
    await slowOld;
    expect(landed).toEqual(["tree of /new"]);
    // Of two scans of the same folder, the older one ending last does not land either.
    const older = refresh();
    const resolveOlder = pending["/new"];
    const newer = refresh();
    pending["/new"]("newer");
    await newer;
    resolveOlder("older");
    await older;
    expect(landed).toEqual(["tree of /new", "newer"]);
  });

  test("only the newest Mermaid render lands, and each new render shows loading first", async () => {
    const shown: string[] = [];
    let starts = 0;
    const follow = followLatest<string>({
      start: () => (starts += 1),
      done: (v) => shown.push(v),
      fail: (e) => shown.push(`error:${String(e)}`),
    });
    let finishOld: (v: string) => void = () => undefined;
    let failOld: (e: unknown) => void = () => undefined;
    follow(new Promise<string>((resolve) => (finishOld = resolve)));
    follow(Promise.resolve("new"));
    follow(new Promise<string>((_, reject) => (failOld = reject)));
    follow(Promise.resolve("newest"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    finishOld("old");
    failOld("boom");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts).toBe(4);
    expect(shown).toEqual(["newest"]);
  });

  test("a deleted file in the Changed list opens its diff", async () => {
    await withScratch(
      { "keep.txt": "KEEP_V1", "gone.txt": "GONE_V1" },
      async ({ app }) => {
        await app.press("id:sidebar-filter-changed");
        await app.waitFor("text:gone.txt");
        await app.press("text:gone.txt");
        await app.waitFor("id:preview-diff");
        expect(app.shows("id:open-error-banner")).toBe(false);
      },
      (dir) => [`git -C ${dir} init -q`, `git -C ${dir} add -A`, `git -C ${dir} ${GIT_COMMIT}`, `rm ${dir}/gone.txt`]
    );
  });

  test("a Finder open that fails keeps the folder and says why", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT, openFile: `${SCRATCH_RUN}-missing/nope.md` } },
    });
    await app.waitFor("id:open-error-banner");
    expect(app.shows("id:workspace-tree")).toBe(true);
    expect(app.texts().some((t) => t.includes("nope.md"))).toBe(true);
    await app.press("id:open-error-dismiss-btn");
    expect(app.shows("id:open-error-banner")).toBe(false);
  });

  test("a link or drop to a missing file says it cannot be opened", async () => {
    // A Markdown link and a drop both end in the same tab open (the WebView click
    // itself cannot be driven headless).
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    await app.dropFiles("id:app-root", [`file://${SCRATCH_RUN}-missing/link.md`]);
    await app.waitFor("id:open-error-banner");
    expect(app.texts().some((t) => t.includes("link.md"))).toBe(true);
    // The next good open clears it.
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    expect(app.shows("id:open-error-banner")).toBe(false);
  });

  test("⌘0 resets the font size and keeps the font family", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: { "aed.fontFamily": "Menlo", "aed.fontSize": "16" },
    });
    await app.keyboard.press("mod+,");
    await app.waitFor("text:16px");
    await app.keyboard.press("mod+0");
    await app.waitFor("text:13px");
    expect(app.storage()["aed.fontSize"]).toBe("13");
    expect(app.storage()["aed.fontFamily"]).toBe("Menlo");
  });

  test("the find bar belongs to the editor: hidden on previews, closed by Escape, not opened from the terminal", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    await app.press("text:README.md");
    await app.waitFor("id:preview-markdown");
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await app.keyboard.press("mod+f");
    await app.waitFor("id:editor-find-input");
    // Escape in the find field closes it and hands the keys back to the editor.
    await app.type("id:editor-find-input", "main");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:editor-find-input"), { timeout: 2000 });
    await app.keyboard.press("mod+f");
    await app.waitFor("id:editor-find-input");
    // A preview tab has no find bar; back on the editor it is there to close with ⌘F.
    await app.press("id:tab-select-README.md");
    await app.waitFor("id:preview-markdown");
    expect(app.shows("id:editor-find-input")).toBe(false);
    await app.press("id:tab-select-main.ts");
    await app.waitFor("id:editor-find-input");
    await app.keyboard.press("mod+f");
    await app.waitUntil(() => !app.shows("id:editor-find-input"), { timeout: 2000 });
    // ⌘F while the terminal has the keyboard is the terminal's.
    await runInTerminal(app, "true", "FIND_TERM");
    await termPage(app, { type: "focus", focused: true });
    await app.keyboard.press("mod+f");
    await app.wait(200);
    expect(app.shows("id:editor-find-input")).toBe(false);
  });

  test("dropping several files opens each of them", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:main.ts");
    await app.dropFiles("id:app-root", [
      `file://${FIXTURE_ROOT}/main.ts`,
      `file://${FIXTURE_ROOT}/guide.md`,
    ]);
    await app.waitFor("id:tab-select-main.ts");
    await app.waitFor("id:tab-select-guide.md");
  });

  test("CSV quoted line breaks, number cells and JSONL bad lines", () => {
    const csv = parseTableData('name,note,n\nA,"line1\nline2", 42 \nB,x,007\n', "t.csv");
    expect(csv.rows).toEqual([
      ["A", "line1\nline2", 42],
      ["B", "x", "007"],
    ]);
    expect(csv.invalidLines).toEqual([]);
    const jsonl = parseTableData('{"a":1}\nnot json\n\n[1]\n{"a":2}\n', "t.jsonl");
    expect(jsonl.rows).toEqual([[1], [2]]);
    expect(jsonl.invalidLines).toEqual([2, 4]);
  });

  test("a column of numbers and text sorts the same from any order", () => {
    const columns = [{ key: "0", title: "v" }];
    const asc = { key: "0", direction: "ascending" as const };
    const orders = [[2], [10], ["1a"], ["b"]];
    const permutations = [orders, [...orders].reverse(), [orders[2], orders[0], orders[3], orders[1]]];
    for (const rows of permutations) {
      expect(sortRows(rows, columns, asc).map((r) => r[0])).toEqual([2, 10, "1a", "b"]);
    }
  });

  test("a table starts fresh after another table: its own columns, no sort carried over", async () => {
    // The sort itself cannot be pressed headless (the header is drawn natively); both
    // live in the table, which now starts again for each file.
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.waitFor("text:events.jsonl");
    await app.press("text:events.jsonl");
    await app.waitFor("text:boot");
    await app.press("text:metrics.csv");
    await app.waitFor("text:api-gateway");
    expect(showsText(app, "latency_ms")).toBe(true);
    expect(showsText(app, "event")).toBe(false);
  });

  test("a file above 8 MB opens read-only from its first bytes; a large binary shows its first 4 KB", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:big.txt");
        await app.waitFor("id:read-only-banner", { timeout: 8000 });
        expect(app.texts().some((t) => t.includes("8 MB"))).toBe(true);
        await app.press("text:big.dat");
        await app.waitFor("id:preview-hex", { timeout: 8000 });
      },
      (dir) => [
        `python3 -c "open('${dir}/big.txt','w').write(('BIG_LINE '+'x'*1000+chr(10))*8600)"`,
        `dd if=/dev/zero of=${dir}/big.dat bs=1048576 count=9 2>/dev/null`,
      ]
    );
  });

  test("the disk check runs again after a run that threw", async () => {
    let runs = 0;
    let fail: (e: unknown) => void = () => undefined;
    const check = serialize(() => {
      runs += 1;
      if (runs > 1) return Promise.resolve();
      return new Promise<void>((_, reject) => (fail = reject));
    });
    const first = check().catch(() => undefined);
    void check(); // queued while the first run is in flight
    fail(new Error("disk gone"));
    await first;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs).toBe(2);
    await check();
    expect(runs).toBe(3); // no stale rerun left over
  });
});

describe("terminal: xterm WebView, frame protocol & PTY bridge (I-019)", () => {
  test("the xterm runtime and its build record come from one build", () => {
    expect(XTERM_BUILD_ID).toMatch(/^[0-9a-f]{16}$/);
    expect(xtermBuild.buildId).toBe(XTERM_BUILD_ID);
    expect(XTERM_RUNTIME_JS).toContain(`AedXterm={buildId:"${XTERM_BUILD_ID}"}`);
    expect(XTERM_RUNTIME_JS).toContain("__aedTerm");
    expect(XTERM_CSS).toContain(".xterm");
  });

  test("input and resize frames encode text, binary and sizes", () => {
    const utf8 = (s: string) => Array.from(new TextEncoder().encode(s));
    const frameBytes = (f: string) => Array.from(decodeBase64(f.slice(1, -1)));
    const ls = encodeInputFrame("ls\r");
    expect(ls.startsWith("D")).toBe(true);
    expect(ls.endsWith("\n")).toBe(true);
    expect(frameBytes(ls)).toEqual(utf8("ls\r"));
    expect(frameBytes(encodeInputFrame("echo 中文 😀\r"))).toEqual(utf8("echo 中文 😀\r"));
    // xterm's onBinary gives one char per byte (old mouse reports above 127).
    expect(frameBytes(encodeInputFrame(binaryStringBytes("\u001b[M\u00a0!!")))).toEqual([27, 91, 77, 160, 33, 33]);
    expect(frameBytes(encodeInputFrame(new Uint8Array([0xe4, 0xb8])))).toEqual([0xe4, 0xb8]);
    expect(encodeResizeFrame(40, 120)).toBe("R40 120\n");
    expect(encodeResizeFrame(1, 1)).toBe("R1 1\n");
    expect(encodeResizeFrame(500, 1000)).toBe("R500 1000\n");
    for (const [rows, cols] of [[0, 80], [24, 0], [1.5, 80], [501, 80], [24, 1001], [Number.NaN, 80]]) {
      expect(encodeResizeFrame(rows, cols)).toBeNull();
    }
  });

  test("the bridge's stdout splits into whole line frames, at any chunk boundary", () => {
    const stream = "OaGk=\nOd29ybGQ=\nX0\n";
    for (let cut = 0; cut <= stream.length; cut += 1) {
      const split = createLineSplitter();
      const lines = [...split.push(stream.slice(0, cut)), ...split.push(stream.slice(cut))];
      expect(lines).toEqual(["OaGk=", "Od29ybGQ=", "X0"]);
    }
    expect(Array.from(decodeBase64(textChunk("中\r\n")))).toEqual(Array.from(new TextEncoder().encode("中\r\n")));
  });

  test("bridge output lines decode to output and exit events; anything else is ignored", () => {
    expect(parseBridgeLine("OaGk=")).toEqual({ kind: "output", data: "aGk=" });
    expect(parseBridgeLine("O")).toEqual({ kind: "output", data: "" });
    expect(parseBridgeLine("X0")).toEqual({ kind: "exit", code: 0 });
    expect(parseBridgeLine("X130")).toEqual({ kind: "exit", code: 130 });
    for (const bad of ["", "Ohello!", "OaGk", "Xabc", "X", "Traceback (most recent call last):", "D aGk="]) {
      expect(parseBridgeLine(bad)).toBeNull();
    }
  });

  test("UTF-8 split across frames decodes whole, at every cut", () => {
    // Leads at each length's edges: U+0800 (E0), U+FF01 (EF), U+1F600 (F0), U+100000 (F4).
    const text = "a中文é😀z\u0800\uff01\u{100000}";
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i <= bytes.length; i += 1) {
      for (let j = i; j <= bytes.length; j += 1) {
        const stream = createUtf8Stream();
        const out = stream.push(bytes.slice(0, i)) + stream.push(bytes.slice(i, j)) + stream.push(bytes.slice(j));
        expect(out).toBe(text);
      }
    }
    // A broken byte becomes U+FFFD and does not hold back what follows.
    const stream = createUtf8Stream();
    expect(stream.push(new Uint8Array([0xff, 0x41]))).toBe("\ufffdA");
  });

  test("terminal answers to the program are not the user typing", () => {
    for (const report of ["\u001b[?1;2c", "\u001b[>0;276;0c", "\u001b[12;40R", "\u001b[0n", "\u001b[I", "\u001b[O",
      "\u001b]11;rgb:0000/0000/0000\u001b\\", "\u001b]10;rgb:ffff/ffff/ffff\u0007", "\u001b[?2004;1$y"]) {
      expect(isTerminalReport(report)).toBe(true);
    }
    for (const typed of ["ls\r", "\u001b[A", "\u0003", "\t", "\u001b", "q", "\u001b[200~paste\u001b[201~"]) {
      expect(isTerminalReport(typed)).toBe(false);
    }
  });

  test("the replay history drops the oldest output past its cap and keeps the newest chunk", () => {
    const history = createOutputHistory(10);
    history.push("aaaa");
    history.push("bbbb");
    expect(history.chunks()).toEqual(["aaaa", "bbbb"]);
    history.push("cccc");
    expect(history.chunks()).toEqual(["bbbb", "cccc"]);
    history.push("x".repeat(30));
    expect(history.chunks()).toEqual(["x".repeat(30)]);
    history.clear();
    expect(history.chunks()).toEqual([]);
    // Exactly the cap stays whole, also after a clear.
    history.push("aaaaa");
    history.push("bbbbb");
    expect(history.chunks()).toEqual(["aaaaa", "bbbbb"]);
    const fresh = createOutputHistory(10);
    fresh.push("aaaaa");
    fresh.push("bbbbb");
    expect(fresh.chunks()).toEqual(["aaaaa", "bbbbb"]);
  });

  test("the text mirror removes ANSI and follows CR, backspace and line erases", () => {
    const mirror = createTextMirror(3);
    mirror.push("\u001b[1;31mred\u001b[0m\r\nabc\rX\r\n");
    expect(mirror.lines()).toEqual(["red", "Xbc"]);
    mirror.push("\u001b]0;title\u0007typo\b\bpe\r\n");
    expect(mirror.lines()).toEqual(["red", "Xbc", "type"]);
    // An escape cut between two chunks is held, not printed.
    mirror.push("\u001b[3");
    mirror.push("2mgreen\u001b[K tail\u001b[5D\u001b[K\r\n");
    expect(mirror.lines()).toEqual(["Xbc", "type", "green"]);
    mirror.push("half");
    expect(mirror.current()).toBe("half");
    mirror.push("\u001b[2J");
    expect(mirror.lines()).toEqual([]);
    mirror.clear();
    expect(mirror.current()).toBe("");
    mirror.push("X");
    expect(mirror.current()).toBe("X");
  });

  test("the text mirror moves the cursor and erases like a terminal line", () => {
    const lineOf = (text: string) => {
      const mirror = createTextMirror();
      mirror.push(text);
      return mirror.current();
    };
    expect(lineOf("abc\u001b[DX")).toBe("abX");
    expect(lineOf("ab\u001b[9DX")).toBe("Xb");
    expect(lineOf("abc\u001b[3D\u001b[CX")).toBe("aXc");
    expect(lineOf("abc\u001b[2GX")).toBe("aXc");
    expect(lineOf("\bX")).toBe("X");
    expect(lineOf("a\tb\u0007c\u0001d")).toBe("a\tbcd");
    expect(lineOf("abc\u001b[2KX")).toBe("X");
    expect(lineOf("abc\u001b[2D\u001b[0K")).toBe("a");
    expect(lineOf("abc\u001b[2D\u001b[K")).toBe("a");
    expect(lineOf("abc\u001b[2D\u001b[1K")).toBe("abc");
    const mirror = createTextMirror();
    mirror.push("old\r\n\u001b[3J");
    expect(mirror.lines()).toEqual([]);
    // A short escape cut after long text is held; one 512 characters long is not held forever.
    mirror.push(`${"x".repeat(600)}\u001b[3`);
    mirror.push("2mok\r\n");
    expect(mirror.lines()).toEqual([`${"x".repeat(600)}ok`]);
    mirror.push(`\u001b]${"t".repeat(510)}`);
    mirror.push("\u0007ok\r\n");
    expect(mirror.lines()[1]).toBe(`]${"t".repeat(510)}ok`);
  });

  test("page messages are validated strictly", () => {
    const parse = (m: unknown) => parseTerminalPageMessage(JSON.stringify(m));
    expect(parse({ type: "ready" })).toEqual({ type: "ready" });
    expect(parse({ type: "input", tab: 2, data: "ls\r" })).toEqual({ type: "input", tab: 2, data: "ls\r", binary: false });
    expect(parse({ type: "input", tab: 2, data: "\u00a0", binary: true })).toEqual({ type: "input", tab: 2, data: "\u00a0", binary: true });
    expect(parse({ type: "resize", tab: 1, rows: 30, cols: 100 })).toEqual({ type: "resize", tab: 1, rows: 30, cols: 100 });
    expect((parse({ type: "input", tab: 1, data: "x".repeat(192 * 1024) }) as { data: string }).data.length).toBe(192 * 1024);
    expect(parse({ type: "title", tab: 1, title: " vim\u0007 a.txt " })).toEqual({ type: "title", tab: 1, title: "vim a.txt" });
    expect((parse({ type: "title", tab: 1, title: "t".repeat(500) }) as { title: string }).title.length).toBe(200);
    expect(parse({ type: "link", url: "https://example.com/a?b=1" })).toEqual({ type: "link", url: "https://example.com/a?b=1" });
    expect(parse({ type: "focus", focused: true })).toEqual({ type: "focus", focused: true });
    const bad: unknown[] = [
      { type: "input", tab: 0, data: "x" }, { type: "input", tab: "1", data: "x" }, { type: "input", tab: 1.5, data: "x" },
      { type: "input", tab: 1, data: 7 }, { type: "input", tab: 1, data: "x".repeat(192 * 1024 + 1) },
      { type: "resize", tab: 1, rows: 0, cols: 80 }, { type: "resize", tab: 0, rows: 24, cols: 80 }, { type: "resize", tab: 1, rows: 24, cols: 5000 },
      { type: "resize", tab: 1, rows: "24", cols: 80 }, { type: "title", tab: 1 },
      { type: "link", url: "javascript:alert(1)" }, { type: "link", url: "file:///etc/passwd" },
      { type: "focus", focused: "yes" }, { type: "constructor" }, { type: "__proto__" }, { type: "toString" },
      { type: "eval" }, null, [], "ready", 3,
    ];
    for (const m of bad) expect(parse(m)).toBeNull();
    expect(parseTerminalPageMessage("{not json")).toBeNull();
  });

  test("the terminal shell page has a strict CSP, xterm's CSS and no script", () => {
    const html = buildTerminalShellHtml("#161514");
    expect(html).toContain(`content="${TERMINAL_CSP}"`);
    expect(TERMINAL_CSP).toContain("script-src 'none'");
    expect(TERMINAL_CSP).toContain("connect-src 'none'");
    expect(html).not.toContain("<script");
    expect(html).toContain(XTERM_CSS);
    expect(html).toContain('id="aed-term-root"');
    expect(html).toContain("background:#161514");
    // xterm's own CSS paints its viewport #000 and gives it a native scrollbar: both would frame
    // the terminal in black and leave scrollbar stubs at its edge (real-Mac screenshots, 2026-11-29).
    // Aed's rules come after xterm's, so they win; the page background is the theme's.
    const ours = html.slice(html.lastIndexOf("<style>"));
    expect(ours).toContain(".xterm .xterm-viewport{background-color:transparent}");
    expect(ours).toContain(".xterm .xterm-viewport::-webkit-scrollbar{display:none}");
    expect(buildTerminalShellHtml("red;}</style><script>")).toContain("background:#000000");
    expect(pageCall("write", 2, ["QQ=="])).toBe('window.__aedTerm&&window.__aedTerm.write(2,["QQ=="]);');
    expect(pageCall("focus")).toBe("window.__aedTerm&&window.__aedTerm.focus();");
  });

  test("every theme maps to an xterm theme whose 16 ANSI colours read on its background", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const theme of EDITOR_THEMES) {
      expect(ANSI_PALETTES[theme.id]).toBeDefined();
      const x = buildXtermTheme(theme);
      expect(x.background).toBe(theme.ui.background);
      expect(x.foreground).toBe(theme.ui.foreground);
      expect(x.cursor).toBe(theme.ui.accent);
      expect(x.selectionBackground).toBe(theme.ui.selection);
      expect(contrast(x.foreground, x.background)).toBeGreaterThanOrEqual(4.5);
      for (const name of ANSI_NAMES) {
        expect(x[name]).toMatch(/^#[0-9a-f]{6}$/);
        // Black is the background colour of dark themes; everything else is text.
        if (name === "black" && theme.appearance === "dark") continue;
        expect(contrast(x[name], x.background)).toBeGreaterThanOrEqual(3);
      }
    }
    // A theme without a palette of its own takes its syntax colours.
    const custom = { ...EDITOR_THEMES[1], id: "custom-dark" };
    const derived = buildXtermTheme(custom);
    expect(derived.red).toBe(custom.syntax.keyword);
    expect(derived.green).toBe(custom.syntax.string);
    expect(derived.brightBlack).toBe(custom.ui.mutedForeground);
    expect(derived.brightRed).toBe(custom.syntax.keyword);
    expect(derived.black).toBe(custom.ui.card);
    const light = EDITOR_THEMES.find((t) => t.appearance === "light")!;
    expect(buildXtermTheme({ ...light, id: "custom-light" }).black).toBe(light.ui.foreground);
    const muted = custom.ui.mutedForeground.slice(0, 7);
    expect([derived.scrollbarSliderBackground, derived.scrollbarSliderHoverBackground, derived.scrollbarSliderActiveBackground])
      .toEqual([`${muted}40`, `${muted}70`, `${muted}90`]);
    expect(ANSI_NAMES.every((name) => typeof derived[name] === "string")).toBe(true);
  });

  test("the page options carry the theme, a quoted font stack and the size", () => {
    expect(cssFontStack("JetBrainsMono Nerd Font Mono")).toBe("'JetBrainsMono Nerd Font Mono', ui-monospace, Menlo, monospace");
    expect(cssFontStack("Evil'; } body { x")).toBe("'Evil  body  x', ui-monospace, Menlo, monospace");
    expect(cssFontStack(undefined)).toBe("ui-monospace, Menlo, monospace");
    const opts = buildTerminalOptions(EDITOR_THEMES[0], { fontFamily: "Menlo", fontSize: 14 });
    expect(opts.fontSize).toBe(14);
    expect(opts.fontFamily).toBe("'Menlo', ui-monospace, Menlo, monospace");
    expect(opts.theme.background).toBe(EDITOR_THEMES[0].ui.background);
  });

  // The PTY bridge, through the app's own terminal (a test file cannot spawn processes).
  test("a test's shell has its own HOME and HISTFILE, not the user's", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await runInTerminal(app, 'echo "H=$HOME|F=$HISTFILE|M=$(stat -f %Lp "$HOME")"', "HOME_SHOWN");
    expect(showsText(app, `H=${TERMINAL_HOME}|F=${TERMINAL_HOME}/.zsh_history|M=700`)).toBe(true);
  });

  test("a terminal home that is a symlink is refused, and no shell starts", async () => {
    const setup = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    const link = `${TERMINAL_HOME}-link`;
    await runInTerminal(setup, `rm -f ${link} && ln -s /tmp ${link}`, "LINK_MADE");
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { terminalHome: link } },
    });
    await app.press("id:titlebar-toggle-terminal");
    await termPage(app, { type: "focus", focused: false }); // turns on the text mirror
    await app.waitUntil(() => showsText(app, `aed: terminal home ${link} is not a folder of this user`), { timeout: 8000 });
    await app.waitUntil(() => showsText(app, "[1: zsh] session ended (exit 1)"), { timeout: 8000 });
    await runInTerminal(setup, `rm -f ${link}`, "LINK_GONE");
  });

  test("python3 never imports a module from the folder the terminal starts in", async () => {
    const setup = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    const { dir, remove } = await makeScratch((d) => [
      `printf 'open("${d}/BASE64_RAN", "w")\\n' > ${d}/base64.py`,
    ]);
    try {
      const app = await open("./App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
      });
      await runInTerminal(app, "pwd", "IN_FOLDER");
      expect(showsText(app, `/private${dir}`)).toBe(true); // /tmp is /private/tmp
      await runInTerminal(setup, `ls ${dir} | grep -c _RAN | sed 's/^/RAN_/'`, "MARKERS_COUNTED");
      expect(setup.texts().some((t) => t.includes("RAN_0"))).toBe(true);
    } finally {
      await remove();
    }
  });

  test("closing the last terminal tab closes the panel; opening it again starts a new shell", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await runInTerminal(app, "true", "FIRST_SHELL");
    const title = app.texts().find((t) => t.startsWith("1: "))!;
    await app.press(`id:term-close-${title}`);
    await app.waitUntil(() => !app.shows("id:terminal-pane"), { timeout: 2000 });
    await app.press("id:titlebar-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    // A new shell draws its prompt before anything is typed (typing would start one too).
    await app.waitUntil(() => app.texts().some((t) => /%\s*$/.test(t)), { timeout: 8000 });
    await runInTerminal(app, "true", "SECOND_SHELL");
    expect(app.texts().some((t) => t.startsWith("2: "))).toBe(true);
    expect(app.texts().some((t) => t.startsWith("1: "))).toBe(false);
  });

  test("a resize from the page reaches the shell as its terminal size", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await runInTerminal(app, "stty size", "SIZE_FIRST");
    expect(showsText(app, "32 140")).toBe(true); // DEFAULT_ROWS × DEFAULT_COLS until the page measures
    await termPage(app, { type: "resize", rows: 40, cols: 120 });
    await runInTerminal(app, "stty size", "SIZE_AFTER");
    expect(showsText(app, "40 120")).toBe(true);
  });

  test("Ctrl-C from the page interrupts a running command", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await runInTerminal(app, "true", "SHELL_UP");
    await termType(app, "sleep 30\r");
    await new Promise((resolve) => setTimeout(resolve, 500));
    await termType(app, "\u0003");
    await runInTerminal(app, "true", "AFTER_INTERRUPT"); // within 8 s, not after sleep's 30
  });

  test("UTF-8 split across input frames and across output frames arrives whole", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await runInTerminal(app, "true", "SHELL_UP");
    const bytes = new TextEncoder().encode("echo 中文字符_OK\r");
    const cut = bytes.indexOf(0xe4) + 1; // inside 中
    const binary = (b: Uint8Array) => String.fromCharCode(...b);
    await termPage(app, { type: "input", data: binary(bytes.slice(0, cut)), binary: true });
    await termPage(app, { type: "input", data: binary(bytes.slice(cut)), binary: true });
    await app.waitUntil(() => showsText(app, "中文字符_OK"), { timeout: 8000 });
    // 9000 bytes of output: the PTY hands them over in reads that cut characters.
    await runInTerminal(app, "printf '中%.0s' $(seq 1 3000); echo", "CJK_DONE");
    expect(showsText(app, "中".repeat(3000))).toBe(true);
    // The lines Aed decoded from cut output frames. Not every line: while only the first
    // frame has arrived, zsh's line editor redraws the half-typed character itself
    // (`~ ho �`, its own output, the same with an empty history; DESIGN.md 踩坑 16).
    expect(app.texts().some((t) => t.includes("中") && t.includes("\ufffd"))).toBe(false);
  });

  test("while the terminal has the keyboard, ⌘K clears it and ⌘F opens no find bar", async () => {
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
    });
    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await runInTerminal(app, "true", "CLEAR_ME");
    await termPage(app, { type: "focus", focused: true });
    await app.keyboard.press("mod+f");
    await app.keyboard.press("mod+k");
    expect(app.shows("id:editor-find-input")).toBe(false);
    expect(app.shows("id:command-palette")).toBe(false);
    expect(showsText(app, "CLEAR_ME")).toBe(false);
    // Once it lost the keyboard, the shortcuts are the app's again.
    await termPage(app, { type: "focus", focused: false });
    await app.keyboard.press("mod+f");
    await app.waitFor("id:editor-find-input");
    await app.keyboard.press("mod+k");
    await app.waitFor("id:command-palette");
  });

  test("picking another shell keeps a used session and opens the new shell in a new tab", async () => {
    const app = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    await runInTerminal(app, "true", "USED_SHELL");
    const firstTitle = app.texts().find((t) => t.startsWith("1: "));
    expect(firstTitle).toBeDefined();
    await app.press("id:terminal-shell-trigger");
    await app.press("id:shell-option-sh");
    await app.waitFor("text:2: sh");
    expect(showsText(app, firstTitle!)).toBe(true);
    await runInTerminal(app, "echo $0", "IN_NEW_TAB");
    expect(app.texts().some((t) => /^-?sh$/.test(t))).toBe(true);
    await app.press(`text:${firstTitle}`);
    await app.waitUntil(() => showsText(app, "USED_SHELL"), { timeout: 3000 });
  });
});

describe("in-file find & replace logic (src/find.ts)", () => {
  test("toEditorSearch returns undefined for empty query and carries flags otherwise", () => {
    expect(toEditorSearch("", { caseSensitive: false, wholeWord: false, regex: false })).toBeUndefined();
    expect(toEditorSearch("foo", { caseSensitive: true, wholeWord: true, regex: false })).toEqual({
      query: "foo",
      caseSensitive: true,
      wholeWord: true,
      regex: false,
    });
    expect(toEditorSearch("\\d+", { caseSensitive: false, wholeWord: false, regex: true })).toEqual({
      query: "\\d+",
      caseSensitive: false,
      wholeWord: false,
      regex: true,
    });
  });

  test("describeFindStatus formats empty, missing, active, capped, and invalid regex states", () => {
    expect(describeFindStatus("", EMPTY_SEARCH_RESULT)).toEqual({
      countLabel: "",
      invalid: false,
      errorMessage: null,
      hasMatches: false,
    });
    expect(describeFindStatus("nope", { count: 0, current: null, error: null })).toEqual({
      countLabel: "No results",
      invalid: false,
      errorMessage: null,
      hasMatches: false,
    });
    expect(describeFindStatus("one", { count: 1, current: null, error: null })).toEqual({
      countLabel: "1 match",
      invalid: false,
      errorMessage: null,
      hasMatches: true,
    });
    expect(describeFindStatus("many", { count: 5, current: null, error: null })).toEqual({
      countLabel: "5 matches",
      invalid: false,
      errorMessage: null,
      hasMatches: true,
    });
    expect(describeFindStatus("many", { count: 5, current: 2, error: null })).toEqual({
      countLabel: "3 of 5",
      invalid: false,
      errorMessage: null,
      hasMatches: true,
    });
    expect(describeFindStatus("a", { count: 10_000, current: 9, error: null }).countLabel).toBe("10 of 10,000+");
    expect(describeFindStatus("a", { count: 10_000, current: null, error: null }).countLabel).toBe("10,000+ matches");
    expect(describeFindStatus("([", { count: 0, current: null, error: "unclosed group" })).toEqual({
      countLabel: "Invalid regex",
      invalid: true,
      errorMessage: "unclosed group",
      hasMatches: false,
    });
  });

  test("canReplaceInFile rejects undefined and read-only files", () => {
    expect(canReplaceInFile(undefined)).toBe(false);
    const base: LoadedFile = {
      path: "/tmp/a.ts",
      relPath: "a.ts",
      name: "a.ts",
      size: 10,
      classification: classifyFile("a.ts"),
      mode: "source",
      text: "hello",
      savedText: "hello",
      dirty: false,
      blobUrl: null,
      quickLookUrl: null,
      tableData: null,
      hexDump: "",
      diffPatch: "",
      diskStamp: null,
      diskChanged: false,
      diskMissing: false,
      bom: false,
      readOnly: null,
      saveError: null,
    };
    expect(canReplaceInFile(base)).toBe(true);
    expect(canReplaceInFile({ ...base, readOnly: "Not UTF-8 — opened read-only" })).toBe(false);
  });

  test("shouldAdvanceBeforeReplace asks to step only when matches exist without an active selection", () => {
    expect(shouldAdvanceBeforeReplace({ count: 3, current: null, error: null })).toBe(true);
    expect(shouldAdvanceBeforeReplace({ count: 3, current: 0, error: null })).toBe(false);
    expect(shouldAdvanceBeforeReplace({ count: 0, current: null, error: null })).toBe(false);
    expect(shouldAdvanceBeforeReplace({ count: 2, current: null, error: "bad" })).toBe(false);
  });
});

describe("in-file find & replace (⌘F / ⌥⌘F)", () => {
  const SAMPLE_TS =
    'const name = "Name";\\nfunction greet(name: string, rename: string) {\\n  return `${name} ${rename}`;\\n}';

  test("find bar supports keyword, case, whole-word, match count, and previous/next navigation", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:sample.ts");
        await app.waitUntil(() => (app.value("id:preview-editor") ?? "").includes("greet("), { timeout: 3000 });
        await app.keyboard.press("mod+f");
        await app.waitFor("id:editor-find-input");
        for (const label of [
          "Toggle Replace",
          "Match Case",
          "Match Whole Word",
          "Use Regular Expression",
          "Previous Match",
          "Next Match",
          "Close Find",
        ]) {
          expect(app.shows(`label:${label}`)).toBe(true);
        }

        await app.type("id:editor-find-input", "name");
        await app.waitFor("text:6 matches");

        await app.press("id:find-case");
        await app.waitFor("text:5 matches");

        await app.press("id:find-word");
        await app.waitFor("text:3 matches");

        await app.submit("id:editor-find-input");
        await app.waitFor("text:1 of 3");

        await app.press("id:find-next");
        await app.waitFor("text:2 of 3");

        await app.keyboard.press("mod+g");
        await app.waitFor("text:3 of 3");

        await app.keyboard.press("mod+g");
        await app.waitFor("text:1 of 3");

        await app.press("id:find-prev");
        await app.waitFor("text:3 of 3");

        await app.keyboard.press("mod+shift+g");
        await app.waitFor("text:2 of 3");

        // Focusing the Find input and pressing Shift+Enter steps backward.
        await app.type("id:editor-find-input", "");
        await app.keyboard.press("shift+enter");
        await app.waitFor("text:1 of 3");

        // Invalid regex reports an error and disables next/prev buttons.
        await app.press("id:find-word");
        await app.press("id:find-case");
        await app.press("id:find-regex");
        await app.type("id:editor-find-input", "([");
        await app.waitFor("id:find-error");
        expect(app.shows("text:Invalid regex")).toBe(true);
        expect(app.enabled("id:find-next")).toBe(false);
        expect(app.enabled("id:find-prev")).toBe(false);
        await expect(app.press("id:find-next")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
        await expect(app.press("id:find-prev")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
      },
      (dir) => [`printf '${SAMPLE_TS}\\n' > ${dir}/sample.ts`]
    );
  });

  test("find bar supports regex capture replacement and single-undo replace all", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:sample.ts");
        await app.waitUntil(() => (app.value("id:preview-editor") ?? "").includes("greet("), { timeout: 3000 });
        await app.keyboard.press("mod+alt+f");
        await app.waitFor("id:editor-find-input");
        await app.waitFor("id:editor-replace-input");

        await app.press("id:find-regex");
        await app.type("id:editor-find-input", "\\$\\{(\\w+)\\}");
        await app.waitFor("text:2 matches");

        await app.type("id:editor-replace-input", "$1");
        // Pressing Replace directly (without pressing Next first) replaces the first match.
        await app.press("id:find-replace-one");
        await app.waitUntil(() => (app.value("id:preview-editor") ?? "").includes("name ${rename}"), { timeout: 2000 });

        // Switch via shortcuts (⌥⌘R / ⌥⌘C / ⌥⌘W) to plain whole-word case-sensitive search for `name` (3 matches), Replace All -> `guest`.
        await app.keyboard.press("mod+alt+r");
        await app.keyboard.press("mod+alt+c");
        await app.keyboard.press("mod+alt+w");
        await app.clear("id:editor-find-input");
        await app.type("id:editor-find-input", "name");
        await app.waitFor("text:3 matches");

        await app.clear("id:editor-replace-input");
        await app.type("id:editor-replace-input", "guest");
        await app.press("id:find-replace-all");

        await app.waitUntil(
          () =>
            (app.value("id:preview-editor") ?? "") ===
            'const guest = "Name";\nfunction greet(guest: string, rename: string) {\n  return `guest ${rename}`;\n}\n',
          { timeout: 2000 }
        );
        expect(app.shows("text:No results")).toBe(true);

        // Closing find bar returns focus to editor; one ⌘Z undoes Replace All in one step.
        await app.press("id:find-close");
        await app.waitUntil(() => !app.shows("id:editor-find-input"), { timeout: 2000 });
        await app.keyboard.press("mod+z");
        await app.waitUntil(
          () =>
            (app.value("id:preview-editor") ?? "") ===
            'const name = "Name";\nfunction greet(name: string, rename: string) {\n  return `name ${rename}`;\n}\n',
          { timeout: 2000 }
        );

        // Command palette opens Find & Replace; toggle button and ⌥⌘F collapse/expand replace row; ⌥⌘↩ replaces all.
        await app.keyboard.press("mod+shift+p");
        await app.waitFor("id:command-palette");
        await app.type("id:command-palette", "Find and Replace");
        await app.keyboard.press("enter");
        await app.waitFor("id:editor-replace-input");
        await app.press("id:find-toggle-replace");
        await app.waitUntil(() => !app.shows("id:editor-replace-input"), { timeout: 2000 });
        await app.keyboard.press("mod+alt+f");
        await app.waitFor("id:editor-replace-input");
        await app.keyboard.press("mod+alt+enter");
        await app.waitUntil(
          () =>
            (app.value("id:preview-editor") ?? "") ===
            'const guest = "Name";\nfunction greet(guest: string, rename: string) {\n  return `guest ${rename}`;\n}\n',
          { timeout: 2000 }
        );
      },
      (dir) => [`printf '${SAMPLE_TS}\\n' > ${dir}/sample.ts`]
    );
  });

  test("read-only files allow finding but disable replace", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app }) => {
        await app.press("text:latin1.txt");
        await app.waitFor("id:read-only-banner");
        await app.keyboard.press("mod+f");
        await app.waitFor("id:editor-find-input");
        await app.type("id:editor-find-input", "caf");
        await app.waitFor("text:1 match");
        expect(app.enabled("id:find-toggle-replace")).toBe(false);
        await expect(app.press("id:find-toggle-replace")).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
        await app.keyboard.press("mod+alt+f");
        await app.waitFor("id:editor-find-input");
        expect(app.shows("id:editor-replace-input")).toBe(false);
      },
      (dir) => [`printf 'caf\\xe9\\n' > ${dir}/latin1.txt`]
    );
  });
});

describe("state crossings: guarded save, missing-file Save As, and superseded async transitions", () => {
  test("typing while a guarded Save is in flight cancels the close and keeps the newest edits", async () => {
    const files = new Map<string, LoadedFile>();
    const store = {
      get: (p: string) => files.get(p),
      set: (p: string, f: LoadedFile) => void files.set(p, f),
    };
    const pendingWrites: Record<string, () => void> = {};
    const write = (file: LoadedFile, text: string) =>
      new Promise<LoadedFile>((resolve) => {
        pendingWrites[file.path] = () => resolve({ ...file, text, savedText: text, dirty: false });
      });
    const edit = (p: string, text: string) => {
      const cur = files.get(p) as LoadedFile;
      files.set(p, { ...cur, text, dirty: text !== cur.savedText });
    };

    // Case A: concurrent edit on the saving tab itself keeps it dirty and blocks close/quit.
    files.set("/w/a.txt", textCopy("/w/a.txt", "v1"));
    edit("/w/a.txt", "v2");
    let proceededA = false;
    let blockedA: string | null = null;
    const guardA = runGuardedSave({
      dirtyPaths: ["/w/a.txt"],
      save: (p) => saveInStore(store, p, write),
      isDirty: (p) => !!files.get(p)?.dirty,
      remainingDirty: () => [...files.entries()].filter(([, f]) => f.dirty).map(([p]) => p),
      onProceed: () => {
        proceededA = true;
      },
      onBlock: (p) => {
        blockedA = p;
      },
    });
    edit("/w/a.txt", "v3");
    pendingWrites["/w/a.txt"]();
    await guardA;
    expect(proceededA).toBe(false);
    expect(blockedA).toBe("/w/a.txt");
    expect(files.get("/w/a.txt")).toMatchObject({ text: "v3", savedText: "v2", dirty: true });

    // Case B: whole-window guard also stops when another tab becomes dirty while saving.
    files.set("/w/a.txt", textCopy("/w/a.txt", "a1"));
    files.set("/w/b.txt", textCopy("/w/b.txt", "b1"));
    edit("/w/a.txt", "a2");
    let proceededB = false;
    let blockedB: string | null = null;
    const guardB = runGuardedSave({
      dirtyPaths: ["/w/a.txt"],
      save: (p) => saveInStore(store, p, write),
      isDirty: (p) => !!files.get(p)?.dirty,
      remainingDirty: () => [...files.entries()].filter(([, f]) => f.dirty).map(([p]) => p),
      onProceed: () => {
        proceededB = true;
      },
      onBlock: (p) => {
        blockedB = p;
      },
    });
    edit("/w/b.txt", "b2");
    pendingWrites["/w/a.txt"]();
    await guardB;
    expect(proceededB).toBe(false);
    expect(blockedB).toBe("/w/b.txt");
  });

  test("Save As is only offered on missing files that can be saved", async () => {
    await withScratch(
      { "note.txt": "NOTE_V1" },
      async ({ app, dir, run }) => {
        await app.press("text:poster.png");
        await app.waitFor("id:preview-image");
        await app.press("text:latin1.txt");
        await app.waitFor("id:read-only-banner");

        await run(`rm ${dir}/note.txt ${dir}/poster.png ${dir}/latin1.txt`);

        await app.press("id:tab-select-note.txt");
        await app.waitUntil(
          () => app.shows("id:file-missing-banner") && app.texts().some((t) => t.includes("note.txt was moved or deleted.")),
          { timeout: 7000 }
        );
        expect(app.shows("id:file-missing-save-as-btn")).toBe(true);
        expect(app.shows("id:file-missing-close-btn")).toBe(true);

        await app.press("id:tab-select-poster.png");
        await app.waitUntil(
          () => app.shows("id:file-missing-banner") && app.texts().some((t) => t.includes("poster.png was moved or deleted.")),
          { timeout: 7000 }
        );
        expect(app.shows("id:file-missing-save-as-btn")).toBe(false);
        expect(app.shows("id:file-missing-close-btn")).toBe(true);

        await app.press("id:tab-select-latin1.txt");
        await app.waitUntil(
          () => app.shows("id:file-missing-banner") && app.texts().some((t) => t.includes("latin1.txt was moved or deleted.")),
          { timeout: 7000 }
        );
        expect(app.shows("id:file-missing-save-as-btn")).toBe(false);
        expect(app.shows("id:file-missing-close-btn")).toBe(true);
      },
      (dir) => [
        `cp ${FIXTURE_ROOT}/poster.png ${dir}/poster.png`,
        `printf 'caf\\xe9\\n' > ${dir}/latin1.txt`,
      ]
    );
  });

  test("a failed Save As keeps the tab at its original path and preserves the missing-file banner", async () => {
    const { dir, remove } = await makeScratch((d) => [`printf 'NOTE_V1\\n' > ${d}/note.txt`]);
    const helper = await open("./App.tsx", { platform: "macos", width: 1280, height: 800 });
    const runProcess = async (cmd: string) => {
      if (cmd === "osascript") return { code: 0, stdout: `${dir}/copy.txt\n`, stderr: "" };
      return { code: 128, stdout: "", stderr: "" };
    };
    try {
      const app = await open("./App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
        modules: {
          process: { run: runProcess, "default.run": runProcess },
          "fs/promises": {
            writeFile: async () => {
              throw new Error("EACCES: permission denied");
            },
          },
        },
      });
      await app.waitFor("text:note.txt");
      await app.press("text:note.txt");
      await app.waitFor("id:preview-editor");

      await runInTerminal(helper, `rm ${dir}/note.txt`, "DELETED_NOTE");
      await app.waitFor("id:file-missing-banner", { timeout: 7000 });
      await app.press("id:file-missing-save-as-btn");
      await app.waitFor("id:save-error-banner", { timeout: 3000 });

      expect(app.texts().some((t) => t.includes(`${dir}/copy.txt`))).toBe(true);
      expect(app.shows("id:tab-select-note.txt")).toBe(true);
      expect(app.shows("id:tab-select-copy.txt")).toBe(false);
      expect(app.shows("id:file-missing-banner")).toBe(true);
    } finally {
      await remove();
    }
  });

  test("switching back to Source while Diff is loading keeps Source mode", async () => {
    const guide: LoadedFile = {
      ...textCopy("/w/guide.md", "# Guide\n"),
      classification: classifyFile("guide.md"),
      mode: "preview",
    };
    const loadedFiles = signal<Record<string, LoadedFile>>({ "/w/guide.md": guide });
    let resolveDiff: (patch: string) => void = () => undefined;
    const fetchDiff = () =>
      new Promise<string>((resolve) => {
        resolveDiff = resolve;
      });

    const pendingDiff = updateFileModeInMap(loadedFiles, "/w/guide.md", "diff", "/w", { fetchDiff });
    await updateFileModeInMap(loadedFiles, "/w/guide.md", "source", "/w", { fetchDiff });
    expect(loadedFiles()["/w/guide.md"]?.mode).toBe("source");

    const patch = "diff --git a/guide.md b/guide.md\n--- a/guide.md\n+++ b/guide.md\n@@ -1 +1 @@\n-# Old\n+# New\n";
    resolveDiff(patch);
    await pendingDiff;

    expect(loadedFiles()["/w/guide.md"]?.mode).toBe("source");
    expect(loadedFiles()["/w/guide.md"]?.diffPatch).toBe(patch);
  });

  test("a Diff mode switch whose git diff fails shows open-error-banner", async () => {
    const runProcess = async (cmd: string, args: string[] = []) => {
      if (cmd !== "git") return { code: 1, stdout: "", stderr: "" };
      if (args.includes("diff")) throw new Error("git config refused");
      if (args.includes("rev-parse")) return { code: 0, stdout: "main\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    };
    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
      modules: { process: { run: runProcess, "default.run": runProcess } },
    });
    await app.waitFor("text:guide.md");
    await app.press("text:guide.md");
    await app.waitFor("id:tab-bar >> id:mode-preview");

    await runCommand(app, "View: Switch to Diff Mode");
    await app.waitFor("id:open-error-banner", { timeout: 2000 });
    expect(app.texts().some((t) => t.includes("guide.md") && t.includes("git config refused"))).toBe(true);
    expect(app.shows("id:preview-diff")).toBe(false);
  });

  test("a slow file open superseded by another tab selection or workspace reset never steals active focus", async () => {
    const loadedFiles = signal<Record<string, LoadedFile>>({});
    const openTabs = signal<string[]>([]);
    const activeFilePath = signal<string | null>(null);
    const selectedPath = signal<string | null>(null);
    const openError = signal<string | null>(null);
    const workspaceRoot = signal("/w1");

    const fastFile = textCopy("/w1/main.ts", "export const fast = 1;\n");
    const slowGuide: LoadedFile = {
      ...textCopy("/w1/guide.md", "# Slow Guide\n"),
      classification: classifyFile("guide.md"),
      mode: "preview",
    };
    const oldFile = textCopy("/w1/old.ts", "export const old = 1;\n");
    const pendingFetches: Record<string, (f: LoadedFile) => void> = {};

    const opener = createTabOpener({
      loadedFiles,
      openTabs,
      activeFilePath,
      selectedPath,
      openError,
      workspaceRoot,
      gitStatusMap: () => ({}),
      reuseSync: (_cur, filePath) => (filePath === "/w1/main.ts" ? fastFile : null),
      fetchFile: (_cur, filePath) =>
        new Promise<LoadedFile>((resolve) => {
          pendingFetches[filePath] = resolve;
        }),
    });

    const slow = opener.openFileInTab("/w1/guide.md");
    await opener.openFileInTab("/w1/main.ts");
    expect(activeFilePath()).toBe("/w1/main.ts");

    pendingFetches["/w1/guide.md"](slowGuide);
    await slow;

    expect(openTabs()).toEqual(["/w1/main.ts", "/w1/guide.md"]);
    expect(activeFilePath()).toBe("/w1/main.ts");
    expect(selectedPath()).toBe("/w1/main.ts");

    const staleOpen = opener.openFileInTab("/w1/old.ts");
    workspaceRoot.set("/w2");
    opener.resetSession();
    openTabs.set([]);
    loadedFiles.set({});
    activeFilePath.set(null);
    selectedPath.set(null);

    pendingFetches["/w1/old.ts"](oldFile);
    await staleOpen;

    expect(openTabs()).toEqual([]);
    expect(activeFilePath()).toBeNull();
  });

  test("tab and mode trackers distinguish active, background, stale, moved, and invalidated entries", () => {
    const tabTracker = createTabActivationTracker();
    const first = tabTracker.begin();
    expect(first()).toBe("active");
    const second = tabTracker.begin();
    expect(first()).toBe("background");
    expect(second()).toBe("active");
    tabTracker.noteChange();
    expect(second()).toBe("background");
    tabTracker.nextSession();
    expect(first()).toBe("stale");
    expect(second()).toBe("stale");

    const modeTracker = createModeTracker();
    const aMode = modeTracker.begin("/w/a.md");
    const bMode = modeTracker.begin("/w/b.md");
    expect(aMode()).toBe(true);
    expect(bMode()).toBe(true);
    modeTracker.move("/w/a.md", "/w/renamed.md");
    expect(aMode()).toBe(false);
    expect(bMode()).toBe(true);
    modeTracker.invalidate("/w/b.md");
    expect(bMode()).toBe(false);
    const b2Mode = modeTracker.begin("/w/b.md");
    expect(b2Mode()).toBe(true);
    modeTracker.reset();
    expect(b2Mode()).toBe(false);
  });

  test("saveCopyAs skips unsavable files, deduplicates an existing target tab, and keeps concurrent edits dirty", async () => {
    let pickCalls = 0;
    let writeCalls = 0;
    let refreshes = 0;

    const opaque: LoadedFile = {
      ...textCopy("/w/poster.png", ""),
      classification: classifyFile("poster.png"),
      mode: "preview",
      diskMissing: true,
    };
    const readOnlyCopy: LoadedFile = {
      ...textCopy("/w/latin1.txt", "caf"),
      readOnly: "Not UTF-8",
      diskMissing: true,
    };
    const missingSrc: LoadedFile = {
      ...textCopy("/w/missing.txt", "v1"),
      diskStamp: "100:2",
      diskMissing: true,
    };
    const alreadyOpenTarget: LoadedFile = textCopy("/w/copy.txt", "old target");

    const loadedFiles = signal<Record<string, LoadedFile>>({
      "/w/poster.png": opaque,
      "/w/latin1.txt": readOnlyCopy,
      "/w/missing.txt": missingSrc,
      "/w/copy.txt": alreadyOpenTarget,
    });
    const openTabs = signal<string[]>(["/w/poster.png", "/w/latin1.txt", "/w/missing.txt", "/w/copy.txt"]);
    const activeFilePath = signal<string | null>("/w/missing.txt");
    const selectedPath = signal<string | null>("/w/missing.txt");
    const state = {
      openTabs,
      activeFilePath,
      selectedPath,
      expandedIds: signal<string[]>([]),
      loadedFiles,
    };

    expect(
      await saveCopyAs(state, "/w/poster.png", "/w", {
        refresh: async () => void (refreshes += 1),
        pickPath: async () => {
          pickCalls += 1;
          return "/w/out.png";
        },
        write: async (f, text) => {
          writeCalls += 1;
          return { ...f, text, savedText: text, dirty: false };
        },
      })
    ).toBe("skipped");
    expect(
      await saveCopyAs(state, "/w/latin1.txt", "/w", {
        refresh: async () => void (refreshes += 1),
        pickPath: async () => {
          pickCalls += 1;
          return "/w/out.txt";
        },
        write: async (f, text) => {
          writeCalls += 1;
          return { ...f, text, savedText: text, dirty: false };
        },
      })
    ).toBe("skipped");
    expect(pickCalls).toBe(0);
    expect(writeCalls).toBe(0);

    let finishWrite: () => void = () => undefined;
    const writing = saveCopyAs(state, "/w/missing.txt", "/w", {
      refresh: async () => void (refreshes += 1),
      pickPath: async () => "/w/copy.txt",
      write: (file, text) =>
        new Promise<LoadedFile>((resolve) => {
          writeCalls += 1;
          finishWrite = () =>
            resolve({
              ...file,
              text,
              savedText: text,
              dirty: false,
              diskStamp: "200:2",
              diskMissing: false,
            });
        }),
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    // Before write finishes, tab identity stays at /w/missing.txt.
    expect(activeFilePath()).toBe("/w/missing.txt");
    // User types while the Save As write is in flight.
    loadedFiles.set({
      ...loadedFiles(),
      "/w/missing.txt": { ...loadedFiles()["/w/missing.txt"], text: "v2", dirty: true },
    });

    finishWrite();
    expect(await writing).toBe("saved");
    expect(writeCalls).toBe(1);
    expect(refreshes).toBe(1);
    expect(openTabs()).toEqual(["/w/poster.png", "/w/latin1.txt", "/w/copy.txt"]);
    expect(activeFilePath()).toBe("/w/copy.txt");
    expect(selectedPath()).toBe("/w/copy.txt");
    expect(loadedFiles()["/w/missing.txt"]).toBeUndefined();
    expect(loadedFiles()["/w/copy.txt"]).toMatchObject({
      path: "/w/copy.txt",
      text: "v2",
      savedText: "v1",
      dirty: true,
      diskMissing: false,
    });
  });

  test("tabOpener drops a closed tab reload and ignores errors from superseded opens", async () => {
    const loadedFiles = signal<Record<string, LoadedFile>>({
      "/w/a.ts": textCopy("/w/a.ts", "a"),
      "/w/b.ts": textCopy("/w/b.ts", "b"),
    });
    const openTabs = signal<string[]>(["/w/a.ts", "/w/b.ts"]);
    const activeFilePath = signal<string | null>("/w/b.ts");
    const selectedPath = signal<string | null>("/w/b.ts");
    const openError = signal<string | null>(null);
    const pending: Record<string, { resolve: (f: LoadedFile) => void; reject: (err: Error) => void }> = {};

    const opener = createTabOpener({
      loadedFiles,
      openTabs,
      activeFilePath,
      selectedPath,
      openError,
      workspaceRoot: () => "/w",
      gitStatusMap: () => ({}),
      reuseSync: () => null,
      fetchFile: (_cur, filePath) =>
        new Promise<LoadedFile>((resolve, reject) => {
          pending[filePath] = { resolve, reject };
        }),
    });

    const reopeningA = opener.openFileInTab("/w/a.ts");
    // User closes /w/a.ts before its async reload finishes.
    openTabs.set(["/w/b.ts"]);
    const nextLoaded = { ...loadedFiles() };
    delete nextLoaded["/w/a.ts"];
    loadedFiles.set(nextLoaded);
    pending["/w/a.ts"].resolve(textCopy("/w/a.ts", "reloaded"));
    await reopeningA;
    expect(openTabs()).toEqual(["/w/b.ts"]);
    expect(loadedFiles()["/w/a.ts"]).toBeUndefined();

    // A slow open that fails after selectTab switched away does not overwrite openError.
    const failing = opener.openFileInTab("/w/c.ts");
    opener.selectTab("/w/b.ts");
    pending["/w/c.ts"].reject(new Error("EACCES"));
    await failing;
    expect(openError()).toBeNull();
    expect(activeFilePath()).toBe("/w/b.ts");
  });

  test("saveCopyAs refuses to overwrite an open tab with unsaved edits, before or during the write", async () => {
    let refreshes = 0;
    let writeCalls = 0;
    const loadedFiles = signal<Record<string, LoadedFile>>({
      "/w/a.txt": { ...textCopy("/w/a.txt", "from A"), diskMissing: true },
      "/w/b.txt": { ...textCopy("/w/b.txt", "old B"), text: "unsaved B", dirty: true },
    });
    const openTabs = signal<string[]>(["/w/a.txt", "/w/b.txt"]);
    const activeFilePath = signal<string | null>("/w/a.txt");
    const selectedPath = signal<string | null>("/w/a.txt");
    const state = {
      openTabs,
      activeFilePath,
      selectedPath,
      expandedIds: signal<string[]>([]),
      loadedFiles,
    };

    // Subcase A: target /w/b.txt is already dirty before write begins.
    expect(
      await saveCopyAs(state, "/w/a.txt", "/w", {
        refresh: async () => void (refreshes += 1),
        pickPath: async () => "/w/b.txt",
        write: async (f, text) => {
          writeCalls += 1;
          return { ...f, text, savedText: text, dirty: false };
        },
      })
    ).toBe("failed");
    expect(writeCalls).toBe(0);
    expect(loadedFiles()["/w/b.txt"]).toMatchObject({ text: "unsaved B", dirty: true });
    expect(loadedFiles()["/w/a.txt"]).toMatchObject({ text: "from A", diskMissing: true });
    expect(loadedFiles()["/w/a.txt"]?.saveError ?? "").toContain("b.txt");
    expect(activeFilePath()).toBe("/w/a.txt");

    // Subcase B: target /w/b.txt starts clean, then is edited while the write is in flight.
    loadedFiles.set({
      "/w/a.txt": { ...textCopy("/w/a.txt", "from A"), diskMissing: true },
      "/w/b.txt": textCopy("/w/b.txt", "clean B"),
    });
    let releaseWrite: () => void = () => undefined;
    const writePromise = saveCopyAs(state, "/w/a.txt", "/w", {
      refresh: async () => void (refreshes += 1),
      pickPath: async () => "/w/b.txt",
      write: (file, text) =>
        new Promise<LoadedFile>((resolve) => {
          writeCalls += 1;
          releaseWrite = () =>
            resolve({ ...file, text, savedText: text, dirty: false, diskStamp: "9:9", diskMissing: false });
        }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    updateFileTextInMap(loadedFiles, "/w/b.txt", "edited B in flight");
    releaseWrite();

    expect(await writePromise).toBe("failed");
    expect(writeCalls).toBe(1);
    expect(refreshes).toBe(1);
    expect(loadedFiles()["/w/b.txt"]).toMatchObject({
      text: "edited B in flight",
      dirty: true,
      diskChanged: true,
    });
    expect(loadedFiles()["/w/a.txt"]).toMatchObject({ text: "from A", diskMissing: true });
    expect(loadedFiles()["/w/a.txt"]?.saveError ?? "").toContain("b.txt");
    expect(activeFilePath()).toBe("/w/a.txt");
  });

  test("opening Diff on an already-open tab keeps an undo back to savedText made while git diff ran", async () => {
    const initial: LoadedFile = {
      ...textCopy("/w/note.ts", "base"),
      text: "old edit",
      dirty: true,
    };
    const loadedFiles = signal<Record<string, LoadedFile>>({ "/w/note.ts": initial });
    const openTabs = signal<string[]>(["/w/note.ts"]);
    const activeFilePath = signal<string | null>("/w/note.ts");
    const selectedPath = signal<string | null>("/w/note.ts");
    const openError = signal<string | null>(null);

    let resolveDiff: (patch: string) => void = () => undefined;
    const fetchDiff = () =>
      new Promise<string>((resolve) => {
        resolveDiff = resolve;
      });

    const opener = createTabOpener({
      loadedFiles,
      openTabs,
      activeFilePath,
      selectedPath,
      openError,
      workspaceRoot: () => "/w",
      gitStatusMap: () => ({ "note.ts": "M" }),
      reuseSync: () => null,
      fetchFile: (cur, filePath, root) =>
        resolveModeFile({ ...cur[filePath], gitStatus: "M" }, "diff", root, fetchDiff),
    });

    const opening = opener.openFileInTab("/w/note.ts", true);
    updateFileTextInMap(loadedFiles, "/w/note.ts", "base");
    expect(loadedFiles()["/w/note.ts"]).toMatchObject({ text: "base", dirty: false });

    const patch = "diff --git a/note.ts b/note.ts\n";
    resolveDiff(patch);
    await opening;

    expect(loadedFiles()["/w/note.ts"]).toMatchObject({
      text: "base",
      savedText: "base",
      dirty: false,
      mode: "diff",
      diffPatch: patch,
    });
  });

  test("closing or saving a dirty Diff tab when post-save git diff fails finishes cleanly without wedging the guard", async () => {
    let succeedDiff = false;
    const runProcess = async (cmd: string, args: string[] = []) => {
      if (cmd !== "git") return { code: 1, stdout: "", stderr: "" };
      if (args.includes("diff")) {
        if (succeedDiff) {
          succeedDiff = false;
          return {
            code: 0,
            stdout: "diff --git a/guide.md b/guide.md\n--- a/guide.md\n+++ b/guide.md\n@@ -1 +1 @@\n-# Old\n+# New\n",
            stderr: "",
          };
        }
        throw new Error("post-save diff failed");
      }
      if (args.includes("rev-parse")) return { code: 0, stdout: "main\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    };

    const app = await open("./App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: FIXTURE_ROOT } },
      modules: {
        process: { run: runProcess, "default.run": runProcess },
        "fs/promises": { writeFile: async () => undefined },
      },
    });

    await app.waitFor("text:guide.md");
    await app.press("text:guide.md");
    await app.waitFor("id:tab-bar >> id:mode-source");
    await app.press("id:tab-bar >> id:mode-source");
    await app.waitFor("id:preview-editor");
    await editTab(app, "# Edited 1\n");

    succeedDiff = true;
    await runCommand(app, "View: Switch to Diff Mode");
    await app.waitFor("id:preview-diff");

    // Ordinary ⌘S completes the write and reports the post-save git diff failure without rejecting.
    await app.keyboard.press("mod+s");
    await app.waitUntil(() => !showsEdited(app), { timeout: 2000 });
    await app.waitFor("id:open-error-banner", { timeout: 2000 });
    expect(app.texts().some((t) => t.includes("guide.md") && t.includes("post-save diff failed"))).toBe(true);
    await app.press("id:open-error-dismiss-btn");

    // Guarded Close -> Save on a Diff tab closes cleanly even when post-save git diff throws, without wedging the guard.
    await app.press("id:tab-bar >> id:mode-source");
    await app.waitFor("id:preview-editor");
    await editTab(app, "# Edited 2\n");
    succeedDiff = true;
    await runCommand(app, "View: Switch to Diff Mode");
    await app.waitFor("id:preview-diff");

    answerAlerts(app, "Save", "Cancel");
    await app.keyboard.press("mod+w");
    await app.waitUntil(() => !app.shows("id:tab-select-guide.md"), { timeout: 2000 });
    expect(app.shows("id:open-error-banner")).toBe(false);

    await app.press("text:main.ts");
    await app.waitFor("id:preview-editor");
    await editTab(app, "// guard alive\n");
    await app.keyboard.press("mod+w");
    expect(app.dialogs().length).toBe(2);
  });

  test("a slow Changed diff open superseded by switching to Source keeps Source mode", async () => {
    const modeTracker = createModeTracker();
    const guide: LoadedFile = {
      ...textCopy("/w/guide.md", "# Guide\n"),
      classification: classifyFile("guide.md"),
      mode: "preview",
      diffPatch: "",
    };
    const loadedFiles = signal<Record<string, LoadedFile>>({ "/w/guide.md": guide });
    const openTabs = signal<string[]>(["/w/guide.md"]);
    const activeFilePath = signal<string | null>("/w/guide.md");
    const selectedPath = signal<string | null>("/w/guide.md");
    const openError = signal<string | null>(null);
    let resolveFetch: (file: LoadedFile) => void = () => undefined;

    const opener = createTabOpener({
      loadedFiles,
      openTabs,
      activeFilePath,
      selectedPath,
      openError,
      workspaceRoot: () => "/w",
      gitStatusMap: () => ({ "guide.md": "M" }),
      modeTracker,
      reuseSync: (_cur, _p, _r, _g, openInDiff) =>
        openInDiff ? null : { ...guide, mode: "preview" },
      fetchFile: () =>
        new Promise<LoadedFile>((resolve) => {
          resolveFetch = resolve;
        }),
    });

    const slowChanged = opener.openFileInTab("/w/guide.md", true);
    await updateFileModeInMap(loadedFiles, "/w/guide.md", "source", "/w", { modeTracker });
    expect(loadedFiles()["/w/guide.md"]?.mode).toBe("source");

    resolveFetch({ ...guide, mode: "diff", diffPatch: "PATCH_FROM_CHANGED" });
    await slowChanged;

    expect(loadedFiles()["/w/guide.md"]?.mode).toBe("source");
    expect(loadedFiles()["/w/guide.md"]?.diffPatch).toBe("PATCH_FROM_CHANGED");

    // Reverse direction: a slow toolbar Diff switch superseded by opening from All keeps preview mode.
    loadedFiles.set({ "/w/guide.md": { ...guide, mode: "source", diffPatch: "" } });
    let resolveToolbarDiff: (patch: string) => void = () => undefined;
    const pendingDiff = updateFileModeInMap(loadedFiles, "/w/guide.md", "diff", "/w", {
      modeTracker,
      fetchDiff: () =>
        new Promise<string>((resolve) => {
          resolveToolbarDiff = resolve;
        }),
    });
    await opener.openFileInTab("/w/guide.md", false);
    expect(loadedFiles()["/w/guide.md"]?.mode).toBe("preview");
    resolveToolbarDiff("LATE_TOOLBAR_PATCH");
    await pendingDiff;
    expect(loadedFiles()["/w/guide.md"]?.mode).toBe("preview");
    expect(loadedFiles()["/w/guide.md"]?.diffPatch).toBe("LATE_TOOLBAR_PATCH");
  });
});
