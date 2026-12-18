import { computed, signal, Text, View } from "nsh";
import type { RouteId } from "../../contracts/routes";
import { t } from "../../i18n";
import type {
  EventLogEntry,
  LighthouseDevice,
  OVRDevice,
  SleepModeStatusChangeReason,
} from "../../models";
import {
  appSettings,
  automationConfigs,
  brightnessAdvancedMode,
  cctBounds,
  cctEnabled,
  cctSoftwareMode,
  cctTransitionTarget,
  cctTransitioning,
  cctValue,
  clearEventLog,
  computeSleepPreparationAvailable,
  deviceNeedsIdentifier,
  enabledLighthouseDevices,
  getIdForLighthouseDevice,
  getIdForOpenVRDevice,
  getKnownDeviceById,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  hardwareBrightnessTransitionTarget,
  hardwareBrightnessTransitioning,
  lastSleepModeTransition,
  openvrDevices,
  prepareForSleep,
  setAdvancedBrightnessMode,
  setCct,
  setHardwareBrightness,
  setLighthousePowerStateForUser,
  setSimpleBrightness,
  setSleepMode,
  setSoftwareBrightness,
  simpleBrightness,
  simpleBrightnessTransitionTarget,
  simpleBrightnessTransitioning,
  sleepMode,
  sleepPreparationTimedOut,
  softwareBrightness,
  softwareBrightnessTransitionTarget,
  softwareBrightnessTransitioning,
  turnOffOvrDeviceForUser,
  updateAppSettings,
  visibleEventLogEntries,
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
  EmptyState,
  Icon,
  IconButton,
  Pane,
  SectionHeader,
  SegmentedControl,
  StatusDot,
  Switch,
  Tooltip,
  type BadgeTone,
  type IconName,
  type IconTone,
} from "../../ui";

export interface OverviewPageProps {
  onNavigate?: (id: RouteId, deviceId?: string) => void;
}

function stripMarkup(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
}

function formatClockTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatSleepReason(
  direction: "sleepModeEnabled" | "sleepModeDisabled",
  reason: SleepModeStatusChangeReason
): string {
  const base = `comp.event-log-entry.type.${direction}.reason`;
  switch (reason.type) {
    case "MANUAL":
      return t(`${base}.manual`);
    case "HOTKEY":
      return t(`${base}.hotkey`);
    case "MQTT":
      return t(`${base}.mqtt`);
    case "OSC_CONTROL":
      return t(`${base}.osc-control`);
    case "AUTOMATION": {
      if (reason.automation === "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE") {
        return t(`${base}.automation.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE.${reason.event}`, {
          name: reason.displayName,
        });
      }
      const key = `${base}.automation.${reason.automation}`;
      const translated = t(key);
      return translated === key ? t(`${base}.automation.unknown`) : translated;
    }
  }
}

function formatEventLogSummary(entry: EventLogEntry): {
  title: string;
  subtitle?: string;
  failureHint?: string;
} {
  const failureHint = entry.failure
    ? t(`comp.event-log-entry.failure.${entry.failure}`)
    : undefined;
  const suffix = entry.failure ? "_FAILED" : "";

  switch (entry.type) {
    case "sleepModeEnabled":
      return {
        title: t("comp.event-log-entry.type.sleepModeEnabled.title"),
        subtitle: formatSleepReason("sleepModeEnabled", entry.reason),
        failureHint,
      };
    case "sleepModeDisabled":
      return {
        title: t("comp.event-log-entry.type.sleepModeDisabled.title"),
        subtitle: formatSleepReason("sleepModeDisabled", entry.reason),
        failureHint,
      };
    case "simpleBrightnessChanged":
      return {
        title: t(
          `comp.event-log-entry.type.simpleBrightnessChanged.title.${entry.transition ? "transition" : "set"}`,
          { value: `${Math.round(entry.value)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.simpleBrightnessChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "hardwareBrightnessChanged":
      return {
        title: t(
          `comp.event-log-entry.type.hardwareBrightnessChanged.title.${entry.transition ? "transition" : "set"}`,
          { value: `${Math.round(entry.value)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.hardwareBrightnessChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "softwareBrightnessChanged":
      return {
        title: t(
          `comp.event-log-entry.type.softwareBrightnessChanged.title.${entry.transition ? "transition" : "set"}`,
          { value: `${Math.round(entry.value)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.softwareBrightnessChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "cctChanged":
      return {
        title: stripMarkup(
          t(
            `comp.event-log-entry.type.cctChanged.title.${entry.transition ? "transition" : "set"}`,
            { icon: "", temperature: Math.round(entry.value) }
          )
        ).replace(/\s+/g, " "),
        subtitle: t(`comp.event-log-entry.type.cctChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "turnedOffOpenVRDevices":
      return {
        title: t(`comp.event-log-entry.type.turnedOffOpenVRDevices.title.${entry.devices}${suffix}`),
        subtitle: t(`comp.event-log-entry.type.turnedOffOpenVRDevices.reason.${entry.reason}`, {
          threshold: entry.batteryThreshold ?? 0,
        }),
        failureHint,
      };
    case "lighthouseSetPowerState":
      return {
        title: t(
          `comp.event-log-entry.type.lighthouseSetPowerState.${entry.devices}.${entry.state}${suffix}`
        ),
        subtitle: t(`comp.event-log-entry.type.lighthouseSetPowerState.reasons.${entry.reason}`),
        failureHint,
      };
    case "shutdownSequenceStarted":
      return {
        title: t("comp.event-log-entry.type.shutdownSequenceStarted.title"),
        subtitle: t(`comp.event-log-entry.type.shutdownSequenceStarted.reason.${entry.reason}`),
        failureHint,
      };
    case "shutdownSequenceCancelled":
      return {
        title: t("comp.event-log-entry.type.shutdownSequenceCancelled.title"),
        subtitle: t(`comp.event-log-entry.type.shutdownSequenceCancelled.reason.${entry.reason}`),
        failureHint,
      };
    case "shutdownSequenceStepFailed":
      return {
        title: t(`comp.event-log-entry.type.shutdownSequenceStepFailed.title.${entry.step}_FAILED`),
        failureHint,
      };
    case "sleepDetectorEnableCancelled":
      return {
        title: t("comp.event-log-entry.type.sleepDetectorEnableCancelled.title"),
        subtitle: t("comp.event-log-entry.type.sleepDetectorEnableCancelled.subtitle"),
        failureHint,
      };
    default: {
      const genericKey = `comp.event-log-entry.type.${entry.type}.title${suffix}`;
      const fallbackKey = `comp.event-log-entry.type.${entry.type}.title`;
      const resolved = t(genericKey);
      const title = resolved !== genericKey ? resolved : t(fallbackKey);
      return {
        title: title === fallbackKey ? entry.type : stripMarkup(title),
        failureHint,
      };
    }
  }
}

function ovrDeviceIcon(deviceClass: OVRDevice["class"]): IconName {
  switch (deviceClass) {
    case "HMD":
      return "glasses";
    case "Controller":
      return "gamepad";
    default:
      return "radio";
  }
}

function ovrDeviceCategoryLabel(deviceClass: OVRDevice["class"]): string {
  switch (deviceClass) {
    case "HMD":
      return t("comp.device-list.category.HMD");
    case "Controller":
      return t("comp.device-list.category.Controller");
    case "GenericTracker":
      return t("comp.device-list.category.GenericTracker");
    default:
      return t("comp.device-list.category.other");
  }
}

function ovrDeviceDisplayName(device: OVRDevice): string {
  const known = getKnownDeviceById(getIdForOpenVRDevice(device));
  return known?.nickname ?? device.modelNumber ?? device.serialNumber ?? device.class;
}

function lighthouseDisplayName(device: LighthouseDevice): string {
  const known = getKnownDeviceById(getIdForLighthouseDevice(device));
  return known?.nickname ?? device.deviceName;
}

function lighthouseTone(state: LighthouseDevice["powerState"]): BadgeTone {
  switch (state) {
    case "on":
      return "success";
    case "booting":
      return "warning";
    case "sleep":
    case "standby":
    default:
      return "secondary";
  }
}

function batteryTone(battery: number, isCharging?: boolean): IconTone {
  if (isCharging) return "success";
  if (battery <= 20) return "destructive";
  if (battery <= 40) return "warning";
  return "foreground";
}

/** Overview dashboard showing Sleep Mode control, quick brightness/CCT sliders, connected devices, and recent event log. */
export function OverviewPage(props: OverviewPageProps) {
  const visibleLogCount = signal(15);

  const sleepPrepAvailable = computed(() =>
    computeSleepPreparationAvailable(automationConfigs())
  );

  const connectedOvrDevices = computed<OVRDevice[]>(() =>
    openvrDevices().filter(
      (device) =>
        device.isConnected &&
        (device.class === "HMD" ||
          device.class === "Controller" ||
          device.class === "GenericTracker")
    )
  );

  const activeLighthouses = computed<LighthouseDevice[]>(() => enabledLighthouseDevices());
  const totalConnectedDevices = computed(
    () => connectedOvrDevices().length + activeLighthouses().length
  );

  const shownLogEntries = computed<EventLogEntry[]>(() =>
    visibleEventLogEntries().slice(0, visibleLogCount())
  );

  const lastSleepSummary = computed(() => {
    const transition = lastSleepModeTransition();
    if (!transition) {
      return sleepMode()
        ? t("overview.sleep-mode.active")
        : t("overview.sleep-mode.inactive");
    }
    return formatSleepReason(
      transition.enabled ? "sleepModeEnabled" : "sleepModeDisabled",
      transition.reason
    );
  });

  return (
    <Pane scrollable testID="overview-page" contentClass="gap-5">
      <SectionHeader
        title={t("comp.dashboard-navbar.overview")}
        description={t("shared.logo.tagline")}
        icon="home"
      />

      {/* Hero Sleep Mode Card */}
      <Card testID="overview-sleep-card" variant="elevated" padding="lg">
        <View class="flex-row flex-wrap items-center justify-between gap-4">
          <View class="min-w-0 flex-1 gap-2">
            <View class="flex-row items-center gap-2.5">
              <View class="size-10 items-center justify-center rounded-full bg-surface-3">
                <Icon
                  name={sleepMode() ? "moon" : "sun"}
                  size={20}
                  tone={sleepMode() ? "primary" : "muted-foreground"}
                />
              </View>
              <View class="min-w-0 flex-1 gap-0.5">
                <View class="flex-row items-center gap-2">
                  <Text class="text-(length:--type-lg) font-semibold text-foreground">
                    {t("overview.sleep-mode.label")}
                  </Text>
                  <Badge
                    testID="overview-sleep-status-badge"
                    tone={sleepMode() ? "primary" : "secondary"}
                    icon={sleepMode() ? "moon" : "sun"}
                    label={
                      sleepMode()
                        ? t("overview.sleep-mode.active")
                        : t("overview.sleep-mode.inactive")
                    }
                  />
                  <StatusDot
                    status={sleepMode() ? "sleeping" : "offline"}
                    size="sm"
                    pulse={sleepMode()}
                  />
                </View>
                <Text class="text-(length:--type-sm) text-muted-foreground">
                  {lastSleepSummary()}
                </Text>
              </View>
            </View>
          </View>

          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="overview-sleep-toggle-btn"
              variant={sleepMode() ? "secondary" : "primary"}
              icon={sleepMode() ? "sun" : "moon"}
              label={
                sleepMode()
                  ? t("overview.sleep-mode.deactivate")
                  : t("overview.sleep-mode.activate")
              }
              onPress={() => setSleepMode(!sleepMode(), { type: "MANUAL" })}
            />

            <If when={!sleepMode()}>
              <Button
                testID="overview-sleep-prep-btn"
                variant="outline"
                icon="sparkles"
                loading={sleepPreparationTimedOut()}
                disabled={!sleepPrepAvailable() || sleepPreparationTimedOut()}
                tooltip={
                  !sleepPrepAvailable() ? (
                    <Tooltip label={t("overview.sleep-preparation.disabledTooltip")} />
                  ) : undefined
                }
                label={t("overview.sleep-preparation.activate")}
                onPress={() => {
                  prepareForSleep();
                }}
              />
            </If>
          </View>
        </View>
      </Card>

      {/* Quick Brightness & Colour Temperature Card */}
      <Card testID="overview-brightness-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="min-w-0 flex-1 gap-0.5">
              <CardTitle>{t("comp.brightness-control-modal.brightness")}</CardTitle>
              <CardDescription>{t("brightness-automations.description")}</CardDescription>
            </View>
            <SegmentedControl<"simple" | "advanced">
              testID="overview-brightness-mode"
              value={brightnessAdvancedMode() ? "advanced" : "simple"}
              onChange={(event) => {
                void setAdvancedBrightnessMode(event.value === "advanced");
              }}
              options={[
                { value: "simple", label: t("brightness-automations.mode.simple") },
                { value: "advanced", label: t("brightness-automations.mode.advanced") },
              ]}
            />
          </View>
        </CardHeader>

        <CardContent>
          <If
            when={!brightnessAdvancedMode()}
            else={
              <View class="gap-3">
                <BrightnessSlider
                  testID="overview-software-brightness-slider"
                  mode="software"
                  label={t("comp.brightness-control-modal.softwareBrightness")}
                  value={softwareBrightness()}
                  transitioning={softwareBrightnessTransitioning()}
                  transitionTarget={softwareBrightnessTransitionTarget() ?? undefined}
                  onChange={(value) => {
                    void setSoftwareBrightness(value, { cancelActiveTransition: true });
                  }}
                />
                <BrightnessSlider
                  testID="overview-hardware-brightness-slider"
                  mode="hardware"
                  label={t("comp.brightness-control-modal.hardwareBrightness")}
                  value={hardwareBrightness()}
                  min={hardwareBrightnessBounds()[0]}
                  max={hardwareBrightnessBounds()[1]}
                  disabled={!hardwareBrightnessAvailable()}
                  transitioning={hardwareBrightnessTransitioning()}
                  transitionTarget={hardwareBrightnessTransitionTarget() ?? undefined}
                  onChange={(value) => {
                    void setHardwareBrightness(value, { cancelActiveTransition: true });
                  }}
                />
              </View>
            }
          >
            <BrightnessSlider
              testID="overview-simple-brightness-slider"
              mode="simple"
              label={t("comp.brightness-control-modal.brightness")}
              value={simpleBrightness()}
              transitioning={simpleBrightnessTransitioning()}
              transitionTarget={simpleBrightnessTransitionTarget() ?? undefined}
              onChange={(value) => {
                void setSimpleBrightness(value, { cancelActiveTransition: true });
              }}
            />
          </If>

          <Divider />

          <View class="gap-2">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-(length:--type-xs) font-medium text-muted-foreground">
                {t("comp.cct-control-modal.colorTemperature")}
              </Text>
              <Switch
                testID="overview-cct-software-switch"
                size="sm"
                label={t("brightness-automations.modeInfoModal.software")}
                checked={cctSoftwareMode()}
                onChange={(event) => updateAppSettings({ cctSoftwareMode: event.checked })}
              />
            </View>
            <ColorTempSlider
              testID="overview-cct-slider"
              label={t("comp.cct-control-modal.colorTemperature")}
              value={cctValue()}
              min={cctBounds()[0]}
              max={cctBounds()[1]}
              disabled={!cctEnabled()}
              transitioning={cctTransitioning()}
              transitionTarget={cctTransitionTarget() ?? undefined}
              onChange={(value) => {
                void setCct(value, { cancelActiveTransition: true });
              }}
            />
          </View>
        </CardContent>
      </Card>

      {/* Connected Devices Summary Grid */}
      <Card testID="overview-devices-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="flex-row items-center gap-2">
              <CardTitle>{t("comp.device-list.title")}</CardTitle>
              <Badge size="sm" tone="secondary" label={String(totalConnectedDevices())} />
            </View>
            <Button
              testID="overview-manage-devices-btn"
              variant="outline"
              size="sm"
              icon="gamepad"
              label={t("comp.dashboard-navbar.deviceManager")}
              onPress={() => props.onNavigate?.("deviceManager")}
            />
          </View>
        </CardHeader>

        <CardContent>
          <If
            when={totalConnectedDevices() > 0}
            else={
              <EmptyState
                testID="overview-devices-empty"
                icon="glasses"
                title={t("comp.device-list.noDevices")}
                description={t("device-manager.empty.noDevices")}
              />
            }
          >
            <View class="flex-row flex-wrap gap-3">
              <Each of={connectedOvrDevices()} key={(device) => `ovr-${device.index}-${device.serialNumber ?? ""}`}>
                {(device) => {
                  const displayName = () => ovrDeviceDisplayName(device());
                  const hasBattery = () =>
                    Boolean(device().providesBatteryStatus) || device().battery >= 0;
                  return (
                    <Card
                      testID={`overview-ovr-device-${device().index}`}
                      variant="inset"
                      padding="sm"
                      class="min-w-56 flex-1 gap-2"
                    >
                      <View class="flex-row items-start justify-between gap-2">
                        <View class="min-w-0 flex-1 flex-row items-center gap-2">
                          <Icon name={ovrDeviceIcon(device().class)} size={16} tone="primary" />
                          <View class="min-w-0 flex-1">
                            <Text class="truncate text-(length:--type-sm) font-semibold text-foreground">
                              {displayName()}
                            </Text>
                            <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                              {ovrDeviceCategoryLabel(device().class)}
                            </Text>
                          </View>
                        </View>

                        <If when={Boolean(device().canPowerOff)}>
                          <IconButton
                            testID={`overview-ovr-poweroff-${device().index}`}
                            icon="power"
                            size="sm"
                            variant="outline"
                            disabled={device().isTurningOff}
                            loading={device().isTurningOff}
                            accessibilityLabel={`${t("device-manager.actions.powerOff")} ${displayName()}`}
                            onPress={() => {
                              void turnOffOvrDeviceForUser(device(), displayName());
                            }}
                          />
                        </If>
                      </View>

                      <If when={hasBattery()}>
                        <View class="flex-row items-center gap-1.5">
                          <Icon
                            name={device().isCharging ? "battery-charging" : "battery"}
                            size={14}
                            tone={batteryTone(device().battery, device().isCharging)}
                          />
                          <Text class="font-mono text-(length:--type-xs) tabular-nums text-foreground">
                            {`${Math.round(device().battery)}%`}
                          </Text>
                        </View>
                      </If>
                    </Card>
                  );
                }}
              </Each>

              <Each of={activeLighthouses()} key={(device) => `lh-${device.id}`}>
                {(device) => {
                  const displayName = () => lighthouseDisplayName(device());
                  const isOn = () =>
                    device().powerState === "on" || device().powerState === "booting";
                  const canControl = () =>
                    appSettings().lighthousePowerControl && !deviceNeedsIdentifier(device());
                  return (
                    <Card
                      testID={`overview-lh-device-${device().id}`}
                      variant="inset"
                      padding="sm"
                      class="min-w-56 flex-1 gap-2"
                    >
                      <View class="flex-row items-start justify-between gap-2">
                        <View class="min-w-0 flex-1 flex-row items-center gap-2">
                          <Icon name="radio" size={16} tone="overlay-active" />
                          <View class="min-w-0 flex-1">
                            <Text class="truncate text-(length:--type-sm) font-semibold text-foreground">
                              {displayName()}
                            </Text>
                            <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                              {t("comp.device-list.category.Lighthouse")}
                            </Text>
                          </View>
                        </View>

                        <If when={canControl()}>
                          <IconButton
                            testID={`overview-lh-power-${device().id}`}
                            icon="power"
                            size="sm"
                            variant={isOn() ? "outline" : "secondary"}
                            loading={device().transitioningToPowerState !== undefined}
                            accessibilityLabel={
                              isOn()
                                ? `${t("device-manager.actions.powerOff")} ${displayName()}`
                                : `${t("device-manager.actions.powerOn")} ${displayName()}`
                            }
                            onPress={() => {
                              const nextState = isOn()
                                ? appSettings().lighthousePowerOffState
                                : "on";
                              void setLighthousePowerStateForUser(
                                device(),
                                nextState,
                                displayName()
                              );
                            }}
                          />
                        </If>
                      </View>

                      <Badge
                        size="sm"
                        tone={lighthouseTone(device().powerState)}
                        label={t(`comp.device-list.lighthouseStatus.${device().powerState}`)}
                      />
                    </Card>
                  );
                }}
              </Each>
            </View>
          </If>
        </CardContent>
      </Card>

      {/* Recent Event Log Card */}
      <Card testID="overview-event-log-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-3">
            <View class="flex-row items-center gap-2">
              <CardTitle>{t("comp.event-log.title")}</CardTitle>
              <Badge
                testID="overview-event-log-count"
                size="sm"
                tone="secondary"
                label={String(visibleEventLogEntries().length)}
              />
            </View>
            <Button
              testID="overview-clear-log-btn"
              variant="ghost"
              size="sm"
              icon="trash"
              disabled={visibleEventLogEntries().length === 0}
              label={t("comp.event-log.clearLog")}
              onPress={() => clearEventLog()}
            />
          </View>
        </CardHeader>

        <CardContent>
          <If
            when={shownLogEntries().length > 0}
            else={
              <EmptyState
                testID="overview-event-log-empty"
                icon="list"
                title={t("comp.event-log.title")}
                description={t("comp.event-log.no-logs")}
              />
            }
          >
            <View class="gap-2">
              <Each of={shownLogEntries()} key={(entry) => entry.id}>
                {(entry) => {
                  const summary = () => formatEventLogSummary(entry());
                  return (
                    <View
                      testID={`overview-event-entry-${entry().id}`}
                      class="flex-row items-start justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <View class="flex-row items-center gap-2">
                          <Text class="min-w-0 flex-1 text-(length:--type-sm) font-medium text-foreground">
                            {summary().title}
                          </Text>
                          <If when={entry().failure !== undefined}>
                            <Badge size="sm" tone="destructive" label={entry().failure!} />
                          </If>
                        </View>
                        <If when={summary().subtitle !== undefined}>
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {summary().subtitle}
                          </Text>
                        </If>
                        <If when={summary().failureHint !== undefined}>
                          <Text class="text-(length:--type-xs) text-destructive">
                            {summary().failureHint}
                          </Text>
                        </If>
                      </View>
                      <Text class="shrink-0 font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                        {formatClockTimestamp(entry().time)}
                      </Text>
                    </View>
                  );
                }}
              </Each>

              <If when={visibleEventLogEntries().length > visibleLogCount()}>
                <Button
                  testID="overview-event-log-more-btn"
                  variant="outline"
                  size="sm"
                  label={t("comp.event-log.show-more")}
                  onPress={() => visibleLogCount.update((n) => n + 15)}
                />
              </If>
            </View>
          </If>
        </CardContent>
      </Card>
    </Pane>
  );
}
