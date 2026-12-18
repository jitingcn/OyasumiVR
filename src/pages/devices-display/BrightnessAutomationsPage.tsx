import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  BrightnessEvents,
  type BrightnessEvent,
  type BrightnessEventAutomationConfig,
  type SunBrightnessEventAutomationConfig,
} from "../../models";
import {
  automationConfigs,
  autoSunriseTime,
  autoSunsetTime,
  brightnessAdvancedMode,
  cctBounds,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  isBrightnessTransitionActive,
  isCctTransitionActive,
  setAdvancedBrightnessMode,
  simpleBrightness,
  softwareBrightness,
  updateAutomationConfig,
  updateSunriseSunsetTimes,
} from "../../services";
import {
  Alert,
  BrightnessSlider,
  Button,
  Card,
  CardContent,
  CardHeader,
  ColorTempSlider,
  Dialog,
  IconButton,
  NumberInput,
  Pane,
  SectionHeader,
  SegmentedControl,
  SettingRow,
  Spinner,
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

function stripHtmlTags(text: string): string {
  return text.replace(/<[^>]+>/g, "");
}

function formatConfigSummary(
  cfg: BrightnessEventAutomationConfig,
  advanced: boolean,
): string {
  const parts: string[] = [];
  if (cfg.changeColorTemperature) {
    parts.push(`${cfg.colorTemperature}K`);
  }
  if (cfg.changeBrightness) {
    if (advanced) {
      parts.push(`${cfg.softwareBrightness}% / ${cfg.hardwareBrightness}%`);
    } else {
      parts.push(`${cfg.brightness}%`);
    }
  }
  return parts.join(" · ");
}

interface BrightnessModeInfoModalProps {
  open: boolean;
  initialMode: "simple" | "advanced";
  onClose: () => void;
}

function BrightnessModeInfoModal(props: BrightnessModeInfoModalProps) {
  const tab = signal<"simple" | "advanced">(props.initialMode);
  const hasHardware = computed(() => hardwareBrightnessAvailable());

  const modeExplanation = computed(() => {
    const hw = hasHardware();
    if (tab() === "simple") {
      return stripHtmlTags(
        t(
          hw
            ? "brightness-automations.modeInfoModal.simple"
            : "brightness-automations.modeInfoModal.simpleNoHardware",
        ),
      );
    }
    return stripHtmlTags(
      t(
        hw
          ? "brightness-automations.modeInfoModal.advanced"
          : "brightness-automations.modeInfoModal.advancedNoHardware",
      ),
    );
  });

  return (
    <Dialog
      testID="brightness-mode-info-modal"
      open={props.open}
      size="md"
      title={t("brightness-automations.modeInfoModal.title")}
      showCloseButton
      closeLabel={t("shared.modals.close")}
      onOpen={() => tab.set(props.initialMode)}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      footer={
        <Button
          testID="brightness-mode-info-close"
          variant="secondary"
          label={t("shared.modals.close")}
          onPress={props.onClose}
        />
      }
    >
      <View class="gap-4">
        <SegmentedControl<"simple" | "advanced">
          testID="brightness-mode-info-tabs"
          value={tab()}
          onChange={(event) => tab.set(event.value)}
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

        <Text class="text-(length:--type-sm) text-foreground">{modeExplanation()}</Text>

        <Card variant="inset" padding="sm">
          <SettingRow
            compact
            showIcon
            icon="monitor"
            title={t("brightness-automations.modeInfoModal.hardware")}
            description={t("brightness-automations.modeInfoModal.hardwareDescription")}
          />
          <SettingRow
            compact
            showIcon
            icon="sun"
            title={t("brightness-automations.modeInfoModal.software")}
            description={t("brightness-automations.modeInfoModal.softwareDescription")}
          />
        </Card>

        <Text class="text-(length:--type-xs) text-muted-foreground">
          {t("brightness-automations.modeInfoModal.supportedHeadsets")}
        </Text>

        <If when={!hasHardware()}>
          <Alert
            tone="info"
            description={t("brightness-automations.modeInfoModal.unsupported")}
          />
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
    () => automationConfigs().BRIGHTNESS_AUTOMATIONS[props.event],
  );
  const advanced = computed(() => brightnessAdvancedMode());
  const hwBounds = computed(() => hardwareBrightnessBounds());
  const isSun = computed(() => config().type === "SUN");
  const sunConfig = computed<SunBrightnessEventAutomationConfig | null>(() => {
    const cfg = config();
    return cfg.type === "SUN" ? cfg : null;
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

  const transitionSeconds = computed(() => Math.round(config().transitionTime / 1000));
  const copyBrightnessLabel = computed(() =>
    t("brightness-automations.copyBrightness").replace(/\n/g, " "),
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
        <If when={isSun() && sunConfig() !== null}>
          <View class="gap-2">
            <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
              {t("brightness-automations.activation.category")}
            </Text>
            <Card variant="inset" padding="none" class="py-1.5">
              <SettingRow
                compact
                title={t(
                  props.event === "AT_SUNSET"
                    ? "brightness-automations.activationTime.SUNSET.title"
                    : "brightness-automations.activationTime.SUNRISE.title",
                )}
                description={t(
                  props.event === "AT_SUNSET"
                    ? "brightness-automations.activationTime.SUNSET.description"
                    : "brightness-automations.activationTime.SUNRISE.description",
                )}
              >
                <View class="flex-row flex-wrap items-center gap-2">
                  <Switch
                    testID={`brightness-event-auto-sun-${props.event}`}
                    size="sm"
                    label={t("frame-limiter.selector.auto")}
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
            </Card>
          </View>
        </If>

        {/* Brightness Section */}
        <View class="gap-2">
          <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
            {t("brightness-automations.changeBrightness.category")}
          </Text>
          <Card variant="inset" padding="none" class="py-1.5">
            <SettingRow
              compact
              title={t("brightness-automations.changeBrightness.title")}
              description={t("brightness-automations.changeBrightness.description")}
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
                            onChange={(v) => patchEvent({ brightness: Math.round(v) })}
                          />
                          <View class="flex-row justify-end">
                            <Button
                              testID={`brightness-event-copy-simple-${props.event}`}
                              variant="secondary"
                              size="sm"
                              icon="copy"
                              label={copyBrightnessLabel()}
                              onPress={() =>
                                patchEvent({ brightness: Math.round(simpleBrightness()) })
                              }
                            />
                          </View>
                        </View>
                      }
                    >
                      <View class="gap-3" testID={`brightness-event-advanced-sliders-${props.event}`}>
                        <View class="gap-1.5">
                          <BrightnessSlider
                            testID={`brightness-event-software-slider-${props.event}`}
                            label={t("brightness-automations.softwareBrightness.title")}
                            value={config().softwareBrightness}
                            min={5}
                            max={100}
                            step={1}
                            mode="software"
                            onChange={(v) => patchEvent({ softwareBrightness: Math.round(v) })}
                          />
                          <View class="flex-row justify-end">
                            <Button
                              testID={`brightness-event-copy-software-${props.event}`}
                              variant="secondary"
                              size="sm"
                              icon="copy"
                              label={copyBrightnessLabel()}
                              onPress={() =>
                                patchEvent({ softwareBrightness: Math.round(softwareBrightness()) })
                              }
                            />
                          </View>
                        </View>

                        <View class="gap-1.5">
                          <BrightnessSlider
                            testID={`brightness-event-hardware-slider-${props.event}`}
                            label={t("brightness-automations.hardwareBrightness.title")}
                            value={Math.min(
                              hwBounds()[1],
                              Math.max(hwBounds()[0], config().hardwareBrightness),
                            )}
                            min={hwBounds()[0]}
                            max={hwBounds()[1]}
                            step={1}
                            mode="hardware"
                            onChange={(v) => patchEvent({ hardwareBrightness: Math.round(v) })}
                          />
                          <View class="flex-row justify-end">
                            <Button
                              testID={`brightness-event-copy-hardware-${props.event}`}
                              variant="secondary"
                              size="sm"
                              icon="copy"
                              label={copyBrightnessLabel()}
                              onPress={() =>
                                patchEvent({ hardwareBrightness: Math.round(hardwareBrightness()) })
                              }
                            />
                          </View>
                        </View>
                      </View>
                    </If>
                  </View>
                </If>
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
          </Card>
        </View>

        {/* Colour Temperature Section */}
        <View class="gap-2">
          <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
            {t("brightness-automations.changeTemperature.category")}
          </Text>
          <Card variant="inset" padding="none" class="py-1.5">
            <SettingRow
              compact
              title={t("brightness-automations.changeTemperature.title")}
              description={t("brightness-automations.changeTemperature.description")}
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
                      onChange={(v) => patchEvent({ colorTemperature: Math.round(v) })}
                    />
                  </View>
                </If>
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
          </Card>
        </View>

        {/* Other Options (Transition) */}
        <View class="gap-2">
          <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
            {t("brightness-automations.miscConfig")}
          </Text>
          <Card variant="inset" padding="none" class="py-1.5">
            <SettingRow
              compact
              title={t("brightness-automations.transition.title")}
              description={t("brightness-automations.transition.description")}
            >
              <Switch
                testID={`brightness-event-transition-${props.event}`}
                checked={config().transition}
                accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.transition.title")}`}
                onChange={(event) => patchEvent({ transition: event.checked })}
              />
            </SettingRow>

            <If when={config().transition}>
              <SettingRow
                compact
                title={t("brightness-automations.transitionTime.title")}
                description={t("brightness-automations.transitionTime.description")}
              >
                <View class="flex-row items-center gap-2">
                  <NumberInput
                    testID={`brightness-event-transition-time-${props.event}`}
                    accessibilityLabel={`${t(`brightness-automations.${props.event}.title`)} ${t("brightness-automations.transitionTime.title")}`}
                    value={transitionSeconds()}
                    min={0}
                    max={600}
                    step={1}
                    onChange={(event) => {
                      const sec = event.value ?? 0;
                      patchEvent({ transitionTime: Math.max(0, Math.round(sec * 1000)) });
                    }}
                    class="w-28"
                  />
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {t("shared.time.seconds")}
                  </Text>
                </View>
              </SettingRow>
            </If>
          </Card>
        </View>
      </CardContent>
    </Card>
  );
}

/** Brightness & Colour Temperature Automations page with header mode toggle, compact 6-event list, and detail editor. */
export function BrightnessAutomationsPage() {
  const selectedEvent = signal<BrightnessEvent | null>(null);
  const modeInfoOpen = signal(false);

  const mode = computed<"simple" | "advanced">(() =>
    brightnessAdvancedMode() ? "advanced" : "simple",
  );

  const toggleEventEnabled = (ev: BrightnessEvent, enabled: boolean) => {
    const current = automationConfigs().BRIGHTNESS_AUTOMATIONS[ev];
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      [ev]: { ...current, enabled },
    });
  };

  return (
    <Pane scrollable testID="brightness-automations-page">
      <SectionHeader
        title={t("brightness-automations.title")}
        description={t("brightness-automations.description")}
        actions={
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
                  icon: "sun",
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
      />

      {/* Compact 6-event .settings list */}
      <View class="gap-2.5">
        <Text role="header" class="text-(length:--type-base) font-medium text-foreground">
          {t("brightness-automations.events")}
        </Text>

        <Card testID="brightness-events-card" padding="none" class="py-1.5">
          <Each of={BrightnessEvents} key={(ev) => ev}>
            {(ev) => {
              const cfg = () => automationConfigs().BRIGHTNESS_AUTOMATIONS[ev()];
              const isSelected = () => selectedEvent() === ev();
              const isTransitioning = () =>
                isBrightnessTransitionActive(ev()) || isCctTransitionActive(ev());
              const summary = () => formatConfigSummary(cfg(), brightnessAdvancedMode());

              return (
                <SettingRow
                  testID={`brightness-event-row-${ev()}`}
                  compact
                  showIcon
                  icon={EVENT_ICONS[ev()]}
                  iconTone={cfg().enabled ? "primary" : "muted-foreground"}
                  title={t(`brightness-automations.${ev()}.title`)}
                >
                  <View class="flex-row items-center gap-2">
                    <If when={isTransitioning()}>
                      <Spinner size="sm" />
                    </If>
                    <Button
                      testID={`brightness-event-edit-${ev()}`}
                      variant={isSelected() ? "primary" : "secondary"}
                      size="sm"
                      trailingIcon="settings"
                      label={summary()}
                      accessibilityLabel={`${t(`brightness-automations.${ev()}.title`)} ${summary()}`}
                      onPress={() => selectedEvent.set(isSelected() ? null : ev())}
                    />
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
        </Card>
      </View>

      {/* Selected Event Detail Configuration Panel */}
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
