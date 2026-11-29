// The Settings window (⌘,; DESIGN.md「窗口结构」): one for the app, grouped as
// System Settings groups its panes. Every change applies at once and is saved.
import { computed, Scroll, Text, View, type JSX } from "nsh";
import { currentWindow } from "nsh/desktop";
import {
  adjustFontSize,
  availableShells,
  defaultShell,
  fontFamily,
  fontSize,
  resetFontSize,
  selectTheme,
  setDefaultShell,
  setFontFamily,
  themeId,
} from "../preferences";
import { THEME_CHOICES, type EditorTheme } from "../themes";
import { Button, ChoiceCard, Section, Select, SettingRow, Stepper, TEXT, TextField, WindowToolbar } from "../ui";

export const FONT_FAMILY_PRESETS = [
  "Menlo",
  "SF Mono",
  "JetBrainsMono Nerd Font Mono",
  "Monaco",
  "Fira Code",
  "Cascadia Code",
  "Courier New",
];

/** A theme in miniature: its toolbar, sidebar and text lines, in its own colors (data, not tokens). */
function ThemeSwatch(props: { theme: EditorTheme }): JSX.Element {
  const ui = () => props.theme.ui;
  const line = (width: string, color: string) => (
    <View class={`h-1 rounded-full ${width}`} style={{ backgroundColor: color }} />
  );
  return (
    <View class="w-[52px] h-[64px] flex-row" style={{ backgroundColor: ui().background }}>
      <View class="w-3" style={{ backgroundColor: ui().sidebar }} />
      <View class="flex-1">
        <View class="h-2" style={{ backgroundColor: ui().chrome ?? ui().sidebar }} />
        <View class="p-1.5 gap-1">
          {line("w-6", props.theme.syntax.keyword)}
          {line("w-8", ui().foreground)}
          {line("w-5", props.theme.syntax.string)}
          {line("w-7", ui().mutedForeground)}
        </View>
      </View>
    </View>
  );
}

export function SettingsWindow(): JSX.Element {
  const win = currentWindow();
  const familyItems = computed(() => {
    const presets = FONT_FAMILY_PRESETS.map((f) => ({ value: f, title: f }));
    const current = fontFamily();
    return presets.some((p) => p.value === current) ? presets : [{ value: current, title: current }, ...presets];
  });
  const shellItems = computed(() => availableShells().map((s) => ({ value: s.path, title: `${s.name} — ${s.path}` })));
  return (
    <View testID="font-settings-dialog" class="flex-1 bg-background">
      <WindowToolbar leading={() => win.titleBar().left + 12} plane="chrome">
        <View class="flex-1 items-center">
          <Text role="header" class={`${TEXT.headline} text-foreground`}>
            Settings
          </Text>
        </View>
        <View style={{ width: win.titleBar().left }} />
      </WindowToolbar>
      <Scroll class="flex-1" contentClass="p-6 gap-6">
        <Section title="Appearance">
          <View class="p-3 flex-row flex-wrap gap-2">
            <Each of={THEME_CHOICES} key={(c) => c.id}>
              {(choice) => (
                <ChoiceCard
                  testID={`theme-preset-${choice().id}`}
                  label={choice().name}
                  selected={themeId() === choice().id}
                  onPress={() => selectTheme(choice().id)}
                >
                  <View class="flex-row">
                    <ThemeSwatch theme={choice().preview.light} />
                    <If when={choice().preview.light !== choice().preview.dark}>
                      <ThemeSwatch theme={choice().preview.dark} />
                    </If>
                  </View>
                </ChoiceCard>
              )}
            </Each>
          </View>
        </Section>

        <Section title="Editor">
          <SettingRow label="Font">
            <View class="w-[220px]">
              <Select
                testID="font-family-select"
                label="Font"
                items={familyItems()}
                value={fontFamily()}
                fontPreview
                onChange={setFontFamily}
              />
            </View>
          </SettingRow>
          <SettingRow label="Other font" description="Any font installed on this Mac, by name.">
            <View class="w-[220px]">
              <TextField
                testID="font-family-input"
                label="Font family"
                value={fontFamily()}
                placeholder="Font family"
                fontFamily={fontFamily() || undefined}
                onChange={setFontFamily}
              />
            </View>
          </SettingRow>
          <SettingRow label="Size" last>
            <Stepper
              label="font size"
              value={`${fontSize()}px`}
              testIDs={{ dec: "font-size-dec", inc: "font-size-inc", value: "font-size-value" }}
              onStep={adjustFontSize}
            />
            <Button testID="font-reset-btn" size="sm" variant="ghost" label="Reset" onPress={resetFontSize} />
          </SettingRow>
        </Section>

        <View class="rounded-(--radius-lg) bg-active-line px-4 py-3 border border-border">
          <Text
            class="font-mono text-foreground"
            style={{ fontFamily: fontFamily() || undefined, fontSize: fontSize() }}
          >
            {"const greeting = () => '0O1lI != === =>';"}
          </Text>
        </View>

        <Section title="Terminal">
          <SettingRow label="Shell" description="New terminal tabs start it." last>
            <View class="w-[260px]">
              <Select testID="shell-select" label="Shell" items={shellItems()} value={defaultShell()} onChange={setDefaultShell} />
            </View>
          </SettingRow>
        </Section>
      </Scroll>
    </View>
  );
}
