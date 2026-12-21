import { computed, signal } from "nsh";
import type { AutomationConfigs, SleepModeStatusChangeReason } from "../../models";
import { automationConfigs } from "./automation-config";
import { appSettings } from "./app-settings";
import { logEvent } from "./event-log";
import { getStoreKey, setStoreKey } from "./store";

export interface SleepModeTransition {
  enabled: boolean;
  reason: SleepModeStatusChangeReason;
  time: number;
}

/** Reactive Sleep Mode state signal shared across all domain services and UI views. */
export const sleepMode = signal<boolean>(false);

/** Most recent Sleep Mode transition (including reason and timestamp). */
export const lastSleepModeTransition = signal<SleepModeTransition | null>(null);

/** Timestamp when Sleep Mode was last enabled (`null` when disabled). */
export const sleepModeEnabledAt = signal<number | null>(null);

/** Monotonic counter incremented whenever Sleep Preparation is triggered. */
export const sleepPreparationCount = signal<number>(0);

export const SLEEP_PREPARATION_TIMEOUT_MS = 5_000;

export function computeSleepPreparationAvailable(
  configs: AutomationConfigs = automationConfigs()
): boolean {
  const devices = configs.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepPreparation;
  const mic = configs.SYSTEM_MIC_MUTE_AUTOMATIONS;
  const run = configs.RUN_AUTOMATIONS;
  return (
    configs.CHANGE_STATUS_GENERAL_EVENTS.changeStatusOnSleepPreparation ||
    configs.CHANGE_STATUS_GENERAL_EVENTS.changeStatusMessageOnSleepPreparation ||
    devices.devices.length > 0 ||
    devices.tagIds.length > 0 ||
    devices.types.length > 0 ||
    Boolean(configs.VRCHAT_AVATAR_AUTOMATIONS.onSleepPreparation) ||
    (configs.OSC_GENERAL.onSleepPreparation?.commands.length ?? 0) > 0 ||
    configs.AUTO_ACCEPT_INVITE_REQUESTS.presetOnSleepPreparation !== null ||
    configs.BIGSCREEN_BEYOND_FAN_CONTROL.onSleepPreparation ||
    configs.BIGSCREEN_BEYOND_RGB_CONTROL.onSleepPreparation ||
    configs.BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION.enabled ||
    configs.AUDIO_DEVICE_AUTOMATIONS.onSleepPreparationAutomations.length > 0 ||
    configs.VRCHAT_MIC_MUTE_AUTOMATIONS.onSleepPreparation !== "NONE" ||
    mic.onSleepPreparationState !== "NONE" ||
    configs.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepPreparation !== "DONT_CHANGE" ||
    configs.FRAME_LIMIT_AUTOMATIONS.configs.some((c) => c.onSleepPreparation !== "DISABLED") ||
    (configs.RTSS_FRAME_LIMITER.enabled &&
      configs.RTSS_FRAME_LIMITER.configs.some((c) => c.onSleepPreparation !== null)) ||
    (mic.controllerBinding && mic.onSleepPreparationControllerBindingBehavior !== "NONE") ||
    (run.enabled && run.onSleepPreparation && run.onSleepPreparationCommands.trim().length > 0)
  );
}

export const sleepPreparationAvailable = computed(() => computeSleepPreparationAvailable());

/** True during the brief post-trigger cooldown window matching upstream UI state. */
export const sleepPreparationTimedOut = signal<boolean>(false);

type SleepListener = (transition: SleepModeTransition) => void;
type SleepPrepListener = () => void;

const sleepListeners = new Set<SleepListener>();
const sleepPrepListeners = new Set<SleepPrepListener>();
let prepCooldownTimer: ReturnType<typeof setTimeout> | null = null;

/** Initializes Sleep Mode state from `settings.dat` according to `sleepModeStartupBehaviour`. */
export function initSleepModeState(): boolean {
  const persisted = getStoreKey<boolean>("settings", "SLEEP_MODE", false);
  const behaviour = appSettings().sleepModeStartupBehaviour;
  let initial = false;
  if (behaviour === "ACTIVE") {
    initial = true;
  } else if (behaviour === "INACTIVE") {
    initial = false;
  } else {
    initial = Boolean(persisted);
  }
  sleepMode.set(initial);
  sleepModeEnabledAt.set(initial ? Date.now() : null);
  return initial;
}

/** Subscribes to Sleep Mode transitions (fires only when the boolean value actually changes). */
export function onSleepModeChange(listener: SleepListener): () => void {
  sleepListeners.add(listener);
  return () => {
    sleepListeners.delete(listener);
  };
}

/** Subscribes to Sleep Preparation trigger invocations. */
export function onSleepPreparation(listener: SleepPrepListener): () => void {
  sleepPrepListeners.add(listener);
  return () => {
    sleepPrepListeners.delete(listener);
  };
}

/** Enables Sleep Mode if currently inactive, records an event log entry, and notifies listeners. */
export function enableSleepMode(
  reason: SleepModeStatusChangeReason = { type: "MANUAL" }
): boolean {
  if (sleepMode()) return false;
  const now = Date.now();
  const normalizedReason: SleepModeStatusChangeReason = { ...reason, enabled: true };
  const transition: SleepModeTransition = { enabled: true, reason: normalizedReason, time: now };
  sleepMode.set(true);
  sleepModeEnabledAt.set(now);
  lastSleepModeTransition.set(transition);
  setStoreKey("settings", "SLEEP_MODE", true);
  logEvent({ type: "sleepModeEnabled", reason: normalizedReason });
  for (const listener of Array.from(sleepListeners)) {
    try {
      listener(transition);
    } catch (err) {
      console.error("[SleepState] enable listener failed:", err);
    }
  }
  return true;
}

/** Disables Sleep Mode if currently active, records an event log entry, and notifies listeners. */
export function disableSleepMode(
  reason: SleepModeStatusChangeReason = { type: "MANUAL" }
): boolean {
  if (!sleepMode()) return false;
  const now = Date.now();
  const normalizedReason: SleepModeStatusChangeReason = { ...reason, enabled: false };
  const transition: SleepModeTransition = { enabled: false, reason: normalizedReason, time: now };
  sleepMode.set(false);
  sleepModeEnabledAt.set(null);
  lastSleepModeTransition.set(transition);
  setStoreKey("settings", "SLEEP_MODE", false);
  logEvent({ type: "sleepModeDisabled", reason: normalizedReason });
  for (const listener of Array.from(sleepListeners)) {
    try {
      listener(transition);
    } catch (err) {
      console.error("[SleepState] disable listener failed:", err);
    }
  }
  return true;
}

/** Toggles Sleep Mode and returns the new active state. */
export function toggleSleepMode(
  reason: SleepModeStatusChangeReason = { type: "MANUAL" }
): boolean {
  if (sleepMode()) {
    disableSleepMode(reason);
    return false;
  }
  enableSleepMode(reason);
  return true;
}

export function triggerSleepPreparation(cooldownMs = SLEEP_PREPARATION_TIMEOUT_MS): boolean {
  if (sleepPreparationTimedOut() || !sleepPreparationAvailable()) return false;
  if (cooldownMs > 0) {
    sleepPreparationTimedOut.set(true);
    if (prepCooldownTimer !== null) clearTimeout(prepCooldownTimer);
    prepCooldownTimer = setTimeout(() => {
      prepCooldownTimer = null;
      sleepPreparationTimedOut.set(false);
    }, cooldownMs);
  }
  sleepPreparationCount.update((n) => n + 1);
  for (const listener of Array.from(sleepPrepListeners)) {
    try {
      listener();
    } catch (err) {
      console.error("[SleepState] sleep preparation listener failed:", err);
    }
  }
  return true;
}

/** Resets sleep state signals, cooldown timers, and listeners between tests. */
export function resetSleepModeForTest(): void {
  if (prepCooldownTimer !== null) {
    clearTimeout(prepCooldownTimer);
    prepCooldownTimer = null;
  }
  sleepMode.set(false);
  sleepModeEnabledAt.set(null);
  lastSleepModeTransition.set(null);
  sleepPreparationCount.set(0);
  sleepPreparationTimedOut.set(false);
  sleepListeners.clear();
  sleepPrepListeners.clear();
}
