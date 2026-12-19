import { batch, effect, signal, untracked } from "nsh";
import type {
  BigscreenBeyondFanControlAutomationsConfig,
  EventLogBSBFanSpeedChanged,
  EventLogBSBLedChanged,
} from "../../models";
import { AsyncQueue, sleep } from "../../utils/promise-utils";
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
const coolingQueue = new AsyncQueue();
let ledRevision = 0;

let pollInterval: number | undefined;
const connectionListeners = new Set<(connected: boolean) => void>();
let connectionUnsubs: Array<() => void> = [];
let connectionReady: Promise<boolean> | null = null;
let connectionRevision = 0;
let connectionPreferences: Promise<BsbSavedPreferences | null> | null = null;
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

function publishConnection(connected: boolean): void {
  if (connected === bsbConnected()) return;
  connectionRevision++;
  if (!connected) {
    ledRevision++;
    fanSpeedRestoreValue = 50;
    currentHardwareBrightness = 100;
    bsbFanSafetyActive.set(false);
    bsbFanSpeed.set(50);
    bsbLedColor.set([0, 0, 0]);
  }
  bsbConnected.set(connected);
  connectionPreferences = null;
  bsbSavedPreferences.set(null);
  for (const listener of connectionListeners) listener(connected);
}

export async function refreshBsbConnected(): Promise<boolean> {
  const revision = connectionRevision;
  try {
    const connected = await invokeCore<boolean>("bigscreen_beyond_is_connected");
    if (revision === connectionRevision) publishConnection(Boolean(connected));
  } catch {
    return bsbConnected();
  }
  return bsbConnected();
}

export function onBsbConnectionChange(
  listener: (connected: boolean) => void,
  pollMs = 10_000
): () => void {
  if (!connectionReady) {
    const onConnected = (payload: unknown) => {
      if (typeof payload === "boolean") publishConnection(payload);
      else if (payload && typeof payload === "object" && "connected" in payload) {
        publishConnection(Boolean(payload.connected));
      }
    };
    connectionUnsubs = [
      onCoreEvent("bigscreen-beyond-connected-event", onConnected),
      onCoreEvent("BIGSCREEN_BEYOND_CONNECTED", onConnected),
    ];
    connectionReady = refreshBsbConnected();
    if (pollMs > 0) pollInterval = setInterval(() => void refreshBsbConnected(), pollMs);
  }
  connectionListeners.add(listener);
  if (bsbConnected()) listener(true);
  return () => {
    connectionListeners.delete(listener);
    if (connectionListeners.size) return;
    for (const unsub of connectionUnsubs) unsub();
    connectionUnsubs = [];
    clearInterval(pollInterval);
    pollInterval = undefined;
    connectionReady = null;
    connectionRevision++;
    publishConnection(false);
  };
}

export function bsbPreferencesOnConnect(): Promise<BsbSavedPreferences | null> {
  return connectionPreferences ??= refreshBsbSavedPreferences();
}

export async function refreshBsbSavedPreferences(): Promise<BsbSavedPreferences | null> {
  const revision = connectionRevision;
  try {
    const raw = await invokeCore<string | BsbSavedPreferences | null>(
      "bigscreen_beyond_get_saved_preferences"
    );
    if (revision !== connectionRevision) return null;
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

function needsCooling(brightness: number): boolean {
  return brightness > 100 && appSettings().bigscreenBeyondBrightnessFanSafety;
}

async function writeFan(revision: number, speed: number, safety: boolean): Promise<boolean> {
  if (revision !== connectionRevision) return false;
  try {
    await invokeCore("bigscreen_beyond_set_fan_speed", { speed });
  } catch {
    return false;
  }
  if (revision !== connectionRevision) return false;
  batch(() => {
    bsbFanSpeed.set(speed);
    bsbFanSafetyActive.set(safety);
  });
  return true;
}

export async function setBsbFanSpeed(
  speed: number,
  options?: { saveAsRestore?: boolean; reason?: EventLogBSBFanSpeedChanged["reason"] }
): Promise<number | null> {
  if (!bsbConnected()) return null;
  const revision = connectionRevision;
  return coolingQueue.enqueue(async () => {
    const requested = clampBsbFanSpeed(speed);
    const safety = needsCooling(currentHardwareBrightness);
    const effective = safety ? 100 : requested;
    if (!(await writeFan(revision, effective, safety))) return null;
    if (options?.saveAsRestore !== false) fanSpeedRestoreValue = requested;
    if (options?.reason) {
      logEvent({ type: "bsbFanSpeedChanged", reason: options.reason, speed, effectiveSpeed: effective });
    }
    return effective;
  });
}

export async function setBsbLedColor(
  targetColor: [number, number, number],
  options?: { transition?: boolean; reason?: EventLogBSBLedChanged["reason"] }
): Promise<boolean> {
  if (!bsbConnected()) return false;
  const revision = ++ledRevision;
  const clamped: [number, number, number] = [
    Math.round(clamp(targetColor[0], 0, 255)),
    Math.round(clamp(targetColor[1], 0, 255)),
    Math.round(clamp(targetColor[2], 0, 255)),
  ];
  const start = bsbLedColor();
  const startTime = Date.now();
  let progress = 1;
  do {
    if (options?.transition) {
      await sleep(1000 / 30);
      if (revision !== ledRevision) return false;
      progress = clamp((Date.now() - startTime) / 1000, 0, 1);
    }
    const color: [number, number, number] = progress === 1 ? clamped : [
      Math.round(smoothLerp(start[0], clamped[0], progress)),
      Math.round(smoothLerp(start[1], clamped[1], progress)),
      Math.round(smoothLerp(start[2], clamped[2], progress)),
    ];
    try {
      await invokeCore("bigscreen_beyond_set_led_color", { r: color[0], g: color[1], b: color[2] });
    } catch {
      return false;
    }
    if (revision !== ledRevision) return false;
    bsbLedColor.set(color);
  } while (progress < 1);

  if (options?.reason) {
    logEvent({ type: "bsbLedChanged", reason: options.reason, color: clamped });
  }
  return true;
}

async function reconcileCooling(revision: number): Promise<void> {
  const safety = needsCooling(currentHardwareBrightness);
  if (safety === bsbFanSafetyActive()) return;
  await writeFan(revision, safety ? 100 : clampBsbFanSpeed(fanSpeedRestoreValue), safety);
}

export function bsbCoolingPending(): boolean {
  return coolingQueue.activeCount > 0 || needsCooling(currentHardwareBrightness) !== bsbFanSafetyActive();
}

export async function writeBsbBrightness(percentage: number, brightness: number): Promise<boolean> {
  if (!bsbConnected()) return false;
  const revision = connectionRevision;
  return coolingQueue.enqueue(async () => {
    if (revision !== connectionRevision) return false;
    if (needsCooling(percentage) && !bsbFanSafetyActive()) {
      if (!(await writeFan(revision, 100, true)) || revision !== connectionRevision) return false;
    }
    try {
      await invokeCore("bigscreen_beyond_set_brightness", { brightness });
    } catch {
      await reconcileCooling(revision);
      return false;
    }
    if (revision !== connectionRevision) return false;
    currentHardwareBrightness = percentage;
    await reconcileCooling(revision);
    return revision === connectionRevision;
  });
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
    const prefs = await bsbPreferencesOnConnect();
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
  let lastSafety = appSettings().bigscreenBeyondBrightnessFanSafety;
  effect(() => {
    if (activeEpoch() === 0) return;
    const safety = appSettings().bigscreenBeyondBrightnessFanSafety;
    if (lastSafety !== safety) {
      lastSafety = safety;
      queueMicrotask(() => {
        if (!initialized || !bsbConnected()) return;
        const revision = connectionRevision;
        void coolingQueue.enqueue(() => reconcileCooling(revision));
      });
    }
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

  unsubscribers = [
    onBsbConnectionChange(handleBsbConnectionChange, options?.poll === false ? 0 : 10_000),
    onSleepModeChange((transition) => {
      void handleSleepTransition(transition.enabled);
    }),
    onSleepPreparation(() => {
      void handleSleepPreparation();
    }),
  ];

  activeEpoch.update((n) => n + 1);
  await connectionReady;
}

export function resetBigscreenBeyondForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  ledRevision++;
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
  if (!connectionListeners.size) publishConnection(false);
  bsbFanSpeed.set(50);
  bsbLedColor.set([0, 0, 0]);
  bsbSavedPreferences.set(null);
  bsbFanSafetyActive.set(false);
}
