import type { OVRDevice } from "../../models/ovr-device";
import { sleep } from "../../utils/promise-utils";
import { automationConfigs, onSleepModeChange } from "../foundation";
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

let unsubSleep: (() => void) | null = null;
let previousConnectedTrackers: string[] = [];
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
  const current = devices
    .filter((d) => d.class === "GenericTracker" && d.isConnected && Boolean(d.canPowerOff))
    .map((d) => d.serialNumber ?? String(d.index));
  const hadTrackers = previousConnectedTrackers.length > 0;
  previousConnectedTrackers = current;

  if (
    hadTrackers &&
    current.length === 0 &&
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
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => {
      if (transition.enabled) return;
      if (!automationConfigs().SLEEPING_ANIMATIONS.enableAvatarReloadOnFBTDisableWorkaround) {
        return;
      }
      if (!vrchatProcessActive()) return;
      void triggerFbtAvatarReloadWorkaround();
    });
  }
}

export function resetFbtAvatarReloadWorkaroundForTest(): void {
  unsubSleep?.();
  unsubSleep = null;
  previousConnectedTrackers = [];
  lastTriggeredAt = 0;
  timings = {
    initialDelayMs: 3000,
    pulseDelayMs: 150,
    betweenMenusDelayMs: 500,
    retriggerDelayMs: 3000,
    cooldownMs: 5000,
  };
}
