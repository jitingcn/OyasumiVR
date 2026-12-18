import { computed, Text, View } from "nsh";
import type { RouteId } from "../../contracts/routes";
import { t } from "../../i18n";
import {
  BUILT_IN_NOTIFICATION_SOUNDS,
  getBuiltInNotificationSound,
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  NumberInput,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Slider,
  StatusDot,
  Switch,
  type SelectItem,
} from "../../ui";
import { sliderNumber, stripHtml } from "./shared";

export interface NightmareDetectionPageProps {
  onNavigate?: (route: RouteId) => void;
}

const CONFIGURABLE_SOUNDS = BUILT_IN_NOTIFICATION_SOUNDS.filter((sound) => sound.userConfigurable);

/** Nightmare Detection view for Pulsoid heart-rate monitoring, threshold rules, and wake-up alarm actions. */
export function NightmareDetectionPage(props: NightmareDetectionPageProps) {
  const config = computed(() => automationConfigs().NIGHTMARE_DETECTION);
  const isPulsoidOnline = computed(() => pulsoidLoggedIn() && pulsoidConnected());
  const durationSeconds = computed(() => Math.max(1, Math.round(config().periodDuration / 1000)));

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

  const updateThreshold = (value: number) => {
    const clamped = Math.max(60, Math.min(200, Math.round(value)));
    updateAutomationConfig("NIGHTMARE_DETECTION", { heartRateThreshold: clamped });
  };

  const updateDurationSeconds = (seconds: number) => {
    const clamped = Math.max(1, Math.min(3600, Math.round(seconds)));
    updateAutomationConfig("NIGHTMARE_DETECTION", { periodDuration: clamped * 1000 });
  };

  const handleSelectSound = (value: string | null) => {
    if (!value) return;
    const match = CONFIGURABLE_SOUNDS.find((sound) => sound.id === value);
    if (!match) return;
    updateAutomationConfig("NIGHTMARE_DETECTION", {
      sound: {
        ...config().sound,
        sound: getBuiltInNotificationSound(match.id as NotificationSoundRef),
      },
    });
  };

  return (
    <Pane scrollable testID="nightmare-detection-page">
      <SectionHeader
        icon="heart"
        title={t("nightmare-detection.title")}
        description={stripHtml(t("nightmare-detection.description"))}
        actions={
          <Switch
            testID="nightmare-enabled-switch"
            accessibilityLabel={t("nightmare-detection.title")}
            checked={config().enabled}
            onChange={(e) =>
              updateAutomationConfig("NIGHTMARE_DETECTION", { enabled: e.checked })
            }
          />
        }
      />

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
          action={
            <Badge
              testID="nightmare-pulsoid-connected-badge"
              tone="success"
              icon="activity"
              label={liveBpmText()}
            />
          }
        />
      </If>

      <Card testID="nightmare-live-bpm-card" variant="elevated">
        <View class="flex-row flex-wrap items-center justify-between gap-4">
          <View class="flex-row items-center gap-3">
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
            <View class="gap-0.5">
              <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
                {t("settings.integrations.pulsoid.title")}
              </Text>
              <Text
                testID="nightmare-live-bpm-value"
                class="font-mono text-(length:--type-xl) font-semibold tabular-nums text-foreground"
              >
                {liveBpmText()}
              </Text>
            </View>
          </View>

          <Badge
            testID="nightmare-threshold-badge"
            tone="primary"
            icon="activity"
            label={`${config().heartRateThreshold} ${t("nightmare-detection.bpmThreshold.unit")}`}
          />
        </View>
      </Card>

      <Card testID="nightmare-thresholds-card">
        <CardHeader>
          <CardTitle>{t("nightmare-detection.bpmThreshold.title")}</CardTitle>
        </CardHeader>
        <CardContent class="gap-0">
          <SettingRow
            icon="activity"
            title={t("nightmare-detection.bpmThreshold.title")}
            description={t("nightmare-detection.bpmThreshold.description")}
            bottom={
              <View class="flex-row items-center gap-3 pl-7">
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
                <Text
                  testID="nightmare-bpm-readout"
                  class="w-20 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                >
                  {`${config().heartRateThreshold} ${t("nightmare-detection.bpmThreshold.unit")}`}
                </Text>
              </View>
            }
          >
            <View class="flex-row items-center gap-2">
              <NumberInput
                testID="nightmare-bpm-input"
                accessibilityLabel={t("nightmare-detection.bpmThreshold.title")}
                size="sm"
                class="w-32"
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
          </SettingRow>

          <Divider />

          <SettingRow
            icon="clock"
            title={t("nightmare-detection.duration.title")}
            description={t("nightmare-detection.duration.description")}
          >
            <View class="flex-row items-center gap-2">
              <NumberInput
                testID="nightmare-duration-input"
                accessibilityLabel={t("nightmare-detection.duration.title")}
                size="sm"
                class="w-32"
                min={1}
                max={3600}
                step={1}
                value={durationSeconds()}
                onChange={(e) => {
                  if (e.value !== null && Number.isFinite(e.value)) {
                    updateDurationSeconds(e.value);
                  }
                }}
              />
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("shared.time.seconds")}
              </Text>
            </View>
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="nightmare-automations-card">
        <CardHeader>
          <CardTitle>{t("nightmare-detection.automations.title")}</CardTitle>
          <CardDescription>{t("nightmare-detection.automations.description")}</CardDescription>
        </CardHeader>
        <CardContent class="gap-0">
          <SettingRow
            icon="moon"
            title={t("nightmare-detection.disableSleepMode.title")}
            description={t("nightmare-detection.disableSleepMode.description")}
          >
            <Switch
              testID="nightmare-disable-sleep-switch"
              accessibilityLabel={t("nightmare-detection.disableSleepMode.title")}
              checked={config().disableSleepMode}
              onChange={(e) =>
                updateAutomationConfig("NIGHTMARE_DETECTION", {
                  disableSleepMode: e.checked,
                })
              }
            />
          </SettingRow>

          <Divider />

          <SettingRow
            icon="bell-ring"
            title={t("nightmare-detection.playSound.title")}
            description={t("nightmare-detection.playSound.description")}
            bottom={
              <If when={config().sound.enabled}>
                <View class="gap-3 border-l-2 border-border pl-4 pt-1">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Select
                      testID="nightmare-sound-select"
                      accessibilityLabel={t("notification-sound.title")}
                      size="sm"
                      class="w-56"
                      items={soundItems()}
                      value={config().sound.sound.id}
                      onChange={(e) => handleSelectSound(e.value)}
                    />
                    <Button
                      testID="nightmare-test-sound-btn"
                      variant="outline"
                      size="sm"
                      icon="play"
                      label={t("runAutomations.testCommands")}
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
                          updateAutomationConfig("NIGHTMARE_DETECTION", {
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
              </If>
            }
          >
            <Switch
              testID="nightmare-sound-enabled-switch"
              accessibilityLabel={t("nightmare-detection.playSound.title")}
              checked={config().sound.enabled}
              onChange={(e) =>
                updateAutomationConfig("NIGHTMARE_DETECTION", {
                  sound: {
                    ...config().sound,
                    enabled: e.checked,
                  },
                })
              }
            />
          </SettingRow>
        </CardContent>
      </Card>
    </Pane>
  );
}
