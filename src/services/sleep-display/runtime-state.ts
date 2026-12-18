import { batch, signal } from "nsh";
import {
  fromCoreDevice,
  type CoreOVRDevice,
  type DMKnownDevice,
  type OpenVRStatus,
  type OVRDevice,
  type SteamFrameConnectionState,
  type SteamFrameFadeEnded,
  type SteamFramePairing,
  type SupportedModel,
} from "../../models";
import { invokeCore, onCoreEvent } from "../foundation";

export const openVrStatus = signal<OpenVRStatus>("INACTIVE");
export const openVrDevices = signal<OVRDevice[]>([]);
export const knownDevices = signal<DMKnownDevice[]>([]);
export const steamFramePairings = signal<SteamFramePairing[]>([]);
export const steamFrameConnections = signal<Record<string, SteamFrameConnectionState>>({});
export const steamFrameSupportedModels = signal<SupportedModel[]>([
  { manufacturer: "Valve", model: "Steam Frame" },
]);

const powerControlledKeys = new Set<string>();
const deviceListeners = new Set<(devices: OVRDevice[]) => void>();
const statusListeners = new Set<(status: OpenVRStatus) => void>();
const knownDevicesListeners = new Set<(devices: DMKnownDevice[]) => void>();
const analogGainListeners = new Set<(gain: number) => void>();
const steamFrameStateListeners = new Set<() => void>();
const steamFrameFadeEndedListeners = new Set<(event: SteamFrameFadeEnded) => void>();

function powerControlKey(device: Pick<OVRDevice, "index" | "serialNumber">): string {
  return device.serialNumber && device.serialNumber.length > 0
    ? device.serialNumber
    : `#idx:${device.index}`;
}

function normalizeDevice(raw: OVRDevice | CoreOVRDevice): OVRDevice {
  const device = { ...fromCoreDevice(raw as CoreOVRDevice) };
  if (device.isTurningOff === undefined || device.isTurningOff === null) {
    device.isTurningOff =
      openVrDevices().find((d) => d.index === device.index)?.isTurningOff ?? false;
  }
  if (!device.isConnected) {
    device.isTurningOff = false;
  }
  if (device.canPowerOff) {
    powerControlledKeys.add(powerControlKey(device));
  }
  return device;
}

function notifyDevices(devices: OVRDevice[]): void {
  for (const listener of Array.from(deviceListeners)) {
    listener(devices);
  }
}

function notifyStatus(status: OpenVRStatus): void {
  for (const listener of Array.from(statusListeners)) {
    listener(status);
  }
}

function notifyKnownDevices(devices: DMKnownDevice[]): void {
  for (const listener of Array.from(knownDevicesListeners)) {
    listener(devices);
  }
}

function notifySteamFrameState(): void {
  for (const listener of Array.from(steamFrameStateListeners)) {
    listener();
  }
}

export function hasHadPowerControl(device: Pick<OVRDevice, "index" | "serialNumber" | "canPowerOff">): boolean {
  if (device.canPowerOff) {
    powerControlledKeys.add(powerControlKey(device));
    return true;
  }
  return powerControlledKeys.has(powerControlKey(device));
}

export function updateOpenVrStatus(status: OpenVRStatus): void {
  const clearedDevices = status === "INACTIVE" || status === "INITIALIZING";
  batch(() => {
    openVrStatus.set(status);
    if (clearedDevices) {
      openVrDevices.set([]);
    }
  });
  notifyStatus(status);
  if (clearedDevices) {
    notifyDevices([]);
  }
  notifySteamFrameState();
}

export function updateOpenVrDevices(devices: Array<OVRDevice | CoreOVRDevice>): OVRDevice[] {
  const next = devices.map(normalizeDevice).sort((a, b) => a.index - b.index);
  openVrDevices.set(next);
  notifyDevices(next);
  notifySteamFrameState();
  return next;
}

export function upsertOpenVrDevice(raw: OVRDevice | CoreOVRDevice): OVRDevice[] {
  const normalized = normalizeDevice(raw);
  const next = [
    ...openVrDevices().filter((d) => d.index !== normalized.index),
    normalized,
  ].sort((a, b) => a.index - b.index);
  openVrDevices.set(next);
  notifyDevices(next);
  notifySteamFrameState();
  return next;
}

export function updateKnownDevices(devices: DMKnownDevice[]): void {
  knownDevices.set([...devices]);
  notifyKnownDevices(knownDevices());
}

export function updateSteamFramePairings(pairings: SteamFramePairing[]): void {
  steamFramePairings.set([...pairings]);
  notifySteamFrameState();
}

export function updateSteamFrameConnections(
  connections: Record<string, SteamFrameConnectionState>
): void {
  steamFrameConnections.set({ ...connections });
  notifySteamFrameState();
}

export function upsertSteamFrameConnection(state: SteamFrameConnectionState): void {
  steamFrameConnections.update((prev) => ({ ...prev, [state.pairingId]: state }));
  notifySteamFrameState();
}

export function emitAnalogGainUpdate(gain: number): void {
  if (typeof gain !== "number" || !Number.isFinite(gain)) return;
  for (const listener of Array.from(analogGainListeners)) {
    listener(gain);
  }
}

export function emitSteamFrameFadeEnded(event: SteamFrameFadeEnded): void {
  for (const listener of Array.from(steamFrameFadeEndedListeners)) {
    listener(event);
  }
}

export function onOpenVrDevicesChange(listener: (devices: OVRDevice[]) => void): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

export function onOpenVrStatusChange(listener: (status: OpenVRStatus) => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function onKnownDevicesChange(listener: (devices: DMKnownDevice[]) => void): () => void {
  knownDevicesListeners.add(listener);
  return () => {
    knownDevicesListeners.delete(listener);
  };
}

export function onAnalogGainUpdate(listener: (gain: number) => void): () => void {
  analogGainListeners.add(listener);
  return () => {
    analogGainListeners.delete(listener);
  };
}

export function onSteamFrameStateChange(listener: () => void): () => void {
  steamFrameStateListeners.add(listener);
  return () => {
    steamFrameStateListeners.delete(listener);
  };
}

export function onSteamFrameFadeEnded(listener: (event: SteamFrameFadeEnded) => void): () => void {
  steamFrameFadeEndedListeners.add(listener);
  return () => {
    steamFrameFadeEndedListeners.delete(listener);
  };
}

function parseOpenVrStatus(payload: unknown): OpenVRStatus | null {
  if (payload === "INACTIVE" || payload === "INITIALIZING" || payload === "INITIALIZED") {
    return payload;
  }
  if (payload && typeof payload === "object" && "status" in payload) {
    return parseOpenVrStatus((payload as { status: unknown }).status);
  }
  return null;
}

function handleDeviceEventPayload(payload: unknown): void {
  if (!payload) return;
  if (Array.isArray(payload)) {
    updateOpenVrDevices(payload as OVRDevice[]);
    return;
  }
  if (typeof payload === "object") {
    if ("devices" in payload && Array.isArray((payload as { devices: unknown }).devices)) {
      updateOpenVrDevices((payload as { devices: OVRDevice[] }).devices);
      return;
    }
    if ("device" in payload && (payload as { device: unknown }).device) {
      upsertOpenVrDevice((payload as { device: CoreOVRDevice }).device);
      return;
    }
    if ("index" in payload && "class" in payload) {
      upsertOpenVrDevice(payload as CoreOVRDevice);
    }
  }
}

export function initDisplayRuntimeState(): () => void {
  let statusReceived = false;
  let deviceSession = 0;
  let disposed = false;

  const onStatus = (payload: unknown) => {
    const parsed = parseOpenVrStatus(payload);
    if (!parsed) return;
    statusReceived = true;
    deviceSession += 1;
    updateOpenVrStatus(parsed);
  };

  const unsubs = [
    onCoreEvent("ovr-status-update-event", onStatus),
    onCoreEvent("openvr_status_changed", onStatus),
    onCoreEvent("ovr-device-update-event", handleDeviceEventPayload),
    onCoreEvent("device_update", handleDeviceEventPayload),
    onCoreEvent<number>("ovr-analog-gain-update-event", (gain) => emitAnalogGainUpdate(gain)),
    onCoreEvent<SteamFrameConnectionState>("steam-frame-connection-state-event", (state) => {
      if (state && typeof state === "object" && typeof state.pairingId === "string") {
        upsertSteamFrameConnection(state);
      }
    }),
    onCoreEvent<SteamFrameFadeEnded>("steam-frame-fade-ended-event", (event) => {
      if (event && typeof event === "object" && typeof event.operation === "string") {
        emitSteamFrameFadeEnded(event);
      }
    }),
  ];

  void (async () => {
    try {
      const status = await invokeCore<OpenVRStatus>("openvr_status");
      if (!disposed && !statusReceived) {
        const parsed = parseOpenVrStatus(status);
        if (parsed) updateOpenVrStatus(parsed);
      }
    } catch {
      // Headless tests may omit openvr_status mock.
    }

    try {
      const snapshotSession = deviceSession;
      const devices = await invokeCore<CoreOVRDevice[]>("openvr_get_devices");
      if (
        !disposed &&
        snapshotSession === deviceSession &&
        openVrStatus() === "INITIALIZED" &&
        Array.isArray(devices)
      ) {
        for (const device of devices) {
          if (!openVrDevices().some((current) => current.index === device.index)) {
            upsertOpenVrDevice(device);
          }
        }
      }
    } catch {
      // Headless tests may omit openvr_get_devices mock.
    }

    try {
      const models = await invokeCore<SupportedModel[]>("steam_frame_get_supported_models");
      if (!disposed && Array.isArray(models) && models.length > 0) {
        steamFrameSupportedModels.set(models);
        notifySteamFrameState();
      }
    } catch {
      // Keep default supported model list.
    }

    try {
      const states = await invokeCore<SteamFrameConnectionState[]>(
        "steam_frame_get_connection_states"
      );
      if (!disposed && Array.isArray(states) && states.length > 0) {
        const map: Record<string, SteamFrameConnectionState> = {};
        for (const state of states) {
          map[state.pairingId] = state;
        }
        updateSteamFrameConnections(map);
      }
    } catch {
      // Headless tests may omit steam_frame_get_connection_states mock.
    }
  })();

  return () => {
    disposed = true;
    for (const unsub of unsubs) unsub();
  };
}

let bridgeRefCount = 0;
let activeBridgeCleanup: (() => void) | null = null;

export function acquireDisplayRuntimeBridge(): () => void {
  if (bridgeRefCount === 0) {
    activeBridgeCleanup = initDisplayRuntimeState();
  }
  bridgeRefCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bridgeRefCount = Math.max(0, bridgeRefCount - 1);
    if (bridgeRefCount === 0 && activeBridgeCleanup) {
      activeBridgeCleanup();
      activeBridgeCleanup = null;
    }
  };
}

export function resetDisplayRuntimeStateForTest(): void {
  if (activeBridgeCleanup) {
    activeBridgeCleanup();
    activeBridgeCleanup = null;
  }
  bridgeRefCount = 0;
  batch(() => {
    openVrStatus.set("INACTIVE");
    openVrDevices.set([]);
    knownDevices.set([]);
    steamFramePairings.set([]);
    steamFrameConnections.set({});
    steamFrameSupportedModels.set([{ manufacturer: "Valve", model: "Steam Frame" }]);
  });
  powerControlledKeys.clear();
  deviceListeners.clear();
  statusListeners.clear();
  knownDevicesListeners.clear();
  analogGainListeners.clear();
  steamFrameStateListeners.clear();
  steamFrameFadeEndedListeners.clear();
}
