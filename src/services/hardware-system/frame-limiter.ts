import { signal } from "nsh";
import {
  FrameLimiterPresets,
  type EventLogFailure,
  type EventLogFrameLimitChanged,
  type FrameLimitConfigOption,
  type FrameLimiterAppPreset,
} from "../../models";
import { deepEqual } from "../../utils/object-utils";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
  sleepMode,
} from "../foundation";
import { onHmdConnect } from "./hmd-connection";
import {
  getAppFrameLimit,
  openvrStatus,
  setAppFrameLimit,
} from "./openvr";

export { FrameLimiterPresets };
export type { FrameLimiterAppPreset };

export const activeFrameLimits = signal<Record<number, FrameLimitConfigOption | null>>({});

let pollingEnabled = true;
let refreshRevision = 0;
let unsubscribers: Array<() => void> = [];
let initialized = false;

function formatFrameLimitForLog(value: FrameLimitConfigOption): string {
  if (value === "AUTO") return "frame-limiter.selector.auto";
  if (value === 0) return "frame-limiter.selector.noLimit";
  if (typeof value === "number") {
    return `${Math.round((1 / (value + 1)) * 100)}%`;
  }
  return "";
}

export async function getActiveFrameLimitForAppId(
  appId: number
): Promise<FrameLimitConfigOption | null> {
  if (openvrStatus() !== "INITIALIZED") return null;
  try {
    const limits = await getAppFrameLimit(appId);
    if (limits === null) return "AUTO";
    const maxVal = Math.max(limits.framesToThrottle, limits.additionalFramesToPredict);
    if (maxVal === 0 || maxVal === 1 || maxVal === 2 || maxVal === 3 || maxVal === 4 || maxVal === 5) {
      return maxVal;
    }
    return "AUTO";
  } catch {
    return null;
  }
}

export async function refreshActiveFrameLimits(): Promise<
  Record<number, FrameLimitConfigOption | null>
> {
  if (openvrStatus() !== "INITIALIZED") return activeFrameLimits();
  const revision = ++refreshRevision;
  const apps = automationConfigs().FRAME_LIMIT_AUTOMATIONS.configs;
  const entries = await Promise.all(
    apps.map(async ({ appId }) => [appId, await getActiveFrameLimitForAppId(appId)] as const)
  );
  if (revision !== refreshRevision || openvrStatus() !== "INITIALIZED") return activeFrameLimits();
  const next: Record<number, FrameLimitConfigOption | null> = {};
  for (const [id, val] of entries) {
    next[id] = val;
  }
  if (!deepEqual(activeFrameLimits(), next)) activeFrameLimits.set(next);
  return next;
}

export function watchActiveFrameLimits(): () => void {
  let stopped = false;
  let timer: number | undefined;
  const refresh = async () => {
    await refreshActiveFrameLimits();
    if (!stopped && pollingEnabled) timer = setTimeout(refresh, 1000);
  };
  void refresh();
  return () => {
    stopped = true;
    refreshRevision++;
    clearTimeout(timer);
  };
}

export async function setFrameLimitForAppId(
  appId: number,
  value: FrameLimitConfigOption
): Promise<void> {
  if (openvrStatus() !== "INITIALIZED") return;
  if (value === "DISABLED") return;
  refreshRevision++;

  if (value === "AUTO") {
    activeFrameLimits.update((prev) => {
      const next = { ...prev };
      delete next[appId];
      return next;
    });
    await setAppFrameLimit(appId, null);
    return;
  }

  activeFrameLimits.update((prev) => ({ ...prev, [appId]: value }));
  await setAppFrameLimit(appId, {
    additionalFramesToPredict: value,
    framesToThrottle: value,
  });
}

export async function applyFrameLimitAutomation(
  appId: number,
  appName: string,
  value: FrameLimitConfigOption,
  reason?: EventLogFrameLimitChanged["reason"]
): Promise<boolean> {
  if (value === "DISABLED") return false;
  if (openvrStatus() !== "INITIALIZED") return false;

  let failure: EventLogFailure | undefined;
  try {
    await setFrameLimitForAppId(appId, value);
  } catch {
    failure = "UNKNOWN";
  }

  if (reason) {
    logEvent({
      type: "frameLimitChanged",
      appName,
      limit: formatFrameLimitForLog(value),
      reason,
      failure,
    });
  }
  return failure === undefined;
}

async function applyForSleepState(
  asleep: boolean,
  reason?: EventLogFrameLimitChanged["reason"]
): Promise<void> {
  const cfg = automationConfigs().FRAME_LIMIT_AUTOMATIONS;
  if (!cfg.enabled || openvrStatus() !== "INITIALIZED") return;
  for (const appConfig of cfg.configs) {
    const value = asleep ? appConfig.onSleepEnable : appConfig.onSleepDisable;
    await applyFrameLimitAutomation(appConfig.appId, appConfig.appLabel, value, reason);
  }
}

async function applyForSleepPreparation(): Promise<void> {
  const cfg = automationConfigs().FRAME_LIMIT_AUTOMATIONS;
  if (!cfg.enabled || openvrStatus() !== "INITIALIZED") return;
  for (const appConfig of cfg.configs) {
    await applyFrameLimitAutomation(
      appConfig.appId,
      appConfig.appLabel,
      appConfig.onSleepPreparation,
      "SLEEP_PREPARATION"
    );
  }
}

export function initFrameLimiterService(options?: { poll?: boolean; debounceMs?: number }): void {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onSleepModeChange((transition) => {
      void applyForSleepState(
        transition.enabled,
        transition.enabled ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED"
      );
    }),
    onSleepPreparation(() => {
      void applyForSleepPreparation();
    }),
    onHmdConnect(() => {
      void applyForSleepState(sleepMode());
    }, options?.debounceMs),
  ];

  pollingEnabled = options?.poll !== false;
}

export function resetFrameLimiterForTest(): void {
  initialized = false;
  refreshRevision++;
  pollingEnabled = true;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  activeFrameLimits.set({});
}
