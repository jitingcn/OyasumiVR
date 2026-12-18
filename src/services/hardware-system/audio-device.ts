import { computed, signal } from "nsh";
import type {
  AudioDevice,
  AudioDeviceDto,
  AudioDeviceParsedName,
} from "../../models";
import { clamp } from "../../utils/number-utils";
import { invokeCore, onCoreEvent } from "../foundation";

const PERSISTENT_ID_LEAD = "AUDIO_DEVICE_[";
const PERSISTENT_ID_TRAIL = "]";

export const audioDevices = signal<AudioDevice[]>([]);
export const playbackDevices = computed<AudioDevice[]>(() =>
  audioDevices().filter((d) => d.deviceType === "Render")
);
export const captureDevices = computed<AudioDevice[]>(() =>
  audioDevices().filter((d) => d.deviceType === "Capture")
);

const deviceListeners = new Set<(devices: AudioDevice[]) => void>();
let unsubscribers: Array<() => void> = [];
let initialized = false;

export function parseAudioDeviceName(deviceName: string): AudioDeviceParsedName {
  const splitIndex = deviceName.indexOf("(");
  if (splitIndex === -1) return { display: deviceName, driver: "" };
  const display = deviceName.substring(0, splitIndex).trim();
  const closingIndex = deviceName.endsWith(")") ? deviceName.length - 1 : deviceName.length;
  const driver = deviceName.substring(splitIndex + 1, closingIndex).trim();
  return { display, driver };
}

export function getPersistentIdForAudioDevice(device: Pick<AudioDevice, "name">): string {
  return `${PERSISTENT_ID_LEAD}${device.name}${PERSISTENT_ID_TRAIL}`;
}

export function hydrateAudioDevice(raw: AudioDeviceDto | AudioDevice): AudioDevice {
  return {
    ...raw,
    persistentId: getPersistentIdForAudioDevice(raw),
    parsedName: parseAudioDeviceName(raw.name),
  };
}

function notifyDevices(devices: AudioDevice[]): void {
  for (const listener of Array.from(deviceListeners)) {
    try {
      listener(devices);
    } catch (err) {
      console.error("[AudioDevice] device listener failed:", err);
    }
  }
}

function setDevices(next: AudioDevice[]): void {
  audioDevices.set(next);
  notifyDevices(next);
}

function patchDevice(deviceId: string, patch: Partial<AudioDevice>): void {
  const current = audioDevices();
  const idx = current.findIndex((d) => d.id === deviceId);
  if (idx === -1) return;
  const next = current.map((d, i) => (i === idx ? { ...d, ...patch } : d));
  setDevices(next);
}

export function onAudioDevicesChange(listener: (devices: AudioDevice[]) => void): () => void {
  deviceListeners.add(listener);
  return () => {
    deviceListeners.delete(listener);
  };
}

export function isActiveAudioDevice(deviceId: string): boolean {
  return audioDevices().some((d) => d.id === deviceId);
}

export function getAudioDeviceNameForPersistentId(id: string): AudioDeviceParsedName | null {
  const devices = audioDevices();
  if (id === "DEFAULT_CAPTURE") {
    return devices.find((d) => d.default && d.deviceType === "Capture")?.parsedName ?? null;
  }
  if (id === "DEFAULT_RENDER") {
    return devices.find((d) => d.default && d.deviceType === "Render")?.parsedName ?? null;
  }
  if (!id.startsWith(PERSISTENT_ID_LEAD) || !id.endsWith(PERSISTENT_ID_TRAIL)) {
    return null;
  }
  return parseAudioDeviceName(
    id.substring(PERSISTENT_ID_LEAD.length, id.length - PERSISTENT_ID_TRAIL.length)
  );
}

export function getAudioDeviceForPersistentId(id?: string | null): AudioDevice | null {
  if (!id) return null;
  const devices = audioDevices();
  if (id === "DEFAULT_CAPTURE") {
    return devices.find((d) => d.default && d.deviceType === "Capture") ?? null;
  }
  if (id === "DEFAULT_RENDER") {
    return devices.find((d) => d.default && d.deviceType === "Render") ?? null;
  }
  if (!id.startsWith(PERSISTENT_ID_LEAD) || !id.endsWith(PERSISTENT_ID_TRAIL)) {
    return null;
  }
  const name = id.substring(PERSISTENT_ID_LEAD.length, id.length - PERSISTENT_ID_TRAIL.length);
  return devices.find((d) => d.name === name) ?? null;
}

export async function refreshAudioDevices(refresh = false): Promise<AudioDevice[]> {
  try {
    const raw = await invokeCore<AudioDeviceDto[]>("get_audio_devices", { refresh });
    if (Array.isArray(raw)) {
      setDevices(raw.map(hydrateAudioDevice));
    }
  } catch {
    // Keep existing list on failure.
  }
  return audioDevices();
}

export async function setAudioDeviceVolume(id: string, volume: number): Promise<boolean> {
  if (!isActiveAudioDevice(id)) return false;
  const clamped = clamp(volume, 0, 1);
  patchDevice(id, { volume: clamped });
  try {
    await invokeCore("set_audio_device_volume", { deviceId: id, volume: clamped });
    return true;
  } catch {
    return false;
  }
}

export async function setAudioDeviceMute(
  id: string,
  muted: boolean
): Promise<{ muted: boolean; device: AudioDevice } | null> {
  const existing = audioDevices().find((d) => d.id === id);
  if (!existing) return null;
  const updated: AudioDevice = { ...existing, mute: muted };
  patchDevice(id, { mute: muted });
  try {
    await invokeCore("set_audio_device_mute", { deviceId: id, mute: muted });
    return { muted, device: updated };
  } catch {
    return null;
  }
}

export async function setMicActivityDeviceId(id: string | null): Promise<void> {
  await invokeCore("set_mic_activity_device_id", { deviceId: id });
}

export async function setHardwareMicActivityEnabled(enabled: boolean): Promise<void> {
  await invokeCore("set_hardware_mic_activity_enabled", { enabled });
}

export async function setHardwareMicActivationThreshold(threshold: number): Promise<void> {
  await invokeCore("set_hardware_mic_activation_threshold", { threshold });
}

export async function initAudioDeviceService(): Promise<void> {
  if (initialized) return;
  initialized = true;

  const onDevicesList = (payload: unknown) => {
    if (!Array.isArray(payload)) return;
    setDevices((payload as AudioDeviceDto[]).map(hydrateAudioDevice));
  };

  const onSingleDevice = (payload: unknown) => {
    if (!payload || typeof payload !== "object" || !("id" in payload)) return;
    const hydrated = hydrateAudioDevice(payload as AudioDeviceDto);
    const current = audioDevices();
    const idx = current.findIndex((d) => d.id === hydrated.id);
    if (idx === -1) {
      setDevices([...current, hydrated]);
    } else {
      setDevices(current.map((d, i) => (i === idx ? hydrated : d)));
    }
  };

  unsubscribers = [
    onCoreEvent("audio-devices-updated-event", onDevicesList),
    onCoreEvent("AUDIO_DEVICES_UPDATED", onDevicesList),
    onCoreEvent("audio_devices_updated", onDevicesList),
    onCoreEvent("audio-device-updated-event", onSingleDevice),
  ];

  await refreshAudioDevices(false);
}

export function resetAudioDeviceForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  deviceListeners.clear();
  audioDevices.set([]);
}
