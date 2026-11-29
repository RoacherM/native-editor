// Feedback (DESIGN.md「组件库（`src/ui/`）」): an inline banner above the editor for a
// state that needs a decision or explains why something did not happen, the
// system's alert for a decision that blocks, and the system's context menu.
import { createMotion, Text, View, type JSX } from "nsh";
import { AlertDialog, type AlertDialogAction } from "nsh/base";
import { Menu, type MenuItem } from "nsh/desktop";
import { Icon, type IconName, type IconTone } from "./icon";
import { DURATION } from "./motion";
import { TEXT } from "./text";

export type BannerTone = "info" | "warning" | "error";

const TONE: Record<BannerTone, { icon: IconName; tone: IconTone }> = {
  info: { icon: "info", tone: "muted" },
  warning: { icon: "warning", tone: "warning" },
  error: { icon: "error", tone: "destructive" },
};

/**
 * One line above the editor: an icon for its tone, the message, then its
 * actions (the `ui` buttons the caller gives, primary last). It drops in 4pt
 * and fades as it arrives.
 */
export function Banner(props: {
  testID: string;
  tone: BannerTone;
  message: string;
  children?: JSX.Element;
}): JSX.Element {
  const enter = createMotion({
    enter: { keyframes: { opacity: [0, 1], translateY: [-4, 0] }, easing: "easeOut" },
    duration: DURATION.base,
  });
  return (
    <View
      testID={props.testID}
      role="alert"
      class="min-h-9 px-3 py-1 flex-row items-center gap-2.5 bg-card border-b border-border select-none"
      style={enter.style}
    >
      <Icon name={TONE[props.tone].icon} size={16} tone={TONE[props.tone].tone} />
      <Text class={`${TEXT.body} text-card-foreground flex-1 min-w-0 truncate`}>{props.message}</Text>
      <View class="flex-row items-center gap-2 shrink-0">{props.children}</View>
    </View>
  );
}

/**
 * Ask with the system's alert (NSAlert on macOS): resolves with the chosen
 * action's id, or `null` when it closed without one.
 */
export async function ask(options: {
  title: string;
  description?: string;
  actions: AlertDialogAction[];
}): Promise<string | null> {
  const result = await AlertDialog.show({ ...options, closeOnEscape: true });
  return result.action ?? null;
}

export type { MenuItem } from "nsh/desktop";

/** Show the system's context menu at the pointer. */
export function showContextMenu(items: readonly (MenuItem | false | null)[]): void {
  void Menu.popup(items);
}
