import { effect, signal, untracked } from "nsh";
import type {
  BindingOriginData,
  CoreOVRDevice,
  OVRDevice,
  OVRFrameLimits,
  OpenVRStatus,
} from "../../models";
import { fromCoreDevice } from "../../models";
import {
  appSettings,
  invokeCore,
  onCoreEvent,
  updateAppSettings,
} from "../foundation";

export type { OpenVRStatus };

export const openvrStatus = signal<OpenVRStatus>("INACTIVE");
export const openvrDevices = signal<OVRDevice[]>([]);
export const openvrDashboardVisible = signal<boolean>(false);

let reportedDevices: OVRDevice[] = [];
let deviceOverrides: Record<string, Partial<OVRDevice>> = {};
const powerControlledSerials = new Set<string>();
const pendingPowerOffs = new Map<number, {
  serial: string;
  finish: (disconnected: boolean) => void;
}>();

const statusListeners = new Set<(status: OpenVRStatus, previous: OpenVRStatus) => void>();
const deviceListeners = new Set<(devices: OVRDevice[]) => void>();
const analogGainListeners = new Set<(gain: number) => void>();

let unsubscribers: Array<() => void> = [];
let autoLaunchQueue: Promise<void> = Promise.resolve();
let autoLaunchSession = 0;
let initialized = false;
let effectRegistered = false;
let lastInitDelayFix: boolean | null = null;
const activeEpoch = signal(0);

function normalizeOpenvrStatus(raw: unknown): OpenVRStatus | null {
  if (raw === "INACTIVE" || raw === "INITIALIZING" || raw === "INITIALIZED") {
    return raw;
  }
  if (raw && typeof raw === "object" && "status" in raw) {
    const nested = (raw as { status?: unknown }).status;
    if (nested === "INACTIVE" || nested === "INITIALIZING" || nested === "INITIALIZED") {
      return nested;
    }
  }
  return null;
}

function extractCoreDevice(raw: unknown): CoreOVRDevice | null {
  if (!raw || typeof raw !== "object") return null;
  if ("device" in raw && (raw as { device?: unknown }).device && typeof (raw as { device?: unknown }).device === "object") {
    return (raw as { device: CoreOVRDevice }).device;
  }
  if ("index" in raw && "class" in raw) {
    return raw as CoreOVRDevice;
  }
  return null;
}

function notifyDevices(devices: OVRDevice[]): void {
  for (const listener of Array.from(deviceListeners)) {
    try {
      listener(devices);
    } catch (err) {
      console.error("[OpenVR] device listener failed:", err);
    }
  }
}

function notifyStatus(next: OpenVRStatus, previous: OpenVRStatus): void {
  for (const listener of Array.from(statusListeners)) {
    try {
      listener(next, previous);
    } catch (err) {
      console.error("[OpenVR] status listener failed:", err);
    }
  }
}

function publishDevices(): void {
  const published = reportedDevices.map((reported) => {
    const merged: OVRDevice = {
      ...reported,
      ...(reported.serialNumber ? deviceOverrides[reported.serialNumber] : undefined),
    };
    merged.isTurningOff = merged.isConnected && Boolean(merged.serialNumber) &&
      pendingPowerOffs.get(merged.index)?.serial === merged.serialNumber;
    if (merged.canPowerOff && merged.serialNumber) {
      powerControlledSerials.add(merged.serialNumber);
    }
    return merged;
  });
  for (const [index, pending] of pendingPowerOffs) {
    if (!published.some((d) => d.index === index && d.isTurningOff)) pending.finish(true);
  }
  openvrDevices.set(published);
  notifyDevices(published);
}

export function applyOpenvrStatusUpdate(next: OpenVRStatus): void {
  const previous = openvrStatus();
  if (previous === next) return;
  autoLaunchSession += 1;
  openvrStatus.set(next);
  if (next === "INACTIVE" || next === "INITIALIZING") {
    reportedDevices = [];
    publishDevices();
  } else if (next === "INITIALIZED") {
    void syncAutoLaunch();
  }
  notifyStatus(next, previous);
}

export function applyOpenvrDeviceUpdate(raw: CoreOVRDevice | OVRDevice): void {
  const device = fromCoreDevice(raw as CoreOVRDevice);
  reportedDevices = [
    device,
    ...reportedDevices.filter((d) => d.index !== device.index),
  ].sort((a, b) => a.index - b.index);
  publishDevices();
}

export function dispatchOpenvrPowerOff(
  device: OVRDevice,
  dispatch: () => Promise<boolean>,
  signal?: AbortSignal
): Promise<boolean> {
  const index = device.index;
  const serial = device.serialNumber;
  if (!serial || signal?.aborted || pendingPowerOffs.has(index) ||
      !openvrDevices().some((d) => d.index === index && d.serialNumber === serial && d.isConnected && d.canPowerOff)) {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    const abort = () => finish(false);
    function finish(disconnected: boolean): void {
      if (pendingPowerOffs.get(index)?.finish !== finish) return;
      pendingPowerOffs.delete(index);
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (!disconnected) publishDevices();
      resolve(disconnected);
    }
    const timer = setTimeout(abort, 10_000);
    pendingPowerOffs.set(index, { serial, finish });
    signal?.addEventListener("abort", abort);
    publishDevices();
    if (pendingPowerOffs.get(index)?.finish !== finish) return;
    dispatch().then((ok) => {
      if (ok) resolve(true);
      else abort();
    }, abort);
  });
}

export function setOpenvrDeviceOverrides(overrides: Record<string, Partial<OVRDevice>>): void {
  deviceOverrides = { ...overrides };
  publishDevices();
}

export function hasHadPowerControl(device: OVRDevice): boolean {
  return Boolean(device.serialNumber && powerControlledSerials.has(device.serialNumber));
}

export function onOpenvrStatusChange(
  listener: (status: OpenVRStatus, previous: OpenVRStatus) => void
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function onOpenvrDevicesChange(listener: (devices: OVRDevice[]) => void): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

export function onOpenvrAnalogGainUpdate(listener: (gain: number) => void): () => void {
  analogGainListeners.add(listener);
  return () => {
    analogGainListeners.delete(listener);
  };
}

export async function refreshOpenvrStatus(): Promise<OpenVRStatus> {
  try {
    const raw = await invokeCore<OpenVRStatus>("openvr_status");
    const status = normalizeOpenvrStatus(raw) ?? "INACTIVE";
    applyOpenvrStatusUpdate(status);
    return status;
  } catch {
    return openvrStatus();
  }
}

export async function refreshOpenvrDevices(): Promise<OVRDevice[]> {
  try {
    const rawList = await invokeCore<CoreOVRDevice[]>("openvr_get_devices");
    if (!Array.isArray(rawList)) return openvrDevices();
    const mapped = rawList.map(fromCoreDevice);
    reportedDevices = mapped.sort((a, b) => a.index - b.index);
    publishDevices();
    return openvrDevices();
  } catch {
    return openvrDevices();
  }
}

export async function refreshOpenvrDashboardVisible(): Promise<boolean> {
  try {
    const visible = Boolean(await invokeCore<boolean>("openvr_is_dashboard_visible"));
    openvrDashboardVisible.set(visible);
    return visible;
  } catch {
    return openvrDashboardVisible();
  }
}

export async function getAnalogGain(): Promise<number> {
  return await invokeCore<number>("openvr_get_analog_gain");
}

export async function setAnalogGain(analogGain: number): Promise<void> {
  if (typeof analogGain !== "number" || !Number.isFinite(analogGain)) {
    throw new RangeError(`Invalid analog gain value: ${String(analogGain)}`);
  }
  await invokeCore("openvr_set_analog_gain", { analogGain });
}

export async function getSupersampleScale(): Promise<number | null> {
  const result = await invokeCore<number | null>("openvr_get_supersample_scale");
  return typeof result === "number" ? result : null;
}

export async function setSupersampleScale(supersampleScale: number | null): Promise<void> {
  await invokeCore("openvr_set_supersample_scale", { supersampleScale });
}

export async function getFadeDistance(): Promise<number> {
  return await invokeCore<number>("openvr_get_fade_distance");
}

export async function setFadeDistance(fadeDistance: number): Promise<void> {
  await invokeCore("openvr_set_fade_distance", { fadeDistance });
}

export async function setAppFrameLimit(
  appId: number,
  limits: OVRFrameLimits | null
): Promise<void> {
  await invokeCore("openvr_set_app_framelimit", { appId, limits });
}

export async function getAppFrameLimit(appId: number): Promise<OVRFrameLimits | null> {
  const result = await invokeCore<OVRFrameLimits | null>("openvr_get_app_framelimit", { appId });
  return result ?? null;
}

export async function reregisterManifest(): Promise<void> {
  await invokeCore("openvr_reregister_manifest");
  await syncAutoLaunch();
}

export async function setInitDelayFix(enabled: boolean): Promise<void> {
  await invokeCore("openvr_set_init_delay_fix", { enabled });
}

export async function launchBindingConfiguration(showOnDesktop = true): Promise<void> {
  await invokeCore("openvr_launch_binding_configuration", { showOnDesktop });
}

export async function getBindingOrigins(
  actionSetKey: string,
  actionKey: string
): Promise<BindingOriginData[]> {
  const result = await invokeCore<BindingOriginData[]>("openvr_get_binding_origins", {
    actionSetKey,
    actionKey,
  });
  return Array.isArray(result) ? result : [];
}

export async function getApplicationAutoLaunch(): Promise<boolean> {
  return Boolean(await invokeCore<boolean>("openvr_get_application_auto_launch"));
}

export async function setApplicationAutoLaunch(enabled: boolean): Promise<void> {
  await invokeCore("openvr_set_application_auto_launch", { enabled });
}

export async function setStartWithSteamVR(enabled: boolean): Promise<void> {
  updateAppSettings({
    startWithSteamVR: enabled,
    startWithSteamVRPending: true,
  });
  await syncAutoLaunch();
}

export async function powerOffOpenhouseDevice(deviceIndex: number): Promise<void> {
  await invokeCore("openvr_power_off_openhouse_device", { deviceIndex });
}

async function writeAutoLaunch(enabled: boolean): Promise<string | null> {
  try {
    await setApplicationAutoLaunch(enabled);
    const confirmed = await getApplicationAutoLaunch();
    return confirmed === enabled ? null : "AUTO_LAUNCH_WRITE_NOT_CONFIRMED";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export function syncAutoLaunch(): Promise<void> {
  if (openvrStatus() !== "INITIALIZED") return Promise.resolve();
  const session = autoLaunchSession;
  const run = async () => {
    if (session !== autoLaunchSession || openvrStatus() !== "INITIALIZED") return;
    const currentSettings = appSettings();
    if (!currentSettings.startWithSteamVRPending) {
      try {
        const enabled = await getApplicationAutoLaunch();
        if (session !== autoLaunchSession || openvrStatus() !== "INITIALIZED") return;
        const latest = appSettings();
        if (!latest.startWithSteamVRPending && enabled !== latest.startWithSteamVR) {
          updateAppSettings({ startWithSteamVR: enabled });
        }
      } catch {
        // Ignore transient read errors while SteamVR is starting or stopping.
      }
      return;
    }

    const desired = currentSettings.startWithSteamVR;
    const failure = await writeAutoLaunch(desired);
    if (failure !== null) return;
    if (session !== autoLaunchSession || openvrStatus() !== "INITIALIZED") return;
    if (appSettings().startWithSteamVR === desired) {
      updateAppSettings({ startWithSteamVRPending: false });
    }
  };
  autoLaunchQueue = autoLaunchQueue.then(run, run);
  return autoLaunchQueue;
}

function ensureSettingsSyncEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const delayFix = appSettings().openVrInitDelayFix;
    if (lastInitDelayFix !== delayFix) {
      lastInitDelayFix = delayFix;
      untracked(() => {
        void setInitDelayFix(delayFix).catch(() => {});
      });
    }
  });
}

export async function initOpenvrService(options?: { pollAutoLaunch?: boolean }): Promise<void> {
  if (initialized) return;
  initialized = true;
  ensureSettingsSyncEffect();

  let statusReceived = false;
  let deviceSession = 0;

  const handleStatus = (payload: unknown) => {
    const status = normalizeOpenvrStatus(payload);
    if (!status) return;
    statusReceived = true;
    deviceSession += 1;
    applyOpenvrStatusUpdate(status);
  };

  const handleDevice = (payload: unknown) => {
    const device = extractCoreDevice(payload);
    if (!device) return;
    applyOpenvrDeviceUpdate(device);
  };

  const handleAnalogGain = (payload: unknown) => {
    if (typeof payload !== "number" || !Number.isFinite(payload)) return;
    for (const listener of Array.from(analogGainListeners)) {
      try {
        listener(payload);
      } catch (err) {
        console.error("[OpenVR] analog gain listener failed:", err);
      }
    }
  };

  unsubscribers = [
    onCoreEvent("ovr-status-update-event", handleStatus),
    onCoreEvent("OPENVR_STATUS_UPDATE", handleStatus),
    onCoreEvent("openvr_status_changed", handleStatus),
    onCoreEvent("ovr-device-update-event", handleDevice),
    onCoreEvent("OPENVR_DEVICE_UPDATE", handleDevice),
    onCoreEvent("device_update", handleDevice),
    onCoreEvent("ovr-analog-gain-update-event", handleAnalogGain),
  ];

  lastInitDelayFix = appSettings().openVrInitDelayFix;
  if (lastInitDelayFix) {
    void setInitDelayFix(true).catch(() => {});
  }
  activeEpoch.update((n) => n + 1);

  const initialStatus = await refreshOpenvrStatus();
  if (!statusReceived) {
    applyOpenvrStatusUpdate(initialStatus);
  }

  const snapshotSession = deviceSession;
  if (openvrStatus() === "INITIALIZED") {
    try {
      const devices = await invokeCore<CoreOVRDevice[]>("openvr_get_devices");
      if (snapshotSession === deviceSession && openvrStatus() === "INITIALIZED" && Array.isArray(devices)) {
        for (const device of devices) {
          if (!reportedDevices.some((current) => current.index === device.index)) {
            applyOpenvrDeviceUpdate(device);
          }
        }
      }
    } catch {
      // Ignore initial device fetch failure when OpenVR is unavailable.
    }
  }

  if (options?.pollAutoLaunch !== false) {
    let interval: number | undefined;
    const reconcile = (status: OpenVRStatus) => {
      clearInterval(interval);
      interval = status === "INITIALIZED" ? setInterval(syncAutoLaunch, 60_000) : undefined;
    };
    reconcile(openvrStatus());
    unsubscribers.push(onOpenvrStatusChange(reconcile), () => clearInterval(interval));
  }
}

export function resetOpenvrForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  lastInitDelayFix = null;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  reportedDevices = [];
  deviceOverrides = {};
  powerControlledSerials.clear();
  for (const pending of pendingPowerOffs.values()) pending.finish(true);
  statusListeners.clear();
  deviceListeners.clear();
  analogGainListeners.clear();
  autoLaunchQueue = Promise.resolve();
  autoLaunchSession += 1;
  openvrStatus.set("INACTIVE");
  openvrDevices.set([]);
  openvrDashboardVisible.set(false);
}
