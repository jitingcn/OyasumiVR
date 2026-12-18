import {
  initSleepModeChangeOnSteamVrStatusAutomation,
  resetSleepModeChangeOnSteamVrStatusAutomationForTest,
} from "./sleep-mode-change-on-steamvr-status";
import {
  initSleepModeDisableAfterTimeAutomation,
  resetSleepModeDisableAfterTimeAutomationForTest,
} from "./sleep-mode-disable-after-time";
import {
  initSleepModeDisableOnDevicePowerOnAutomation,
  resetSleepModeDisableOnDevicePowerOnAutomationForTest,
} from "./sleep-mode-disable-on-device-power-on";
import {
  initSleepModeDisableOnPlayerJoinOrLeaveAutomation,
  resetSleepModeDisableOnPlayerJoinOrLeaveAutomationForTest,
} from "./sleep-mode-disable-on-player-join-or-leave";
import {
  initSleepModeDisableOnUprightPoseAutomation,
  resetSleepModeDisableOnUprightPoseAutomationForTest,
} from "./sleep-mode-disable-on-upright-pose";
import {
  initSleepModeEnableAtBatteryPercentageAutomation,
  resetSleepModeEnableAtBatteryPercentageAutomationForTest,
} from "./sleep-mode-enable-at-battery-percentage";
import {
  initSleepModeEnableAtControllersPoweredOffAutomation,
  resetSleepModeEnableAtControllersPoweredOffAutomationForTest,
} from "./sleep-mode-enable-at-controllers-powered-off";
import {
  initSleepModeEnableOnHeartRateCalmPeriodAutomation,
  resetSleepModeEnableOnHeartRateCalmPeriodAutomationForTest,
} from "./sleep-mode-enable-on-heart-rate-calm-period";
import {
  initSleepModeForSleepDetectorAutomation,
  resetSleepModeForSleepDetectorAutomationForTest,
} from "./sleep-mode-for-sleep-detector";
import {
  initSleepModeForTimeAutomation,
  resetSleepModeForTimeAutomationForTest,
} from "./sleep-mode-for-time";

export * from "./sleep-mode-change-on-steamvr-status";
export * from "./sleep-mode-disable-after-time";
export * from "./sleep-mode-disable-on-device-power-on";
export * from "./sleep-mode-disable-on-player-join-or-leave";
export * from "./sleep-mode-disable-on-upright-pose";
export * from "./sleep-mode-enable-at-battery-percentage";
export * from "./sleep-mode-enable-at-controllers-powered-off";
export * from "./sleep-mode-enable-on-heart-rate-calm-period";
export * from "./sleep-mode-for-sleep-detector";
export * from "./sleep-mode-for-time";

export function initSleepDetectionAutomations(): () => void {
  const cleanups = [
    initSleepModeForTimeAutomation(),
    initSleepModeDisableAfterTimeAutomation(),
    initSleepModeEnableAtBatteryPercentageAutomation(),
    initSleepModeEnableAtControllersPoweredOffAutomation(),
    initSleepModeDisableOnDevicePowerOnAutomation(),
    initSleepModeDisableOnUprightPoseAutomation(),
    initSleepModeDisableOnPlayerJoinOrLeaveAutomation(),
    initSleepModeEnableOnHeartRateCalmPeriodAutomation(),
    initSleepModeChangeOnSteamVrStatusAutomation(),
    initSleepModeForSleepDetectorAutomation(),
  ];
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

export function resetSleepDetectionAutomationsForTest(): void {
  resetSleepModeForTimeAutomationForTest();
  resetSleepModeDisableAfterTimeAutomationForTest();
  resetSleepModeEnableAtBatteryPercentageAutomationForTest();
  resetSleepModeEnableAtControllersPoweredOffAutomationForTest();
  resetSleepModeDisableOnDevicePowerOnAutomationForTest();
  resetSleepModeDisableOnUprightPoseAutomationForTest();
  resetSleepModeDisableOnPlayerJoinOrLeaveAutomationForTest();
  resetSleepModeEnableOnHeartRateCalmPeriodAutomationForTest();
  resetSleepModeChangeOnSteamVrStatusAutomationForTest();
  resetSleepModeForSleepDetectorAutomationForTest();
}
