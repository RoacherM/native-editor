import { cleanup, computed, mount, Text, View, windowSize, type Accessor, type JSX } from "nsh";
import { ResizablePanel, ResizablePanelGroup, Toolbar, type ResizeHandleContext } from "nsh/base";
import { isAvailable as desktopAvailable, currentWindow, titleBar } from "nsh/desktop";
import {
  bindAppShortcuts, BUILT_IN_COMMANDS,
  MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, panelToggleLabel, runBuiltInCommand, setupDesktopChrome, TITLEBAR_HEIGHT,
} from "./src/commands";
import { FileNamePromptDialog, TrashConfirmDialog } from "./src/FileOperationModals";
import { FileBadge, Icon } from "./src/icons";
import { PreferencesModal, UnsavedChangesDialog } from "./src/PreferencesModal";
import { PreviewPane } from "./src/PreviewPane";
import { CommandPalette, Sidebar } from "./src/Sidebar";
import { TerminalPane } from "./src/TerminalPane";
import type { EditorTheme } from "./src/themes";
import {
  configureAppScrollbar, formatShortcut, IconToggle, Keycap, NoticeBanner, SegmentedControl, SurfaceButton, TabStrip,
} from "./src/ui";
import { EmptyEditorPanel, WelcomePanel } from "./src/WelcomePanel";
import { createWorkspaceSession, type WorkspaceSession } from "./src/workspaceSession";

/** Panes meet on a change of surface, not a line: the handle only shows while it is hovered or dragged. */
function splitHandleColor(ui: EditorTheme["ui"], state: ResizeHandleContext["state"]): string {
  if (state === "dragging" || state === "pressed") return ui.accent;
  return state === "hovered" ? `${ui.accent}b3` : "transparent";
}

function renderSplitHandle(theme: Accessor<EditorTheme>, ctx: ResizeHandleContext): JSX.Element {
  const cls = ctx.axis === "horizontal" ? "w-px h-full" : "h-px w-full";
  return <View class={cls} style={{ backgroundColor: splitHandleColor(theme().ui, ctx.state) }} />;
}

function clampPanelMax(dim: number, fallback: number, min: number, max: number, reserve: number): number {
  return Math.min(max, Math.max(min, (dim || fallback) - reserve));
}

const titleBarHeight = (): number => Math.max(TITLEBAR_HEIGHT, desktopAvailable ? titleBar().height : TITLEBAR_HEIGHT);
const trafficLightsWidth = (): number => Math.max(12, desktopAvailable ? titleBar().left : 12);

function SidebarToggle(props: { session: WorkspaceSession }): JSX.Element {
  const s = props.session;
  return (
    <IconToggle
      icon="sidebar" variant="toolbar" testID="titlebar-toggle-sidebar" accessibilityLabel="Toggle sidebar"
      tooltip={`${panelToggleLabel("Sidebar", s.sidebarOpen())} (${formatShortcut("mod+b")})`}
      pressed={s.sidebarOpen()} onChange={s.actions.toggleSidebar}
    />
  );
}

/** The sidebar's own top strip: the window's traffic lights sit in it, as in Xcode and Peek. */
function SidebarChromeStrip(props: { session: WorkspaceSession }): JSX.Element {
  return (
    <View
      desktop={{ windowDrag: true }} testID="sidebar-chrome"
      class="flex-row items-center justify-end pr-2 shrink-0 select-none"
      style={{ height: titleBarHeight(), paddingLeft: trafficLightsWidth() }}
    >
      <SidebarToggle session={props.session} />
    </View>
  );
}

function WindowTitleBar(props: { session: WorkspaceSession; sidebarShown: Accessor<boolean> }): JSX.Element {
  const s = props.session;
  const leftPad = computed(() => (props.sidebarShown() ? 12 : trafficLightsWidth()));

  return (
    <View
      desktop={{ windowDrag: true }}
      class="flex-row items-center justify-between pr-2 shrink-0 select-none bg-background"
      style={{ height: titleBarHeight(), paddingLeft: leftPad() }}
    >
      <View style={{ width: 60 }} class="flex-row items-center gap-1 shrink-0">
        <If when={Boolean(s.workspaceRoot()) && !props.sidebarShown()}>
          <SidebarToggle session={s} />
        </If>
      </View>
      <View class="flex-1 flex-row items-center justify-center min-w-0 px-3">
        <SurfaceButton
          size="sm" testID="titlebar-quick-open" onPress={s.actions.openQuickOpen}
          accessibilityLabel="Quick Open"
          class="flex-1 max-w-[360px] min-w-0 justify-start bg-foreground/5 border border-border/60 hover:bg-foreground/10 overflow-hidden"
        >
          <Icon name="search" size={12} tint={() => s.activeTheme().ui.mutedForeground} />
          <Text class="flex-1 text-[13px] text-muted-foreground truncate">{s.workspaceRoot() ? `Search ${s.folderLabel()}` : s.folderLabel()}</Text>
          <Keycap shortcut="mod+p" class="h-4 px-1 bg-transparent border-border/60" />
        </SurfaceButton>
      </View>
      <Toolbar accessibilityLabel="Panels" class="flex-row items-center justify-end gap-1 shrink-0" style={{ width: 60 }}>
        <If when={s.editorSurface() !== "welcome" || s.terminalOpen()}>
          <IconToggle
            icon="panel-bottom" variant="toolbar" testID="titlebar-toggle-terminal" accessibilityLabel="Toggle terminal"
            tooltip={`${panelToggleLabel("Terminal", s.terminalOpen())} (${formatShortcut("mod+j")})`}
            pressed={s.terminalOpen()} onChange={s.actions.toggleTerminal}
          />
        </If>
      </Toolbar>
    </View>
  );
}

function EditorTabBar(props: { session: WorkspaceSession }): JSX.Element {
  const s = props.session;
  return (
    <If when={s.tabs.tabs().length > 0}>
      <TabStrip
        items={s.tabs.tabs()} activeId={s.tabs.activePath()}
        getId={(t) => t.path()} getPath={(t) => t.path()}
        getLabel={(t) => t.doc.file().name} getTestKey={(t) => t.doc.file().name}
        isDirty={(t) => t.doc.dirty()} leading={(t) => <FileBadge name={() => t.doc.file().name} />}
        trailing={
          <If when={s.activeModeItems().length > 0}>
            <SegmentedControl
              items={s.activeModeItems()} value={s.activeTab()?.doc.mode() ?? "preview"}
              onChange={(m) => s.actions.setMode(m)}
            />
          </If>
        }
        onSelect={(id) => s.selectTab(String(id))} onClose={(id) => s.closeTab(String(id))}
        onContextMenu={(id, _item, e) => s.openTabContextMenu(String(id), e.pagePosition)}
      />
    </If>
  );
}

function StatusBar(props: { session: WorkspaceSession }): JSX.Element {
  const s = props.session;
  const ink = computed(() => s.activeTheme().ui.statusBarForeground ?? s.activeTheme().ui.mutedForeground);

  return (
    <View
      testID="status-bar" class="h-6 px-3 select-none flex-row items-center justify-between shrink-0 border-t border-border/60"
      style={{ backgroundColor: s.activeTheme().ui.statusBar ?? s.activeTheme().ui.sidebar }}
    >
      <View class="flex-row items-center gap-2">
        <If when={Boolean(s.workspaceRoot() && s.snapshot().branch)}>
          <View class="flex-row items-center gap-1">
            <Icon name="branch" size={12} tint={ink} />
            <Text class="text-[11px]" style={{ color: ink() }}>{s.snapshot().branch}</Text>
          </View>
          <If when={s.changedCount() > 0}>
            <Text class="text-[11px] tabular-nums opacity-75" style={{ color: ink() }}>
              {`${s.changedCount()} changed`}
            </Text>
          </If>
        </If>
      </View>
      <View class="flex-row items-center gap-1.5 min-w-0">
        <Each of={s.statusSegments()} key={(seg, idx) => `${idx}-${seg}`}>
          {(seg, idx) => (
            <View class="flex-row items-center gap-1.5 shrink-0">
              <If when={idx() > 0}>
                <Text class="text-[11px] opacity-50" style={{ color: ink() }}>·</Text>
              </If>
              <Text class="text-[11px] tabular-nums" style={{ color: ink() }}>{seg()}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

function EditorSurfaceArea(props: { session: WorkspaceSession }): JSX.Element {
  const s = props.session;
  const f = () => s.activeFile();
  return (
    <View class="flex-1 min-h-0 overflow-hidden bg-background">
      <NoticeBanner
        fileName={f()?.name} saveError={f()?.saveError} openError={s.openError()} readOnly={f()?.readOnly}
        diskConflict={Boolean(f()?.dirty && f()?.diskChanged)} diskMissing={Boolean(f()?.diskMissing)}
        onDismissSaveError={s.dismissSaveError} onResolveConflict={(choice) => void s.resolveConflict(choice)}
        onCloseMissing={s.actions.closeCurrent} onDismissOpenError={() => s.openError.set(null)}
        onSaveAsMissing={() => { const cur = s.tabs.activePath(); if (cur) void s.saveCopyAs(cur); }}
      />
      <If when={s.editorSurface() === "file"}>
        <PreviewPane
          file={s.activeFile} tab={s.activeTab} tabs={s.tabs.tabs} workspaceRoot={s.workspaceRoot}
          fontFamily={s.fontFamily} fontSize={s.fontSize} theme={s.activeTheme}
          onTextChange={s.handleTextChange} onSave={(p) => void s.saveFile(p)}
          onModeChange={(p, m) => void s.setFileMode(p, m)}
          onToggleSoftWrap={s.actions.toggleSoftWrap}
          onOpenRelativeLink={(p, loc) => void s.openFileInTab(p, { location: loc })}
          onSelectionMetaChange={s.handleSelectionMetaChange}
          onCopyPath={(p) => s.copyPath(p)}
          onRevealInFinder={(p) => s.revealInFinder(p)}
          reveal={s.activeReveal} onRevealed={s.clearActiveReveal}
          focusRequest={s.editorFocusRequest}
        />
      </If>
      <If when={s.editorSurface() === "welcome"}>
        <WelcomePanel
          recentWorkspaces={s.recentWorkspaces} theme={s.activeTheme}
          onOpenFolder={s.actions.openFolder} onNewFile={s.actions.newUntitled}
          onToggleTerminal={s.actions.toggleTerminal} onSelectRecentWorkspace={s.switchToWorkspace}
        />
      </If>
      <If when={s.editorSurface() === "workspace-empty"}>
        <EmptyEditorPanel
          theme={s.activeTheme} onQuickOpen={s.actions.openQuickOpen}
          onOpenFolder={s.actions.openFolder} onCloseFolder={s.closeWorkspace}
          onToggleTerminal={s.actions.toggleTerminal}
        />
      </If>
    </View>
  );
}

function App(): JSX.Element {
  configureAppScrollbar();
  const mainWindow = desktopAvailable ? currentWindow() : null;
  const s = createWorkspaceSession(mainWindow);
  setupDesktopChrome(mainWindow, s.actions, s.recentWorkspaces, s.switchToWorkspace, s.edited, s.menuPanelState);
  cleanup(bindAppShortcuts(s.actions));

  const sidebarMax = computed(() => clampPanelMax(windowSize().width, 1280, 180, 420, 520));
  const terminalMax = computed(() => clampPanelMax(windowSize().height, 800, 120, 360, 316));
  const sidebarExtra: { branch?: Accessor<string> } = { branch: () => s.snapshot().branch };
  const sidebarShown = computed(() => s.sidebarOpen() && s.workspaceRoot().length > 0);

  return (
    <View
      testID="app-root" class="flex-1 flex-col overflow-hidden bg-background"
      style={{ minWidth: MIN_WINDOW_WIDTH, minHeight: MIN_WINDOW_HEIGHT }}
      onFileDrop={({ uris }) => void (async () => {
        for (const uri of uris) await s.openExternalFile(uri, "drop");
      })()}
    >
      <View testID="main-dock" class="flex-1 min-h-0 overflow-hidden bg-background">
        <ResizablePanelGroup
          axis="horizontal" class="flex-1 min-h-0 overflow-hidden bg-background"
          handleAccessibilityLabel="Resize sidebar"
          renderHandle={(ctx) => renderSplitHandle(s.activeTheme, ctx)}
        >
          <ResizablePanel
            visible={sidebarShown()} fixed
            size={Math.min(s.sidebarWidth(), sidebarMax())} minSize={180} maxSize={sidebarMax()}
            onResize={({ size }) => s.sidebarWidth.set(Math.round(size))}
            class="flex-col overflow-hidden bg-sidebar"
          >
            <View testID="sidebar-surface" class="flex-1 flex-col overflow-hidden">
            <SidebarChromeStrip session={s} />
            <Sidebar
              root={s.workspaceRoot} filterMode={s.filterMode} treeItems={s.treeItems}
              expandedIds={s.expandedIds} selectedPath={s.selectedPath}
              gitStatusMap={() => s.snapshot().gitStatusMap} notice={() => s.snapshot().rootNotice}
              theme={s.activeTheme}
              onSelectFile={(filePath, openInDiff) => void s.openFileInTab(filePath, { openInDiff })}
              onRowContextMenu={s.openSidebarRowContextMenu}
              onRootContextMenu={s.openSidebarRootContextMenu}
              onRequestRename={s.requestRenameFile}
              onRequestTrash={s.requestTrashFile}
              {...sidebarExtra}
            />
            </View>
          </ResizablePanel>
          <ResizablePanel minSize={520} class="flex-1 flex-col min-w-0 overflow-hidden bg-background">
            <WindowTitleBar session={s} sidebarShown={sidebarShown} />
            <ResizablePanelGroup
              axis="vertical" class="flex-1 min-h-0 overflow-hidden bg-background"
              handleAccessibilityLabel="Resize terminal"
              renderHandle={(ctx) => renderSplitHandle(s.activeTheme, ctx)}
            >
              <ResizablePanel minSize={260} class="flex-1 flex-col min-h-0 overflow-hidden bg-background">
                <EditorTabBar session={s} />
                <EditorSurfaceArea session={s} />
              </ResizablePanel>
              <ResizablePanel
                visible={s.terminalOpen()} fixed
                size={Math.min(s.terminalHeight(), terminalMax())} minSize={120} maxSize={terminalMax()}
                onResize={({ size }) => s.terminalHeight.set(Math.round(size))}
                class="flex-col overflow-hidden bg-sidebar"
              >
                <TerminalPane
                  cwd={s.workspaceRoot} visible={s.terminalOpen}
                  fontFamily={s.fontFamily} fontSize={s.fontSize}
                  theme={s.activeTheme}
                  newTabRequest={s.newTerminalTabRequest}
                  onFileOpen={(filePath: string, loc?: { line: number; column: number }) =>
                    void s.openFileFromTerminal(filePath, loc)
                  }
                  onEmpty={() => s.terminalOpen.set(false)}
                  onHide={s.actions.toggleTerminal}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>
      </View>
      <If when={s.editorSurface() !== "welcome" || s.terminalOpen()}>
        <StatusBar session={s} />
      </If>
      <PreferencesModal
        open={s.fontDialogOpen} fontFamily={s.fontFamily} fontSize={s.fontSize} themeId={s.themeId}
        theme={s.activeTheme}
        onSetTheme={s.selectTheme} onSetFamily={s.setFontFamily} onAdjustSize={s.adjustFontSize}
        onReset={s.resetFont}
      />
      <UnsavedChangesDialog
        pending={s.pendingUnsaved}
        onSaveAndProceed={(g) => void s.handleSaveAndProceed(g)}
        onDiscardAndProceed={s.handleDiscardAndProceed}
        onCancelGuard={s.handleCancelUnsavedGuard}
      />
      <FileNamePromptDialog
        request={s.filePrompt}
        onSubmit={s.submitFilePrompt}
      />
      <TrashConfirmDialog
        request={s.trashConfirm}
        onConfirm={s.confirmTrash}
      />
      <CommandPalette
        open={s.commandOpen} mode={s.commandMode} root={s.workspaceRoot}
        fileItems={s.paletteFileItems} commandItems={() => [...BUILT_IN_COMMANDS]} theme={s.activeTheme}
        activeFileName={() => s.activeFile()?.name}
        initialQuery={s.commandInitialQuery}
        onSwitchMode={(m) => s.commandMode.set(m)}
        onSelectFile={s.handlePaletteSelectFile} onRunCommand={(cmdId) => runBuiltInCommand(cmdId, s.actions)}
      />
    </View>
  );
}

mount(App);
export default App;
