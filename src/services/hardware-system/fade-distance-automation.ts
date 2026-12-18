import type { EventLogFailure } from "../../models";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  sleepMode,
} from "../foundation";
import {
  onOpenvrDevicesChange,
  openvrDevices,
  openvrStatus,
  setFadeDistance,
} from "./openvr";

let hmdConnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastHmdIndex: number | null = null;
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

export function initFadeDistanceAutomationService(): void {
  if (initialized) return;
  initialized = true;
  lastHmdIndex = openvrDevices().find((d) => d.class === "HMD")?.index ?? null;

  unsubscribers = [
    onSleepModeChange((transition) => {
      void applyFadeDistanceForSleepMode(transition.enabled, true);
    }),
    onOpenvrDevicesChange((devices) => {
      const currentHmd = devices.find((d) => d.class === "HMD")?.index ?? null;
      const connected = lastHmdIndex === null && currentHmd !== null;
      lastHmdIndex = currentHmd;
      if (connected) {
        if (hmdConnectTimer !== null) clearTimeout(hmdConnectTimer);
        hmdConnectTimer = setTimeout(() => {
          hmdConnectTimer = null;
          void applyFadeDistanceForSleepMode(sleepMode(), false);
        }, 3000);
      }
    }),
  ];
}

export function resetFadeDistanceAutomationForTest(): void {
  initialized = false;
  if (hmdConnectTimer !== null) {
    clearTimeout(hmdConnectTimer);
    hmdConnectTimer = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  lastHmdIndex = null;
}
