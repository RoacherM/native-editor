// Surfaces and rows (DESIGN.md「界面设计语言（macOS）」): the window's toolbar,
// grouped settings, list rows, a glass panel for what floats over content, an
// empty state, fields and a stepper.
import { Text, View, type Accessor, type InputRef, type JSX } from "nsh";
import { Button as BaseButton, Input } from "nsh/base";
import { IconButton, Kbd } from "./button";
import { Icon, type IconName, type IconTone } from "./icon";
import { PRESS, TRANSITION } from "./motion";
import { TEXT } from "./text";

/** The toolbar's height: the system centers the traffic lights in it. */
export const TOOLBAR_HEIGHT = 52;

/**
 * The window's toolbar (its title bar is hidden): drags the window, leaves the
 * traffic lights `leading` points, lays its children in a row.
 */
/** The toolbar's inset after its last control (its start inset is `leading`). */
export const TOOLBAR_END_INSET = 12;

export function WindowToolbar(props: {
  leading: Accessor<number>;
  plane: "chrome" | "sidebar";
  children?: JSX.Element;
}): JSX.Element {
  return (
    <View
      desktop={{ windowDrag: true }}
      class={`h-[52px] shrink-0 flex-row items-center gap-2 select-none ${props.plane === "chrome" ? "bg-chrome border-b border-border" : "bg-sidebar"}`}
      style={{ paddingLeft: props.leading(), paddingRight: TOOLBAR_END_INSET }}
    >
      {props.children}
    </View>
  );
}

/** A titled group of rows, as System Settings groups them. */
export function Section(props: { title: string; children?: JSX.Element }): JSX.Element {
  return (
    <View class="gap-2">
      <Text role="header" class={`${TEXT.headline} text-foreground px-1`}>
        {props.title}
      </Text>
      <View class="rounded-(--radius-lg) bg-card border border-border overflow-hidden">{props.children}</View>
    </View>
  );
}

/** A row of a `Section`: its label (and description) at the start, its control at the end. */
export function SettingRow(props: {
  label: string;
  description?: string;
  last?: boolean;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <View class={`min-h-11 px-3 py-2 flex-row items-center gap-4 ${props.last ? "" : "border-b border-border"}`}>
      <View class="flex-1 min-w-0 gap-0.5">
        <Text class={`${TEXT.body} text-foreground`}>{props.label}</Text>
        {props.description ? (
          <Text class={`${TEXT.footnote} text-muted-foreground`}>{props.description}</Text>
        ) : null}
      </View>
      <View class="flex-row items-center gap-2 shrink-0">{props.children}</View>
    </View>
  );
}

/** A pressable row: icon, title, a detail after it, an accessory at the end. */
export function ListRow(props: {
  testID?: string;
  icon?: IconName;
  iconTone?: IconTone;
  title: string;
  detail?: string;
  accessory?: JSX.Element;
  selected?: boolean;
  onPress: () => void;
  onContextMenu?: () => void;
}): JSX.Element {
  return (
    <BaseButton
      testID={props.testID}
      selected={props.selected}
      onPress={props.onPress}
      onContextMenu={props.onContextMenu ? () => props.onContextMenu?.() : undefined}
      class={`group h-8 px-2 flex-row items-center gap-2.5 rounded-(--radius) bg-transparent hover:bg-hover active:bg-pressed selected:bg-selected focus-visible:ring-2 focus-visible:ring-ring ${TRANSITION.instant}`}
    >
      {props.icon ? (
        <View class="w-4 items-center">
          <Icon name={props.icon} size={16} tone={props.iconTone ?? "muted"} />
        </View>
      ) : null}
      <Text class={`${TEXT.body} text-foreground shrink-0 truncate max-w-[60%]`}>{props.title}</Text>
      {props.detail ? (
        <Text class={`${TEXT.footnote} text-muted-foreground flex-1 min-w-0 truncate`}>{props.detail}</Text>
      ) : (
        <View class="flex-1" />
      )}
      {props.accessory}
    </BaseButton>
  );
}

/** A surface floating over content: Liquid Glass on macOS 26 and later, a blur under a translucent fill elsewhere. */
export function GlassPanel(props: { testID?: string; class?: string; children?: JSX.Element }): JSX.Element {
  return (
    <View
      testID={props.testID}
      class={`rounded-(--radius-lg) bg-glass border border-glass-border shadow-xl ${props.class ?? ""}`}
      style={{ glassEffect: "regular", backdropFilter: "blur(24px)", borderCurve: "continuous" }}
    >
      {props.children}
    </View>
  );
}

/** Nothing to show yet: an icon, what this place is for, and the next steps (children). */
export function EmptyState(props: {
  testID?: string;
  icon: IconName;
  title: string;
  description?: string;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <View testID={props.testID} class="flex-1 items-center justify-center gap-6 p-8 select-none">
      <View class="items-center gap-3">
        <Icon name={props.icon} size={48} tone="muted" weight={1.25} />
        <View class="items-center gap-1">
          <Text class={`${TEXT.title} text-foreground`}>{props.title}</Text>
          {props.description ? (
            <Text class={`${TEXT.body} text-muted-foreground text-center max-w-[320px]`}>{props.description}</Text>
          ) : null}
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** A one-line text field. */
export function TextField(props: {
  testID?: string;
  label: string;
  autoFocus?: boolean;
  value: string;
  placeholder?: string;
  fontFamily?: string;
  inputRef?: (ref: InputRef | null) => void;
  invalid?: boolean;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}): JSX.Element {
  return (
    <Input
      testID={props.testID}
      ref={props.inputRef}
      accessibilityLabel={props.label}
      autoFocus={props.autoFocus}
      value={props.value}
      placeholder={props.placeholder}
      submitBehavior={props.onSubmit ? "submit" : undefined}
      onChange={({ value }) => props.onChange(value)}
      onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
      onFocus={props.onFocus}
      onBlur={props.onBlur}
      style={props.fontFamily ? { fontFamily: props.fontFamily } : undefined}
      class={`h-6 px-2 ${TEXT.body} text-foreground placeholder:text-muted-foreground rounded-(--radius-sm) bg-background border ${props.invalid ? "border-destructive focus:ring-destructive" : "border-border focus:ring-ring"} focus:ring-2 ${TRANSITION.instant}`}
    />
  );
}

/** A number stepped by one: − value +, as a stepper next to a field. */
export function Stepper(props: {
  label: string;
  value: string;
  testIDs: { dec: string; inc: string; value: string };
  onStep: (delta: number) => void;
}): JSX.Element {
  return (
    <View class="flex-row items-center rounded-(--radius-sm) bg-card border border-border shadow-xs">
      <IconButton testID={props.testIDs.dec} icon="minus" label={`Decrease ${props.label}`} size="sm" onPress={() => props.onStep(-1)} />
      <Text testID={props.testIDs.value} class={`${TEXT.body} text-foreground w-12 text-center tabular-nums`}>
        {props.value}
      </Text>
      <IconButton testID={props.testIDs.inc} icon="plus" label={`Increase ${props.label}`} size="sm" onPress={() => props.onStep(1)} />
    </View>
  );
}

/** A selectable card in a grid (a theme): its preview, its name under it, a ring while chosen. */
export function ChoiceCard(props: {
  testID: string;
  label: string;
  selected: boolean;
  onPress: () => void;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.label}
      selected={props.selected}
      onPress={props.onPress}
      class={`group items-center gap-1.5 p-1 rounded-(--radius-lg) focus-visible:ring-2 focus-visible:ring-ring ${TRANSITION.fast} ${PRESS.control}`}
    >
      {/* The chosen card's frame: a 2pt band of the accent around a 1pt gap (concentric radii). */}
      <View class={`p-[3px] rounded-[9px] bg-transparent group-selected:bg-primary group-hover:bg-hover group-selected:group-hover:bg-primary ${TRANSITION.fast}`}>
        <View class="p-px rounded-[7px] bg-card">
          <View class="rounded-(--radius) overflow-hidden border border-border">{props.children}</View>
        </View>
      </View>
      <Text class={`${TEXT.footnote} text-muted-foreground group-selected:text-foreground group-selected:font-medium`}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

/** A search field in a toolbar that opens a search (Quick Open): a button drawn as a field. */
export function SearchField(props: { testID?: string; label: string; keys?: string; onPress: () => void }): JSX.Element {
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class={`h-7 w-[260px] shrink min-w-[140px] ps-2 pe-1 flex-row items-center gap-1.5 rounded-(--radius) bg-secondary hover:bg-pressed focus-visible:ring-2 focus-visible:ring-ring ${TRANSITION.instant}`}
    >
      <Icon name="search" size={14} tone="muted" />
      <Text class={`${TEXT.body} text-muted-foreground flex-1 truncate`}>{props.label}</Text>
      {props.keys ? <Kbd keys={props.keys} /> : null}
    </BaseButton>
  );
}

/** A command and its shortcut, in a short list of next steps. */
export function ShortcutRow(props: { testID?: string; label: string; keys: string; onPress: () => void }): JSX.Element {
  return (
    <BaseButton
      testID={props.testID}
      onPress={props.onPress}
      class={`h-8 px-3 flex-row items-center justify-between gap-10 rounded-(--radius) hover:bg-hover active:bg-pressed focus-visible:ring-2 focus-visible:ring-ring ${TRANSITION.instant}`}
    >
      <Text class={`${TEXT.body} text-foreground`}>{props.label}</Text>
      <Kbd keys={props.keys} />
    </BaseButton>
  );
}

/**
 * The floating tool strip of a picture, a page or a diff: what it says first
 * (`children`: its size, its state), then zoom out, the zoom (resets to 100%),
 * zoom in, and the extra controls (`trailing`).
 */
export function ZoomBar(props: {
  idPrefix: string;
  zoom: number;
  class?: string;
  onZoom: (delta: number) => void;
  onReset: () => void;
  children?: JSX.Element;
  trailing?: JSX.Element;
}): JSX.Element {
  return (
    <GlassPanel class={`h-9 px-1.5 flex-row items-center gap-1 select-none ${props.class ?? ""}`}>
      {props.children}
      <IconButton testID={`${props.idPrefix}-zoom-out`} icon="zoom-out" label="Zoom Out" shortcut="⌘−" size="sm" onPress={() => props.onZoom(-25)} />
      <BaseButton
        testID={`${props.idPrefix}-zoom-reset`}
        accessibilityLabel="Actual Size"
        onPress={props.onReset}
        class={`h-6 min-w-12 px-1.5 items-center justify-center rounded-(--radius-sm) hover:bg-hover active:bg-pressed ${TRANSITION.instant}`}
      >
        <Text class={`${TEXT.caption} text-foreground tabular-nums`}>{`${props.zoom}%`}</Text>
      </BaseButton>
      <IconButton testID={`${props.idPrefix}-zoom-in`} icon="zoom-in" label="Zoom In" shortcut="⌘+" size="sm" onPress={() => props.onZoom(25)} />
      {props.trailing}
    </GlassPanel>
  );
}
