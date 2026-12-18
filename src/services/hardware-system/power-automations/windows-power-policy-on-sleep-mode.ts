import { signal } from "nsh";
import type { WindowsPowerPolicy } from "../../../models";
import {
  automationConfigs,
  invokeCore,
  logEvent,
  onSleepModeChange,
} from "../../foundation";

export const windowsPowerPolicies = signal<WindowsPowerPolicy[]>([]);
export const activeWindowsPowerPolicy = signal<WindowsPowerPolicy | null>(null);

let unsubscribers: Array<() => void> = [];
let initialized = false;

export async function refreshWindowsPowerPolicies(): Promise<WindowsPowerPolicy[]> {
  try {
    const policies = await invokeCore<WindowsPowerPolicy[]>("get_windows_power_policies");
    if (Array.isArray(policies)) {
      windowsPowerPolicies.set(policies);
    }
  } catch {
    // Keep last known policy list when unavailable.
  }
  await getActiveWindowsPowerPolicy();
  return windowsPowerPolicies();
}

export async function getActiveWindowsPowerPolicy(): Promise<WindowsPowerPolicy | null> {
  try {
    const policy = await invokeCore<WindowsPowerPolicy | null>("active_windows_power_policy");
    if (policy && typeof policy === "object" && typeof policy.guid === "string") {
      const normalized: WindowsPowerPolicy = {
        guid: policy.guid.toUpperCase(),
        name: policy.name,
      };
      activeWindowsPowerPolicy.set(normalized);
      const existing = windowsPowerPolicies();
      const idx = existing.findIndex((p) => p.guid.toUpperCase() === normalized.guid);
      if (idx === -1) {
        windowsPowerPolicies.set([...existing, normalized]);
      } else {
        windowsPowerPolicies.set(existing.map((p, i) => (i === idx ? normalized : p)));
      }
      return normalized;
    }
    activeWindowsPowerPolicy.set(null);
    return null;
  } catch {
    return activeWindowsPowerPolicy();
  }
}

export async function setWindowsPowerPolicy(
  guid: string,
  reason?: "SLEEP_MODE_ENABLED" | "SLEEP_MODE_DISABLED"
): Promise<boolean> {
  const normalizedGuid = guid.toUpperCase();
  try {
    await invokeCore("set_windows_power_policy", { guid: normalizedGuid });
  } catch {
    if (reason) {
      const policyName =
        windowsPowerPolicies().find((p) => p.guid.toUpperCase() === normalizedGuid)?.name ??
        "Unknown Policy";
      logEvent({
        type: "windowsPowerPolicySet",
        reason,
        policyName,
        failure: "UNKNOWN",
      });
    }
    return false;
  }

  const current = await getActiveWindowsPowerPolicy();
  const applied = current?.guid.toUpperCase() === normalizedGuid;
  if (reason) {
    const policyName =
      windowsPowerPolicies().find((p) => p.guid.toUpperCase() === normalizedGuid)?.name ??
      current?.name ??
      "Unknown Policy";
    logEvent({
      type: "windowsPowerPolicySet",
      reason,
      policyName,
      failure: applied ? undefined : "UNKNOWN",
    });
  }
  return applied;
}

export async function initWindowsPowerPolicyAutomation(): Promise<void> {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onSleepModeChange((transition) => {
      const configs = automationConfigs();
      if (transition.enabled) {
        const cfg = configs.WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE;
        if (cfg.enabled && cfg.powerPolicy) {
          void setWindowsPowerPolicy(cfg.powerPolicy, "SLEEP_MODE_ENABLED");
        }
      } else {
        const cfg = configs.WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE;
        if (cfg.enabled && cfg.powerPolicy) {
          void setWindowsPowerPolicy(cfg.powerPolicy, "SLEEP_MODE_DISABLED");
        }
      }
    }),
  ];

  await refreshWindowsPowerPolicies();
}

export function resetWindowsPowerPolicyForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  windowsPowerPolicies.set([]);
  activeWindowsPowerPolicy.set(null);
}
