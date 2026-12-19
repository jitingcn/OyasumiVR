import type { EventLogFailure } from "../../models";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  sleepMode,
} from "../foundation";
import { onHmdConnect } from "./hmd-connection";
import {
  openvrStatus,
  setFadeDistance,
} from "./openvr";

let unsubscribers: Array<() => void> = [];
let initialized = false;

export async function applyFadeDistanceForSleepMode(
  asleep: boolean,
  logging = true
): Promise<boolean> {
  const configs = automationConfigs();
  const cfg = asleep
    ? configs.CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE
    : configs.CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE;
  if (!cfg.enabled) return false;
  if (openvrStatus() !== "INITIALIZED") return false;

  let failure: EventLogFailure | undefined;
  try {
    await setFadeDistance(cfg.fadeDistance);
  } catch {
    failure = "UNKNOWN";
  }

  if (logging) {
    logEvent({
      type: "chaperoneFadeDistanceChanged",
      reason: asleep ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED",
      fadeDistance: cfg.fadeDistance,
      failure,
    });
  }
  return failure === undefined;
}

export function initFadeDistanceAutomationService(options?: { debounceMs?: number }): void {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onSleepModeChange((transition) => {
      void applyFadeDistanceForSleepMode(transition.enabled, true);
    }),
    onHmdConnect(() => {
      void applyFadeDistanceForSleepMode(sleepMode(), false);
    }, options?.debounceMs),
  ];
}

export function resetFadeDistanceAutomationForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
}
