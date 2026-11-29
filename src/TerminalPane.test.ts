import { TerminalSession } from "aed/native";
import { describe, expect, open, test } from "nsh/test";
import * as termMod from "./TerminalPane";
import { linkTarget } from "./TerminalPane";

async function runShTerm(command: string): Promise<void> {
  const session = new TerminalSession(40, 500);
  try {
    session.start({ shell: "/bin/sh", cwd: "/tmp", termProgram: "aed-test", resourcesDir: "" });
    session.write(new TextEncoder().encode(`( ${command} ); exit $?\n`));
    for (;;) {
      const ev = await session.nextEvent();
      if (ev.kind === "exit") {
        if (ev.code !== 0) throw new Error(`runShTerm failed (${ev.code})`);
        return;
      }
      if (ev.kind === "closed") throw new Error("runShTerm closed unexpectedly");
    }
  } finally {
    session.close();
  }
}

describe("TerminalPane Wave 2B unit & headless contracts", () => {
  test("terminal tab labels: the program alone, a position prefix only among several, never a running counter", () => {
    expect(termMod.terminalTabLabel("zsh", 0, 1)).toBe("zsh");
    expect(termMod.terminalTabLabel("zsh", 0, 2)).toBe("1 · zsh");
    expect(termMod.terminalTabLabel("vim", 1, 2)).toBe("2 · vim");
    expect("buildShellProfileMenuItems" in termMod).toBe(false);
    expect("NewTabProfileItem" in termMod).toBe(false);
  });

  test("linkTarget preserves App.test.tsx compatibility and supports #L anchors and OSC 8 file:// URLs", () => {
    expect(linkTarget("https://example.com/a?b=1", "/w", "/h")).toEqual({
      url: "https://example.com/a?b=1",
    });
    expect(linkTarget("src/a.ts:12:3", "/w", "/h")).toEqual({ file: "/w/src/a.ts" });
    expect(linkTarget("src/a.ts:12", "/w", "/h")).toEqual({ file: "/w/src/a.ts" });
    expect(linkTarget("src/a.ts#L12", "/w", "/h")).toEqual({ file: "/w/src/a.ts" });
    expect(linkTarget("~/notes.md:9", "/w", "/h")).toEqual({ file: "/h/notes.md" });
    expect(linkTarget("/etc/hosts", "/w", "/h")).toEqual({ file: "/etc/hosts" });
    expect(linkTarget("ftp://x", "/w", "/h")).toEqual({ file: "/w/ftp:/x" });
    expect(linkTarget("file:///Users/me/proj/src/a.ts#L5", "/w", "/h")).toEqual({
      file: "/Users/me/proj/src/a.ts",
    });
  });

  test("openTerminalLink resolves :line:col, #L, ~, and OSC 8 file:// via resolveTarget + statDisk and forwards 1-based location", async () => {
    const openTerminalLink = (
      termMod as unknown as {
        openTerminalLink?: (
          raw: string,
          opts: { baseDir: string; homeDir: string },
          deps: {
            stat: (p: string) => Promise<{ isFile: boolean; isDirectory: boolean } | null>;
            openExternal: (url: string) => void;
            onFileOpen?: (filePath: string, location?: { line: number; column: number }) => void;
          },
        ) => Promise<void>;
      }
    ).openTerminalLink;
    expect(typeof openTerminalLink).toBe("function");

    const disk = new Map<string, { isFile: boolean; isDirectory: boolean }>([
      ["/w/src/a.ts", { isFile: true, isDirectory: false }],
      ["/Users/me/foo.ts", { isFile: true, isDirectory: false }],
      ["/Users/me/proj/src/a.ts", { isFile: true, isDirectory: false }],
      ["/w/odd:2", { isFile: true, isDirectory: false }],
      ["/w/src", { isFile: false, isDirectory: true }],
    ]);
    const openedFiles: Array<{ path: string; loc?: { line: number; column: number } }> = [];
    const openedUrls: string[] = [];
    const deps = {
      stat: async (p: string) => disk.get(p) ?? null,
      openExternal: (url: string) => openedUrls.push(url),
      onFileOpen: (filePath: string, loc?: { line: number; column: number }) => {
        openedFiles.push({ path: filePath, loc });
      },
    };
    const opts = { baseDir: "/w", homeDir: "/Users/me" };

    await openTerminalLink!("src/a.ts:12:3", opts, deps);
    await openTerminalLink!("src/a.ts#L12", opts, deps);
    await openTerminalLink!("~/foo.ts:9", opts, deps);
    await openTerminalLink!("file:///Users/me/proj/src/a.ts#L5", opts, deps);
    await openTerminalLink!("file://localhost/Users/me/proj/src/a.ts#L8C4", opts, deps);
    await openTerminalLink!("odd:2", opts, deps);
    await openTerminalLink!("src", opts, deps);
    await openTerminalLink!("https://nsh.dev/docs", opts, deps);
    await openTerminalLink!("javascript:alert(1)", opts, deps);

    expect(openedFiles).toEqual([
      { path: "/w/src/a.ts", loc: { line: 12, column: 3 } },
      { path: "/w/src/a.ts", loc: { line: 12, column: 1 } },
      { path: "/Users/me/foo.ts", loc: { line: 9, column: 1 } },
      { path: "/Users/me/proj/src/a.ts", loc: { line: 5, column: 1 } },
      { path: "/Users/me/proj/src/a.ts", loc: { line: 8, column: 4 } },
      { path: "/w/odd:2", loc: undefined },
    ]);
    expect(openedUrls).toEqual(["https://nsh.dev/docs"]);
  });

  test("createSessionInputGate disables heavy-output JS wakeups once prompt settles unless mirrorOn is active", () => {
    const timers: Array<{ ms: number; fn: () => void; cancelled: boolean }> = [];
    const notifyCalls: boolean[] = [];
    const written: Uint8Array[] = [];
    let mirrorActive = false;

    const gate = termMod.createSessionInputGate(
      {
        write: (d) => written.push(d),
        setNotifyOutput: (on) => notifyCalls.push(on),
      },
      () => mirrorActive,
      (fn, ms) => {
        const entry = { ms, fn, cancelled: false };
        timers.push(entry);
        return entry;
      },
      (h) => {
        if (h && typeof h === "object") (h as { cancelled: boolean }).cancelled = true;
      },
    );

    const payload = new Uint8Array([108, 115, 13]);
    gate.send(payload);
    expect(written.length).toBe(0);
    expect(notifyCalls).toEqual([]);

    gate.output();
    const quietTimer = timers.find((t) => t.ms === 200)!;
    expect(quietTimer).toBeDefined();
    quietTimer.fn();

    expect(written).toEqual([payload]);
    expect(notifyCalls).toEqual([false]);

    // Calling open() again is idempotent.
    gate.open();
    expect(notifyCalls).toEqual([false]);

    // When mirrorOn is active, opening the gate keeps setNotifyOutput enabled.
    mirrorActive = true;
    const mirrorNotifyCalls: boolean[] = [];
    const mirrorGate = termMod.createSessionInputGate(
      {
        write: () => undefined,
        setNotifyOutput: (on) => mirrorNotifyCalls.push(on),
      },
      () => mirrorActive,
      () => ({}),
      () => undefined,
    );
    mirrorGate.open();
    expect(mirrorNotifyCalls).toEqual([]);

    const compiled = Object.values(termMod).map(String).join("\n");
    expect(compiled).toContain("setNotifyOutput");
    expect(compiled).not.toContain("cursor-pointer");
    expect("NewTabProfileItem" in termMod).toBe(false);
  });

  test("probeTerminalEnvironment picks zsh first, falls back to bash when zsh is absent, ignores envShell/Ghostty command, and memoizes once per process", async () => {
    const probeEnv = (
      termMod as unknown as {
        probeTerminalEnvironment?: (io: {
          home: string;
          envShell?: string;
          readText: (p: string) => Promise<string | null>;
          pathExists: (p: string) => Promise<boolean>;
        }) => Promise<termMod.TerminalEnvironment>;
      }
    ).probeTerminalEnvironment;
    expect(typeof probeEnv).toBe("function");

    let inflight = 0;
    let maxInflight = 0;
    const readGhostty = async (p: string) => {
      await Promise.resolve();
      return p.endsWith("config.ghostty")
        ? 'font-family = "JetBrains Mono"\nfont-size = 14\ncommand = /opt/homebrew/bin/fish --login\n'
        : null;
    };

    const withZsh = await probeEnv!({
      home: "/Users/me",
      envShell: "/bin/bash",
      readText: readGhostty,
      pathExists: async (p) => {
        inflight += 1;
        if (inflight > maxInflight) maxInflight = inflight;
        await new Promise((r) => setTimeout(r, 5));
        inflight -= 1;
        return p === "/Applications/Ghostty.app" || p === "/bin/zsh" || p === "/bin/bash";
      },
    });

    expect(maxInflight).toBeGreaterThan(2);
    expect(withZsh.ghostty.fontFamily).toBe("JetBrains Mono");
    expect(withZsh.ghostty.fontSize).toBe(14);
    expect(withZsh.shell).toEqual({ name: "zsh", path: "/bin/zsh" });
    expect(withZsh.externalApps[0]?.id).toBe("ghostty");

    const withoutZsh = await probeEnv!({
      home: "/Users/me",
      envShell: "/bin/sh",
      readText: async () => null,
      pathExists: async (p) => p === "/bin/bash" || p === "/bin/sh",
    });
    expect(withoutZsh.shell).toEqual({ name: "bash", path: "/bin/bash" });

    const onlySh = await probeEnv!({
      home: "/Users/me",
      readText: async () => null,
      pathExists: async () => false,
    });
    expect(onlySh.shell).toEqual({ name: "sh", path: "/bin/sh" });

    // Process-wide memoization via onceAsync
    const p1 = termMod.discoverTerminalEnvironment();
    const p2 = termMod.discoverTerminalEnvironment();
    expect(p1).toBe(p2);
  });

  test("headless E2E: TabStrip keeps id:terminal-add-btn and id:terminal-hide-btn reachable when tabs overflow, with no shell switcher dropdown", async () => {
    const app = await open("../App.tsx", { platform: "macos", width: 1280, height: 800 });
    if (app.shows("id:titlebar-toggle-terminal")) {
      await app.press("id:titlebar-toggle-terminal");
    } else {
      await app.keyboard.press("mod+j");
    }
    await app.waitFor("id:terminal-pane");
    await app.setViewport(780, 600);

    expect(app.shows("id:terminal-shell-select")).toBe(false);
    expect(app.shows("label:Select shell")).toBe(false);
    expect(app.shows("label:New terminal tab")).toBe(true);
    expect(app.shows("label:Hide terminal")).toBe(true);

    for (let i = 0; i < 8; i += 1) {
      await app.press("id:terminal-add-btn");
    }

    expect(app.shows("id:terminal-tab-9")).toBe(true);
    expect(app.shows("id:terminal-add-btn")).toBe(true);
    expect(app.shows("id:terminal-hide-btn")).toBe(true);
    await app.press("id:terminal-tab-close-9");
    expect(app.shows("id:terminal-tab-9")).toBe(false);
  });

  test("headless E2E: ⌘-clicking a terminal file link opens the file and increments editorFocusRequest to return focus to the editor", async () => {
    const dir = `/tmp/aed-term-link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    await runShTerm(
      `rm -rf "${dir}" && mkdir -p "${dir}" && printf 'line1\\nline2 target\\nline3\\n' > "${dir}/notes.ts"`,
    );
    try {
      const app = await open("../App.tsx", {
        platform: "macos",
        width: 1280,
        height: 800,
        host: { params: { workspaceRoot: dir } },
      });

      await app.waitFor("text:notes.ts");
      // Open terminal, focus it, and ⌘-click notes.ts:2 via test channel
      await app.keyboard.press("mod+j");
      await app.waitFor("id:terminal-pane");
      await app.host.send("aed.terminal.test", { type: "focus", focused: true });
      await app.host.send("aed.terminal.test", { type: "link", text: "notes.ts:2" });

      await app.waitFor("id:tab-select-notes.ts");
      await app.waitFor("id:preview-editor");
      await app.waitUntil(() => app.texts().some((t) => t.includes("Ln 2, Col 1")), {
        timeout: 3000,
      });

      // Now focus terminal again while notes.ts is ALREADY active, and ⌘-click notes.ts:3.
      // Because notes.ts is already the active tab, editorFocusRequest must return focus to the editor
      // so mod+f opens FindBar (not swallowed by terminal) or editor receives keyboard input.
      await app.host.send("aed.terminal.test", { type: "focus", focused: true });
      await app.host.send("aed.terminal.test", { type: "link", text: "notes.ts:3" });
      await app.waitUntil(() => app.texts().some((t) => t.includes("Ln 3, Col 1")), {
        timeout: 3000,
      });
    } finally {
      await runShTerm(`rm -rf "${dir}"`);
    }
  });

  test("headless E2E: ignores legacy aed.shell storage, opens zsh by default, and hides shell switchers in both terminal bar and Preferences", async () => {
    const app = await open("../App.tsx", {
      platform: "macos",
      width: 1280,
      height: 800,
      storage: { "aed.shell": "/bin/bash", "native-editor.shell": "/bin/sh" },
    });

    await app.keyboard.press("mod+j");
    await app.waitFor("id:terminal-pane");
    await app.waitUntil(() => app.texts().includes("zsh"), { timeout: 3000 });
    expect(app.shows("id:terminal-shell-select")).toBe(false);

    await app.press("id:terminal-add-btn");
    await app.waitUntil(
      () => app.texts().includes("1 · zsh") && app.texts().includes("2 · zsh"),
      { timeout: 5000 },
    );

    await app.keyboard.press("mod+,");
    await app.waitFor("id:font-settings-dialog");
    expect(app.shows("id:shell-preset-bash")).toBe(false);
    expect(app.shows("text:Terminal shell")).toBe(false);
  });
});
