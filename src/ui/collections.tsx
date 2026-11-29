// Collections (DESIGN.md「组件库（`src/ui/`）」): the file tree a sidebar shows, and the
// command menu Quick Open and the palette float over the window.
import { createMotion, Text, View, type JSX } from "nsh";
import {
  Command,
  Dialog,
  Tree,
  type CommandEntry,
  type CommandItem,
  type TreeEntry,
  type TreeItem,
} from "nsh/base";
import { Icon, type IconName, type IconTone } from "./icon";
import { DURATION } from "./motion";
import { TEXT } from "./text";

export type { CommandItem, TreeEntry, TreeItem } from "nsh/base";

/** A file's state in git, as a letter in its color. */
export type ChangeMark = "M" | "A" | "U" | "D" | "R";

const MARK_TONE: Record<ChangeMark, string> = {
  M: "text-warning",
  A: "text-success",
  U: "text-success",
  D: "text-destructive",
  R: "text-primary",
};

const MARK_NAME: Record<ChangeMark, string> = {
  M: "modified",
  A: "added",
  U: "untracked",
  D: "deleted",
  R: "renamed",
};

/** One row of a `FileTree`, as the caller describes it. */
export interface FileRow {
  icon: IconName;
  mark?: ChangeMark;
}

/**
 * A sidebar's tree of folders and files over nsh/base `Tree`: a disclosure
 * chevron per folder, the item's icon and name, its git mark at the end.
 * Selected rows fill quietly, more strongly while the tree has the keyboard.
 */
export function FileTree(props: {
  testID?: string;
  label: string;
  items: TreeItem[];
  expanded: string[];
  selected: string | null;
  rowOf: (entry: TreeEntry) => FileRow;
  onExpandedChange: (expanded: string[]) => void;
  onSelectedChange: (id: string) => void;
  onContextMenu?: (id: string) => void;
}): JSX.Element {
  return (
    <Tree
      testID={props.testID}
      accessibilityLabel={props.label}
      reveal
      items={props.items}
      expanded={props.expanded}
      selected={props.selected}
      onExpandedChange={({ expanded }) => props.onExpandedChange(expanded)}
      onSelectedChange={({ selected }) => props.onSelectedChange(selected)}
      class="flex-1"
      listClass="px-2 pb-2"
      itemClass="group h-7 rounded-(--radius) hover:bg-sidebar-accent selected:bg-selected focus:selected:bg-selected-strong transition-colors duration-100 motion-reduce:transition-none"
      renderItem={(entry) => {
        if (entry.disabled) {
          return (
            <View class="h-7 pe-2 flex-row items-center" style={{ paddingStart: entry.depth * 14 + 26 }}>
              <Text class={`${TEXT.footnote} text-muted-foreground italic truncate`}>{entry.label}</Text>
            </View>
          );
        }
        const row = props.rowOf(entry);
        return (
          <View
            class="h-7 pe-2 flex-row items-center gap-1.5"
            style={{ paddingStart: entry.depth * 14 + 4 }}
            onContextMenu={props.onContextMenu ? () => props.onContextMenu?.(entry.id) : undefined}
          >
            <View class="w-4 items-center justify-center">
              <If when={entry.folder}>
                <View
                  class={`transition-transform duration-200 ease-in-out motion-reduce:transition-none ${props.expanded.includes(entry.id) ? "rotate-90" : ""}`}
                >
                  <Icon name="chevron-right" size={12} tone="muted" />
                </View>
              </If>
            </View>
            <Icon name={row.icon} size={16} tone={entry.folder ? "primary" : "muted"} />
            <Text class={`${TEXT.body} text-sidebar-foreground flex-1 min-w-0 truncate`}>{entry.label}</Text>
            <If when={row.mark}>
              {(mark) => (
                <Text
                  accessibilityLabel={MARK_NAME[mark()]}
                  class={`${TEXT.caption} font-mono font-semibold ${MARK_TONE[mark()]}`}
                >
                  {mark()}
                </Text>
              )}
            </If>
          </View>
        );
      }}
    />
  );
}

/** One row's look in the command menu: the icon it wears, by its item. */
export type CommandRowIcon = (entry: CommandEntry) => IconName | null;

/**
 * Quick Open and the command palette: a search field and its results on a
 * glass panel near the top of the window. It drops 8pt and fades in.
 */
export function CommandMenu(props: {
  testID?: string;
  open: boolean;
  items: CommandItem[];
  query: string;
  placeholder: string;
  iconOf: CommandRowIcon;
  onQueryChange: (query: string) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}): JSX.Element {
  const iconTone: IconTone = "muted";
  return (
    <Dialog
      open={props.open}
      animation="fade"
      onOpenChange={({ open }) => !open && props.onClose()}
      closeOnEscape
      closeOnBackdropPress
      backdropClass="bg-transparent"
      class="items-center justify-start pt-16"
    >
      <CommandPanel>
        <Command
          testID={props.testID}
          items={props.items}
          query={props.query}
          onQueryChange={({ query }) => props.onQueryChange(query)}
          onSelect={({ id }) => props.onSelect(id)}
          onCancel={props.onClose}
          autoFocus
          placeholder={props.placeholder}
          searchPrefix={<Icon name="search" size={16} tone="muted" />}
          class="w-full"
          searchBarClass="h-11 flex-row items-center gap-2 px-3 border-b border-glass-border"
          searchClass="flex-1 h-8 text-[15px] text-foreground placeholder:text-muted-foreground"
          listClass="p-1.5 max-h-[360px]"
          groupClass="px-2 pt-2 pb-1"
          separatorClass="my-1 h-px bg-border"
          itemClass="group h-8 px-2 rounded-(--radius) focus:bg-primary transition-colors duration-100 motion-reduce:transition-none"
          renderGroup={(group) => (
            <Text class={`${TEXT.caption} font-semibold text-muted-foreground`}>{group.heading}</Text>
          )}
          renderItem={(entry) => (
            <View class="h-8 flex-row items-center gap-2">
              <If when={props.iconOf(entry)}>
                {(name) => (
                  <View class="group-focus:hidden">
                    <Icon name={name()} size={16} tone={iconTone} />
                  </View>
                )}
              </If>
              <If when={props.iconOf(entry)}>
                {(name) => (
                  <View class="hidden group-focus:flex">
                    <Icon name={name()} size={16} tone="on-primary" />
                  </View>
                )}
              </If>
              <Text class={`${TEXT.body} text-foreground group-focus:text-primary-foreground flex-1 min-w-0 truncate`}>
                {entry.label}
              </Text>
              <If when={entry.shortcutLabel}>
                {(keys) => (
                  <Text class={`${TEXT.caption} text-muted-foreground group-focus:text-primary-foreground`}>{keys()}</Text>
                )}
              </If>
            </View>
          )}
          empty={
            <View class="py-8 items-center">
              <Text class={`${TEXT.body} text-muted-foreground`}>No Results</Text>
            </View>
          }
        />
      </CommandPanel>
    </Dialog>
  );
}

/** The command menu's glass panel, rising into place. */
function CommandPanel(props: { children?: JSX.Element }): JSX.Element {
  const enter = createMotion({
    enter: { keyframes: { opacity: [0, 1], translateY: [-8, 0], scale: [0.98, 1] }, easing: "easeOut" },
    duration: DURATION.base,
  });
  return (
    <View
      class="w-[560px] max-w-[92%] overflow-hidden rounded-(--radius-lg) bg-glass border border-glass-border shadow-2xl"
      style={{ ...enter.style, glassEffect: "regular", backdropFilter: "blur(30px)", borderCurve: "continuous" }}
    >
      {props.children}
    </View>
  );
}
