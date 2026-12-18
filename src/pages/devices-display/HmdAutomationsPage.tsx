import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type BigscreenBeyondFanControlAutomationsConfig,
  type BigscreenBeyondRgbControlAutomationsConfig,
  type DMKnownDevice,
} from "../../models";
import {
  appSettings,
  automationConfigs,
  BSB_MIN_SAFE_FAN_SPEED,
  bsbConnected,
  bsbFanSafetyActive,
  bsbFanSpeed,
  isDeviceObserved,
  knownDevices,
  navigateTo,
  setBsbFanSpeed,
  setBsbLedColor,
  updateAppSettings,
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
  Icon,
  Pane,
  SectionHeader,
  SettingRow,
  Slider,
  StatusDot,
  Switch,
} from "../../ui";
import {
  BSB_RGB_PRESETS,
  detectHmdModel,
  formatRgbLabel,
  rgbTupleToDataColor,
  sliderNumber,
  type HmdDisplayModel,
} from "./shared";

export interface HmdAutomationsPageProps {
  onOpenDevice?: (deviceId: string) => void;
}

interface SupportedHmdEntry {
  model: HmdDisplayModel;
  name: string;
  subtitle: () => string;
}

const SUPPORTED_HMDS: readonly SupportedHmdEntry[] = [
  {
    model: "VALVE_INDEX",
    name: "Valve Index",
    subtitle: () =>
      `${t("brightness-automations.changeBrightness.category")} · ${t("brightness-automations.changeTemperature.category")}`,
  },
  {
    model: "BIGSCREEN_BEYOND",
    name: "Bigscreen Beyond",
    subtitle: () =>
      `${t("hmd-automations.bigscreenBeyond.fanControl.title")} · ${t("hmd-automations.bigscreenBeyond.rgb.title")}`,
  },
  {
    model: "PSVR2",
    name: "PSVR2",
    subtitle: () =>
      `${t("brightness-automations.changeBrightness.category")} · ${t("brightness-automations.changeTemperature.category")}`,
  },
  {
    model: "STEAM_FRAME",
    name: "Steam Frame",
    subtitle: () => t("steamFrame.details.pairing"),
  },
];

type BsbTriggerKey = "onSleepEnable" | "onSleepDisable" | "onSleepPreparation";

const BSB_TRIGGERS: readonly {
  key: BsbTriggerKey;
  fanSpeedKey: "onSleepEnableFanSpeed" | "onSleepDisableFanSpeed" | "onSleepPreparationFanSpeed";
  rgbKey: "onSleepEnableRgb" | "onSleepDisableRgb" | "onSleepPreparationRgb";
  fanTitleKey: string;
  fanDescKey: string;
  rgbTitleKey: string;
  rgbDescKey: string;
}[] = [
  {
    key: "onSleepEnable",
    fanSpeedKey: "onSleepEnableFanSpeed",
    rgbKey: "onSleepEnableRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepEnable.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepEnable.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepEnable.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepEnable.description",
  },
  {
    key: "onSleepDisable",
    fanSpeedKey: "onSleepDisableFanSpeed",
    rgbKey: "onSleepDisableRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepDisable.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepDisable.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepDisable.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepDisable.description",
  },
  {
    key: "onSleepPreparation",
    fanSpeedKey: "onSleepPreparationFanSpeed",
    rgbKey: "onSleepPreparationRgb",
    fanTitleKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepPreparation.title",
    fanDescKey: "hmd-automations.bigscreenBeyond.fanControl.onSleepPreparation.description",
    rgbTitleKey: "hmd-automations.bigscreenBeyond.rgb.onSleepPreparation.title",
    rgbDescKey: "hmd-automations.bigscreenBeyond.rgb.onSleepPreparation.description",
  },
];

/** HMD-specific automations page for Bigscreen Beyond fan/RGB LEDs, safety limits, and supported HMD quick links. */
export function HmdAutomationsPage(props: HmdAutomationsPageProps) {
  const fanConfig = computed<BigscreenBeyondFanControlAutomationsConfig>(
    () => automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL
  );
  const rgbConfig = computed<BigscreenBeyondRgbControlAutomationsConfig>(
    () => automationConfigs().BIGSCREEN_BEYOND_RGB_CONTROL
  );
  const minFanSpeed = computed(() =>
    appSettings().bigscreenBeyondAllowUnsafeFanSpeed ? 0 : BSB_MIN_SAFE_FAN_SPEED
  );

  const findHmdForModel = (model: HmdDisplayModel): DMKnownDevice | undefined =>
    knownDevices().find((d) => d.deviceType === "HMD" && detectHmdModel(d) === model);

  const openHmdDetail = (model: HmdDisplayModel) => {
    const match = findHmdForModel(model);
    if (match) {
      if (props.onOpenDevice) {
        props.onOpenDevice(match.id);
      } else {
        navigateTo("deviceDetail", match.id);
      }
      return;
    }
    navigateTo("deviceManager");
  };

  return (
    <Pane scrollable testID="hmd-automations-page">
      <SectionHeader
        title={t("hmd-automations.title")}
        description={t("hmd-automations.bigscreenBeyond.description")}
        icon="glasses"
        badge={
          <Badge
            size="sm"
            tone={bsbConnected() ? "success" : "secondary"}
            icon="glasses"
            label={
              bsbConnected()
                ? `${t("hmd-automations.tabs.bigscreenBeyond")}: ${bsbFanSpeed()}%`
                : t("hmd-automations.tabs.bigscreenBeyond")
            }
          />
        }
      />

      {/* Supported HMD Quick Links */}
      <Card testID="hmd-automations-supported-hmds">
        <CardHeader>
          <CardTitle>{t("device-manager.deviceType.HMD")}</CardTitle>
          <CardDescription>
            {t("brightness-automations.modeInfoModal.supportedHeadsets")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <View class="gap-2">
            <Each of={SUPPORTED_HMDS} key={(entry) => entry.model}>
              {(entry) => {
                const knownMatch = () => findHmdForModel(entry().model);
                const connected = () => {
                  const match = knownMatch();
                  return match ? isDeviceObserved(match.id) : false;
                };

                return (
                  <View
                    testID={`hmd-quick-link-${entry().model}`}
                    class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2.5"
                  >
                    <View class="min-w-0 flex-1 flex-row items-center gap-3">
                      <Icon
                        name="glasses"
                        size={18}
                        tone={knownMatch() ? "primary" : "muted-foreground"}
                      />
                      <View class="min-w-0 flex-1 gap-0.5">
                        <View class="flex-row items-center gap-2">
                          <StatusDot
                            status={connected() ? "online" : knownMatch() ? "warning" : "offline"}
                            size="sm"
                          />
                          <Text class="text-(length:--type-sm) font-semibold text-foreground">
                            {entry().name}
                          </Text>
                        </View>
                        <Text class="text-(length:--type-xs) text-muted-foreground">
                          {entry().subtitle()}
                        </Text>
                      </View>
                    </View>
                    <Button
                      testID={`hmd-open-${entry().model}`}
                      variant={knownMatch() ? "outline" : "ghost"}
                      size="sm"
                      trailingIcon="chevron-right"
                      label={
                        knownMatch()
                          ? t("shared.modals.open")
                          : t("device-manager.title")
                      }
                      onPress={() => openHmdDetail(entry().model)}
                    />
                  </View>
                );
              }}
            </Each>
          </View>
        </CardContent>
      </Card>

      {/* Bigscreen Beyond Fan Control Automations */}
      <Card testID="hmd-automations-bsb-fan-card">
        <CardHeader>
          <View class="flex-row items-center justify-between gap-2">
            <View class="gap-0.5">
              <CardTitle>{`${t("hmd-automations.tabs.bigscreenBeyond")} - ${t("hmd-automations.bigscreenBeyond.fanControl.title")}`}</CardTitle>
              <CardDescription>{t("hmd-automations.bigscreenBeyond.description")}</CardDescription>
            </View>
            <Switch
              testID="hmd-bsb-fan-master-switch"
              checked={fanConfig().enabled}
              accessibilityLabel={t("hmd-automations.bigscreenBeyond.fanControl.title")}
              onChange={(e) =>
                updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", { enabled: e.checked })
              }
            />
          </View>
        </CardHeader>
        <CardContent class={fanConfig().enabled ? "" : "opacity-60"}>
          <If when={bsbFanSafetyActive()}>
            <Alert
              tone="warning"
              title={t("device-manager.config.beyondFanSafety.title")}
              description={t("device-manager.config.beyondFanSafety.description")}
            />
          </If>

          <Each of={BSB_TRIGGERS} key={(tr) => tr.key}>
            {(tr, idx) => {
              const enabled = () => Boolean(fanConfig()[tr().key]);
              const speed = () => fanConfig()[tr().fanSpeedKey];
              const defaultSpeed = () =>
                AUTOMATION_CONFIGS_DEFAULT.BIGSCREEN_BEYOND_FAN_CONTROL[tr().fanSpeedKey];

              return (
                <View class="gap-2">
                  <If when={idx() > 0}>
                    <Divider />
                  </If>
                  <SettingRow
                    compact
                    title={t(tr().fanTitleKey)}
                    description={t(tr().fanDescKey)}
                    icon="gauge"
                    disabled={!fanConfig().enabled}
                    bottom={
                      <View class="gap-2 pt-1">
                        <View class="flex-row items-center gap-3">
                          <View class="min-w-0 flex-1">
                            <Slider
                              testID={`hmd-bsb-fan-slider-${tr().key}`}
                              accessibilityLabel={`${t(tr().fanTitleKey)} ${t("hmd-automations.bigscreenBeyond.fanControl.title")}`}
                              value={Math.max(minFanSpeed(), speed())}
                              min={minFanSpeed()}
                              max={100}
                              step={1}
                              disabled={!fanConfig().enabled || !enabled()}
                              onChange={(e) =>
                                updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                                  [tr().fanSpeedKey]: sliderNumber(e.value),
                                })
                              }
                            />
                          </View>
                          <Text class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground">
                            {`${speed()}%`}
                          </Text>
                        </View>
                        <View class="flex-row items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            icon="play"
                            disabled={!bsbConnected()}
                            label={t("comp.osc-script-code-editor.test")}
                            onPress={() => {
                              void setBsbFanSpeed(speed());
                            }}
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            icon="rotate-ccw"
                            label={t("shared.common.resetToDefault")}
                            onPress={() =>
                              updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                                [tr().fanSpeedKey]: defaultSpeed(),
                              })
                            }
                          />
                        </View>
                      </View>
                    }
                  >
                    <Switch
                      testID={`hmd-bsb-fan-switch-${tr().key}`}
                      checked={enabled()}
                      disabled={!fanConfig().enabled}
                      accessibilityLabel={t(tr().fanTitleKey)}
                      onChange={(e) =>
                        updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
                          [tr().key]: e.checked,
                        })
                      }
                    />
                  </SettingRow>
                </View>
              );
            }}
          </Each>
        </CardContent>
      </Card>

      {/* Bigscreen Beyond RGB LED Automations */}
      <Card testID="hmd-automations-bsb-rgb-card">
        <CardHeader>
          <View class="flex-row items-center justify-between gap-2">
            <View class="gap-0.5">
              <CardTitle>{`${t("hmd-automations.tabs.bigscreenBeyond")} - ${t("hmd-automations.bigscreenBeyond.rgb.title")}`}</CardTitle>
              <CardDescription>{t("hmd-automations.bigscreenBeyond.description")}</CardDescription>
            </View>
            <Switch
              testID="hmd-bsb-rgb-master-switch"
              checked={rgbConfig().enabled}
              accessibilityLabel={t("hmd-automations.bigscreenBeyond.rgb.title")}
              onChange={(e) =>
                updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", { enabled: e.checked })
              }
            />
          </View>
        </CardHeader>
        <CardContent class={rgbConfig().enabled ? "" : "opacity-60"}>
          <Each of={BSB_TRIGGERS} key={(tr) => tr.key}>
            {(tr, idx) => {
              const enabled = () => Boolean(rgbConfig()[tr().key]);
              const ledRgb = () => rgbConfig()[tr().rgbKey];
              const defaultRgb = () =>
                AUTOMATION_CONFIGS_DEFAULT.BIGSCREEN_BEYOND_RGB_CONTROL[tr().rgbKey];

              return (
                <View class="gap-2">
                  <If when={idx() > 0}>
                    <Divider />
                  </If>
                  <SettingRow
                    compact
                    title={t(tr().rgbTitleKey)}
                    description={t(tr().rgbDescKey)}
                    icon="sparkles"
                    disabled={!rgbConfig().enabled}
                    bottom={
                      <View class="gap-2 pt-1">
                        <View class="flex-row flex-wrap items-center justify-between gap-2">
                          <View class="flex-row items-center gap-2">
                            <View
                              class="size-4 rounded-full border border-border"
                              style={{ backgroundColor: rgbTupleToDataColor(ledRgb()) }}
                            />
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {formatRgbLabel(ledRgb())}
                            </Text>
                          </View>
                          <View class="flex-row items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              icon="play"
                              disabled={!bsbConnected()}
                              label={t("comp.osc-script-code-editor.test")}
                              onPress={() => {
                                const [r, g, b] = ledRgb();
                                void setBsbLedColor([r, g, b]);
                              }}
                            />
                            <Button
                              variant="ghost"
                              size="sm"
                              icon="rotate-ccw"
                              label={t("shared.common.resetToDefault")}
                              onPress={() => {
                                const [r, g, b] = defaultRgb();
                                updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                  [tr().rgbKey]: [r, g, b],
                                });
                              }}
                            />
                          </View>
                        </View>

                        <View class="flex-row flex-wrap gap-1.5">
                          <Each of={BSB_RGB_PRESETS} key={(p) => p.id}>
                            {(preset) => (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!rgbConfig().enabled || !enabled()}
                                onPress={() => {
                                  const [r, g, b] = preset().rgb;
                                  updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                    [tr().rgbKey]: [r, g, b],
                                  });
                                }}
                              >
                                <View
                                  class="size-2.5 rounded-full border border-border"
                                  style={{ backgroundColor: rgbTupleToDataColor(preset().rgb) }}
                                />
                                <Text class="text-(length:--type-xs) text-foreground">
                                  {preset().label}
                                </Text>
                              </Button>
                            )}
                          </Each>
                        </View>

                        <View class="gap-1.5">
                          <View class="flex-row items-center gap-2">
                            <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                              R
                            </Text>
                            <View class="min-w-0 flex-1">
                              <Slider
                                accessibilityLabel={`${t(tr().rgbTitleKey)} red`}
                                value={ledRgb()[0]}
                                min={0}
                                max={255}
                                step={1}
                                tone="warning"
                                disabled={!rgbConfig().enabled || !enabled()}
                                onChange={(e) => {
                                  const [, g, b] = ledRgb();
                                  updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                    [tr().rgbKey]: [sliderNumber(e.value), g, b],
                                  });
                                }}
                              />
                            </View>
                          </View>
                          <View class="flex-row items-center gap-2">
                            <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                              G
                            </Text>
                            <View class="min-w-0 flex-1">
                              <Slider
                                accessibilityLabel={`${t(tr().rgbTitleKey)} green`}
                                value={ledRgb()[1]}
                                min={0}
                                max={255}
                                step={1}
                                tone="success"
                                disabled={!rgbConfig().enabled || !enabled()}
                                onChange={(e) => {
                                  const [r, , b] = ledRgb();
                                  updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                    [tr().rgbKey]: [r, sliderNumber(e.value), b],
                                  });
                                }}
                              />
                            </View>
                          </View>
                          <View class="flex-row items-center gap-2">
                            <Text class="w-4 font-mono text-(length:--type-xs) text-muted-foreground">
                              B
                            </Text>
                            <View class="min-w-0 flex-1">
                              <Slider
                                accessibilityLabel={`${t(tr().rgbTitleKey)} blue`}
                                value={ledRgb()[2]}
                                min={0}
                                max={255}
                                step={1}
                                tone="info"
                                disabled={!rgbConfig().enabled || !enabled()}
                                onChange={(e) => {
                                  const [r, g] = ledRgb();
                                  updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                                    [tr().rgbKey]: [r, g, sliderNumber(e.value)],
                                  });
                                }}
                              />
                            </View>
                          </View>
                        </View>
                      </View>
                    }
                  >
                    <Switch
                      testID={`hmd-bsb-rgb-switch-${tr().key}`}
                      checked={enabled()}
                      disabled={!rgbConfig().enabled}
                      accessibilityLabel={t(tr().rgbTitleKey)}
                      onChange={(e) =>
                        updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
                          [tr().key]: e.checked,
                        })
                      }
                    />
                  </SettingRow>
                </View>
              );
            }}
          </Each>
        </CardContent>
      </Card>

      {/* Bigscreen Beyond Safety Switches */}
      <Card testID="hmd-automations-safety-card">
        <CardHeader>
          <CardTitle>{t("device-manager.config.beyondFanSafety.title")}</CardTitle>
          <CardDescription>{t("shared.common.globalSetting")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("device-manager.config.beyondSafeBrightness.title")}
            description={t("device-manager.config.beyondSafeBrightness.description")}
            icon="sun"
          >
            <Switch
              testID="hmd-bsb-safe-brightness-switch"
              checked={!appSettings().bigscreenBeyondUnsafeBrightness}
              accessibilityLabel={t("device-manager.config.beyondSafeBrightness.title")}
              onChange={(e) =>
                updateAppSettings({ bigscreenBeyondUnsafeBrightness: !e.checked })
              }
            />
          </SettingRow>
          <If when={appSettings().bigscreenBeyondUnsafeBrightness}>
            <Alert
              tone="warning"
              description={t("device-manager.config.beyondSafeBrightness.warning")}
            />
          </If>

          <Divider />

          <SettingRow
            title={t("device-manager.config.beyondFanSafety.title")}
            description={t("device-manager.config.beyondFanSafety.description")}
            icon="shield"
          >
            <Switch
              testID="hmd-bsb-overdrive-fan-safety-switch"
              checked={appSettings().bigscreenBeyondBrightnessFanSafety}
              accessibilityLabel={t("device-manager.config.beyondFanSafety.title")}
              onChange={(e) =>
                updateAppSettings({ bigscreenBeyondBrightnessFanSafety: e.checked })
              }
            />
          </SettingRow>
          <If when={!appSettings().bigscreenBeyondBrightnessFanSafety}>
            <Alert
              tone="warning"
              description={t("device-manager.config.beyondFanSafety.warning")}
            />
          </If>

          <Divider />

          <SettingRow
            title={t("device-manager.config.beyondSafeFanSpeed.title")}
            description={t("device-manager.config.beyondSafeFanSpeed.description")}
            icon="alert-triangle"
          >
            <Switch
              testID="hmd-bsb-safe-fan-speed-switch"
              checked={!appSettings().bigscreenBeyondAllowUnsafeFanSpeed}
              accessibilityLabel={t("device-manager.config.beyondSafeFanSpeed.title")}
              onChange={(e) =>
                updateAppSettings({ bigscreenBeyondAllowUnsafeFanSpeed: !e.checked })
              }
            />
          </SettingRow>
          <If when={appSettings().bigscreenBeyondAllowUnsafeFanSpeed}>
            <Alert
              tone="warning"
              description={t("device-manager.config.beyondSafeFanSpeed.warning")}
            />
          </If>
        </CardContent>
      </Card>
    </Pane>
  );
}
