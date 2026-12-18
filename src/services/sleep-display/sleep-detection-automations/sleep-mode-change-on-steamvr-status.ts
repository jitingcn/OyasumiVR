import type { OpenVRStatus } from "../../../models";
import { automationConfigs } from "../../foundation";
import {
  acquireDisplayRuntimeBridge,
  onOpenVrStatusChange,
  openVrStatus,
  updateOpenVrStatus,
} from "../runtime-state";
import { disableSleepMode } from "../sleep";

let previousInitialized: boolean | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let statusDebounceMs = 2000;

export function setSteamVrStatusDebounceMsForTest(ms: number): void {
  statusDebounceMs = ms;
}

function commitInitializedState(initialized: boolean): void {
  const prev = previousInitialized;
  previousInitialized = initialized;
  const config = automationConfigs().SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS;
  if (prev === true && !initialized && config.enabled && config.disableOnSteamVRStop) {
    disableSleepMode({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS",
    });
  }
}

function handleStatus(status: OpenVRStatus): void {
  const initialized = status === "INITIALIZED";
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (statusDebounceMs <= 0) {
    commitInitializedState(initialized);
    return;
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    commitInitializedState(initialized);
  }, statusDebounceMs);
}

export function updateSteamVrStatusForSleepDetection(status: OpenVRStatus): void {
  updateOpenVrStatus(status);
}

export function initSleepModeChangeOnSteamVrStatusAutomation(): () => void {
  const releaseBridge = acquireDisplayRuntimeBridge();
  previousInitialized = openVrStatus() === "INITIALIZED";
  const unsub = onOpenVrStatusChange((status) => handleStatus(status));
  return () => {
    unsub();
    releaseBridge();
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };
}

export function resetSleepModeChangeOnSteamVrStatusAutomationForTest(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  previousInitialized = null;
  statusDebounceMs = 2000;
}
