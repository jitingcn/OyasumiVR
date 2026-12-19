import { computed, signal } from "nsh";
import { t } from "../../i18n";
import type {
  AudioDevice,
  AudioDeviceDto,
  AudioDeviceParsedName,
} from "../../models";
import { clamp } from "../../utils/number-utils";
import { AsyncQueue } from "../../utils/promise-utils";
import { invokeCore, onCoreEvent, showToast } from "../foundation";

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

const volumeWrites = new AsyncQueue();
const muteWrites = new AsyncQueue();

function confirmWrite<K extends "volume" | "mute">(
  device: AudioDevice,
  key: K,
  value: AudioDevice[K]
): AudioDevice | null {
  const current = audioDevices();
  const idx = current.findIndex((d) => d.id === device.id);
  if (idx === -1) return null;
  const latest = current[idx];
  if (latest[key] !== device[key] || latest[key] === value) return latest;
  const updated = { ...latest, [key]: value };
  const next = current.slice();
  next[idx] = updated;
  setDevices(next);
  return updated;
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

export function setAudioDeviceVolume(id: string, volume: number): Promise<boolean> {
  return volumeWrites.enqueue(async () => {
    const device = audioDevices().find((d) => d.id === id);
    if (!device) return false;
    const clamped = clamp(volume, 0, 1);
    try {
      await invokeCore("set_audio_device_volume", { deviceId: id, volume: clamped });
    } catch {
      showToast(t("toasts.audioVolumeFailed", { name: device.name }), {
        id: `audio-volume-${id}`,
        tone: "destructive",
      });
      return false;
    }
    return confirmWrite(device, "volume", clamped) !== null;
  });
}

export function setAudioDeviceMute(
  id: string,
  target: boolean | "toggle"
): Promise<{ muted: boolean; device: AudioDevice } | null> {
  return muteWrites.enqueue(async () => {
    const device = audioDevices().find((d) => d.id === id);
    if (!device) return null;
    const muted = target === "toggle" ? !device.mute : target;
    try {
      await invokeCore("set_audio_device_mute", { deviceId: id, mute: muted });
    } catch {
      const key = muted ? "toasts.audioMuteFailed" : "toasts.audioUnmuteFailed";
      showToast(t(key, { name: device.name }), { id: `audio-mute-${id}`, tone: "destructive" });
      return null;
    }
    const updated = confirmWrite(device, "mute", muted);
    return updated ? { muted: updated.mute, device: updated } : null;
  });
}

export async function setMicActivityDeviceId(id: string | null): Promise<void> {
  await invokeCore("set_mic_activity_device_id", { deviceId: id });
}

export async function setHardwareMicActivityEnabled(enabled: boolean): Promise<void> {
  await invokeCore("set_hardware_mic_activity_enabled", { enabled });
}

export async function setMicLevelReportingEnabled(enabled: boolean): Promise<void> {
  await invokeCore("set_mic_level_reporting_enabled", { enabled });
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
