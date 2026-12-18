import { signal, Text, View } from "nsh";
import { t } from "../../i18n";
import type { HotkeyId } from "../../models";
import {
  getHotkeyStringForId,
  normalizeShortcutForNsh,
  registerHotkey,
  unregisterHotkey,
} from "../../services";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Input,
  Pane,
  SectionHeader,
  SettingRow,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

const HOTKEY_IDS: readonly HotkeyId[] = [
  "HOTKEY_TOGGLE_SLEEP_MODE",
  "HOTKEY_ENABLE_SLEEP_MODE",
  "HOTKEY_DISABLE_SLEEP_MODE",
  "HOTKEY_RUN_SLEEP_PREPARATION",
  "HOTKEY_RUN_SHUTDOWN_SEQUENCE",
  "HOTKEY_TURN_OFF_CONTROLLER_DEVICES",
  "HOTKEY_TURN_OFF_TRACKER_DEVICES",
  "HOTKEY_TOGGLE_LIGHTHOUSE_DEVICES",
  "HOTKEY_TURN_ON_LIGHTHOUSE_DEVICES",
  "HOTKEY_TURN_OFF_LIGHTHOUSE_DEVICES",
];

export function SettingsHotkeysPage(_props: SettingsPageProps) {
  const drafts = signal<Record<string, string>>({});
  const errors = signal<Record<string, string | null>>({});

  const draftValue = (id: HotkeyId): string => {
    const map = drafts();
    if (Object.prototype.hasOwnProperty.call(map, id)) {
      return map[id];
    }
    return getHotkeyStringForId(id) ?? "";
  };

  const setDraft = (id: HotkeyId, value: string) => {
    drafts.update((prev) => ({ ...prev, [id]: value }));
    if (errors()[id]) {
      errors.update((prev) => ({ ...prev, [id]: null }));
    }
  };

  const handleSave = async (id: HotkeyId) => {
    const trimmed = draftValue(id).trim();
    if (!trimmed) {
      await handleClear(id);
      return;
    }
    const normalized = normalizeShortcutForNsh(trimmed);
    if (!normalized) {
      errors.update((prev) => ({ ...prev, [id]: "Enter a valid shortcut (e.g. Ctrl+Alt+S)" }));
      return;
    }
    const ok = await registerHotkey(id, trimmed);
    if (!ok) {
      errors.update((prev) => ({ ...prev, [id]: "Could not register shortcut" }));
      return;
    }
    errors.update((prev) => ({ ...prev, [id]: null }));
    drafts.update((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const handleClear = async (id: HotkeyId) => {
    await unregisterHotkey(id);
    errors.update((prev) => ({ ...prev, [id]: null }));
    drafts.update((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  return (
    <Pane scrollable testID="settings-hotkeys-page">
      <SectionHeader
        title={t("settings.hotkeys.title")}
        description={t("settings.hotkeys.description")}
        icon="keyboard"
      />

      <Card testID="hotkeys-list-card">
        <CardHeader>
          <CardTitle>{t("settings.hotkeys.actions")}</CardTitle>
          <CardDescription>{t("comp.hotkey-selector-modal.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Each of={HOTKEY_IDS} key={(id) => id}>
            {(id, index) => {
              const currentBinding = () => getHotkeyStringForId(id());
              const rowError = () => errors()[id()];
              return (
                <View testID={`hotkey-row-${id()}`}>
                  <If when={index() > 0}>
                    <Divider />
                  </If>
                  <SettingRow
                    compact
                    title={t(`settings.hotkeys.action.${id()}`)}
                    description={t("settings.hotkeys.actionDescription")}
                    icon="keyboard"
                  >
                    <Badge
                      testID={`hotkey-badge-${id()}`}
                      label={currentBinding() ?? t("shared.common.none")}
                      tone={currentBinding() ? "primary" : "secondary"}
                    />
                  </SettingRow>
                  <View class="gap-1.5 pb-3">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Input
                        testID={`hotkey-input-${id()}`}
                        size="sm"
                        placeholder="Ctrl+Shift+S"
                        accessibilityLabel={`${t(`settings.hotkeys.action.${id()}`)} shortcut`}
                        value={draftValue(id())}
                        invalid={Boolean(rowError())}
                        onChange={(event) => setDraft(id(), event.value)}
                        onSubmit={() => {
                          void handleSave(id());
                        }}
                        class="min-w-44 flex-1"
                      />
                      <Button
                        testID={`hotkey-save-${id()}`}
                        variant="primary"
                        size="sm"
                        icon="check"
                        label={t("shared.modals.save")}
                        onPress={() => {
                          void handleSave(id());
                        }}
                      />
                      <Button
                        testID={`hotkey-clear-${id()}`}
                        variant="outline"
                        size="sm"
                        icon="x"
                        label="Clear"
                        disabled={!currentBinding() && draftValue(id()).length === 0}
                        onPress={() => {
                          void handleClear(id());
                        }}
                      />
                    </View>
                    <If when={rowError() !== null && rowError() !== undefined}>
                      <Text role="alert" class="text-(length:--type-xs) text-destructive">
                        {rowError() ?? ""}
                      </Text>
                    </If>
                  </View>
                </View>
              );
            }}
          </Each>
        </CardContent>
      </Card>
    </Pane>
  );
}
