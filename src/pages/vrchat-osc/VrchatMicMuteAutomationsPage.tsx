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

const MIC_MUTE_ITEMS: SelectItem[] = [
  { value: "NONE", title: "Do Not Change" },
  { value: "MUTE", title: "Mute" },
  { value: "UNMUTE", title: "Unmute" },
];

export function VrchatMicMuteAutomationsPage() {
  const cfg = () => automationConfigs().VRCHAT_MIC_MUTE_AUTOMATIONS;
  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("VRCHAT_MIC_MUTE_AUTOMATIONS", patch);
  };

  return (
    <Pane scrollable testID="vrchat-mic-mute-page">
      <SectionHeader
        icon="mic-off"
        title={t("vrchat-mic-mute-automations.title")}
        description={t("vrchat-mic-mute-automations.description")}
      />

      <If when={!oscServerRunning()}>
        <Alert
          testID="vrc-mic-osc-alert"
          tone="info"
          title="OSC"
          description={t("vrchat-mic-mute-automations.oscNotice")}
        />
      </If>

      <Card>
        <CardHeader>
          <CardTitle>{t("vrchat-mic-mute-automations.title")}</CardTitle>
          <CardDescription>{t("vrchat-mic-mute-automations.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Field label={t("shared.events.sleepModeEnabled")}>
            <Select
              testID="vrc-mic-sleep-enable"
              accessibilityLabel="VRChat microphone on sleep enable"
              items={MIC_MUTE_ITEMS}
              value={cfg().onSleepModeEnable}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepModeEnable: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </Field>

          <Field label={t("shared.events.sleepModeDisabled")}>
            <Select
              testID="vrc-mic-sleep-disable"
              accessibilityLabel="VRChat microphone on sleep disable"
              items={MIC_MUTE_ITEMS}
              value={cfg().onSleepModeDisable}
              onChange={(e) => {
                if (e.value) {
                  update({ onSleepModeDisable: e.value as VRChatMicMuteStateOption });
                }
              }}
            />
          </Field>

          <Field label={t("shared.events.sleepPreparation")}>
            <Select
              testID="vrc-mic-sleep-prep"
              accessibilityLabel="VRChat microphone on sleep preparation"
              items={MIC_MUTE_ITEMS}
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
