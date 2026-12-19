import { computed, signal } from "nsh";
import {
  DEVICE_MANAGER_DATA_DEFAULT,
  type DeviceManagerData,
  type DeviceSelection,
  type DisabledLighthouse,
  type DMDeviceSettings,
  type DMDeviceTag,
  type DMDeviceType,
  type DMKnownDevice,
  type EventLogFailure,
  type EventLogTurnedOffOpenVRDevices,
  type LighthouseDevice,
  type OVRDevice,
} from "../../models";
import { knownDeviceIdForOpenVR } from "../../utils/device-manager-utils";
import { deepClone, deepEqual } from "../../utils/object-utils";
import {
  appSettings,
  getStoreKey,
  logEvent,
  onCoreEvent,
  setStoreKey,
} from "../foundation";
import {
  deviceNeedsIdentifier,
  lighthouseDevices,
  onLighthouseDevicesChange,
  setLighthousePowerState,
  syncDisabledLighthouses,
} from "./lighthouse";
import {
  getLighthouseConsolePowerOffFailure,
  turnOffLighthouseConsoleDeviceForUser,
  turnOffLighthouseConsoleDevices,
} from "./lighthouse-console";
import {
  turnOffOpenhouseDeviceForUser,
  turnOffOpenhouseDevices,
} from "./openhouse";
import { updateKnownDevices } from "../sleep-display/runtime-state";
import { onOpenvrDevicesChange, openvrDevices } from "./openvr";
import {
  turnOffSteamFrameDeviceForUser,
  turnOffSteamFrameDevices,
} from "./steam-frame";

const SETTINGS_KEY_DEVICE_MANAGER = "DEVICE_MANAGER";

export const deviceManagerData = signal<DeviceManagerData>(
  deepClone(DEVICE_MANAGER_DATA_DEFAULT)
);
export const observedDeviceIds = signal<string[]>([]);

export const knownDevices = computed<DMKnownDevice[]>(() => deviceManagerData().knownDevices);
export const deviceTags = computed<DMDeviceTag[]>(() => deviceManagerData().tags);
export const activeHmdId = computed<string | null>(() => {
  const hmd = openvrDevices().find((d) => d.index === 0 && d.class === "HMD");
  return hmd ? getIdForOpenVRDevice(hmd) : null;
});

let lastSyncedDisabledLighthouses: DisabledLighthouse[] = [];
let unsubscribers: Array<() => void> = [];
let initialized = false;
let tagCounter = 0;

function generateTagId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `TAG_${crypto.randomUUID()}`;
  }
  tagCounter += 1;
  return `TAG_${Date.now()}-${tagCounter}`;
}

function resolveDeviceId(deviceOrId: DMKnownDevice | string): string {
  return typeof deviceOrId === "string" ? deviceOrId : deviceOrId.id;
}

function getDisabledLighthouse(device: DMKnownDevice): DisabledLighthouse | null {
  for (const deviceType of ["lighthouseV1", "lighthouseV2"] as const) {
    const prefix = `LH_${deviceType}_`;
    if (device.id.startsWith(prefix)) {
      return { id: device.id.slice(prefix.length), deviceType };
    }
  }
  return null;
}

function syncDisabledLighthousesFromData(data: DeviceManagerData, force = false): void {
  const disabled = data.knownDevices
    .filter((d) => d.disabled)
    .map(getDisabledLighthouse)
    .filter((d): d is DisabledLighthouse => d !== null);
  if (!force && deepEqual(disabled, lastSyncedDisabledLighthouses)) return;
  lastSyncedDisabledLighthouses = disabled;
  void syncDisabledLighthouses(disabled).catch(() => {});
}

function commitDeviceManagerData(next: DeviceManagerData): void {
  deviceManagerData.set(next);
  updateKnownDevices(next.knownDevices);
  setStoreKey("settings", SETTINGS_KEY_DEVICE_MANAGER, next);
  syncDisabledLighthousesFromData(next);
}

export function getIdForOpenVRDevice(device: Pick<OVRDevice, "class" | "serialNumber">): string {
  return knownDeviceIdForOpenVR(device);
}

export function getIdForLighthouseDevice(
  device: Pick<LighthouseDevice, "deviceType" | "id">
): string {
  return `LH_${device.deviceType}_${device.id}`;
}

export function getOpenVRIdForKnownDevice(device: DMKnownDevice): string | null {
  if (!device.id.startsWith("OVR_")) return null;
  const parts = device.id.split("_");
  return parts.length >= 3 ? parts.slice(2).join("_") : null;
}

export function getLighthouseIdForKnownDevice(device: DMKnownDevice): string | null {
  if (!device.id.startsWith("LH_")) return null;
  const parts = device.id.split("_");
  return parts.length >= 3 ? parts.slice(2).join("_") : null;
}

export function getKnownDeviceById(id: string): DMKnownDevice | undefined {
  return deviceManagerData().knownDevices.find((d) => d.id === id);
}

export function getTagById(id: string): DMDeviceTag | undefined {
  return deviceManagerData().tags.find((t) => t.id === id);
}

export function getTagsForKnownDevice(device: DMKnownDevice): DMDeviceTag[] {
  return deviceManagerData().tags.filter((tag) => device.tagIds.includes(tag.id));
}

export function isDeviceObserved(deviceId: string): boolean {
  return observedDeviceIds().includes(deviceId);
}

export function setDeviceNickname(
  deviceOrId: DMKnownDevice | string,
  nickname?: string
): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const trimmed = nickname?.trim() || undefined;
  const current = deviceManagerData();
  const target = current.knownDevices.find((d) => d.id === id);
  if (!target) return undefined;
  const updated: DMKnownDevice = { ...target, nickname: trimmed };
  commitDeviceManagerData({
    ...current,
    knownDevices: current.knownDevices.map((d) => (d.id === id ? updated : d)),
  });
  return updated;
}

export function setDeviceDisabled(
  deviceOrId: DMKnownDevice | string,
  disabled: boolean
): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const current = deviceManagerData();
  const target = current.knownDevices.find((d) => d.id === id);
  if (!target) return undefined;
  const updated: DMKnownDevice = { ...target, disabled };
  commitDeviceManagerData({
    ...current,
    knownDevices: current.knownDevices.map((d) => (d.id === id ? updated : d)),
  });
  return updated;
}

export function setDeviceSettings(
  deviceOrId: DMKnownDevice | string,
  settings: DMDeviceSettings
): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const current = deviceManagerData();
  const target = current.knownDevices.find((d) => d.id === id);
  if (!target) return undefined;
  const updated: DMKnownDevice = { ...target, settings };
  commitDeviceManagerData({
    ...current,
    knownDevices: current.knownDevices.map((d) => (d.id === id ? updated : d)),
  });
  return updated;
}

export function forgetKnownDevice(deviceOrId: DMKnownDevice | string): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const current = deviceManagerData();
  const target = current.knownDevices.find((d) => d.id === id);
  if (!target) return undefined;
  commitDeviceManagerData({
    ...current,
    knownDevices: current.knownDevices.filter((d) => d.id !== id),
  });
  return target;
}

export function createTag(name: string, color: string): DMDeviceTag {
  const tag: DMDeviceTag = {
    id: generateTagId(),
    name: name.trim(),
    color,
  };
  const current = deviceManagerData();
  commitDeviceManagerData({
    ...current,
    tags: [...current.tags, tag],
  });
  return tag;
}

export function updateTag(tagId: string, name: string, color: string): DMDeviceTag | undefined {
  const current = deviceManagerData();
  let updated: DMDeviceTag | undefined;
  const tags = current.tags.map((tag) => {
    if (tag.id !== tagId) return tag;
    updated = { ...tag, name: name.trim(), color };
    return updated;
  });
  if (!updated) return undefined;
  commitDeviceManagerData({ ...current, tags });
  return updated;
}

export function deleteTag(tagId: string): void {
  const current = deviceManagerData();
  commitDeviceManagerData({
    ...current,
    tags: current.tags.filter((tag) => tag.id !== tagId),
    knownDevices: current.knownDevices.map((device) => ({
      ...device,
      tagIds: device.tagIds.filter((id) => id !== tagId),
    })),
  });
}

export function assignDeviceTags(
  deviceOrId: DMKnownDevice | string,
  tagIds: string[]
): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const current = deviceManagerData();
  const target = current.knownDevices.find((d) => d.id === id);
  if (!target) return undefined;
  const uniqueTagIds = Array.from(new Set(tagIds));
  const updated: DMKnownDevice = { ...target, tagIds: uniqueTagIds };
  commitDeviceManagerData({
    ...current,
    knownDevices: current.knownDevices.map((d) => (d.id === id ? updated : d)),
  });
  return updated;
}

export function addTagToDevice(
  deviceOrId: DMKnownDevice | string,
  tagId: string
): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const target = getKnownDeviceById(id);
  if (!target) return undefined;
  return assignDeviceTags(id, [...target.tagIds, tagId]);
}

export function removeTagFromDevice(
  deviceOrId: DMKnownDevice | string,
  tagId: string
): DMKnownDevice | undefined {
  const id = resolveDeviceId(deviceOrId);
  const target = getKnownDeviceById(id);
  if (!target) return undefined;
  return assignDeviceTags(
    id,
    target.tagIds.filter((existing) => existing !== tagId)
  );
}

function ovrClassToDeviceType(deviceClass: OVRDevice["class"]): DMDeviceType | null {
  switch (deviceClass) {
    case "HMD":
      return "HMD";
    case "Controller":
      return "CONTROLLER";
    case "GenericTracker":
      return "TRACKER";
    default:
      return null;
  }
}

export function syncDevicesFromOpenVR(devices: OVRDevice[] = openvrDevices()): void {
  const deviceIds = devices.map((d) => getIdForOpenVRDevice(d));
  const nextObserved = [
    ...observedDeviceIds().filter((id) => !id.startsWith("OVR_")),
    ...deviceIds,
  ].sort();
  if (!deepEqual(nextObserved, observedDeviceIds())) {
    observedDeviceIds.set(nextObserved);
  }

  const current = deviceManagerData();
  let known = current.knownDevices;

  for (let i = 0; i < devices.length; i += 1) {
    const device = devices[i];
    const id = deviceIds[i];
    const defaultName = device.serialNumber ?? "Unknown Device";
    const existingIdx = known.findIndex((d) => d.id === id);

    if (existingIdx !== -1) {
      const existing = known[existingIdx];
      const manufacturer = device.manufacturerName ?? existing.manufacturer;
      const typeName = device.modelNumber ?? existing.typeName;
      if (existing.defaultName !== defaultName || existing.manufacturer !== manufacturer || existing.typeName !== typeName) {
        if (known === current.knownDevices) known = known.slice();
        known[existingIdx] = { ...existing, defaultName, manufacturer, typeName };
      }
      continue;
    }

    const deviceType = ovrClassToDeviceType(device.class);
    if (!deviceType) continue;
    if (known === current.knownDevices) known = known.slice();
    known.push({
      id,
      typeName: device.modelNumber ?? device.class,
      manufacturer: device.manufacturerName,
      defaultName,
      deviceType,
      lastSeen: Date.now(),
      tagIds: [],
      disabled: false,
    });
  }

  if (known !== current.knownDevices) {
    commitDeviceManagerData({ ...current, knownDevices: known });
  }
}

export function syncDevicesFromLighthouse(devices: LighthouseDevice[] = lighthouseDevices()): void {
  const deviceIds = devices.map((d) => getIdForLighthouseDevice(d));
  const nextObserved = [
    ...observedDeviceIds().filter((id) => !id.startsWith("LH_")),
    ...deviceIds,
  ].sort();
  if (!deepEqual(nextObserved, observedDeviceIds())) {
    observedDeviceIds.set(nextObserved);
  }

  const current = deviceManagerData();
  let known = current.knownDevices;

  for (let i = 0; i < devices.length; i += 1) {
    const device = devices[i];
    const id = deviceIds[i];
    const existingIdx = known.findIndex((d) => d.id === id);
    if (existingIdx !== -1) {
      if (known[existingIdx].defaultName !== device.deviceName) {
        if (known === current.knownDevices) known = known.slice();
        known[existingIdx] = { ...known[existingIdx], defaultName: device.deviceName };
      }
      continue;
    }
    const typeName =
      device.deviceType === "lighthouseV1"
        ? "Lighthouse V1"
        : device.deviceType === "lighthouseV2"
          ? "Lighthouse V2"
          : "Lighthouse";
    if (known === current.knownDevices) known = known.slice();
    known.push({
      id,
      typeName,
      defaultName: device.deviceName,
      deviceType: "LIGHTHOUSE",
      lastSeen: Date.now(),
      tagIds: [],
      disabled: false,
    });
  }

  if (known !== current.knownDevices) {
    commitDeviceManagerData({ ...current, knownDevices: known });
  }
}

export interface ResolvedDeviceSelection {
  lighthouseDevices: LighthouseDevice[];
  ovrDevices: OVRDevice[];
  knownDevices: DMKnownDevice[];
}

export function resolveDeviceSelection(selection: DeviceSelection): ResolvedDeviceSelection {
  const allOvr = openvrDevices();
  const allLighthouse = lighthouseDevices();
  const allKnown = deviceManagerData().knownDevices;

  const result: ResolvedDeviceSelection = {
    lighthouseDevices: [],
    ovrDevices: [],
    knownDevices: [],
  };

  for (const type of selection.types) {
    for (const known of allKnown) {
      if (
        known.deviceType === type &&
        !known.disabled &&
        !result.knownDevices.some((d) => d.id === known.id)
      ) {
        result.knownDevices.push(known);
      }
    }

    if (type === "HMD" || type === "CONTROLLER" || type === "TRACKER") {
      const targetClass =
        type === "HMD" ? "HMD" : type === "CONTROLLER" ? "Controller" : "GenericTracker";
      for (const ovr of allOvr) {
        if (ovr.class !== targetClass) continue;
        const known = allKnown.find((k) => k.id === getIdForOpenVRDevice(ovr));
        if (known?.disabled) continue;
        if (!result.ovrDevices.some((d) => d.index === ovr.index && d.serialNumber === ovr.serialNumber)) {
          result.ovrDevices.push(ovr);
        }
      }
    } else if (type === "LIGHTHOUSE") {
      for (const lh of allLighthouse) {
        const known = allKnown.find((k) => k.id === getIdForLighthouseDevice(lh));
        if (known?.disabled) continue;
        if (!result.lighthouseDevices.some((d) => d.id === lh.id)) {
          result.lighthouseDevices.push(lh);
        }
      }
    }
  }

  const addKnownAndLive = (device: DMKnownDevice): void => {
    if (!result.knownDevices.some((d) => d.id === device.id)) {
      result.knownDevices.push(device);
    }
    const ovrSerial = getOpenVRIdForKnownDevice(device);
    if (ovrSerial) {
      const ovr = allOvr.find((d) => d.serialNumber === ovrSerial);
      if (ovr && !result.ovrDevices.some((d) => d.serialNumber === ovrSerial)) {
        result.ovrDevices.push(ovr);
      }
      return;
    }
    const lhId = getLighthouseIdForKnownDevice(device);
    if (lhId) {
      const lh = allLighthouse.find((d) => d.id === lhId);
      if (lh && !result.lighthouseDevices.some((d) => d.id === lhId)) {
        result.lighthouseDevices.push(lh);
      }
    }
  };

  for (const tagId of selection.tagIds) {
    const tagged = allKnown.filter((d) => d.tagIds.includes(tagId) && !d.disabled);
    for (const device of tagged) {
      addKnownAndLive(device);
    }
  }

  for (const deviceId of selection.devices) {
    const device = allKnown.find((known) => known.id === deviceId);
    if (!device || device.disabled) continue;
    addKnownAndLive(device);
  }

  return result;
}

export async function turnOffOvrDevices(ovrDevices: OVRDevice[], signal?: AbortSignal): Promise<OVRDevice[]> {
  if (ovrDevices.length === 0 || signal?.aborted) return [];
  const [frameDispatched, openhouseDispatched, consoleDispatched] = await Promise.all([
    turnOffSteamFrameDevices(ovrDevices, signal),
    turnOffOpenhouseDevices(ovrDevices, signal),
    turnOffLighthouseConsoleDevices(ovrDevices, signal),
  ]);
  return [...frameDispatched, ...openhouseDispatched, ...consoleDispatched];
}

export function powerOffFailureForOvrDevices(failedDevices: OVRDevice[]): EventLogFailure {
  return failedDevices.length > 0 && failedDevices.every((d) => d.powerMethod === "Lighthouse")
    ? getLighthouseConsolePowerOffFailure()
    : "UNKNOWN";
}

export async function turnOffOvrDeviceForUser(
  ovrDevice: OVRDevice,
  deviceName: string
): Promise<OVRDevice[]> {
  switch (ovrDevice.powerMethod) {
    case "Lighthouse":
      return turnOffLighthouseConsoleDeviceForUser(ovrDevice, deviceName);
    case "Doorman":
      return turnOffOpenhouseDeviceForUser(ovrDevice, deviceName);
    case "SteamFrame":
      return turnOffSteamFrameDeviceForUser(ovrDevice, deviceName);
    case "None":
      return [];
  }
}

export function logTurnedOffOpenVRDevices(
  devices: OVRDevice[],
  reason: EventLogTurnedOffOpenVRDevices["reason"],
  options?: {
    batteryThreshold?: number;
    allDevices?: OVRDevice[];
    failure?: EventLogFailure;
  }
): void {
  if (devices.length === 0) return;
  let category: EventLogTurnedOffOpenVRDevices["devices"] = "VARIOUS";
  if (devices.every((d) => d.class === "Controller")) {
    category = devices.length === 1 ? "CONTROLLER" : "CONTROLLERS";
  } else if (devices.every((d) => d.class === "GenericTracker")) {
    category = devices.length === 1 ? "TRACKER" : "TRACKERS";
  }
  if (
    options?.allDevices?.length &&
    options.allDevices.every(
      (requested) =>
        Boolean(requested.serialNumber) &&
        devices.some((d) => d.serialNumber === requested.serialNumber)
    )
  ) {
    category = "ALL";
  }
  logEvent({
    type: "turnedOffOpenVRDevices",
    reason,
    devices: category,
    batteryThreshold: options?.batteryThreshold,
    failure: options?.failure,
  });
}

export interface TurnOffSelectionResult {
  turnedOffOvrDevices: OVRDevice[];
  failedOvrDevices: OVRDevice[];
  turnedOffLighthouses: number;
  failedLighthouses: number;
}

export async function turnOffDevices(
  selection: DeviceSelection,
  reason: EventLogTurnedOffOpenVRDevices["reason"] = "MANUAL"
): Promise<TurnOffSelectionResult> {
  const resolved = resolveDeviceSelection(selection);
  const eligibleOvr = resolved.ovrDevices.filter((d) => d.canPowerOff && !d.isTurningOff);
  const eligibleLighthouses = appSettings().lighthousePowerControl
    ? resolved.lighthouseDevices.filter(
        (d) => (d.powerState === "on" || d.powerState === "booting") && !deviceNeedsIdentifier(d)
      )
    : [];

  const offState = appSettings().lighthousePowerOffState;
  const [[ovrResult], lighthouseResults] = await Promise.all([
    Promise.allSettled([turnOffOvrDevices(eligibleOvr)]),
    Promise.allSettled(
      eligibleLighthouses.map((device) => setLighthousePowerState(device, offState))
    ),
  ]);

  const dispatched = ovrResult.status === "fulfilled" ? ovrResult.value : [];
  const failedOvrDevices = eligibleOvr.filter(
    (device) => !dispatched.some((d) => d.serialNumber === device.serialNumber)
  );
  const turnedOffLighthouses = lighthouseResults.filter(
    (r) => r.status === "fulfilled" && r.value
  ).length;
  const failedLighthouses = lighthouseResults.length - turnedOffLighthouses;

  if (dispatched.length + turnedOffLighthouses > 0) {
    if (turnedOffLighthouses === 0 && dispatched.length > 0) {
      logTurnedOffOpenVRDevices(dispatched, reason);
    } else {
      logEvent({
        type: "turnedOffOpenVRDevices",
        reason,
        devices: "VARIOUS",
      });
    }
  }

  if (failedOvrDevices.length > 0 || failedLighthouses > 0) {
    let failure: EventLogFailure = "UNKNOWN";
    if (failedOvrDevices.length === 0) {
      failure = "BASE_STATION_NO_RESPONSE";
    } else if (failedLighthouses === 0) {
      failure = powerOffFailureForOvrDevices(failedOvrDevices);
    }
    logEvent({
      type: "turnedOffOpenVRDevices",
      reason,
      devices: "VARIOUS",
      failure,
    });
  }

  return {
    turnedOffOvrDevices: dispatched,
    failedOvrDevices,
    turnedOffLighthouses,
    failedLighthouses,
  };
}

function handleOverlayTurnOff(payload: unknown): void {
  let serials: unknown = payload;
  if (typeof payload === "string") {
    try {
      serials = JSON.parse(payload);
    } catch {
      return;
    }
  }
  if (
    !Array.isArray(serials) ||
    !serials.every((s): s is string => typeof s === "string" && s.length > 0)
  ) {
    return;
  }
  const matching = openvrDevices().filter(
    (d) => Boolean(d.serialNumber) && serials.includes(d.serialNumber!)
  );
  void turnOffOvrDevices(matching);
}

export function initDeviceManagerService(): DeviceManagerData {
  if (initialized) return deviceManagerData();
  initialized = true;

  const loaded = getStoreKey<DeviceManagerData>(
    "settings",
    SETTINGS_KEY_DEVICE_MANAGER,
    DEVICE_MANAGER_DATA_DEFAULT
  );
  const normalized: DeviceManagerData = {
    version: 3,
    knownDevices: Array.isArray(loaded.knownDevices) ? loaded.knownDevices : [],
    tags: Array.isArray(loaded.tags) ? loaded.tags : [],
  };
  deviceManagerData.set(normalized);
  updateKnownDevices(normalized.knownDevices);
  syncDisabledLighthousesFromData(normalized, true);

  let previousVr = openvrDevices();
  let previousLights = lighthouseDevices();
  syncDevicesFromOpenVR(previousVr);
  syncDevicesFromLighthouse(previousLights);

  unsubscribers = [
    onOpenvrDevicesChange((devices) => {
      if (devices.length === previousVr.length && devices.every((device, index) => {
        const previous = previousVr[index];
        return device.class === previous.class && device.serialNumber === previous.serialNumber &&
          device.manufacturerName === previous.manufacturerName && device.modelNumber === previous.modelNumber;
      })) return;
      previousVr = devices;
      syncDevicesFromOpenVR(devices);
    }),
    onLighthouseDevicesChange((devices) => {
      if (devices.length === previousLights.length && devices.every((device, index) => {
        const previous = previousLights[index];
        return device.id === previous.id && device.deviceType === previous.deviceType &&
          device.deviceName === previous.deviceName;
      })) return;
      previousLights = devices;
      syncDevicesFromLighthouse(devices);
    }),
    onCoreEvent("turnOffOVRDevices", handleOverlayTurnOff),
  ];

  return normalized;
}

export function resetDeviceManagerForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  lastSyncedDisabledLighthouses = [];
  observedDeviceIds.set([]);
  deviceManagerData.set(deepClone(DEVICE_MANAGER_DATA_DEFAULT));
  updateKnownDevices(deviceManagerData().knownDevices);
}
