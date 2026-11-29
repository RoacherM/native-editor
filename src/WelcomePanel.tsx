import * as os from "os";
import * as path from "path";
import { computed, signal, Text, View, type Accessor, type JSX } from "nsh";
import { Icon } from "./icons";
import type { EditorTheme } from "./themes";
import { ActionTile, Keycap, SurfaceButton } from "./ui";
import { shortenHomePath } from "./workspace";

const MAX_RECENT_WORKSPACES = 5;

export interface WelcomeLayout {
  narrow: boolean;
  maxRecent: number;
}

/** Responsive breakpoints for the centered welcome column without crushing controls or lists. */
export function welcomeLayout(width: number, height: number): WelcomeLayout {
  const narrow = width > 0 && width < 400;
  const reserved = narrow ? 304 : 160;
  const maxRecent =
    height > 0
      ? Math.max(1, Math.min(MAX_RECENT_WORKSPACES, Math.floor((height - reserved) / 38)))
      : MAX_RECENT_WORKSPACES;
  return { narrow, maxRecent };
}

function WelcomeRecent(props: {
  items: Accessor<string[]>;
  home: string;
  theme: Accessor<EditorTheme>;
  onSelect: (folderPath: string) => void;
}): JSX.Element {
  return (
    <View class="gap-2">
      <Text
        role="header"
        class="text-xs font-medium text-muted-foreground"
        style={{ color: props.theme().ui.mutedForeground }}
      >
        Recent
      </Text>
      <View class="gap-0.5">
        <Each of={props.items()} key={(w) => w}>
          {(ws) => {
            const base = () => path.basename(ws()) || ws();
            return (
              <SurfaceButton
                variant="ghost"
                testID={`welcome-recent-${base()}`}
                onPress={() => props.onSelect(ws())}
                class="h-9 -mx-2.5 px-2.5 rounded-md justify-between items-center gap-4 hover:bg-sidebar active:bg-foreground/10 transition-colors duration-100 motion-reduce:transition-none"
              >
                <View class="flex-row items-center gap-2.5 min-w-0 shrink-0">
                  <Icon name="folder" size={14} tint={() => props.theme().ui.mutedForeground} />
                  <Text
                    class="text-[13px] font-medium text-foreground"
                    style={{ color: props.theme().ui.foreground }}
                  >
                    {base()}
                  </Text>
                </View>
                <Text
                  class="text-[11px] font-mono text-muted-foreground flex-1 min-w-0 truncate text-right"
                  style={{ color: props.theme().ui.mutedForeground }}
                >
                  {shortenHomePath(path.dirname(ws()), props.home)}
                </Text>
              </SurfaceButton>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

export interface WelcomePanelProps {
  recentWorkspaces: Accessor<string[]>;
  theme: Accessor<EditorTheme>;
  onOpenFolder: () => void;
  onNewFile: () => void;
  onToggleTerminal: () => void;
  onSelectRecentWorkspace: (folderPath: string) => void;
}

export function WelcomePanel(props: WelcomePanelProps): JSX.Element {
  const home = os.homedir();
  const box = signal({ w: 0, h: 0 });
  const layout = computed(() => welcomeLayout(box().w, box().h));
  const recentFit = computed(() =>
    props.recentWorkspaces().slice(0, layout().maxRecent),
  );

  return (
    <View
      testID="welcome-panel"
      class="flex-1 items-center justify-center px-6 pt-6 pb-10 select-none bg-background"
      style={{ backgroundColor: props.theme().ui.background }}
      onLayout={({ bounds }) =>
        box.set({ w: Math.round(bounds.size.width), h: Math.round(bounds.size.height) })
      }
    >
      <View class="w-full max-w-[464px] flex-col gap-7">
        <View testID="welcome-actions" class={layout().narrow ? "flex-col gap-2" : "flex-row gap-2"}>
          <ActionTile
            testID="welcome-open-folder"
            icon="folder"
            label="Open Folder…"
            shortcut="mod+o"
            class={layout().narrow ? "w-full" : "flex-1 min-w-0"}
            theme={props.theme}
            onPress={props.onOpenFolder}
          />
          <ActionTile
            testID="welcome-new-file"
            icon="file-plus"
            label="New File"
            shortcut="mod+n"
            class={layout().narrow ? "w-full" : "flex-1 min-w-0"}
            theme={props.theme}
            onPress={props.onNewFile}
          />
          <ActionTile
            testID="welcome-toggle-terminal"
            icon="terminal"
            label="Terminal"
            shortcut="mod+j"
            class={layout().narrow ? "w-full" : "flex-1 min-w-0"}
            theme={props.theme}
            onPress={props.onToggleTerminal}
          />
        </View>
        <If when={recentFit().length > 0}>
          <WelcomeRecent
            items={recentFit}
            home={home}
            theme={props.theme}
            onSelect={props.onSelectRecentWorkspace}
          />
        </If>
      </View>
    </View>
  );
}

function EmptyEditorShortcutRow(props: {
  id: string;
  label: string;
  shortcut: string;
  theme: Accessor<EditorTheme>;
  onPress: () => void;
}): JSX.Element {
  return (
    <SurfaceButton
      variant="ghost"
      testID={props.id}
      onPress={props.onPress}
      class="group w-full h-8 justify-between gap-6 px-3 hover:bg-foreground/5"
    >
      <Text
        style={{ color: props.theme().ui.foreground }}
        class="text-[13px] opacity-75 group-hover:opacity-100"
      >
        {props.label}
      </Text>
      <View class="min-w-12 items-end">
        <Keycap shortcut={props.shortcut} />
      </View>
    </SurfaceButton>
  );
}

export interface EmptyEditorPanelProps {
  theme: Accessor<EditorTheme>;
  onQuickOpen: () => void;
  onOpenFolder: () => void;
  onCloseFolder: () => void;
  onToggleTerminal: () => void;
}

export function EmptyEditorPanel(props: EmptyEditorPanelProps): JSX.Element {
  return (
    <View
      testID="empty-editor-panel"
      class="flex-1 items-center justify-center select-none bg-background"
      style={{ backgroundColor: props.theme().ui.background }}
    >
      <View class="w-64 flex-col gap-0.5">
        <Text
          role="header"
          style={{ color: props.theme().ui.mutedForeground }}
          class="px-3 pb-2 text-[11px] font-medium"
        >
          No file open
        </Text>
        <EmptyEditorShortcutRow
          id="empty-editor-quick-open"
          label="Search Files"
          shortcut="mod+p"
          theme={props.theme}
          onPress={props.onQuickOpen}
        />
        <EmptyEditorShortcutRow
          id="empty-editor-open-folder"
          label="Open Folder"
          shortcut="mod+o"
          theme={props.theme}
          onPress={props.onOpenFolder}
        />
        <EmptyEditorShortcutRow
          id="empty-editor-close-folder"
          label="Close Folder"
          shortcut="mod+shift+w"
          theme={props.theme}
          onPress={props.onCloseFolder}
        />
        <EmptyEditorShortcutRow
          id="empty-editor-toggle-terminal"
          label="Toggle Terminal"
          shortcut="mod+j"
          theme={props.theme}
          onPress={props.onToggleTerminal}
        />
      </View>
    </View>
  );
}
