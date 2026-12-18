import type { OVRDevice, OVRDeviceClass } from "../../../models";
import { automationConfigs } from "../../foundation";
import {
  acquireDisplayRuntimeBridge,
  onOpenVrDevicesChange,
  openVrDevices,
  updateOpenVrDevices,
} from "../runtime-state";
import { enableSleepMode } from "../sleep";

interface BatteryCacheEntry {
  class: OVRDeviceClass;
  level: number;
}

const batteryLevelCache = new Map<number, BatteryCacheEntry>();

function normalizeBatteryLevel(raw: number | undefined | null): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  return raw > 1 ? raw / 100 : raw;
}

export function processBatteryDevicesForSleepDetection(devices: OVRDevice[]): boolean {
  const config = automationConfigs().SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE;
  const threshold = config.threshold / 100;
  let triggered = false;

  for (const device of devices) {
    const previousLevel = batteryLevelCache.get(device.index)?.level ?? null;
    const currentLevel = normalizeBatteryLevel(device.battery);
    if (currentLevel === null || currentLevel === previousLevel || device.isCharging) {
      continue;
    }
    batteryLevelCache.set(device.index, { level: currentLevel, class: device.class });

    if (!config.enabled || !config.triggerClasses.includes(device.class) || device.isCharging) {
      continue;
    }
    if (previousLevel === null || previousLevel <= threshold || currentLevel > threshold) {
      continue;
    }
    const otherAlreadyBelow = devices.some((other) => {
      if (other.index === device.index) return false;
      if (!config.triggerClasses.includes(other.class) || !other.isConnected) return false;
      if (other.isCharging) return false;
      const otherLevel = normalizeBatteryLevel(other.battery);
      return otherLevel !== null && otherLevel <= threshold;
    });
    if (otherAlreadyBelow) continue;

    if (
      enableSleepMode({
        type: "AUTOMATION",
        automation: "SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE",
      })
    ) {
      triggered = true;
    }
  }

  return triggered;
}

export function updateDeviceSnapshotForSleepDetection(devices: OVRDevice[]): void {
  updateOpenVrDevices(devices);
}

export function initSleepModeEnableAtBatteryPercentageAutomation(): () => void {
  const releaseBridge = acquireDisplayRuntimeBridge();
  const initial = openVrDevices();
  if (initial.length > 0) {
    processBatteryDevicesForSleepDetection(initial);
  }
  const unsub = onOpenVrDevicesChange((devices) => {
    processBatteryDevicesForSleepDetection(devices);
  });
  return () => {
    unsub();
    releaseBridge();
  };
}

export function resetSleepModeEnableAtBatteryPercentageAutomationForTest(): void {
  batteryLevelCache.clear();
}
