// The `ui` gallery (DESIGN.md「组件库（`src/ui/`）」): every component of src/ui in each
// variant, size and state, to review in light and dark before features use it.
// Command palette › Developer: Show UI Gallery.
import { Scroll, signal, Text, View, type JSX } from "nsh";
import { currentWindow } from "nsh/desktop";
import { ICONS, type IconName } from "../ui/icons.generated";
import {
  Banner,
  Button,
  ChoiceCard,
  CodeToggle,
  EmptyState,
  GlassPanel,
  Icon,
  IconButton,
  Kbd,
  ListRow,
  Section,
  Segmented,
  Select,
  SettingRow,
  Stepper,
  TEXT,
  TextField,
  WindowToolbar,
  ZoomBar,
} from "../ui";

function Row(props: { label: string; children?: JSX.Element }): JSX.Element {
  return (
    <View class="gap-2">
      <Text class={`${TEXT.caption} text-muted-foreground`}>{props.label}</Text>
      <View class="flex-row flex-wrap items-center gap-2">{props.children}</View>
    </View>
  );
}

export function GalleryWindow(): JSX.Element {
  const win = currentWindow();
  const segment = signal<"a" | "b" | "c">("a");
  const choice = signal("one");
  const text = signal("");
  const size = signal(13);
  const zoom = signal(100);
  const picked = signal(0);
  const noop = () => undefined;
  return (
    <View testID="ui-gallery" class="flex-1 bg-background">
      <WindowToolbar leading={() => win.titleBar().left + 12} plane="chrome">
        <Text role="header" class={`${TEXT.headline} text-foreground`}>
          UI Gallery
        </Text>
      </WindowToolbar>
      <Scroll class="flex-1" contentClass="p-6 gap-8">
        <Section title="Buttons">
          <View class="p-4 gap-4">
            <Row label="Variants (md)">
              <Button variant="primary" label="Primary" onPress={noop} />
              <Button variant="secondary" label="Secondary" onPress={noop} />
              <Button variant="ghost" label="Ghost" onPress={noop} />
              <Button variant="destructive" label="Delete" onPress={noop} />
              <Button variant="secondary" icon="folder-open" label="With Icon" onPress={noop} />
            </Row>
            <Row label="Sizes">
              <Button size="sm" label="Small" onPress={noop} />
              <Button size="md" label="Medium" onPress={noop} />
              <Button size="lg" label="Large" onPress={noop} />
            </Row>
            <Row label="States">
              <Button label="Selected" selected onPress={noop} />
              <Button label="Disabled" disabled onPress={noop} />
              <Button variant="primary" label="Disabled" disabled onPress={noop} />
            </Row>
            <Row label="Icon buttons & code toggles (ghost, secondary; sm, md, lg; selected, disabled)">
              <IconButton icon="sidebar" label="Ghost" onPress={noop} />
              <IconButton icon="terminal" label="Selected" selected onPress={noop} />
              <IconButton icon="settings" label="Secondary" variant="secondary" onPress={noop} />
              <IconButton icon="close" label="Small" size="sm" onPress={noop} />
              <IconButton icon="plus" label="Large" size="lg" onPress={noop} />
              <IconButton icon="copy" label="Disabled" disabled onPress={noop} />
              <CodeToggle code="Aa" label="Match Case" shortcut="⌥⌘C" selected onPress={noop} />
              <CodeToggle code="ab" label="Match Whole Word" shortcut="⌥⌘W" selected={false} onPress={noop} />
              <CodeToggle code=".*" label="Use Regular Expression" shortcut="⌥⌘R" selected={false} disabled onPress={noop} />
              <Kbd keys="⇧⌘P" />
            </Row>
          </View>
        </Section>

        <Section title="Selection">
          <View class="p-4 gap-4">
            <Row label="Segmented">
              <Segmented
                label="Gallery segments"
                items={[
                  { value: "a", label: "Preview" },
                  { value: "b", label: "Code" },
                  { value: "c", label: "Diff" },
                ]}
                value={segment()}
                onChange={(v) => segment.set(v)}
              />
            </Row>
            <Row label="Select, text field, stepper">
              <View class="w-[180px]">
                <Select
                  label="Choice"
                  items={[
                    { value: "one", title: "One" },
                    { value: "two", title: "Two" },
                    { value: "three", title: "Three" },
                  ]}
                  value={choice()}
                  onChange={(v) => choice.set(v)}
                />
              </View>
              <View class="w-[180px]">
                <TextField label="Field" value={text()} placeholder="Placeholder" onChange={(v) => text.set(v)} />
              </View>
              <View class="w-[180px]">
                <TextField label="Invalid field" value="([a-z" invalid onChange={noop} />
              </View>
              <Stepper
                label="size"
                value={`${size()}px`}
                testIDs={{ dec: "g-dec", inc: "g-inc", value: "g-val" }}
                onStep={(d) => size.update((s) => s + d)}
              />
            </Row>
            <Row label="Choice cards">
              <Each of={[0, 1, 2]} key={(i) => i}>
                {(i) => (
                  <ChoiceCard testID={`g-card-${i()}`} label={`Card ${i() + 1}`} selected={picked() === i()} onPress={() => picked.set(i())}>
                    <View class="w-[52px] h-[64px] bg-secondary" />
                  </ChoiceCard>
                )}
              </Each>
            </Row>
          </View>
        </Section>

        <Section title="Rows and settings">
          <View class="p-2">
            <ListRow icon="folder" title="native-editor" detail="~/Desktop/Projects" onPress={noop} />
            <ListRow icon="file-code" title="App.tsx" detail="selected" selected onPress={noop} />
            <ListRow icon="file-text" title="README.md" accessory={<Kbd keys="⌘1" />} onPress={noop} />
          </View>
          <SettingRow label="A setting" description="What it changes.">
            <Button size="sm" label="Action" onPress={noop} />
          </SettingRow>
          <SettingRow label="Last setting" last>
            <Text class={`${TEXT.body} text-muted-foreground`}>Value</Text>
          </SettingRow>
        </Section>

        <Section title="Feedback">
          <Banner testID="g-info" tone="info" message="Read-only: larger than 8 MB." />
          <Banner testID="g-warn" tone="warning" message="notes.md changed on disk.">
            <Button size="sm" label="Keep" onPress={noop} />
            <Button size="sm" variant="primary" label="Reload" onPress={noop} />
          </Banner>
          <Banner testID="g-err" tone="error" message="Could not save notes.md: permission denied">
            <Button size="sm" label="Dismiss" onPress={noop} />
          </Banner>
        </Section>

        <Section title="Floating">
          <View class="p-4 gap-4 bg-muted">
            <ZoomBar idPrefix="g" zoom={zoom()} onZoom={(d) => zoom.update((z) => z + d)} onReset={() => zoom.set(100)}>
              <Text class={`${TEXT.caption} text-muted-foreground px-1.5`}>640 × 480 · image/png</Text>
            </ZoomBar>
            <GlassPanel class="p-3 w-[280px]">
              <Text class={`${TEXT.body} text-foreground`}>Glass panel</Text>
            </GlassPanel>
          </View>
        </Section>

        <Section title="Empty state">
          <View class="h-[240px]">
            <EmptyState icon="files" title="No File Open" description="Choose a file, or search for one." />
          </View>
        </Section>

        <Section title="Icons">
          <View class="p-4 flex-row flex-wrap gap-3">
            <Each of={Object.keys(ICONS) as IconName[]} key={(n) => n}>
              {(name) => (
                <View class="w-16 items-center gap-1">
                  <Icon name={name()} size={20} />
                  <Text class={`${TEXT.caption} text-muted-foreground truncate`}>{name()}</Text>
                </View>
              )}
            </Each>
          </View>
        </Section>
      </Scroll>
    </View>
  );
}
