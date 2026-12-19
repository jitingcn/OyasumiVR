import {
  cleanup,
  computed,
  effect,
  platform,
  signal,
  Text,
  View,
  type KeyEvent,
  type ViewRef,
} from "nsh";
import { t } from "../../i18n";
import type { HotkeyId } from "../../models";
import {
  isValidHotkeyKey,
  normalizeShortcutForNsh,
  pauseHotkeys,
  registerHotkey,
  resumeHotkeys,
} from "../../services";
import { Alert, Badge, Button, Dialog } from "../../ui";

export interface HotkeySelectorModalProps {
  actionId: HotkeyId | null;
  onClose: () => void;
}

const MODIFIER_ONLY_KEYS = new Set([
  "Control",
  "Shift",
  "Alt",
  "Meta",
  "Super",
  "OS",
  "AltGraph",
  "Dead",
  "Process",
  "Unidentified",
]);

export function formatHotkeyDisplay(combo: string, os: string = platform.os): string {
  if (os !== "windows") return combo;
  return combo.replace(/(^|\+)Super(?=\+|$)/g, "$1Win");
}

export function resolveCapturedKey(event: Pick<KeyEvent, "key" | "code">): string | null {
  const rawKey = event.key;
  if (!rawKey || MODIFIER_ONLY_KEYS.has(rawKey)) return null;
  if (rawKey === " " || rawKey === "Spacebar") return "Space";
  if (event.code) {
    if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
    if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5);
  }
  if (rawKey.length === 1) {
    const upper = rawKey.toUpperCase();
    if (isValidHotkeyKey(upper)) return upper;
  }
  if (/^f\d{1,2}$/i.test(rawKey)) {
    const upper = rawKey.toUpperCase();
    return isValidHotkeyKey(upper) ? upper : null;
  }
  if (isValidHotkeyKey(rawKey)) {
    return rawKey;
  }
  if (event.code && isValidHotkeyKey(event.code)) {
    return event.code;
  }
  return null;
}

function formatHotkeyCombo(
  modifiers: { ctrl: boolean; alt: boolean; shift: boolean; superKey: boolean },
  key: string
): string {
  const parts: string[] = [];
  if (modifiers.ctrl) parts.push("Ctrl");
  if (modifiers.alt) parts.push("Alt");
  if (modifiers.shift) parts.push("Shift");
  if (modifiers.superKey) parts.push("Super");
  parts.push(key);
  return parts.join("+");
}

/** Modal dialog that pauses global hotkeys and captures a live key combination via `onKeyDown`. */
export function HotkeySelectorModal(props: HotkeySelectorModalProps) {
  const ctrl = signal(false);
  const alt = signal(false);
  const shift = signal(false);
  const superKey = signal(false);
  const capturedKey = signal<string | null>(null);
  const recordingSuccess = signal(false);
  const registrationFailedCombo = signal<string | null>(null);

  let captureRef: ViewRef | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  const clearPendingClose = () => {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  const resetCaptureState = () => {
    clearPendingClose();
    ctrl.set(false);
    alt.set(false);
    shift.set(false);
    superKey.set(false);
    capturedKey.set(null);
    recordingSuccess.set(false);
    registrationFailedCombo.set(null);
  };

  const closeModal = () => {
    resetCaptureState();
    props.onClose();
  };

  effect(() => {
    const activeAction = props.actionId;
    if (activeAction === null) return;
    void pauseHotkeys();
    queueMicrotask(() => {
      captureRef?.focus();
    });
    cleanup(() => {
      clearPendingClose();
      void resumeHotkeys();
    });
  });

  const activeChips = computed<string[]>(() => {
    const chips: string[] = [];
    if (ctrl()) chips.push("Ctrl");
    if (alt()) chips.push("Alt");
    if (shift()) chips.push("Shift");
    if (superKey()) chips.push(platform.os === "windows" ? "Win" : "Super");
    const key = capturedKey();
    if (key) chips.push(key);
    return chips;
  });

  const handleKeyDown = (event: KeyEvent) => {
    const actionId = props.actionId;
    if (actionId === null || capturedKey() !== null) return;

    if (event.key === "Escape" || event.key === "Esc") {
      closeModal();
      return;
    }

    registrationFailedCombo.set(null);

    const nextCtrl = event.modifiers.control || event.key === "Control";
    const nextAlt = event.modifiers.alt || event.key === "Alt";
    const nextShift = event.modifiers.shift || event.key === "Shift";
    const nextSuper =
      event.modifiers.platform ||
      event.key === "Meta" ||
      event.key === "Super" ||
      event.key === "OS";

    ctrl.set(nextCtrl);
    alt.set(nextAlt);
    shift.set(nextShift);
    superKey.set(nextSuper);

    const key = resolveCapturedKey(event);
    if (!key) return;

    const combo = formatHotkeyCombo(
      { ctrl: nextCtrl, alt: nextAlt, shift: nextShift, superKey: nextSuper },
      key
    );
    if (!normalizeShortcutForNsh(combo)) return;

    capturedKey.set(key);
    void registerHotkey(actionId, combo).then((ok) => {
      if (props.actionId !== actionId) return;
      if (ok) {
        recordingSuccess.set(true);
        registrationFailedCombo.set(null);
        clearPendingClose();
        closeTimer = setTimeout(() => {
          closeModal();
        }, 500);
      } else {
        capturedKey.set(null);
        registrationFailedCombo.set(formatHotkeyDisplay(combo));
      }
    });
  };

  const handleKeyUp = (event: KeyEvent) => {
    if (props.actionId === null || recordingSuccess()) return;
    ctrl.set(event.modifiers.control);
    alt.set(event.modifiers.alt);
    shift.set(event.modifiers.shift);
    superKey.set(event.modifiers.platform);
  };

  return (
    <Dialog
      testID="hotkey-selector-modal"
      open={props.actionId !== null}
      size="md"
      title={t("comp.hotkey-selector-modal.title")}
      description={
        props.actionId !== null ? t(`settings.hotkeys.action.${props.actionId}`) : undefined
      }
      closeOnEscape={!recordingSuccess()}
      closeOnBackdropPress={!recordingSuccess()}
      onOpen={() => {
        resetCaptureState();
        captureRef?.focus();
      }}
      onOpenChange={(event) => {
        if (!event.open && !recordingSuccess()) {
          closeModal();
        }
      }}
      footer={
        <Button
          testID="hotkey-selector-cancel"
          variant="secondary"
          label={t("shared.modals.cancel")}
          disabled={recordingSuccess() || capturedKey() !== null}
          onPress={closeModal}
        />
      }
    >
      <View class="gap-4">
        <Text class="text-(length:--type-sm) text-muted-foreground">
          {t("comp.hotkey-selector-modal.description")}
        </Text>

        <View
          ref={(node) => {
            captureRef = node;
          }}
          testID="hotkey-capture-area"
          accessibilityLabel={t("comp.hotkey-selector-modal.title")}
          focusable
          captureKeys="all"
          onPress={() => captureRef?.focus()}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          class={`min-h-20 flex-row flex-wrap items-center justify-center gap-2 rounded-(--radius) border px-4 py-4 ${
            recordingSuccess()
              ? "border-success bg-success/10"
              : "border-surface-3 bg-surface-0 focus:border-primary"
          }`}
        >
          <If
            when={activeChips().length > 0}
            else={
              <Text class="text-(length:--type-base) font-medium text-muted-foreground">
                {t("comp.hotkey-selector-modal.title")}
              </Text>
            }
          >
            <Each of={activeChips()} key={(chip, idx) => `${idx}-${chip}`}>
              {(chip, idx) => (
                <View class="flex-row items-center gap-2">
                  <If when={idx() > 0}>
                    <Text class="text-(length:--type-sm) font-medium text-muted-foreground">+</Text>
                  </If>
                  <Badge
                    testID={`hotkey-capture-chip-${idx()}`}
                    tone={recordingSuccess() ? "success" : "primary"}
                    label={chip()}
                    textClass="font-mono"
                  />
                </View>
              )}
            </Each>
          </If>
        </View>

        <If when={registrationFailedCombo() !== null}>
          <Alert
            testID="hotkey-register-error"
            tone="destructive"
            description={t("toasts.hotkeyUnavailable", { shortcut: registrationFailedCombo() ?? "" })}
          />
        </If>
      </View>
    </Dialog>
  );
}
