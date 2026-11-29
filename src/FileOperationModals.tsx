import * as path from "path";
import { computed, effect, signal, Text, View, type JSX, type Signal } from "nsh";
import { Input } from "nsh/base";
import { validateEntryName } from "./fileOps";
import { ModalShell, SurfaceButton } from "./ui";

export interface FilePromptRequest {
  kind: "new-file" | "new-folder" | "rename";
  targetPath: string;
  initialName: string;
}

export interface TrashConfirmRequest {
  targetPath: string;
  isFolder: boolean;
  dirtyTabNames: string[];
}

function promptMetadata(kind: FilePromptRequest["kind"]): {
  title: string;
  placeholder: string;
  confirmLabel: string;
  allowNested: boolean;
} {
  if (kind === "new-folder") {
    return {
      title: "New Folder",
      placeholder: "folder or nested/path",
      confirmLabel: "Create",
      allowNested: true,
    };
  }
  if (kind === "rename") {
    return {
      title: "Rename",
      placeholder: "New name",
      confirmLabel: "Rename",
      allowNested: false,
    };
  }
  return {
    title: "New File",
    placeholder: "filename.ts or sub/filename.ts",
    confirmLabel: "Create",
    allowNested: true,
  };
}

function dismissRequestIfIdle<T>(
  request: Signal<T | null>,
  busy: Signal<boolean>,
  next: boolean,
): void {
  if (!next && !busy()) request.set(null);
}

async function executeFilePromptSubmit(
  request: Signal<FilePromptRequest | null>,
  value: Signal<string>,
  errorText: Signal<string | null>,
  busy: Signal<boolean>,
  onSubmit: (req: FilePromptRequest, value: string) => Promise<string | null>,
): Promise<void> {
  const req = request();
  if (!req || busy()) return;
  const check = validateEntryName(value(), promptMetadata(req.kind).allowNested);
  if ("error" in check) {
    errorText.set(check.error);
    return;
  }
  busy.set(true);
  errorText.set(null);
  const err = await onSubmit(req, check.name);
  if (request() !== req) return;
  busy.set(false);
  if (err) {
    errorText.set(err);
    return;
  }
  request.set(null);
}

export function FileNamePromptDialog(props: {
  request: Signal<FilePromptRequest | null>;
  onSubmit: (req: FilePromptRequest, value: string) => Promise<string | null>;
}): JSX.Element {
  const isOpen = computed(() => props.request() !== null);
  const value = signal("");
  const errorText = signal<string | null>(null);
  const busy = signal(false);
  const lastKind = signal<FilePromptRequest["kind"]>("new-file");

  effect(() => {
    const req = props.request();
    if (req) {
      lastKind.set(req.kind);
      value.set(req.initialName);
      errorText.set(null);
      busy.set(false);
    } else {
      value.set("");
      errorText.set(null);
      busy.set(false);
    }
  });

  const meta = computed(() => promptMetadata(lastKind()));
  const submit = () => executeFilePromptSubmit(props.request, value, errorText, busy, props.onSubmit);

  return (
    <ModalShell
      open={isOpen}
      onOpenChange={(next) => dismissRequestIfIdle(props.request, busy, next)}
      title={meta().title}
      testID="file-prompt-dialog"
      widthClass="w-[400px]"
      topOffsetClass="mt-20"
    >
      <View class="gap-2">
        <Input
          testID="file-prompt-input"
          accessibilityLabel={meta().title}
          autoFocus
          value={value()}
          onChange={({ value: next }) => {
            value.set(next);
            if (errorText()) errorText.set(null);
          }}
          onSubmit={() => void submit()}
          placeholder={meta().placeholder}
          class="h-8 px-2.5 text-xs text-foreground placeholder:text-muted-foreground bg-background rounded border border-border"
        />
        <If when={errorText()}>
          {(msg) => (
            <Text testID="file-prompt-error" class="text-[11px] text-primary">
              {msg()}
            </Text>
          )}
        </If>
      </View>
      <View class="flex-row items-center justify-end gap-2 pt-1">
        <SurfaceButton
          variant="secondary"
          label="Cancel"
          testID="file-prompt-cancel-btn"
          disabled={busy()}
          onPress={() => props.request.set(null)}
        />
        <SurfaceButton
          variant="primary"
          label={meta().confirmLabel}
          testID="file-prompt-confirm-btn"
          disabled={busy()}
          onPress={() => void submit()}
        />
      </View>
    </ModalShell>
  );
}

function formatTrashPrompt(req: TrashConfirmRequest): { label: string; warning: string | null } {
  const name = path.basename(req.targetPath) || req.targetPath;
  const noun = req.isFolder ? "folder" : "file";
  return {
    label: `Move ${noun} "${name}" to Trash? You can restore it from Finder's Trash.`,
    warning:
      req.dirtyTabNames.length > 0
        ? `Unsaved changes in ${req.dirtyTabNames.join(", ")} will be discarded.`
        : null,
  };
}

async function executeTrashConfirm(
  request: Signal<TrashConfirmRequest | null>,
  busy: Signal<boolean>,
  onConfirm: (req: TrashConfirmRequest) => Promise<void>,
): Promise<void> {
  const req = request();
  if (!req || busy()) return;
  busy.set(true);
  try {
    await onConfirm(req);
    if (request() === req) {
      busy.set(false);
      request.set(null);
    }
  } finally {
    if (request() === req) busy.set(false);
  }
}

export function TrashConfirmDialog(props: {
  request: Signal<TrashConfirmRequest | null>;
  onConfirm: (req: TrashConfirmRequest) => Promise<void>;
}): JSX.Element {
  const isOpen = computed(() => props.request() !== null);
  const busy = signal(false);
  const cachedLabel = signal("");
  const cachedWarning = signal<string | null>(null);

  effect(() => {
    const req = props.request();
    busy.set(false);
    if (req) {
      const formatted = formatTrashPrompt(req);
      cachedLabel.set(formatted.label);
      cachedWarning.set(formatted.warning);
    }
  });

  const confirm = () => executeTrashConfirm(props.request, busy, props.onConfirm);

  return (
    <ModalShell
      open={isOpen}
      onOpenChange={(next) => dismissRequestIfIdle(props.request, busy, next)}
      title="Move to Trash"
      testID="trash-confirm-dialog"
      widthClass="w-[400px]"
      topOffsetClass="mt-24"
    >
      <View class="gap-1.5">
        <Text class="text-xs text-foreground">{cachedLabel()}</Text>
        <If when={cachedWarning()}>
          {(warn) => (
            <Text testID="trash-dirty-warning" class="text-[11px] text-primary">
              {warn()}
            </Text>
          )}
        </If>
      </View>
      <View class="flex-row items-center justify-end gap-2 pt-1">
        <SurfaceButton
          variant="secondary"
          label="Cancel"
          testID="trash-cancel-btn"
          disabled={busy()}
          onPress={() => props.request.set(null)}
        />
        <SurfaceButton
          variant="primary"
          label="Move to Trash"
          testID="trash-confirm-btn"
          disabled={busy()}
          onPress={() => void confirm()}
        />
      </View>
    </ModalShell>
  );
}
