import { signal } from "nsh";
import type { NvmlDevice, NvmlStatus } from "../../models";
import { invokeCore } from "../foundation";
import { elevatedSidecarActive, onElevatedSidecarChange } from "./elevated-sidecar";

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
let pollInterval: ReturnType<typeof setInterval> | null = null;
let unsubscribers: Array<() => void> = [];
let initialized = false;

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

export async function refreshNvml(): Promise<{ status: NvmlStatus; devices: NvmlDevice[] }> {
  try {
    const status = await invokeCore<NvmlStatus>("nvml_status");
    if (status) {
      nvmlStatus.set(status);
    }
    if (nvmlStatus() === "InitComplete") {
      const devices = await invokeCore<NvmlDevice[]>("nvml_get_devices");
      if (Array.isArray(devices)) {
        nvmlDevices.set(devices);
        notifyDevices(devices);
      }
    }
  } catch {
    // Retain last known NVML state on transient failure.
  }
  return { status: nvmlStatus(), devices: nvmlDevices() };
}

export async function setGpuPowerManagementLimit(
  uuid: string,
  limitMw: number
): Promise<void> {
  const powerLimit = Math.floor(limitMw);
  await invokeCore("nvml_set_power_management_limit", { uuid, powerLimit });
  try {
    const devices = await invokeCore<NvmlDevice[]>("nvml_get_devices");
    if (Array.isArray(devices)) {
      nvmlDevices.set(devices);
      notifyDevices(devices);
    }
  } catch {
    // Ignore post-write refresh error; the limit itself succeeded.
  }
}

function startPolling(): void {
  if (pollInterval !== null) return;
  pollInterval = setInterval(() => {
    if (elevatedSidecarActive()) {
      void refreshNvml();
    }
  }, 5000);
}

function stopPolling(): void {
  if (pollInterval !== null) {
    clearInterval(pollInterval);
    pollInterval = null;
  }
}

export async function initNvmlService(options?: { poll?: boolean }): Promise<void> {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onElevatedSidecarChange((active) => {
      if (active) {
        void refreshNvml();
        if (options?.poll !== false) startPolling();
      } else {
        stopPolling();
      }
    }),
  ];

  if (elevatedSidecarActive()) {
    await refreshNvml();
    if (options?.poll !== false) startPolling();
  }
}

export function resetNvmlForTest(): void {
  initialized = false;
  stopPolling();
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  deviceListeners.clear();
  nvmlStatus.set("Initializing");
  nvmlDevices.set([]);
}
