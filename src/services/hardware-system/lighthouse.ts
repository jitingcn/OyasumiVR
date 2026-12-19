import { computed, effect, signal, untracked } from "nsh";
import type {
  DisabledLighthouse,
  EventLogLighthouseSetPowerState,
  LighthouseDevice,
  LighthouseDeviceModel_Serialize,
  LighthouseDevicePowerState,
  LighthouseStatus,
} from "../../models";
import { pRetry, sleep } from "../../utils/promise-utils";
import {
  appSettings,
  invokeCore,
  logEvent,
  onCoreEvent,
  showToast,
} from "../foundation";

export type { LighthouseStatus };

const DEFAULT_SCAN_DURATION = 8;
const POWER_OFF_DELAY_MS = 100;

export const lighthouseStatus = signal<LighthouseStatus>("uninitialized");
export const lighthouseScanning = signal<boolean>(false);
export const lighthouseDevices = signal<LighthouseDevice[]>([]);
const disabledLighthouseIds = signal<ReadonlySet<string>>(new Set());
const disabledDevicesSynced = signal<boolean>(false);

export const enabledLighthouseDevices = computed<LighthouseDevice[]>(() => {
  const disabled = disabledLighthouseIds();
  return lighthouseDevices().filter((d) => !disabled.has(d.id));
});

const deviceListeners = new Set<(devices: LighthouseDevice[]) => void>();
const transitions = new Map<string, number>();
let lastTransitionId = 0;

let unsubscribers: Array<() => void> = [];
let scanTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;
let effectRegistered = false;
let lastPowerControl: boolean | null = null;
const activeEpoch = signal(0);

function notifyDevices(devices: LighthouseDevice[]): void {
  for (const listener of Array.from(deviceListeners)) {
    try {
      listener(devices);
    } catch (err) {
      console.error("[Lighthouse] device listener failed:", err);
    }
  }
}

function setDevices(next: LighthouseDevice[]): void {
  lighthouseDevices.set(next);
  notifyDevices(next);
}

function upsertDevice(device: LighthouseDeviceModel_Serialize): void {
  const current = lighthouseDevices();
  const idx = current.findIndex((d) => d.id === device.id);
  if (idx === -1) {
    setDevices([...current, { ...device }]);
  } else {
    const next = current.map((d, i) => (i === idx ? { ...d, ...device } : d));
    setDevices(next);
  }
}

function updateDevicePowerState(
  deviceId: string,
  powerState: LighthouseDevicePowerState,
  v1Timeout: number | null
): void {
  const current = lighthouseDevices();
  const idx = current.findIndex((d) => d.id === deviceId);
  if (idx === -1) {
    void refreshLighthouseDevices();
    return;
  }
  const next = current.map((d, i) =>
    i === idx ? { ...d, powerState, v1Timeout } : d
  );
  setDevices(next);
}

export function onLighthouseDevicesChange(
  listener: (devices: LighthouseDevice[]) => void
): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

export function deviceNeedsIdentifier(device: LighthouseDevice): boolean {
  return (
    device.deviceType === "lighthouseV1" &&
    !appSettings().v1LighthouseIdentifiers[device.id]
  );
}

export async function scanLighthouses(durationSec = DEFAULT_SCAN_DURATION): Promise<void> {
  await invokeCore("lighthouse_start_scan", { duration: durationSec });
}

export async function refreshLighthouseDevices(): Promise<LighthouseDevice[]> {
  try {
    const [status, rawDevices] = await Promise.all([
      invokeCore<LighthouseStatus>("lighthouse_get_status").catch(() => lighthouseStatus()),
      invokeCore<LighthouseDeviceModel_Serialize[]>("lighthouse_get_devices").catch(() => []),
    ]);
    if (status) {
      lighthouseStatus.set(status);
    }
    if (Array.isArray(rawDevices)) {
      const existingById = new Map(lighthouseDevices().map((d) => [d.id, d]));
      const merged = rawDevices.map((d) => ({
        ...existingById.get(d.id),
        ...d,
      }));
      setDevices(merged);
    }
  } catch {
    // Keep existing list on transient error.
  }
  return lighthouseDevices();
}

export async function resetLighthouse(): Promise<void> {
  setDevices([]);
  await invokeCore("lighthouse_reset");
}

export async function restartBluetoothRadio(): Promise<void> {
  await invokeCore("lighthouse_restart_bluetooth_radio");
}

export async function syncDisabledLighthouses(devices: DisabledLighthouse[]): Promise<void> {
  disabledLighthouseIds.set(new Set(devices.map((d) => d.id)));
  await invokeCore("lighthouse_set_disabled_devices", { devices });
  disabledDevicesSynced.set(true);
}

export function logLighthousePowerState(
  reached: boolean[],
  state: EventLogLighthouseSetPowerState["state"],
  reason: EventLogLighthouseSetPowerState["reason"],
  devicesCategoryOverride?: EventLogLighthouseSetPowerState["devices"]
): void {
  const changed = reached.filter(Boolean).length;
  const failed = reached.length - changed;
  for (const [count, failure] of [
    [changed, undefined],
    [failed, "BASE_STATION_NO_RESPONSE"],
  ] as const) {
    if (!count) continue;
    logEvent({
      type: "lighthouseSetPowerState",
      reason,
      devices: devicesCategoryOverride ?? (count > 1 ? "VARIOUS" : "SINGLE"),
      state,
      failure,
    });
  }
}

export interface SetLighthousePowerStateOptions {
  force?: boolean;
  logReason?: EventLogLighthouseSetPowerState["reason"];
  confirmTimeoutMs?: number;
  retryAttempts?: number;
  retryDelayMs?: number;
  signal?: AbortSignal;
}

export async function setLighthousePowerState(
  deviceOrId: LighthouseDevice | string,
  state: LighthouseDevicePowerState,
  options?: SetLighthousePowerStateOptions
): Promise<boolean> {
  const device =
    typeof deviceOrId === "string"
      ? lighthouseDevices().find((d) => d.id === deviceOrId)
      : deviceOrId;
  const signal = options?.signal;
  if (!device || signal?.aborted) return false;
  if (disabledLighthouseIds().has(device.id)) return false;

  let v1Identifier: number | null = null;
  if (device.deviceType === "lighthouseV1") {
    const rawIdentifier = appSettings().v1LighthouseIdentifiers[device.id];
    if (!rawIdentifier) return false;
    v1Identifier = Number.parseInt(rawIdentifier, 16);
    if (!Number.isFinite(v1Identifier)) return false;
  }

  const force = options?.force ?? false;
  let transition: number | undefined;
  if (!force) {
    transition = ++lastTransitionId;
    transitions.set(device.id, transition);
    const marker =
      state === "on" || state === "sleep" || state === "standby" ? state : undefined;
    setDevices(
      lighthouseDevices().map((d) =>
        d.id === device.id ? { ...d, transitioningToPowerState: marker } : d
      )
    );
  }

  const retryAttempts = options?.retryAttempts ?? 3;
  const retryDelayMs = options?.retryDelayMs ?? 150;

  let reached = false;
  let abort: (() => void) | undefined;
  const cancelled = signal && new Promise<void>((resolve) => {
    abort = () => resolve();
    signal.addEventListener("abort", abort);
  });
  try {
    try {
      const command = pRetry(
        async () => {
          if (signal?.aborted || (transition !== undefined && transitions.get(device.id) !== transition)) return;
          await invokeCore("lighthouse_set_device_power_state", {
            deviceId: device.id,
            powerState: state,
            v1Timeout: null,
            v1Identifier,
          });
        },
        retryAttempts,
        retryDelayMs
      );
      if (cancelled) await Promise.race([command, cancelled]);
      else await command;
      if (signal?.aborted) return false;
    } catch {
      return false;
    }

    const expected =
      device.deviceType === "lighthouseV1" && state === "standby" ? "sleep" : state;
    reached = await new Promise<boolean>((resolve) => {
      const onAbort = () => finish(false);
      function finish(ok: boolean): void {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        unsubscribe();
        resolve(ok);
      }
      const deviceId = device.id;
      function check(devices: LighthouseDevice[], timedOut = false): void {
        const current = devices.find((d) => d.id === deviceId);
        if (!current || (transition !== undefined && transitions.get(deviceId) !== transition)) {
          finish(false);
        } else if (current.powerState === expected) {
          finish(true);
        } else if (timedOut) {
          finish(expected === "on" && current.powerState === "booting");
        }
      }
      const unsubscribe = onLighthouseDevicesChange(check);
      signal?.addEventListener("abort", onAbort);
      const timer = setTimeout(() => check(lighthouseDevices(), true), options?.confirmTimeoutMs ?? 10_000);
      check(lighthouseDevices());
    });
    return reached;
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    if (options?.logReason) {
      logLighthousePowerState([reached], state, options.logReason, "SINGLE");
    }
    if (transition !== undefined && transitions.get(device.id) === transition) {
      transitions.delete(device.id);
      setDevices(
        lighthouseDevices().map((d) =>
          d.id === device.id ? { ...d, transitioningToPowerState: undefined } : d
        )
      );
    }
  }
}

export async function setLighthousesPowerState(
  devices: LighthouseDevice[],
  state: LighthouseDevicePowerState,
  reason?: EventLogLighthouseSetPowerState["reason"],
  options?: Omit<SetLighthousePowerStateOptions, "logReason">
): Promise<boolean[]> {
  const reachable = devices.filter(
    (d) => !disabledLighthouseIds().has(d.id) && !deviceNeedsIdentifier(d)
  );
  if (reachable.length === 0) return [];

  const isPowerOff = state === "sleep" || state === "standby";
  const spaced = isPowerOff && appSettings().lighthousePowerOffDelay;

  let results: boolean[];
  if (!spaced) {
    results = await Promise.all(
      reachable.map((device) => setLighthousePowerState(device, state, options))
    );
  } else {
    results = [];
    for (let i = 0; i < reachable.length; i += 1) {
      results.push(await setLighthousePowerState(reachable[i], state, options));
      if (i < reachable.length - 1) {
        await sleep(POWER_OFF_DELAY_MS);
      }
    }
  }

  if (reason) {
    logLighthousePowerState(results, state, reason);
  }
  return results;
}

export async function setLighthousePowerStateForUser(
  deviceOrId: LighthouseDevice | string,
  state: LighthouseDevicePowerState,
  deviceName: string,
  force = false
): Promise<boolean> {
  const reached = await setLighthousePowerState(deviceOrId, state, { force });
  if (!reached) {
    showToast(`Failed to change power state of ${deviceName}`, {
      tone: "destructive",
      timeout: 6000,
    });
  }
  return reached;
}

function scheduleContinuousScan(): void {
  if (scanTimer !== null) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }
  if (
    !initialized ||
    lighthouseScanning() ||
    lighthouseStatus() !== "ready" ||
    !appSettings().lighthousePowerControl ||
    !disabledDevicesSynced()
  ) {
    return;
  }
  scanTimer = setTimeout(() => {
    scanTimer = null;
    if (
      initialized &&
      !lighthouseScanning() &&
      lighthouseStatus() === "ready" &&
      appSettings().lighthousePowerControl &&
      disabledDevicesSynced()
    ) {
      void scanLighthouses(DEFAULT_SCAN_DURATION).catch(() => {});
    }
  }, 1000);
}

function ensureSettingsSyncEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const enabled = appSettings().lighthousePowerControl;
    const scanning = lighthouseScanning();
    const status = lighthouseStatus();
    const synced = disabledDevicesSynced();
    untracked(() => {
      if (lastPowerControl !== enabled) {
        lastPowerControl = enabled;
        if (enabled) {
          void refreshLighthouseDevices();
        } else {
          queueMicrotask(() => {
            if (initialized && !appSettings().lighthousePowerControl) {
              void resetLighthouse().catch(() => {});
            }
          });
        }
      }
      if (!scanning && status === "ready" && enabled && synced) {
        scheduleContinuousScan();
      }
    });
  });
}

export async function initLighthouseService(options?: { autoScan?: boolean }): Promise<void> {
  if (initialized) return;
  initialized = true;
  ensureSettingsSyncEffect();

  const onStatus = (payload: unknown) => {
    if (payload && typeof payload === "object" && "status" in payload) {
      const next = (payload as { status: LighthouseStatus }).status;
      if (next !== lighthouseStatus()) {
        lighthouseStatus.set(next);
      }
    }
  };

  const onScanning = (payload: unknown) => {
    if (payload && typeof payload === "object" && "scanning" in payload) {
      const next = Boolean((payload as { scanning: boolean }).scanning);
      if (next !== lighthouseScanning()) {
        lighthouseScanning.set(next);
      }
    }
  };

  const onDiscovered = (payload: unknown) => {
    if (payload && typeof payload === "object" && "device" in payload) {
      upsertDevice((payload as { device: LighthouseDeviceModel_Serialize }).device);
    }
  };

  const onPowerStateChanged = (payload: unknown) => {
    if (payload && typeof payload === "object" && "deviceId" in payload && "powerState" in payload) {
      const evt = payload as {
        deviceId: string;
        powerState: LighthouseDevicePowerState;
        v1Timeout?: number | null;
      };
      updateDevicePowerState(evt.deviceId, evt.powerState, evt.v1Timeout ?? null);
    }
  };

  unsubscribers = [
    onCoreEvent("lighthouse-status-changed-event", onStatus),
    onCoreEvent("LIGHTHOUSE_STATUS_CHANGED", onStatus),
    onCoreEvent("lighthouse-scanning-status-changed-event", onScanning),
    onCoreEvent("LIGHTHOUSE_SCANNING_STATUS_CHANGED", onScanning),
    onCoreEvent("lighthouse-device-discovered-event", onDiscovered),
    onCoreEvent("LIGHTHOUSE_DEVICE_DISCOVERED", onDiscovered),
    onCoreEvent("lighthouse-device-power-state-changed-event", onPowerStateChanged),
    onCoreEvent("LIGHTHOUSE_DEVICE_POWER_STATE_CHANGED", onPowerStateChanged),
  ];

  lastPowerControl = appSettings().lighthousePowerControl;
  if (lastPowerControl) {
    await refreshLighthouseDevices();
  }
  if (options?.autoScan !== false) {
    activeEpoch.update((n) => n + 1);
  }
}

export function resetLighthouseForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  lastPowerControl = null;
  if (scanTimer !== null) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  transitions.clear();
  setDevices([]);
  deviceListeners.clear();
  lighthouseStatus.set("uninitialized");
  lighthouseScanning.set(false);
  disabledLighthouseIds.set(new Set());
  disabledDevicesSynced.set(false);
}
