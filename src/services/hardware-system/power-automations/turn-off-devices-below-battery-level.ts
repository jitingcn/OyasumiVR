import type { OVRDevice, OVRDeviceClass } from "../../../models";
import { automationConfigs, sleepMode } from "../../foundation";
import {
  logTurnedOffOpenVRDevices,
  resolveDeviceSelection,
  turnOffOvrDevices,
} from "../device-manager";
import { onOpenvrDevicesChange, openvrDevices } from "../openvr";

const batteryLevelCache = new Map<number, { class: OVRDeviceClass; level: number }>();
let unsubscribers: Array<() => void> = [];
let initialized = false;

function toBatteryPercent(level: number): number {
  return level <= 1 ? level * 100 : level;
}

async function processBatteryChange(
  device: OVRDevice,
  previousLevel: number | null,
  currentLevel: number
): Promise<void> {
  if (previousLevel === null || previousLevel <= currentLevel) return;
  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  if (cfg.turnOffDevicesBelowBatteryLevel_onlyWhileAsleep && !sleepMode()) return;

  const selected = resolveDeviceSelection(cfg.turnOffDevicesBelowBatteryLevel);
  if (!selected.ovrDevices.some((d) => d.index === device.index)) return;

  const threshold = cfg.turnOffDevicesBelowBatteryLevel_threshold;
  if (toBatteryPercent(currentLevel) > threshold) return;

  const dispatched = await turnOffOvrDevices([device]);
  logTurnedOffOpenVRDevices(dispatched, "BATTERY_LEVEL", {
    batteryThreshold: threshold,
  });
}

function handleDeviceUpdate(devices: OVRDevice[]): void {
  for (const device of devices) {
    const previousLevel = batteryLevelCache.get(device.index)?.level ?? null;
    const currentLevel = device.battery;
    batteryLevelCache.set(device.index, { level: currentLevel, class: device.class });
    if (
      typeof currentLevel !== "number" ||
      !Number.isFinite(currentLevel) ||
      currentLevel <= 0 ||
      currentLevel === previousLevel ||
      device.isCharging
    ) {
      continue;
    }
    void processBatteryChange(device, previousLevel, currentLevel);
  }
}

export function initTurnOffDevicesBelowBatteryLevelAutomation(): void {
  if (initialized) return;
  initialized = true;
  unsubscribers = [onOpenvrDevicesChange(handleDeviceUpdate)];
  handleDeviceUpdate(openvrDevices());
}

export function resetTurnOffDevicesBelowBatteryLevelForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  batteryLevelCache.clear();
}
