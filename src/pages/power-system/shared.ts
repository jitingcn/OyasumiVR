import type { DMDeviceType, DeviceSelection } from "../../models";
import { formatTime, parseTime } from "../../utils/time-utils";

export const EMPTY_DEVICE_SELECTION: DeviceSelection = {
  devices: [],
  types: [],
  tagIds: [],
};

/** Converts HTML-formatted translation strings into plain native text. */
export function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Extracts the numeric value from an NSH Slider event value. */
export function sliderNumber(value: number | [number, number]): number {
  return Array.isArray(value) ? value[0] : value;
}

/** Formats an `[hours, minutes]` tuple into `HH:mm` for `TimeInput`. */
export function formatHm(hm: [number, number]): string {
  return formatTime(hm[0], hm[1]);
}

/** Parses a `TimeInput` string into `[hours, minutes]`, falling back on invalid text. */
export function parseHm(value: string, fallback: [number, number]): [number, number] {
  return parseTime(value) ?? fallback;
}

/** Counts selected entries across types, tags, and individual devices. */
export function countDeviceSelection(selection: DeviceSelection): number {
  return selection.types.length + selection.tagIds.length + selection.devices.length;
}

/** Returns true when at least one type, tag, or device is selected. */
export function hasDeviceSelection(selection: DeviceSelection): boolean {
  return countDeviceSelection(selection) > 0;
}

/** Returns a new `DeviceSelection` with `type` toggled on or off. */
export function toggleSelectionType(
  selection: DeviceSelection,
  type: DMDeviceType
): DeviceSelection {
  const exists = selection.types.includes(type);
  return {
    devices: [...selection.devices],
    tagIds: [...selection.tagIds],
    types: exists
      ? selection.types.filter((t) => t !== type)
      : [...selection.types, type],
  };
}

/** Returns a new `DeviceSelection` with `tagId` toggled on or off. */
export function toggleSelectionTag(
  selection: DeviceSelection,
  tagId: string
): DeviceSelection {
  const exists = selection.tagIds.includes(tagId);
  return {
    devices: [...selection.devices],
    types: [...selection.types],
    tagIds: exists
      ? selection.tagIds.filter((id) => id !== tagId)
      : [...selection.tagIds, tagId],
  };
}

/** Returns a new `DeviceSelection` with `deviceId` toggled on or off. */
export function toggleSelectionDevice(
  selection: DeviceSelection,
  deviceId: string
): DeviceSelection {
  const exists = selection.devices.includes(deviceId);
  return {
    types: [...selection.types],
    tagIds: [...selection.tagIds],
    devices: exists
      ? selection.devices.filter((id) => id !== deviceId)
      : [...selection.devices, deviceId],
  };
}
