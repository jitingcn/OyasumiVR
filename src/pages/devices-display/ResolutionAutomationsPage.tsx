import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type RenderResolutionOnSleepModeAutomationConfig,
} from "../../models";
import { automationConfigs, updateAutomationConfig } from "../../services";
import {
  NumberInput,
  Pane,
  SegmentedControl,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
} from "../../ui";
import { sliderNumber } from "./shared";

type ResolutionAutomationKey =
  | "RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE"
  | "RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE";

interface ResolutionTriggerSectionProps {
  automationKey: ResolutionAutomationKey;
  titleKey: string;
  descriptionKey: string;
  testPrefix: string;
}

function ResolutionTriggerSection(props: ResolutionTriggerSectionProps) {
  const config = computed<RenderResolutionOnSleepModeAutomationConfig>(
    () => automationConfigs()[props.automationKey]
  );
  const def = () => AUTOMATION_CONFIGS_DEFAULT[props.automationKey];
  const mode = computed<"auto" | "custom">(() =>
    config().resolution === null ? "auto" : "custom"
  );
  const customValue = computed(() => config().resolution ?? 150);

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
          title={t("resolution-automations.renderResolution.title")}
          disabled={!config().enabled}
          onResetDefault={
            config().resolution !== def().resolution
              ? () =>
                  updateAutomationConfig(props.automationKey, {
                    resolution: def().resolution,
                  })
              : undefined
          }
        >
          <View class="flex-row flex-wrap items-center justify-end gap-2.5">
            <SegmentedControl<"auto" | "custom">
              testID={`${props.testPrefix}-mode`}
              size="sm"
              value={mode()}
              onChange={(e) =>
                updateAutomationConfig(props.automationKey, {
                  resolution: e.value === "auto" ? null : customValue(),
                })
              }
              options={[
                {
                  value: "auto",
                  label: t("resolution-automations.renderResolution.auto"),
                  disabled: !config().enabled,
                },
                {
                  value: "custom",
                  label: t("resolution-automations.renderResolution.custom"),
                  disabled: !config().enabled,
                },
              ]}
            />
            <Slider
              testID={`${props.testPrefix}-slider`}
              class="w-36"
              accessibilityLabel={`${t(props.titleKey)} ${t("resolution-automations.renderResolution.title")}`}
              value={customValue()}
              min={20}
              max={500}
              step={1}
              disabled={!config().enabled || mode() === "auto"}
              onChange={(e) =>
                updateAutomationConfig(props.automationKey, {
                  resolution: Math.round(sliderNumber(e.value)),
                })
              }
            />
            <View class="flex-row items-center gap-1">
              <NumberInput
                testID={`${props.testPrefix}-input`}
                size="sm"
                class="w-20"
                min={20}
                max={500}
                step={1}
                disabled={!config().enabled || mode() === "auto"}
                accessibilityLabel={`${t(props.titleKey)} %`}
                value={customValue()}
                onChange={(e) => {
                  if (e.value === null) return;
                  const clamped = Math.max(20, Math.min(500, Math.round(e.value)));
                  updateAutomationConfig(props.automationKey, { resolution: clamped });
                }}
              />
              <Text class="text-(length:--type-xs) text-muted-foreground">%</Text>
            </View>
          </View>
        </SettingRow>
      </SettingRowGroup>
    </View>
  );
}

/** SteamVR render resolution (supersample scale) automations on sleep mode enable and disable. */
export function ResolutionAutomationsPage() {
  return (
    <Pane
      title={t("resolution-automations.title")}
      scrollable
      testID="resolution-automations-page"
    >
      <SettingCategory description={t("resolution-automations.description")}>
        <SettingList>
          <ResolutionTriggerSection
            automationKey="RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE"
            titleKey="resolution-automations.onSleepEnable.title"
            descriptionKey="resolution-automations.onSleepEnable.description"
            testPrefix="resolution-sleep-enable"
          />
          <ResolutionTriggerSection
            automationKey="RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE"
            titleKey="resolution-automations.onSleepDisable.title"
            descriptionKey="resolution-automations.onSleepDisable.description"
            testPrefix="resolution-sleep-disable"
          />
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
