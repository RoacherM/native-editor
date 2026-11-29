import * as path from "path";
import { listInstalledFonts } from "aed/native";
import { computed, effect, signal, Text, View, type Accessor, type JSX, type Signal } from "nsh";
import { Button, Combobox, type SelectItem } from "nsh/base";
import { Icon } from "./icons";
import { unsavedQuestion, type UnsavedGuard as PendingUnsavedGuard } from "./session";
import { EDITOR_THEMES, type EditorTheme } from "./themes";
import { ModalShell, SurfaceButton } from "./ui";

function ThemeSwatchRow(props: {
  activeThemeId: Accessor<string>;
  onSelectTheme: (id: string) => void;
}): JSX.Element {
  return (
    <View class="flex-row flex-wrap gap-2">
      <Each of={EDITOR_THEMES} key={(t) => t.id}>
        {(t) => {
          const isSelected = () => props.activeThemeId() === t().id;
          return (
            <Button
              selected={isSelected()}
              testID={`theme-preset-${t().id}`}
              onPress={() => props.onSelectTheme(t().id)}
              style={{
                backgroundColor: t().ui.background,
                borderColor: isSelected() ? t().ui.accent : t().ui.border,
              }}
              class="h-7 px-3 rounded border flex-row items-center gap-2 shadow-none focus-visible:outline-2 focus-visible:outline-ring"
            >
              <View class="flex-row items-center gap-1">
                <View class="w-2 h-2 rounded-full" style={{ backgroundColor: t().syntax.keyword }} />
                <View class="w-2 h-2 rounded-full" style={{ backgroundColor: t().syntax.string }} />
                <View class="w-2 h-2 rounded-full" style={{ backgroundColor: t().syntax.function }} />
              </View>
              <Text
                style={{ color: t().ui.foreground }}
                class={`text-[11px] ${isSelected() ? "font-medium" : "font-normal"}`}
              >
                {t().name}
              </Text>
            </Button>
          );
        }}
      </Each>
    </View>
  );
}

export interface PreferencesModalProps {
  open: Signal<boolean>;
  fontFamily: Signal<string>;
  fontSize: Signal<number>;
  themeId: Accessor<string>;
  theme: Accessor<EditorTheme>;
  onSetTheme: (id: string) => void;
  onSetFamily: (family: string) => void;
  onAdjustSize: (delta: number) => void;
  onReset: () => void;
}

export function PreferencesModal(props: PreferencesModalProps): JSX.Element {
  const installedFontFamilies = signal<string[]>([]);
  const comboOpen = signal(false);
  let fontsLoaded = false;
  effect(() => {
    if (!props.open()) {
      comboOpen.set(false);
      return;
    }
    if (!fontsLoaded) {
      fontsLoaded = true;
      installedFontFamilies.set(listInstalledFonts());
    }
  });
  const fontItems = computed<SelectItem[]>(() => {
    const families = [...installedFontFamilies()];
    const selectedFamily = props.fontFamily();
    if (selectedFamily && !families.some((family) => family.toLowerCase() === selectedFamily.toLowerCase())) {
      families.push(selectedFamily);
    }
    return families.map((family) => ({ value: family, title: family }));
  });

  return (
    <ModalShell
      open={props.open}
      title="Preferences"
      testID="font-settings-dialog"
      closeTestID="font-dialog-close"
      closeAccessibilityLabel="Close preferences"
      widthClass="w-[700px]"
      topOffsetClass="mt-12"
    >
      <View class="gap-1.5">
        <Text class="text-xs text-muted-foreground">Color theme</Text>
        <ThemeSwatchRow activeThemeId={props.themeId} onSelectTheme={props.onSetTheme} />
      </View>

      <View class="flex-row items-end gap-4">
        <View class="flex-1 min-w-0 gap-1.5">
          <Text class="text-xs text-muted-foreground">Font family</Text>
          <Combobox
            testID="font-family-combobox"
            inputTestID="font-family-input"
            accessibilityLabel="Font family"
            items={fontItems()}
            open={comboOpen()}
            onOpenChange={({ open }) => comboOpen.set(open)}
            value={[props.fontFamily()]}
            onChange={({ value }) => {
              if (value[0]) props.onSetFamily(value[0]);
            }}
            placeholder="Font family"
            class="w-full h-7 rounded border border-border flex-row items-center overflow-hidden"
            style={{ backgroundColor: props.theme().ui.background }}
            inputStyle={{
              fontFamily: props.fontFamily() || undefined,
              color: props.theme().ui.foreground,
            }}
            inputClass="flex-1 min-w-0 h-7 px-3 text-xs font-mono bg-transparent border-none"
            triggerButton={
              <View class="h-7 px-2 flex-row items-center justify-center shrink-0">
                <Icon name="chevron-down" size={12} tint={() => props.theme().ui.mutedForeground} />
              </View>
            }
            popupStartingClass="opacity-0 scale-95"
            popupClass="rounded-lg border border-border shadow-2xl p-1 transition-all duration-150 ease-out motion-reduce:transition-none"
            popupStyle={{ backgroundColor: props.theme().ui.card }}
            listClass="max-h-60"
            itemClass="group rounded"
            renderItem={(item) => (
              <View
                testID={`font-family-option-${item.value}`}
                class="flex-row items-center justify-between gap-3 px-2 py-1.5 rounded group-focus:bg-foreground/10"
              >
                <Text class="text-xs font-mono text-foreground truncate">
                  {item.title}
                </Text>
                <View class="opacity-0 group-selected:opacity-100 shrink-0">
                  <Icon name="check" size={12} tint={() => props.theme().ui.accent} />
                </View>
              </View>
            )}
          />
        </View>

        <View class="shrink-0 gap-1.5">
          <Text class="text-xs text-muted-foreground">Font size</Text>
          <View class="h-7 flex-row items-center gap-2">
            <SurfaceButton
              size="sm"
              variant="secondary"
              mono
              label="-"
              testID="font-size-dec"
              accessibilityLabel="Decrease font size"
              onPress={() => props.onAdjustSize(-1)}
              class="w-6 px-0"
            />
            <Text
              testID="font-size-value"
              class="w-12 text-center text-xs font-mono tabular-nums text-foreground"
            >
              {`${props.fontSize()}px`}
            </Text>
            <SurfaceButton
              size="sm"
              variant="secondary"
              mono
              label="+"
              testID="font-size-inc"
              accessibilityLabel="Increase font size"
              onPress={() => props.onAdjustSize(1)}
              class="w-6 px-0"
            />
            <SurfaceButton
              size="sm"
              variant="secondary"
              label="Reset"
              testID="font-reset-btn"
              onPress={props.onReset}
              class="ml-1"
            />
          </View>
        </View>
      </View>

      <View class="px-3 py-2.5 rounded bg-background">
        <Text
          style={{
            fontFamily: props.fontFamily() || undefined,
            fontSize: props.fontSize(),
          }}
          class="font-mono text-foreground"
        >
          {"const greeting = () => '0O1lI != === =>';"}
        </Text>
      </View>
    </ModalShell>
  );
}

function formatGuardQuestion(guard: PendingUnsavedGuard): string {
  const names = guard.dirtyPaths.map((p) => path.basename(p) || p).join(", ");
  return unsavedQuestion(guard.action, names);
}

export interface UnsavedChangesDialogProps {
  pending: Signal<PendingUnsavedGuard | null>;
  onSaveAndProceed: (guard: PendingUnsavedGuard) => void;
  onDiscardAndProceed: (guard: PendingUnsavedGuard) => void;
  onCancelGuard?: () => void;
}

export function UnsavedChangesDialog(props: UnsavedChangesDialogProps): JSX.Element {
  const isOpen = computed(() => props.pending() !== null);
  const lastQuestion = signal("");
  effect(() => {
    const cur = props.pending();
    if (cur) lastQuestion.set(formatGuardQuestion(cur));
  });
  const cancelGuard = () => (props.onCancelGuard ? props.onCancelGuard() : props.pending.set(null));

  return (
    <ModalShell
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) cancelGuard();
      }}
      title="Unsaved changes"
      testID="unsaved-changes-dialog"
      widthClass="w-[400px]"
      topOffsetClass="mt-24"
    >
      <Text class="text-xs text-muted-foreground">{lastQuestion()}</Text>
      <View class="flex-row items-center justify-end gap-2 pt-1">
        <SurfaceButton
          variant="secondary"
          label="Cancel"
          testID="unsaved-cancel-btn"
          onPress={cancelGuard}
        />
        <SurfaceButton
          variant="secondary"
          label="Don't Save"
          testID="unsaved-discard-btn"
          onPress={() => {
            const cur = props.pending();
            if (cur) props.onDiscardAndProceed(cur);
          }}
        />
        <SurfaceButton
          variant="primary"
          label="Save"
          testID="unsaved-save-btn"
          onPress={() => {
            const cur = props.pending();
            if (cur) props.onSaveAndProceed(cur);
          }}
        />
      </View>
    </ModalShell>
  );
}
