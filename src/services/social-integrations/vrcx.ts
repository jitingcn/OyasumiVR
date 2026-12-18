import type { VRCXEventLogType } from "../../models/settings";
import { appSettings, invokeCore, onSleepModeChange } from "../foundation";

let unsubSleep: (() => void) | null = null;

/** Sends a structured event string to VRCX when `category` is enabled in settings. */
export async function logVrcx(category: VRCXEventLogType, message: string): Promise<boolean> {
  if (!appSettings().vrcxLogsEnabled.includes(category)) return false;
  try {
    const ok = await invokeCore<boolean>("vrcx_log", { msg: message });
    return Boolean(ok);
  } catch {
    return false;
  }
}

/** Subscribes to Sleep Mode transitions to log VRCX sleep events. */
export function initVrcxService(): () => void {
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => {
      const msg = transition.enabled ? "Sleep mode enabled" : "Sleep mode disabled";
      void logVrcx("SleepMode", msg);
    });
  }
  return () => {
    unsubSleep?.();
    unsubSleep = null;
  };
}

/** Resets VRCX subscriptions between tests. */
export function resetVrcxForTest(): void {
  unsubSleep?.();
  unsubSleep = null;
}
