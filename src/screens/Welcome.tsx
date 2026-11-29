// The welcome page (a window with no folder and no file; DESIGN.md「窗口结构」):
// Aed's icon and name with the way to start, and the folders opened recently.
import os from "os";
import path from "path";
import { appInfo, createMotion, Image, Text, View, type Accessor, type JSX } from "nsh";
import { Button, DURATION, ListRow, TEXT } from "../ui";
import { shortenHomePath } from "../workspace";
import appIcon from "../../assets/icon.png";

export function WelcomePanel(props: {
  recentWorkspaces: Accessor<string[]>;
  onOpenRecent: (folderPath: string) => void;
  onOpenFolder: () => void;
  onOpenSettings: () => void;
}): JSX.Element {
  const home = os.homedir();
  const version = appInfo().version;
  // The page comes in once: the name rises 8pt, the list follows.
  const hero = createMotion({
    enter: { keyframes: { opacity: [0, 1], translateY: [8, 0] }, easing: "easeOut" },
    duration: DURATION.slow,
  });
  const list = createMotion({
    enter: { keyframes: { opacity: [0, 1] }, easing: "easeOut" },
    duration: DURATION.slow,
    delay: 80,
  });
  return (
    <View testID="welcome-panel" class="flex-1 flex-row select-none">
      <View desktop={{ windowDrag: true }} class="flex-1 min-w-0 items-center justify-center gap-8 px-10 bg-background">
        <View class="items-center gap-3" style={hero.style}>
          <Image src={appIcon} accessibilityLabel="Aed" class="w-24 h-24" />
          <View class="items-center gap-1">
            <Text testID="welcome-title" role="header" class={`${TEXT.display} text-foreground`}>
              Aed
            </Text>
            <Text class={`${TEXT.body} text-muted-foreground`}>Another editor for code, documents, data and media.</Text>
            <If when={!!version}>
              <Text class={`${TEXT.footnote} text-muted-foreground`}>{`Version ${version}`}</Text>
            </If>
          </View>
        </View>
        <View class="flex-row items-center gap-2">
          <Button testID="welcome-open-folder" variant="primary" icon="folder-open" label="Open Folder…" hint="⌘O" onPress={props.onOpenFolder} />
          <Button testID="welcome-settings" icon="settings" label="Settings…" hint="⌘," onPress={props.onOpenSettings} />
        </View>
      </View>
      <View testID="welcome-recent" class="w-[300px] shrink-0 bg-chrome border-s border-border" style={list.style}>
        <View desktop={{ windowDrag: true }} class="h-[52px] justify-end px-4 pb-1.5">
          <Text role="header" class={`${TEXT.headline} text-muted-foreground`}>
            Recent
          </Text>
        </View>
        <View class="flex-1 px-2 gap-0.5">
          <Each of={props.recentWorkspaces()} key={(w) => w}>
            {(ws) => (
              <ListRow
                testID={`welcome-recent-${path.basename(ws()) || ws()}`}
                icon="folder"
                title={path.basename(ws()) || ws()}
                detail={shortenHomePath(path.dirname(ws()), home)}
                onPress={() => props.onOpenRecent(ws())}
              />
            )}
          </Each>
          <If when={props.recentWorkspaces().length === 0}>
            <Text class={`${TEXT.footnote} text-muted-foreground px-2 py-2`}>Folders you open show here.</Text>
          </If>
        </View>
      </View>
    </View>
  );
}
