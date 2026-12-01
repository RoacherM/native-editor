// Buttons (DESIGN.md「组件库（`src/ui/`）」): one `Button` and one `IconButton` over
// nsh/base's `Button`. A variant and a size set the whole look; callers give
// layout only.
import { Text, View, type JSX } from "nsh";
import { Button as BaseButton, Tooltip } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./icon";
import { PRESS, TRANSITION } from "./motion";
import { TEXT } from "./text";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";
export type ButtonSize = "sm" | "md" | "lg";

const FRAME: Record<ButtonSize, string> = {
  sm: "h-6 px-2 gap-1 rounded-(--radius-sm)",
  md: "h-7 px-3 gap-1.5 rounded-(--radius)",
  lg: "h-8 px-4 gap-2 rounded-(--radius)",
};

const SQUARE: Record<ButtonSize, string> = {
  sm: "h-6 w-6 rounded-(--radius-sm)",
  md: "h-7 w-7 rounded-(--radius)",
  lg: "h-8 w-8 rounded-(--radius)",
};

const LOOK: Record<ButtonVariant, { frame: string; text: string; icon: IconTone }> = {
  primary: {
    frame: "bg-primary hover:bg-primary/90 active:bg-primary/80 shadow-xs",
    text: "text-primary-foreground font-medium",
    icon: "on-primary",
  },
  secondary: {
    frame:
      "bg-card border border-border shadow-xs hover:bg-secondary active:bg-pressed selected:bg-selected aria-expanded:bg-selected",
    text: "text-foreground",
    icon: "foreground",
  },
  ghost: {
    frame: "bg-transparent hover:bg-hover active:bg-pressed selected:bg-selected aria-expanded:bg-selected",
    text: "text-foreground",
    icon: "muted",
  },
  destructive: {
    frame: "bg-destructive hover:bg-destructive/90 active:bg-destructive/80 shadow-xs",
    text: "text-destructive-foreground font-medium",
    icon: "on-primary",
  },
};

const BASE =
  "flex-row items-center justify-center shrink-0 select-none disabled:opacity-40 " +
  "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

/** A short hint for a control: its name and, where it has one, its shortcut. */
export function Hint(props: { label: string; shortcut?: string }): JSX.Element {
  return (
    <Tooltip
      class="flex-row items-center gap-2 px-2 py-1 rounded-(--radius-sm) bg-popover border border-glass-border shadow-md"
      startingClass="opacity-0"
      endingClass="opacity-0"
      delay={600}
    >
      <Text class={`${TEXT.footnote} text-popover-foreground`}>{props.label}</Text>
      {props.shortcut ? <Text class={`${TEXT.caption} text-muted-foreground`}>{props.shortcut}</Text> : null}
    </Tooltip>
  );
}

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
  /** Shown after the pointer rests on it: a shortcut, or what the label leaves out. */
  hint?: string;
  shortcut?: string;
  onPress: () => void;
}

/** A labelled button: an action named by its label. */
export function Button(props: ButtonProps): JSX.Element {
  const look = () => LOOK[props.variant ?? "secondary"];
  return (
    <BaseButton
      testID={props.testID}
      selected={props.selected}
      disabled={props.disabled}
      onPress={props.onPress}
      tooltip={
        props.hint || props.shortcut ? (
          <Hint label={props.hint ?? props.label} shortcut={props.shortcut} />
        ) : undefined
      }
      class={`${BASE} ${FRAME[props.size ?? "md"]} ${look().frame} ${TRANSITION.instant} ${PRESS.control}`}
    >
      {props.icon ? <Icon name={props.icon} size={14} tone={look().icon} /> : null}
      <Text class={`${TEXT.body} ${look().text} truncate`}>
        {props.label}
      </Text>
    </BaseButton>
  );
}

export interface CodeToggleProps {
  code: string;
  /** Accessible name and tooltip label (e.g. "Match Case"). */
  label: string;
  shortcut?: string;
  selected: boolean;
  disabled?: boolean;
  testID?: string;
  onPress: () => void;
}

/** A compact monospace toggle (`Aa`, `ab`, `.*`) whose accessible name is `label`. */
export function CodeToggle(props: CodeToggleProps): JSX.Element {
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.label}
      selected={props.selected}
      disabled={props.disabled}
      onPress={props.onPress}
      tooltip={<Hint label={props.label} shortcut={props.shortcut} />}
      class={`${BASE} h-6 min-w-6 px-1.5 rounded-(--radius-sm) bg-transparent hover:bg-hover active:bg-pressed selected:bg-selected-strong ${TRANSITION.instant} ${PRESS.icon}`}
    >
      <Text class={`${TEXT.caption} font-mono font-medium ${props.selected ? "text-foreground" : "text-muted-foreground"}`}>
        {props.code}
      </Text>
    </BaseButton>
  );
}

export interface IconButtonProps {
  icon: IconName;
  /** Its name for screen readers and its hint. */
  label: string;
  shortcut?: string;
  size?: ButtonSize;
  variant?: Exclude<ButtonVariant, "destructive">;
  /** On, for a toggle (a panel that is shown): drawn selected, icon in the foreground. */
  selected?: boolean;
  disabled?: boolean;
  testID?: string;
  onPress: () => void;
}

/** A square button that shows only an icon; its label is its accessible name and hint. */
export function IconButton(props: IconButtonProps): JSX.Element {
  const variant = () => props.variant ?? "ghost";
  const tone = (): IconTone => (props.selected ? "foreground" : LOOK[variant()].icon);
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.label}
      selected={props.selected}
      disabled={props.disabled}
      onPress={props.onPress}
      tooltip={<Hint label={props.label} shortcut={props.shortcut} />}
      class={`${BASE} ${SQUARE[props.size ?? "md"]} ${LOOK[variant()].frame} ${TRANSITION.instant} ${PRESS.icon}`}
    >
      <Icon name={props.icon} size={props.size === "sm" ? 14 : 16} tone={tone} />
    </BaseButton>
  );
}

/** A keycap: a shortcut written as macOS shows it (`⌘P`). */
export function Kbd(props: { keys: string }): JSX.Element {
  return (
    <View class="h-5 px-1.5 items-center justify-center rounded-(--radius-sm) bg-secondary">
      <Text class={`${TEXT.caption} text-muted-foreground`}>{props.keys}</Text>
    </View>
  );
}
