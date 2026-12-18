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
  setSupersampleScale,
} from "./openvr";

let hmdConnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastHmdIndex: number | null = null;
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

export function initRenderResolutionAutomationService(): void {
  if (initialized) return;
  initialized = true;
  lastHmdIndex = openvrDevices().find((d) => d.class === "HMD")?.index ?? null;

  unsubscribers = [
    onSleepModeChange((transition) => {
      void applyRenderResolutionForSleepMode(transition.enabled, true);
    }),
    onOpenvrDevicesChange((devices) => {
      const currentHmd = devices.find((d) => d.class === "HMD")?.index ?? null;
      const connected = lastHmdIndex === null && currentHmd !== null;
      lastHmdIndex = currentHmd;
      if (connected) {
        if (hmdConnectTimer !== null) clearTimeout(hmdConnectTimer);
        hmdConnectTimer = setTimeout(() => {
          hmdConnectTimer = null;
          void applyRenderResolutionForSleepMode(sleepMode(), false);
        }, 3000);
      }
    }),
  ];
}

export function resetRenderResolutionAutomationForTest(): void {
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
