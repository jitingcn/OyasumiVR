import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type RenderResolutionOnSleepModeAutomationConfig,
} from "../../models";
import {
  automationConfigs,
  openvrStatus,
  setSupersampleScale,
  updateAutomationConfig,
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
  Pane,
  SectionHeader,
  SegmentedControl,
  SettingRow,
  Slider,
  Switch,
} from "../../ui";
import { sliderNumber } from "./shared";

type ResolutionAutomationKey =
  | "RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE"
  | "RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE";

interface ResolutionCardProps {
  automationKey: ResolutionAutomationKey;
  titleKey: string;
  descriptionKey: string;
  icon: "moon" | "sun";
  testPrefix: string;
}

function ResolutionAutomationCard(props: ResolutionCardProps) {
  const applying = signal(false);
  const config = computed<RenderResolutionOnSleepModeAutomationConfig>(
    () => automationConfigs()[props.automationKey]
  );
  const mode = computed<"auto" | "custom">(() =>
    config().resolution === null ? "auto" : "custom"
  );
  const sliderValue = computed(() => config().resolution ?? 150);

  const handleTestApply = async () => {
    applying.set(true);
    try {
      const res = config().resolution;
      await setSupersampleScale(res !== null ? res / 100 : null);
    } catch {
      // SteamVR may be offline during standalone testing.
    } finally {
      applying.set(false);
    }
  };

  return (
    <Card testID={`${props.testPrefix}-card`}>
      <CardHeader>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <CardTitle>{t(props.titleKey)}</CardTitle>
            <CardDescription>{t(props.descriptionKey)}</CardDescription>
          </View>
          <Switch
            testID={`${props.testPrefix}-enable-switch`}
            checked={config().enabled}
            accessibilityLabel={t(props.titleKey)}
            onChange={(e) =>
              updateAutomationConfig(props.automationKey, { enabled: e.checked })
            }
          />
        </View>
      </CardHeader>
      <CardContent class={config().enabled ? "" : "opacity-60"}>
        <SettingRow
          compact
          title={t("resolution-automations.renderResolution.title")}
          icon={props.icon}
          disabled={!config().enabled}
          bottom={
            <View class="gap-2.5 pt-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {mode() === "auto"
                    ? t("resolution-automations.renderResolution.auto")
                    : t("resolution-automations.renderResolution.custom")}
                </Text>
                <Badge
                  testID={`${props.testPrefix}-value-badge`}
                  size="sm"
                  tone={mode() === "auto" ? "secondary" : "primary"}
                  label={
                    mode() === "auto"
                      ? t("resolution-automations.renderResolution.auto")
                      : `${Math.round(sliderValue())}%`
                  }
                />
              </View>
              <Slider
                testID={`${props.testPrefix}-slider`}
                accessibilityLabel={`${t(props.titleKey)} ${t("resolution-automations.renderResolution.title")}`}
                value={sliderValue()}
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
            </View>
          }
        >
          <SegmentedControl<"auto" | "custom">
            testID={`${props.testPrefix}-mode`}
            value={mode()}
            onChange={(e) =>
              updateAutomationConfig(props.automationKey, {
                resolution: e.value === "auto" ? null : sliderValue(),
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
        </SettingRow>

        <Divider />

        <View class="flex-row flex-wrap items-center justify-end gap-2">
          <Button
            testID={`${props.testPrefix}-reset-btn`}
            variant="ghost"
            size="sm"
            icon="rotate-ccw"
            label={t("shared.common.resetToDefault")}
            onPress={() => {
              const def = AUTOMATION_CONFIGS_DEFAULT[props.automationKey];
              updateAutomationConfig(props.automationKey, {
                enabled: def.enabled,
                resolution: def.resolution,
              });
            }}
          />
          <Button
            testID={`${props.testPrefix}-apply-btn`}
            variant="outline"
            size="sm"
            icon="play"
            loading={applying()}
            label={t("comp.osc-script-code-editor.test")}
            onPress={() => {
              void handleTestApply();
            }}
          />
        </View>
      </CardContent>
    </Card>
  );
}

/** SteamVR render resolution (supersample scale) automations on sleep mode enable and disable. */
export function ResolutionAutomationsPage() {
  return (
    <Pane scrollable testID="resolution-automations-page">
      <SectionHeader
        title={t("resolution-automations.title")}
        description={t("resolution-automations.description")}
        icon="monitor"
        badge={
          <Badge
            size="sm"
            tone={openvrStatus() === "INITIALIZED" ? "success" : "secondary"}
            label={`${t("settings.troubleshooting.status.steamvr.label")}: ${t(`settings.troubleshooting.status.steamvr.${openvrStatus()}`)}`}
          />
        }
      />

      <ResolutionAutomationCard
        automationKey="RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE"
        titleKey="resolution-automations.onSleepEnable.title"
        descriptionKey="resolution-automations.onSleepEnable.description"
        icon="moon"
        testPrefix="resolution-sleep-enable"
      />

      <ResolutionAutomationCard
        automationKey="RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE"
        titleKey="resolution-automations.onSleepDisable.title"
        descriptionKey="resolution-automations.onSleepDisable.description"
        icon="sun"
        testPrefix="resolution-sleep-disable"
      />
    </Pane>
  );
}
