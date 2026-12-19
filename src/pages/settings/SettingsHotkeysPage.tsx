import { signal, Text, View } from "nsh";
import { t } from "../../i18n";
import type { HotkeyId } from "../../models";
import { getHotkeyStringForId, unregisterHotkey } from "../../services";
import {
  Button,
  Divider,
  IconButton,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
} from "../../ui";
import { formatHotkeyDisplay, HotkeySelectorModal } from "./HotkeySelectorModal";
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

interface HotkeySelectorProps {
  actionId: HotkeyId;
  binding: string | undefined;
  onSelect: () => void;
  onClear: () => void;
}

function HotkeySelector(props: HotkeySelectorProps) {
  return (
    <If
      when={Boolean(props.binding)}
      else={
        <Button
          testID={`hotkey-select-${props.actionId}`}
          variant="secondary"
          size="sm"
          label={t("comp.hotkey-selector.select")}
          onPress={props.onSelect}
        />
      }
    >
      <View class="flex-row items-center gap-0.5" testID={`hotkey-pill-${props.actionId}`}>
        <IconButton
          testID={`hotkey-clear-${props.actionId}`}
          icon="close"
          size="sm"
          variant="secondary"
          accessibilityLabel={t("shared.modals.close")}
          class="rounded-r-none"
          onPress={props.onClear}
        />
        <Button
          testID={`hotkey-select-${props.actionId}`}
          variant="secondary"
          size="sm"
          label={props.binding ? formatHotkeyDisplay(props.binding) : ""}
          class="rounded-l-none font-mono"
          onPress={props.onSelect}
        />
      </View>
    </If>
  );
}

/** Hotkey settings view with click-to-record pills and a live capture modal. */
export function SettingsHotkeysPage(_props: SettingsPageProps) {
  const recordingAction = signal<HotkeyId | null>(null);

  const handleClear = async (id: HotkeyId) => {
    await unregisterHotkey(id);
  };

  return (
    <Pane title={t("settings.hotkeys.title")} scrollable testID="settings-hotkeys-page">
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("settings.hotkeys.description")}
      </Text>

      <SettingCategory title={t("settings.hotkeys.actions")}>
        <SettingList testID="hotkeys-list-card">
          <Each of={HOTKEY_IDS} key={(id) => id}>
            {(id, index) => (
              <View>
                <If when={index() > 0}>
                  <Divider />
                </If>
                <SettingRow
                  testID={`hotkey-row-${id()}`}
                  compact
                  title={t(`settings.hotkeys.action.${id()}`)}
                  description={t("settings.hotkeys.actionDescription")}
                >
                  <HotkeySelector
                    actionId={id()}
                    binding={getHotkeyStringForId(id())}
                    onSelect={() => recordingAction.set(id())}
                    onClear={() => {
                      void handleClear(id());
                    }}
                  />
                </SettingRow>
              </View>
            )}
          </Each>
        </SettingList>
      </SettingCategory>

      <HotkeySelectorModal
        actionId={recordingAction()}
        onClose={() => recordingAction.set(null)}
      />
    </Pane>
  );
}
