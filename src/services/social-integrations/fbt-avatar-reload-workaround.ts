import type { OVRDevice } from "../../models/ovr-device";
import { sleep } from "../../utils/promise-utils";
import { automationConfigs } from "../foundation";
import { hasHadPowerControl, onOpenvrDevicesChange, openvrDevices } from "../hardware-system/openvr";
import { sendOscInt } from "./osc";
import { retriggerSleepingAnimations } from "./sleeping-animations-automation";
import { vrchatProcessActive } from "./vrchat-api";

export interface FbtReloadOptions {
  initialDelayMs?: number;
  pulseDelayMs?: number;
  betweenMenusDelayMs?: number;
  retriggerDelayMs?: number;
  cooldownMs?: number;
}

const QUICK_MENU_TOGGLE_LEFT = "/input/QuickMenuToggleLeft";

let unsubDevices: (() => void) | null = null;
let hadTrackers = false;
let lastTriggeredAt = 0;
let timings: Required<FbtReloadOptions> = {
  initialDelayMs: 3000,
  pulseDelayMs: 150,
  betweenMenusDelayMs: 500,
  retriggerDelayMs: 3000,
  cooldownMs: 5000,
};

async function pulseQuickMenu(): Promise<void> {
  await sendOscInt(QUICK_MENU_TOGGLE_LEFT, 0);
  if (timings.pulseDelayMs > 0) await sleep(timings.pulseDelayMs);
  await sendOscInt(QUICK_MENU_TOGGLE_LEFT, 1);
  if (timings.pulseDelayMs > 0) await sleep(timings.pulseDelayMs);
  await sendOscInt(QUICK_MENU_TOGGLE_LEFT, 0);
}

export async function triggerFbtAvatarReloadWorkaround(): Promise<boolean> {
  const now = Date.now();
  if (timings.cooldownMs > 0 && now - lastTriggeredAt < timings.cooldownMs) {
    return false;
  }
  lastTriggeredAt = now;

  if (timings.initialDelayMs > 0) await sleep(timings.initialDelayMs);
  await pulseQuickMenu();
  if (timings.betweenMenusDelayMs > 0) await sleep(timings.betweenMenusDelayMs);
  await pulseQuickMenu();
  if (timings.retriggerDelayMs > 0) await sleep(timings.retriggerDelayMs);
  await retriggerSleepingAnimations();
  return true;
}

export function notifyFbtTrackersState(devices: OVRDevice[]): void {
  const connected = devices.some(
    (d) => d.class === "GenericTracker" && d.isConnected && (d.canPowerOff || hasHadPowerControl(d))
  );
  const disconnected = hadTrackers && !connected;
  hadTrackers = connected;
  if (
    disconnected &&
    automationConfigs().SLEEPING_ANIMATIONS.enableAvatarReloadOnFBTDisableWorkaround &&
    vrchatProcessActive()
  ) {
    void triggerFbtAvatarReloadWorkaround();
  }
}

export function initFbtAvatarReloadWorkaround(options: FbtReloadOptions = {}): void {
  timings = {
    initialDelayMs: options.initialDelayMs ?? 3000,
    pulseDelayMs: options.pulseDelayMs ?? 150,
    betweenMenusDelayMs: options.betweenMenusDelayMs ?? 500,
    retriggerDelayMs: options.retriggerDelayMs ?? 3000,
    cooldownMs: options.cooldownMs ?? 5000,
  };
  if (!unsubDevices) {
    notifyFbtTrackersState(openvrDevices());
    unsubDevices = onOpenvrDevicesChange(notifyFbtTrackersState);
  }
}

export function resetFbtAvatarReloadWorkaroundForTest(): void {
  unsubDevices?.();
  unsubDevices = null;
  hadTrackers = false;
  lastTriggeredAt = 0;
  timings = {
    initialDelayMs: 3000,
    pulseDelayMs: 150,
    betweenMenusDelayMs: 500,
    retriggerDelayMs: 3000,
    cooldownMs: 5000,
  };
}
