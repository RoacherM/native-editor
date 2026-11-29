// Tabs (DESIGN.md「组件库（`src/ui/`）」): a segmented control and the editor's document
// tabs, both nsh/base `Tabs` with one selection that slides to the chosen tab
// (the indicator's own spring; at once with reduced motion).
import { Scroll, Text, View, type JSX } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { IconButton } from "./button";
import { Icon, type IconName } from "./icon";
import { TRANSITION } from "./motion";
import { TEXT } from "./text";

export interface SegmentItem<T extends string> {
  value: T;
  label: string;
  testID?: string;
}

/** A segmented control: a few views of one thing (Preview / Code, All / Changed). */
export function Segmented<T extends string>(props: {
  items: readonly SegmentItem<T>[];
  value: T | null;
  label: string;
  onChange: (value: T) => void;
}): JSX.Element {
  return (
    <Tabs
      accessibilityLabel={props.label}
      class="flex-row items-center p-0.5 rounded-(--radius) bg-secondary shrink-0"
      indicatorClass="top-0.5 bottom-0.5 rounded-(--radius-sm) bg-card shadow-xs"
    >
      <Each of={props.items} key={(it) => it.value}>
        {(item) => (
          <Tab
            testID={item().testID}
            selected={props.value === item().value}
            onPress={() => props.onChange(item().value)}
            class={`group h-5 px-2.5 items-center justify-center rounded-(--radius-sm) focus-visible:ring-2 focus-visible:ring-ring ${TRANSITION.instant}`}
          >
            <Text class={`${TEXT.footnote} text-muted-foreground group-hover:text-foreground group-selected:text-foreground group-selected:font-medium`}>
              {item().label}
            </Text>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}

export interface DocumentTab {
  id: string;
  label: string;
  icon: IconName;
  dirty: boolean;
}

/**
 * The editor's open documents: icon, name, an unsaved dot and a close button
 * per tab; the selected one is a raised plane that slides between them.
 */
export function DocumentTabs(props: {
  tabs: readonly DocumentTab[];
  selected: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onContextMenu?: (id: string) => void;
  /** Test ids are `<prefix>-select-<label>` and `<prefix>-close-<label>`. */
  idPrefix?: string;
  label?: string;
}): JSX.Element {
  return (
    <Scroll horizontal class="flex-1 min-w-0" contentClass="flex-row items-center px-1.5">
      <Tabs
        accessibilityLabel={props.label ?? "Open files"}
        class="flex-row items-center h-[30px] gap-0.5"
        indicatorClass="top-1 bottom-1 rounded-(--radius) bg-background shadow-xs"
      >
        <Each of={props.tabs} key={(t) => t.id}>
          {(tab) => (
            <Tab
              testID={`${props.idPrefix ?? "tab"}-select-${tab().label}`}
              selected={props.selected === tab().id}
              onPress={() => props.onSelect(tab().id)}
              onContextMenu={props.onContextMenu ? () => props.onContextMenu?.(tab().id) : undefined}
              accessibilityLabel={tab().dirty ? `${tab().label}, edited` : tab().label}
              class={`group h-[22px] ps-2 pe-0.5 flex-row items-center gap-1.5 rounded-(--radius) hover:bg-hover ${TRANSITION.instant}`}
            >
              <Icon name={tab().icon} size={14} tone={() => (props.selected === tab().id ? "foreground" : "muted")} />
              <Text
                class={`${TEXT.footnote} max-w-[180px] truncate text-muted-foreground group-selected:text-foreground`}
              >
                {tab().label}
              </Text>
              <If when={tab().dirty}>
                <View
                  testID={`${props.idPrefix ?? "tab"}-edited`}
                  accessibilityElementsHidden
                  class="w-1.5 h-1.5 mx-0.5 rounded-full bg-muted-foreground"
                />
              </If>
              {/* Shown on the selected tab and on hover; ⌘W and the tab's context menu close any tab. */}
              <View class={`opacity-0 group-hover:opacity-100 group-selected:opacity-100 group-focus-visible:opacity-100 ${TRANSITION.instant}`}>
                <IconButton
                  testID={`${props.idPrefix ?? "tab"}-close-${tab().label}`}
                  icon="close"
                  label={`Close ${tab().label}`}
                  shortcut="⌘W"
                  size="sm"
                  onPress={() => props.onClose(tab().id)}
                />
              </View>
            </Tab>
          )}
        </Each>
      </Tabs>
    </Scroll>
  );
}
