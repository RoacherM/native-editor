import { mount, signal, Text, token, View, type JSX } from "nsh";
import { describe, expect, test } from "nsh/test";
import { badgeForPath } from "./classify";
import * as iconsMod from "./icons";
import { FileBadge, fileIconForPath, Icon, ICON_ASSETS } from "./icons";
import { EDITOR_THEMES, getThemeById, syncThemeTokens } from "./themes";
import * as uiMod from "./ui";
import {
  ActionTile,
  createZoom,
  disambiguateTabParents,
  formatShortcut,
  IconButton,
  IconToggle,
  IconToolbar,
  Keycap,
  ModalShell,
  NoticeBanner,
  resolveNotice,
  SegmentedControl,
  SurfaceButton,
  TabStrip,
  ViewportPill,
} from "./ui";

interface DemoTab {
  id: string;
  label: string;
  path: string;
  dirty: boolean;
}

describe("L2 Industrial UI & Icon pure unit contracts", () => {
  test("every IconName is a vendored Lucide SVG asset drawn by <Image>, with no hand-drawn Canvas glyphs left", () => {
    const names = Object.keys(ICON_ASSETS);
    expect(names.length).toBeGreaterThanOrEqual(26);
    for (const name of names) {
      const asset = ICON_ASSETS[name as keyof typeof ICON_ASSETS];
      expect(asset.url).toContain(`icons/${name}.svg`);
      expect(asset.size.width).toBe(24);
    }
    expect("opticalStrokeWidth" in iconsMod).toBe(false);
    expect("AppLogo" in iconsMod).toBe(false);
    expect(String(iconsMod.Icon)).not.toContain("Canvas");
  });

  test("badgeForPath gives monochrome ≡ to extensionless ts/pdf and proper glyphs to real extensions", () => {
    expect(badgeForPath("ts")).toBe("≡");
    expect(badgeForPath("pdf")).toBe("≡");
    expect(badgeForPath("main.ts")).toBe("TS");
    expect(badgeForPath("report.pdf")).toBe("PDF");
  });

  test("fileIconForPath draws one line-icon family per kind instead of mixed text badges", () => {
    expect(fileIconForPath("Makefile")).toBe("file");
    expect(fileIconForPath("ts")).toBe("file");
    expect(fileIconForPath("src/App.tsx")).toBe("file-code");
    expect(fileIconForPath("README.md")).toBe("file-text");
    expect(fileIconForPath("notes.txt")).toBe("file-text");
    expect(fileIconForPath("flow.mmd")).toBe("diagram");
    expect(fileIconForPath("metrics.csv")).toBe("table");
    expect(fileIconForPath("fix.patch")).toBe("file-diff");
    expect(fileIconForPath("poster.png")).toBe("image");
    expect(fileIconForPath("clip.mp4")).toBe("video");
    expect(fileIconForPath("tone.wav")).toBe("music");
    expect(fileIconForPath("nsh.json")).toBe("file-json");
    expect(fileIconForPath("events.jsonl")).toBe("file-json");
    expect(fileIconForPath("manual.pdf")).toBe("file-pdf");
    expect(fileIconForPath("sample.bin")).toBe("file");
  });

  test("modalSurfaceClass gives dialogs a padded card and the palette an edge-to-edge popover surface", () => {
    const palette = uiMod.modalSurfaceClass("palette");
    expect(palette).toContain("bg-popover");
    expect(palette).toContain("border-border");
    expect(palette).toContain("overflow-hidden");
    expect(palette).not.toContain("p-5");
    expect(uiMod.modalSurfaceClass("dialog")).toContain("p-5");
  });

  test("tabCloseClass hides idle close buttons until the tab is hovered, keeps active/dirty ones visible", () => {
    const idle = uiMod.tabCloseClass(false);
    expect(idle).toContain("opacity-0");
    expect(idle).toContain("group-hover/tab:opacity-100");
    expect(idle).toContain("focus-visible:opacity-100");
    expect(idle).toContain("motion-reduce:transition-none");
    expect(uiMod.tabCloseClass(true)).not.toContain("opacity-0");
    expect(uiMod.tabStripChipClass("h-9", false)).toContain("group/tab");
  });

  test("disambiguateTabParents adds parent/ only when two tabs share a basename", () => {
    expect(disambiguateTabParents(["/w/a/main.ts", "/w/b/README.md"])).toEqual({});
    expect(
      disambiguateTabParents(["/w/web/index.ts", "/w/api/index.ts", "/w/README.md"])
    ).toEqual({
      "/w/web/index.ts": "web",
      "/w/api/index.ts": "api",
    });
  });

  test("createZoom clamps min/max, steps cleanly, and supports both percentage and ratio scales", () => {
    const z = createZoom(50, 150, 25, 100);
    expect(z.percentLabel()).toBe("100%");
    z.zoomIn();
    expect(z.percentLabel()).toBe("125%");
    z.zoomIn();
    z.zoomIn();
    expect(z.value()).toBe(150);
    expect(z.canZoomIn()).toBe(false);
    z.reset();
    expect(z.value()).toBe(100);
    z.zoomOut();
    z.zoomOut();
    z.zoomOut();
    expect(z.value()).toBe(50);
    expect(z.canZoomOut()).toBe(false);

    const ratioZoom = createZoom(0.5, 2, 0.25, 1);
    expect(ratioZoom.percentLabel()).toBe("100%");
    ratioZoom.zoomIn();
    expect(ratioZoom.percentLabel()).toBe("125%");
  });

  test("resolveNotice strictly enforces saveError > diskConflict > diskMissing > openError > readOnly and fires callbacks", () => {
    let resolvedChoice = "";
    let dismissedSave = false;
    let closedMissing = false;
    let savedAsMissing = false;
    let dismissedOpen = false;

    const full = {
      fileName: "a.ts",
      saveError: "EACCES",
      diskConflict: true,
      diskMissing: true,
      openError: "ENOENT",
      readOnly: "Read-only",
      onDismissSaveError: () => {
        dismissedSave = true;
      },
      onResolveConflict: (choice: "reload" | "keep") => {
        resolvedChoice = choice;
      },
      onCloseMissing: () => {
        closedMissing = true;
      },
      onSaveAsMissing: () => {
        savedAsMissing = true;
      },
      onDismissOpenError: () => {
        dismissedOpen = true;
      },
    };

    const s1 = resolveNotice(full)!;
    expect(s1.testID).toBe("save-error-banner");
    s1.actions[0].onPress?.();
    expect(dismissedSave).toBe(true);

    const s2 = resolveNotice({ ...full, saveError: null })!;
    expect(s2.testID).toBe("disk-conflict-banner");
    expect(s2.actions.map((a) => a.testID)).toEqual([
      "disk-conflict-keep-btn",
      "disk-conflict-reload-btn",
    ]);
    s2.actions[0].onPress?.();
    expect(resolvedChoice).toBe("keep");
    s2.actions[1].onPress?.();
    expect(resolvedChoice).toBe("reload");

    const s3 = resolveNotice({ ...full, saveError: null, diskConflict: false })!;
    expect(s3.testID).toBe("file-missing-banner");
    expect(s3.actions.map((a) => a.testID)).toEqual([
      "file-missing-close-btn",
      "file-missing-save-as-btn",
    ]);
    s3.actions[0].onPress?.();
    s3.actions[1].onPress?.();
    expect(closedMissing).toBe(true);
    expect(savedAsMissing).toBe(true);

    const s4 = resolveNotice({
      ...full,
      saveError: null,
      diskConflict: false,
      diskMissing: false,
    })!;
    expect(s4.testID).toBe("open-error-banner");
    s4.actions[0].onPress?.();
    expect(dismissedOpen).toBe(true);

    const s5 = resolveNotice({
      ...full,
      saveError: null,
      diskConflict: false,
      diskMissing: false,
      openError: null,
    })!;
    expect(s5.testID).toBe("read-only-banner");
    expect(s5.muted).toBe(true);
    expect(s5.actions).toEqual([]);

    expect(resolveNotice({})).toBeNull();
  });

  test("formatShortcut formats keystrokes via keymap.label and falls back on preformatted strings", () => {
    expect(formatShortcut("mod+p").length).toBeGreaterThan(0);
    expect(formatShortcut("⌘⇧W")).toBe("⌘⇧W");
    expect(formatShortcut("")).toBe("");
  });

  test("TabStrip draws borderless pill tabs on the editor surface (Peek): no row horizon, no inter-tab dividers, no accent bar", () => {
    const helpers = uiMod as unknown as {
      tabStripRowClass?: (heightClass: string, extra?: string) => string;
      tabStripChipClass?: (heightClass: string, active: boolean) => string;
      TAB_STRIP_TRAILING_CLASS?: string;
    };
    expect(typeof helpers.tabStripRowClass).toBe("function");
    expect(typeof helpers.tabStripChipClass).toBe("function");

    const rowCls = helpers.tabStripRowClass!("h-9");
    expect(rowCls).toContain("bg-background");
    expect(rowCls).toContain("pl-1.5");
    expect(rowCls).not.toContain("px-1.5");
    expect(rowCls).not.toContain("border-b");

    const activeCls = helpers.tabStripChipClass!("h-9", true);
    expect(activeCls).toContain("rounded-md");
    expect(activeCls).toContain("bg-foreground/10");
    expect(activeCls).not.toContain("border-r");

    const inactiveCls = helpers.tabStripChipClass!("h-9", false);
    expect(inactiveCls).toContain("bg-transparent");
    expect(inactiveCls).toContain("hover:bg-foreground/5");
    expect(inactiveCls).not.toContain("border-r");

    expect(String(uiMod.TabStrip)).not.toContain("h-[2px]");
    expect(helpers.TAB_STRIP_TRAILING_CLASS).toContain("pl-1.5");
    expect(helpers.TAB_STRIP_TRAILING_CLASS).toContain("pr-2");
  });

  test("modalPopupClass centers exact-width popup via mx-auto and margin top offset so backdrop receives outside clicks", () => {
    const helpers = uiMod as unknown as {
      modalPopupClass?: (widthClass?: string, topOffsetClass?: string) => string;
    };
    expect(typeof helpers.modalPopupClass).toBe("function");

    const defCls = helpers.modalPopupClass!();
    expect(defCls).toContain("mx-auto");
    expect(defCls).toContain("mt-16");
    expect(defCls).toContain("w-[480px]");
    expect(defCls).toContain("max-w-[92%]");
    expect(defCls).not.toContain("items-center");
    expect(defCls).not.toContain("pt-");

    const paletteCls = helpers.modalPopupClass!("w-[520px]", "mt-12");
    expect(paletteCls).toContain("mx-auto");
    expect(paletteCls).toContain("mt-12");
    expect(paletteCls).toContain("w-[520px]");
    expect(paletteCls).toContain("max-w-[92%]");
  });

  test("IconToggle supports ghost and toolbar variants without boolean switches; toolbar omits hover background", () => {
    const iconToggleClass = (
      uiMod as unknown as { iconToggleClass?: (variant?: "ghost" | "toolbar") => string }
    ).iconToggleClass;
    expect(typeof iconToggleClass).toBe("function");

    const ghost = iconToggleClass!("ghost");
    expect(ghost).toContain("hover:bg-foreground/10");
    expect(ghost).toContain("active:bg-foreground/15");
    expect(ghost).toContain("aria-pressed:bg-background");

    const toolbar = iconToggleClass!("toolbar");
    expect(toolbar).toContain("bg-transparent");
    expect(toolbar).toContain("active:bg-foreground/15");
    expect(toolbar).toContain("aria-pressed:");
    expect(toolbar).not.toContain("hover:");
  });
});

describe("L2 Industrial UI headless mount & reactive state transitions", () => {
  test("mounts all L2 primitives and drives reactive tab, segment, zoom, banner, modal, and theme transitions", async () => {
    const mode = signal<"preview" | "source" | "diff">("preview");
    const zoom = createZoom(25, 400, 25, 100);
    const modalOpen = signal(false);
    const tabs = signal<DemoTab[]>([
      { id: "/w/web/index.ts", label: "index.ts", path: "/w/web/index.ts", dirty: false },
      { id: "/w/api/index.ts", label: "index.ts", path: "/w/api/index.ts", dirty: true },
    ]);
    const activeTab = signal<string>("/w/web/index.ts");
    const saveErr = signal<string | null>("EACCES");
    const conflict = signal(true);
    const missing = signal(true);
    const openErr = signal<string | null>("ENOENT");
    const readOnly = signal<string | null>("Read-only");

    function Harness(): JSX.Element {
      return (
        <View class="flex-1 bg-background">
          <TabStrip
            testID="demo-tabs"
            items={tabs()}
            activeId={activeTab()}
            getId={(t) => t.id}
            getLabel={(t) => t.label}
            getPath={(t) => t.path}
            isDirty={(t) => t.dirty}
            selectTestIdPrefix="terminal-tab"
            closeTestIdPrefix="terminal-tab-close"
            leading={(t) => <FileBadge name={t.path} />}
            trailing={
              <IconToolbar accessibilityLabel="Terminal actions">
                <IconButton
                  icon="plus"
                  iconSize={14}
                  testID="terminal-add-btn"
                  accessibilityLabel="New terminal tab"
                />
                <IconButton
                  icon="close"
                  iconSize={14}
                  testID="terminal-hide-btn"
                  accessibilityLabel="Hide terminal"
                />
              </IconToolbar>
            }
            onSelect={(id) => activeTab.set(String(id))}
            onClose={(id) => tabs.update((l) => l.filter((x) => x.id !== String(id)))}
          />
          <NoticeBanner
            fileName="index.ts"
            saveError={saveErr()}
            diskConflict={conflict()}
            diskMissing={missing()}
            openError={openErr()}
            readOnly={readOnly()}
          />
          <View class="flex-row items-center gap-2 p-2">
            <SurfaceButton variant="primary" label="Save" tooltip="Save file" />
            <SurfaceButton variant="secondary" size="sm" label="Cancel" />
            <SurfaceButton variant="ghost" selected label="Ghost" />
            <IconButton icon="branch" accessibilityLabel="Show changed files" tooltip="Changed files" />
            <IconToggle
              icon="sidebar"
              accessibilityLabel="Toggle sidebar"
              pressed={true}
              {...({ variant: "toolbar" } as Record<string, unknown>)}
              onChange={() => undefined}
            />
            <IconToggle
              icon="files"
              accessibilityLabel="Show all files"
              pressed={false}
              {...({ variant: "ghost" } as Record<string, unknown>)}
              onChange={() => undefined}
            />
            <ActionTile
              icon="folder"
              label="Open Folder…"
              shortcut="mod+o"
              testID="tile-open"
              onPress={() => undefined}
            />
            <FileBadge name="ts" />
            <Icon name="sidebar" size={12} />
            <Icon name="file-plus" size={14} />
            <Icon name="terminal" size={14} />
            <Keycap shortcut="mod+p" />
            <SegmentedControl
              value={mode()}
              onChange={(m) => mode.set(m)}
              items={[
                { value: "preview", label: "Preview", testID: "mode-preview" },
                { value: "source", label: "Code", testID: "mode-source" },
                { value: "diff", label: "Diff", icon: "branch", testID: "mode-diff" },
              ]}
            />
          </View>
          <ViewportPill meta="320 × 180" zoom={zoom} zoomTestIdPrefix="image" />
          <ModalShell
            open={modalOpen}
            title="Preferences"
            testID="font-settings-dialog"
            closeTestID="font-dialog-close"
            closeAccessibilityLabel="Close preferences"
          >
            <Text>{`Active:${token("primary")}`}</Text>
          </ModalShell>
        </View>
      );
    }

    const unmount = mount(Harness);
    try {
      // Drive reactive transitions across all mounted primitives
      mode.set("diff");
      zoom.zoomIn();
      zoom.reset();
      tabs.update((list) => [
        { ...list[0], dirty: true },
        list[1],
        { id: "/w/README.md", label: "README.md", path: "/w/README.md", dirty: false },
      ]);
      activeTab.set("/w/api/index.ts");

      // Cascade NoticeBanner through all 5 priority levels down to null
      saveErr.set(null);
      conflict.set(false);
      missing.set(false);
      openErr.set(null);
      readOnly.set(null);

      // Modal open -> close without <If> teardown
      modalOpen.set(true);
      modalOpen.set(false);

      // Exercise syncThemeTokens across all 8 themes
      for (const theme of EDITOR_THEMES) {
        await syncThemeTokens(theme);
      }
      await syncThemeTokens(getThemeById("industrial-paper"));
    } finally {
      unmount();
    }
  });
});
