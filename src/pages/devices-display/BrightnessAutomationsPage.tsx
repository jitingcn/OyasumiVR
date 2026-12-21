import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  BrightnessEvents,
  type BrightnessEvent,
  type BrightnessEventAutomationConfig,
  type SunBrightnessEventAutomationConfig,
} from "../../models";
import {
  activeHmdId,
  automationConfigs,
  autoSunriseTime,
  autoSunsetTime,
  brightnessAdvancedMode,
  cctBounds,
  determineHmdConnectAutomations,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  isBrightnessTransitionActive,
  isCctTransitionActive,
  openvrDevices,
  setAdvancedBrightnessMode,
  simpleBrightness,
  sleepMode,
  softwareBrightness,
  updateAutomationConfig,
  updateSunriseSunsetTimes,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import { getCSSColorForCCT } from "../../utils/cct-utils";
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  ColorTempSlider,
  Dialog,
  DurationInput,
  Icon,
  IconButton,
  Pane,
  SegmentedControl,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Spinner,
  Switch,
  Tabs,
  TimeInput,
  Tooltip,
  controlMotion,
  focusRing,
  type IconName,
} from "../../ui";
import { sliderNumber, stripHtmlTags } from "./shared";

const EVENT_ICONS: Record<BrightnessEvent, IconName> = {
  SLEEP_MODE_ENABLE: "sleep",
  SLEEP_MODE_DISABLE: "sleep-off",
  SLEEP_PREPARATION: "bed",
  AT_SUNSET: "twilight",
  AT_SUNRISE: "twilight",
  HMD_CONNECT: "headset",
};

const DEMO_HARDWARE_MIN = 50;

function isEventConfigModified(
  current: BrightnessEventAutomationConfig,
  def: BrightnessEventAutomationConfig
): boolean {
  if (
    current.enabled !== def.enabled ||
    current.changeBrightness !== def.changeBrightness ||
    current.changeColorTemperature !== def.changeColorTemperature ||
    current.brightness !== def.brightness ||
    current.softwareBrightness !== def.softwareBrightness ||
    current.hardwareBrightness !== def.hardwareBrightness ||
    current.transition !== def.transition ||
    current.transitionTime !== def.transitionTime ||
    current.colorTemperature !== def.colorTemperature
  ) {
    return true;
  }
  if (current.type === "SUN" && def.type === "SUN") {
    return (
      current.onlyWhenSleepDisabled !== def.onlyWhenSleepDisabled ||
      current.autoUpdateTime !== def.autoUpdateTime
    );
  }
  return false;
}

interface BrightnessModeInfoModalProps {
  open: boolean;
  initialMode: "simple" | "advanced";
  onClose: () => void;
}

function BrightnessModeInfoModal(props: BrightnessModeInfoModalProps) {
  const ui = surfaceUi();
  const tab = signal<"simple" | "advanced">(props.initialMode);
  const simpleDemo = signal(100);
  const advancedHwDemo = signal(100);
  const advancedSwDemo = signal(100);
  const previewHardware = signal(true);

  const connectedHmdId = computed<string | null>(() => {
    const hmd = openvrDevices().find((d) => d.index === 0 && d.class === "HMD" && d.isConnected);
    return hmd ? activeHmdId() : null;
  });

  const support = computed<"SUPPORTED" | "UNSUPPORTED" | "NO_HEADSET">(() => {
    if (hardwareBrightnessAvailable()) return "SUPPORTED";
    return connectedHmdId() ? "UNSUPPORTED" : "NO_HEADSET";
  });

  const hasHardware = computed(() =>
    support() === "SUPPORTED" ? true : previewHardware()
  );

  const demoHardware = computed<number | null>(() => {
    if (!hasHardware()) return null;
    if (tab() === "advanced") return advancedHwDemo();
    return Math.max(simpleDemo(), DEMO_HARDWARE_MIN);
  });

  const demoSoftware = computed<number>(() => {
    if (tab() === "advanced") return advancedSwDemo();
    if (!hasHardware()) return simpleDemo();
    if (simpleDemo() >= DEMO_HARDWARE_MIN) return 100;
    return (simpleDemo() / DEMO_HARDWARE_MIN) * 100;
  });

  const modeExplanation = computed(() => {
    const hw = hasHardware();
    if (tab() === "simple") {
      return stripHtmlTags(
        t(
          hw
            ? "brightness-automations.modeInfoModal.simple"
            : "brightness-automations.modeInfoModal.simpleNoHardware"
        )
      );
    }
    return stripHtmlTags(
      t(
        hw
          ? "brightness-automations.modeInfoModal.advanced"
          : "brightness-automations.modeInfoModal.advancedNoHardware"
      )
    );
  });

  const handleOpen = () => {
    tab.set(props.initialMode);
    simpleDemo.set(100);
    advancedHwDemo.set(100);
    advancedSwDemo.set(100);
    previewHardware.set(support() !== "UNSUPPORTED");
  };

  return (
    <Dialog
      testID="brightness-mode-info-modal"
      open={props.open}
      size="lg"
      title={t("brightness-automations.modeInfoModal.title")}
      showCloseButton
      closeLabel={t("shared.modals.close")}
      onOpen={handleOpen}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      footer={
        <Button
          testID="brightness-mode-info-close"
          variant="primary"
          label={t("shared.modals.ok")}
          onPress={props.onClose}
        />
      }
    >
      <View class="gap-4">
        <Tabs
          testID="brightness-mode-info-tabs"
          fullWidth
          value={tab()}
          onChange={(event) => tab.set(event.value)}
          options={[
            {
              value: "simple",
              label: t("brightness-automations.mode.simple"),
            },
            {
              value: "advanced",
              label: t("brightness-automations.mode.advanced"),
            },
          ]}
        />

        {/* Interactive Simple / Advanced Demo Stage */}
        <View
          testID="brightness-mode-info-stage"
          class="flex-row flex-wrap items-center gap-5 rounded-(--radius) bg-surface-1 p-4"
        >
          <View class="min-w-48 flex-1 gap-3">
            <If
              when={tab() === "simple"}
              else={
                <View class="gap-3">
                  <View class={`gap-1 ${demoHardware() === null ? "opacity-45" : ""}`}>
                    <View class="flex-row items-center justify-between">
                      <Text class="text-(length:--type-xs) font-medium text-foreground">
                        {t("brightness-automations.modeInfoModal.hardware")}
                      </Text>
                      <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                        {`${Math.round(advancedHwDemo())}%`}
                      </Text>
                    </View>
                    <Slider
                      testID="brightness-mode-info-hw-slider"
                      min={DEMO_HARDWARE_MIN}
                      max={100}
                      step={1}
                      tone="overlay-active"
                      disabled={demoHardware() === null}
                      value={advancedHwDemo()}
                      accessibilityLabel={t("brightness-automations.modeInfoModal.hardware")}
                      onChange={(e) => advancedHwDemo.set(Math.round(sliderNumber(e.value)))}
                    />
                  </View>

                  <View class="gap-1">
                    <View class="flex-row items-center justify-between">
                      <Text class="text-(length:--type-xs) font-medium text-foreground">
                        {t("brightness-automations.modeInfoModal.software")}
                      </Text>
                      <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                        {`${Math.round(advancedSwDemo())}%`}
                      </Text>
                    </View>
                    <Slider
                      testID="brightness-mode-info-sw-slider"
                      min={0}
                      max={100}
                      step={1}
                      value={advancedSwDemo()}
                      accessibilityLabel={t("brightness-automations.modeInfoModal.software")}
                      onChange={(e) => advancedSwDemo.set(Math.round(sliderNumber(e.value)))}
                    />
                  </View>
                </View>
              }
            >
              <View class="gap-1.5">
                <Slider
                  testID="brightness-mode-info-simple-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={simpleDemo()}
                  accessibilityLabel={t("brightness-automations.modeInfoModal.brightness")}
                  onChange={(e) => simpleDemo.set(Math.round(sliderNumber(e.value)))}
                />
                <Text class="text-center font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                  {`${t("brightness-automations.modeInfoModal.brightness")} ${Math.round(simpleDemo())}%`}
                </Text>
              </View>
            </If>
          </View>

          <View class="min-w-52 flex-1 gap-2.5">
            {/* Hardware Part Preview */}
            <View
              class={`gap-1.5 rounded-(--radius) bg-surface-0 p-3 border border-surface-3 ${
                demoHardware() === null ? "opacity-45" : ""
              }`}
            >
              <View class="flex-row items-center justify-between gap-2">
                <View class="flex-row items-center gap-2">
                  <Icon name="monitor" size={16} tone="overlay-active" />
                  <Text class="text-(length:--type-sm) font-medium text-foreground">
                    {t("brightness-automations.modeInfoModal.hardware")}
                  </Text>
                </View>
                <If when={demoHardware() !== null}>
                  <Text
                    testID="brightness-mode-info-hw-readout"
                    class="font-mono text-(length:--type-xs) tabular-nums text-foreground"
                  >
                    {`${Math.round(demoHardware()!)}%`}
                  </Text>
                </If>
              </View>
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("brightness-automations.modeInfoModal.hardwareDescription")}
              </Text>
              <View class="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                <View
                  class="h-full rounded-full bg-overlay-active"
                  style={{ width: `${demoHardware() ?? 0}%` }}
                />
              </View>
            </View>

            {/* Software Part Preview */}
            <View class="gap-1.5 rounded-(--radius) bg-surface-0 p-3 border border-surface-3">
              <View class="flex-row items-center justify-between gap-2">
                <View class="flex-row items-center gap-2">
                  <Icon name="image" size={16} tone="primary" />
                  <Text class="text-(length:--type-sm) font-medium text-foreground">
                    {t("brightness-automations.modeInfoModal.software")}
                  </Text>
                </View>
                <Text
                  testID="brightness-mode-info-sw-readout"
                  class="font-mono text-(length:--type-xs) tabular-nums text-foreground"
                >
                  {`${Math.round(demoSoftware())}%`}
                </Text>
              </View>
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("brightness-automations.modeInfoModal.softwareDescription")}
              </Text>
              <View class="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
                <View
                  class="h-full rounded-full bg-primary"
                  style={{ width: `${Math.round(demoSoftware())}%` }}
                />
              </View>
            </View>
          </View>
        </View>

        <Text class="text-(length:--type-sm) text-foreground">{modeExplanation()}</Text>

        <If when={support() === "UNSUPPORTED"}>
          <Alert
            testID="brightness-mode-info-unsupported"
            tone="info"
            description={t("brightness-automations.modeInfoModal.unsupported")}
            action={
              <Button
                testID="brightness-mode-info-try-headset-btn"
                variant="secondary"
                size="sm"
                label={t("brightness-automations.modeInfoModal.tryOnHeadset")}
                onPress={() => {
                  const id = connectedHmdId();
                  props.onClose();
                  if (id) ui.navigate("deviceDetail", id);
                }}
              />
            }
          />
        </If>

        <If when={support() !== "SUPPORTED"}>
          <SettingList>
            <SettingRow
              compact
              title={t(
                support() === "UNSUPPORTED"
                  ? "brightness-automations.modeInfoModal.previewHardware"
                  : "brightness-automations.modeInfoModal.demoHardware"
              )}
              description={
                support() === "UNSUPPORTED"
                  ? undefined
                  : t("brightness-automations.modeInfoModal.supportedHeadsets")
              }
            >
              <Switch
                testID="brightness-mode-info-preview-hw-switch"
                checked={previewHardware()}
                accessibilityLabel={t("brightness-automations.modeInfoModal.previewHardware")}
                onChange={(e) => previewHardware.set(e.checked)}
              />
            </SettingRow>
          </SettingList>
        </If>
      </View>
    </Dialog>
  );
}

interface BrightnessEventDetailPanelProps {
  event: BrightnessEvent;
  onClose: () => void;
}

function BrightnessEventDetailPanel(props: BrightnessEventDetailPanelProps) {
  const config = computed<BrightnessEventAutomationConfig>(
    () => automationConfigs().BRIGHTNESS_AUTOMATIONS[props.event]
  );
  const defConfig = computed<BrightnessEventAutomationConfig>(
    () => AUTOMATION_CONFIGS_DEFAULT.BRIGHTNESS_AUTOMATIONS[props.event]
  );
  const advanced = computed(() => brightnessAdvancedMode());
  const hwBounds = computed(() => hardwareBrightnessBounds());
  const isSun = computed(() => config().type === "SUN");
  const sunConfig = computed<SunBrightnessEventAutomationConfig | null>(() => {
    const cfg = config();
    return cfg.type === "SUN" ? cfg : null;
  });
  const sunDefConfig = computed<SunBrightnessEventAutomationConfig | null>(() => {
    const def = defConfig();
    return def.type === "SUN" ? def : null;
  });

  const patchEvent = (patch: Partial<BrightnessEventAutomationConfig>) => {
    const current = automationConfigs().BRIGHTNESS_AUTOMATIONS[props.event];
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      [props.event]: { ...current, ...patch },
    });
  };

  const resetEvent = () => {
    const def = AUTOMATION_CONFIGS_DEFAULT.BRIGHTNESS_AUTOMATIONS[props.event];
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      [props.event]: { ...def },
    });
  };

  const sunTimeValue = computed(() => {
    const sc = sunConfig();
    if (!sc) return "07:00";
    if (sc.activationTime) return sc.activationTime;
    return props.event === "AT_SUNSET"
      ? (autoSunsetTime() ?? "19:00")
      : (autoSunriseTime() ?? "07:00");
  });

  const copyBrightnessLabel = computed(() =>
    t("brightness-automations.copyBrightness").replace(/\n/g, " ")
  );

  return (
    <Card testID="brightness-event-detail-panel" variant="elevated">
      <CardHeader>
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="min-w-0 flex-1 flex-row items-center gap-3">
            <Switch
              testID="brightness-detail-enable-switch"
              checked={config().enabled}
              accessibilityLabel={t(`brightness-automations.${props.event}.title`)}
              onChange={(event) => patchEvent({ enabled: event.checked })}
            />
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("brightness-automations.detailsTitle")}
              </Text>
              <Text role="header" class="truncate text-(length:--type-lg) font-normal text-foreground">
                {t(`brightness-automations.${props.event}.title`)}
              </Text>
            </View>
          </View>
          <View class="flex-row items-center gap-1.5 shrink-0">
            <Button
              testID={`brightness-event-reset-${props.event}`}
              variant="ghost"
              size="sm"
              icon="undo"
              label={t("shared.common.resetToDefault")}
              onPress={resetEvent}
            />
            <IconButton
              testID="brightness-detail-close-btn"
              icon="close"
              size="sm"
              variant="ghost"
              accessibilityLabel={t("shared.modals.close")}
              onPress={props.onClose}
            />
          </View>
        </View>
      </CardHeader>

      <CardContent class="gap-4">
        {/* Sun Event Activation Options */}
        <If when={isSun() && sunConfig() !== null && sunDefConfig() !== null}>
          <SettingCategory title={t("brightness-automations.activation.category")}>
            <SettingList>
              <SettingRow
                compact
                title={t(
                  props.event === "AT_SUNSET"
                    ? "brightness-automations.activationTime.SUNSET.title"
                    : "brightness-automations.activationTime.SUNRISE.title"
                )}
                description={t(
                  props.event === "AT_SUNSET"
                    ? "brightness-automations.activationTime.SUNSET.description"
                    : "brightness-automations.activationTime.SUNRISE.description"
                )}
                onResetDefault={
                  sunConfig()!.autoUpdateTime !== sunDefConfig()!.autoUpdateTime
                    ? () => {
                        patchEvent({
                          autoUpdateTime: sunDefConfig()!.autoUpdateTime,
                        } as Partial<SunBrightnessEventAutomationConfig>);
                        if (sunDefConfig()!.autoUpdateTime) {
                          void updateSunriseSunsetTimes();
                        }
                      }
                    : undefined
                }
              >
                <View class="flex-row flex-wrap items-center gap-2">
                  <View
                    class="flex-row items-center gap-1.5"
                    tooltip={
                      <Tooltip
                        placement="left"
                        label={t("brightness-automations.autoUpdateTimeTooltip")}
                      />
                    }
                  >
                    <Text class="text-(length:--type-xs) text-muted-foreground">Auto</Text>
                    <Switch
                      testID={`brightness-event-auto-sun-${props.event}`}
                      size="sm"
                      accessibilityLabel={t("brightness-automations.autoUpdateTimeTooltip")}
                      checked={Boolean(sunConfig()?.autoUpdateTime)}
                      onChange={(event) => {
                        patchEvent({
                          autoUpdateTime: event.checked,
                        } as Partial<SunBrightnessEventAutomationConfig>);
                        if (event.checked) {
                          void updateSunriseSunsetTimes();
                        }
                      }}
                    />
                  </View>
                  <TimeInput
                    testID={`brightness-event-sun-time-${props.event}`}
                    accessibilityLabel={t(`brightness-automations.${props.event}.title`)}
                    value={sunTimeValue()}
                    disabled={Boolean(sunConfig()?.autoUpdateTime)}
                    onChange={(event) =>
                      patchEvent({
                        activationTime: event.value,
                      } as Partial<SunBrightnessEventAutomationConfig>)
                    }
                  />
                  <IconButton
                    testID={`brightness-event-sun-refresh-${props.event}`}
                    icon="refresh"
                    size="sm"
                    variant="ghost"
                    accessibilityLabel={t("shared.modals.refresh")}
                    onPress={() => {
                      void updateSunriseSunsetTimes();
                    }}
                  />
                </View>
              </SettingRow>

              <SettingRow
                compact
                title={t("brightness-automations.onlyWhenSleepModeDisabled.title")}
                description={t("brightness-automations.onlyWhenSleepModeDisabled.description")}
                onResetDefault={
                  sunConfig()!.onlyWhenSleepDisabled !== sunDefConfig()!.onlyWhenSleepDisabled
                    ? () =>
                        patchEvent({
                          onlyWhenSleepDisabled: sunDefConfig()!.onlyWhenSleepDisabled,
                        } as Partial<SunBrightnessEventAutomationConfig>)
                    : undefined
                }
              >
                <Switch
                  testID={`brightness-event-only-awake-${props.event}`}
                  checked={Boolean(sunConfig()?.onlyWhenSleepDisabled)}
                  accessibilityLabel={t("brightness-automations.onlyWhenSleepModeDisabled.title")}
                  onChange={(event) =>
                    patchEvent({
                      onlyWhenSleepDisabled: event.checked,
                    } as Partial<SunBrightnessEventAutomationConfig>)
                  }
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>
        </If>

        {/* Brightness Section */}
        <SettingCategory title={t("brightness-automations.changeBrightness.category")}>
          <SettingList>
            <SettingRow
              compact
              title={t("brightness-automations.changeBrightness.title")}
              description={t("brightness-automations.changeBrightness.description")}
              onResetDefault={
                config().changeBrightness !== defConfig().changeBrightness &&
                (defConfig().changeBrightness || config().changeColorTemperature)
                  ? () => patchEvent({ changeBrightness: defConfig().changeBrightness })
                  : undefined
              }
            >
              <Switch
                testID={`brightness-event-change-brightness-${props.event}`}
                checked={config().changeBrightness}
                disabled={config().changeBrightness && !config().changeColorTemperature}
                accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.changeBrightness.title")}`}
                onChange={(event) => {
                  if (!event.checked && !config().changeColorTemperature) return;
                  patchEvent({ changeBrightness: event.checked });
                }}
              />
            </SettingRow>

            <If when={config().changeBrightness}>
              <SettingRowGroup class="mb-2">
                <If
                  when={advanced()}
                  else={
                    <SettingRow
                      compact
                      title={t("brightness-automations.brightness.title")}
                      onResetDefault={
                        config().brightness !== defConfig().brightness
                          ? () => patchEvent({ brightness: defConfig().brightness })
                          : undefined
                      }
                    >
                      <View class="flex-row items-center gap-2">
                        <IconButton
                          testID={`brightness-event-copy-simple-${props.event}`}
                          icon="copy"
                          size="sm"
                          variant="secondary"
                          accessibilityLabel={copyBrightnessLabel()}
                          tooltip={<Tooltip placement="left" label={copyBrightnessLabel()} />}
                          onPress={() =>
                            patchEvent({ brightness: Math.round(simpleBrightness()) })
                          }
                        />
                        <Slider
                          testID={`brightness-event-simple-slider-${props.event}`}
                          class="w-44"
                          min={5}
                          max={100}
                          step={1}
                          value={config().brightness}
                          accessibilityLabel={t("brightness-automations.brightness.title")}
                          onChange={(e) =>
                            patchEvent({ brightness: Math.round(sliderNumber(e.value)) })
                          }
                        />
                        <Text class="w-10 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {`${Math.round(config().brightness)}%`}
                        </Text>
                      </View>
                    </SettingRow>
                  }
                >
                  <View testID={`brightness-event-advanced-sliders-${props.event}`}>
                    <SettingRow
                      compact
                      title={t("brightness-automations.softwareBrightness.title")}
                      onResetDefault={
                        config().softwareBrightness !== defConfig().softwareBrightness
                          ? () =>
                              patchEvent({ softwareBrightness: defConfig().softwareBrightness })
                          : undefined
                      }
                    >
                      <View class="flex-row items-center gap-2">
                        <IconButton
                          testID={`brightness-event-copy-software-${props.event}`}
                          icon="copy"
                          size="sm"
                          variant="secondary"
                          accessibilityLabel={copyBrightnessLabel()}
                          tooltip={<Tooltip placement="left" label={copyBrightnessLabel()} />}
                          onPress={() =>
                            patchEvent({ softwareBrightness: Math.round(softwareBrightness()) })
                          }
                        />
                        <Slider
                          testID={`brightness-event-software-slider-${props.event}`}
                          class="w-44"
                          min={5}
                          max={100}
                          step={1}
                          value={config().softwareBrightness}
                          accessibilityLabel={t("brightness-automations.softwareBrightness.title")}
                          onChange={(e) =>
                            patchEvent({ softwareBrightness: Math.round(sliderNumber(e.value)) })
                          }
                        />
                        <Text class="w-10 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {`${Math.round(config().softwareBrightness)}%`}
                        </Text>
                      </View>
                    </SettingRow>

                    <SettingRow
                      compact
                      title={t("brightness-automations.hardwareBrightness.title")}
                      onResetDefault={
                        config().hardwareBrightness !== defConfig().hardwareBrightness
                          ? () =>
                              patchEvent({ hardwareBrightness: defConfig().hardwareBrightness })
                          : undefined
                      }
                    >
                      <View class="flex-row items-center gap-2">
                        <IconButton
                          testID={`brightness-event-copy-hardware-${props.event}`}
                          icon="copy"
                          size="sm"
                          variant="secondary"
                          accessibilityLabel={copyBrightnessLabel()}
                          tooltip={<Tooltip placement="left" label={copyBrightnessLabel()} />}
                          onPress={() =>
                            patchEvent({ hardwareBrightness: Math.round(hardwareBrightness()) })
                          }
                        />
                        <Slider
                          testID={`brightness-event-hardware-slider-${props.event}`}
                          class="w-44"
                          min={hwBounds()[0]}
                          max={hwBounds()[1]}
                          step={1}
                          tone="overlay-active"
                          value={Math.min(
                            hwBounds()[1],
                            Math.max(hwBounds()[0], config().hardwareBrightness)
                          )}
                          accessibilityLabel={t("brightness-automations.hardwareBrightness.title")}
                          onChange={(e) =>
                            patchEvent({ hardwareBrightness: Math.round(sliderNumber(e.value)) })
                          }
                        />
                        <Text class="w-10 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {`${Math.round(config().hardwareBrightness)}%`}
                        </Text>
                      </View>
                    </SettingRow>
                  </View>
                </If>
              </SettingRowGroup>
            </If>
          </SettingList>
        </SettingCategory>

        {/* Colour Temperature Section */}
        <SettingCategory title={t("brightness-automations.changeTemperature.category")}>
          <SettingList>
            <SettingRow
              compact
              title={t("brightness-automations.changeTemperature.title")}
              description={t("brightness-automations.changeTemperature.description")}
              onResetDefault={
                config().changeColorTemperature !== defConfig().changeColorTemperature &&
                (defConfig().changeColorTemperature || config().changeBrightness)
                  ? () =>
                      patchEvent({
                        changeColorTemperature: defConfig().changeColorTemperature,
                      })
                  : undefined
              }
            >
              <Switch
                testID={`brightness-event-change-cct-${props.event}`}
                checked={config().changeColorTemperature}
                disabled={config().changeColorTemperature && !config().changeBrightness}
                accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.changeTemperature.title")}`}
                onChange={(event) => {
                  if (!event.checked && !config().changeBrightness) return;
                  patchEvent({ changeColorTemperature: event.checked });
                }}
              />
            </SettingRow>

            <If when={config().changeColorTemperature}>
              <SettingRowGroup class="mb-2">
                <SettingRow
                  compact
                  title={t("brightness-automations.temperature.title")}
                  onResetDefault={
                    config().colorTemperature !== defConfig().colorTemperature
                      ? () => patchEvent({ colorTemperature: defConfig().colorTemperature })
                      : undefined
                  }
                >
                  <View class="flex-row items-center gap-2.5">
                    <View
                      class="size-4 shrink-0 rounded-full border border-surface-3"
                      style={{ backgroundColor: getCSSColorForCCT(config().colorTemperature) }} // data-color
                    />
                    <ColorTempSlider
                      testID={`brightness-event-cct-slider-${props.event}`}
                      class="w-56"
                      value={config().colorTemperature}
                      min={cctBounds()[0]}
                      max={cctBounds()[1]}
                      step={50}
                      onChange={(v) => patchEvent({ colorTemperature: Math.round(v) })}
                    />
                  </View>
                </SettingRow>
              </SettingRowGroup>
            </If>
          </SettingList>
        </SettingCategory>

        {/* Other Options (Transition) */}
        <SettingCategory title={t("brightness-automations.miscConfig")}>
          <SettingList>
            <SettingRow
              compact
              title={t("brightness-automations.transition.title")}
              description={t("brightness-automations.transition.description")}
              onResetDefault={
                config().transition !== defConfig().transition
                  ? () => patchEvent({ transition: defConfig().transition })
                  : undefined
              }
            >
              <Switch
                testID={`brightness-event-transition-${props.event}`}
                checked={config().transition}
                accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.transition.title")}`}
                onChange={(event) => patchEvent({ transition: event.checked })}
              />
            </SettingRow>

            <If when={config().transition}>
              <SettingRowGroup class="mb-2">
                <SettingRow
                  compact
                  title={t("brightness-automations.transitionTime.title")}
                  description={t("brightness-automations.transitionTime.description")}
                  onResetDefault={
                    config().transitionTime !== defConfig().transitionTime
                      ? () => patchEvent({ transitionTime: defConfig().transitionTime })
                      : undefined
                  }
                >
                  <DurationInput
                    testID={`brightness-event-transition-time-${props.event}`}
                    valueMs={config().transitionTime}
                    minMs={0}
                    maxMs={3_600_000}
                    onChange={(ms) => patchEvent({ transitionTime: ms })}
                  />
                </SettingRow>
              </SettingRowGroup>
            </If>
          </SettingList>
        </SettingCategory>
      </CardContent>
    </Card>
  );
}

/** Brightness & Colour Temperature Automations page with header mode toggle, HMD-connect indicators, live CCT/brightness pills, and detail editor. */
export function BrightnessAutomationsPage() {
  const selectedEvent = signal<BrightnessEvent | null>(null);
  const modeInfoOpen = signal(false);
  const clockTick = signal(0);

  // Refresh HMD-connect time evaluation periodically while mounted.
  effect(() => {
    const timer = setInterval(() => {
      clockTick.update((n) => n + 1);
    }, 30_000);
    cleanup(() => clearInterval(timer));
  });

  const mode = computed<"simple" | "advanced">(() =>
    brightnessAdvancedMode() ? "advanced" : "simple"
  );

  const hmdConnectIndicators = computed<Record<BrightnessEvent, "active" | "potential" | false>>(
    () => {
      void clockTick();
      void automationConfigs().BRIGHTNESS_AUTOMATIONS;
      void sleepMode();
      void autoSunriseTime();
      void autoSunsetTime();
      const sel = determineHmdConnectAutomations();
      const map: Record<BrightnessEvent, "active" | "potential" | false> = {
        AT_SUNRISE: false,
        AT_SUNSET: false,
        SLEEP_MODE_ENABLE: false,
        SLEEP_MODE_DISABLE: false,
        SLEEP_PREPARATION: false,
        HMD_CONNECT: false,
      };
      if (sel.brightnessAutomation) map[sel.brightnessAutomation] = "active";
      if (sel.cctAutomation) map[sel.cctAutomation] = "active";
      for (const potential of [
        ...sel.potentialBrightnessAutomations,
        ...sel.potentialCctAutomations,
      ]) {
        if (!map[potential]) map[potential] = "potential";
      }
      return map;
    }
  );

  const toggleEventEnabled = (ev: BrightnessEvent, enabled: boolean) => {
    const current = automationConfigs().BRIGHTNESS_AUTOMATIONS[ev];
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      [ev]: { ...current, enabled },
    });
  };

  const resetEvent = (ev: BrightnessEvent) => {
    const def = AUTOMATION_CONFIGS_DEFAULT.BRIGHTNESS_AUTOMATIONS[ev];
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      [ev]: { ...def },
    });
  };

  return (
    <Pane
      title={t("brightness-automations.title")}
      headerEnd={
        <View class="flex-row items-center gap-1.5">
          <SegmentedControl<"simple" | "advanced">
            testID="brightness-mode-toggle"
            value={mode()}
            onChange={(event) => {
              void setAdvancedBrightnessMode(event.value === "advanced");
            }}
            options={[
              {
                value: "simple",
                label: t("brightness-automations.mode.simple"),
                icon: "brightness",
              },
              {
                value: "advanced",
                label: t("brightness-automations.mode.advanced"),
                icon: "sliders",
              },
            ]}
          />
          <IconButton
            testID="brightness-mode-info-btn"
            icon="question"
            size="sm"
            variant="ghost"
            accessibilityLabel={t("brightness-automations.modeInfoModal.title")}
            onPress={() => modeInfoOpen.set(true)}
          />
        </View>
      }
      scrollable
      testID="brightness-automations-page"
    >
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("brightness-automations.description")}
      </Text>

      <SettingCategory title={t("brightness-automations.events")}>
        <SettingList testID="brightness-events-card">
          <Each of={BrightnessEvents} key={(ev) => ev}>
            {(ev) => {
              const cfg = () => automationConfigs().BRIGHTNESS_AUTOMATIONS[ev()];
              const def = () => AUTOMATION_CONFIGS_DEFAULT.BRIGHTNESS_AUTOMATIONS[ev()];
              const isSelected = () => selectedEvent() === ev();
              const isTransitioning = () =>
                isBrightnessTransitionActive(ev()) || isCctTransitionActive(ev());
              const hmdState = () => hmdConnectIndicators()[ev()];
              const modified = () => isEventConfigModified(cfg(), def());

              return (
                <SettingRow
                  testID={`brightness-event-row-${ev()}`}
                  compact
                  showIcon
                  icon={EVENT_ICONS[ev()]}
                  iconTone={cfg().enabled ? "primary" : "muted-foreground"}
                  title={t(`brightness-automations.${ev()}.title`)}
                  onResetDefault={modified() ? () => resetEvent(ev()) : undefined}
                >
                  <View class="flex-row items-center gap-2.5">
                    <If when={isTransitioning()}>
                      <Spinner size="sm" />
                    </If>

                    <If when={hmdState() !== false}>
                      <View
                        testID={`brightness-hmd-connect-${ev()}`}
                        class={hmdState() === "potential" ? "opacity-45" : ""}
                        tooltip={
                          <Tooltip
                            placement="left"
                            label={t(
                              hmdState() === "potential"
                                ? "brightness-automations.hmdConnectPotentialEventTooltip"
                                : "brightness-automations.hmdConnectEventTooltip"
                            )}
                          />
                        }
                      >
                        <Icon
                          name="headset"
                          size={15}
                          tone={hmdState() === "active" ? "primary" : "muted-foreground"}
                        />
                      </View>
                    </If>

                    {/* Enhanced summary pill with live CCT swatch and mode-distinct brightness icons */}
                    <BaseButton
                      testID={`brightness-event-edit-${ev()}`}
                      selected={isSelected()}
                      accessibilityLabel={`${t(`brightness-automations.${ev()}.title`)} ${t("brightness-automations.detailsTitle")}`}
                      onPress={() => selectedEvent.set(isSelected() ? null : ev())}
                      class={`flex-row items-center gap-2.5 rounded-(--radius) px-3 py-1.5 border ${
                        isSelected()
                          ? "bg-primary border-primary"
                          : "bg-surface-0 border-surface-3 hover:bg-surface-2"
                      } active:opacity-80 ${focusRing} ${controlMotion}`}
                    >
                      <If when={cfg().changeColorTemperature}>
                        <View class="flex-row items-center gap-1.5">
                          <View
                            class="size-2.5 shrink-0 rounded-full border border-surface-3"
                            style={{ backgroundColor: getCSSColorForCCT(cfg().colorTemperature) }} // data-color
                          />
                          <Text
                            class={`font-mono text-(length:--type-xs) tabular-nums ${
                              isSelected() ? "text-primary-foreground" : "text-foreground"
                            }`}
                          >
                            {`${Math.round(cfg().colorTemperature)}K`}
                          </Text>
                        </View>
                      </If>

                      <If when={cfg().changeBrightness}>
                        <If
                          when={brightnessAdvancedMode()}
                          else={
                            <View class="flex-row items-center gap-1">
                              <Text
                                class={`font-mono text-(length:--type-xs) tabular-nums ${
                                  isSelected() ? "text-primary-foreground" : "text-foreground"
                                }`}
                              >
                                {`${Math.round(cfg().brightness)}%`}
                              </Text>
                              <Icon
                                name="brightness"
                                size={13}
                                mono
                                tone={isSelected() ? "primary-foreground" : "muted-foreground"}
                              />
                            </View>
                          }
                        >
                          <View class="flex-row items-center gap-2">
                            <View class="flex-row items-center gap-1">
                              <Text
                                class={`font-mono text-(length:--type-xs) tabular-nums ${
                                  isSelected() ? "text-primary-foreground" : "text-foreground"
                                }`}
                              >
                                {`${Math.round(cfg().softwareBrightness)}%`}
                              </Text>
                              <Icon
                                name="image"
                                size={13}
                                mono
                                tone={isSelected() ? "primary-foreground" : "muted-foreground"}
                              />
                            </View>
                            <View class="flex-row items-center gap-1">
                              <Text
                                class={`font-mono text-(length:--type-xs) tabular-nums ${
                                  isSelected() ? "text-primary-foreground" : "text-foreground"
                                }`}
                              >
                                {`${Math.round(cfg().hardwareBrightness)}%`}
                              </Text>
                              <Icon
                                name="monitor"
                                size={13}
                                mono
                                tone={isSelected() ? "primary-foreground" : "muted-foreground"}
                              />
                            </View>
                          </View>
                        </If>
                      </If>

                      <Icon
                        name="settings"
                        size={13}
                        mono
                        tone={isSelected() ? "primary-foreground" : "muted-foreground"}
                      />
                    </BaseButton>

                    <Switch
                      testID={`brightness-event-enable-${ev()}`}
                      checked={cfg().enabled}
                      accessibilityLabel={t(`brightness-automations.${ev()}.title`)}
                      onChange={(event) => toggleEventEnabled(ev(), event.checked)}
                    />
                  </View>
                </SettingRow>
              );
            }}
          </Each>
        </SettingList>
      </SettingCategory>

      <If when={selectedEvent() !== null}>
        <BrightnessEventDetailPanel
          event={selectedEvent()!}
          onClose={() => selectedEvent.set(null)}
        />
      </If>

      <BrightnessModeInfoModal
        open={modeInfoOpen()}
        initialMode={mode()}
        onClose={() => modeInfoOpen.set(false)}
      />
    </Pane>
  );
}
