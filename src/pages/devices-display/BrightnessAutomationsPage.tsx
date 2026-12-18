import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  BrightnessEvents,
  type BrightnessEvent,
  type BrightnessEventAutomationConfig,
  type SunBrightnessEventAutomationConfig,
} from "../../models";
import {
  activeHardwareBrightnessDriver,
  appSettings,
  automationConfigs,
  autoSunriseTime,
  autoSunsetTime,
  brightnessAdvancedMode,
  cctBounds,
  cctEnabled,
  cctSoftwareMode,
  cctTransitioning,
  cctTransitionTarget,
  cctValue,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  hardwareBrightnessTransitioning,
  hardwareBrightnessTransitionTarget,
  isBrightnessTransitionActive,
  isCctTransitionActive,
  setAdvancedBrightnessMode,
  setCct,
  setHardwareBrightness,
  setSimpleBrightness,
  setSoftwareBrightness,
  simpleBrightness,
  simpleBrightnessTransitioning,
  simpleBrightnessTransitionTarget,
  softwareBrightness,
  softwareBrightnessTransitioning,
  softwareBrightnessTransitionTarget,
  triggerBrightnessCctAutomation,
  updateAppSettings,
  updateAutomationConfig,
  updateSunriseSunsetTimes,
} from "../../services";
import {
  Badge,
  BrightnessSlider,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ColorTempSlider,
  Divider,
  Field,
  Icon,
  NumberInput,
  Pane,
  SectionHeader,
  SegmentedControl,
  SettingRow,
  Switch,
  TimeInput,
  type IconName,
} from "../../ui";

const EVENT_ICONS: Record<BrightnessEvent, IconName> = {
  SLEEP_MODE_ENABLE: "moon",
  SLEEP_MODE_DISABLE: "sun",
  SLEEP_PREPARATION: "bed",
  AT_SUNSET: "sunset",
  AT_SUNRISE: "sunrise",
  HMD_CONNECT: "glasses",
};

interface BrightnessEventCardProps {
  event: BrightnessEvent;
}

function BrightnessEventCard(props: BrightnessEventCardProps) {
  const config = computed<BrightnessEventAutomationConfig>(
    () => automationConfigs().BRIGHTNESS_AUTOMATIONS[props.event]
  );
  const advanced = computed(() => brightnessAdvancedMode());
  const hwBounds = computed(() => hardwareBrightnessBounds());
  const isSun = computed(() => config().type === "SUN");
  const sunConfig = computed<SunBrightnessEventAutomationConfig | null>(() => {
    const cfg = config();
    return cfg.type === "SUN" ? cfg : null;
  });
  const isTransitioning = computed(
    () => isBrightnessTransitionActive(props.event) || isCctTransitionActive(props.event)
  );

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

  const transitionSeconds = computed(() => Math.round(config().transitionTime / 1000));

  return (
    <Card testID={`brightness-event-card-${props.event}`}>
      <CardHeader>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1 flex-row items-center gap-2">
            <Icon
              name={EVENT_ICONS[props.event]}
              size={18}
              tone={config().enabled ? "primary" : "muted-foreground"}
            />
            <CardTitle>{t(`brightness-automations.${props.event}.title`)}</CardTitle>
            <If when={isTransitioning()}>
              <Badge size="sm" tone="info" icon="activity" label="Transitioning" />
            </If>
          </View>
          <View class="flex-row items-center gap-2">
            <Button
              testID={`brightness-event-apply-${props.event}`}
              variant="outline"
              size="sm"
              icon="play"
              disabled={!config().changeBrightness && !config().changeColorTemperature}
              label="Apply"
              onPress={() => {
                void triggerBrightnessCctAutomation(
                  props.event,
                  { ...config(), enabled: true },
                  { logging: false }
                );
              }}
            />
            <Button
              testID={`brightness-event-reset-${props.event}`}
              variant="ghost"
              size="sm"
              icon="rotate-ccw"
              label={t("shared.common.resetToDefault")}
              onPress={resetEvent}
            />
            <Switch
              testID={`brightness-event-enable-${props.event}`}
              checked={config().enabled}
              accessibilityLabel={t(`brightness-automations.${props.event}.title`)}
              onChange={(e) => patchEvent({ enabled: e.checked })}
            />
          </View>
        </View>
      </CardHeader>

      <CardContent class={config().enabled ? "" : "opacity-60"}>
        {/* Brightness Target */}
        <SettingRow
          compact
          title={t("brightness-automations.changeBrightness.title")}
          description={t("brightness-automations.changeBrightness.description")}
          icon="sun"
          disabled={!config().enabled}
          bottom={
            <If when={config().changeBrightness}>
              <View class="gap-3 pt-1">
                <If
                  when={advanced()}
                  else={
                    <View class="gap-1.5">
                      <BrightnessSlider
                        testID={`brightness-event-simple-slider-${props.event}`}
                        label={t("brightness-automations.brightness.title")}
                        value={config().brightness}
                        min={5}
                        max={100}
                        step={1}
                        mode="simple"
                        disabled={!config().enabled}
                        onChange={(v) => patchEvent({ brightness: Math.round(v) })}
                      />
                      <View class="flex-row justify-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="copy"
                          disabled={!config().enabled}
                          label="Copy current"
                          onPress={() =>
                            patchEvent({ brightness: Math.round(simpleBrightness()) })
                          }
                        />
                      </View>
                    </View>
                  }
                >
                  <View class="gap-2.5">
                    <BrightnessSlider
                      testID={`brightness-event-software-slider-${props.event}`}
                      label={t("brightness-automations.softwareBrightness.title")}
                      value={config().softwareBrightness}
                      min={5}
                      max={100}
                      step={1}
                      mode="software"
                      disabled={!config().enabled}
                      onChange={(v) => patchEvent({ softwareBrightness: Math.round(v) })}
                    />
                    <BrightnessSlider
                      testID={`brightness-event-hardware-slider-${props.event}`}
                      label={t("brightness-automations.hardwareBrightness.title")}
                      value={Math.min(
                        hwBounds()[1],
                        Math.max(hwBounds()[0], config().hardwareBrightness)
                      )}
                      min={hwBounds()[0]}
                      max={hwBounds()[1]}
                      step={1}
                      mode="hardware"
                      disabled={!config().enabled}
                      onChange={(v) => patchEvent({ hardwareBrightness: Math.round(v) })}
                    />
                  </View>
                </If>
              </View>
            </If>
          }
        >
          <Switch
            testID={`brightness-event-change-brightness-${props.event}`}
            checked={config().changeBrightness}
            disabled={!config().enabled}
            accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.changeBrightness.title")}`}
            onChange={(e) => patchEvent({ changeBrightness: e.checked })}
          />
        </SettingRow>

        <Divider />

        {/* Colour Temperature Target */}
        <SettingRow
          compact
          title={t("brightness-automations.changeTemperature.title")}
          description={t("brightness-automations.changeTemperature.description")}
          icon="thermometer"
          disabled={!config().enabled}
          bottom={
            <If when={config().changeColorTemperature}>
              <View class="pt-1">
                <ColorTempSlider
                  testID={`brightness-event-cct-slider-${props.event}`}
                  label={t("brightness-automations.temperature.title")}
                  value={config().colorTemperature}
                  min={cctBounds()[0]}
                  max={cctBounds()[1]}
                  step={50}
                  disabled={!config().enabled}
                  onChange={(v) => patchEvent({ colorTemperature: Math.round(v) })}
                />
              </View>
            </If>
          }
        >
          <Switch
            testID={`brightness-event-change-cct-${props.event}`}
            checked={config().changeColorTemperature}
            disabled={!config().enabled}
            accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.changeTemperature.title")}`}
            onChange={(e) => patchEvent({ changeColorTemperature: e.checked })}
          />
        </SettingRow>

        <Divider />

        {/* Transition Toggle & Duration */}
        <SettingRow
          compact
          title={t("brightness-automations.transition.title")}
          description={t("brightness-automations.transition.description")}
          icon="clock"
          disabled={!config().enabled}
          bottom={
            <If when={config().transition}>
              <View class="flex-row flex-wrap items-center justify-between gap-3 pt-1">
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-(length:--type-xs) font-medium text-foreground">
                    {t("brightness-automations.transitionTime.title")}
                  </Text>
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {t("brightness-automations.transitionTime.description")}
                  </Text>
                </View>
                <View class="flex-row items-center gap-2">
                  <NumberInput
                    testID={`brightness-event-transition-time-${props.event}`}
                    accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.transitionTime.title")}`}
                    value={transitionSeconds()}
                    min={0}
                    max={600}
                    step={1}
                    disabled={!config().enabled}
                    onChange={(e) => {
                      const sec = e.value ?? 0;
                      patchEvent({ transitionTime: Math.max(0, Math.round(sec * 1000)) });
                    }}
                    class="w-32"
                  />
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {t("shared.time.seconds")}
                  </Text>
                </View>
              </View>
            </If>
          }
        >
          <Switch
            testID={`brightness-event-transition-${props.event}`}
            checked={config().transition}
            disabled={!config().enabled}
            accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.transition.title")}`}
            onChange={(e) => patchEvent({ transition: e.checked })}
          />
        </SettingRow>

        {/* Sun Event Options (AT_SUNSET / AT_SUNRISE) */}
        <If when={isSun() && sunConfig() !== null}>
          <Divider />
          <View class="gap-2">
            <SettingRow
              compact
              title={t("brightness-automations.onlyWhenSleepModeDisabled.title")}
              description={t("brightness-automations.onlyWhenSleepModeDisabled.description")}
              icon="moon"
              disabled={!config().enabled}
            >
              <Switch
                testID={`brightness-event-only-awake-${props.event}`}
                checked={Boolean(sunConfig()?.onlyWhenSleepDisabled)}
                disabled={!config().enabled}
                accessibilityLabel={t("brightness-automations.onlyWhenSleepModeDisabled.title")}
                onChange={(e) =>
                  patchEvent({ onlyWhenSleepDisabled: e.checked } as Partial<SunBrightnessEventAutomationConfig>)
                }
              />
            </SettingRow>

            <View class="flex-row flex-wrap items-end justify-between gap-3">
              <Field
                label={t(
                  props.event === "AT_SUNSET"
                    ? "brightness-automations.activationTime.SUNSET.title"
                    : "brightness-automations.activationTime.SUNRISE.title"
                )}
                description={t(
                  props.event === "AT_SUNSET"
                    ? "brightness-automations.activationTime.SUNSET.description"
                    : "brightness-automations.activationTime.SUNRISE.description"
                )}
              >
                <TimeInput
                  testID={`brightness-event-sun-time-${props.event}`}
                  accessibilityLabel={t(`brightness-automations.${props.event}.title`)}
                  value={sunTimeValue()}
                  disabled={!config().enabled || Boolean(sunConfig()?.autoUpdateTime)}
                  onChange={(e) =>
                    patchEvent({
                      activationTime: e.value,
                    } as Partial<SunBrightnessEventAutomationConfig>)
                  }
                />
              </Field>

              <View class="flex-row items-center gap-2">
                <Switch
                  testID={`brightness-event-auto-sun-${props.event}`}
                  label="Auto"
                  checked={Boolean(sunConfig()?.autoUpdateTime)}
                  disabled={!config().enabled}
                  onChange={(e) => {
                    patchEvent({
                      autoUpdateTime: e.checked,
                    } as Partial<SunBrightnessEventAutomationConfig>);
                    if (e.checked) {
                      void updateSunriseSunsetTimes();
                    }
                  }}
                />
                <Button
                  variant="outline"
                  size="sm"
                  icon="refresh"
                  disabled={!config().enabled}
                  label={t("shared.modals.refresh")}
                  onPress={() => {
                    void updateSunriseSunsetTimes();
                  }}
                />
              </View>
            </View>
          </View>
        </If>
      </CardContent>
    </Card>
  );
}

/** Brightness & Colour Temperature Automations page with Simple/Advanced mode and live manual preview. */
export function BrightnessAutomationsPage() {
  const mode = computed<"simple" | "advanced">(() =>
    brightnessAdvancedMode() ? "advanced" : "simple"
  );
  const hwDriver = computed(() => activeHardwareBrightnessDriver());
  const hwBounds = computed(() => hardwareBrightnessBounds());

  return (
    <Pane scrollable testID="brightness-automations-page">
      <SectionHeader
        title={t("brightness-automations.title")}
        description={t("brightness-automations.description")}
        icon="sun"
        badge={
          <Badge
            testID="brightness-mode-badge"
            size="sm"
            tone={brightnessAdvancedMode() ? "primary" : "secondary"}
            label={
              brightnessAdvancedMode()
                ? t("brightness-automations.mode.advanced")
                : t("brightness-automations.mode.simple")
            }
          />
        }
        actions={
          <SegmentedControl<"simple" | "advanced">
            testID="brightness-mode-toggle"
            value={mode()}
            onChange={(e) => {
              void setAdvancedBrightnessMode(e.value === "advanced");
            }}
            options={[
              {
                value: "simple",
                label: t("brightness-automations.mode.simple"),
                icon: "sun",
              },
              {
                value: "advanced",
                label: t("brightness-automations.mode.advanced"),
                icon: "sliders",
              },
            ]}
          />
        }
      />

      {/* Live Manual Brightness & CCT Preview Card */}
      <Card testID="brightness-live-preview-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="gap-0.5">
              <CardTitle>{t("comp.brightness-control-modal.brightness")}</CardTitle>
              <CardDescription>
                {hwDriver()
                  ? `Hardware driver: ${hwDriver()!.name}`
                  : t("brightness-automations.modeInfoModal.unsupported")}
              </CardDescription>
            </View>
            <Switch
              testID="brightness-cct-software-mode-switch"
              size="sm"
              label="Software CCT"
              checked={appSettings().cctSoftwareMode}
              onChange={(e) => updateAppSettings({ cctSoftwareMode: e.checked })}
            />
          </View>
        </CardHeader>
        <CardContent>
          <If
            when={brightnessAdvancedMode()}
            else={
              <BrightnessSlider
                testID="brightness-live-simple-slider"
                label={t("comp.brightness-control-modal.brightness")}
                value={simpleBrightness()}
                min={0}
                max={100}
                step={1}
                mode="simple"
                transitioning={simpleBrightnessTransitioning()}
                transitionTarget={simpleBrightnessTransitionTarget() ?? undefined}
                onChange={(v) => {
                  void setSimpleBrightness(v);
                }}
              />
            }
          >
            <View class="gap-3" testID="brightness-live-advanced-sliders">
              <BrightnessSlider
                testID="brightness-live-software-slider"
                label={t("comp.brightness-control-modal.softwareBrightness")}
                value={softwareBrightness()}
                min={0}
                max={100}
                step={1}
                mode="software"
                transitioning={softwareBrightnessTransitioning()}
                transitionTarget={softwareBrightnessTransitionTarget() ?? undefined}
                onChange={(v) => {
                  void setSoftwareBrightness(v);
                }}
              />
              <BrightnessSlider
                testID="brightness-live-hardware-slider"
                label={t("comp.brightness-control-modal.hardwareBrightness")}
                value={hardwareBrightness()}
                min={hwBounds()[0]}
                max={hwBounds()[1]}
                step={1}
                mode="hardware"
                disabled={!hardwareBrightnessAvailable()}
                transitioning={hardwareBrightnessTransitioning()}
                transitionTarget={hardwareBrightnessTransitionTarget() ?? undefined}
                onChange={(v) => {
                  void setHardwareBrightness(v);
                }}
              />
            </View>
          </If>

          <Divider />

          <ColorTempSlider
            testID="brightness-live-cct-slider"
            label={t("comp.cct-control-modal.colorTemperature")}
            value={cctValue()}
            min={cctBounds()[0]}
            max={cctBounds()[1]}
            step={50}
            disabled={!cctEnabled() && !cctSoftwareMode()}
            transitioning={cctTransitioning()}
            transitionTarget={cctTransitionTarget() ?? undefined}
            onChange={(v) => {
              void setCct(v);
            }}
          />
        </CardContent>
      </Card>

      {/* Automation Event Cards */}
      <View class="gap-3">
        <View class="flex-row items-center gap-2">
          <Icon name="sliders" size={16} tone="primary" />
          <Text role="header" class="text-(length:--type-base) font-semibold text-foreground">
            {t("brightness-automations.events")}
          </Text>
        </View>
        <Each of={BrightnessEvents} key={(ev) => ev}>
          {(ev) => <BrightnessEventCard event={ev()} />}
        </Each>
      </View>
    </Pane>
  );
}
