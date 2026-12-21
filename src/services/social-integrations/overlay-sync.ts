import { effect, signal } from "nsh";
import type {
  MicrophoneActivityMode,
  OverlayBrightnessSnapshot,
  OverlayCctSnapshot,
  OverlayDeviceSummary,
  OverlayStateSnapshot,
  VrcStatusName,
} from "../../contracts/overlay-state";
import { t } from "../../i18n";
import { UserStatus } from "../../models/vrchat";
import {
  appSettings,
  automationConfigs,
  disableSleepMode,
  enableSleepMode,
  invokeCore,
  onCoreEvent,
  sleepMode,
  sleepPreparationAvailable,
  sleepPreparationTimedOut,
  syncOverlayState,
  toggleSleepMode,
  triggerSleepPreparation,
  updateAutomationConfig,
} from "../foundation";
import { onOpenvrStatusChange, openvrStatus } from "../hardware-system/openvr";
import {
  calibrateSleepDetector,
  sleepDetectorState,
  type SleepDetectorSensitivity,
} from "../sleep-display";
import { clearOverlayNotification, sendNotification } from "./notifications";
import { vrchatProcessActive, vrchatUser } from "./vrchat-api";

export interface OverlayStateProviders {
  getBrightnessSnapshot?: () => OverlayBrightnessSnapshot;
  getCctSnapshot?: () => OverlayCctSnapshot;
  getSystemMicMuted?: () => boolean;
  getDeviceInfo?: () => {
    controllers: OverlayDeviceSummary[];
    trackers: OverlayDeviceSummary[];
  };
  isShutdownRunning?: () => boolean;
  canStartShutdown?: () => boolean;
}

export interface OverlayActionHandlers {
  setBrightness?: (value: number) => void | Promise<void>;
  setHardwareBrightness?: (value: number) => void | Promise<void>;
  setSoftwareBrightness?: (value: number) => void | Promise<void>;
  setCct?: (value: number) => void | Promise<void>;
  toggleSystemMicMute?: () => void | Promise<void>;
  triggerShutdownSequence?: () => void | Promise<void>;
  cancelShutdownSequence?: () => void | Promise<void>;
  powerOffDevice?: (index: number) => void | Promise<void>;
  powerOffAllDevices?: (kind: "controllers" | "trackers") => void | Promise<void>;
}

export type OverlayActionPayload =
  | { type: "toggleSleepMode"; enabled?: boolean }
  | { type: "setSleepMode"; enabled: boolean }
  | { type: "prepareForSleep" }
  | { type: "setBrightness"; value: number }
  | { type: "setHardwareBrightness"; value: number }
  | { type: "setSoftwareBrightness"; value: number }
  | { type: "setCct"; value: number }
  | { type: "toggleSystemMicMute" }
  | { type: "toggleAutoAcceptInviteRequests" }
  | { type: "toggleStatusBasedOnPlayerCount" }
  | { type: "toggleSleepingAnimations" }
  | { type: "toggleSleepDetector" }
  | { type: "setSleepDetectorSensitivity"; sensitivity: SleepDetectorSensitivity }
  | { type: "calibrateSleepDetector" }
  | { type: "toggleShutdownTriggers" }
  | { type: "triggerShutdownSequence" }
  | { type: "cancelShutdownSequence" }
  | { type: "powerOffDevice"; index: number }
  | {
      type: "powerOffAllDevices";
      kind?: "controllers" | "trackers" | "all";
      target?: "controllers" | "trackers" | "all";
    }
  | { type: "closeDashboard" }
  | { type: "showTooltip"; text?: string | null }
  | { type: "addNotification"; message: string; duration?: number };

const DEFAULT_BRIGHTNESS: OverlayBrightnessSnapshot = {
  advancedMode: false,
  brightness: 100,
  hardwareBrightness: 100,
  softwareBrightness: 100,
  brightnessTransitioning: false,
  hardwareBrightnessTransitioning: false,
  softwareBrightnessTransitioning: false,
  brightnessTransitionTarget: 100,
  hardwareBrightnessTransitionTarget: 100,
  softwareBrightnessTransitionTarget: 100,
  hardwareBrightnessAvailable: false,
  hardwareMinBrightness: 20,
  hardwareMaxBrightness: 160,
};

const DEFAULT_CCT: OverlayCctSnapshot = {
  enabled: false,
  value: 6600,
  min: 1000,
  max: 10000,
  transitioning: false,
  transitionTarget: 6600,
};

const VALID_SLEEP_DETECTOR_SENSITIVITIES = new Set<SleepDetectorSensitivity>([
  "LOWEST",
  "LOW",
  "MEDIUM",
  "HIGH",
  "HIGHEST",
]);

const DEFAULT_CALIBRATION_PREPARE_MS = 5_000;
const DEFAULT_CALIBRATION_MEASURE_MS = 10_000;

export interface OverlayCalibrationTimings {
  prepareMs?: number;
  measureMs?: number;
}

/** True while a 15-second VR-guided sleep detector calibration sequence is active. */
export const vrCalibrating = signal<boolean>(false);

let stateProviders: OverlayStateProviders = {};
let actionHandlers: OverlayActionHandlers = {};
const overlaySyncActive = signal(false);
const providerRevision = signal(0);
let syncEffectInstalled = false;
let lastSyncedSnapshot: OverlayStateSnapshot | null = null;
let stopActionListener: (() => void) | null = null;
let stopOvrStatusListener: (() => void) | null = null;
let calibrationPrepareMs = DEFAULT_CALIBRATION_PREPARE_MS;
let calibrationMeasureMs = DEFAULT_CALIBRATION_MEASURE_MS;
let calibrationGeneration = 0;
let calibrationTimer: ReturnType<typeof setTimeout> | null = null;
let calibrationResolve: (() => void) | null = null;
let activeCalibrationNotifId: string | null = null;

/** Overrides the 5s preparation and 10s measurement delays for VR calibration in unit tests. */
export function setOverlayCalibrationTimingsForTest(timings: OverlayCalibrationTimings): void {
  if (timings.prepareMs !== undefined) {
    calibrationPrepareMs = Math.max(0, timings.prepareMs);
  }
  if (timings.measureMs !== undefined) {
    calibrationMeasureMs = Math.max(0, timings.measureMs);
  }
}

function cancelPendingCalibrationDelay(): void {
  if (calibrationTimer !== null) {
    clearTimeout(calibrationTimer);
    calibrationTimer = null;
  }
  const resolve = calibrationResolve;
  calibrationResolve = null;
  resolve?.();
}

function waitCalibrationDelay(ms: number, generation: number): Promise<boolean> {
  if (generation !== calibrationGeneration) {
    return Promise.resolve(false);
  }
  if (ms <= 0) {
    return Promise.resolve(generation === calibrationGeneration);
  }
  return new Promise<boolean>((resolve) => {
    calibrationResolve = () => resolve(false);
    calibrationTimer = setTimeout(() => {
      calibrationTimer = null;
      calibrationResolve = null;
      resolve(generation === calibrationGeneration);
    }, ms);
  });
}

async function sendCalibrationNotification(
  message: string,
  duration: number
): Promise<string | null> {
  try {
    return await sendNotification(message, undefined, { duration, immediate: true });
  } catch {
    // Overlay notifications are best-effort when SteamVR or test mocks are absent.
    return null;
  }
}

async function replaceCalibrationNotification(
  message: string,
  duration: number,
  generation?: number
): Promise<void> {
  const prevId = activeCalibrationNotifId;
  activeCalibrationNotifId = null;
  if (prevId) {
    await clearOverlayNotification(prevId).catch(() => undefined);
  }
  if (generation !== undefined && generation !== calibrationGeneration) {
    return;
  }
  const nextId = await sendCalibrationNotification(message, duration);
  if (generation !== undefined && generation !== calibrationGeneration) {
    if (nextId) {
      void clearOverlayNotification(nextId).catch(() => undefined);
    }
    return;
  }
  activeCalibrationNotifId = nextId;
}

function abortVrCalibrationOnDisconnect(): void {
  sleepDetectorState.set(null);
  if (!vrCalibrating()) return;
  calibrationGeneration += 1;
  cancelPendingCalibrationDelay();
  vrCalibrating.set(false);
  void replaceCalibrationNotification(
    `${t("sleep-detection.modals.sleepDetectorCalibration.failed.instruction")}\n${t("sleep-detection.modals.sleepDetectorCalibration.failed.note")}`,
    6_000
  );
}

function startVrSleepDetectorCalibration(): void {
  if (vrCalibrating()) return;
  const generation = ++calibrationGeneration;
  vrCalibrating.set(true);

  void (async () => {
    try {
      const prepareMs = calibrationPrepareMs;
      const measureMs = calibrationMeasureMs;
      const prepareSeconds = Math.round(prepareMs / 1000) || 5;
      const measureSeconds = Math.round(measureMs / 1000) || 10;

      await replaceCalibrationNotification(
        `${t("sleep-detection.modals.sleepDetectorCalibration.countdown.instruction", { counter: prepareSeconds })}\n${t("sleep-detection.modals.sleepDetectorCalibration.countdown.note")}`,
        5_000,
        generation
      );

      if (!(await waitCalibrationDelay(prepareMs, generation))) return;

      await replaceCalibrationNotification(
        `${t("sleep-detection.modals.sleepDetectorCalibration.calibrating.instruction")}: ${t("sleep-detection.modals.sleepDetectorCalibration.calibrating.countdown", { counter: measureSeconds })}\n${t("sleep-detection.modals.sleepDetectorCalibration.calibrating.note")}`,
        10_000,
        generation
      );

      if (!(await waitCalibrationDelay(measureMs, generation))) return;

      let calibratedValue = -1;
      try {
        calibratedValue = await calibrateSleepDetector();
      } catch {
        calibratedValue = -1;
      }

      if (generation !== calibrationGeneration) return;

      if (calibratedValue > 0) {
        await replaceCalibrationNotification(
          `${t("sleep-detection.modals.sleepDetectorCalibration.done.instruction")} (${calibratedValue.toFixed(4)})\n${t("sleep-detection.modals.sleepDetectorCalibration.done.note")}`,
          5_000,
          generation
        );
      } else {
        await replaceCalibrationNotification(
          `${t("sleep-detection.modals.sleepDetectorCalibration.failed.instruction")}\n${t("sleep-detection.modals.sleepDetectorCalibration.failed.note")}`,
          6_000,
          generation
        );
      }
    } finally {
      if (generation === calibrationGeneration) {
        vrCalibrating.set(false);
      }
    }
  })();
}

function syncOverlayMenuPolicy(): void {
  const settings = appSettings();
  const enabled = settings.overlayMenuEnabled;
  const onlyWhenVrcRunning = settings.overlayMenuOnlyOpenWhenVRChatIsRunning;
  const vrcRunning = vrchatProcessActive();

  if (!enabled || (onlyWhenVrcRunning && !vrcRunning)) {
    void invokeCore("overlay_close_menu").catch(() => undefined);
  }
}

function mapVrcStatus(status: UserStatus | undefined): VrcStatusName {
  switch (status) {
    case UserStatus.Active:
      return "Active";
    case UserStatus.AskMe:
      return "AskMe";
    case UserStatus.Busy:
      return "Busy";
    case UserStatus.JoinMe:
      return "JoinMe";
    default:
      return "Offline";
  }
}

/** Registers reactive state readers supplied by sibling service groups (`sleep-display`, `hardware-system`). */
export function registerOverlayStateProviders(providers: OverlayStateProviders): void {
  stateProviders = { ...stateProviders, ...providers };
  providerRevision.update((v) => v + 1);
}

/** Registers action callbacks invoked when the VR overlay sends `"overlay:action"` events. */
export function registerOverlayActionHandlers(handlers: OverlayActionHandlers): void {
  actionHandlers = { ...actionHandlers, ...handlers };
}

function roundDisplayInt(value: number): number {
  return Math.round(value) + 0;
}

function quantizeBrightnessSnapshot(
  raw: OverlayBrightnessSnapshot
): OverlayBrightnessSnapshot {
  return {
    ...raw,
    brightness: roundDisplayInt(raw.brightness),
    hardwareBrightness: roundDisplayInt(raw.hardwareBrightness),
    softwareBrightness: roundDisplayInt(raw.softwareBrightness),
    brightnessTransitionTarget: roundDisplayInt(raw.brightnessTransitionTarget),
    hardwareBrightnessTransitionTarget: roundDisplayInt(raw.hardwareBrightnessTransitionTarget),
    softwareBrightnessTransitionTarget: roundDisplayInt(raw.softwareBrightnessTransitionTarget),
  };
}

function quantizeCctSnapshot(raw: OverlayCctSnapshot): OverlayCctSnapshot {
  return {
    ...raw,
    value: roundDisplayInt(raw.value),
    transitionTarget: roundDisplayInt(raw.transitionTarget),
  };
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(objB, key) || !valuesEqual(objA[key], objB[key])) {
      return false;
    }
  }
  return true;
}

function pushOverlayStateSnapshot(): void {
  const next = buildOverlayStateSnapshot();
  if (lastSyncedSnapshot !== null && valuesEqual(lastSyncedSnapshot, next)) {
    return;
  }
  if (syncOverlayState(next)) {
    lastSyncedSnapshot = next;
  }
}

/** Computes a complete `OverlayStateSnapshot` from live reactive signals. */
export function buildOverlayStateSnapshot(): OverlayStateSnapshot {
  providerRevision();
  const settings = appSettings();
  const configs = automationConfigs();
  const user = vrchatUser();
  const inviteCfg = configs.AUTO_ACCEPT_INVITE_REQUESTS;
  const inviteMode =
    inviteCfg.listMode === "WHITELIST"
      ? "Whitelist"
      : inviteCfg.listMode === "BLACKLIST"
        ? "Blacklist"
        : "Disabled";
  const shutdownCfg = configs.SHUTDOWN_AUTOMATIONS;
  const triggersConfigured = [
    shutdownCfg.triggerOnSleep,
    shutdownCfg.triggerWhenAlone,
  ].filter(Boolean).length;
  const micCfg = configs.SYSTEM_MIC_MUTE_AUTOMATIONS;
  const voiceMode: MicrophoneActivityMode =
    micCfg.voiceActivationMode === "HARDWARE" ? "Hardware" : "VRChat";

  return {
    sleepMode: sleepMode(),
    vrcStatus: mapVrcStatus(user?.status),
    vrcUsername: user?.displayName ?? "",
    locale: settings.userLanguage,
    sleepPreparationAvailable: sleepPreparationAvailable(),
    sleepPreparationTimedOut: sleepPreparationTimedOut(),
    systemMicMuted: stateProviders.getSystemMicMuted?.() ?? false,
    automations: {
      autoAcceptInviteRequests: {
        enabled: inviteCfg.enabled,
        mode: inviteMode,
        playerCount: inviteCfg.playerIds.length,
      },
      changeStatusBasedOnPlayerCount: {
        enabled: configs.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled,
        threshold: configs.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.limit,
      },
      sleepingAnimations: {
        enabled: configs.SLEEPING_ANIMATIONS.enabled,
        presetName: configs.SLEEPING_ANIMATIONS.preset ?? "",
      },
      shutdownAutomations: {
        triggersEnabled: shutdownCfg.triggersEnabled,
        running: stateProviders.isShutdownRunning?.() ?? false,
        canStart: stateProviders.canStartShutdown?.() ?? true,
        triggersConfigured,
      },
      sleepModeEnableForSleepDetector: {
        enabled: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled,
        sensitivity: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.sensitivity,
        activationWindow: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.activationWindow,
        activationWindowStart: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.activationWindowStart,
        activationWindowEnd: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.activationWindowEnd,
        calibrationValue: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.calibrationValue,
        calibrating: vrCalibrating(),
      },
    },
    deviceInfo: stateProviders.getDeviceInfo?.() ?? { controllers: [], trackers: [] },
    settings: {
      enabled: micCfg.overlayMuteIndicator,
      opacity: micCfg.overlayMuteIndicatorOpacity,
      fadeout: micCfg.overlayMuteIndicatorFade,
      voiceActivationMode: voiceMode,
    },
    brightnessState: quantizeBrightnessSnapshot(
      stateProviders.getBrightnessSnapshot?.() ?? DEFAULT_BRIGHTNESS
    ),
    cctState: quantizeCctSnapshot(stateProviders.getCctSnapshot?.() ?? DEFAULT_CCT),
  };
}

/** Routes a single VR overlay UI action payload into the corresponding desktop service. */
export async function dispatchOverlayAction(action: unknown): Promise<boolean> {
  if (!action || typeof action !== "object" || !("type" in action)) return false;
  const typed = action as OverlayActionPayload;
  switch (typed.type) {
    case "toggleSleepMode":
      if (typeof typed.enabled === "boolean") {
        if (typed.enabled) enableSleepMode({ type: "MANUAL" });
        else disableSleepMode({ type: "MANUAL" });
      } else {
        toggleSleepMode({ type: "MANUAL" });
      }
      return true;
    case "setSleepMode":
      if (typed.enabled) enableSleepMode({ type: "MANUAL" });
      else disableSleepMode({ type: "MANUAL" });
      return true;
    case "prepareForSleep":
      triggerSleepPreparation();
      return true;
    case "setBrightness":
      if (typeof typed.value === "number") {
        await actionHandlers.setBrightness?.(typed.value);
        return true;
      }
      return false;
    case "setHardwareBrightness":
      if (typeof typed.value === "number") {
        await actionHandlers.setHardwareBrightness?.(typed.value);
        return true;
      }
      return false;
    case "setSoftwareBrightness":
      if (typeof typed.value === "number") {
        await actionHandlers.setSoftwareBrightness?.(typed.value);
        return true;
      }
      return false;
    case "setCct":
      if (typeof typed.value === "number") {
        await actionHandlers.setCct?.(typed.value);
        return true;
      }
      return false;
    case "toggleSystemMicMute":
      await actionHandlers.toggleSystemMicMute?.();
      return true;
    case "toggleAutoAcceptInviteRequests":
      updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", {
        enabled: !automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS.enabled,
      });
      return true;
    case "toggleStatusBasedOnPlayerCount":
      updateAutomationConfig("CHANGE_STATUS_BASED_ON_PLAYER_COUNT", {
        enabled: !automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled,
      });
      return true;
    case "toggleSleepingAnimations":
      updateAutomationConfig("SLEEPING_ANIMATIONS", {
        enabled: !automationConfigs().SLEEPING_ANIMATIONS.enabled,
      });
      return true;
    case "toggleSleepDetector":
      updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
        enabled: !automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled,
      });
      return true;
    case "setSleepDetectorSensitivity":
      if (
        typeof typed.sensitivity === "string" &&
        VALID_SLEEP_DETECTOR_SENSITIVITIES.has(typed.sensitivity as SleepDetectorSensitivity)
      ) {
        updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
          sensitivity: typed.sensitivity as SleepDetectorSensitivity,
        });
        return true;
      }
      return false;
    case "calibrateSleepDetector":
      startVrSleepDetectorCalibration();
      return true;
    case "toggleShutdownTriggers":
      updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
        triggersEnabled: !automationConfigs().SHUTDOWN_AUTOMATIONS.triggersEnabled,
      });
      return true;
    case "triggerShutdownSequence":
      await actionHandlers.triggerShutdownSequence?.();
      return true;
    case "cancelShutdownSequence":
      await actionHandlers.cancelShutdownSequence?.();
      return true;
    case "powerOffDevice":
      if (typeof typed.index === "number") {
        await actionHandlers.powerOffDevice?.(typed.index);
        return true;
      }
      return false;
    case "powerOffAllDevices": {
      const target = typed.target ?? typed.kind;
      if (target === "controllers" || target === "trackers") {
        await actionHandlers.powerOffAllDevices?.(target);
        return true;
      }
      if (target === "all") {
        await actionHandlers.powerOffAllDevices?.("controllers");
        await actionHandlers.powerOffAllDevices?.("trackers");
        return true;
      }
      return false;
    }
    case "closeDashboard":
      await invokeCore("overlay_close_menu").catch(() => undefined);
      return true;
    case "showTooltip":
      await invokeCore("overlay_show_tooltip", {
        text: typeof typed.text === "string" ? typed.text : null,
      }).catch(() => undefined);
      return true;
    case "addNotification":
      if (typeof typed.message === "string" && typed.message.length > 0) {
        await sendNotification(typed.message, undefined, {
          duration: typeof typed.duration === "number" ? typed.duration : 3000,
        });
        return true;
      }
      return false;
    default:
      return false;
  }
}

/** Starts reactive `OverlayStateSnapshot` syncing, menu policy syncing, and `"overlay:action"` listening. */
export function initOverlaySyncService(): () => void {
  const wasActive = overlaySyncActive();
  overlaySyncActive.set(true);
  if (!syncEffectInstalled) {
    syncEffectInstalled = true;
    effect(() => {
      if (!overlaySyncActive() || openvrStatus() !== "INITIALIZED") {
        lastSyncedSnapshot = null;
        return;
      }
      pushOverlayStateSnapshot();
    });
    effect(() => {
      if (!overlaySyncActive()) return;
      syncOverlayMenuPolicy();
    });
  } else if (wasActive) {
    if (openvrStatus() === "INITIALIZED") pushOverlayStateSnapshot();
    else lastSyncedSnapshot = null;
    syncOverlayMenuPolicy();
  }

  if (!stopActionListener) {
    stopActionListener = onCoreEvent<unknown>("overlay:action", (payload) => {
      void dispatchOverlayAction(payload);
    });
  }
  if (!stopOvrStatusListener) {
    stopOvrStatusListener = onOpenvrStatusChange((status) => {
      if (status !== "INITIALIZED") {
        abortVrCalibrationOnDisconnect();
      }
    });
  }

  return () => {
    overlaySyncActive.set(false);
    lastSyncedSnapshot = null;
    stopActionListener?.();
    stopActionListener = null;
    stopOvrStatusListener?.();
    stopOvrStatusListener = null;
  };
}

/** Resets overlay sync providers, action handlers, calibration state, and listeners between tests. */
export function resetOverlaySyncForTest(): void {
  overlaySyncActive.set(false);
  lastSyncedSnapshot = null;
  calibrationGeneration += 1;
  cancelPendingCalibrationDelay();
  activeCalibrationNotifId = null;
  calibrationPrepareMs = DEFAULT_CALIBRATION_PREPARE_MS;
  calibrationMeasureMs = DEFAULT_CALIBRATION_MEASURE_MS;
  vrCalibrating.set(false);
  stopActionListener?.();
  stopActionListener = null;
  stopOvrStatusListener?.();
  stopOvrStatusListener = null;
  stateProviders = {};
  actionHandlers = {};
}
