import {
  initTurnOffDevicesBelowBatteryLevelAutomation,
  resetTurnOffDevicesBelowBatteryLevelForTest,
} from "./turn-off-devices-below-battery-level";
import {
  initTurnOffDevicesOnSleepModeEnableAutomation,
  resetTurnOffDevicesOnSleepModeEnableForTest,
} from "./turn-off-devices-on-sleep-mode-enable";
import {
  initTurnOffDevicesWhenChargingAutomation,
  resetTurnOffDevicesWhenChargingForTest,
} from "./turn-off-devices-when-charging";
import {
  initWindowsPowerPolicyAutomation,
  resetWindowsPowerPolicyForTest,
} from "./windows-power-policy-on-sleep-mode";

export * from "./turn-off-devices-below-battery-level";
export * from "./turn-off-devices-on-sleep-mode-enable";
export * from "./turn-off-devices-when-charging";
export * from "./windows-power-policy-on-sleep-mode";

export async function initPowerAutomations(): Promise<void> {
  initTurnOffDevicesOnSleepModeEnableAutomation();
  initTurnOffDevicesWhenChargingAutomation();
  initTurnOffDevicesBelowBatteryLevelAutomation();
  await initWindowsPowerPolicyAutomation();
}

export function resetPowerAutomationsForTest(): void {
  resetTurnOffDevicesOnSleepModeEnableForTest();
  resetTurnOffDevicesWhenChargingForTest();
  resetTurnOffDevicesBelowBatteryLevelForTest();
  resetWindowsPowerPolicyForTest();
}
