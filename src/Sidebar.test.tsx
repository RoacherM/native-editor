import { TerminalSession } from "aed/native";
import { mount, signal, View, type JSX } from "nsh";
import { describe, expect, open, test } from "nsh/test";
import * as sidebarMod from "./Sidebar";
import { CommandPalette, Sidebar } from "./Sidebar";
import { EDITOR_THEMES, getThemeById } from "./themes";

async function runSh(command: string): Promise<void> {
  const session = new TerminalSession(40, 500);
  try {
    session.start({ shell: "/bin/sh", cwd: "/tmp", termProgram: "aed-test", resourcesDir: "" });
    session.write(new TextEncoder().encode(`( ${command} ); exit $?\n`));
    for (;;) {
      const ev = await session.nextEvent();
      if (ev.kind === "exit") {
        if (ev.code !== 0) {
          throw new Error(`runSh failed (exit ${ev.code}):\n${session.screenText()}`);
        }
        return;
      }
      if (ev.kind === "closed") throw new Error("runSh closed unexpectedly");
    }
  } finally {
    session.close();
  }
}

describe("Sidebar & CommandPalette Wave 2B contracts", () => {
  test("Changed empty state distinguishes clean Git repo from non-Git folder", () => {
    const resolveEmpty = (
      sidebarMod as unknown as {
        resolveChangedEmptyMessage?: (branch: string | undefined) => string;
      }
    ).resolveChangedEmptyMessage;
    expect(typeof resolveEmpty).toBe("function");
    expect(resolveEmpty!("main")).toBe("No uncommitted changes");
    expect(resolveEmpty!("feat/native-terminal")).toBe("No uncommitted changes");
    expect(resolveEmpty!("")).toBe("Not a Git repository");
    expect(resolveEmpty!(undefined)).toBe("No uncommitted changes");
  });

  test("splitPaletteLabel shows name first with its folder muted; sidebarCountLabel counts files or changes", () => {
    expect(sidebarMod.splitPaletteLabel("src/ui/Button.tsx")).toEqual({ name: "Button.tsx", dir: "src/ui" });
    expect(sidebarMod.splitPaletteLabel("README.md")).toEqual({ name: "README.md", dir: "" });
    expect(sidebarMod.sidebarCountLabel(13, "all")).toBe("13 files");
    expect(sidebarMod.sidebarCountLabel(1, "all")).toBe("1 file");
    expect(sidebarMod.sidebarCountLabel(3, "changed")).toBe("3 changed");
    expect(sidebarMod.sidebarCountLabel(0, "changed")).toBe("");
  });

  test("uses Gallery zero-signal Tree/Command state classes, revealItem, :line navigation, and > mode switch", () => {
    expect(sidebarMod.treeRowTextOverflow(false)).toBe("ellipsis");
    expect(sidebarMod.treeRowTextOverflow(true)).toBe("ellipsis-middle");
    expect(
      sidebarMod.resolveWorkspaceFolderName("/Users/byronwayne/Projects/dev-efficiency-2026-11"),
    ).toBe("dev-efficiency-2026-11");

    const compiled = Object.values(sidebarMod).map(String).join("\n");

    // Changed empty state + middle ellipsis + no orphaned diff glyph
    expect(compiled).toContain("ellipsis-middle");
    expect(compiled).toContain("sidebar-changed-empty");
    expect(compiled).not.toContain('"diff"');
    expect(compiled).not.toContain("SIDEBAR_FILTER_ITEMS");

    // Gallery zero-signal Tree & Command contracts: native state classes, revealItem, no highlightedId signal
    // macOS source-list metrics (AppKit's default sidebar row size, as Peek's): 13pt body text, 16pt icons, 28pt rows.
    expect(sidebarMod.TREE_ROW_LABEL_CLASS).toContain("text-[13px]");
    expect(sidebarMod.TREE_ROW_LABEL_CLASS).not.toContain("text-xs");
    expect(sidebarMod.TREE_FILE_ICON_SIZE).toBe(16);
    expect(sidebarMod.TREE_ROW_HEIGHT).toBe(28);
    expect(sidebarMod.TREE_ITEM_CLASS).toContain("selected:bg-foreground/10");
    expect(sidebarMod.TREE_ITEM_CLASS).toContain("focus-visible:-outline-offset-2");
    expect(sidebarMod.TREE_ITEM_CLASS).not.toContain(" focus:outline");
    expect(sidebarMod.TREE_CHEVRON_CLASS).toContain("group-aria-expanded:rotate-90");
    expect(compiled).toContain("group-selected:font-medium");
    expect(compiled).not.toContain("chevron-down");
    expect(compiled).toContain("revealItem");
    expect(compiled).toContain("reveal: true");
    expect(compiled).toContain("focus:bg-primary/15");
    expect(compiled).not.toContain("onHighlightChange");
    expect(compiled).toContain("goto:");
    expect(compiled).toContain('">"');
  });

  test("mounts Sidebar & CommandPalette reactively across all 8 themes, branch states, and expanded Set toggles", () => {
    const filterMode = signal<"all" | "changed">("changed");
    const branch = signal<string>("");
    const expandedIds = signal<string[]>(["/w/src"]);
    const selectedPath = signal<string | null>(null);
    const paletteOpen = signal(false);
    const paletteMode = signal<"files" | "commands">("commands");
    const theme = signal(EDITOR_THEMES[0]);
    const treeItems = signal([
      {
        id: "/w/src",
        label: "src",
        children: [{ id: "/w/src/deep/nested/Button.tsx", label: "Button.tsx" }],
      },
    ]);

    function Harness(): JSX.Element {
      return (
        <View class="flex-1">
          <Sidebar
            root={() => "/w/native-editor"}
            {...({ branch: () => branch() } as Record<string, unknown>)}
            filterMode={filterMode}
            treeItems={() => (filterMode() === "changed" ? [] : treeItems())}
            expandedIds={expandedIds}
            selectedPath={selectedPath}
            gitStatusMap={() => ({ "src/deep/nested/Button.tsx": "M" })}
            notice={() => null}
            theme={() => theme()}
            onSelectFile={() => undefined}
          />
          <CommandPalette
            open={paletteOpen}
            mode={() => paletteMode()}
            root={() => "/w/native-editor"}
            fileItems={() => [{ id: "/w/src/Button.tsx", label: "src/Button.tsx", group: "Files" }]}
            commandItems={() => [
              { id: "toggle-sidebar", label: "View: Toggle Sidebar", shortcut: "mod+b", group: "View" },
            ]}
            theme={() => theme()}
            onSelectFile={() => undefined}
            onRunCommand={() => undefined}
          />
        </View>
      );
    }

    const unmount = mount(Harness);
    try {
      branch.set("main");
      filterMode.set("all");
      expandedIds.set([]);
      expandedIds.set(["/w/src"]);
      paletteOpen.set(true);
      paletteMode.set("files");
      for (const nextTheme of EDITOR_THEMES) {
        theme.set(nextTheme);
      }
      theme.set(getThemeById("tokyo-night"));
      paletteOpen.set(false);
    } finally {
      unmount();
    }
  });

  test("filterTreeItems recursively preserves matching items and ancestor folders while excluding disabled notices", () => {
    const filterTreeItems = (
      sidebarMod as unknown as {
        filterTreeItems?: (
          items: readonly import("nsh/base").TreeItem[],
          query: string,
        ) => import("nsh/base").TreeItem[];
      }
    ).filterTreeItems;
    expect(typeof filterTreeItems).toBe("function");

    const items: import("nsh/base").TreeItem[] = [
      {
        id: "/w/src",
        label: "src",
        children: [
          {
            id: "/w/src/deep",
            label: "deep",
            children: [
              { id: "/w/src/deep/Button.tsx", label: "Button.tsx" },
              { id: "/w/src/deep/Input.tsx", label: "Input.tsx" },
            ],
          },
          { id: "/w/src/index.ts", label: "index.ts" },
        ],
      },
      {
        id: "/w/docs",
        label: "docs",
        children: [{ id: "/w/docs/guide.md", label: "guide.md" }],
      },
      { id: "/w/README.md", label: "README.md" },
      { id: "/w/\u0000notice", label: "5 more items not shown", disabled: true },
    ];

    expect(filterTreeItems!(items, "")).toEqual(items);
    expect(filterTreeItems!(items, "   ")).toEqual(items);

    expect(filterTreeItems!(items, "button")).toEqual([
      {
        id: "/w/src",
        label: "src",
        children: [
          {
            id: "/w/src/deep",
            label: "deep",
            children: [{ id: "/w/src/deep/Button.tsx", label: "Button.tsx" }],
          },
        ],
      },
    ]);

    expect(filterTreeItems!(items, "more")).toEqual([]);
    expect(filterTreeItems!(items, "docs")).toEqual([
      { id: "/w/docs", label: "docs", children: [] },
    ]);
  });

  test("headless E2E: Changed filter renders centered empty state instead of blank void and CommandPalette highlights & selects cleanly", async () => {
    const dir = `/tmp/aed-sidebar-clean-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await runSh(
      `rm -rf "${dir}" && mkdir -p "${dir}" && printf '# Clean Repo\\n' > "${dir}/README.md" && git -C "${dir}" init -q && git -C "${dir}" config user.email test@aed.local && git -C "${dir}" config user.name Aed && git -C "${dir}" add README.md && git -C "${dir}" commit -q -m init`,
    );
    try {
      const app = await open("../App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
      });

      await app.waitFor("id:sidebar-workspace-title");
      expect(app.shows("id:sidebar-header")).toBe(true);
      expect(app.shows("id:sidebar-filter-all")).toBe(true);
      expect(app.shows("id:sidebar-filter-changed")).toBe(true);
      expect(app.shows("label:Show all files")).toBe(true);
      expect(app.shows("label:Show changed files")).toBe(true);
      expect(app.shows("text:All")).toBe(false);
      expect(app.shows("text:Changed")).toBe(false);

      // Switch to Changed on clean temp repo -> shows centered empty state
      await app.press("id:sidebar-filter-changed");
      await app.waitFor("id:sidebar-changed-empty");
      expect(app.shows("text:No uncommitted changes")).toBe(true);

      // Switch back to All -> restores workspace tree
      await app.press("id:sidebar-filter-all");
      await app.waitFor("id:workspace-tree");
      expect(app.shows("id:sidebar-changed-empty")).toBe(false);

      // CommandPalette opens inModalShell, renders Keycaps, moves highlight, and closes on Escape
      await app.keyboard.press("mod+shift+p");
      await app.waitFor("id:command-palette");
      await app.keyboard.press("arrowdown");
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows("id:command-palette"), { timeout: 3000 });
    } finally {
      await runSh(`rm -rf "${dir}"`);
    }
  });

  test("headless E2E: bottom sidebar filter temporarily expands ancestors, updates count, handles Escape/ArrowDown/Clear/Empty, restores expandedIds, and leaves mod+f to editor", async () => {
    const dir = `/tmp/aed-sidebar-filter-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await runSh(
      `rm -rf "${dir}" && mkdir -p "${dir}/deep/nested" "${dir}/docs" && printf 'const TOP = 1;\\n' > "${dir}/alpha.ts" && printf 'export const LEAF = 1;\\n' > "${dir}/deep/nested/leaf.ts" && printf '# Docs\\n' > "${dir}/docs/guide.md"`,
    );
    try {
      const app = await open("../App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
      });

      await app.waitFor("id:sidebar-filter-input");
      expect(app.shows("label:Filter files")).toBe(true);
      expect(app.shows("id:sidebar-filter-clear")).toBe(false);
      expect(app.shows("text:3 files")).toBe(true);

      // Originally expand docs/ and leave deep/ collapsed
      await app.press("text:docs");
      await app.waitFor("text:guide.md");
      expect(app.shows("text:leaf.ts")).toBe(false);

      // Typing "leaf" keeps deep/nested/leaf.ts, temporarily expands ancestors, updates count, shows clear button
      await app.type("id:sidebar-filter-input", "leaf");
      await app.waitFor("text:leaf.ts");
      await app.waitFor("id:sidebar-filter-clear");
      expect(app.shows("label:Clear filter")).toBe(true);
      expect(app.shows("text:1 file")).toBe(true);
      expect(app.shows("text:alpha.ts")).toBe(false);
      expect(app.shows("text:guide.md")).toBe(false);

      // Escape clears non-empty filter and restores original expandedIds (docs stays open, deep collapses back)
      await app.keyboard.press("escape");
      await app.waitUntil(() => !app.shows("id:sidebar-filter-clear"), { timeout: 3000 });
      expect(app.value("id:sidebar-filter-input")).toBe("");
      expect(app.shows("text:3 files")).toBe(true);
      expect(app.shows("text:guide.md")).toBe(true);
      expect(app.shows("text:leaf.ts")).toBe(false);

      // Non-matching filter shows sidebar-filter-empty and 0 files; Clear button restores tree
      await app.type("id:sidebar-filter-input", "no-such-file-xyz");
      await app.waitFor("id:sidebar-filter-empty");
      expect(app.shows("id:workspace-tree")).toBe(false);
      expect(app.shows("text:0 files")).toBe(true);
      await app.press("id:sidebar-filter-clear");
      await app.waitFor("id:workspace-tree");
      expect(app.shows("id:sidebar-filter-empty")).toBe(false);
      expect(app.shows("id:sidebar-filter-clear")).toBe(false);
      expect(app.shows("text:3 files")).toBe(true);

      // ArrowDown in filter input focuses the tree so keyboard navigation opens the filtered file
      await app.type("id:sidebar-filter-input", "alpha");
      await app.waitFor("text:alpha.ts");
      await app.keyboard.press("down");
      await app.keyboard.press("down");
      await app.waitFor("id:tab-select-alpha.ts");
      await app.waitFor("id:preview-editor");

      // mod+f still opens the editor FindBar (sidebar filter never hijacks mod+f)
      await app.keyboard.press("mod+f");
      await app.waitFor("id:editor-find-input");
    } finally {
      await runSh(`rm -rf "${dir}"`);
    }
  });
});
