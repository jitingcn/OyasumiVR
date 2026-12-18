import { computed, signal } from "nsh";
import type { DisableResult, EnableResult } from "../../models";
import {
  appSettings,
  invokeCore,
  onCoreEvent,
  updateAppSettings,
} from "../foundation";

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

export function enableElevatedFeatures(interactive = true): Promise<EnableResult> {
  return enqueue("enabling", async (): Promise<EnableResult> => {
    const wasEnabled = appSettings().elevatedFeaturesEnabled;
    let result: EnableResult;
    try {
      const raw = await invokeCore<EnableResult>("elevated_features_enable");
      result = raw && typeof raw === "object" && "result" in raw ? raw : { result: "ok" };
    } catch {
      result = { result: "installFailed" };
    }

    if (result.result === "ok") {
      updateAppSettings({ elevatedFeaturesEnabled: true });
      elevatedSidecarFailure.set(null);
      return result;
    }

    if (!wasEnabled || interactive || result.result === "notSupported") {
      updateAppSettings({ elevatedFeaturesEnabled: false });
    }
    if (!interactive) {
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
      result = raw && typeof raw === "object" && "result" in raw ? raw : { result: "ok" };
    } catch (err) {
      result = { result: "cleanupFailed", reason: String(err) };
    }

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

  const onStarted = () => setSidecarActive(true);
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
    appSettings().elevatedFeaturesEnabled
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
