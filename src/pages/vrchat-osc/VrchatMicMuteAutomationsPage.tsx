import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type VRChatMicMuteStateOption,
} from "../../models";
import {
  automationConfigs,
  oscServerRunning,
  setVrchatMicMute,
  updateAutomationConfig,
  vrchatMicMuted,
} from "../../services";
import {
  Alert,
  Badge,
  Button,
  Divider,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  type SelectItem,
} from "../../ui";

/** VRChat Microphone Mute Automations view with live OSC mute status, manual test controls, and sleep rules. */
export function VrchatMicMuteAutomationsPage() {
  const cfg = computed(() => automationConfigs().VRCHAT_MIC_MUTE_AUTOMATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.VRCHAT_MIC_MUTE_AUTOMATIONS;

  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("VRCHAT_MIC_MUTE_AUTOMATIONS", {
      enabled: true,
      ...patch,
    });
  };

  const micMuteItems = computed<SelectItem[]>(() => [
    { value: "NONE", title: t("vrchatMicMuteAutomations.muteOptions.NONE") },
    { value: "MUTE", title: t("vrchatMicMuteAutomations.muteOptions.MUTE") },
    { value: "UNMUTE", title: t("vrchatMicMuteAutomations.muteOptions.UNMUTE") },
  ]);

  const statusMeta = computed(() => {
    const muted = vrchatMicMuted();
    if (muted === true) {
      return {
        tone: "destructive" as const,
        icon: "mic-off" as const,
        label: t("vrchatMicMuteAutomations.status.muted"),
      };
    }
    if (muted === false) {
      return {
        tone: "success" as const,
        icon: "mic" as const,
        label: t("vrchatMicMuteAutomations.status.unmuted"),
      };
    }
    return {
      tone: "default" as const,
      icon: "question" as const,
      label: t("vrchatMicMuteAutomations.status.unknown"),
    };
  });

  return (
    <Pane
      scrollable
      testID="vrchat-mic-mute-page"
      title={t("vrchatMicMuteAutomations.title")}
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("vrchatMicMuteAutomations.description")}
      </Text>

      <If when={!oscServerRunning()}>
        <Alert
          testID="vrc-mic-osc-alert"
          tone="info"
          title={t("settings.troubleshooting.status.osc.label")}
          description={t("message-center.messages.vrcOscMissing.message")}
        />
      </If>

      <SettingCategory
        testID="vrc-mic-config-section"
        title={t("vrchatMicMuteAutomations.config.title")}
      >
        <SettingList>
          <SettingRow
            title={t("vrchatMicMuteAutomations.status.title")}
            description={t("vrchatMicMuteAutomations.status.description")}
          >
            <Badge
              testID="vrc-mic-status-badge"
              tone={statusMeta().tone}
              icon={statusMeta().icon}
              label={statusMeta().label}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("vrchatMicMuteAutomations.control.title")}
            description={t("vrchatMicMuteAutomations.control.description")}
          >
            <View class="flex-row items-center gap-2">
              <Button
                testID="vrc-mic-mute-btn"
                variant="secondary"
                size="sm"
                icon="mic-off"
                label={t("vrchatMicMuteAutomations.control.mute").replace(/\n/g, " ")}
                onPress={() => void setVrchatMicMute(true)}
              />
              <Button
                testID="vrc-mic-unmute-btn"
                variant="secondary"
                size="sm"
                icon="mic"
                label={t("vrchatMicMuteAutomations.control.unmute").replace(/\n/g, " ")}
                onPress={() => void setVrchatMicMute(false)}
              />
            </View>
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="vrc-mic-automations-section"
        title={t("vrchatMicMuteAutomations.automations.title")}
      >
        <SettingList>
          <SettingRow
            title={t("vrchatMicMuteAutomations.onSleepModeEnable.title")}
            description={t("vrchatMicMuteAutomations.onSleepModeEnable.description")}
            onResetDefault={
              cfg().onSleepModeEnable !== defaults.onSleepModeEnable
                ? () => update({ onSleepModeEnable: defaults.onSleepModeEnable })
                : undefined
            }
          >
            <Select
              testID="vrc-mic-sleep-enable"
              accessibilityLabel={t("vrchatMicMuteAutomations.onSleepModeEnable.title")}
              size="sm"
              class="w-44"
              items={micMuteItems()}
              value={cfg().onSleepModeEnable}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepModeEnable: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("vrchatMicMuteAutomations.onSleepModeDisable.title")}
            description={t("vrchatMicMuteAutomations.onSleepModeDisable.description")}
            onResetDefault={
              cfg().onSleepModeDisable !== defaults.onSleepModeDisable
                ? () => update({ onSleepModeDisable: defaults.onSleepModeDisable })
                : undefined
            }
          >
            <Select
              testID="vrc-mic-sleep-disable"
              accessibilityLabel={t("vrchatMicMuteAutomations.onSleepModeDisable.title")}
              size="sm"
              class="w-44"
              items={micMuteItems()}
              value={cfg().onSleepModeDisable}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepModeDisable: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("vrchatMicMuteAutomations.onSleepPreparation.title")}
            description={t("vrchatMicMuteAutomations.onSleepPreparation.description")}
            onResetDefault={
              cfg().onSleepPreparation !== defaults.onSleepPreparation
                ? () => update({ onSleepPreparation: defaults.onSleepPreparation })
                : undefined
            }
          >
            <Select
              testID="vrc-mic-sleep-prep"
              accessibilityLabel={t("vrchatMicMuteAutomations.onSleepPreparation.title")}
              size="sm"
              class="w-44"
              items={micMuteItems()}
              value={cfg().onSleepPreparation}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepPreparation: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
