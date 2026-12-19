import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type ChaperoneFadeDistanceOnSleepModeAutomationConfig,
} from "../../models";
import { automationConfigs, updateAutomationConfig } from "../../services";
import {
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
} from "../../ui";
import { sliderNumber } from "./shared";

type ChaperoneAutomationKey =
  | "CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE"
  | "CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE";

interface ChaperoneTriggerSectionProps {
  automationKey: ChaperoneAutomationKey;
  titleKey: string;
  descriptionKey: string;
  testPrefix: string;
}

function ChaperoneTriggerSection(props: ChaperoneTriggerSectionProps) {
  const config = computed<ChaperoneFadeDistanceOnSleepModeAutomationConfig>(
    () => automationConfigs()[props.automationKey]
  );
  const def = () => AUTOMATION_CONFIGS_DEFAULT[props.automationKey];

  return (
    <View testID={`${props.testPrefix}-section`}>
      <SettingRow
        title={t(props.titleKey)}
        description={t(props.descriptionKey)}
        onResetDefault={
          config().enabled !== def().enabled
            ? () => updateAutomationConfig(props.automationKey, { enabled: def().enabled })
            : undefined
        }
      >
        <Switch
          testID={`${props.testPrefix}-enable-switch`}
          checked={config().enabled}
          accessibilityLabel={t(props.titleKey)}
          onChange={(e) =>
            updateAutomationConfig(props.automationKey, { enabled: e.checked })
          }
        />
      </SettingRow>

      <SettingRowGroup class="mb-2">
        <SettingRow
          compact
          title={t("chaperone-automations.fadeDistance.title")}
          disabled={!config().enabled}
          onResetDefault={
            Math.abs(config().fadeDistance - def().fadeDistance) > 0.001
              ? () =>
                  updateAutomationConfig(props.automationKey, {
                    fadeDistance: def().fadeDistance,
                  })
              : undefined
          }
        >
          <View class="flex-row items-center gap-2.5">
            <Slider
              testID={`${props.testPrefix}-slider`}
              class="w-44"
              accessibilityLabel={`${t(props.titleKey)} ${t("chaperone-automations.fadeDistance.title")}`}
              value={config().fadeDistance}
              min={0}
              max={1.4}
              step={0.01}
              disabled={!config().enabled}
              onChange={(e) => {
                const rounded = Math.round(sliderNumber(e.value) * 100) / 100;
                updateAutomationConfig(props.automationKey, { fadeDistance: rounded });
              }}
            />
            <Text
              testID={`${props.testPrefix}-value`}
              class={`w-14 text-right font-mono text-(length:--type-xs) tabular-nums ${
                config().enabled ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {`${config().fadeDistance.toFixed(2)} m`}
            </Text>
          </View>
        </SettingRow>
      </SettingRowGroup>
    </View>
  );
}

/** SteamVR chaperone fade distance automations on sleep mode enable and disable. */
export function ChaperoneAutomationsPage() {
  return (
    <Pane title={t("chaperone-automations.title")} scrollable testID="chaperone-automations-page">
      <SettingCategory description={t("chaperone-automations.description")}>
        <SettingList>
          <ChaperoneTriggerSection
            automationKey="CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE"
            titleKey="chaperone-automations.onSleepEnable.title"
            descriptionKey="chaperone-automations.onSleepEnable.description"
            testPrefix="chaperone-sleep-enable"
          />
          <ChaperoneTriggerSection
            automationKey="CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE"
            titleKey="chaperone-automations.onSleepDisable.title"
            descriptionKey="chaperone-automations.onSleepDisable.description"
            testPrefix="chaperone-sleep-disable"
          />
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
