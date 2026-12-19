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
  setSupersampleScale,
} from "./openvr";

let unsubscribers: Array<() => void> = [];
let initialized = false;

export async function applyRenderResolutionForSleepMode(
  asleep: boolean,
  logging = true
): Promise<boolean> {
  const configs = automationConfigs();
  const cfg = asleep
    ? configs.RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE
    : configs.RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE;
  if (!cfg.enabled) return false;
  if (openvrStatus() !== "INITIALIZED") return false;

  const scale = cfg.resolution !== null ? cfg.resolution / 100 : null;
  let failure: EventLogFailure | undefined;
  try {
    await setSupersampleScale(scale);
  } catch {
    failure = "UNKNOWN";
  }

  if (logging) {
    logEvent({
      type: "renderResolutionChanged",
      reason: asleep ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED",
      resolution: cfg.resolution,
      failure,
    });
  }
  return failure === undefined;
}

export function initRenderResolutionAutomationService(options?: { debounceMs?: number }): void {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onSleepModeChange((transition) => {
      void applyRenderResolutionForSleepMode(transition.enabled, true);
    }),
    onHmdConnect(() => {
      void applyRenderResolutionForSleepMode(sleepMode(), false);
    }, options?.debounceMs),
  ];
}

export function resetRenderResolutionAutomationForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
}
