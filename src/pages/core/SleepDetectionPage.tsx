import { computed, signal, Text, View } from "nsh";
import type { RouteId } from "../../contracts/routes";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type JoinNotificationsMode,
  type OVRDeviceClass,
  type SleepingPose,
} from "../../models";
import {
  automationConfigs,
  calibrateSleepDetector,
  closeModal,
  isModalOpen,
  openvrStatus,
  pulsoidConnected,
  pulsoidHeartRate,
  pulsoidHeartRateHistory,
  sleepingPose,
  updateAutomationConfig,
  type SleepDetectorSensitivity,
} from "../../services";
import {
  Accordion,
  AccordionItem,
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  Divider,
  EmptyState,
  Field,
  Icon,
  LineChart,
  NumberInput,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Switch,
  Tabs,
  TimeInput,
  type BadgeTone,
  type SelectItem,
} from "../../ui";
import { formatTime, parseTime } from "../../utils/time-utils";

export interface SleepDetectionPageProps {
  onNavigate?: (id: RouteId, deviceId?: string) => void;
}

type SleepDetectionTab = "detection" | "enable" | "disable";
type CalibrationPhase = "idle" | "running" | "done" | "failed";

const SENSITIVITY_OPTIONS: readonly SleepDetectorSensitivity[] = [
  "LOWEST",
  "LOW",
  "MEDIUM",
  "HIGH",
  "HIGHEST",
];

const PLAYER_JOIN_LEAVE_MODES: readonly JoinNotificationsMode[] = [
  "DISABLED",
  "EVERYONE",
  "FRIEND",
  "WHITELIST",
  "BLACKLIST",
];

function stripMarkup(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
}

function toggleDeviceClass(
  classes: readonly OVRDeviceClass[],
  target: OVRDeviceClass,
  enabled: boolean
): OVRDeviceClass[] {
  const without = classes.filter((item) => item !== target);
  return enabled ? [...without, target] : without;
}

function parseDurationParts(duration: string | null): { hours: number; minutes: number } {
  if (!duration) return { hours: 8, minutes: 0 };
  const [rawH, rawM] = duration.split(":");
  const hours = Number.parseInt(rawH ?? "", 10);
  const minutes = Number.parseInt(rawM ?? "", 10);
  return {
    hours: Number.isFinite(hours) && hours >= 0 ? hours : 8,
    minutes: Number.isFinite(minutes) && minutes >= 0 ? Math.min(59, minutes) : 0,
  };
}

function formatDurationSummary(duration: string | null): string {
  if (!duration) return t("shared.common.none");
  const { hours, minutes } = parseDurationParts(duration);
  if (hours > 0 && minutes > 0) {
    return t("sleep-detection.disableAutomations.afterTime.description.hoursAndMinutes", {
      hours,
      minutes,
    });
  }
  if (hours > 0) {
    return t("sleep-detection.disableAutomations.afterTime.description.hours", { hours });
  }
  return t("sleep-detection.disableAutomations.afterTime.description.minutes", {
    minutes: Math.max(1, minutes),
  });
}

function sleepingPoseLabel(pose: SleepingPose): string {
  switch (pose) {
    case "SIDE_FRONT":
      return "Upright / Front";
    case "SIDE_BACK":
      return "Lying on Back";
    case "SIDE_LEFT":
      return "Lying on Left Side";
    case "SIDE_RIGHT":
      return "Lying on Right Side";
    case "UNKNOWN":
    default:
      return "Unknown Pose";
  }
}

function sleepingPoseTone(pose: SleepingPose): BadgeTone {
  switch (pose) {
    case "SIDE_FRONT":
      return "info";
    case "SIDE_BACK":
    case "SIDE_LEFT":
    case "SIDE_RIGHT":
      return "primary";
    case "UNKNOWN":
    default:
      return "secondary";
  }
}

interface HeartRateChartPoint {
  t: number;
  bpm: number;
  timestamp: number;
}

function formatChartTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Sleep Detection configuration page with Detection, Sleep Enable, and Sleep Disable tabs. */
export function SleepDetectionPage(props: SleepDetectionPageProps) {
  const activeTab = signal<SleepDetectionTab>("detection");
  const advancedExpanded = signal<string[]>([]);
  const calibrationModalOpen = signal(false);
  const calibrationPhase = signal<CalibrationPhase>("idle");
  const lastCalibratedValue = signal<number | null>(null);

  const detector = computed(() => automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR);
  const enableAtTime = computed(() => automationConfigs().SLEEP_MODE_ENABLE_AT_TIME);
  const enableAtBattery = computed(() => automationConfigs().SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE);
  const enableControllersOff = computed(
    () => automationConfigs().SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF
  );
  const enableHrCalm = computed(
    () => automationConfigs().SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
  );
  const steamvrStatusConfig = computed(
    () => automationConfigs().SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS
  );
  const disableAtTime = computed(() => automationConfigs().SLEEP_MODE_DISABLE_AT_TIME);
  const disableAfterTime = computed(() => automationConfigs().SLEEP_MODE_DISABLE_AFTER_TIME);
  const disableDevicePowerOn = computed(
    () => automationConfigs().SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON
  );
  const disableUprightPose = computed(
    () => automationConfigs().SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE
  );
  const disablePlayerJoinLeave = computed(
    () => automationConfigs().SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
  );

  const calibrationPending = computed(
    () =>
      detector().enabled &&
      detector().calibrationValue ===
        AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.calibrationValue
  );

  const controllerBatteryConflict = computed(() => {
    const power = automationConfigs().DEVICE_POWER_AUTOMATIONS;
    return (
      enableControllersOff().enabled &&
      power.turnOffDevicesBelowBatteryLevel.types.includes("CONTROLLER")
    );
  });

  const sensitivityItems = computed<SelectItem[]>(() =>
    SENSITIVITY_OPTIONS.map((level) => ({
      value: level,
      title: t(`sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${level}`),
    }))
  );

  const joinLeaveItems = computed<SelectItem[]>(() =>
    PLAYER_JOIN_LEAVE_MODES.map((mode) => ({
      value: mode,
      title: t(`sleep-detection.modals.disableForPlayerJoinLeave.triggerOptions.${mode}`),
    }))
  );

  const hrChartData = computed<HeartRateChartPoint[]>(() =>
    pulsoidHeartRateHistory().map((sample, index) => ({
      t: index,
      bpm: sample.bpm,
      timestamp: sample.timestamp,
    }))
  );

  const isCalibrationOpen = computed(
    () => calibrationModalOpen() || isModalOpen("sleepDetectorCalibration")
  );

  const closeCalibrationModal = () => {
    calibrationModalOpen.set(false);
    calibrationPhase.set("idle");
    closeModal("sleepDetectorCalibration");
  };

  const handleRunCalibration = async () => {
    calibrationPhase.set("running");
    try {
      const value = await calibrateSleepDetector();
      if (value > 0) {
        lastCalibratedValue.set(value);
        calibrationPhase.set("done");
      } else {
        calibrationPhase.set("failed");
      }
    } catch {
      calibrationPhase.set("failed");
    }
  };

  return (
    <Pane scrollable testID="sleep-detection-page" contentClass="gap-5">
      <SectionHeader
        title={t("sleep-detection.title")}
        description={t("sleep-detection.sleepDetection.description")}
        icon="bed"
      />

      <Tabs<SleepDetectionTab>
        testID="sleep-detection-tabs"
        value={activeTab()}
        onChange={(event) => activeTab.set(event.value)}
        options={[
          { value: "detection", label: t("sleep-detection.tab.detection"), icon: "activity" },
          { value: "enable", label: t("sleep-detection.tab.enabling"), icon: "moon" },
          { value: "disable", label: t("sleep-detection.tab.disabling"), icon: "sun" },
        ]}
      />

      {/* TAB 1: DETECTION */}
      <If when={activeTab() === "detection"}>
        <View testID="sleep-detection-tab-detection" class="gap-4">
          <Card>
            <CardContent>
              <SettingRow
                icon="bed"
                iconTone="primary"
                title={t("sleep-detection.sleepDetection.automation.title")}
                description={t("sleep-detection.sleepDetection.automation.description")}
              >
                <Switch
                  testID="sleep-detector-enable-switch"
                  accessibilityLabel={t("sleep-detection.sleepDetection.automation.title")}
                  checked={detector().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>

              <If when={calibrationPending()}>
                <Alert
                  testID="sleep-detector-calibration-warning"
                  tone="warning"
                  description={stripMarkup(
                    t("sleep-detection.sleepDetection.automation.calibrationPending.title")
                  )}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      label={t(
                        "sleep-detection.sleepDetection.automation.calibrationPending.calibrate"
                      )}
                      onPress={() => {
                        calibrationPhase.set("idle");
                        calibrationModalOpen.set(true);
                      }}
                    />
                  }
                />
              </If>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("sleep-detection.sleepDetection.configuration.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SettingRow
                icon="sliders"
                title={t("sleep-detection.modals.enableForSleepDetector.calibration.title")}
                description={`${t("sleep-detection.modals.sleepDetectorCalibration.currentCalibration")} ${detector().calibrationValue.toFixed(4)}`}
              >
                <Button
                  testID="open-calibration-modal-btn"
                  variant="primary"
                  size="sm"
                  label={t("sleep-detection.modals.enableForSleepDetector.calibration.action")}
                  onPress={() => {
                    calibrationPhase.set("idle");
                    calibrationModalOpen.set(true);
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="gauge"
                title={t("sleep-detection.modals.enableForSleepDetector.sensitivity.title")}
                description={t(
                  "sleep-detection.modals.enableForSleepDetector.sensitivity.description"
                )}
              >
                <Select
                  testID="sleep-detector-sensitivity-select"
                  class="w-40"
                  accessibilityLabel={t(
                    "sleep-detection.modals.enableForSleepDetector.sensitivity.title"
                  )}
                  items={sensitivityItems()}
                  value={detector().sensitivity}
                  onChange={(event) => {
                    const matched = SENSITIVITY_OPTIONS.find((item) => item === event.value);
                    if (matched) {
                      updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                        sensitivity: matched,
                      });
                    }
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="bell"
                title={t("sleep-detection.modals.enableForSleepDetector.sleepCheck.title")}
                description={stripMarkup(
                  t("sleep-detection.modals.enableForSleepDetector.sleepCheck.description")
                )}
              >
                <Switch
                  testID="sleep-detector-sleep-check-switch"
                  accessibilityLabel={t(
                    "sleep-detection.modals.enableForSleepDetector.sleepCheck.title"
                  )}
                  checked={detector().sleepCheck}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                      sleepCheck: event.checked,
                    })
                  }
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="clock"
                title={t("sleep-detection.modals.enableForSleepDetector.timeWindow.title")}
                description={t(
                  "sleep-detection.modals.enableForSleepDetector.timeWindow.description"
                )}
                bottom={
                  <If when={detector().activationWindow}>
                    <View class="flex-row flex-wrap items-center gap-3 pt-1">
                      <TimeInput
                        testID="sleep-detector-window-start"
                        accessibilityLabel="Activation window start"
                        value={formatTime(
                          detector().activationWindowStart[0],
                          detector().activationWindowStart[1]
                        )}
                        onChange={(event) => {
                          const parsed = parseTime(event.value);
                          if (parsed) {
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              activationWindowStart: parsed,
                            });
                          }
                        }}
                      />
                      <Icon name="arrow-right" size={14} tone="muted-foreground" />
                      <TimeInput
                        testID="sleep-detector-window-end"
                        accessibilityLabel="Activation window end"
                        value={formatTime(
                          detector().activationWindowEnd[0],
                          detector().activationWindowEnd[1]
                        )}
                        onChange={(event) => {
                          const parsed = parseTime(event.value);
                          if (parsed) {
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              activationWindowEnd: parsed,
                            });
                          }
                        }}
                      />
                    </View>
                  </If>
                }
              >
                <Switch
                  testID="sleep-detector-window-switch"
                  accessibilityLabel={t(
                    "sleep-detection.modals.enableForSleepDetector.timeWindow.title"
                  )}
                  checked={detector().activationWindow}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                      activationWindow: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          <Accordion
            value={advancedExpanded()}
            onChange={(event) => advancedExpanded.set(event.value)}
          >
            <AccordionItem
              value="advanced"
              icon="settings"
              label={t("sleep-detection.sleepDetection.advanced.title")}
              description={t("sleep-detection.sleepDetection.advanced.description")}
            >
              <SettingRow
                compact
                title={t("sleep-detection.modals.enableForSleepDetector.detectionWindow.title")}
                description={t(
                  "sleep-detection.modals.enableForSleepDetector.detectionWindow.description"
                )}
              >
                <NumberInput
                  testID="sleep-detector-window-minutes"
                  accessibilityLabel={t(
                    "sleep-detection.modals.enableForSleepDetector.detectionWindow.title"
                  )}
                  class="w-32"
                  min={15}
                  max={60}
                  step={1}
                  value={detector().detectionWindowMinutes}
                  onChange={(event) => {
                    if (event.value !== null && Number.isFinite(event.value)) {
                      updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                        detectionWindowMinutes: Math.max(15, Math.min(60, Math.round(event.value))),
                      });
                    }
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                compact
                title={t(
                  "sleep-detection.modals.enableForSleepDetector.considerControllerPresence.title"
                )}
                description={t(
                  "sleep-detection.modals.enableForSleepDetector.considerControllerPresence.description"
                )}
              >
                <Switch
                  testID="sleep-detector-controller-presence-switch"
                  checked={detector().considerControllerPresence}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                      considerControllerPresence: event.checked,
                    })
                  }
                />
              </SettingRow>

              <Divider />

              <SettingRow
                compact
                title={t(
                  "sleep-detection.modals.enableForSleepDetector.considerSleepingPose.title"
                )}
                description={t(
                  "sleep-detection.modals.enableForSleepDetector.considerSleepingPose.description"
                )}
              >
                <Switch
                  testID="sleep-detector-pose-switch"
                  checked={detector().considerSleepingPose}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                      considerSleepingPose: event.checked,
                    })
                  }
                />
              </SettingRow>
            </AccordionItem>
          </Accordion>

          {/* Live Heart-Rate History & Sleeping Pose Card */}
          <Card testID="sleep-detection-telemetry-card">
            <CardHeader>
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="min-w-0 flex-1 gap-0.5">
                  <CardTitle>
                    {t("sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.title")}
                  </CardTitle>
                  <CardDescription>
                    {t(
                      "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.description"
                    )}
                  </CardDescription>
                </View>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Badge
                    testID="sleeping-pose-badge"
                    icon="bed"
                    tone={sleepingPoseTone(sleepingPose())}
                    label={sleepingPoseLabel(sleepingPose())}
                  />
                  <Badge
                    testID="sleep-detection-bpm-badge"
                    icon="heart"
                    tone={pulsoidHeartRate() !== null ? "primary" : "secondary"}
                    label={
                      pulsoidHeartRate() !== null
                        ? `${pulsoidHeartRate()} ${t("sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.unit")}`
                        : t("comp.main-status-bar.inactive")
                    }
                  />
                </View>
              </View>
            </CardHeader>

            <CardContent>
              <If
                when={hrChartData().length >= 2}
                else={
                  <EmptyState
                    testID="sleep-detection-hr-empty"
                    icon="heart"
                    title={t(
                      "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.title"
                    )}
                    description={t(
                      "sleep-detection.modals.enableOnHeartRateCalmPeriod.notEnoughData"
                    )}
                  />
                }
              >
                <LineChart<HeartRateChartPoint>
                  testID="sleep-detection-hr-chart"
                  data={hrChartData()}
                  x="t"
                  y="bpm"
                  area
                  tone="primary"
                  xFormat={(value) => {
                    const idx = Math.round(value);
                    const point = hrChartData()[idx];
                    return point ? formatChartTime(point.timestamp) : "";
                  }}
                  yFormat={(value) => `${Math.round(value)}`}
                  accessibilityLabel={t(
                    "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.title"
                  )}
                />
              </If>
            </CardContent>
          </Card>
        </View>
      </If>

      {/* TAB 2: SLEEP ENABLE */}
      <If when={activeTab() === "enable"}>
        <View testID="sleep-detection-tab-enable" class="gap-4">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("sleep-detection.enableAutomations.description")}
          </Text>

          {/* 1. Sleep Detector */}
          <Card testID="enable-card-detector">
            <CardContent>
              <SettingRow
                icon="bed"
                iconTone="primary"
                title={t("sleep-detection.sleepDetection.automation.title")}
                description={`${t("sleep-detection.modals.enableForSleepDetector.sensitivity.title")}: ${t(`sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${detector().sensitivity}`)}`}
              >
                <Button
                  size="sm"
                  variant="outline"
                  label={t("message-center.actions.configure")}
                  onPress={() => activeTab.set("detection")}
                />
                <Switch
                  testID="enable-sleep-detector-switch"
                  checked={detector().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 2. At Time */}
          <Card testID="enable-card-at-time">
            <CardContent>
              <SettingRow
                icon="clock"
                title={t("sleep-detection.enableAutomations.atTime")}
                description={t("sleep-detection.modals.enableAtTime.description")}
                bottom={
                  <View class="flex-row items-center gap-3 pt-1">
                    <Text class="text-(length:--type-xs) text-muted-foreground">
                      {t("sleep-detection.modals.enableAtTime.time")}
                    </Text>
                    <TimeInput
                      testID="enable-at-time-input"
                      accessibilityLabel={t("sleep-detection.enableAutomations.atTime")}
                      value={enableAtTime().time ?? "23:00"}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_ENABLE_AT_TIME", {
                          time: event.value,
                        })
                      }
                    />
                  </View>
                }
              >
                <Switch
                  testID="enable-at-time-switch"
                  accessibilityLabel={t("sleep-detection.enableAutomations.atTime")}
                  checked={enableAtTime().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_AT_TIME", {
                      enabled: event.checked,
                      time: enableAtTime().time ?? "23:00",
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 3. Battery Percentage */}
          <Card testID="enable-card-battery">
            <CardContent>
              <SettingRow
                icon="battery"
                title={stripMarkup(
                  t("sleep-detection.enableAutomations.atBatteryPercentage", {
                    value: enableAtBattery().threshold,
                  })
                )}
                description={t("sleep-detection.modals.enableAtBatteryPercentage.whenA")}
                bottom={
                  <View class="flex-row flex-wrap items-center gap-4 pt-1">
                    <Checkbox
                      testID="enable-battery-controller-cb"
                      label={t("sleep-detection.modals.enableAtBatteryPercentage.Controller")}
                      checked={enableAtBattery().triggerClasses.includes("Controller")}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
                          triggerClasses: toggleDeviceClass(
                            enableAtBattery().triggerClasses,
                            "Controller",
                            event.checked
                          ),
                        })
                      }
                    />
                    <Checkbox
                      testID="enable-battery-tracker-cb"
                      label={t("sleep-detection.modals.enableAtBatteryPercentage.GenericTracker")}
                      checked={enableAtBattery().triggerClasses.includes("GenericTracker")}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
                          triggerClasses: toggleDeviceClass(
                            enableAtBattery().triggerClasses,
                            "GenericTracker",
                            event.checked
                          ),
                        })
                      }
                    />
                    <View class="flex-row items-center gap-2">
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {t("sleep-detection.modals.enableAtBatteryPercentage.fallsBelow")}
                      </Text>
                      <NumberInput
                        testID="enable-battery-threshold-input"
                        accessibilityLabel={t(
                          "sleep-detection.modals.enableAtBatteryPercentage.fallsBelow"
                        )}
                        class="w-28"
                        min={5}
                        max={95}
                        step={5}
                        value={enableAtBattery().threshold}
                        onChange={(event) => {
                          if (event.value !== null && Number.isFinite(event.value)) {
                            updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
                              threshold: Math.max(5, Math.min(95, Math.round(event.value))),
                            });
                          }
                        }}
                      />
                    </View>
                  </View>
                }
              >
                <Switch
                  testID="enable-battery-switch"
                  accessibilityLabel={stripMarkup(
                    t("sleep-detection.enableAutomations.atBatteryPercentage", {
                      value: enableAtBattery().threshold,
                    })
                  )}
                  checked={enableAtBattery().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 4. Controllers Powered Off */}
          <Card testID="enable-card-controllers-off">
            <CardContent>
              <SettingRow
                icon="gamepad"
                title={t("sleep-detection.enableAutomations.onControllersPoweredOff.title")}
              >
                <Switch
                  testID="enable-controllers-off-switch"
                  accessibilityLabel={t(
                    "sleep-detection.enableAutomations.onControllersPoweredOff.title"
                  )}
                  checked={enableControllersOff().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>

              <If when={controllerBatteryConflict()}>
                <Alert
                  tone="warning"
                  title={t(
                    "sleep-detection.enableAutomations.onControllersPoweredOff.batteryLevelAutomationConflict.title"
                  )}
                  description={t(
                    "sleep-detection.enableAutomations.onControllersPoweredOff.batteryLevelAutomationConflict.description"
                  )}
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      label={t("comp.dashboard-navbar.powerAutomations")}
                      onPress={() => props.onNavigate?.("powerAutomations")}
                    />
                  }
                />
              </If>
            </CardContent>
          </Card>

          {/* 5. Heart-Rate Calm Period */}
          <Card testID="enable-card-hr-calm">
            <CardContent>
              <SettingRow
                icon="heart"
                title={t("sleep-detection.enableAutomations.onHeartRateCalmPeriod.title")}
                description={stripMarkup(
                  t("sleep-detection.enableAutomations.onHeartRateCalmPeriod.description")
                )}
                bottom={
                  <View class="flex-row flex-wrap items-center gap-4 pt-1">
                    <Field label={t("sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.title")}>
                      <NumberInput
                        testID="enable-hr-bpm-input"
                        accessibilityLabel={t(
                          "sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.title"
                        )}
                        class="w-32"
                        min={30}
                        max={160}
                        step={1}
                        value={enableHrCalm().heartRateThreshold}
                        onChange={(event) => {
                          if (event.value !== null && Number.isFinite(event.value)) {
                            updateAutomationConfig("SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD", {
                              heartRateThreshold: Math.max(
                                30,
                                Math.min(160, Math.round(event.value))
                              ),
                            });
                          }
                        }}
                      />
                    </Field>

                    <Field
                      label={`${t("sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.title")} (${t("sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.unit")})`}
                    >
                      <NumberInput
                        testID="enable-hr-duration-input"
                        accessibilityLabel={t(
                          "sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.title"
                        )}
                        class="w-32"
                        min={1}
                        max={120}
                        step={1}
                        value={Math.max(1, Math.round(enableHrCalm().periodDuration / 60_000))}
                        onChange={(event) => {
                          if (event.value !== null && Number.isFinite(event.value)) {
                            const mins = Math.max(1, Math.min(120, Math.round(event.value)));
                            updateAutomationConfig("SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD", {
                              periodDuration: mins * 60_000,
                            });
                          }
                        }}
                      />
                    </Field>

                    <View class="flex-row items-center gap-2 self-end pb-1">
                      <Badge
                        tone={pulsoidConnected() ? "success" : "secondary"}
                        label={
                          pulsoidConnected()
                            ? t("comp.main-status-bar.active")
                            : t("comp.main-status-bar.inactive")
                        }
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        label={t("comp.dashboard-navbar.settings.integrations")}
                        onPress={() => props.onNavigate?.("settingsIntegrations")}
                      />
                    </View>
                  </View>
                }
              >
                <Switch
                  testID="enable-hr-calm-switch"
                  accessibilityLabel={t(
                    "sleep-detection.enableAutomations.onHeartRateCalmPeriod.title"
                  )}
                  checked={enableHrCalm().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 6. SteamVR Status */}
          <Card testID="enable-card-steamvr-status">
            <CardContent>
              <SettingRow
                icon="glasses"
                title="SteamVR Status"
                description={t("sleep-detection.disableAutomations.onSteamVRStop")}
              >
                <Switch
                  testID="enable-steamvr-status-switch"
                  accessibilityLabel="Enable SteamVR status automation"
                  checked={steamvrStatusConfig().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>
        </View>
      </If>

      {/* TAB 3: SLEEP DISABLE */}
      <If when={activeTab() === "disable"}>
        <View testID="sleep-detection-tab-disable" class="gap-4">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("sleep-detection.disableAutomations.description")}
          </Text>

          {/* 1. At Time */}
          <Card testID="disable-card-at-time">
            <CardContent>
              <SettingRow
                icon="clock"
                title={t("sleep-detection.disableAutomations.atTime")}
                description={t("sleep-detection.modals.disableAtTime.description")}
                bottom={
                  <View class="flex-row items-center gap-3 pt-1">
                    <Text class="text-(length:--type-xs) text-muted-foreground">
                      {t("sleep-detection.modals.disableAtTime.time")}
                    </Text>
                    <TimeInput
                      testID="disable-at-time-input"
                      accessibilityLabel={t("sleep-detection.disableAutomations.atTime")}
                      value={disableAtTime().time ?? "07:00"}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_DISABLE_AT_TIME", {
                          time: event.value,
                        })
                      }
                    />
                  </View>
                }
              >
                <Switch
                  testID="disable-at-time-switch"
                  accessibilityLabel={t("sleep-detection.disableAutomations.atTime")}
                  checked={disableAtTime().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_DISABLE_AT_TIME", {
                      enabled: event.checked,
                      time: disableAtTime().time ?? "07:00",
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 2. After Duration */}
          <Card testID="disable-card-after-time">
            <CardContent>
              <SettingRow
                icon="clock"
                title={t("sleep-detection.disableAutomations.afterTime.title")}
                description={
                  disableAfterTime().duration
                    ? formatDurationSummary(disableAfterTime().duration)
                    : t("sleep-detection.modals.disableAfterTime.description")
                }
                bottom={
                  <View class="flex-row flex-wrap items-center gap-4 pt-1">
                    <Field label={t("sleep-detection.modals.disableAfterTime.time")}>
                      <TimeInput
                        testID="disable-after-time-input"
                        accessibilityLabel={t("sleep-detection.modals.disableAfterTime.time")}
                        value={disableAfterTime().duration ?? "08:00"}
                        onChange={(event) =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", {
                            duration: event.value,
                          })
                        }
                      />
                    </Field>
                  </View>
                }
              >
                <Switch
                  testID="disable-after-time-switch"
                  accessibilityLabel={t("sleep-detection.disableAutomations.afterTime.title")}
                  checked={disableAfterTime().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", {
                      enabled: event.checked,
                      duration: disableAfterTime().duration ?? "08:00",
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 3. Device Power-On */}
          <Card testID="disable-card-device-poweron">
            <CardContent>
              <SettingRow
                icon="power"
                title={t("sleep-detection.disableAutomations.onDevicePowerOn")}
                description={t("sleep-detection.modals.disableOnDevicePowerOn.whenTurningOn")}
                bottom={
                  <View class="flex-row flex-wrap items-center gap-4 pt-1">
                    <Checkbox
                      testID="disable-poweron-controller-cb"
                      label={t("sleep-detection.modals.disableOnDevicePowerOn.Controller")}
                      checked={disableDevicePowerOn().triggerClasses.includes("Controller")}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON", {
                          triggerClasses: toggleDeviceClass(
                            disableDevicePowerOn().triggerClasses,
                            "Controller",
                            event.checked
                          ),
                        })
                      }
                    />
                    <Checkbox
                      testID="disable-poweron-tracker-cb"
                      label={t("sleep-detection.modals.disableOnDevicePowerOn.GenericTracker")}
                      checked={disableDevicePowerOn().triggerClasses.includes("GenericTracker")}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON", {
                          triggerClasses: toggleDeviceClass(
                            disableDevicePowerOn().triggerClasses,
                            "GenericTracker",
                            event.checked
                          ),
                        })
                      }
                    />
                  </View>
                }
              >
                <Switch
                  testID="disable-device-poweron-switch"
                  accessibilityLabel={t("sleep-detection.disableAutomations.onDevicePowerOn")}
                  checked={disableDevicePowerOn().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 4. Upright Pose */}
          <Card testID="disable-card-upright-pose">
            <CardContent>
              <SettingRow
                icon="user"
                title={t("sleep-detection.disableAutomations.onUprightPose")}
                description={t("sleep-detection.modals.disableForUprightPose.description")}
                bottom={
                  <View class="flex-row items-center gap-3 pt-1">
                    <Text class="text-(length:--type-xs) text-muted-foreground">
                      {`${t("sleep-detection.modals.disableForUprightPose.duration.title")} (${t("shared.time.seconds")})`}
                    </Text>
                    <NumberInput
                      testID="disable-upright-duration-input"
                      accessibilityLabel={t(
                        "sleep-detection.modals.disableForUprightPose.duration.title"
                      )}
                      class="w-32"
                      min={1}
                      max={60}
                      step={1}
                      value={Math.max(1, Math.round(disableUprightPose().duration / 1000))}
                      onChange={(event) => {
                        if (event.value !== null && Number.isFinite(event.value)) {
                          const sec = Math.max(1, Math.min(60, Math.round(event.value)));
                          updateAutomationConfig("SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE", {
                            duration: sec * 1000,
                          });
                        }
                      }}
                    />
                  </View>
                }
              >
                <Switch
                  testID="disable-upright-pose-switch"
                  accessibilityLabel={t("sleep-detection.disableAutomations.onUprightPose")}
                  checked={disableUprightPose().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 5. Player Join / Leave */}
          <Card testID="disable-card-player-joinleave">
            <CardContent>
              <SettingRow
                icon="users"
                title={t("sleep-detection.disableAutomations.onPlayerJoinOrLeave")}
                description={t("sleep-detection.modals.disableForPlayerJoinLeave.description")}
                bottom={
                  <View class="gap-3 pt-2">
                    <View class="flex-row flex-wrap items-center gap-4">
                      <Field
                        class="min-w-44 flex-1"
                        label={t("sleep-detection.modals.disableForPlayerJoinLeave.onJoin.title")}
                      >
                        <Select
                          testID="disable-player-join-mode"
                          accessibilityLabel={t(
                            "sleep-detection.modals.disableForPlayerJoinLeave.onJoin.title"
                          )}
                          items={joinLeaveItems()}
                          value={disablePlayerJoinLeave().joinMode}
                          onChange={(event) => {
                            const matched = PLAYER_JOIN_LEAVE_MODES.find(
                              (mode) => mode === event.value
                            );
                            if (matched) {
                              updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                                joinMode: matched,
                              });
                            }
                          }}
                        />
                      </Field>

                      <Field
                        class="min-w-44 flex-1"
                        label={t("sleep-detection.modals.disableForPlayerJoinLeave.onLeave.title")}
                      >
                        <Select
                          testID="disable-player-leave-mode"
                          accessibilityLabel={t(
                            "sleep-detection.modals.disableForPlayerJoinLeave.onLeave.title"
                          )}
                          items={joinLeaveItems()}
                          value={disablePlayerJoinLeave().leaveMode}
                          onChange={(event) => {
                            const matched = PLAYER_JOIN_LEAVE_MODES.find(
                              (mode) => mode === event.value
                            );
                            if (matched) {
                              updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                                leaveMode: matched,
                              });
                            }
                          }}
                        />
                      </Field>
                    </View>

                    <SettingRow
                      compact
                      title={t(
                        "sleep-detection.modals.disableForPlayerJoinLeave.onlyWhenPreviouslyAlone.title"
                      )}
                      description={t(
                        "sleep-detection.modals.disableForPlayerJoinLeave.onlyWhenPreviouslyAlone.description"
                      )}
                    >
                      <Switch
                        testID="disable-player-previously-alone-switch"
                        checked={disablePlayerJoinLeave().onlyWhenPreviouslyAlone}
                        onChange={(event) =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                            onlyWhenPreviouslyAlone: event.checked,
                          })
                        }
                      />
                    </SettingRow>

                    <SettingRow
                      compact
                      title={t(
                        "sleep-detection.modals.disableForPlayerJoinLeave.onlyWhenLeftAlone.title"
                      )}
                      description={t(
                        "sleep-detection.modals.disableForPlayerJoinLeave.onlyWhenLeftAlone.description"
                      )}
                    >
                      <Switch
                        testID="disable-player-left-alone-switch"
                        checked={disablePlayerJoinLeave().onlyWhenLeftAlone}
                        onChange={(event) =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                            onlyWhenLeftAlone: event.checked,
                          })
                        }
                      />
                    </SettingRow>
                  </View>
                }
              >
                <Switch
                  testID="disable-player-joinleave-switch"
                  accessibilityLabel={t("sleep-detection.disableAutomations.onPlayerJoinOrLeave")}
                  checked={disablePlayerJoinLeave().enabled}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                      enabled: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          {/* 6. SteamVR Status */}
          <Card testID="disable-card-steamvr-stop">
            <CardContent>
              <SettingRow
                icon="glasses"
                title={t("sleep-detection.disableAutomations.onSteamVRStop")}
              >
                <Switch
                  testID="disable-steamvr-stop-switch"
                  accessibilityLabel={t("sleep-detection.disableAutomations.onSteamVRStop")}
                  checked={steamvrStatusConfig().disableOnSteamVRStop}
                  onChange={(event) =>
                    updateAutomationConfig("SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS", {
                      disableOnSteamVRStop: event.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>
        </View>
      </If>

      {/* Sleep Detector Calibration Modal */}
      <Dialog
        testID="sleep-detector-calibration-modal"
        open={isCalibrationOpen()}
        size="md"
        title={t("sleep-detection.modals.sleepDetectorCalibration.title")}
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(event) => {
          if (!event.open) {
            closeCalibrationModal();
          }
        }}
        footer={
          <>
            <Button
              testID="calibration-close-btn"
              variant="secondary"
              size="sm"
              label={t("shared.modals.close")}
              onPress={closeCalibrationModal}
            />
            <Button
              testID="calibration-start-btn"
              variant="primary"
              size="sm"
              loading={calibrationPhase() === "running"}
              label={
                calibrationPhase() === "done" || calibrationPhase() === "failed"
                  ? t("sleep-detection.modals.sleepDetectorCalibration.restartCalibration")
                  : t("sleep-detection.modals.sleepDetectorCalibration.startCalibration")
              }
              onPress={() => void handleRunCalibration()}
            />
          </>
        }
      >
        <View class="gap-3">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("sleep-detection.modals.sleepDetectorCalibration.info.intro")}
          </Text>

          <Card variant="inset" padding="sm" class="gap-1.5">
            <Text class="text-(length:--type-xs) font-semibold text-foreground">
              {t("sleep-detection.modals.sleepDetectorCalibration.info.stepPrefix")}
            </Text>
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`1. ${t("sleep-detection.modals.sleepDetectorCalibration.info.step.one")}`}
            </Text>
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`2. ${t("sleep-detection.modals.sleepDetectorCalibration.info.step.two")}`}
            </Text>
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`3. ${t("sleep-detection.modals.sleepDetectorCalibration.info.step.three")}`}
            </Text>
          </Card>

          <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {t("sleep-detection.modals.sleepDetectorCalibration.currentCalibration")}
            </Text>
            <Text
              testID="calibration-current-value"
              class="font-mono text-(length:--type-sm) font-semibold tabular-nums text-foreground"
            >
              {(lastCalibratedValue() ?? detector().calibrationValue).toFixed(4)}
            </Text>
          </View>

          <If when={openvrStatus() !== "INITIALIZED" && calibrationPhase() === "idle"}>
            <Alert
              tone="info"
              description={t("sleep-detection.modals.sleepDetectorCalibration.noSteamVR")}
            />
          </If>

          <If when={calibrationPhase() === "done"}>
            <Alert
              testID="calibration-done-alert"
              tone="success"
              title={t("sleep-detection.modals.sleepDetectorCalibration.done.instruction")}
              description={t("sleep-detection.modals.sleepDetectorCalibration.done.note")}
            />
          </If>

          <If when={calibrationPhase() === "failed"}>
            <Alert
              testID="calibration-failed-alert"
              tone="destructive"
              title={t("sleep-detection.modals.sleepDetectorCalibration.failed.instruction")}
              description={t("sleep-detection.modals.sleepDetectorCalibration.failed.note")}
            />
          </If>
        </View>
      </Dialog>
    </Pane>
  );
}
