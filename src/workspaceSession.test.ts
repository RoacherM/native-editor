import { signal } from "nsh";
import { describe, expect, open, test } from "nsh/test";
import {
  buildApplicationMenu,
  BUILT_IN_COMMANDS,
  panelToggleLabel,
  setupDesktopChrome,
  type AppActions,
  type PanelState,
} from "./commands";
import {
  bindEditorFocusOnTerminalHide,
  bindSidebarAutoCollapse,
  DEFAULT_LAYOUT,
  isSidebarNarrow,
  parseLayout,
  serializeLayout,
} from "./workspaceSession";

const noop = () => undefined;
const fakeActions = new Proxy({}, { get: () => noop }) as unknown as AppActions;

type Item = { label?: string; shortcut?: string; disabled?: boolean; submenu?: Item[] };
const menuSub = (label: "File" | "View", state: PanelState): Item[] =>
  (buildApplicationMenu(fakeActions, [], noop, state) as Item[]).find((m) => m.label === label)!.submenu!;
const viewItems = (state: PanelState): Item[] => menuSub("View", state);
const fileItems = (state: PanelState): Item[] => menuSub("File", state);
const labels = (items: Item[]) => items.map((i) => i.label).filter(Boolean);

describe("workspace session focus rules (src/workspaceSession.ts)", () => {
  test("each time the terminal hides, the editor is asked once to take the keyboard back (Peek, Xcode)", () => {
    const open = signal(false);
    const requests = bindEditorFocusOnTerminalHide(open);
    expect(requests()).toBe(0);
    // Showing the terminal leaves the keyboard with the terminal.
    open.set(true);
    expect(requests()).toBe(0);
    // Hiding it (⌘J, its hide button, its last tab closing, `exit`) hands it back.
    open.set(false);
    expect(requests()).toBe(1);
    // Setting it hidden again is no new hide.
    open.set(false);
    expect(requests()).toBe(1);
    open.set(true);
    open.set(false);
    expect(requests()).toBe(2);
  });

  test("panel commands say what a click will do (Show/Hide), the same words as the title bar's tooltips", () => {
    expect(panelToggleLabel("Terminal", true)).toBe("Hide Terminal");
    expect(panelToggleLabel("Terminal", false)).toBe("Show Terminal");
    expect(panelToggleLabel("Sidebar", true)).toBe("Hide Sidebar");

    const shown = labels(viewItems({ sidebar: true, terminal: true, hasFolder: true }));
    expect(shown).toContain("Hide Sidebar");
    expect(shown).toContain("Hide Terminal");
    expect(shown.some((l) => l!.startsWith("Toggle Sidebar") || l!.startsWith("Toggle Terminal"))).toBe(false);

    const hidden = viewItems({ sidebar: false, terminal: false, hasFolder: true });
    expect(labels(hidden)).toContain("Show Sidebar");
    expect(labels(hidden)).toContain("Show Terminal");
  });

  test("the menu grays what cannot run: no sidebar without a folder (Peek's syncMenu)", () => {
    const items = viewItems({ sidebar: true, terminal: false, hasFolder: false });
    expect(items.find((i) => i.label === "Hide Sidebar")?.disabled).toBe(true);
    expect(items.find((i) => i.label === "Show Terminal")?.disabled).toBeFalsy();
  });

  test("aed.layout round-trips the panels' shown state and sizes (Peek views.json layout)", () => {
    const layout = { sidebar: false, sidebarWidth: 300, terminal: true, terminalHeight: 200 };
    expect(parseLayout(serializeLayout(layout))).toEqual(layout);
  });

  test("aed.layout falls back field by field and clamps sizes to the panels' bounds", () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("not json")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("[1,2]")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout('{"terminal":true,"sidebarWidth":"wide"}')).toEqual({ ...DEFAULT_LAYOUT, terminal: true });
    const clamped = parseLayout('{"sidebarWidth":9999,"terminalHeight":10}');
    expect(clamped.sidebarWidth).toBe(420);
    expect(clamped.terminalHeight).toBe(120);
    expect(DEFAULT_LAYOUT).toEqual({ sidebar: true, sidebarWidth: 240, terminal: false, terminalHeight: 224 });
  });

  test("a terminal open from the start counts its first hide too", () => {
    const open = signal(true);
    const requests = bindEditorFocusOnTerminalHide(open);
    open.set(false);
    expect(requests()).toBe(1);
  });

  test("buildApplicationMenu disables unavailable File/View items while keeping legacy 3-field PanelState compatible", () => {
    const idleFile = fileItems({
      sidebar: false,
      terminal: false,
      hasFolder: false,
      tabCount: 0,
      hasDirty: false,
      canSave: false,
      canSaveAs: false,
      canGoToLine: false,
      canTogglePreview: false,
      canToggleWordWrap: false,
      canReopenClosedTab: false,
    });
    const idleView = (
      buildApplicationMenu(fakeActions, [], noop, {
        sidebar: false,
        terminal: false,
        hasFolder: false,
        tabCount: 0,
        hasDirty: false,
        canSave: false,
        canSaveAs: false,
        canGoToLine: false,
        canTogglePreview: false,
        canToggleWordWrap: false,
        canReopenClosedTab: false,
      }) as Item[]
    ).find((m) => m.label === "View")!.submenu!;

    for (const label of ["Go to Line...", "Save", "Save As...", "Save All", "Close Tab", "Reopen Closed Tab", "Close Folder"]) {
      expect(`${label}: ${idleFile.find((i) => i.label === label)?.disabled}`).toBe(`${label}: true`);
    }
    for (const label of ["New File", "Open Folder...", "Quick Open..."]) {
      expect(`${label}: ${idleFile.find((i) => i.label === label)?.disabled}`).not.toBe(`${label}: true`);
    }
    for (const label of [
      "Refresh Workspace",
      "Toggle Preview / Source",
      "Toggle Word Wrap",
      "Next Tab",
      "Previous Tab",
      "Show Sidebar",
    ]) {
      expect(`${label}: ${idleView.find((i) => i.label === label)?.disabled}`).toBe(`${label}: true`);
    }
    expect(idleView.find((i) => i.label === "New Terminal Tab")).toMatchObject({
      label: "New Terminal Tab",
      shortcut: "ctrl+shift+`",
    });
    expect(idleView.find((i) => i.label === "New Terminal Tab")?.disabled).toBeFalsy();
    expect(BUILT_IN_COMMANDS.find((c) => c.id === "new-terminal-tab")?.shortcut).toBe("ctrl+shift+`");

    const activeView = (
      buildApplicationMenu(fakeActions, [], noop, {
        sidebar: true,
        terminal: true,
        hasFolder: true,
        tabCount: 2,
        hasDirty: true,
        canSave: true,
        canSaveAs: true,
        canGoToLine: true,
        canTogglePreview: true,
        canToggleWordWrap: true,
        canReopenClosedTab: true,
      }) as Item[]
    ).find((m) => m.label === "View")!.submenu!;
    for (const label of [
      "Refresh Workspace",
      "Toggle Preview / Source",
      "Toggle Word Wrap",
      "Next Tab",
      "Previous Tab",
      "Hide Sidebar",
    ]) {
      expect(`${label}: ${activeView.find((i) => i.label === label)?.disabled}`).not.toBe(`${label}: true`);
    }
  });

  test("narrow window auto-collapses sidebar without overwriting stored preference, restores on widen, and manual toggle clears auto-collapsed", () => {
    expect(isSidebarNarrow(true, 759, 240)).toBe(true);
    expect(isSidebarNarrow(true, 760, 240)).toBe(false);
    expect(isSidebarNarrow(false, 500, 240)).toBe(false);

    const hasFolder = signal(true);
    const windowWidth = signal(1280);
    const sidebarWidth = signal(240);
    const sidebarOpen = signal(true);
    const sidebarAutoCollapsed = signal(false);

    bindSidebarAutoCollapse({
      hasFolder,
      windowWidth,
      sidebarWidth,
      sidebarOpen,
      sidebarAutoCollapsed,
    });

    expect(sidebarOpen()).toBe(true);
    expect(sidebarAutoCollapsed()).toBe(false);

    // Narrow below 520 + 240 = 760 -> auto-collapses and marks sidebarAutoCollapsed
    windowWidth.set(700);
    expect(sidebarOpen()).toBe(false);
    expect(sidebarAutoCollapsed()).toBe(true);

    // Widen back to >= 760 -> auto-restores
    windowWidth.set(800);
    expect(sidebarOpen()).toBe(true);
    expect(sidebarAutoCollapsed()).toBe(false);

    // Narrow again, then user manually toggles sidebar open then closed -> clears sidebarAutoCollapsed
    windowWidth.set(700);
    expect(sidebarAutoCollapsed()).toBe(true);
    sidebarAutoCollapsed.set(false);
    sidebarOpen.set(true);
    // Further resize inside narrow range stays open
    windowWidth.set(680);
    expect(sidebarOpen()).toBe(true);

    // User manually closes sidebar while narrow -> widening later must NOT auto-open it
    sidebarOpen.set(false);
    windowWidth.set(900);
    expect(sidebarOpen()).toBe(false);
    expect(sidebarAutoCollapsed()).toBe(false);
  });

  test("requestEditorFocus increments editorFocusRequest alongside terminal hide", () => {
    const open = signal(false);
    const reqSignal = signal(0);
    const requests = bindEditorFocusOnTerminalHide(open, reqSignal);
    expect(requests()).toBe(0);
    reqSignal.update((n) => n + 1);
    expect(requests()).toBe(1);
    open.set(true);
    open.set(false);
    expect(requests()).toBe(2);
  });

  test("headless E2E: narrow window auto-collapses sidebar preserving aed.layout, supports ctrl+mod+s alias and ctrl+shift+` New Terminal Tab", async () => {
    const fixtureRoot = decodeURIComponent(new URL("../fixtures", import.meta.url).pathname);
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      host: { params: { workspaceRoot: fixtureRoot } },
      storage: {
        "aed.layout": JSON.stringify({
          sidebar: true,
          sidebarWidth: 240,
          terminal: false,
          terminalHeight: 224,
        }),
      },
    });
    await app.waitFor("id:workspace-tree");
    expect(JSON.parse(app.storage()["aed.layout"]).sidebar).toBe(true);

    // Narrow below 520 + 240 = 760 -> auto-collapses sidebar WITHOUT overwriting stored sidebar: true
    await app.setViewport(720, 600);
    await app.waitUntil(() => !app.shows("id:workspace-tree"), { timeout: 3000 });
    expect(JSON.parse(app.storage()["aed.layout"]).sidebar).toBe(true);

    // Widen back to >= 760 -> auto-restores sidebar
    await app.setViewport(800, 600);
    await app.waitFor("id:workspace-tree");

    // Narrow again, then manual ctrl+mod+s toggle opens sidebar and clears auto-collapse
    await app.setViewport(720, 600);
    await app.waitUntil(() => !app.shows("id:workspace-tree"), { timeout: 3000 });
    await app.keyboard.press("ctrl+mod+s");
    await app.waitFor("id:workspace-tree");
    // Toggling closed manually updates storage and stays closed when widened
    await app.keyboard.press("ctrl+mod+s");
    await app.waitUntil(() => !app.shows("id:workspace-tree"), { timeout: 3000 });
    expect(JSON.parse(app.storage()["aed.layout"]).sidebar).toBe(false);
    await app.setViewport(900, 600);
    expect(app.shows("id:workspace-tree")).toBe(false);

    // ctrl+shift+` when terminal is hidden opens terminal AND creates a new tab
    await app.keyboard.press("ctrl+shift+`");
    await app.waitFor("id:terminal-pane");
    await app.waitFor("id:terminal-tab-2");

    // ctrl+shift+` while terminal is open creates a third tab
    await app.keyboard.press("ctrl+shift+`");
    await app.waitFor("id:terminal-tab-3");
  });

  test("headless E2E: dark system colorScheme never flashes light paper (#efebe3) on Frame 1 before Storage/Ghostty resolve", async () => {
    const seenBackgrounds: string[] = [];
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      colorScheme: "dark",
      storage: { "aed.theme": "industrial-carbon" },
      modules: {
        "aed/native": {
          setTokens: (colors: Record<string, string>) => {
            if (colors.background) seenBackgrounds.push(colors.background);
          },
        },
      },
    });

    expect(seenBackgrounds.length).toBeGreaterThan(0);
    // Frame 1 must NEVER paint light paper (#efebe3) before Storage resolves!
    expect(seenBackgrounds).not.toContain("#efebe3");
    expect(seenBackgrounds[0]).toBe("#161514");
    expect(app.viewStyle("id:app-root")?.backgroundColor).toBe("#161514ff");
  });

  test("launch window config is declared pre-show in nsh.json without post-launch setBounds resize", async () => {
    const nshManifest = (await import("../nsh.json")).default as Record<string, unknown>;
    expect(nshManifest.window).toEqual({
      defaultSize: { width: 1280, height: 800 },
      minSize: { width: 760, height: 520 },
      titleBar: { style: "hidden", height: 38 },
      restoreBounds: true,
    });
    expect(String(setupDesktopChrome)).not.toContain("setBounds");
  });
});
