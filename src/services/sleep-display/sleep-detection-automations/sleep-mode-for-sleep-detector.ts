import { signal } from "nsh";
import { t } from "../../../i18n";
import {
  OVRInputEventAction,
  type OpenVRInputEvent,
  type SleepDetectorStateReport,
  type SleepModeEnableForSleepDetectorAutomationConfig,
  type SleepingPose,
} from "../../../models";
import {
  appSettings,
  automationConfigs,
  invokeCore,
  logEvent,
  onAutomationConfigsChange,
  onCoreEvent,
  updateAutomationConfig,
} from "../../foundation";
import { enableSleepMode, onSleepModeChange, onSleepingPoseChange, sleepMode, sleepingPose } from "../sleep";
import { isTimeInWindow } from "./sleep-mode-for-time";

export type SleepDetectorStateReportHandlingResult =
  | "AUTOMATION_DISABLED"
  | "SLEEP_MODE_ALREADY_ENABLED"
  | "NOT_IN_ACTIVATION_WINDOW"
  | "NOT_RUNNING_LONG_ENOUGH"
  | "TOO_MUCH_MOVEMENT"
  | "RATE_LIMITED"
  | "SLEEP_MODE_DISABLED_TOO_RECENTLY"
  | "POSE_UPRIGHT_TOO_RECENTLY"
  | "CONTROLLER_PRESENCE_INDICATED_TOO_RECENTLY"
  | "SLEEP_CHECK_ALREADY_IN_PROGRESS"
  | "SLEEP_CHECK"
  | "SLEEP_CHECK_USER_AWAKE"
  | "SLEEP_CHECK_USER_ASLEEP"
  | "SLEEP_MODE_ENABLED";

export type SleepDetectorSensitivity =
  SleepModeEnableForSleepDetectorAutomationConfig["sensitivity"];

export interface SleepDetectorNotificationAdapter {
  sendNotification(message: string, durationMs?: number, immediate?: boolean): Promise<string | null>;
  clearNotification(id: string): Promise<void>;
  playCancelSound(): Promise<void>;
}

export const SLEEP_DETECTOR_CALIBRATION_FACTORS: Record<SleepDetectorSensitivity, number> = {
  LOWEST: 100,
  LOW: 150,
  MEDIUM: 200,
  HIGH: 250,
  HIGHEST: 300,
};

export const sleepDetectorState = signal<SleepDetectorStateReport | null>(null);
export const lastSleepDetectorResult = signal<SleepDetectorStateReportHandlingResult | null>(null);
export const sleepCheckActive = signal<boolean>(false);

let sleepEnableTimer: ReturnType<typeof setTimeout> | null = null;
let sleepCheckGeneration = 0;
let lastEnableAttempt = 0;
let lastSleepModeDisable = 0;
let lastControllerButtonPresenceIndication = 0;
let lastPose: SleepingPose = "UNKNOWN";
let lastUprightPose = 0;
let sleepCheckNotificationId: string | null = null;
let sleepCheckCountdownMs = 20_000;
let notificationAdapter: SleepDetectorNotificationAdapter | null = null;
const activePresenceDevices = new Set<number>();

export function registerSleepDetectorNotificationAdapter(
  adapter: SleepDetectorNotificationAdapter | null
): void {
  notificationAdapter = adapter;
}

export function setSleepDetectorTimingsForTest(options: {
  sleepCheckCountdownMs?: number;
}): void {
  if (options.sleepCheckCountdownMs !== undefined) {
    sleepCheckCountdownMs = options.sleepCheckCountdownMs;
  }
}

export function isInActivationWindow(
  start: [number, number],
  end: [number, number],
  now?: [number, number]
): boolean {
  return isTimeInWindow(start, end, now);
}

export interface SleepDetectorThreshold {
  sensitivity: SleepDetectorSensitivity;
  threshold: number;
  active: boolean;
}

export function getSleepDetectorThresholdValues(): SleepDetectorThreshold[] {
  const config = automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR;
  return (
    Object.entries(SLEEP_DETECTOR_CALIBRATION_FACTORS) as Array<
      [SleepDetectorSensitivity, number]
    >
  ).map(([sensitivity, factor]) => ({
    sensitivity,
    threshold: config.calibrationValue * factor,
    active: config.sensitivity === sensitivity,
  }));
}

function cancelSleepCheckTimer(): boolean {
  sleepCheckGeneration += 1;
  sleepCheckActive.set(false);
  if (sleepEnableTimer === null) return false;
  clearTimeout(sleepEnableTimer);
  sleepEnableTimer = null;
  return true;
}

async function clearNotificationById(notificationId: string): Promise<void> {
  try {
    if (notificationAdapter) {
      await notificationAdapter.clearNotification(notificationId);
    } else {
      await invokeCore("overlay_clear_notification", { notificationId });
    }
  } catch {
    // Ignore when overlay notification bridge is not mocked.
  }
}

async function clearSleepCheckNotification(): Promise<void> {
  if (!sleepCheckNotificationId) return;
  const id = sleepCheckNotificationId;
  sleepCheckNotificationId = null;
  await clearNotificationById(id);
}

export async function invalidateSleepCheck(): Promise<void> {
  cancelSleepCheckTimer();
  await clearSleepCheckNotification();
}

export async function dismissSleepCheck(): Promise<boolean> {
  if (!cancelSleepCheckTimer()) return false;
  logEvent({ type: "sleepDetectorEnableCancelled" });
  lastSleepDetectorResult.set("SLEEP_CHECK_USER_AWAKE");
  try {
    if (notificationAdapter) {
      await notificationAdapter.playCancelSound();
    } else {
      await invokeCore("play_sound", {
        name: "pebbles",
        volume: appSettings().generalNotificationVolume / 100,
      });
    }
  } catch {
    // Sound playback is optional in headless tests.
  }
  try {
    const cancelMessage = t("notifications.sleepCheckCancel.content");
    if (notificationAdapter) {
      await notificationAdapter.sendNotification(cancelMessage, 3000);
    } else {
      await invokeCore("overlay_add_notification", {
        message: cancelMessage,
      });
    }
  } catch {
    // Notification bridge is optional in headless tests.
  }
  await clearSleepCheckNotification();
  return true;
}

export function recordControllerPresence(nowMs: number = Date.now()): void {
  lastControllerButtonPresenceIndication = nowMs;
  void dismissSleepCheck();
}

export async function handleSleepDetectorStateReport(
  report: SleepDetectorStateReport,
  options?: { nowMs?: number; nowTime?: [number, number] }
): Promise<SleepDetectorStateReportHandlingResult> {
  sleepDetectorState.set(report);
  const result = await evaluateSleepDetectorReport(report, options);
  lastSleepDetectorResult.set(result);
  return result;
}

async function evaluateSleepDetectorReport(
  report: SleepDetectorStateReport,
  options?: { nowMs?: number; nowTime?: [number, number] }
): Promise<SleepDetectorStateReportHandlingResult> {
  const config = automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR;
  const nowMs = options?.nowMs ?? Date.now();
  const windowMs = 1000 * 60 * config.detectionWindowMinutes;

  if (!config.enabled) return "AUTOMATION_DISABLED";
  if (sleepMode()) return "SLEEP_MODE_ALREADY_ENABLED";
  if (
    config.activationWindow &&
    !isInActivationWindow(
      config.activationWindowStart,
      config.activationWindowEnd,
      options?.nowTime
    )
  ) {
    return "NOT_IN_ACTIVATION_WINDOW";
  }
  if (nowMs - report.startTime < windowMs) return "NOT_RUNNING_LONG_ENOUGH";

  const threshold = config.calibrationValue * SLEEP_DETECTOR_CALIBRATION_FACTORS[config.sensitivity];
  if (report.distanceInLast15Minutes > threshold) return "TOO_MUCH_MOVEMENT";

  if (nowMs - lastEnableAttempt < windowMs) return "RATE_LIMITED";
  if (nowMs - lastSleepModeDisable < windowMs) return "SLEEP_MODE_DISABLED_TOO_RECENTLY";
  if (
    config.considerControllerPresence &&
    nowMs - lastControllerButtonPresenceIndication < windowMs
  ) {
    return "CONTROLLER_PRESENCE_INDICATED_TOO_RECENTLY";
  }
  if (
    config.considerSleepingPose &&
    (lastPose === "SIDE_FRONT" || nowMs - lastUprightPose < windowMs)
  ) {
    return "POSE_UPRIGHT_TOO_RECENTLY";
  }

  lastEnableAttempt = nowMs;

  if (config.sleepCheck) {
    if (sleepEnableTimer !== null) return "SLEEP_CHECK_ALREADY_IN_PROGRESS";
    const generation = sleepCheckGeneration;
    let notificationId: string | null = null;
    try {
      const checkMessage = t("notifications.sleepCheck.content");
      if (notificationAdapter) {
        notificationId = await notificationAdapter.sendNotification(checkMessage, 8000, true);
      } else {
        const response = await invokeCore<{ notificationId?: string }>("overlay_add_notification", {
          message: checkMessage,
          duration: 8000,
          immediate: true,
        });
        if (response && typeof response.notificationId === "string") {
          notificationId = response.notificationId;
        }
      }
    } catch {
      notificationId = null;
    }

    if (sleepEnableTimer !== null) {
      if (notificationId) {
        await clearNotificationById(notificationId);
      }
      return "SLEEP_CHECK_ALREADY_IN_PROGRESS";
    }
    if (
      generation !== sleepCheckGeneration ||
      !automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled
    ) {
      if (notificationId) {
        await clearNotificationById(notificationId);
      }
      return "SLEEP_CHECK";
    }

    sleepCheckNotificationId = notificationId;
    sleepCheckActive.set(true);
    sleepEnableTimer = setTimeout(() => {
      sleepEnableTimer = null;
      sleepCheckActive.set(false);
      if (generation !== sleepCheckGeneration) return;
      if (!automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled) return;
      lastSleepDetectorResult.set("SLEEP_CHECK_USER_ASLEEP");
      enableSleepMode({
        type: "AUTOMATION",
        automation: "SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR",
      });
      lastSleepDetectorResult.set("SLEEP_MODE_ENABLED");
    }, sleepCheckCountdownMs);
    return "SLEEP_CHECK";
  }

  enableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR",
  });
  return "SLEEP_MODE_ENABLED";
}

export async function calibrateSleepDetector(nowMs: number = Date.now()): Promise<number> {
  let distanceInLast10Seconds = -1;
  const state = sleepDetectorState();
  if (state && nowMs - state.startTime > 10_000 && nowMs - state.lastLog <= 15_000) {
    distanceInLast10Seconds = state.distanceInLast10Seconds;
  }
  if (distanceInLast10Seconds > 0) {
    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
      calibrationValue: distanceInLast10Seconds,
    });
    try {
      await invokeCore("track_event", {
        name: "SLEEP_DETECTOR_CALIBRATED",
        props: { calibrationValue: distanceInLast10Seconds },
      });
    } catch {
      // Telemetry is optional in headless tests.
    }
  }
  return distanceInLast10Seconds;
}

function parseSleepDetectorReport(payload: unknown): SleepDetectorStateReport | null {
  if (!payload || typeof payload !== "object") return null;
  const candidate = payload as Partial<SleepDetectorStateReport>;
  if (
    typeof candidate.distanceInLast15Minutes !== "number" ||
    typeof candidate.distanceInLast10Seconds !== "number" ||
    typeof candidate.startTime !== "number"
  ) {
    return null;
  }
  return {
    distanceInLast15Minutes: candidate.distanceInLast15Minutes,
    distanceInLast10Minutes: candidate.distanceInLast10Minutes ?? candidate.distanceInLast15Minutes,
    distanceInLast5Minutes: candidate.distanceInLast5Minutes ?? candidate.distanceInLast15Minutes,
    distanceInLast1Minute: candidate.distanceInLast1Minute ?? candidate.distanceInLast10Seconds,
    distanceInLast10Seconds: candidate.distanceInLast10Seconds,
    rotationInLast15Minutes: candidate.rotationInLast15Minutes ?? 0,
    rotationInLast10Minutes: candidate.rotationInLast10Minutes ?? 0,
    rotationInLast5Minutes: candidate.rotationInLast5Minutes ?? 0,
    rotationInLast1Minute: candidate.rotationInLast1Minute ?? 0,
    rotationInLast10Seconds: candidate.rotationInLast10Seconds ?? 0,
    startTime: candidate.startTime,
    lastLog: candidate.lastLog ?? Date.now(),
  };
}

export function initSleepModeForSleepDetectorAutomation(): () => void {
  lastPose = sleepingPose();

  const onReport = (payload: unknown) => {
    const parsed = parseSleepDetectorReport(payload);
    if (!parsed) return;
    void handleSleepDetectorStateReport(parsed);
  };

  const unsubs = [
    onAutomationConfigsChange((previous, next) => {
      if (
        previous.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled &&
        !next.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled
      ) {
        void invalidateSleepCheck();
      }
    }),
    onSleepModeChange((transition) => {
      if (!transition.enabled) {
        lastSleepModeDisable = transition.time;
      }
      void invalidateSleepCheck();
    }),
    onSleepingPoseChange((current) => {
      const previous = lastPose;
      lastPose = current;
      if (current !== "SIDE_FRONT" && previous === "SIDE_FRONT") {
        lastUprightPose = Date.now();
      }
    }),
    onCoreEvent<unknown>("ovr-status-update-event", (status) => {
      if (status !== "INITIALIZED") {
        sleepDetectorState.set(null);
        activePresenceDevices.clear();
        void invalidateSleepCheck();
      }
    }),
    onCoreEvent("sleep-detector-state-report-event", onReport),
    onCoreEvent("sleep_detector_state_changed", onReport),
    onCoreEvent("SLEEP_DETECTOR_STATE_CHANGED", onReport),
    onCoreEvent<{ gesture?: string }>("gesture-detected-event", (event) => {
      if (event?.gesture === "head_shake") {
        void dismissSleepCheck();
      }
    }),
    onCoreEvent<OpenVRInputEvent>("open-vr-input-event", (event) => {
      if (!event || event.action !== OVRInputEventAction.IndicatePresence) return;
      const deviceIndex = event.device?.index ?? -1;
      if (event.pressed) {
        if (!activePresenceDevices.has(deviceIndex)) {
          activePresenceDevices.add(deviceIndex);
          recordControllerPresence();
        }
      } else {
        activePresenceDevices.delete(deviceIndex);
      }
    }),
  ];

  return () => {
    for (const unsub of unsubs) unsub();
    cancelSleepCheckTimer();
  };
}

export function resetSleepModeForSleepDetectorAutomationForTest(): void {
  cancelSleepCheckTimer();
  sleepCheckGeneration = 0;
  lastEnableAttempt = 0;
  lastSleepModeDisable = 0;
  lastControllerButtonPresenceIndication = 0;
  lastPose = "UNKNOWN";
  lastUprightPose = 0;
  sleepCheckNotificationId = null;
  sleepCheckCountdownMs = 20_000;
  notificationAdapter = null;
  activePresenceDevices.clear();
  sleepDetectorState.set(null);
  lastSleepDetectorResult.set(null);
  sleepCheckActive.set(false);
}
