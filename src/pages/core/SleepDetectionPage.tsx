import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import type { RouteId } from "../../contracts/routes";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  UserStatus,
  type JoinNotificationsMode,
  type OVRDeviceClass,
  type SleepingPose,
} from "../../models";
import {
  automationConfigs,
  calibrateSleepDetector,
  getSleepDetectorThresholdValues,
  listFriends,
  openvrStatus,
  pulsoidConnected,
  pulsoidHeartRate,
  pulsoidHeartRateChart,
  type PulsoidHeartRateSample,
  sleepDetectorState,
  sleepingPose,
  updateAutomationConfig,
  vrchatFriends,
  vrchatIsFetchingFriends,
  vrchatStatus,
  type SleepDetectorSensitivity,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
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
  IconButton,
  Input,
  LineChart,
  NumberInput,
  Pane,
  Select,
  SettingRow,
  SettingRowGroup,
  Slider,
  Spinner,
  StatusDot,
  Switch,
  Tabs,
  TimeInput,
  type BadgeTone,
  type SelectItem,
  type StatusDotKind,
} from "../../ui";
import { formatTime, parseTime } from "../../utils/time-utils";

export type CalibrationMode = "INFO" | "PREPARE" | "COUNTDOWN" | "CALIBRATING" | "DONE" | "FAILED";

export interface SleepDetectionPageProps {
  onNavigate?: (id: RouteId, deviceId?: string) => void;
  /** Tick interval in milliseconds for the 5s + 10s calibration wizard countdowns (default 1000). */
  calibrationTickMs?: number;
}

type SleepDetectionTab = "detection" | "enable" | "disable";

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

const CALIBRATION_PREP_SECONDS = 5;
const CALIBRATION_STILL_SECONDS = 10;
const MAX_RENDERED_FRIENDS = 50;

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
  return t(`oscAutomations.sleepingAnimations.options.positions.${pose}`);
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

function vrcStatusDotKind(status: UserStatus): StatusDotKind {
  switch (status) {
    case UserStatus.JoinMe:
      return "join-me";
    case UserStatus.Active:
      return "online";
    case UserStatus.AskMe:
      return "ask-me";
    case UserStatus.Busy:
      return "busy";
    case UserStatus.Offline:
    default:
      return "offline";
  }
}

function formatChartTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** Sleep Detection configuration page with Detection, Sleep Enable, and Sleep Disable tabs and a 6-stage VR calibration wizard. */
export function SleepDetectionPage(props: SleepDetectionPageProps) {
  const ui = surfaceUi();
  const { openModal, closeModal, isModalOpen } = ui.modals;
  const activeTab = signal<SleepDetectionTab>("detection");

  // 6-stage VR calibration wizard state
  const calibrationModalOpen = signal(false);
  const calibrationMode = signal<CalibrationMode>("INFO");
  const countdownValue = signal<number>(CALIBRATION_PREP_SECONDS);
  const lastCalibratedValue = signal<number | null>(null);
  let calibrationTimer: ReturnType<typeof setTimeout> | null = null;
  let calibrationRunId = 0;

  // Friend whitelist/blacklist picker state
  const friendPickerOpen = signal(false);
  const friendSearchQuery = signal("");
  const friendLoadError = signal<string | null>(null);
  const showHrHistory = signal(false);

  const navigate = (id: RouteId, deviceId?: string) => {
    if (props.onNavigate) {
      props.onNavigate(id, deviceId);
    } else {
      ui.navigate(id, deviceId);
    }
  };

  const clearCalibrationTimer = () => {
    calibrationRunId += 1;
    if (calibrationTimer !== null) {
      clearTimeout(calibrationTimer);
      calibrationTimer = null;
    }
  };

  cleanup(() => {
    clearCalibrationTimer();
  });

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

  const defaultDetector = AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR;

  const calibrationPending = computed(
    () => detector().enabled && detector().calibrationValue === defaultDetector.calibrationValue
  );

  const thresholdValues = computed(() => getSleepDetectorThresholdValues());
  const activeThreshold = computed(() => {
    const active = thresholdValues().find((entry) => entry.active);
    return active ? active.threshold : detector().calibrationValue * 200;
  });

  const movementProgressPct = computed(() => {
    const state = sleepDetectorState();
    if (!state) return 0;
    const ratio = state.distanceInLast15Minutes / Math.max(0.0001, activeThreshold());
    return Math.max(0, Math.min(100, Math.round(ratio * 100)));
  });

  const movementWithinThreshold = computed(() => {
    const state = sleepDetectorState();
    if (!state) return true;
    return state.distanceInLast15Minutes <= activeThreshold();
  });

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

  const usesPlayerList = computed(() => {
    const cfg = disablePlayerJoinLeave();
    return (
      cfg.joinMode === "WHITELIST" ||
      cfg.joinMode === "BLACKLIST" ||
      cfg.leaveMode === "WHITELIST" ||
      cfg.leaveMode === "BLACKLIST"
    );
  });

  const playerListTitle = computed(() => {
    const cfg = disablePlayerJoinLeave();
    const hasWhitelist = cfg.joinMode === "WHITELIST" || cfg.leaveMode === "WHITELIST";
    const hasBlacklist = cfg.joinMode === "BLACKLIST" || cfg.leaveMode === "BLACKLIST";
    if (hasWhitelist && !hasBlacklist) {
      return t("invite-and-invite-requests.playerList.whitelist");
    }
    if (hasBlacklist && !hasWhitelist) {
      return t("invite-and-invite-requests.playerList.blacklist");
    }
    return t("comp.player-list.title");
  });

  const friendById = computed(() => {
    const map = new Map<string, { displayName: string; status: UserStatus }>();
    for (const friend of vrchatFriends()) {
      map.set(friend.id, { displayName: friend.displayName, status: friend.status });
    }
    return map;
  });

  const filteredFriends = computed(() => {
    const query = friendSearchQuery().trim().toLowerCase();
    const all = vrchatFriends();
    if (!query) return all;
    return all.filter(
      (friend) =>
        friend.displayName.toLowerCase().includes(query) ||
        friend.id.toLowerCase().includes(query)
    );
  });

  const visibleFriends = computed(() => filteredFriends().slice(0, MAX_RENDERED_FRIENDS));
  const hasMoreFriends = computed(() => filteredFriends().length > MAX_RENDERED_FRIENDS);

  const hrChart = computed(() => {
    if (!showHrHistory() || activeTab() !== "enable" || !enableHrCalm().enabled) return null;
    const segments = pulsoidHeartRateChart();
    if (!segments.length || (segments.length === 1 && segments[0].length < 2)) return null;
    if (segments.length === 1) return { data: segments[0], series: undefined };
    return {
      data: segments.flat(),
      series: segments.map((data, index) => ({
        key: String(index),
        data,
        y: "bpm" as const,
        area: data.length > 1,
        dot: data.length === 1,
      })),
    };
  });

  const isCalibrationOpen = computed(
    () => calibrationModalOpen() || isModalOpen("sleepDetectorCalibration")
  );

  const steamvrInitialized = computed(() => openvrStatus() === "INITIALIZED");

  const calibrationDisplayValue = computed(
    () => lastCalibratedValue() ?? detector().calibrationValue
  );

  effect(() => {
    if (!isCalibrationOpen()) {
      clearCalibrationTimer();
      return;
    }
    const mode = calibrationMode();
    if (!steamvrInitialized() && (mode === "COUNTDOWN" || mode === "CALIBRATING")) {
      clearCalibrationTimer();
      calibrationMode.set("FAILED");
    }
  });

  const openCalibrationModal = () => {
    clearCalibrationTimer();
    calibrationMode.set("INFO");
    countdownValue.set(CALIBRATION_PREP_SECONDS);
    lastCalibratedValue.set(null);
    calibrationModalOpen.set(true);
  };

  const closeCalibrationModal = () => {
    clearCalibrationTimer();
    calibrationModalOpen.set(false);
    calibrationMode.set("INFO");
    countdownValue.set(CALIBRATION_PREP_SECONDS);
    closeModal("sleepDetectorCalibration");
  };

  const finishCalibrationSample = async (runId: number) => {
    if (!steamvrInitialized()) {
      calibrationMode.set("FAILED");
      return;
    }
    try {
      const value = await calibrateSleepDetector();
      if (runId !== calibrationRunId) return;
      if (steamvrInitialized() && value > 0) {
        lastCalibratedValue.set(value);
        calibrationMode.set("DONE");
      } else {
        calibrationMode.set("FAILED");
      }
    } catch {
      if (runId !== calibrationRunId) return;
      calibrationMode.set("FAILED");
    }
  };

  const beginCalibrationCountdown = () => {
    if (!steamvrInitialized()) return;
    clearCalibrationTimer();
    const runId = calibrationRunId;
    const tickMs = Math.max(1, props.calibrationTickMs ?? 1000);

    const scheduleStillnessTick = (remaining: number) => {
      if (runId !== calibrationRunId) return;
      countdownValue.set(remaining);
      calibrationTimer = setTimeout(() => {
        calibrationTimer = null;
        if (runId !== calibrationRunId) return;
        const next = remaining - 1;
        if (next > 0) {
          scheduleStillnessTick(next);
        } else {
          countdownValue.set(0);
          void finishCalibrationSample(runId);
        }
      }, tickMs);
    };

    const schedulePrepTick = (remaining: number) => {
      if (runId !== calibrationRunId) return;
      countdownValue.set(remaining);
      calibrationTimer = setTimeout(() => {
        calibrationTimer = null;
        if (runId !== calibrationRunId) return;
        const next = remaining - 1;
        if (next > 0) {
          schedulePrepTick(next);
        } else {
          calibrationMode.set("CALIBRATING");
          scheduleStillnessTick(CALIBRATION_STILL_SECONDS);
        }
      }, tickMs);
    };

    calibrationMode.set("COUNTDOWN");
    schedulePrepTick(CALIBRATION_PREP_SECONDS);
  };

  const handleCalibrationStartAction = () => {
    if (!steamvrInitialized()) return;
    const mode = calibrationMode();
    if (mode === "INFO") {
      calibrationMode.set("PREPARE");
    } else if (mode === "PREPARE" || mode === "DONE" || mode === "FAILED") {
      beginCalibrationCountdown();
    }
  };

  const refreshFriends = async (force: boolean) => {
    if (vrchatStatus() !== "LOGGED_IN") return;
    friendLoadError.set(null);
    try {
      await listFriends(force);
    } catch {
      friendLoadError.set(t("comp.friend-selection-modal.loadingError"));
    }
  };

  const openFriendPicker = () => {
    friendSearchQuery.set("");
    friendLoadError.set(null);
    friendPickerOpen.set(true);
    void refreshFriends(false);
  };

  const togglePlayerId = (playerId: string, checked: boolean) => {
    const current = disablePlayerJoinLeave().playerIds;
    if (checked) {
      if (!current.includes(playerId)) {
        updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
          playerIds: [...current, playerId],
        });
      }
    } else {
      updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
        playerIds: current.filter((id) => id !== playerId),
      });
    }
  };

  return (
    <Pane testID="sleep-detection-page" title={t("sleep-detection.title")} padded={false}>
      <Tabs<SleepDetectionTab>
        testID="sleep-detection-tabs"
        value={activeTab()}
        onChange={(event) => activeTab.set(event.value)}
        options={[
          { value: "detection", label: t("sleep-detection.tab.detection"), icon: "activity" },
          { value: "enable", label: t("sleep-detection.tab.enabling"), icon: "sleep" },
          { value: "disable", label: t("sleep-detection.tab.disabling"), icon: "brightness" },
        ]}
      />

      <Scroll class="flex-1 min-h-0" contentClass="w-full items-center">
        <View class="w-full max-w-[960px] mx-auto p-6 gap-5">
          {/* TAB 1: DETECTION */}
          <If when={activeTab() === "detection"}>
            <View testID="sleep-detection-tab-detection" class="gap-5">
              {/* Primary sleep detection toggle */}
              <View class="gap-2.5">
                <Text class="text-(length:--type-sm) text-text-3">
                  {t("sleep-detection.sleepDetection.description")}
                </Text>

                <Card padding="none">
                  <SettingRow
                    title={t("sleep-detection.sleepDetection.automation.title")}
                    description={t("sleep-detection.sleepDetection.automation.description")}
                    onResetDefault={
                      detector().enabled !== defaultDetector.enabled
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              enabled: defaultDetector.enabled,
                            })
                        : undefined
                    }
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
                    <View class="px-3 pb-3">
                      <Alert
                        testID="sleep-detector-calibration-warning"
                        tone="warning"
                        description={stripMarkup(
                          t("sleep-detection.sleepDetection.automation.calibrationPending.title")
                        )}
                        action={
                          <Button
                            testID="sleep-detector-calibration-warning-btn"
                            size="sm"
                            variant="secondary"
                            label={t(
                              "sleep-detection.sleepDetection.automation.calibrationPending.calibrate"
                            )}
                            onPress={openCalibrationModal}
                          />
                        }
                      />
                    </View>
                  </If>
                </Card>
              </View>

              {/* Configuration section */}
              <View class="gap-2.5">
                <Text role="header" class="text-(length:--type-lg) font-normal text-foreground">
                  {t("sleep-detection.sleepDetection.configuration.title")}
                </Text>

                <Card padding="none">
                  <SettingRow
                    title={t("sleep-detection.modals.enableForSleepDetector.calibration.title")}
                    description={t(
                      "sleep-detection.modals.enableForSleepDetector.calibration.description"
                    )}
                  >
                    <View class="flex-row items-center gap-2">
                      <Badge
                        size="sm"
                        tone="default"
                        label={`${t("sleep-detection.modals.sleepDetectorCalibration.currentCalibration")} ${detector().calibrationValue.toFixed(4)}`}
                      />
                      <Button
                        testID="open-calibration-modal-btn"
                        variant="primary"
                        size="sm"
                        label={t("sleep-detection.modals.enableForSleepDetector.calibration.action")}
                        onPress={openCalibrationModal}
                      />
                    </View>
                  </SettingRow>

                  <Divider />

                  <SettingRow
                    title={t("sleep-detection.modals.enableForSleepDetector.sensitivity.title")}
                    description={t(
                      "sleep-detection.modals.enableForSleepDetector.sensitivity.description"
                    )}
                    onResetDefault={
                      detector().sensitivity !== defaultDetector.sensitivity
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              sensitivity: defaultDetector.sensitivity,
                            })
                        : undefined
                    }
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
                    title={t("sleep-detection.modals.enableForSleepDetector.sleepCheck.title")}
                    description={stripMarkup(
                      t("sleep-detection.modals.enableForSleepDetector.sleepCheck.description")
                    )}
                    onResetDefault={
                      detector().sleepCheck !== defaultDetector.sleepCheck
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              sleepCheck: defaultDetector.sleepCheck,
                            })
                        : undefined
                    }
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
                    title={t("sleep-detection.modals.enableForSleepDetector.timeWindow.title")}
                    description={t(
                      "sleep-detection.modals.enableForSleepDetector.timeWindow.description"
                    )}
                    onResetDefault={
                      detector().activationWindow !== defaultDetector.activationWindow ||
                      detector().activationWindowStart[0] !== defaultDetector.activationWindowStart[0] ||
                      detector().activationWindowStart[1] !== defaultDetector.activationWindowStart[1] ||
                      detector().activationWindowEnd[0] !== defaultDetector.activationWindowEnd[0] ||
                      detector().activationWindowEnd[1] !== defaultDetector.activationWindowEnd[1]
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              activationWindow: defaultDetector.activationWindow,
                              activationWindowStart: [...defaultDetector.activationWindowStart],
                              activationWindowEnd: [...defaultDetector.activationWindowEnd],
                            })
                        : undefined
                    }
                    bottom={
                      <If when={detector().activationWindow}>
                        <View class="flex-row flex-wrap items-center gap-3 pt-1">
                          <TimeInput
                            testID="sleep-detector-window-start"
                            accessibilityLabel={t(
                              "sleep-detection.modals.enableForSleepDetector.timeWindow.title"
                            )}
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
                            accessibilityLabel={t(
                              "sleep-detection.modals.enableForSleepDetector.timeWindow.title"
                            )}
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
                          ...(event.checked
                            ? {}
                            : {
                                activationWindowStart: [...defaultDetector.activationWindowStart],
                                activationWindowEnd: [...defaultDetector.activationWindowEnd],
                              }),
                        })
                      }
                    />
                  </SettingRow>

                  <Divider />

                  {/* Compact Live HMD Movement & Threshold Monitor */}
                  <View testID="sleep-detector-live-monitor" class="p-3 gap-3 bg-surface-0/70">
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="flex-row items-center gap-2 min-w-0">
                        <Icon name="headset" size={15} tone="primary" />
                        <Text class="text-(length:--type-sm) font-medium text-foreground">
                          {t("comp.device-list.category.HMD")}
                        </Text>
                        <Badge
                          testID="sleeping-pose-badge"
                          size="sm"
                          icon="bed"
                          tone={sleepingPoseTone(sleepingPose())}
                          label={sleepingPoseLabel(sleepingPose())}
                        />
                      </View>
                      <Badge
                        testID="sleep-detector-active-threshold"
                        size="sm"
                        tone="primary"
                        label={`${t(
                          `sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${detector().sensitivity}`
                        )} · ${activeThreshold().toFixed(2)}`}
                      />
                    </View>

                    <If
                      when={steamvrInitialized() && sleepDetectorState() !== null}
                      else={
                        <Text class="text-(length:--type-xs) text-text-3">
                          {t(`comp.main-status-bar.steamvr.${openvrStatus()}`)}
                        </Text>
                      }
                    >
                      <View class="gap-2">
                        <View class="flex-row flex-wrap items-center justify-between gap-4">
                          <View class="flex-row items-center gap-2">
                            <Text class="text-(length:--type-xs) text-text-3">
                              {`10 ${t("shared.time.seconds")}`}
                            </Text>
                            <Text
                              testID="sleep-detector-distance-10s"
                              class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                            >
                              {sleepDetectorState()!.distanceInLast10Seconds.toFixed(4)}
                            </Text>
                          </View>

                          <View class="flex-row items-center gap-2">
                            <Text class="text-(length:--type-xs) text-text-3">
                              {`15 ${t("shared.time.minutes")}`}
                            </Text>
                            <Text
                              testID="sleep-detector-distance-15m"
                              class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                            >
                              {`${sleepDetectorState()!.distanceInLast15Minutes.toFixed(2)} / ${activeThreshold().toFixed(2)}`}
                            </Text>
                          </View>
                        </View>

                        <View class="h-1.5 w-full rounded-full bg-surface-3 overflow-hidden">
                          <View
                            class={`h-full rounded-full ${
                              movementWithinThreshold() ? "bg-success" : "bg-warning"
                            }`}
                            style={{ width: `${movementProgressPct()}%` }}
                          />
                        </View>
                      </View>
                    </If>

                    <View class="flex-row flex-wrap items-center gap-1.5">
                      <Each of={thresholdValues()} key={(entry) => entry.sensitivity}>
                        {(entry) => (
                          <View
                            testID={`sleep-detector-threshold-${entry().sensitivity}`}
                            class={`rounded-sm px-2 py-0.5 flex-row items-center gap-1 ${
                              entry().active
                                ? "bg-primary/20 border border-primary/40"
                                : "bg-surface-1"
                            }`}
                          >
                            <Text
                              class={`text-(length:--type-xs) ${
                                entry().active ? "font-medium text-foreground" : "text-text-3"
                              }`}
                            >
                              {t(
                                `sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${entry().sensitivity}`
                              )}
                            </Text>
                            <Text
                              class={`font-mono text-(length:--type-xs) tabular-nums ${
                                entry().active ? "text-primary" : "text-text-4"
                              }`}
                            >
                              {entry().threshold.toFixed(2)}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </Card>
              </View>

              {/* Always-visible Advanced Tweaks section */}
              <View testID="sleep-detector-advanced-section" class="gap-2.5">
                <View class="gap-1">
                  <Text role="header" class="text-(length:--type-lg) font-normal text-foreground">
                    {t("sleep-detection.sleepDetection.advanced.title")}
                  </Text>
                  <Text class="text-(length:--type-sm) text-text-3">
                    {t("sleep-detection.sleepDetection.advanced.description")}
                  </Text>
                </View>

                <Card padding="none">
                  <SettingRow
                    title={t(
                      "sleep-detection.modals.enableForSleepDetector.detectionWindow.title"
                    )}
                    description={t(
                      "sleep-detection.modals.enableForSleepDetector.detectionWindow.description"
                    )}
                    onResetDefault={
                      detector().detectionWindowMinutes !== defaultDetector.detectionWindowMinutes
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              detectionWindowMinutes: defaultDetector.detectionWindowMinutes,
                            })
                        : undefined
                    }
                  >
                    <View class="flex-row items-center gap-3 w-56">
                      <View class="flex-1 min-w-0">
                        <Slider
                          testID="sleep-detector-window-minutes"
                          accessibilityLabel={t(
                            "sleep-detection.modals.enableForSleepDetector.detectionWindow.title"
                          )}
                          min={15}
                          max={60}
                          step={1}
                          value={detector().detectionWindowMinutes}
                          onChange={(event) => {
                            const raw = Array.isArray(event.value) ? event.value[0] : event.value;
                            if (Number.isFinite(raw)) {
                              updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                                detectionWindowMinutes: Math.max(15, Math.min(60, Math.round(raw))),
                              });
                            }
                          }}
                        />
                      </View>
                      <Text
                        testID="sleep-detector-window-minutes-value"
                        class="w-14 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground"
                      >
                        {`${detector().detectionWindowMinutes} ${t(
                          "sleep-detection.modals.enableForSleepDetector.detectionWindow.unit"
                        )}`}
                      </Text>
                    </View>
                  </SettingRow>

                  <Divider />

                  <SettingRow
                    title={t(
                      "sleep-detection.modals.enableForSleepDetector.considerControllerPresence.title"
                    )}
                    description={t(
                      "sleep-detection.modals.enableForSleepDetector.considerControllerPresence.description"
                    )}
                    onResetDefault={
                      detector().considerControllerPresence !==
                      defaultDetector.considerControllerPresence
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              considerControllerPresence:
                                defaultDetector.considerControllerPresence,
                            })
                        : undefined
                    }
                  >
                    <Switch
                      testID="sleep-detector-controller-presence-switch"
                      accessibilityLabel={t(
                        "sleep-detection.modals.enableForSleepDetector.considerControllerPresence.title"
                      )}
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
                    title={t(
                      "sleep-detection.modals.enableForSleepDetector.considerSleepingPose.title"
                    )}
                    description={t(
                      "sleep-detection.modals.enableForSleepDetector.considerSleepingPose.description"
                    )}
                    onResetDefault={
                      detector().considerSleepingPose !== defaultDetector.considerSleepingPose
                        ? () =>
                            updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                              considerSleepingPose: defaultDetector.considerSleepingPose,
                            })
                        : undefined
                    }
                  >
                    <Switch
                      testID="sleep-detector-pose-switch"
                      accessibilityLabel={t(
                        "sleep-detection.modals.enableForSleepDetector.considerSleepingPose.title"
                      )}
                      checked={detector().considerSleepingPose}
                      onChange={(event) =>
                        updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
                          considerSleepingPose: event.checked,
                        })
                      }
                    />
                  </SettingRow>
                </Card>
              </View>
            </View>
          </If>

          {/* TAB 2: SLEEP ENABLE */}
          <If when={activeTab() === "enable"}>
            <View testID="sleep-detection-tab-enable" class="gap-3">
              <Text class="text-(length:--type-sm) text-text-3">
                {t("sleep-detection.enableAutomations.description")}
              </Text>

              <Card testID="sleep-enable-settings-card" padding="none">
                {/* 1. At Time */}
                <SettingRow
                  testID="enable-row-at-time"
                  title={t("sleep-detection.enableAutomations.atTime")}
                  description={
                    enableAtTime().enabled && enableAtTime().time
                      ? `${t("sleep-detection.modals.enableAtTime.time")}: ${enableAtTime().time}`
                      : t("sleep-detection.modals.enableAtTime.description")
                  }
                  onResetDefault={
                    enableAtTime().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_TIME.enabled ||
                    enableAtTime().time !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_TIME.time
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_ENABLE_AT_TIME", {
                            enabled: AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_TIME.enabled,
                            time: AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_TIME.time,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="enable-at-time-switch"
                    accessibilityLabel={t("sleep-detection.enableAutomations.atTime")}
                    checked={enableAtTime().enabled}
                    onChange={(event) =>
                      updateAutomationConfig("SLEEP_MODE_ENABLE_AT_TIME", {
                        enabled: event.checked,
                      })
                    }
                  />
                </SettingRow>
                <If when={enableAtTime().enabled}>
                  <SettingRowGroup class="mb-2">
                    <SettingRow compact title={t("sleep-detection.modals.enableAtTime.time")}>
                      <TimeInput
                        testID="enable-at-time-input"
                        accessibilityLabel={t("sleep-detection.enableAutomations.atTime")}
                        value={enableAtTime().time}
                        onChange={(event) =>
                          updateAutomationConfig("SLEEP_MODE_ENABLE_AT_TIME", {
                            time: event.value,
                          })
                        }
                      />
                    </SettingRow>
                  </SettingRowGroup>
                </If>

                <Divider />

                {/* 2. Battery Percentage */}
                <SettingRow
                  testID="enable-row-battery"
                  title={stripMarkup(
                    t("sleep-detection.enableAutomations.atBatteryPercentage", {
                      value: enableAtBattery().threshold,
                    })
                  )}
                  description={t("sleep-detection.modals.enableAtBatteryPercentage.whenA")}
                  onResetDefault={
                    enableAtBattery().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE.enabled ||
                    enableAtBattery().threshold !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE.threshold
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE
                                .enabled,
                            threshold:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE
                                .threshold,
                            triggerClasses: [
                              ...AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE
                                .triggerClasses,
                            ],
                          })
                      : undefined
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
                <If when={enableAtBattery().enabled}>
                  <SettingRowGroup class="mb-2">
                    <View class="px-4 py-2.5 gap-3">
                      <View class="flex-row flex-wrap items-center gap-4">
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
                      </View>
                      <View class="flex-row items-center gap-3">
                        <Text class="text-(length:--type-xs) text-text-3">
                          {t("sleep-detection.modals.enableAtBatteryPercentage.fallsBelow")}
                        </Text>
                        <View class="flex-1 max-w-64">
                          <Slider
                            testID="enable-battery-threshold-input"
                            accessibilityLabel={t(
                              "sleep-detection.modals.enableAtBatteryPercentage.fallsBelow"
                            )}
                            min={5}
                            max={95}
                            step={1}
                            value={enableAtBattery().threshold}
                            onChange={(event) => {
                              const raw = Array.isArray(event.value) ? event.value[0] : event.value;
                              if (Number.isFinite(raw)) {
                                updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
                                  threshold: Math.max(5, Math.min(95, Math.round(raw))),
                                });
                              }
                            }}
                          />
                        </View>
                        <Text class="w-11 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {`${enableAtBattery().threshold}%`}
                        </Text>
                      </View>
                    </View>
                  </SettingRowGroup>
                </If>

                <Divider />

                {/* 3. Controllers Powered Off */}
                <SettingRow
                  testID="enable-row-controllers-off"
                  title={t("sleep-detection.enableAutomations.onControllersPoweredOff.title")}
                  onResetDefault={
                    enableControllersOff().enabled !==
                    AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF.enabled
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT
                                .SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF.enabled,
                          })
                      : undefined
                  }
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
                  <View class="px-4 pb-3">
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
                          label={t(
                            "sleep-detection.enableAutomations.onControllersPoweredOff.batteryLevelAutomationConflict.action"
                          )}
                          onPress={() => navigate("powerAutomations")}
                        />
                      }
                    />
                  </View>
                </If>

                <Divider />

                {/* 4. Heart-Rate Calm Period */}
                <SettingRow
                  testID="enable-row-hr-calm"
                  title={t("sleep-detection.enableAutomations.onHeartRateCalmPeriod.title")}
                  description={stripMarkup(
                    t("sleep-detection.enableAutomations.onHeartRateCalmPeriod.description")
                  )}
                  onResetDefault={
                    enableHrCalm().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
                        .enabled ||
                    enableHrCalm().heartRateThreshold !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
                        .heartRateThreshold ||
                    enableHrCalm().periodDuration !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
                        .periodDuration
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
                                .enabled,
                            heartRateThreshold:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
                                .heartRateThreshold,
                            periodDuration:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD
                                .periodDuration,
                          })
                      : undefined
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
                <If when={enableHrCalm().enabled}>
                  <SettingRowGroup class="mb-2">
                    <View class="px-4 py-3 gap-3">
                      <View class="flex-row items-center justify-between gap-3">
                        <View class="min-w-0 flex-1 gap-0.5">
                          <Text class="text-(length:--type-sm) text-foreground">
                            {t("sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.title")}
                          </Text>
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {t(
                              "sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.description"
                            )}
                          </Text>
                        </View>
                        <View class="flex-row items-center gap-2 w-56 shrink-0">
                          <View class="flex-1 min-w-0">
                            <Slider
                              testID="enable-hr-bpm-input"
                              accessibilityLabel={t(
                                "sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.title"
                              )}
                              min={20}
                              max={100}
                              step={1}
                              value={Math.max(20, Math.min(100, enableHrCalm().heartRateThreshold))}
                              onChange={(event) => {
                                const raw = Array.isArray(event.value) ? event.value[0] : event.value;
                                if (Number.isFinite(raw)) {
                                  updateAutomationConfig(
                                    "SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD",
                                    {
                                      heartRateThreshold: Math.max(
                                        20,
                                        Math.min(100, Math.round(raw))
                                      ),
                                    }
                                  );
                                }
                              }}
                            />
                          </View>
                          <Text class="w-16 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                            {`${enableHrCalm().heartRateThreshold} ${t("sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.unit")}`}
                          </Text>
                        </View>
                      </View>

                      <View class="flex-row items-center justify-between gap-3">
                        <View class="min-w-0 flex-1 gap-0.5">
                          <Text class="text-(length:--type-sm) text-foreground">
                            {t("sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.title")}
                          </Text>
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {t(
                              "sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.description"
                            )}
                          </Text>
                        </View>
                        <View class="flex-row items-center gap-2 w-56 shrink-0">
                          <View class="flex-1 min-w-0">
                            <Slider
                              testID="enable-hr-duration-input"
                              accessibilityLabel={t(
                                "sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.title"
                              )}
                              min={1}
                              max={60}
                              step={1}
                              value={Math.max(
                                1,
                                Math.min(60, Math.round(enableHrCalm().periodDuration / 60_000))
                              )}
                              onChange={(event) => {
                                const raw = Array.isArray(event.value) ? event.value[0] : event.value;
                                if (Number.isFinite(raw)) {
                                  const mins = Math.max(1, Math.min(60, Math.round(raw)));
                                  updateAutomationConfig(
                                    "SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD",
                                    {
                                      periodDuration: mins * 60_000,
                                    }
                                  );
                                }
                              }}
                            />
                          </View>
                          <Text class="w-16 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                            {`${Math.max(1, Math.round(enableHrCalm().periodDuration / 60_000))} ${t("sleep-detection.modals.enableOnHeartRateCalmPeriod.duration.unit")}`}
                          </Text>
                        </View>
                      </View>

                      <View class="flex-row flex-wrap items-center justify-between gap-2 pt-1">
                        <View class="flex-row items-center gap-2">
                          <Badge
                            testID="sleep-detection-bpm-badge"
                            icon="heart-pulse"
                            tone={pulsoidHeartRate() !== null ? "primary" : "secondary"}
                            label={
                              pulsoidHeartRate() !== null
                                ? `${pulsoidHeartRate()} ${t("sleep-detection.modals.enableOnHeartRateCalmPeriod.bpm.unit")}`
                                : pulsoidConnected()
                                  ? t("comp.main-status-bar.active")
                                  : t("comp.main-status-bar.inactive")
                            }
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            label={t("comp.dashboard-navbar.settings.integrations")}
                            onPress={() => navigate("settingsIntegrations")}
                          />
                        </View>
                        <Button
                          testID="sleep-detection-toggle-hr-history-btn"
                          size="sm"
                          variant="secondary"
                          icon="activity"
                          label={
                            showHrHistory()
                              ? t(
                                  "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.actionHide"
                                )
                              : t(
                                  "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.actionShow"
                                )
                          }
                          onPress={() => showHrHistory.update((v) => !v)}
                        />
                      </View>

                      <If when={showHrHistory()}>
                        <View testID="sleep-detection-telemetry-card" class="pt-1">
                          <If
                            when={hrChart() !== null}
                            else={
                              <EmptyState
                                testID="sleep-detection-hr-empty"
                                icon="heart-pulse"
                                title={t(
                                  "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.title"
                                )}
                                description={t(
                                  "sleep-detection.modals.enableOnHeartRateCalmPeriod.notEnoughData"
                                )}
                              />
                            }
                          >
                            <LineChart<PulsoidHeartRateSample>
                              testID="sleep-detection-hr-chart"
                              data={hrChart()?.data ?? []}
                              series={hrChart()?.series}
                              x="timestamp"
                              xScale={{ type: "linear" }}
                              y="bpm"
                              curve="linear"
                              area
                              tone="primary"
                              xFormat={formatChartTime}
                              yFormat={(value) => `${Math.round(value)}`}
                              accessibilityLabel={t(
                                "sleep-detection.modals.enableOnHeartRateCalmPeriod.viewHistory.title"
                              )}
                            />
                          </If>
                        </View>
                      </If>
                    </View>
                  </SettingRowGroup>
                </If>
              </Card>
            </View>
          </If>

          {/* TAB 3: SLEEP DISABLE */}
          <If when={activeTab() === "disable"}>
            <View testID="sleep-detection-tab-disable" class="gap-3">
              <Text class="text-(length:--type-sm) text-text-3">
                {t("sleep-detection.disableAutomations.description")}
              </Text>

              <Card testID="sleep-disable-settings-card" padding="none">
                {/* 1. At Time */}
                <SettingRow
                  testID="disable-row-at-time"
                  title={t("sleep-detection.disableAutomations.atTime")}
                  description={
                    disableAtTime().enabled && disableAtTime().time
                      ? `${t("sleep-detection.modals.disableAtTime.time")}: ${disableAtTime().time}`
                      : t("sleep-detection.modals.disableAtTime.description")
                  }
                  onResetDefault={
                    disableAtTime().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AT_TIME.enabled ||
                    disableAtTime().time !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AT_TIME.time
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_AT_TIME", {
                            enabled: AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AT_TIME.enabled,
                            time: AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AT_TIME.time,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="disable-at-time-switch"
                    accessibilityLabel={t("sleep-detection.disableAutomations.atTime")}
                    checked={disableAtTime().enabled}
                    onChange={(event) =>
                      updateAutomationConfig("SLEEP_MODE_DISABLE_AT_TIME", {
                        enabled: event.checked,
                      })
                    }
                  />
                </SettingRow>
                <If when={disableAtTime().enabled}>
                  <SettingRowGroup class="mb-2">
                    <SettingRow compact title={t("sleep-detection.modals.disableAtTime.time")}>
                      <TimeInput
                        testID="disable-at-time-input"
                        accessibilityLabel={t("sleep-detection.disableAutomations.atTime")}
                        value={disableAtTime().time}
                        onChange={(event) =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_AT_TIME", {
                            time: event.value,
                          })
                        }
                      />
                    </SettingRow>
                  </SettingRowGroup>
                </If>

                <Divider />

                {/* 2. After Duration */}
                <SettingRow
                  testID="disable-row-after-time"
                  title={t("sleep-detection.disableAutomations.afterTime.title")}
                  description={
                    disableAfterTime().duration
                      ? formatDurationSummary(disableAfterTime().duration)
                      : t("sleep-detection.modals.disableAfterTime.description")
                  }
                  onResetDefault={
                    disableAfterTime().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AFTER_TIME.enabled ||
                    disableAfterTime().duration !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AFTER_TIME.duration
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AFTER_TIME.enabled,
                            duration:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_AFTER_TIME.duration,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="disable-after-time-switch"
                    accessibilityLabel={t("sleep-detection.disableAutomations.afterTime.title")}
                    checked={disableAfterTime().enabled}
                    onChange={(event) =>
                      updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", {
                        enabled: event.checked,
                      })
                    }
                  />
                </SettingRow>
                <If when={disableAfterTime().enabled}>
                  <SettingRowGroup class="mb-2">
                    <SettingRow compact title={t("sleep-detection.modals.disableAfterTime.time")}>
                      <TimeInput
                        testID="disable-after-time-input"
                        accessibilityLabel={t("sleep-detection.modals.disableAfterTime.time")}
                        value={disableAfterTime().duration}
                        onChange={(event) =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", {
                            duration: event.value,
                          })
                        }
                      />
                    </SettingRow>
                  </SettingRowGroup>
                </If>

                <Divider />

                {/* 3. Device Power-On */}
                <SettingRow
                  testID="disable-row-device-poweron"
                  title={t("sleep-detection.disableAutomations.onDevicePowerOn")}
                  description={t("sleep-detection.modals.disableOnDevicePowerOn.whenTurningOn")}
                  onResetDefault={
                    disableDevicePowerOn().enabled !==
                    AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON.enabled
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON
                                .enabled,
                            triggerClasses: [
                              ...AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON
                                .triggerClasses,
                            ],
                          })
                      : undefined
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
                <If when={disableDevicePowerOn().enabled}>
                  <SettingRowGroup class="mb-2">
                    <View class="flex-row flex-wrap items-center gap-4 px-4 py-2.5">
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
                  </SettingRowGroup>
                </If>

                <Divider />

                {/* 4. On SteamVR Stop */}
                <SettingRow
                  testID="disable-row-steamvr-stop"
                  title={t("sleep-detection.disableAutomations.onSteamVRStop")}
                  onResetDefault={
                    steamvrStatusConfig().disableOnSteamVRStop !==
                    AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS
                      .disableOnSteamVRStop
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS", {
                            disableOnSteamVRStop:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS
                                .disableOnSteamVRStop,
                          })
                      : undefined
                  }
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

                <Divider />

                {/* 5. Upright Pose */}
                <SettingRow
                  testID="disable-row-upright-pose"
                  title={t("sleep-detection.disableAutomations.onUprightPose")}
                  description={t("sleep-detection.modals.disableForUprightPose.description")}
                  onResetDefault={
                    disableUprightPose().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE.enabled ||
                    disableUprightPose().duration !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE.duration
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE
                                .enabled,
                            duration:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE
                                .duration,
                          })
                      : undefined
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
                <If when={disableUprightPose().enabled}>
                  <SettingRowGroup class="mb-2">
                    <SettingRow
                      compact
                      title={t("sleep-detection.modals.disableForUprightPose.duration.title")}
                      description={t(
                        "sleep-detection.modals.disableForUprightPose.duration.description"
                      )}
                    >
                      <View class="flex-row items-center gap-2 w-52">
                        <View class="flex-1 min-w-0">
                          <Slider
                            testID="disable-upright-duration-input"
                            accessibilityLabel={t(
                              "sleep-detection.modals.disableForUprightPose.duration.title"
                            )}
                            min={1}
                            max={59}
                            step={1}
                            value={Math.max(
                              1,
                              Math.min(59, Math.round(disableUprightPose().duration / 1000))
                            )}
                            onChange={(event) => {
                              const raw = Array.isArray(event.value) ? event.value[0] : event.value;
                              if (Number.isFinite(raw)) {
                                const sec = Math.max(1, Math.min(59, Math.round(raw)));
                                updateAutomationConfig("SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE", {
                                  duration: sec * 1000,
                                });
                              }
                            }}
                          />
                        </View>
                        <Text class="w-16 text-right font-mono text-(length:--type-xs) tabular-nums text-foreground">
                          {`${Math.max(1, Math.round(disableUprightPose().duration / 1000))} ${t("shared.time.seconds")}`}
                        </Text>
                      </View>
                    </SettingRow>
                  </SettingRowGroup>
                </If>

                <Divider />

                {/* 6. Player Join / Leave + Friend Whitelist/Blacklist */}
                <SettingRow
                  testID="disable-row-player-joinleave"
                  title={t("sleep-detection.disableAutomations.onPlayerJoinOrLeave")}
                  description={t("sleep-detection.modals.disableForPlayerJoinLeave.description")}
                  onResetDefault={
                    disablePlayerJoinLeave().enabled !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                        .enabled ||
                    disablePlayerJoinLeave().joinMode !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                        .joinMode ||
                    disablePlayerJoinLeave().leaveMode !==
                      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE.leaveMode
                      ? () =>
                          updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                            enabled:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                                .enabled,
                            joinMode:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                                .joinMode,
                            leaveMode:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                                .leaveMode,
                            onlyWhenPreviouslyAlone:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                                .onlyWhenPreviouslyAlone,
                            onlyWhenLeftAlone:
                              AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE
                                .onlyWhenLeftAlone,
                          })
                      : undefined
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
                <If when={disablePlayerJoinLeave().enabled}>
                  <SettingRowGroup class="mb-2">
                    <View class="gap-3 p-3">
                      <View class="rounded-(--radius) bg-surface-1 overflow-hidden">
                        <SettingRow
                          compact
                          title={t("sleep-detection.modals.disableForPlayerJoinLeave.onJoin.title")}
                        >
                          <Select
                            testID="disable-player-join-mode"
                            class="w-48"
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
                                updateAutomationConfig(
                                  "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE",
                                  { joinMode: matched }
                                );
                              }
                            }}
                          />
                        </SettingRow>
                        <Divider />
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
                            accessibilityLabel={t(
                              "sleep-detection.modals.disableForPlayerJoinLeave.onlyWhenPreviouslyAlone.title"
                            )}
                            checked={disablePlayerJoinLeave().onlyWhenPreviouslyAlone}
                            onChange={(event) =>
                              updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                                onlyWhenPreviouslyAlone: event.checked,
                              })
                            }
                          />
                        </SettingRow>
                      </View>

                      <View class="rounded-(--radius) bg-surface-1 overflow-hidden">
                        <SettingRow
                          compact
                          title={t("sleep-detection.modals.disableForPlayerJoinLeave.onLeave.title")}
                        >
                          <Select
                            testID="disable-player-leave-mode"
                            class="w-48"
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
                                updateAutomationConfig(
                                  "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE",
                                  { leaveMode: matched }
                                );
                              }
                            }}
                          />
                        </SettingRow>
                        <Divider />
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
                            accessibilityLabel={t(
                              "sleep-detection.modals.disableForPlayerJoinLeave.onlyWhenLeftAlone.title"
                            )}
                            checked={disablePlayerJoinLeave().onlyWhenLeftAlone}
                            onChange={(event) =>
                              updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
                                onlyWhenLeftAlone: event.checked,
                              })
                            }
                          />
                        </SettingRow>
                      </View>

                      {/* VRChat Friend Whitelist / Blacklist Picker */}
                      <If when={usesPlayerList()}>
                        <View testID="disable-player-list-section" class="gap-2.5 pt-1">
                          <View class="flex-row flex-wrap items-center justify-between gap-2">
                            <View class="flex-row items-center gap-2">
                              <Text class="text-(length:--type-sm) font-medium text-foreground">
                                {playerListTitle()}
                              </Text>
                              <Badge
                                testID="disable-player-list-count"
                                size="sm"
                                tone="secondary"
                                label={String(disablePlayerJoinLeave().playerIds.length)}
                              />
                            </View>
                            <View class="flex-row flex-wrap items-center gap-2">
                              <Button
                                testID="disable-player-add-friends-btn"
                                variant="secondary"
                                size="sm"
                                icon="add"
                                label={t("comp.player-list.addFriends")}
                                onPress={openFriendPicker}
                              />
                              <Button
                                testID="disable-player-clear-btn"
                                variant="ghost"
                                size="sm"
                                icon="delete"
                                label={t("comp.player-list.clearPlayers")}
                                disabled={disablePlayerJoinLeave().playerIds.length === 0}
                                onPress={() =>
                                  updateAutomationConfig(
                                    "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE",
                                    { playerIds: [] }
                                  )
                                }
                              />
                            </View>
                          </View>

                          <If when={vrchatStatus() !== "LOGGED_IN"}>
                            <Alert
                              testID="disable-player-vrc-login-alert"
                              tone="warning"
                              description={t("shared.common.vrcLoginRequired")}
                              action={
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon="log-in"
                                  label={t("shared.modals.login")}
                                  onPress={() => openModal("vrchatLogin")}
                                />
                              }
                            />
                          </If>

                          <If
                            when={disablePlayerJoinLeave().playerIds.length > 0}
                            else={
                              <Text
                                testID="disable-player-list-empty"
                                class="text-(length:--type-xs) text-text-3 py-1"
                              >
                                {t("comp.player-list.noPlayersAdded")}
                              </Text>
                            }
                          >
                            <View class="gap-1.5">
                              <Each of={disablePlayerJoinLeave().playerIds} key={(id) => id}>
                                {(playerId) => {
                                  const info = () => friendById().get(playerId());
                                  const displayName = () => info()?.displayName ?? playerId();
                                  return (
                                    <View
                                      testID={`disable-player-row-${playerId()}`}
                                      class="flex-row items-center justify-between gap-2 rounded-(--radius) bg-surface-1 px-3 py-1.5"
                                    >
                                      <View class="min-w-0 flex-1 flex-row items-center gap-2">
                                        <StatusDot
                                          status={
                                            info() ? vrcStatusDotKind(info()!.status) : "offline"
                                          }
                                          size="sm"
                                        />
                                        <Text class="min-w-0 flex-1 truncate text-(length:--type-sm) text-foreground">
                                          {displayName()}
                                        </Text>
                                      </View>
                                      <IconButton
                                        testID={`disable-player-remove-${playerId()}`}
                                        icon="close"
                                        size="sm"
                                        accessibilityLabel={`${t("shared.modals.close")} ${displayName()}`}
                                        onPress={() => togglePlayerId(playerId(), false)}
                                      />
                                    </View>
                                  );
                                }}
                              </Each>
                            </View>
                          </If>
                        </View>
                      </If>
                    </View>
                  </SettingRowGroup>
                </If>
              </Card>
            </View>
          </If>
        </View>
      </Scroll>

      {/* 6-Stage 15-Second Guided VR Calibration Modal */}
      <Dialog
        testID="sleep-detector-calibration-modal"
        open={isCalibrationOpen()}
        size="lg"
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
            <If when={calibrationMode() === "INFO" || calibrationMode() === "PREPARE"}>
              <Button
                testID="calibration-cancel-btn"
                variant="secondary"
                size="sm"
                label={t("shared.modals.cancel")}
                onPress={closeCalibrationModal}
              />
              <Button
                testID="calibration-start-btn"
                variant="primary"
                size="sm"
                disabled={!steamvrInitialized()}
                label={t("sleep-detection.modals.sleepDetectorCalibration.startCalibration")}
                onPress={handleCalibrationStartAction}
              />
            </If>

            <If when={calibrationMode() === "COUNTDOWN" || calibrationMode() === "CALIBRATING"}>
              <Button
                testID="calibration-cancel-btn"
                variant="secondary"
                size="sm"
                label={t("shared.modals.cancel")}
                onPress={closeCalibrationModal}
              />
            </If>

            <If when={calibrationMode() === "DONE"}>
              <Button
                testID="calibration-restart-btn"
                variant="secondary"
                size="sm"
                disabled={!steamvrInitialized()}
                label={t("sleep-detection.modals.sleepDetectorCalibration.restartCalibration")}
                onPress={handleCalibrationStartAction}
              />
              <Button
                testID="calibration-close-btn"
                variant="primary"
                size="sm"
                label={t("shared.modals.close")}
                onPress={closeCalibrationModal}
              />
            </If>

            <If when={calibrationMode() === "FAILED"}>
              <Button
                testID="calibration-close-btn"
                variant="secondary"
                size="sm"
                label={t("shared.modals.close")}
                onPress={closeCalibrationModal}
              />
              <Button
                testID="calibration-restart-btn"
                variant="primary"
                size="sm"
                disabled={!steamvrInitialized()}
                label={t("sleep-detection.modals.sleepDetectorCalibration.restartCalibration")}
                onPress={handleCalibrationStartAction}
              />
            </If>
          </>
        }
      >
        {/* Stage 1: INFO */}
        <If when={calibrationMode() === "INFO"}>
          <View testID="calibration-stage-INFO" class="gap-3">
            <Text class="text-(length:--type-sm) text-text-2">
              {t("sleep-detection.modals.sleepDetectorCalibration.info.intro")}
            </Text>

            <View class="rounded-(--radius) bg-surface-0 p-3 gap-1.5">
              <Text class="text-(length:--type-xs) font-semibold text-foreground">
                {t("sleep-detection.modals.sleepDetectorCalibration.info.stepPrefix")}
              </Text>
              <Text class="text-(length:--type-xs) text-text-3">
                {`1. ${t("sleep-detection.modals.sleepDetectorCalibration.info.step.one")}`}
              </Text>
              <Text class="text-(length:--type-xs) text-text-3">
                {`2. ${t("sleep-detection.modals.sleepDetectorCalibration.info.step.two")}`}
              </Text>
              <Text class="text-(length:--type-xs) text-text-3">
                {`3. ${t("sleep-detection.modals.sleepDetectorCalibration.info.step.three")}`}
              </Text>
            </View>

            <Text class="text-(length:--type-sm) text-text-3">
              {t("sleep-detection.modals.sleepDetectorCalibration.info.stepSuffix")}
            </Text>

            <View class="flex-row items-center justify-between gap-2 rounded-(--radius) bg-surface-1 px-3 py-2">
              <Text class="text-(length:--type-xs) text-text-3">
                {t("sleep-detection.modals.sleepDetectorCalibration.currentCalibration")}
              </Text>
              <Text
                testID="calibration-current-value"
                class="font-mono text-(length:--type-sm) font-semibold tabular-nums text-foreground"
              >
                {calibrationDisplayValue().toFixed(4)}
              </Text>
            </View>

            <If when={!steamvrInitialized()}>
              <Alert
                testID="calibration-no-steamvr-alert"
                tone="destructive"
                description={t("sleep-detection.modals.sleepDetectorCalibration.noSteamVR")}
              />
            </If>
          </View>
        </If>

        {/* Stage 2: PREPARE */}
        <If when={calibrationMode() === "PREPARE"}>
          <View testID="calibration-stage-PREPARE" class="items-center justify-center gap-3 py-6 px-4">
            <Icon name="headset" size={32} tone="primary" />
            <Text class="text-center text-(length:--type-xl) font-medium text-foreground">
              {t("sleep-detection.modals.sleepDetectorCalibration.prepare.instruction")}
            </Text>
            <Text class="text-center text-(length:--type-sm) text-text-3 max-w-md">
              {t("sleep-detection.modals.sleepDetectorCalibration.prepare.note")}
            </Text>
            <If when={!steamvrInitialized()}>
              <Alert
                testID="calibration-no-steamvr-alert"
                tone="destructive"
                class="w-full"
                description={t("sleep-detection.modals.sleepDetectorCalibration.noSteamVR")}
              />
            </If>
          </View>
        </If>

        {/* Stage 3: COUNTDOWN (5 -> 1 s) */}
        <If when={calibrationMode() === "COUNTDOWN"}>
          <View testID="calibration-stage-COUNTDOWN" class="items-center justify-center gap-4 py-8 px-4">
            <Spinner size="lg" />
            <Text
              testID="calibration-countdown-text"
              class="text-center text-(length:--type-xl) font-medium text-foreground"
            >
              {t("sleep-detection.modals.sleepDetectorCalibration.countdown.instruction", {
                counter: countdownValue(),
              })}
            </Text>
            <Text class="text-center text-(length:--type-sm) text-text-3 max-w-md">
              {t("sleep-detection.modals.sleepDetectorCalibration.countdown.note")}
            </Text>
          </View>
        </If>

        {/* Stage 4: CALIBRATING (10 -> 1 s stillness) */}
        <If when={calibrationMode() === "CALIBRATING"}>
          <View testID="calibration-stage-CALIBRATING" class="items-center justify-center gap-4 py-8 px-4">
            <Spinner size="lg" />
            <Text class="text-center text-(length:--type-xl) font-medium text-foreground">
              {t("sleep-detection.modals.sleepDetectorCalibration.calibrating.instruction")}
            </Text>
            <Text class="text-center text-(length:--type-sm) text-text-2">
              {t("sleep-detection.modals.sleepDetectorCalibration.calibrating.note")}
            </Text>
            <Text
              testID="calibration-calibrating-countdown"
              class="text-center font-mono text-(length:--type-sm) tabular-nums text-text-3"
            >
              {t("sleep-detection.modals.sleepDetectorCalibration.calibrating.countdown", {
                counter: countdownValue(),
              })}
            </Text>
          </View>
        </If>

        {/* Stage 5: DONE */}
        <If when={calibrationMode() === "DONE"}>
          <View testID="calibration-stage-DONE" class="gap-4 py-2">
            <Alert
              testID="calibration-done-alert"
              tone="success"
              title={t("sleep-detection.modals.sleepDetectorCalibration.done.instruction")}
              description={t("sleep-detection.modals.sleepDetectorCalibration.done.note")}
            />
            <View class="flex-row items-center justify-between gap-2 rounded-(--radius) bg-surface-1 px-3 py-2">
              <Text class="text-(length:--type-xs) text-text-3">
                {t("sleep-detection.modals.sleepDetectorCalibration.currentCalibration")}
              </Text>
              <Text
                testID="calibration-current-value"
                class="font-mono text-(length:--type-sm) font-semibold tabular-nums text-foreground"
              >
                {calibrationDisplayValue().toFixed(4)}
              </Text>
            </View>
          </View>
        </If>

        {/* Stage 6: FAILED */}
        <If when={calibrationMode() === "FAILED"}>
          <View testID="calibration-stage-FAILED" class="py-2">
            <Alert
              testID="calibration-failed-alert"
              tone="destructive"
              title={t("sleep-detection.modals.sleepDetectorCalibration.failed.instruction")}
              description={t("sleep-detection.modals.sleepDetectorCalibration.failed.note")}
            />
          </View>
        </If>
      </Dialog>

      {/* VRChat Friend Selection Dialog for Player Join/Leave Whitelist/Blacklist */}
      <Dialog
        testID="disable-player-friend-picker-dialog"
        open={friendPickerOpen()}
        size="lg"
        title={t("comp.friend-selection-modal.title")}
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(event) => friendPickerOpen.set(event.open)}
        footer={
          <Button
            testID="disable-player-picker-done-btn"
            variant="primary"
            size="sm"
            label={t("shared.modals.ok")}
            onPress={() => friendPickerOpen.set(false)}
          />
        }
      >
        <View class="gap-3">
          <View class="flex-row items-center gap-2">
            <View class="min-w-0 flex-1">
              <Input
                testID="disable-player-friend-search"
                leadingIcon="search"
                placeholder={t("comp.friend-selection-modal.searchPlaceholder")}
                value={friendSearchQuery()}
                onChange={(event) => friendSearchQuery.set(event.value)}
              />
            </View>
            <Button
              testID="disable-player-refresh-friends-btn"
              variant="outline"
              size="md"
              icon="refresh"
              label={t("shared.modals.refresh")}
              disabled={vrchatStatus() !== "LOGGED_IN" || vrchatIsFetchingFriends()}
              loading={vrchatIsFetchingFriends()}
              onPress={() => void refreshFriends(true)}
            />
          </View>

          <If when={friendLoadError() !== null}>
            <Alert tone="destructive" description={friendLoadError()!} />
          </If>

          <If when={vrchatIsFetchingFriends()}>
            <Spinner label={t("comp.friend-selection-modal.loading")} />
          </If>

          <If
            when={visibleFriends().length > 0}
            else={
              <If when={!vrchatIsFetchingFriends()}>
                <EmptyState
                  icon="group"
                  title={
                    friendSearchQuery().trim().length > 0
                      ? t("comp.friend-selection-modal.noResultsFor", {
                          query: friendSearchQuery().trim(),
                        })
                      : t("comp.friend-selection-modal.noFriends")
                  }
                />
              </If>
            }
          >
            <Scroll class="max-h-72" contentClass="gap-1.5">
              <Each of={visibleFriends()} key={(friend) => friend.id}>
                {(friend) => {
                  const isChecked = () =>
                    disablePlayerJoinLeave().playerIds.includes(friend().id);
                  return (
                    <View class="flex-row items-center justify-between gap-2 rounded-(--radius) bg-surface-1 px-2.5 py-1.5">
                      <Checkbox
                        testID={`disable-player-friend-cb-${friend().id}`}
                        checked={isChecked()}
                        label={friend().displayName}
                        onChange={(event) => togglePlayerId(friend().id, event.checked)}
                        class="min-w-0 flex-1"
                      />
                      <StatusDot status={vrcStatusDotKind(friend().status)} size="sm" />
                    </View>
                  );
                }}
              </Each>
            </Scroll>
          </If>

          <If when={hasMoreFriends()}>
            <Alert
              tone="info"
              description={t("comp.friend-selection-modal.moreResultsAvailable")}
            />
          </If>
        </View>
      </Dialog>
    </Pane>
  );
}
