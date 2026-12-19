import { computed, signal } from "nsh";
import { t } from "../../i18n";
import type { DisableResult, EnableResult } from "../../models";
import {
  appSettings,
  automationConfigs,
  dismissToast,
  invokeCore,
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
  const config = automationConfigs().GPU_POWER_LIMITS;
  return config.enabled && (config.onSleepEnable.enabled || config.onSleepDisable.enabled);
}

export function gpuSidecarRequired(): boolean {
  const config = automationConfigs().MSI_AFTERBURNER;
  return (
    gpuPowerLimitsRequired() ||
    (config.enabled && (config.onSleepEnableProfile > 0 || config.onSleepDisableProfile > 0))
  );
}

const sidecarListeners = new Set<(active: boolean) => void>();
let operationQueue: Promise<unknown> = Promise.resolve();
let unsubscribers: Array<() => void> = [];
let initialized = false;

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
  await operationQueue;
  if (elevatedSidecarActive()) return true;
  if (!elevatedFeaturesEnabled() || elevatedSidecarFailure()) return false;
  return (await enableElevatedFeatures(false)).result === "ok";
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
    if (elevatedSidecarOperation() !== "disabling") setSidecarActive(true);
  };
  const onStopped = () => setSidecarActive(false);

  unsubscribers = [
    onCoreEvent("elevated-sidecar-started-event", onStarted),
    onCoreEvent("ELEVATED_SIDECAR_STARTED", onStarted),
    onCoreEvent("elevated-sidecar-stopped-event", onStopped),
    onCoreEvent("ELEVATED_SIDECAR_STOPPED", onStopped),
  ];

  await refreshElevatedSidecarStatus();

  if (
    options?.autoEnable !== false &&
    !elevatedSidecarActive() &&
    elevatedFeaturesEnabled() &&
    gpuSidecarRequired()
  ) {
    void enableElevatedFeatures(false).catch(() => {});
  }
}

export function resetElevatedSidecarForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  sidecarListeners.clear();
  operationQueue = Promise.resolve();
  elevatedSidecarActive.set(false);
  elevatedSidecarOperation.set("idle");
  elevatedSidecarFailure.set(null);
}
