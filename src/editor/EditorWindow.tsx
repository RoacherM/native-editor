// One editor window (DESIGN.md「窗口与外部打开」「界面设计语言（macOS）」): a
// folder (or none), its tabs, its terminal; the sidebar on the system's
// material, the toolbar, tabs, editor and status bar beside it.
import path from "path";
import {
  cleanup,
  computed,
  effect,
  signal,
  untracked,
  View,
  type Accessor,
  type JSX,
} from "nsh";
import { ResizablePanel, ResizablePanelGroup, type CommandItem } from "nsh/base";
import { currentWindow, isAvailable as desktopAvailable } from "nsh/desktop";
import { EDITOR_WINDOW_OPTIONS, quitNow } from "../app/shell";
import type { PreviewMode } from "../classify";
import type { FindRequest } from "../find";
import { PreviewPane } from "../PreviewPane";
import {
  activeTheme,
  defaultShell,
  fontFamily,
  fontSize,
  loadPreferences,
  recentWorkspaces,
  rememberWorkspace,
  setDefaultShell,
} from "../preferences";
import { describeFailure, runGuardedSave } from "../saving";
import {
  createModeTracker,
  decideGuard,
  latestScans,
  deriveEditorSurface,
  deriveWindowMode,
  externalOpenKeepsTree,
  nextActiveAfterClose,
  planWorkspaceIntent,
  unsavedQuestion,
  windowTitle,
  type ExternalOrigin,
  type GuardedAction,
  type UnsavedGuard as PendingUnsavedGuard,
} from "../session";
import { CommandPalette, paletteInsets, Sidebar } from "../Sidebar";
import { TerminalPane } from "../TerminalPane";
import { WelcomePanel } from "../screens/Welcome";
import { ask, TOOLBAR_END_INSET } from "../ui";
import { editorWindows, noteWindowFocus, registerWindow, type AppShell, type WindowLaunch } from "../windows";
import {
  emptySnapshot,
  isDirectoryPath,
  normalizeExternalFilePath,
  pickWorkspaceFolder,
  resolveExternalFileReference,
  scanWorkspace,
  warmWorkspaceFiles,
  type FileLocation,
  type LoadedFile,
  type WorkspaceSnapshot,
} from "../workspace";
import { BUILT_IN_COMMANDS, COMMAND_HANDLERS, createAppActions } from "./commands";
import {
  DiskConflictBanner,
  EditorToolbar,
  EmptyEditorPanel,
  ErrorNotice,
  FileNoticeBanner,
  StatusBar,
  TabBar,
} from "./EditorChrome";
import {
  createActiveTabDiskCheck,
  createTabOpener,
  createWorkspaceDiskCheck,
  DISK_CHECK_MS,
  fileStoreOf,
  followRenames,
  resolveDiskConflict,
  saveCopyAs,
  saveFileInMap,
  updateFileModeInMap,
  updateFileTextInMap,
  watchWorkspaceDisk,
  type OpenPathState,
} from "./files";

/** The hairline between the sidebar and the content, and above the terminal. */
const DIVIDER = "bg-border hover:bg-primary/60 active:bg-primary transition-colors duration-100";

/** The sidebar's plane: clear over the system's sidebar material (macOS theme), else its own color. */
function SidebarPlane(props: { material: Accessor<boolean>; children?: JSX.Element }): JSX.Element {
  return (
    <View
      class="flex-1 flex-col bg-sidebar border-e border-sidebar-border"
      macos={{ backdrop: props.material() ? { material: "sidebar", blending: "behindWindow", state: "followsWindowActiveState" } : undefined }}
    >
      {props.children}
    </View>
  );
}

/** One editor window: a folder (or none), its tabs, its terminal. */
export function EditorWindow(props: { launch: WindowLaunch; app: AppShell }): JSX.Element {
  const win = currentWindow();
  const initialRoot = props.launch.root;
  const workspaceRoot = signal<string>(initialRoot);
  const snapshot = signal<WorkspaceSnapshot>(emptySnapshot());

  const filterMode = signal<"all" | "changed">("all");
  const expandedIds = signal<string[]>([]);
  const selectedPath = signal<string | null>(null);
  const loadedFiles = signal<Record<string, LoadedFile>>({});
  const openTabs = signal<string[]>([]);
  const activeFilePath = signal<string | null>(null);

  const sidebarOpen = signal<boolean>(true);
  const sidebarWidth = signal<number>(240);
  const terminalOpen = signal<boolean>(false);
  const terminalHeight = signal<number>(224);

  const cursorLine = signal<number>(1);
  const cursorCol = signal<number>(1);
  /** The place an external open (`file:12:3`) asked for, until the editor shows it. */
  const pendingReveal = signal<FileLocation | null>(null);
  const commandOpen = signal<boolean>(false);
  const commandMode = signal<"files" | "commands">("files");
  const findRequest = signal<FindRequest | null>(null);
  let nextFindSeq = 0;

  const pendingUnsaved = signal<PendingUnsavedGuard | null>(null);
  const openError = signal<string | null>(null);

  const modeTracker = createModeTracker();
  const openPaths: OpenPathState = { openTabs, activeFilePath, selectedPath, expandedIds, loadedFiles };
  const refresh = latestScans((root) => scanWorkspace(root, snapshot()), workspaceRoot, (scanned) => {
    followRenames(openPaths, snapshot(), scanned, modeTracker);
    snapshot.set(scanned);
    void warmWorkspaceFiles(scanned);
  });

  const resetWorkspaceState = (nextRoot: string) => {
    tabOpener.resetSession();
    modeTracker.reset();
    workspaceRoot.set(nextRoot);
    openTabs.set([]);
    activeFilePath.set(null);
    loadedFiles.set({});
    expandedIds.set([]);
    selectedPath.set(null);
    filterMode.set("all");
    if (nextRoot.length > 0) {
      sidebarOpen.set(true);
    }
  };

  const getDirtyTabPaths = (): string[] =>
    openTabs().filter((p) => !!loadedFiles()[p]?.dirty);

  const withUnsavedGuard = (
    action: GuardedAction,
    dirtyPaths: string[],
    onProceed: () => void,
    onCancel?: () => void
  ) => {
    const decision = decideGuard(pendingUnsaved(), dirtyPaths);
    if (decision === "run") onProceed();
    else if (decision === "confirm") {
      const guard = { action, dirtyPaths, onProceed, onCancel };
      pendingUnsaved.set(guard);
      void promptUnsaved(guard);
    }
    return decision;
  };

  /**
   * The system's alert (NSAlert): Save, Don't Save, Cancel, as macOS document
   * apps ask. The guard stays pending until it is answered (`decideGuard`).
   */
  const promptUnsaved = async (guard: PendingUnsavedGuard) => {
    const names = guard.dirtyPaths.map((p) => path.basename(p) || p).join(", ");
    const answer = await ask({
      title: unsavedQuestion(guard.action, names),
      description: "Your changes will be lost if you don't save them.",
      actions: [
        { id: "save", label: "Save", role: "default" },
        { id: "discard", label: "Don't Save", role: "destructive" },
        { id: "cancel", label: "Cancel", role: "cancel" },
      ],
    });
    if (answer === "save") await handleSaveAndProceed(guard);
    else if (answer === "discard") handleDiscardAndProceed(guard);
    else {
      pendingUnsaved.set(null);
      guard.onCancel?.();
    }
  };

  const performSwitchToWorkspace = async (folderPath: string) => {
    if (!folderPath) return;
    resetWorkspaceState(folderPath);
    rememberWorkspace(folderPath);
    await refresh();
  };

  const switchToWorkspace = (folderPath: string) => {
    const plan = planWorkspaceIntent(workspaceRoot(), openTabs().length, {
      kind: "open",
      root: folderPath,
    });
    if (plan.action === "refresh") void refresh();
    if (plan.action !== "reset") return;
    withUnsavedGuard("switch-folder", getDirtyTabPaths(), () => {
      void performSwitchToWorkspace(plan.nextRoot);
    });
  };

  const performCloseWorkspace = async () => {
    resetWorkspaceState("");
    await refresh();
  };

  const closeWorkspace = () => {
    const plan = planWorkspaceIntent(workspaceRoot(), openTabs().length, { kind: "close" });
    if (plan.action !== "reset") return;
    withUnsavedGuard("close-folder", getDirtyTabPaths(), () => {
      void performCloseWorkspace();
    });
  };

  const clearWorkspaceTree = () => {
    if (workspaceRoot().length === 0) return;
    tabOpener.resetSession();
    modeTracker.reset();
    workspaceRoot.set("");
    snapshot.set(emptySnapshot());
    expandedIds.set([]);
  };

  /**
   * `click`: Finder, Open With, `aed://open`, `host.params.openFile` — always a
   * tree-less window (I-007). Its references were resolved as files (folders go
   * to `openFolder`; an `aed://open` link may not open one), so a folder here is
   * not opened as one: it fails as a file does ("not a regular file").
   * `drop`: dragged onto this window — opens here as a tab; the folder and tree
   * stay; a dropped folder becomes this window's folder.
   */
  const openExternalFile = async (rawRef: string, origin: ExternalOrigin = "click") => {
    const target = await resolveExternalFileReference(rawRef);
    if (!target) {
      const name = path.basename(normalizeExternalFilePath(rawRef) || rawRef);
      openError.set(describeFailure("open", name, new Error("no such file")));
      return;
    }
    const reveal = target.line > 0 ? target : null;
    if (externalOpenKeepsTree(origin) && (await isDirectoryPath(target.path))) {
      switchToWorkspace(target.path);
    } else if (externalOpenKeepsTree(origin)) {
      pendingReveal.set(reveal);
      await tabOpener.openFileInTab(target.path);
    } else {
      // Read first: a click on a file that cannot open leaves the folder and tree.
      const settle = tabOpener.beginOpen();
      const file = await tabOpener.loadForTab(target.path, "", undefined, () => settle() !== "stale");
      if (!file || settle() === "stale") return;
      clearWorkspaceTree();
      pendingReveal.set(reveal);
      tabOpener.activateLoadedTab(target.path, file);
    }
    if (desktopAvailable) win.focus();
  };

  const openExternalFiles = async (refs: readonly string[]) => {
    for (const ref of refs) await openExternalFile(ref);
  };

  const reportDiffErrorIfOpen = (filePath: string, error: unknown) => {
    if (!openTabs().includes(filePath) || activeFilePath() !== filePath) return;
    openError.set(describeFailure("open", path.basename(filePath), error));
  };

  const tabOpener = createTabOpener({
    loadedFiles,
    openTabs,
    activeFilePath,
    selectedPath,
    openError,
    workspaceRoot,
    gitStatusMap: () => snapshot().gitStatusMap,
    modeTracker,
  });

  /** A save that fails or leaves unsaved edits stops the action and shows that tab. */
  const handleSaveAndProceed = (guard: PendingUnsavedGuard) => {
    const diffErrors: Array<[string, unknown]> = [];
    return runGuardedSave({
      dirtyPaths: guard.dirtyPaths,
      save: (p) =>
        saveFileInMap(loadedFiles, p, workspaceRoot(), refresh, {
          modeTracker,
          onDiffError: (errPath, err) => diffErrors.push([errPath, err]),
        }),
      isDirty: (p) => !!loadedFiles()[p]?.dirty,
      remainingDirty: () =>
        guard.action === "close-tab" ? guard.dirtyPaths.filter((p) => !!loadedFiles()[p]?.dirty) : getDirtyTabPaths(),
      onProceed: () => {
        pendingUnsaved.set(null);
        guard.onProceed();
        for (const [errPath, err] of diffErrors) reportDiffErrorIfOpen(errPath, err);
      },
      onBlock: (p, unexpectedError) => {
        if (unexpectedError !== undefined) {
          const latest = loadedFiles()[p];
          if (latest) {
            fileStoreOf(loadedFiles).set(p, { ...latest, saveError: describeFailure("save", p, unexpectedError) });
          }
        }
        pendingUnsaved.set(null);
        guard.onCancel?.();
        activeFilePath.set(p);
        selectedPath.set(p);
        for (const [errPath, err] of diffErrors) reportDiffErrorIfOpen(errPath, err);
      },
    });
  };

  let appInitialized = false;
  effect(() => {
    if (appInitialized) return;
    appInitialized = true;
    if (initialRoot) rememberWorkspace(initialRoot);
    // Out of the effect's run: it reads `recentWorkspaces` and runs again when the
    // preferences load, which would end the git processes of a scan started here
    // (DESIGN.md 踩坑 8).
    setTimeout(() => void refresh(), 0);
    void (async () => {
      await openExternalFiles(props.launch.files);
      await loadPreferences();
    })();
  });

  const performCloseTab = (filePath: string) => {
    modeTracker.invalidate(filePath);
    const nextActive = nextActiveAfterClose(openTabs(), filePath, activeFilePath());
    openTabs.set(openTabs().filter((p) => p !== filePath));
    const nextLoaded = { ...loadedFiles() };
    delete nextLoaded[filePath];
    loadedFiles.set(nextLoaded);
    activeFilePath.set(nextActive);
    if (selectedPath() === filePath) {
      selectedPath.set(nextActive);
    }
  };

  const closeTab = (filePath: string) => {
    const isDirty = !!loadedFiles()[filePath]?.dirty;
    withUnsavedGuard("close-tab", isDirty ? [filePath] : [], () => performCloseTab(filePath));
  };

  /** Close every tab but `keep`: the clean ones at once, the unsaved ones after one prompt about all of them. */
  const closeOtherTabs = (keep: string) => {
    const others = openTabs().filter((p) => p !== keep);
    const dirty = others.filter((p) => !!loadedFiles()[p]?.dirty);
    for (const p of others) if (!dirty.includes(p)) performCloseTab(p);
    withUnsavedGuard("close-tab", dirty, () => {
      for (const p of dirty) performCloseTab(p);
    });
  };

  const handleOpenFolder = async () => {
    const chosen = await pickWorkspaceFolder(workspaceRoot());
    if (!chosen) return;
    switchToWorkspace(chosen);
  };

  const handleSave = (filePath: string) =>
    saveFileInMap(loadedFiles, filePath, workspaceRoot(), refresh, {
      modeTracker,
      onDiffError: reportDiffErrorIfOpen,
    });
  const handleTextChange = (filePath: string, newText: string) =>
    updateFileTextInMap(loadedFiles, filePath, newText);
  const handleModeChange = async (filePath: string, mode: PreviewMode) => {
    try {
      await updateFileModeInMap(loadedFiles, filePath, mode, workspaceRoot(), { modeTracker });
    } catch (err) {
      if (activeFilePath() === filePath) {
        openError.set(describeFailure("open", path.basename(filePath), err));
      }
    }
  };
  const handleOpenRelativeLink = (resolvedPath: string) => {
    tabOpener.openFileInTab(resolvedPath);
  };

  const handleDiscardAndProceed = (guard: PendingUnsavedGuard) => {
    pendingUnsaved.set(null);
    guard.onProceed();
  };

  const actions = createAppActions({
    workspaceRoot: () => workspaceRoot(),
    sidebarOpen,
    terminalOpen,
    openFolder: handleOpenFolder,
    closeFolder: closeWorkspace,
    commandMode,
    commandOpen,
    openFind: () => {
      nextFindSeq += 1;
      findRequest.set({ mode: "find", seq: nextFindSeq });
    },
    openReplace: () => {
      nextFindSeq += 1;
      findRequest.set({ mode: "replace", seq: nextFindSeq });
    },
    openSettings: props.app.openSettings,
    openGallery: props.app.openGallery,
    activeFilePath: () => activeFilePath(),
    saveFile: handleSave,
    closeTab,
    refresh,
    setFileMode: handleModeChange,
    quit: props.app.quit,
  });

  // The first window is the app's own (`"main"`): it takes the editor window's
  // title bar and minimum here, as the windows Window.open makes do.
  if (desktopAvailable && win.main) {
    win.set({ titleBar: EDITOR_WINDOW_OPTIONS.titleBar, minSize: EDITOR_WINDOW_OPTIONS.minSize, title: "Aed" });
  }
  // The close button asks first about unsaved tabs. Closing the last window
  // quits, as it did before multiple windows (nsh 0.6.1 has no quit mode).
  win.set({ closeOnPress: false });
  win.on("closePress", () =>
    withUnsavedGuard("close-window", getDirtyTabPaths(), () => {
      const last = editorWindows().length <= 1;
      win.close();
      if (last) quitNow();
    })
  );
  win.on("focusChange", ({ focused }) => {
    if (focused) noteWindowFocus(win.id);
  });
  cleanup(
    registerWindow({
      id: win.id,
      mode: computed(() => deriveWindowMode(workspaceRoot(), openTabs().length)),
      actions,
      openFiles: openExternalFiles,
      openFolder: switchToWorkspace,
      dirtyPaths: getDirtyTabPaths,
      askBeforeQuit: (onProceed, onCancel) =>
        withUnsavedGuard("quit", getDirtyTabPaths(), onProceed, onCancel),
      focus: () => win.focus(),
    })
  );

  effect(() => {
    const root = workspaceRoot();
    const active = activeFilePath();
    const name = root ? path.basename(root) : active ? path.basename(active) : "";
    win.set({ title: windowTitle(name, getDirtyTabPaths().length > 0) });
  });

  const sidebarShown = computed(() => sidebarOpen() && workspaceRoot().length > 0);
  // The traffic lights sit over the sidebar when it shows, else over the toolbar.
  const toolbarLeading = computed(() =>
    sidebarShown() ? 8 : Math.max(12, (desktopAvailable ? win.titleBar().left : 0) + 8)
  );
  const activeFile = computed(() => {
    const p = activeFilePath();
    return p ? loadedFiles()[p] : undefined;
  });

  const editorSurface = computed(() =>
    deriveEditorSurface(workspaceRoot(), activeFile() !== undefined)
  );
  // The active tab follows the disk while it stays open (terminal, git, formatter edits),
  // and is checked at once when it becomes active, before the user reads or types into it.
  const checkActiveTabOnDisk = createActiveTabDiskCheck({
    loadedFiles,
    openTabs,
    activeFilePath,
    workspaceRoot,
  });
  effect(() => {
    const timer = setInterval(() => void checkActiveTabOnDisk(), DISK_CHECK_MS);
    cleanup(() => clearInterval(timer));
  });
  effect(() => {
    void activeFilePath();
    untracked(() => void checkActiveTabOnDisk());
  });
  watchWorkspaceDisk(
    createWorkspaceDiskCheck({ workspaceRoot, expandedIds, snapshot, refresh }),
    refresh
  );

  const changedCount = computed(() => Object.keys(snapshot().gitStatusMap).length);
  const treeItems = computed(() =>
    filterMode() === "all" ? snapshot().treeItemsAll : snapshot().treeItemsChanged
  );
  const paletteFileItems = computed<CommandItem[]>(() => {
    if (workspaceRoot().length > 0) return snapshot().commandItems;
    return recentWorkspaces().map((ws) => ({
      id: `recent:${ws}`,
      label: `${path.basename(ws) || ws} — ${ws}`,
      keywords: [path.basename(ws) || ws, ws],
      group: "Recent Workspaces",
    }));
  });

  return (
    // `window-<id>` names this window's views in tests (`id:window-aed-2 >> id:preview-editor`).
    <View testID={`window-${win.id}`} class="flex-1 bg-background">
      <View
        testID="app-root"
        class="flex-1 overflow-hidden"
        onFileDrop={({ uris }) => {
          void (async () => {
            for (const uri of uris) await openExternalFile(uri, "drop");
          })();
        }}
      >
        <ResizablePanelGroup axis="horizontal" class="flex-1 min-h-0 overflow-hidden" handleClass={DIVIDER}>
          <ResizablePanel
            visible={sidebarShown()}
            fixed
            size={sidebarWidth()}
            minSize={180}
            maxSize={420}
            onResize={({ size }) => sidebarWidth.set(Math.round(size))}
            class="flex-col overflow-hidden"
          >
            <SidebarPlane material={() => activeTheme().ui.sidebarMaterial === true}>
              <View desktop={{ windowDrag: true }} class="h-[52px] shrink-0" />
              <Sidebar
                root={workspaceRoot}
                filterMode={filterMode}
                treeItems={treeItems}
                expandedIds={expandedIds}
                selectedPath={selectedPath}
                gitStatusMap={() => snapshot().gitStatusMap}
                notice={() => snapshot().rootNotice}
                onSelectFile={tabOpener.openFileInTab}
              />
            </SidebarPlane>
          </ResizablePanel>

          <ResizablePanel testID="main-dock" minSize={520} class="flex-1 flex-col min-w-0 overflow-hidden bg-background">
            <EditorToolbar
              leading={toolbarLeading}
              root={workspaceRoot}
              activeFile={activeFile}
              sidebarOpen={sidebarShown}
              terminalOpen={terminalOpen}
              onToggleSidebar={actions.toggleSidebar}
              onToggleTerminal={actions.toggleTerminal}
              onQuickOpen={actions.openQuickOpen}
            />
            <TabBar
              tabs={openTabs}
              activePath={activeFilePath}
              loadedFiles={loadedFiles}
              onSelect={tabOpener.selectTab}
              onClose={closeTab}
              onCloseOthers={closeOtherTabs}
              activeFile={activeFile}
              onModeChange={(m) => {
                const cur = activeFilePath();
                if (cur) handleModeChange(cur, m);
              }}
            />
            <ResizablePanelGroup axis="vertical" class="flex-1 min-h-0 overflow-hidden" handleClass={DIVIDER}>
              <ResizablePanel minSize={200} class="flex-1 flex-col min-h-0 overflow-hidden bg-background">
                <DiskConflictBanner
                  file={activeFile}
                  onResolve={(choice) =>
                    void resolveDiskConflict(loadedFiles, activeFilePath(), choice, workspaceRoot())
                  }
                />
                <ErrorNotice id="open-error" message={openError} onDismiss={() => openError.set(null)} />
                <FileNoticeBanner
                  file={activeFile}
                  onSaveAs={(p) =>
                    void saveCopyAs(openPaths, p, workspaceRoot(), {
                      refresh,
                      modeTracker,
                      onDiffError: reportDiffErrorIfOpen,
                    })
                  }
                  onClose={closeTab}
                  onDismissSaveError={() => {
                    const cur = activeFile();
                    if (cur) fileStoreOf(loadedFiles).set(cur.path, { ...cur, saveError: null });
                  }}
                />
                <If when={editorSurface() === "file"}>
                  <PreviewPane
                    file={activeFile}
                    workspaceRoot={workspaceRoot}
                    fontFamily={fontFamily}
                    fontSize={fontSize}
                    theme={activeTheme}
                    findRequest={findRequest}
                    onTextChange={handleTextChange}
                    onSave={handleSave}
                    onModeChange={handleModeChange}
                    onOpenRelativeLink={handleOpenRelativeLink}
                    onCursorChange={(line, col) => {
                      cursorLine.set(line + 1);
                      cursorCol.set(col + 1);
                    }}
                    reveal={pendingReveal}
                    onRevealed={() => pendingReveal.set(null)}
                  />
                </If>
                <If when={editorSurface() === "welcome"}>
                  <WelcomePanel
                    recentWorkspaces={recentWorkspaces}
                    onOpenRecent={switchToWorkspace}
                    onOpenFolder={handleOpenFolder}
                    onOpenSettings={props.app.openSettings}
                  />
                </If>
                <If when={editorSurface() === "workspace-empty"}>
                  <EmptyEditorPanel
                    folderName={() => path.basename(workspaceRoot()) || workspaceRoot()}
                    onQuickOpen={actions.openQuickOpen}
                    onOpenFolder={handleOpenFolder}
                    onCloseFolder={closeWorkspace}
                    onToggleTerminal={actions.toggleTerminal}
                  />
                </If>
              </ResizablePanel>

              <ResizablePanel
                visible={terminalOpen()}
                fixed
                size={terminalHeight()}
                minSize={120}
                maxSize={480}
                onResize={({ size }) => terminalHeight.set(Math.round(size))}
                class="flex-col overflow-hidden bg-chrome"
              >
                <TerminalPane
                  cwd={workspaceRoot}
                  visible={terminalOpen}
                  fontFamily={fontFamily}
                  fontSize={fontSize}
                  shellPath={defaultShell}
                  theme={activeTheme}
                  onShellChange={setDefaultShell}
                  onLastClosed={() => terminalOpen.set(false)}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
            <StatusBar
              root={workspaceRoot}
              branch={() => snapshot().branch}
              changedCount={changedCount}
              activeFile={activeFile}
              line={cursorLine}
              col={cursorCol}
            />
          </ResizablePanel>
        </ResizablePanelGroup>

        <CommandPalette
          insets={() => paletteInsets(sidebarShown() ? sidebarWidth() : 0, toolbarLeading(), TOOLBAR_END_INSET)}
          open={commandOpen}
          mode={commandMode}
          root={workspaceRoot}
          fileItems={paletteFileItems}
          commandItems={() => BUILT_IN_COMMANDS}
          onSelectFile={(p) => {
            if (p.startsWith("recent:")) {
              switchToWorkspace(p.slice(7));
            } else {
              tabOpener.openFileInTab(p);
            }
          }}
          onRunCommand={(cmdId) => COMMAND_HANDLERS[cmdId]?.(actions)}
        />
      </View>
    </View>
  );
}
