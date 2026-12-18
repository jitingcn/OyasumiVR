import type {
  DMDeviceType,
  DMKnownDevice,
  LighthouseDevice,
  OVRDevice,
} from "../../models";
import {
  getLighthouseIdForKnownDevice,
  getOpenVRIdForKnownDevice,
  lighthouseDevices,
  openvrDevices,
  steamFrameIdentityOf,
} from "../../services";
import type { BadgeTone, IconName } from "../../ui";

export type HmdDisplayModel =
  | "VALVE_INDEX"
  | "BIGSCREEN_BEYOND"
  | "STEAM_FRAME"
  | "PSVR2"
  | "OTHER_HMD";

export interface BsbRgbPreset {
  id: string;
  label: string;
  rgb: readonly [number, number, number];
}

export const BSB_RGB_PRESETS: readonly BsbRgbPreset[] = [
  { id: "off", label: "Off", rgb: [0, 0, 0] },
  { id: "sleep-red", label: "Sleep Red", rgb: [128, 0, 0] },
  { id: "warm-amber", label: "Warm Amber", rgb: [255, 140, 24] },
  { id: "emerald", label: "Emerald", rgb: [0, 255, 0] },
  { id: "cyan", label: "Cyan", rgb: [0, 200, 255] },
  { id: "rose", label: "Rose", rgb: [255, 83, 112] },
  { id: "soft-white", label: "Soft White", rgb: [240, 240, 255] },
] as const;

export function sliderNumber(value: number | [number, number]): number {
  return Array.isArray(value) ? value[0] : value;
}

export function formatBatteryPercent(battery: number | undefined): number {
  if (typeof battery !== "number" || !Number.isFinite(battery) || battery <= 0) return 0;
  const pct = battery <= 1 ? battery * 100 : battery;
  return Math.round(Math.max(0, Math.min(100, pct)));
}

export function batteryBadgeTone(battery: number | undefined, isCharging?: boolean): BadgeTone {
  if (isCharging) return "success";
  const pct = formatBatteryPercent(battery);
  if (pct <= 20) return "destructive";
  if (pct <= 40) return "warning";
  return "default";
}

export function deviceDisplayName(device: DMKnownDevice): string {
  return device.nickname?.trim() || device.defaultName;
}

export function deviceTypeIcon(type: DMDeviceType): IconName {
  switch (type) {
    case "HMD":
      return "glasses";
    case "CONTROLLER":
      return "gamepad";
    case "TRACKER":
      return "radio";
    case "LIGHTHOUSE":
      return "compass";
  }
}

export function findLiveOvrForKnown(
  device: DMKnownDevice,
  liveOvr: readonly OVRDevice[] = openvrDevices()
): OVRDevice | undefined {
  const serial = getOpenVRIdForKnownDevice(device);
  if (!serial) return undefined;
  return liveOvr.find((d) => d.serialNumber === serial);
}

export function findLiveLighthouseForKnown(
  device: DMKnownDevice,
  liveLighthouses: readonly LighthouseDevice[] = lighthouseDevices()
): LighthouseDevice | undefined {
  const lhId = getLighthouseIdForKnownDevice(device);
  if (!lhId) return undefined;
  return liveLighthouses.find((d) => d.id === lhId);
}

export function detectHmdModel(device: DMKnownDevice): HmdDisplayModel {
  if (steamFrameIdentityOf(device) !== null) return "STEAM_FRAME";
  if (
    device.settings?.model === "STEAM_FRAME" ||
    device.typeName.toLowerCase().includes("steam frame")
  ) {
    return "STEAM_FRAME";
  }
  if (device.manufacturer === "Valve" && device.typeName === "Index") {
    return "VALVE_INDEX";
  }
  if (
    device.manufacturer === "Bigscreen" ||
    device.typeName.toLowerCase().includes("beyond")
  ) {
    return "BIGSCREEN_BEYOND";
  }
  if (device.manufacturer === "SIE" && device.typeName === "PS VR2") {
    return "PSVR2";
  }
  return "OTHER_HMD";
}

/** Converts an RGB 0..255 LED hardware data tuple into a display preview color string. */
export function rgbTupleToDataColor(rgb: readonly [number, number, number]): string {
  const ch = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `${String.fromCharCode(35)}${ch(rgb[0])}${ch(rgb[1])}${ch(rgb[2])}`;
}

export function formatRgbLabel(rgb: readonly [number, number, number]): string {
  return `R ${Math.round(rgb[0])}  G ${Math.round(rgb[1])}  B ${Math.round(rgb[2])}`;
}

export function sanitizeTagIdForTest(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_");
}
