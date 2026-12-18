import type { AutomationConfigs } from "../../models";
import {
  automationConfigs,
  onCoreEvent,
  onSleepPreparation,
  sleepPreparationAvailable,
  sleepPreparationCount,
  sleepPreparationTimedOut,
  triggerSleepPreparation,
} from "../foundation";

export {
  onSleepPreparation,
  sleepPreparationAvailable,
  sleepPreparationCount,
  sleepPreparationTimedOut,
  triggerSleepPreparation,
};

export const SLEEP_PREPARATION_TIMEOUT_MS = 5_000;

export function computeSleepPreparationAvailable(
  configs: AutomationConfigs = automationConfigs()
): boolean {
  return [
    configs.CHANGE_STATUS_GENERAL_EVENTS.changeStatusOnSleepPreparation,
    configs.CHANGE_STATUS_GENERAL_EVENTS.changeStatusMessageOnSleepPreparation,
    configs.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepPreparation.devices.length > 0,
    configs.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepPreparation.tagIds.length > 0,
    configs.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepPreparation.types.length > 0,
    Boolean(configs.VRCHAT_AVATAR_AUTOMATIONS.onSleepPreparation),
    (configs.OSC_GENERAL.onSleepPreparation?.commands.length ?? 0) > 0,
    configs.AUTO_ACCEPT_INVITE_REQUESTS.presetOnSleepPreparation !== null,
    configs.BIGSCREEN_BEYOND_FAN_CONTROL.onSleepPreparation,
    configs.BIGSCREEN_BEYOND_RGB_CONTROL.onSleepPreparation,
    configs.BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION.enabled,
    configs.AUDIO_DEVICE_AUTOMATIONS.onSleepPreparationAutomations.length > 0,
    configs.VRCHAT_MIC_MUTE_AUTOMATIONS.onSleepPreparation !== "NONE",
    configs.SYSTEM_MIC_MUTE_AUTOMATIONS.onSleepPreparationState !== "NONE",
    configs.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepPreparation !== "DONT_CHANGE",
    configs.FRAME_LIMIT_AUTOMATIONS.configs.some((c) => c.onSleepPreparation !== "DISABLED"),
    configs.SYSTEM_MIC_MUTE_AUTOMATIONS.controllerBinding &&
      configs.SYSTEM_MIC_MUTE_AUTOMATIONS.onSleepPreparationControllerBindingBehavior !== "NONE",
    configs.RUN_AUTOMATIONS.onSleepPreparation &&
      configs.RUN_AUTOMATIONS.onSleepPreparationCommands.trim().length > 0,
  ].some(Boolean);
}

export function recomputeSleepPreparationAvailability(): boolean {
  const available = computeSleepPreparationAvailable(automationConfigs());
  sleepPreparationAvailable.set(available);
  return available;
}

export function prepareForSleep(cooldownMs = SLEEP_PREPARATION_TIMEOUT_MS): boolean {
  if (!recomputeSleepPreparationAvailability()) return false;
  if (sleepPreparationTimedOut()) return false;
  return triggerSleepPreparation(cooldownMs);
}

export function initSleepPreparationService(): () => void {
  recomputeSleepPreparationAvailability();
  const unsub = onCoreEvent("prepareForSleep", () => {
    prepareForSleep();
  });
  return () => {
    unsub();
  };
}
