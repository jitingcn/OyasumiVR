import type {
  AudioDeviceParsedName,
  AudioVolumeAutomation,
  EventLogFailure,
} from "../../models";
import { deepClone, deepEqual } from "../../utils/object-utils";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
  sleepMode,
  updateAutomationConfig,
} from "../foundation";
import {
  getAudioDeviceForPersistentId,
  getAudioDeviceNameForPersistentId,
  onAudioDevicesChange,
  setAudioDeviceMute,
  setAudioDeviceVolume,
} from "./audio-device";

export type AudioAutomationReason =
  | "SLEEP_MODE_ENABLED"
  | "SLEEP_MODE_DISABLED"
  | "SLEEP_PREPARATION";

let startTimer: ReturnType<typeof setTimeout> | null = null;
let lastDefaultsSignature = "";
let unsubscribers: Array<() => void> = [];
let initialized = false;

export async function runAudioVolumeAutomation(
  automation: AudioVolumeAutomation,
  reason: AudioAutomationReason
): Promise<boolean> {
  const device = getAudioDeviceForPersistentId(automation.audioDeviceRef.persistentId);
  if (!device) return false;

  const applied =
    automation.type === "SET_VOLUME"
      ? await setAudioDeviceVolume(device.id, automation.volume / 100)
      : Boolean(await setAudioDeviceMute(device.id, automation.type === "MUTE"));

  const failure: EventLogFailure | undefined = applied ? undefined : "UNKNOWN";
  const common = {
    deviceName: automation.audioDeviceRef.name,
    deviceType: automation.audioDeviceRef.type,
    reason,
    failure,
  };

  switch (automation.type) {
    case "SET_VOLUME":
      logEvent({
        type: "changedAudioDeviceVolume",
        volume: automation.volume,
        ...common,
      });
      break;
    case "MUTE":
      logEvent({
        type: "mutedAudioDevice",
        ...common,
      });
      break;
    case "UNMUTE":
      logEvent({
        type: "unmutedAudioDevice",
        ...common,
      });
      break;
  }

  return applied;
}

async function runAutomationsList(
  list: AudioVolumeAutomation[],
  reason: AudioAutomationReason
): Promise<void> {
  for (const automation of list) {
    await runAudioVolumeAutomation(automation, reason);
  }
}

function syncDefaultDeviceNames(): void {
  const captureName = getAudioDeviceNameForPersistentId("DEFAULT_CAPTURE");
  const renderName = getAudioDeviceNameForPersistentId("DEFAULT_RENDER");
  const signature = JSON.stringify([captureName, renderName]);
  if (signature === lastDefaultsSignature) return;
  lastDefaultsSignature = signature;

  const current = deepClone(automationConfigs().AUDIO_DEVICE_AUTOMATIONS);
  const all = [
    ...current.onSleepEnableAutomations,
    ...current.onSleepDisableAutomations,
    ...current.onSleepPreparationAutomations,
  ];
  let modified = false;
  for (const automation of all) {
    const pid = automation.audioDeviceRef.persistentId;
    if (pid !== "DEFAULT_CAPTURE" && pid !== "DEFAULT_RENDER") continue;
    const expected: AudioDeviceParsedName | null = getAudioDeviceNameForPersistentId(pid);
    if (expected === null) continue;
    if (!deepEqual(expected, automation.audioDeviceRef.name)) {
      automation.audioDeviceRef.name = expected;
      modified = true;
    }
  }
  if (modified) {
    updateAutomationConfig("AUDIO_DEVICE_AUTOMATIONS", current);
  }
}

export function initAudioDeviceAutomationsService(options?: {
  applyOnStartDelayMs?: number;
}): void {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onSleepModeChange((transition) => {
      const cfg = automationConfigs().AUDIO_DEVICE_AUTOMATIONS;
      if (!cfg.enabled) return;
      const list = transition.enabled
        ? cfg.onSleepEnableAutomations
        : cfg.onSleepDisableAutomations;
      void runAutomationsList(
        list,
        transition.enabled ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED"
      );
    }),
    onSleepPreparation(() => {
      const cfg = automationConfigs().AUDIO_DEVICE_AUTOMATIONS;
      if (!cfg.enabled) return;
      void runAutomationsList(cfg.onSleepPreparationAutomations, "SLEEP_PREPARATION");
    }),
    onAudioDevicesChange(() => {
      syncDefaultDeviceNames();
    }),
  ];

  const startDelay = options?.applyOnStartDelayMs ?? 2000;
  if (startDelay >= 0) {
    startTimer = setTimeout(() => {
      startTimer = null;
      const cfg = automationConfigs().AUDIO_DEVICE_AUTOMATIONS;
      if (!cfg.enabled) return;
      const asleep = sleepMode();
      const list = (asleep ? cfg.onSleepEnableAutomations : cfg.onSleepDisableAutomations).filter(
        (a) => a.applyOnStart
      );
      void runAutomationsList(list, asleep ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED");
    }, startDelay);
  }
}

export function resetAudioDeviceAutomationsForTest(): void {
  initialized = false;
  if (startTimer !== null) {
    clearTimeout(startTimer);
    startTimer = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  lastDefaultsSignature = "";
}
