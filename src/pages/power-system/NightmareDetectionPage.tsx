import { computed, Text, View } from "nsh";
import type { RouteId } from "../../contracts/routes";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  BUILT_IN_NOTIFICATION_SOUNDS,
  getBuiltInNotificationSound,
  type NightmareDetectionAutomationsConfig,
  type NotificationSoundRef,
} from "../../models";
import {
  automationConfigs,
  playSoundConfig,
  pulsoidConnected,
  pulsoidHeartRate,
  pulsoidLoggedIn,
  pulsoidUsername,
  updateAutomationConfig,
} from "../../services";
import {
  Alert,
  Badge,
  Button,
  Divider,
  IconButton,
  NumberInput,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  StatusDot,
  Switch,
  type SelectItem,
} from "../../ui";
import { deepClone } from "../../utils/object-utils";
import { sliderNumber, stripHtml } from "./shared";

export interface NightmareDetectionPageProps {
  onNavigate?: (route: RouteId) => void;
}

type DurationUnit = "SECONDS" | "MINUTES";

const CONFIGURABLE_SOUNDS = BUILT_IN_NOTIFICATION_SOUNDS.filter((sound) => sound.userConfigurable);

/** Nightmare Detection view for Pulsoid heart-rate monitoring, threshold rules, and wake-up alarm actions. */
export function NightmareDetectionPage(props: NightmareDetectionPageProps) {
  const config = computed(() => automationConfigs().NIGHTMARE_DETECTION);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.NIGHTMARE_DETECTION;
  const isPulsoidOnline = computed(() => pulsoidLoggedIn() && pulsoidConnected());

  const updateConfig = (patch: Partial<NightmareDetectionAutomationsConfig>) => {
    const nextDisable = patch.disableSleepMode ?? config().disableSleepMode;
    const nextSoundEnabled = patch.sound?.enabled ?? config().sound.enabled;
    updateAutomationConfig("NIGHTMARE_DETECTION", {
      enabled: nextDisable || nextSoundEnabled,
      ...patch,
    });
  };

  const durationUnit = computed<DurationUnit>(() => {
    const totalSeconds = Math.round(config().periodDuration / 1000);
    return totalSeconds >= 60 ? "MINUTES" : "SECONDS";
  });

  const durationValue = computed<number>(() => {
    const totalSeconds = Math.round(config().periodDuration / 1000);
    if (totalSeconds >= 60) {
      return Math.max(1, Math.min(59, Math.round(totalSeconds / 60)));
    }
    return Math.max(1, Math.min(59, totalSeconds));
  });

  const durationUnitItems = computed<SelectItem[]>(() => [
    { value: "SECONDS", title: t("shared.time.seconds") },
    { value: "MINUTES", title: t("shared.time.minutes") },
  ]);

  const soundItems = computed<SelectItem[]>(() =>
    CONFIGURABLE_SOUNDS.map((sound) => ({
      value: sound.id,
      title: sound.name,
    }))
  );

  const liveBpmText = computed(() => {
    const bpm = pulsoidHeartRate();
    const unit = t("nightmare-detection.bpmThreshold.unit");
    return bpm !== null ? `${bpm} ${unit}` : `-- ${unit}`;
  });

  const isSoundModified = computed(() => {
    const cur = config().sound;
    const def = defaults.sound;
    return cur.enabled !== def.enabled || cur.volume !== def.volume || cur.sound.id !== def.sound.id;
  });

  const updateThreshold = (value: number) => {
    const clamped = Math.max(60, Math.min(200, Math.round(value)));
    updateConfig({ heartRateThreshold: clamped });
  };

  const updateDuration = (value: number, unit: DurationUnit) => {
    const clamped = Math.max(1, Math.min(59, Math.round(value)));
    const multiplier = unit === "MINUTES" ? 60_000 : 1000;
    updateConfig({ periodDuration: clamped * multiplier });
  };

  const handleSelectSound = (value: string | null) => {
    if (!value) return;
    const match = CONFIGURABLE_SOUNDS.find((sound) => sound.id === value);
    if (!match) return;
    updateConfig({
      sound: {
        ...config().sound,
        sound: getBuiltInNotificationSound(match.id as NotificationSoundRef),
      },
    });
  };

  return (
    <Pane
      scrollable
      testID="nightmare-detection-page"
      title={t("nightmare-detection.title")}
      headerEnd={
        <View class="flex-row items-center gap-2">
          <StatusDot
            status={
              pulsoidHeartRate() !== null
                ? "success"
                : isPulsoidOnline()
                  ? "warning"
                  : "muted"
            }
            pulse={pulsoidHeartRate() !== null}
            accessibilityLabel={t("settings.integrations.pulsoid.title")}
          />
          <Badge
            testID="nightmare-live-bpm-badge"
            tone={pulsoidHeartRate() !== null ? "success" : "default"}
            icon="activity"
            label={liveBpmText()}
          />
        </View>
      }
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {stripHtml(t("nightmare-detection.description"))}
      </Text>

      <If
        when={isPulsoidOnline()}
        else={
          <Alert
            testID="nightmare-pulsoid-banner"
            tone="warning"
            icon="heart"
            title={t("settings.integrations.pulsoid.title")}
            description={stripHtml(t("settings.integrations.pulsoid.description"))}
            action={
              <Button
                testID="nightmare-integrations-link"
                variant="primary"
                size="sm"
                icon="external-link"
                label={t("settings.integrations.title")}
                onPress={() => props.onNavigate?.("settingsIntegrations")}
              />
            }
          />
        }
      >
        <Alert
          testID="nightmare-pulsoid-banner"
          tone="success"
          icon="heart"
          title={t("settings.integrations.pulsoid.title")}
          description={pulsoidUsername() ?? t("settings.integrations.pulsoid.title")}
        />
      </If>

      <SettingCategory testID="nightmare-thresholds-card">
        <SettingList>
          <SettingRow
            title={t("nightmare-detection.bpmThreshold.title")}
            description={t("nightmare-detection.bpmThreshold.description")}
            onResetDefault={
              config().heartRateThreshold !== defaults.heartRateThreshold
                ? () => updateThreshold(defaults.heartRateThreshold)
                : undefined
            }
            bottom={
              <View class="flex-row items-center gap-3">
                <View class="min-w-0 flex-1">
                  <Slider
                    testID="nightmare-bpm-slider"
                    accessibilityLabel={t("nightmare-detection.bpmThreshold.title")}
                    min={60}
                    max={200}
                    step={1}
                    value={config().heartRateThreshold}
                    onChange={(e) => updateThreshold(sliderNumber(e.value))}
                  />
                </View>
                <NumberInput
                  testID="nightmare-bpm-input"
                  accessibilityLabel={t("nightmare-detection.bpmThreshold.title")}
                  size="sm"
                  class="w-28"
                  min={60}
                  max={200}
                  step={1}
                  value={config().heartRateThreshold}
                  onChange={(e) => {
                    if (e.value !== null && Number.isFinite(e.value)) {
                      updateThreshold(e.value);
                    }
                  }}
                />
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("nightmare-detection.bpmThreshold.unit")}
                </Text>
              </View>
            }
          />

          <Divider />

          <SettingRow
            title={t("nightmare-detection.duration.title")}
            description={t("nightmare-detection.duration.description")}
            onResetDefault={
              config().periodDuration !== defaults.periodDuration
                ? () => updateConfig({ periodDuration: defaults.periodDuration })
                : undefined
            }
            bottom={
              <View class="flex-row flex-wrap items-center gap-3">
                <View class="min-w-[160px] flex-1">
                  <Slider
                    testID="nightmare-duration-slider"
                    accessibilityLabel={t("nightmare-detection.duration.title")}
                    min={1}
                    max={59}
                    step={1}
                    value={durationValue()}
                    onChange={(e) => updateDuration(sliderNumber(e.value), durationUnit())}
                  />
                </View>
                <NumberInput
                  testID="nightmare-duration-input"
                  accessibilityLabel={t("nightmare-detection.duration.title")}
                  size="sm"
                  class="w-24"
                  min={1}
                  max={59}
                  step={1}
                  value={durationValue()}
                  onChange={(e) => {
                    if (e.value !== null && Number.isFinite(e.value)) {
                      updateDuration(e.value, durationUnit());
                    }
                  }}
                />
                <Select
                  testID="nightmare-duration-unit-select"
                  accessibilityLabel={t("nightmare-detection.duration.title")}
                  size="sm"
                  class="w-32"
                  items={durationUnitItems()}
                  value={durationUnit()}
                  onChange={(e) => {
                    if (e.value === "SECONDS" || e.value === "MINUTES") {
                      updateDuration(durationValue(), e.value);
                    }
                  }}
                />
              </View>
            }
          />
        </SettingList>
      </SettingCategory>

      <SettingCategory
        testID="nightmare-automations-card"
        title={t("nightmare-detection.automations.title")}
        description={t("nightmare-detection.automations.description")}
      >
        <SettingList>
          <SettingRow
            title={t("nightmare-detection.disableSleepMode.title")}
            description={t("nightmare-detection.disableSleepMode.description")}
            onResetDefault={
              config().disableSleepMode !== defaults.disableSleepMode
                ? () => updateConfig({ disableSleepMode: defaults.disableSleepMode })
                : undefined
            }
          >
            <Switch
              testID="nightmare-disable-sleep-switch"
              accessibilityLabel={t("nightmare-detection.disableSleepMode.title")}
              checked={config().disableSleepMode}
              onChange={(e) => updateConfig({ disableSleepMode: e.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("nightmare-detection.playSound.title")}
            description={t("nightmare-detection.playSound.description")}
            onResetDefault={
              isSoundModified()
                ? () => updateConfig({ sound: deepClone(defaults.sound) })
                : undefined
            }
          >
            <Switch
              testID="nightmare-sound-enabled-switch"
              accessibilityLabel={t("nightmare-detection.playSound.title")}
              checked={config().sound.enabled}
              onChange={(e) =>
                updateConfig({
                  sound: {
                    ...config().sound,
                    enabled: e.checked,
                  },
                })
              }
            />
          </SettingRow>

          <If when={config().sound.enabled}>
            <SettingRowGroup>
              <View class="gap-3 p-4">
                <View class="flex-row flex-wrap items-center gap-2">
                  <View class="min-w-48 flex-1">
                    <Select
                      testID="nightmare-sound-select"
                      accessibilityLabel={t("notification-sound.title")}
                      size="sm"
                      items={soundItems()}
                      value={config().sound.sound.id}
                      onChange={(e) => handleSelectSound(e.value)}
                    />
                  </View>
                  <IconButton
                    testID="nightmare-test-sound-btn"
                    variant="outline"
                    size="sm"
                    icon="play"
                    accessibilityLabel={t("nightmare-detection.playSound.title")}
                    onPress={() => void playSoundConfig(config().sound)}
                  />
                </View>

                <View class="flex-row items-center gap-3">
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {t("notification-sound.volume")}
                  </Text>
                  <View class="min-w-0 flex-1">
                    <Slider
                      testID="nightmare-sound-volume-slider"
                      accessibilityLabel={t("notification-sound.volume")}
                      min={0}
                      max={100}
                      step={1}
                      value={config().sound.volume}
                      onChange={(e) =>
                        updateConfig({
                          sound: {
                            ...config().sound,
                            volume: Math.round(sliderNumber(e.value)),
                          },
                        })
                      }
                    />
                  </View>
                  <Text
                    testID="nightmare-sound-volume-value"
                    class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                  >
                    {`${config().sound.volume}%`}
                  </Text>
                </View>
              </View>
            </SettingRowGroup>
          </If>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
