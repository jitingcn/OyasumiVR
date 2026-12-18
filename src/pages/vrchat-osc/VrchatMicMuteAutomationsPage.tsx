import { computed } from "nsh";
import { t } from "../../i18n";
import type { VRChatMicMuteStateOption } from "../../models";
import { automationConfigs, oscServerRunning, updateAutomationConfig } from "../../services";
import {
  Alert,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Pane,
  SectionHeader,
  Select,
  type SelectItem,
} from "../../ui";

export function VrchatMicMuteAutomationsPage() {
  const cfg = () => automationConfigs().VRCHAT_MIC_MUTE_AUTOMATIONS;
  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("VRCHAT_MIC_MUTE_AUTOMATIONS", patch);
  };

  const micMuteItems = computed<SelectItem[]>(() => [
    { value: "NONE", title: t("systemMicMuteAutomations.muteOptions.NONE") },
    { value: "MUTE", title: t("vrchatMicMuteAutomations.muteOptions.MUTE") },
    { value: "UNMUTE", title: t("vrchatMicMuteAutomations.muteOptions.UNMUTE") },
  ]);

  return (
    <Pane scrollable testID="vrchat-mic-mute-page">
      <SectionHeader
        icon="mic-off"
        title={t("vrchatMicMuteAutomations.title")}
        description={t("vrchatMicMuteAutomations.description")}
      />

      <If when={!oscServerRunning()}>
        <Alert
          testID="vrc-mic-osc-alert"
          tone="info"
          title={t("settings.troubleshooting.status.osc.label")}
          description={t("message-center.messages.vrcOscMissing.message")}
        />
      </If>

      <Card>
        <CardHeader>
          <CardTitle>{t("vrchatMicMuteAutomations.automations.title")}</CardTitle>
          <CardDescription>{t("vrchatMicMuteAutomations.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Field label={t("vrchatMicMuteAutomations.onSleepModeEnable.title")}>
            <Select
              testID="vrc-mic-sleep-enable"
              accessibilityLabel={t("vrchatMicMuteAutomations.onSleepModeEnable.title")}
              items={micMuteItems()}
              value={cfg().onSleepModeEnable}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepModeEnable: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </Field>

          <Field label={t("vrchatMicMuteAutomations.onSleepModeDisable.title")}>
            <Select
              testID="vrc-mic-sleep-disable"
              accessibilityLabel={t("vrchatMicMuteAutomations.onSleepModeDisable.title")}
              items={micMuteItems()}
              value={cfg().onSleepModeDisable}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepModeDisable: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </Field>

          <Field label={t("vrchatMicMuteAutomations.onSleepPreparation.title")}>
            <Select
              testID="vrc-mic-sleep-prep"
              accessibilityLabel={t("vrchatMicMuteAutomations.onSleepPreparation.title")}
              items={micMuteItems()}
              value={cfg().onSleepPreparation}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepPreparation: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </Field>
        </CardContent>
      </Card>
    </Pane>
  );
}
