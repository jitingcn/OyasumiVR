import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type ChaperoneFadeDistanceOnSleepModeAutomationConfig,
} from "../../models";
import {
  automationConfigs,
  openvrStatus,
  setFadeDistance,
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
  SettingRow,
  Slider,
  Switch,
} from "../../ui";
import { sliderNumber } from "./shared";

type ChaperoneAutomationKey =
  | "CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE"
  | "CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE";

interface ChaperoneCardProps {
  automationKey: ChaperoneAutomationKey;
  titleKey: string;
  descriptionKey: string;
  icon: "moon" | "sun";
  testPrefix: string;
}

function ChaperoneAutomationCard(props: ChaperoneCardProps) {
  const applying = signal(false);
  const config = computed<ChaperoneFadeDistanceOnSleepModeAutomationConfig>(
    () => automationConfigs()[props.automationKey]
  );

  const handleTestApply = async () => {
    applying.set(true);
    try {
      await setFadeDistance(config().fadeDistance);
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
          title={t("chaperone-automations.fadeDistance.title")}
          icon={props.icon}
          disabled={!config().enabled}
          bottom={
            <View class="gap-2 pt-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  0.00 m - 1.40 m
                </Text>
                <Badge
                  testID={`${props.testPrefix}-value-badge`}
                  size="sm"
                  tone="primary"
                  label={`${config().fadeDistance.toFixed(2)} m`}
                />
              </View>
              <Slider
                testID={`${props.testPrefix}-slider`}
                accessibilityLabel={`${t(props.titleKey)} ${t("chaperone-automations.fadeDistance.title")}`}
                value={config().fadeDistance}
                min={0}
                max={1.4}
                step={0.05}
                disabled={!config().enabled}
                onChange={(e) => {
                  const rounded = Math.round(sliderNumber(e.value) * 100) / 100;
                  updateAutomationConfig(props.automationKey, { fadeDistance: rounded });
                }}
              />
            </View>
          }
        />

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
                fadeDistance: def.fadeDistance,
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

/** SteamVR chaperone fade distance automations on sleep mode enable and disable. */
export function ChaperoneAutomationsPage() {
  return (
    <Pane scrollable testID="chaperone-automations-page">
      <SectionHeader
        title={t("chaperone-automations.title")}
        description={t("chaperone-automations.description")}
        icon="shield"
        badge={
          <Badge
            size="sm"
            tone={openvrStatus() === "INITIALIZED" ? "success" : "secondary"}
            label={`${t("settings.troubleshooting.status.steamvr.label")}: ${t(`settings.troubleshooting.status.steamvr.${openvrStatus()}`)}`}
          />
        }
      />

      <ChaperoneAutomationCard
        automationKey="CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE"
        titleKey="chaperone-automations.onSleepEnable.title"
        descriptionKey="chaperone-automations.onSleepEnable.description"
        icon="moon"
        testPrefix="chaperone-sleep-enable"
      />

      <ChaperoneAutomationCard
        automationKey="CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE"
        titleKey="chaperone-automations.onSleepDisable.title"
        descriptionKey="chaperone-automations.onSleepDisable.description"
        icon="sun"
        testPrefix="chaperone-sleep-disable"
      />
    </Pane>
  );
}
