// Aed's `ui` layer (DESIGN.md「组件库（`src/ui/`）」): features import controls from here,
// never from nsh/base, and never style controls themselves.
export {
  Button,
  CodeToggle,
  Hint,
  IconButton,
  Kbd,
  type ButtonSize,
  type ButtonVariant,
  type CodeToggleProps,
} from "./button";
export { ask, Banner, showContextMenu, type BannerTone, type MenuItem } from "./feedback";
export {
  CommandMenu,
  FileTree,
  type ChangeMark,
  type CommandItem,
  type CommandRowIcon,
  type FileRow,
  type TreeEntry,
  type TreeItem,
} from "./collections";
export { Icon, type IconName, type IconSize, type IconTone } from "./icon";
export {
  ChoiceCard,
  EmptyState,
  GlassPanel,
  ListRow,
  SearchField,
  Section,
  SettingRow,
  ShortcutRow,
  Stepper,
  TextField,
  TOOLBAR_END_INSET,
  TOOLBAR_HEIGHT,
  WindowToolbar,
  ZoomBar,
} from "./layout";
export { DURATION, POPUP_MOTION, PRESS, TRANSITION } from "./motion";
export { POPUP_SURFACE, Select, type SelectItem } from "./select";
export { DocumentTabs, Segmented, type DocumentTab, type SegmentItem } from "./tabs";
export { MONO, TEXT } from "./text";
