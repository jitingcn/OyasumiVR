import type { DeviceSelection, LighthouseDevice } from "../../../models";
import {
  appSettings,
  automationConfigs,
  onSleepModeChange,
  onSleepPreparation,
} from "../../foundation";
import { resolveDeviceSelection, turnOffDevices } from "../device-manager";
import {
  deviceNeedsIdentifier,
  lighthouseDevices,
  onLighthouseDevicesChange,
  setLighthousesPowerState,
} from "../lighthouse";
import { onOpenvrStatusChange, openvrStatus } from "../openvr";

const seenLighthouseIds = new Set<string>();
let unsubscribers: Array<() => void> = [];
let steamvrDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastSteamvrStartAt = 0;
let lastSteamvrStopAt = 0;
let initialized = false;

async function turnOnSelectedLighthouses(
  selection: DeviceSelection,
  reason: "SLEEP_MODE_DISABLED" | "STEAMVR_START" | "OYASUMI_START"
): Promise<void> {
  const resolved = resolveDeviceSelection(selection);
  const eligible = resolved.lighthouseDevices.filter(
    (d) =>
      d.powerState !== "on" &&
      d.powerState !== "booting" &&
      !deviceNeedsIdentifier(d)
  );
  if (eligible.length === 0) return;
  await setLighthousesPowerState(eligible, "on", reason);
}

export async function handleSleepDevicePowerEnable(): Promise<void> {
  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  await turnOffDevices(cfg.turnOffDevicesOnSleepModeEnable, "SLEEP_MODE_ENABLED");
}

export async function handleSleepDevicePowerDisable(): Promise<void> {
  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  await turnOffDevices(cfg.turnOffDevicesOnSleepModeDisable, "SLEEP_MODE_DISABLED");
  await turnOnSelectedLighthouses(cfg.turnOnDevicesOnSleepModeDisable, "SLEEP_MODE_DISABLED");
}

export async function handleSleepDevicePowerPreparation(): Promise<void> {
  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  await turnOffDevices(cfg.turnOffDevicesOnSleepPreparation, "SLEEP_PREPARATION");
}

async function handleSteamvrStart(): Promise<void> {
  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  const resolved = resolveDeviceSelection(cfg.turnOnDevicesOnSteamVRStart);
  const eligible = resolved.lighthouseDevices.filter(
    (d) => d.powerState === "sleep" || d.powerState === "standby"
  );
  if (eligible.length === 0) return;
  await setLighthousesPowerState(eligible, "on", "STEAMVR_START");
}

async function handleSteamvrStop(): Promise<void> {
  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  const resolved = resolveDeviceSelection(cfg.turnOffDevicesOnSteamVRStop);
  const eligible = resolved.lighthouseDevices.filter(
    (d) => d.powerState === "on" || d.powerState === "booting"
  );
  if (eligible.length === 0) return;
  await setLighthousesPowerState(
    eligible,
    appSettings().lighthousePowerOffState,
    "STEAMVR_STOP"
  );
}

async function handleNewLighthouseDevice(device: LighthouseDevice): Promise<void> {
  if (device.powerState === "unknown" || seenLighthouseIds.has(device.id)) return;
  seenLighthouseIds.add(device.id);

  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;

  const onStartSelected = resolveDeviceSelection(cfg.turnOnDevicesOnOyasumiStart);
  const turnOnAtStart = onStartSelected.lighthouseDevices.some((d) => d.id === device.id);

  const steamvrActive = openvrStatus() === "INITIALIZED";
  let stateChanged = false;

  if (steamvrActive) {
    const startSelected = resolveDeviceSelection(cfg.turnOnDevicesOnSteamVRStart);
    const applicable = startSelected.lighthouseDevices.some((d) => d.id === device.id);
    if (applicable && (device.powerState === "sleep" || device.powerState === "standby")) {
      stateChanged = true;
      await setLighthousesPowerState([device], "on", "STEAMVR_START");
    }
  } else if (!turnOnAtStart) {
    const stopSelected = resolveDeviceSelection(cfg.turnOffDevicesOnSteamVRStop);
    const applicable = stopSelected.lighthouseDevices.some((d) => d.id === device.id);
    if (applicable && (device.powerState === "on" || device.powerState === "booting")) {
      stateChanged = true;
      await setLighthousesPowerState(
        [device],
        appSettings().lighthousePowerOffState,
        "STEAMVR_STOP"
      );
    }
  }

  if (stateChanged) return;
  if (turnOnAtStart && (device.powerState === "sleep" || device.powerState === "standby")) {
    await setLighthousesPowerState([device], "on", "OYASUMI_START");
  }
}

export function initTurnOffDevicesOnSleepModeEnableAutomation(options?: {
  steamvrDebounceMs?: number;
}): void {
  if (initialized) return;
  initialized = true;
  const debounceMs = options?.steamvrDebounceMs ?? 1000;

  unsubscribers = [
    onSleepModeChange((transition) => {
      if (transition.enabled) {
        void handleSleepDevicePowerEnable();
      } else {
        void handleSleepDevicePowerDisable();
      }
    }),
    onSleepPreparation(() => {
      void handleSleepDevicePowerPreparation();
    }),
    onOpenvrStatusChange((next, prev) => {
      const isStop = prev === "INITIALIZED" && next === "INACTIVE";
      const isStart = (prev === "INACTIVE" || prev === "INITIALIZING") && next === "INITIALIZED";
      if (steamvrDebounceTimer !== null) {
        clearTimeout(steamvrDebounceTimer);
        steamvrDebounceTimer = null;
      }
      if (!isStop && !isStart) return;
      steamvrDebounceTimer = setTimeout(() => {
        steamvrDebounceTimer = null;
        const now = Date.now();
        if (isStop) {
          if (now - lastSteamvrStopAt < 5000) return;
          lastSteamvrStopAt = now;
          void handleSteamvrStop();
        } else {
          if (now - lastSteamvrStartAt < 5000) return;
          lastSteamvrStartAt = now;
          void handleSteamvrStart();
        }
      }, debounceMs);
    }),
    onLighthouseDevicesChange((devices) => {
      for (const device of devices) {
        void handleNewLighthouseDevice(device);
      }
    }),
  ];

  for (const device of lighthouseDevices()) {
    void handleNewLighthouseDevice(device);
  }
}

export function resetTurnOffDevicesOnSleepModeEnableForTest(): void {
  initialized = false;
  if (steamvrDebounceTimer !== null) {
    clearTimeout(steamvrDebounceTimer);
    steamvrDebounceTimer = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  seenLighthouseIds.clear();
  lastSteamvrStartAt = 0;
  lastSteamvrStopAt = 0;
}
