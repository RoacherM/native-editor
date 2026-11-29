// Aed (DESIGN.md): the app root. Its windows are `EditorWindow`s
// (src/editor/EditorWindow.tsx) and one Settings window; the menu bar,
// shortcuts, quitting and opening from outside are src/app/shell.ts.
import { cleanup, mount, UrlScheme, type JSX } from "nsh";
import { Application, focusedWindow, isAvailable as desktopAvailable, Window } from "nsh/desktop";
import {
  bindAppShortcuts,
  EDITOR_WINDOW_OPTIONS,
  openFromOutside,
  quitNow,
  setupApplicationMenu,
} from "./src/app/shell";
import { EditorWindow } from "./src/editor/EditorWindow";
import { GalleryWindow } from "./src/screens/Gallery";
import { SettingsWindow } from "./src/screens/Settings";
import {
  activeWindow,
  createQuit,
  batchArrivals,
  editorWindows,
  nextWindowId,
  queueRuns,
  type AppShell,
} from "./src/windows";
import { launchFromHostParams, parseOpenLink } from "./src/workspace";

/**
 * How long after the last opened file the next still belongs to its batch
 * (Finder sends them one by one), and the longest a batch waits.
 */
const OPEN_BATCH = { quietMs: 120, maxMs: 1000 };

/** The Settings window: one for the app, its title bar the app's own. */
const SETTINGS_WINDOW_OPTIONS = {
  title: "Settings",
  defaultSize: { width: 620, height: 640 },
  minSize: { width: 520, height: 420 },
  titleBar: { style: "hidden", height: 52 },
  minimizable: false,
  maximizable: false,
  restoreBounds: true,
} as const;

/**
 * The app: its windows, the menu bar and shortcuts they share, quitting and
 * what the system opens with Aed. The first editor window is the app's own
 * first window (`"main"`, nsh.json `window` sizes it): nsh 0.6.1's macOS
 * runner opens that window whatever the root declares, so a `<Window>` here
 * would leave an empty one behind it (DESIGN.md 踩坑 16).
 */
function App(): JSX.Element {
  // External opens one at a time: each picks its window from what the one before left.
  const inTurn = queueRuns();
  const app: AppShell = {
    withActive: (fn) => {
      const w = activeWindow(focusedWindow()?.id ?? null);
      if (w) fn(w);
    },
    openWindow: (launch) => {
      Window.open(() => <EditorWindow launch={launch} app={app} />, {
        id: nextWindowId(),
        ...EDITOR_WINDOW_OPTIONS,
      });
    },
    // `Window.open` of an open id returns it where it is: focus brings it forward.
    openSettings: () => {
      Window.open(SettingsWindow, { id: "settings", ...SETTINGS_WINDOW_OPTIONS }).focus();
    },
    openGallery: () => {
      Window.open(GalleryWindow, { id: "ui-gallery", ...SETTINGS_WINDOW_OPTIONS, title: "UI Gallery", defaultSize: { width: 760, height: 720 } }).focus();
    },
    quit: createQuit(editorWindows, {
      quit: quitNow,
      cancel: () => Application.cancelQuitRequest(),
    }),
  };
  if (desktopAvailable) {
    // Logout, restart and shutdown ask about unsaved tabs too.
    Application.setQuitRequestOptions({ system: true });
    Application.on("quitRequest", app.quit);
    // One event per file reaches Aed for what Finder opened together: they are one batch.
    const openBatch = batchArrivals<string>(OPEN_BATCH, (paths) => void inTurn(() => openFromOutside(app, paths, "open")));
    Application.on("openFiles", ({ paths }) => openBatch(paths));
  }
  UrlScheme.on("open", ({ url }) => {
    const refs = parseOpenLink(url);
    if (refs) void inTurn(() => openFromOutside(app, refs, "refuse"));
  });
  setupApplicationMenu(app);
  cleanup(bindAppShortcuts(app));
  return <EditorWindow launch={launchFromHostParams()} app={app} />;
}

mount(App);
export default App;
