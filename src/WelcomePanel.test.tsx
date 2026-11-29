import * as os from "os";
import * as path from "path";
import { mount, signal, View, type JSX } from "nsh";
import { describe, expect, open, test } from "nsh/test";
import { EDITOR_THEMES, getThemeById } from "./themes";
import * as welcomeMod from "./WelcomePanel";
import { EmptyEditorPanel, welcomeLayout, WelcomePanel } from "./WelcomePanel";
import { shortenHomePath } from "./workspace";

const FIXTURE_ROOT = decodeURIComponent(new URL("../fixtures", import.meta.url).pathname).replace(
  /\/+$/,
  "",
);

function hexRgba(hex: string): string {
  return `${hex.toLowerCase()}ff`;
}

describe("WelcomePanel Quiet Center launcher & Recent workspace list", () => {
  test("welcomeLayout adapts cleanly across wide, short, and narrow boxes without legacy Bauhaus blocks", () => {
    expect(welcomeLayout(1280, 764)).toEqual({ narrow: false, maxRecent: 5 });
    expect(welcomeLayout(360, 764)).toEqual({ narrow: true, maxRecent: 5 });
    expect(welcomeLayout(760, 320)).toEqual({ narrow: false, maxRecent: 4 });
    expect(welcomeLayout(760, 200)).toEqual({ narrow: false, maxRecent: 1 });

    const compiled = Object.values(welcomeMod).map(String).join("\n");
    expect(compiled).not.toContain("BAUHAUS_MINERALS");
    expect(compiled).not.toContain("drawBauhausComposition");
    expect(compiled).not.toContain("Helvetica Neue");
  });

  test("empty state renders three actionable tiles without header banner or empty bottom bar, and tiles trigger actions", async () => {
    const carbon = getThemeById("industrial-carbon");
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: {
        "aed.recentWorkspaces": "[]",
        "aed.theme": carbon.id,
      },
    });

    await app.waitFor("id:welcome-panel");
    expect(app.shows("id:welcome-actions")).toBe(true);
    expect(app.shows("id:welcome-open-folder")).toBe(true);
    expect(app.shows("id:welcome-new-file")).toBe(true);
    expect(app.shows("id:welcome-toggle-terminal")).toBe(true);
    expect(app.shows("text:Open Folder…")).toBe(true);
    expect(app.shows("text:New File")).toBe(true);
    expect(app.shows("text:Terminal")).toBe(true);
    expect(app.shows("text:Recent")).toBe(false);
    expect(app.shows("text:Aed")).toBe(false);
    expect(app.shows("id:status-bar")).toBe(false);
    expect(app.spanStyle("text:Open Folder…").color).toBe(hexRgba(carbon.ui.foreground));

    // Clicking Terminal tile opens terminal and reveals StatusBar
    await app.press("id:welcome-toggle-terminal");
    await app.waitFor("id:terminal-pane");
    expect(app.shows("id:status-bar")).toBe(true);
    await app.press("id:titlebar-toggle-terminal");
    await app.waitUntil(() => !app.shows("id:terminal-pane"), { timeout: 3000 });
    expect(app.shows("id:status-bar")).toBe(false);

    // Clicking New File tile creates an untitled tab and reveals StatusBar
    await app.press("id:welcome-new-file");
    await app.waitFor("id:preview-editor");
    expect(app.shows("id:welcome-panel")).toBe(false);
    expect(app.shows("id:status-bar")).toBe(true);
  });

  test("Recent list renders up to 5 clean rows without loud red indices, reacts to themes, holds cleanly at minimum window size 760×520, and opens workspace", async () => {
    const home = os.homedir();
    const tokyo = getThemeById("tokyo-night");
    const paper = getThemeById("industrial-paper");
    const fixtureParent = shortenHomePath(path.dirname(FIXTURE_ROOT), home);
    const recentList = [
      FIXTURE_ROOT,
      path.join(home, "Projects", "alpha"),
      path.join(home, "Projects", "beta"),
      path.join(home, "Projects", "gamma"),
      path.join(home, "Projects", "delta"),
      path.join(home, "Projects", "overflow-sixth"),
    ];

    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: {
        "aed.recentWorkspaces": JSON.stringify(recentList),
        "aed.theme": tokyo.id,
      },
    });

    await app.waitFor("id:welcome-recent-fixtures");
    expect(app.shows("text:Recent")).toBe(true);
    expect(app.shows("text:01")).toBe(false);
    expect(app.shows("text:05")).toBe(false);
    expect(app.shows("text:fixtures")).toBe(true);
    expect(app.shows(`text:${fixtureParent}`)).toBe(true);
    expect(app.shows("id:welcome-recent-alpha")).toBe(true);
    expect(app.shows("text:~/Projects")).toBe(true);
    expect(app.shows("id:welcome-recent-delta")).toBe(true);
    expect(app.shows("id:welcome-recent-overflow-sixth")).toBe(false);

    expect(app.spanStyle("text:Open Folder…").color).toBe(hexRgba(tokyo.ui.foreground));
    expect(app.spanStyle("text:fixtures").color).toBe(hexRgba(tokyo.ui.foreground));

    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    await app.press(`id:theme-preset-${paper.id}`);
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("id:font-settings-dialog"), { timeout: 3000 });

    expect(app.spanStyle("text:Open Folder…").color).toBe(hexRgba(paper.ui.foreground));
    expect(app.spanStyle("text:fixtures").color).toBe(hexRgba(paper.ui.foreground));

    await app.setViewport(760, 520);
    expect(app.shows("id:welcome-open-folder")).toBe(true);
    expect(app.shows("id:welcome-new-file")).toBe(true);
    expect(app.shows("id:welcome-toggle-terminal")).toBe(true);
    expect(app.shows("id:welcome-recent-fixtures")).toBe(true);

    await app.setViewport(1280, 800);
    await app.press("id:welcome-recent-fixtures");
    await app.waitFor("id:empty-editor-panel");
    expect(app.shows("id:workspace-tree")).toBe(true);
    expect(app.shows("id:status-bar")).toBe(true);
    expect(app.shows("id:welcome-panel")).toBe(false);
  });

  test("mounts WelcomePanel and EmptyEditorPanel reactively across all 8 themes", () => {
    const recent = signal<string[]>([]);
    const theme = signal(EDITOR_THEMES[0]);

    function Harness(): JSX.Element {
      return (
        <View class="flex-1">
          <WelcomePanel
            recentWorkspaces={recent}
            theme={theme}
            onOpenFolder={() => undefined}
            onNewFile={() => undefined}
            onToggleTerminal={() => undefined}
            onSelectRecentWorkspace={() => undefined}
          />
          <EmptyEditorPanel
            theme={theme}
            onQuickOpen={() => undefined}
            onOpenFolder={() => undefined}
            onCloseFolder={() => undefined}
            onToggleTerminal={() => undefined}
          />
        </View>
      );
    }

    const unmount = mount(Harness);
    try {
      recent.set([FIXTURE_ROOT, "/tmp/demo"]);
      for (const nextTheme of EDITOR_THEMES) {
        theme.set(nextTheme);
      }
      recent.set([]);
    } finally {
      unmount();
    }
  });
});
