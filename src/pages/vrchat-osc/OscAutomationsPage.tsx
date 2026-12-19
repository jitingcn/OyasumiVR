import { computed, Text } from "nsh";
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
  Divider,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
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

/** General OSC Automations view for configuring OSC scripts executed on sleep lifecycle events. */
export function OscAutomationsPage() {
  const config = computed(() => automationConfigs().OSC_GENERAL);
  const targetCount = computed(() => {
    oscVrchatAddress();
    return getOscTargetAddresses().length;
  });

  const setScript = (key: OscGeneralEventKey, script: OscScript | undefined) => {
    updateAutomationConfig("OSC_GENERAL", {
      enabled: true,
      [key]: script,
    });
  };

  return (
    <Pane
      scrollable
      testID="osc-automations-page"
      title={t("oscAutomations.title")}
      headerEnd={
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
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("oscAutomations.general.description")}
      </Text>

      <SettingCategory testID="osc-general-events-section">
        <SettingList>
          <Each of={OSC_GENERAL_EVENTS} key={(spec) => spec.key}>
            {(spec) => {
              const currentScript = () => config()[spec().key];
              const isFirst = () => spec().key === OSC_GENERAL_EVENTS[0].key;
              return (
                <>
                  <If when={!isFirst()}>
                    <Divider />
                  </If>
                  <SettingRow
                    testID={`${spec().testIDPrefix}-card`}
                    title={t(spec().titleKey)}
                    description={t(spec().descriptionKey)}
                    onResetDefault={
                      currentScript() !== undefined
                        ? () => setScript(spec().key, undefined)
                        : undefined
                    }
                    bottom={
                      <OscScriptEditor
                        testIDPrefix={spec().testIDPrefix}
                        script={currentScript()}
                        onChange={(next) => setScript(spec().key, next)}
                      />
                    }
                  >
                    <Badge
                      tone="secondary"
                      size="sm"
                      label={t(spec().scriptLabelKey)}
                    />
                  </SettingRow>
                </>
              );
            }}
          </Each>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
