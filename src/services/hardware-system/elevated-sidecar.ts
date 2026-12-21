import { computed, signal } from "nsh";
import { t } from "../../i18n";
import type { DisableResult, EnableResult } from "../../models";
import {
  appSettings,
  automationConfigs,
  dismissToast,
  invokeCore,
  onAutomationConfigsChange,
  onCoreEvent,
  showToast,
  updateAppSettings,
} from "../foundation";
import { refreshOpenvrDashboardVisible } from "./openvr";

export type { DisableResult, EnableResult };
export type ElevatedFeaturesOperation = "idle" | "enabling" | "disabling";
export type ElevatedFeaturesFailure =
  | { operation: "enable"; result: Exclude<EnableResult, { result: "ok" }> }
  | { operation: "disable"; result: Exclude<DisableResult, { result: "ok" }> };

export const elevatedSidecarActive = signal<boolean>(false);
export const elevatedFeaturesEnabled = computed<boolean>(
  () => appSettings().elevatedFeaturesEnabled
);
export const elevatedSidecarOperation = signal<ElevatedFeaturesOperation>("idle");
export const elevatedSidecarFailure = signal<ElevatedFeaturesFailure | null>(null);

export function gpuPowerLimitsRequired(): boolean {
  const power = automationConfigs().GPU_POWER_LIMITS;
  const clocks = automationConfigs().GPU_CLOCK_LIMITS;
  return (
    (power.enabled && (power.onSleepEnable.enabled || power.onSleepDisable.enabled)) ||
    (clocks.enabled && (clocks.onSleepEnable.enabled || clocks.onSleepDisable.enabled))
  );
}

/** Whether any GPU automation (NVML power/clock limits or MSI Afterburner) requires the sidecar. */
export function gpuAutomationsSidecarRequired(): boolean {
  const config = automationConfigs().MSI_AFTERBURNER;
  return (
    gpuPowerLimitsRequired() ||
    (config.enabled && (config.onSleepEnableProfile > 0 || config.onSleepDisableProfile > 0))
  );
}

export function rtssFrameLimiterRequired(): boolean {
  const rtss = automationConfigs().RTSS_FRAME_LIMITER;
  return (
    rtss.enabled &&
    rtss.configs.some(
      (c) =>
        c.onSleepEnable !== null ||
        c.onSleepDisable !== null ||
        c.onSleepPreparation !== null
    )
  );
}

/** Whether any feature (GPU automations or RTSS software frame limiter) requires the shared sidecar. */
export function gpuSidecarRequired(): boolean {
  return gpuAutomationsSidecarRequired() || rtssFrameLimiterRequired();
}

const sidecarListeners = new Set<(active: boolean) => void>();
let operationQueue: Promise<unknown> = Promise.resolve();
let unsubscribers: Array<() => void> = [];
let initialized = false;
let gpuUsers = 0;

function gpuInUse(): boolean {
  return gpuUsers > 0 || gpuSidecarRequired();
}

async function releaseIfIdle(): Promise<void> {
  if (gpuInUse() || !elevatedSidecarActive()) return;
  try {
    if (await invokeCore<boolean>("elevated_sidecar_release")) setSidecarActive(false);
  } catch (err) {
    console.error("[ElevatedSidecar] Could not stop idle helper:", err);
  }
}

function scheduleRelease(): void {
  if (!gpuInUse() && elevatedSidecarActive()) operationQueue = operationQueue.then(releaseIfIdle);
}

export function retainGpuSidecar(): () => void {
  gpuUsers++;
  return () => {
    gpuUsers--;
    scheduleRelease();
  };
}

function setSidecarActive(active: boolean): void {
  if (elevatedSidecarActive() === active) return;
  elevatedSidecarActive.set(active);
  for (const listener of Array.from(sidecarListeners)) {
    try {
      listener(active);
    } catch (err) {
      console.error("[ElevatedSidecar] listener failed:", err);
    }
  }
}

export function onElevatedSidecarChange(listener: (active: boolean) => void): () => void {
  sidecarListeners.add(listener);
  return () => {
    sidecarListeners.delete(listener);
  };
}

export async function refreshElevatedSidecarStatus(): Promise<boolean> {
  try {
    const active = Boolean(await invokeCore<boolean>("elevated_sidecar_started"));
    setSidecarActive(active);
    return active;
  } catch {
    return elevatedSidecarActive();
  }
}

function enqueue<T>(
  operation: Exclude<ElevatedFeaturesOperation, "idle">,
  task: () => Promise<T>
): Promise<T> {
  const run = operationQueue.then(async () => {
    elevatedSidecarOperation.set(operation);
    try {
      return await task();
    } finally {
      elevatedSidecarOperation.set("idle");
    }
  });
  operationQueue = run.catch(() => undefined);
  return run;
}

export async function ensureGpuSidecar(): Promise<boolean> {
  let attempted = false;
  for (;;) {
    const pending = operationQueue;
    await pending;
    if (pending !== operationQueue) continue;
    if (!gpuInUse() || !elevatedFeaturesEnabled()) return false;
    if (elevatedSidecarActive()) return true;
    if (attempted || elevatedSidecarFailure()) return false;
    attempted = true;
    await enableElevatedFeatures(false);
  }
}

export function enableElevatedFeatures(interactive = true): Promise<EnableResult> {
  return enqueue("enabling", async (): Promise<EnableResult> => {
    const wasEnabled = appSettings().elevatedFeaturesEnabled;
    let promptToast: string | undefined;
    let pending = interactive;
    const unsubscribe = interactive
      ? onCoreEvent("elevation-prompt-shown-event", async () => {
          if (!(await refreshOpenvrDashboardVisible()) || !pending || promptToast) return;
          promptToast = showToast(t("settings.general.adminPrivileges.dialogs.promptOnDesktop.title"), {
            description: t("settings.general.adminPrivileges.dialogs.promptOnDesktop.message"),
            timeout: null,
          });
        })
      : undefined;
    let result: EnableResult;
    try {
      const raw = await invokeCore<EnableResult>("elevated_features_enable");
      result = raw?.result ? raw : { result: "installFailed" };
    } catch {
      result = { result: "installFailed" };
    } finally {
      pending = false;
      unsubscribe?.();
      if (promptToast) dismissToast(promptToast);
    }

    if (result.result === "ok") {
      if (!wasEnabled) updateAppSettings({ elevatedFeaturesEnabled: true });
      elevatedSidecarFailure.set(null);
      setSidecarActive(true);
      await releaseIfIdle();
      return result;
    }

    if (!wasEnabled || interactive || result.result === "notSupported") {
      updateAppSettings({ elevatedFeaturesEnabled: false });
    }
    if (!interactive || result.result !== "promptDeclined") {
      elevatedSidecarFailure.set({ operation: "enable", result });
    }
    return result;
  });
}

export function disableElevatedFeatures(): Promise<DisableResult> {
  return enqueue("disabling", async (): Promise<DisableResult> => {
    updateAppSettings({ elevatedFeaturesEnabled: false });
    let result: DisableResult;
    try {
      const raw = await invokeCore<DisableResult>("elevated_features_disable");
      result = raw?.result ? raw : { result: "cleanupFailed", reason: "Invalid response" };
    } catch (err) {
      result = { result: "cleanupFailed", reason: String(err) };
    }

    setSidecarActive(false);
    if (result.result === "ok") {
      elevatedSidecarFailure.set(null);
      return result;
    }
    elevatedSidecarFailure.set({ operation: "disable", result });
    return result;
  });
}

export async function initElevatedSidecarService(options?: {
  autoEnable?: boolean;
}): Promise<void> {
  if (initialized) return;
  initialized = true;

  const onStarted = () => {
    if (elevatedSidecarOperation() === "disabling") return;
    setSidecarActive(true);
    scheduleRelease();
  };
  const onStopped = () => setSidecarActive(false);

  let configured = gpuSidecarRequired();
  unsubscribers = [
    onAutomationConfigsChange(() => {
      const required = gpuSidecarRequired();
      if (required === configured) return;
      configured = required;
      if (!required) scheduleRelease();
      else if (options?.autoEnable !== false) void ensureGpuSidecar();
    }),
    onCoreEvent("elevated-sidecar-started-event", onStarted),
    onCoreEvent("ELEVATED_SIDECAR_STARTED", onStarted),
    onCoreEvent("elevated-sidecar-stopped-event", onStopped),
    onCoreEvent("ELEVATED_SIDECAR_STOPPED", onStopped),
  ];

  await refreshElevatedSidecarStatus();

  if (!gpuInUse()) scheduleRelease();
  else if (options?.autoEnable !== false) void ensureGpuSidecar();
}

export function resetElevatedSidecarForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  sidecarListeners.clear();
  gpuUsers = 0;
  operationQueue = Promise.resolve();
  elevatedSidecarActive.set(false);
  elevatedSidecarOperation.set("idle");
  elevatedSidecarFailure.set(null);
}
