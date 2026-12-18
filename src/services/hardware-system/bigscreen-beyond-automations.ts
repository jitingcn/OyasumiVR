import { effect, signal, untracked } from "nsh";
import type {
  BigscreenBeyondFanControlAutomationsConfig,
  EventLogBSBFanSpeedChanged,
  EventLogBSBLedChanged,
} from "../../models";
import { CancellableTask } from "../../utils/cancellable-task";
import { clamp, smoothLerp } from "../../utils/number-utils";
import {
  appSettings,
  automationConfigs,
  invokeCore,
  logEvent,
  onCoreEvent,
  onSleepModeChange,
  onSleepPreparation,
  sleepMode,
  updateAutomationConfig,
} from "../foundation";

export const BSB_MIN_SAFE_FAN_SPEED = 40;

export interface BsbSavedPreferences {
  fan_speed?: number;
  [key: string]: unknown;
}

export const bsbConnected = signal<boolean>(false);
export const bsbFanSpeed = signal<number>(50);
export const bsbLedColor = signal<[number, number, number]>([0, 0, 0]);
export const bsbSavedPreferences = signal<BsbSavedPreferences | null>(null);
export const bsbFanSafetyActive = signal<boolean>(false);

let fanSpeedRestoreValue = 50;
let currentHardwareBrightness = 100;
let ledTransitionTask: CancellableTask | null = null;
let lastLedColor: [number, number, number] = [0, 0, 0];

let pollInterval: ReturnType<typeof setInterval> | null = null;
let hmdConnectTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribers: Array<() => void> = [];
let initialized = false;
let effectRegistered = false;
const activeEpoch = signal(0);

export function clampBsbFanSpeed(speed: number): number {
  const min = appSettings().bigscreenBeyondAllowUnsafeFanSpeed ? 0 : BSB_MIN_SAFE_FAN_SPEED;
  return Math.round(clamp(speed, min, 100));
}

function raiseUnsafeAutomationSpeeds(): void {
  if (appSettings().bigscreenBeyondAllowUnsafeFanSpeed) return;
  const config = automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL;
  const patch: Partial<BigscreenBeyondFanControlAutomationsConfig> = {};
  if (config.onSleepEnableFanSpeed < BSB_MIN_SAFE_FAN_SPEED) {
    patch.onSleepEnableFanSpeed = BSB_MIN_SAFE_FAN_SPEED;
  }
  if (config.onSleepDisableFanSpeed < BSB_MIN_SAFE_FAN_SPEED) {
    patch.onSleepDisableFanSpeed = BSB_MIN_SAFE_FAN_SPEED;
  }
  if (config.onSleepPreparationFanSpeed < BSB_MIN_SAFE_FAN_SPEED) {
    patch.onSleepPreparationFanSpeed = BSB_MIN_SAFE_FAN_SPEED;
  }
  if (Object.keys(patch).length > 0) {
    queueMicrotask(() => {
      updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", patch);
    });
  }
}

export async function refreshBsbConnected(): Promise<boolean> {
  try {
    const connected = Boolean(await invokeCore<boolean>("bigscreen_beyond_is_connected"));
    handleBsbConnectionChange(connected);
    return connected;
  } catch {
    return bsbConnected();
  }
}

export async function refreshBsbSavedPreferences(): Promise<BsbSavedPreferences | null> {
  try {
    const raw = await invokeCore<string | BsbSavedPreferences | null>(
      "bigscreen_beyond_get_saved_preferences"
    );
    if (!raw) {
      bsbSavedPreferences.set(null);
      return null;
    }
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const prefs = parsed as BsbSavedPreferences;
      bsbSavedPreferences.set(prefs);
      return prefs;
    }
    bsbSavedPreferences.set(null);
    return null;
  } catch {
    return null;
  }
}

export async function setBsbFanSpeed(
  speed: number,
  options?: { saveAsRestore?: boolean; reason?: EventLogBSBFanSpeedChanged["reason"] }
): Promise<number | null> {
  if (!bsbConnected()) return null;
  const requested = speed;
  let effective = clampBsbFanSpeed(speed);
  if (options?.saveAsRestore !== false) {
    fanSpeedRestoreValue = effective;
  }
  if (
    appSettings().bigscreenBeyondBrightnessFanSafety &&
    currentHardwareBrightness > 100 &&
    effective < 100
  ) {
    effective = 100;
  }

  bsbFanSpeed.set(effective);
  try {
    await invokeCore("bigscreen_beyond_set_fan_speed", { speed: effective });
  } catch {
    return null;
  }

  if (options?.reason) {
    logEvent({
      type: "bsbFanSpeedChanged",
      reason: options.reason,
      speed: requested,
      effectiveSpeed: effective,
    });
  }
  return effective;
}

async function sendBsbLedColor([r, g, b]: [number, number, number]): Promise<boolean> {
  const clamped: [number, number, number] = [
    Math.round(clamp(r, 0, 255)),
    Math.round(clamp(g, 0, 255)),
    Math.round(clamp(b, 0, 255)),
  ];
  try {
    await invokeCore("bigscreen_beyond_set_led_color", {
      r: clamped[0],
      g: clamped[1],
      b: clamped[2],
    });
    return true;
  } catch {
    return false;
  }
}

export async function setBsbLedColor(
  targetColor: [number, number, number],
  options?: { transition?: boolean; reason?: EventLogBSBLedChanged["reason"] }
): Promise<boolean> {
  ledTransitionTask?.cancel();
  ledTransitionTask = null;
  if (!bsbConnected()) return false;

  const clamped: [number, number, number] = [
    Math.round(clamp(targetColor[0], 0, 255)),
    Math.round(clamp(targetColor[1], 0, 255)),
    Math.round(clamp(targetColor[2], 0, 255)),
  ];
  bsbLedColor.set(clamped);

  if (options?.transition) {
    const startColor: [number, number, number] = [...lastLedColor];
    ledTransitionTask = new CancellableTask(async (task) => {
      const duration = 1000;
      const frequency = 30;
      const startTime = Date.now();
      while (Date.now() <= startTime + duration && bsbConnected()) {
        await new Promise((resolve) => setTimeout(resolve, 1000 / frequency));
        if (task.isCancelled()) return;
        const progress = clamp((Date.now() - startTime) / duration, 0, 1);
        const stepColor: [number, number, number] = [
          Math.round(smoothLerp(startColor[0], clamped[0], progress)),
          Math.round(smoothLerp(startColor[1], clamped[1], progress)),
          Math.round(smoothLerp(startColor[2], clamped[2], progress)),
        ];
        if (bsbConnected()) {
          await sendBsbLedColor(stepColor);
          lastLedColor = [...stepColor];
        }
      }
      if (bsbConnected() && !task.isCancelled()) {
        await sendBsbLedColor(clamped);
        lastLedColor = [...clamped];
        bsbLedColor.set(lastLedColor);
      }
    });
    await ledTransitionTask.start();
    if (options?.reason) {
      logEvent({ type: "bsbLedChanged", reason: options.reason, color: clamped });
    }
    return true;
  }

  const applied = await sendBsbLedColor(clamped);
  if (!applied) return false;
  lastLedColor = [...clamped];
  bsbLedColor.set(lastLedColor);
  if (options?.reason) {
    logEvent({ type: "bsbLedChanged", reason: options.reason, color: clamped });
  }
  return true;
}

export function setBsbHardwareBrightnessForSafety(brightness: number): void {
  currentHardwareBrightness = brightness;
  const fanSafety = appSettings().bigscreenBeyondBrightnessFanSafety;
  if (fanSafety && brightness > 100 && !bsbFanSafetyActive()) {
    bsbFanSafetyActive.set(true);
    void setBsbFanSpeed(100, { saveAsRestore: false });
  } else if (bsbFanSafetyActive() && (!fanSafety || brightness <= 100)) {
    bsbFanSafetyActive.set(false);
    void setBsbFanSpeed(clampBsbFanSpeed(fanSpeedRestoreValue), { saveAsRestore: false });
  }
}

async function handleHmdConnected(): Promise<void> {
  if (!bsbConnected()) return;
  const asleep = sleepMode();
  const fanCfg = automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL;
  let fanTarget: number | null = null;
  if (fanCfg.enabled && asleep && fanCfg.onSleepEnable) {
    fanTarget = fanCfg.onSleepEnableFanSpeed;
  } else if (fanCfg.enabled && !asleep && fanCfg.onSleepDisable) {
    fanTarget = fanCfg.onSleepDisableFanSpeed;
  } else {
    const prefs = await refreshBsbSavedPreferences();
    if (prefs && typeof prefs.fan_speed === "number" && Number.isFinite(prefs.fan_speed)) {
      fanTarget = prefs.fan_speed;
    }
  }
  if (fanTarget !== null) {
    await setBsbFanSpeed(fanTarget, { saveAsRestore: true });
  }

  const ledCfg = automationConfigs().BIGSCREEN_BEYOND_RGB_CONTROL;
  if (ledCfg.enabled && asleep && ledCfg.onSleepEnable) {
    await setBsbLedColor(ledCfg.onSleepEnableRgb, { transition: false });
  } else if (ledCfg.enabled && !asleep && ledCfg.onSleepDisable) {
    await setBsbLedColor(ledCfg.onSleepDisableRgb, { transition: false });
  }
}

function handleBsbConnectionChange(connected: boolean): void {
  const prev = bsbConnected();
  if (prev === connected) return;
  bsbConnected.set(connected);
  if (hmdConnectTimer !== null) {
    clearTimeout(hmdConnectTimer);
    hmdConnectTimer = null;
  }
  if (connected) {
    hmdConnectTimer = setTimeout(() => {
      hmdConnectTimer = null;
      void handleHmdConnected();
    }, 500);
  }
}

async function handleSleepTransition(asleep: boolean): Promise<void> {
  if (!bsbConnected()) return;
  const fanCfg = automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL;
  if (fanCfg.enabled) {
    if (asleep && fanCfg.onSleepEnable) {
      await setBsbFanSpeed(fanCfg.onSleepEnableFanSpeed, {
        saveAsRestore: true,
        reason: "SLEEP_MODE_ENABLED",
      });
    } else if (!asleep && fanCfg.onSleepDisable) {
      await setBsbFanSpeed(fanCfg.onSleepDisableFanSpeed, {
        saveAsRestore: true,
        reason: "SLEEP_MODE_DISABLED",
      });
    }
  }

  const ledCfg = automationConfigs().BIGSCREEN_BEYOND_RGB_CONTROL;
  if (ledCfg.enabled) {
    if (asleep && ledCfg.onSleepEnable) {
      await setBsbLedColor(ledCfg.onSleepEnableRgb, {
        transition: false,
        reason: "SLEEP_MODE_ENABLED",
      });
    } else if (!asleep && ledCfg.onSleepDisable) {
      await setBsbLedColor(ledCfg.onSleepDisableRgb, {
        transition: false,
        reason: "SLEEP_MODE_DISABLED",
      });
    }
  }
}

async function handleSleepPreparation(): Promise<void> {
  if (!bsbConnected()) return;
  const fanCfg = automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL;
  if (fanCfg.enabled && fanCfg.onSleepPreparation) {
    await setBsbFanSpeed(fanCfg.onSleepPreparationFanSpeed, {
      saveAsRestore: true,
      reason: "SLEEP_PREPARATION",
    });
  }
  const ledCfg = automationConfigs().BIGSCREEN_BEYOND_RGB_CONTROL;
  if (ledCfg.enabled && ledCfg.onSleepPreparation) {
    await setBsbLedColor(ledCfg.onSleepPreparationRgb, {
      transition: false,
      reason: "SLEEP_PREPARATION",
    });
  }
}

function ensureSafetyEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    // Track settings and fan automation config for unsafe speed floor clamping.
    void appSettings().bigscreenBeyondAllowUnsafeFanSpeed;
    void automationConfigs().BIGSCREEN_BEYOND_FAN_CONTROL;
    untracked(() => {
      raiseUnsafeAutomationSpeeds();
    });
  });
}

export async function initBigscreenBeyondService(options?: { poll?: boolean }): Promise<void> {
  if (initialized) return;
  initialized = true;
  ensureSafetyEffect();

  const onConnected = (payload: unknown) => {
    if (typeof payload === "boolean") {
      handleBsbConnectionChange(payload);
    } else if (payload && typeof payload === "object" && "connected" in payload) {
      handleBsbConnectionChange(Boolean((payload as { connected: boolean }).connected));
    }
  };

  unsubscribers = [
    onCoreEvent("bigscreen-beyond-connected-event", onConnected),
    onCoreEvent("BIGSCREEN_BEYOND_CONNECTED", onConnected),
    onSleepModeChange((transition) => {
      void handleSleepTransition(transition.enabled);
    }),
    onSleepPreparation(() => {
      void handleSleepPreparation();
    }),
  ];

  activeEpoch.update((n) => n + 1);
  await refreshBsbConnected();

  if (options?.poll !== false) {
    pollInterval = setInterval(() => {
      void refreshBsbConnected();
    }, 10_000);
  }
}

export function resetBigscreenBeyondForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  ledTransitionTask?.cancel();
  ledTransitionTask = null;
  if (pollInterval !== null) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
  if (hmdConnectTimer !== null) {
    clearTimeout(hmdConnectTimer);
    hmdConnectTimer = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  fanSpeedRestoreValue = 50;
  currentHardwareBrightness = 100;
  lastLedColor = [0, 0, 0];
  bsbConnected.set(false);
  bsbFanSpeed.set(50);
  bsbLedColor.set([0, 0, 0]);
  bsbSavedPreferences.set(null);
  bsbFanSafetyActive.set(false);
}
