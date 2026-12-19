import { signal } from "nsh";
import type { NvmlDevice, NvmlStatus } from "../../models";
import { sleep } from "../../utils/promise-utils";
import { invokeCore } from "../foundation";
import {
  elevatedSidecarActive,
  gpuPowerLimitsRequired,
  onElevatedSidecarChange,
  retainGpuSidecar,
} from "./elevated-sidecar";

export type { NvmlStatus };

export const NVML_ERROR_STATUSES: NvmlStatus[] = [
  "DriverNotLoaded",
  "LibLoadingError",
  "NoPermission",
  "NvmlUnknownError",
  "UnknownError",
];

export const nvmlStatus = signal<NvmlStatus>("Initializing");
export const nvmlDevices = signal<NvmlDevice[]>([]);

const deviceListeners = new Set<(devices: NvmlDevice[]) => void>();
let unsubscribe: (() => void) | undefined;
let pending: Promise<void> | undefined;
let generation = 0;

function notifyDevices(devices: NvmlDevice[]): void {
  for (const listener of Array.from(deviceListeners)) {
    try {
      listener(devices);
    } catch (err) {
      console.error("[NVML] device listener failed:", err);
    }
  }
}

export function onNvmlDevicesChange(listener: (devices: NvmlDevice[]) => void): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

async function loadDevices(version: number, afterWrite: boolean): Promise<void> {
  const release = retainGpuSidecar();
  try {
    let status: NvmlStatus = afterWrite ? "InitComplete" : await invokeCore<NvmlStatus>("nvml_status");
    for (let i = 0; status === "Initializing" && i < 10; i++) {
      await sleep(250);
      if (version !== generation) return;
      status = await invokeCore<NvmlStatus>("nvml_status");
    }
    if (version !== generation) return;
    if (status !== "InitComplete") {
      nvmlStatus.set(status === "Initializing" || !status ? "UnknownError" : status);
      nvmlDevices.set([]);
      return;
    }
    const devices = await invokeCore<NvmlDevice[]>("nvml_get_devices");
    if (version !== generation) return;
    if (!Array.isArray(devices)) {
      nvmlStatus.set("UnknownError");
      return;
    }
    nvmlStatus.set("InitComplete");
    nvmlDevices.set(devices);
    notifyDevices(devices);
  } catch {
    if (version === generation && !afterWrite) nvmlStatus.set("UnknownError");
  } finally {
    if (version === generation) pending = undefined;
    release();
  }
}

export async function refreshNvml(): Promise<{ status: NvmlStatus; devices: NvmlDevice[] }> {
  if (elevatedSidecarActive()) {
    pending ??= loadDevices(generation, false);
    await pending;
  }
  return { status: nvmlStatus(), devices: nvmlDevices() };
}

export async function setGpuPowerManagementLimit(
  uuid: string,
  limitMw: number
): Promise<void> {
  const version = generation;
  const powerLimit = Math.floor(limitMw);
  const release = retainGpuSidecar();
  try {
    await invokeCore("nvml_set_power_management_limit", { uuid, powerLimit });
    if (version !== generation || !elevatedSidecarActive()) return;
    pending = loadDevices(++generation, true);
    await pending;
  } finally {
    release();
  }
}

function invalidateDevices(): void {
  generation++;
  pending = undefined;
  nvmlStatus.set("Initializing");
  nvmlDevices.set([]);
}

export async function initNvmlService(): Promise<void> {
  if (unsubscribe) return;
  unsubscribe = onElevatedSidecarChange((active) => {
    if (!active) invalidateDevices();
    else if (gpuPowerLimitsRequired()) void refreshNvml();
  });
  if (elevatedSidecarActive() && gpuPowerLimitsRequired()) await refreshNvml();
}

export function resetNvmlForTest(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  deviceListeners.clear();
  invalidateDevices();
}
