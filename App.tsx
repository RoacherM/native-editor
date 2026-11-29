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
import { activeWindow, askEachWindowThenQuit, editorWindows, nextWindowId, type AppShell } from "./src/windows";
import { launchFromHostParams, parseOpenLink } from "./src/workspace";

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
 * what the system opens with Aed. The first window is `aed`, not `"main"`:
 * headless `nsh test` (0.6.1) holds that id already and shows nothing in a
 * second window under it; its size is set here, not in nsh.json `window`,
 * which headless runs leave out (DESIGN.md 踩坑 16).
 */
function App(): JSX.Element {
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
    openSettings: () => {
      Window.open(SettingsWindow, { id: "settings", ...SETTINGS_WINDOW_OPTIONS });
    },
    openGallery: () => {
      Window.open(GalleryWindow, { id: "ui-gallery", ...SETTINGS_WINDOW_OPTIONS, title: "UI Gallery", defaultSize: { width: 760, height: 720 } });
    },
    quit: () =>
      askEachWindowThenQuit(editorWindows(), {
        quit: quitNow,
        cancel: () => Application.cancelQuitRequest(),
      }),
  };
  if (desktopAvailable) {
    // Logout, restart and shutdown ask about unsaved tabs too.
    Application.setQuitRequestOptions({ system: true });
    Application.on("quitRequest", app.quit);
    Application.on("openFiles", ({ paths }) => void openFromOutside(app, paths, "open"));
  }
  UrlScheme.on("open", ({ url }) => {
    const refs = parseOpenLink(url);
    if (refs) void openFromOutside(app, refs, "refuse");
  });
  setupApplicationMenu(app);
  cleanup(bindAppShortcuts(app));
  return (
    <Window id="aed" {...EDITOR_WINDOW_OPTIONS}>
      {() => <EditorWindow launch={launchFromHostParams()} app={app} />}
    </Window>
  );
}

mount(App);
export default App;
