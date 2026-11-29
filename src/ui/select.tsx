// A pop-up button (DESIGN.md「组件库（`src/ui/`）」): nsh/base `Select`, its list as wide
// as the trigger and opening over it as macOS pop-up buttons do.
import { Text, View, type JSX } from "nsh";
import { Select as BaseSelect, type SelectItem } from "nsh/base";
import { Icon } from "./icon";
import { POPUP_MOTION, TRANSITION } from "./motion";
import { TEXT } from "./text";

export type { SelectItem } from "nsh/base";

/** The one popup surface: menus, selects and the command palette wear it. */
export const POPUP_SURFACE =
  "rounded-(--radius-lg) bg-popover border border-glass-border shadow-xl p-1";

export function Select(props: {
  items: readonly SelectItem[];
  value: string | null;
  label: string;
  placeholder?: string;
  testID?: string;
  /** Show each row in its own font family (a font picker). */
  fontPreview?: boolean;
  /** A compact trigger (a panel's toolbar) and where the list opens; macOS's pop-up over the trigger by default. */
  compact?: boolean;
  placement?: "top" | "bottom";
  triggerTestID?: string;
  itemTestID?: (value: string) => string;
  onChange: (value: string) => void;
}): JSX.Element {
  const title = () => props.items.find((i) => i.value === props.value)?.title ?? props.placeholder ?? "";
  return (
    <BaseSelect
      testID={props.testID}
      accessibilityLabel={props.label}
      items={[...props.items]}
      value={props.value}
      onChange={({ value }) => value !== null && props.onChange(value)}
      class="min-w-0"
      placement={props.placement}
      align={props.placement ? "end" : undefined}
      offset={props.placement ? 6 : undefined}
      popupClass={`${POPUP_SURFACE} ${POPUP_MOTION.class}`}
      popupStartingClass={POPUP_MOTION.starting}
      popupEndingClass={POPUP_MOTION.ending}
      itemClass={`group h-6 px-2 flex-row items-center rounded-(--radius-sm) focus:bg-primary selected:font-medium ${TRANSITION.instant}`}
      renderItem={(entry) => (
        <View testID={props.itemTestID?.(entry.value)} class="flex-1 flex-row items-center">
          <Text
            class={`${TEXT.body} text-popover-foreground group-focus:text-primary-foreground truncate`}
            style={props.fontPreview ? { fontFamily: entry.value } : undefined}
          >
            {entry.title}
          </Text>
        </View>
      )}
      trigger={
        <View
          testID={props.triggerTestID}
          class={`${props.compact ? "h-6 bg-transparent border-transparent shadow-none hover:bg-hover" : "h-6 bg-card border-border shadow-xs hover:bg-secondary"} border ps-2.5 pe-1.5 flex-row items-center gap-1.5 rounded-(--radius-sm) aria-expanded:bg-selected focus-visible:ring-2 focus-visible:ring-ring ${TRANSITION.instant}`}
        >
          <Text class={`${TEXT.body} text-foreground flex-1 min-w-0 truncate`}>{title()}</Text>
          <Icon name="chevron-down" size={12} tone="muted" />
        </View>
      }
    />
  );
}
