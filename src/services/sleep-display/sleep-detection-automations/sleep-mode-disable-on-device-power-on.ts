import type { OVRDevice } from "../../../models";
import { automationConfigs } from "../../foundation";
import {
  acquireDisplayRuntimeBridge,
  hasHadPowerControl,
  onOpenVrDevicesChange,
  openVrDevices,
} from "../runtime-state";
import { disableSleepMode } from "../sleep";

let poweredOnDevices: number[] = [];
let initialized = false;

export function processDevicePowerOnForSleepDetection(devices: OVRDevice[]): boolean {
  if (!initialized) {
    poweredOnDevices = devices
      .filter((d) => d.isConnected && !d.isTurningOff)
      .map((d) => d.index);
    initialized = true;
    return false;
  }

  const currentlyPoweredOn = devices.filter((d) => d.isConnected && !d.isTurningOff);
  poweredOnDevices = poweredOnDevices.filter((idx) =>
    currentlyPoweredOn.some((d) => d.index === idx)
  );

  const newlyPoweredOn = currentlyPoweredOn.filter(
    (d) => !poweredOnDevices.includes(d.index)
  );
  poweredOnDevices.push(...newlyPoweredOn.map((d) => d.index));

  const config = automationConfigs().SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON;
  const hasTriggerDevice = newlyPoweredOn.some(
    (d) => config.triggerClasses.includes(d.class) && hasHadPowerControl(d)
  );
  if (!hasTriggerDevice || !config.enabled) return false;

  return disableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON",
  });
}

export function initSleepModeDisableOnDevicePowerOnAutomation(): () => void {
  const releaseBridge = acquireDisplayRuntimeBridge();
  initialized = false;
  processDevicePowerOnForSleepDetection(openVrDevices());
  const unsub = onOpenVrDevicesChange((devices) => {
    processDevicePowerOnForSleepDetection(devices);
  });
  return () => {
    unsub();
    releaseBridge();
  };
}

export function resetSleepModeDisableOnDevicePowerOnAutomationForTest(): void {
  poweredOnDevices = [];
  initialized = false;
}
