import type { OVRDevice } from "../../../models";
import { automationConfigs } from "../../foundation";
import {
  acquireDisplayRuntimeBridge,
  hasHadPowerControl,
  onOpenVrDevicesChange,
  openVrDevices,
} from "../runtime-state";
import { enableSleepMode } from "../sleep";

let turnedOnControllers: number[] = [];

export function processControllersPoweredOffForSleepDetection(devices: OVRDevice[]): boolean {
  const controllers = devices.filter(
    (d) => d.class === "Controller" && hasHadPowerControl(d)
  );

  // Forget controllers whose state vanished (e.g. SteamVR stopped).
  turnedOnControllers = turnedOnControllers.filter((index) =>
    controllers.some((c) => c.index === index)
  );

  for (const controller of controllers) {
    if (controller.isConnected && !turnedOnControllers.includes(controller.index)) {
      turnedOnControllers.push(controller.index);
    }
  }

  const justTurnedOff = controllers.filter(
    (c) => !c.isConnected && turnedOnControllers.includes(c.index)
  );
  const allTurnedOff =
    justTurnedOff.length > 0 && justTurnedOff.length === turnedOnControllers.length;

  for (const controller of justTurnedOff) {
    turnedOnControllers = turnedOnControllers.filter((idx) => idx !== controller.index);
  }

  if (allTurnedOff && automationConfigs().SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF.enabled) {
    return enableSleepMode({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF",
    });
  }
  return false;
}

export function initSleepModeEnableAtControllersPoweredOffAutomation(): () => void {
  const releaseBridge = acquireDisplayRuntimeBridge();
  const initial = openVrDevices();
  if (initial.length > 0) {
    processControllersPoweredOffForSleepDetection(initial);
  }
  const unsub = onOpenVrDevicesChange((devices) => {
    processControllersPoweredOffForSleepDetection(devices);
  });
  return () => {
    unsub();
    releaseBridge();
  };
}

export function resetSleepModeEnableAtControllersPoweredOffAutomationForTest(): void {
  turnedOnControllers = [];
}
