import { computed, View } from "nsh";
import { t } from "../../i18n";
import type { OscScript } from "../../models";
import {
  automationConfigs,
  getOscTargetAddresses,
  oscVrchatAddress,
  updateAutomationConfig,
} from "../../services";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Pane,
  SectionHeader,
  Switch,
} from "../../ui";
import { OscScriptEditor } from "./OscScriptEditor";

type OscGeneralEventKey = "onSleepModeEnable" | "onSleepModeDisable" | "onSleepPreparation";

interface OscEventSpec {
  key: OscGeneralEventKey;
  titleKey: string;
  descriptionKey: string;
  scriptLabelKey: string;
  testIDPrefix: string;
}

const OSC_GENERAL_EVENTS: readonly OscEventSpec[] = [
  {
    key: "onSleepModeEnable",
    titleKey: "oscAutomations.general.onSleepEnable.title",
    descriptionKey: "oscAutomations.general.onSleepEnable.description",
    scriptLabelKey: "oscAutomations.general.onSleepEnable.script",
    testIDPrefix: "osc-sleep-enable",
  },
  {
    key: "onSleepModeDisable",
    titleKey: "oscAutomations.general.onSleepDisable.title",
    descriptionKey: "oscAutomations.general.onSleepDisable.description",
    scriptLabelKey: "oscAutomations.general.onSleepDisable.script",
    testIDPrefix: "osc-sleep-disable",
  },
  {
    key: "onSleepPreparation",
    titleKey: "oscAutomations.general.onSleepPreparation.title",
    descriptionKey: "oscAutomations.general.onSleepPreparation.description",
    scriptLabelKey: "oscAutomations.general.onSleepPreparation.script",
    testIDPrefix: "osc-sleep-prep",
  },
];

export function OscAutomationsPage() {
  const config = computed(() => automationConfigs().OSC_GENERAL);
  const targetCount = computed(() => {
    oscVrchatAddress();
    return getOscTargetAddresses().length;
  });

  const setScript = (key: OscGeneralEventKey, script: OscScript | undefined) => {
    updateAutomationConfig("OSC_GENERAL", { [key]: script });
  };

  return (
    <Pane scrollable testID="osc-automations-page">
      <SectionHeader
        title={t("oscAutomations.title")}
        description={t("oscAutomations.general.description")}
        icon="terminal"
        badge={
          <Badge
            testID="osc-target-badge"
            tone={targetCount() > 0 ? "success" : "default"}
            icon="radio"
            label={
              oscVrchatAddress() ??
              (targetCount() > 0 ? `${targetCount()} OSC` : t("shared.common.none"))
            }
          />
        }
        actions={
          <Switch
            testID="osc-general-enabled-switch"
            accessibilityLabel={t("oscAutomations.title")}
            checked={config().enabled}
            onChange={(e) => updateAutomationConfig("OSC_GENERAL", { enabled: e.checked })}
          />
        }
      />

      <View class={`gap-4 ${config().enabled ? "" : "opacity-60"}`}>
        <Each of={OSC_GENERAL_EVENTS} key={(spec) => spec.key}>
          {(spec) => {
            const currentScript = () => config()[spec().key];
            return (
              <Card testID={`${spec().testIDPrefix}-card`}>
                <CardHeader>
                  <View class="flex-row items-center justify-between gap-3">
                    <View class="min-w-0 flex-1 gap-0.5">
                      <CardTitle>{t(spec().titleKey)}</CardTitle>
                      <CardDescription>{t(spec().descriptionKey)}</CardDescription>
                    </View>
                    <Badge
                      tone="secondary"
                      size="sm"
                      label={t(spec().scriptLabelKey)}
                    />
                  </View>
                </CardHeader>
                <CardContent>
                  <OscScriptEditor
                    testIDPrefix={spec().testIDPrefix}
                    script={currentScript()}
                    onChange={(next) => setScript(spec().key, next)}
                  />
                </CardContent>
              </Card>
            );
          }}
        </Each>
      </View>
    </Pane>
  );
}
