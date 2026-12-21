import { computed, signal } from "nsh";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type EventLogFailure,
  type EventLogGpuClockLimitChanged,
  type EventLogGpuPowerLimitChanged,
  type ExecutableReferenceStatus,
  type GPUClockLimit,
  type GPUClockLimitsAutomationConfig,
  type GPUDevice,
  type GPUPowerLimit,
  type GPUPowerLimitsAutomationConfig,
  type NvmlDevice,
} from "../../models";
import { deepClone } from "../../utils/object-utils";
import {
  automationConfigs,
  invokeCore,
  lastSleepModeTransition,
  logEvent,
  onSleepModeChange,
  sleepMode,
  updateAutomationConfig,
  type SleepModeTransition,
} from "../foundation";
import {
  elevatedSidecarActive,
  ensureGpuSidecar,
  onElevatedSidecarChange,
  retainGpuSidecar,
} from "./elevated-sidecar";
import {
  NVML_ERROR_STATUSES,
  nvmlDevices,
  nvmlStatus,
  onNvmlDevicesChange,
  parseClockLockError,
  refreshNvml,
  resetGpuLockedClocks,
  setGpuLockedClocks,
  setGpuPowerManagementLimit,
  unsupportedClockLockUuids,
} from "./nvml";

export const MSI_AFTERBURNER_ERROR_STATUSES: ExecutableReferenceStatus[] = [
  "NOT_FOUND",
  "INVALID_EXECUTABLE",
  "INVALID_SIGNATURE",
  "UNKNOWN_ERROR",
];

export const msiAfterburnerStatus = signal<ExecutableReferenceStatus>("UNKNOWN");

export function mapNvmlDeviceToGPUDevice(nvmlDevice: NvmlDevice): GPUDevice {
  const minClock =
    typeof nvmlDevice.minGraphicsClockMhz === "number" && nvmlDevice.minGraphicsClockMhz > 0
      ? nvmlDevice.minGraphicsClockMhz
      : undefined;
  const maxClock =
    typeof nvmlDevice.maxGraphicsClockMhz === "number" && nvmlDevice.maxGraphicsClockMhz > 0
      ? nvmlDevice.maxGraphicsClockMhz
      : undefined;
  const currentClock =
    typeof nvmlDevice.currentGraphicsClockMhz === "number" &&
    nvmlDevice.currentGraphicsClockMhz > 0
      ? nvmlDevice.currentGraphicsClockMhz
      : undefined;
  const inferredClockSupport =
    minClock !== undefined && maxClock !== undefined && maxClock > minClock;
  const supportsClockLocking =
    !unsupportedClockLockUuids().has(nvmlDevice.uuid) &&
    (nvmlDevice.supportsClockLocking ?? inferredClockSupport);

  return {
    id: nvmlDevice.uuid,
    type: "NVIDIA",
    name: nvmlDevice.name,
    supportsPowerLimiting:
      typeof nvmlDevice.minPowerLimit === "number" &&
      typeof nvmlDevice.maxPowerLimit === "number" &&
      typeof nvmlDevice.defaultPowerLimit === "number" &&
      (nvmlDevice.minPowerLimit !== nvmlDevice.defaultPowerLimit ||
        nvmlDevice.maxPowerLimit !== nvmlDevice.defaultPowerLimit) &&
      nvmlDevice.maxPowerLimit > nvmlDevice.minPowerLimit,
    minPowerLimit:
      nvmlDevice.minPowerLimit !== undefined ? nvmlDevice.minPowerLimit / 1000 : undefined,
    maxPowerLimit:
      nvmlDevice.maxPowerLimit !== undefined ? nvmlDevice.maxPowerLimit / 1000 : undefined,
    defaultPowerLimit:
      nvmlDevice.defaultPowerLimit !== undefined
        ? nvmlDevice.defaultPowerLimit / 1000
        : undefined,
    powerLimit: nvmlDevice.powerLimit !== undefined ? nvmlDevice.powerLimit / 1000 : undefined,
    supportsClockLocking,
    minGraphicsClockMhz: minClock,
    maxGraphicsClockMhz: maxClock,
    currentGraphicsClockMhz: currentClock,
  };
}

export const gpuDevices = computed<Array<GPUDevice & { selected: boolean }>>(() => {
  const selectedId = automationConfigs().GPU_POWER_LIMITS.selectedDeviceId;
  return nvmlDevices()
    .map(mapNvmlDeviceToGPUDevice)
    .map((device) => ({
      ...device,
      selected: device.id === selectedId,
    }));
});

export const gpuAutomationsEnabled = computed<boolean>(() => {
  const configs = automationConfigs();
  return configs.GPU_POWER_LIMITS.enabled && configs.MSI_AFTERBURNER.enabled;
});

interface PendingClockWakeReset {
  uuid: string;
  deviceName: string;
  transition: SleepModeTransition;
}

let msiValidationGeneration = 0;
let transitionQueue = Promise.resolve();
let lastLockedClockDevice: { uuid: string; name: string } | null = null;
let pendingClockWakeReset: PendingClockWakeReset | null = null;
let unsubscribers: Array<() => void> = [];
let initialized = false;

function classifyMsiAfterburnerError(err: unknown): ExecutableReferenceStatus {
  const raw = err instanceof Error ? err.message : String(err);
  const code = raw.replace(/^"|"$/g, "");
  switch (code) {
    case "ExeNotFound":
      return "NOT_FOUND";
    case "ExeCannotExecute":
    case "ExeUnverifiable":
      return "INVALID_EXECUTABLE";
    case "ExeNotSigned":
    case "ExeSignatureDisallowedNonEmbedded":
    case "ExeSignatureDisallowedNoIssuer":
    case "ExeSignatureDisallowedNoSubject":
    case "ExeSignatureDisallowedNoMatch":
      return "INVALID_SIGNATURE";
    default:
      return "UNKNOWN_ERROR";
  }
}

export function defaultSleepClockMhz(device?: GPUDevice | null): number | undefined {
  if (
    !device?.supportsClockLocking ||
    device.minGraphicsClockMhz === undefined ||
    device.maxGraphicsClockMhz === undefined
  ) {
    return undefined;
  }
  return Math.max(
    device.minGraphicsClockMhz,
    Math.min(device.maxGraphicsClockMhz, Math.max(device.minGraphicsClockMhz, 450))
  );
}

export function selectPowerLimitingDevice(device: GPUDevice): void {
  const current = automationConfigs().GPU_POWER_LIMITS;
  if (device.id === current.selectedDeviceId) return;
  pendingClockWakeReset = null;
  updateAutomationConfig("GPU_POWER_LIMITS", {
    selectedDeviceId: device.id,
    onSleepEnable: {
      ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS.onSleepEnable),
      powerLimit: device.defaultPowerLimit,
    },
    onSleepDisable: {
      ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS.onSleepDisable),
      powerLimit: device.defaultPowerLimit,
    },
  });
  const sleepClock = defaultSleepClockMhz(device);
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    onSleepEnable: {
      ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS.onSleepEnable),
      maxClockMhz: sleepClock,
    },
    onSleepDisable: {
      ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS.onSleepDisable),
      maxClockMhz: device.maxGraphicsClockMhz,
    },
  });
}

export function enableGpuAutomations(): void {
  updateAutomationConfig("GPU_POWER_LIMITS", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS),
    enabled: true,
  });
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS),
    enabled: true,
  });
  updateAutomationConfig("MSI_AFTERBURNER", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER),
    enabled: true,
  });
  if (automationConfigs().GPU_POWER_LIMITS.selectedDeviceId === null) {
    const first = gpuDevices().find((d) => d.supportsPowerLimiting || d.supportsClockLocking);
    if (first) selectPowerLimitingDevice(first);
  }
}

export function disableGpuAutomations(): void {
  pendingClockWakeReset = null;
  updateAutomationConfig("GPU_POWER_LIMITS", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS),
    enabled: false,
  });
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS),
    enabled: false,
  });
  updateAutomationConfig("MSI_AFTERBURNER", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER),
    enabled: false,
  });
}

export function setSleepEnablePowerLimit(limit: GPUPowerLimit): void {
  const current = automationConfigs().GPU_POWER_LIMITS;
  updateAutomationConfig("GPU_POWER_LIMITS", {
    onSleepEnable: {
      enabled: current.onSleepEnable.enabled,
      powerLimit: limit.limit,
      resetToDefault: limit.default,
    },
  });
}

export function setSleepDisablePowerLimit(limit: GPUPowerLimit): void {
  const current = automationConfigs().GPU_POWER_LIMITS;
  updateAutomationConfig("GPU_POWER_LIMITS", {
    onSleepDisable: {
      enabled: current.onSleepDisable.enabled,
      powerLimit: limit.limit,
      resetToDefault: limit.default,
    },
  });
}

export function setSleepEnableClockLimit(limit: GPUClockLimit): void {
  const current = automationConfigs().GPU_CLOCK_LIMITS;
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepEnable: {
      enabled: current.onSleepEnable.enabled,
      maxClockMhz: limit.maxClockMhz,
      resetToDefault: limit.resetToDefault,
    },
  });
}

export function setSleepDisableClockLimit(limit: GPUClockLimit): void {
  const current = automationConfigs().GPU_CLOCK_LIMITS;
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepDisable: {
      enabled: current.onSleepDisable.enabled,
      maxClockMhz: limit.maxClockMhz,
      resetToDefault: limit.resetToDefault,
    },
  });
}

export async function setMsiAfterburnerPath(
  path: string,
  save = true
): Promise<ExecutableReferenceStatus> {
  if (save && path !== automationConfigs().MSI_AFTERBURNER.msiAfterburnerPath) {
    updateAutomationConfig("MSI_AFTERBURNER", { msiAfterburnerPath: path });
  }
  msiAfterburnerStatus.set("CHECKING");
  const release = retainGpuSidecar();
  await runAfterburner(path, 0).finally(release);
  return msiAfterburnerStatus();
}

async function runAfterburner(path: string, profile: number): Promise<boolean | undefined> {
  const generation = ++msiValidationGeneration;
  let status: ExecutableReferenceStatus;
  if (!/(?:^|[\\/])MSIAfterburner\.exe$/i.test(path)) {
    status = "NOT_FOUND";
  } else {
    const transition = lastSleepModeTransition();
    const ready = await ensureGpuSidecar();
    if (generation !== msiValidationGeneration) return;
    if (profile !== 0) {
      const current = automationConfigs().MSI_AFTERBURNER;
      const selected = sleepMode() ? current.onSleepEnableProfile : current.onSleepDisableProfile;
      if (
        transition !== lastSleepModeTransition() ||
        !current.enabled ||
        current.msiAfterburnerPath !== path ||
        selected !== profile
      )
        return;
    }
    if (!ready) {
      status = "UNKNOWN_ERROR";
    } else {
      try {
        const applied = await invokeCore<boolean>("msi_afterburner_set_profile", {
          executablePath: path,
          profile,
        });
        status = applied ? "SUCCESS" : "UNKNOWN_ERROR";
      } catch (err) {
        status = classifyMsiAfterburnerError(err);
      }
    }
  }
  if (generation === msiValidationGeneration) msiAfterburnerStatus.set(status);
  return status === "SUCCESS";
}

function msiAfterburnerMessagePosted(): boolean {
  if (!elevatedSidecarActive()) return true;
  return MSI_AFTERBURNER_ERROR_STATUSES.includes(msiAfterburnerStatus());
}

export async function setMsiAfterburnerProfile(
  profile: number,
  reason: "SLEEP_MODE_ENABLED" | "SLEEP_MODE_DISABLED"
): Promise<boolean> {
  if (profile < 1 || profile > 5 || sleepMode() !== (reason === "SLEEP_MODE_ENABLED")) return false;
  const path = automationConfigs().MSI_AFTERBURNER.msiAfterburnerPath;

  const applied = await runAfterburner(path, profile);
  if (applied === undefined) return false;
  logEvent({
    type: "msiAfterburnerProfileSet",
    profile,
    reason,
    failure: applied ? undefined : msiAfterburnerMessagePosted() ? "SEE_MESSAGE_CENTRE" : "UNKNOWN",
  });
  return applied;
}

async function applyPowerLimit(
  stepConfig: GPUPowerLimitsAutomationConfig["onSleepEnable"],
  reason: EventLogGpuPowerLimitChanged["reason"]
): Promise<boolean> {
  const fullConfig = automationConfigs().GPU_POWER_LIMITS;
  if (!fullConfig.selectedDeviceId) return false;
  const device = gpuDevices().find((d) => d.id === fullConfig.selectedDeviceId);
  const powerLimit = stepConfig.resetToDefault
    ? device?.defaultPowerLimit
    : stepConfig.powerLimit || device?.defaultPowerLimit;

  const logResult = (failure?: EventLogFailure) => {
    logEvent({
      type: "gpuPowerLimitChanged",
      device: device?.name ?? "",
      limit: powerLimit ?? 0,
      resetToDefault: stepConfig.resetToDefault,
      reason,
      failure,
    });
  };

  if (!device?.supportsPowerLimiting || powerLimit === undefined) {
    if (!elevatedSidecarActive() || NVML_ERROR_STATUSES.includes(nvmlStatus())) {
      logResult("SEE_MESSAGE_CENTRE");
    } else if (nvmlStatus() !== "InitComplete" || device) {
      logResult("UNKNOWN");
    }
    return false;
  }

  try {
    await setGpuPowerManagementLimit(device.id, powerLimit * 1000);
    logResult();
    return true;
  } catch {
    logResult("UNKNOWN");
    return false;
  }
}

function nvmlFailureHint(): EventLogFailure {
  return !elevatedSidecarActive() || NVML_ERROR_STATUSES.includes(nvmlStatus())
    ? "SEE_MESSAGE_CENTRE"
    : "UNKNOWN";
}

async function applyClockLimit(
  stepConfig: GPUClockLimitsAutomationConfig["onSleepEnable"],
  reason: EventLogGpuClockLimitChanged["reason"],
  transition: SleepModeTransition
): Promise<boolean> {
  const selectedId = automationConfigs().GPU_POWER_LIMITS.selectedDeviceId;

  // Resetting locked clocks only requires the target UUID — never block wake recovery on clock
  // bound enumeration or a stale device list.
  if (stepConfig.resetToDefault) {
    const targetUuid = selectedId ?? lastLockedClockDevice?.uuid ?? null;
    if (!targetUuid) {
      logEvent({
        type: "gpuClockLimitChanged",
        device: "",
        maxClockMhz: 0,
        resetToDefault: true,
        reason,
        failure: nvmlFailureHint(),
      });
      return false;
    }

    const enumerated = gpuDevices().find((d) => d.id === targetUuid);
    const deviceName =
      enumerated?.name ??
      (lastLockedClockDevice?.uuid === targetUuid ? lastLockedClockDevice.name : targetUuid);

    if (!elevatedSidecarActive() || NVML_ERROR_STATUSES.includes(nvmlStatus())) {
      if (reason === "SLEEP_MODE_DISABLED") {
        pendingClockWakeReset = { uuid: targetUuid, deviceName, transition };
      }
      logEvent({
        type: "gpuClockLimitChanged",
        device: deviceName,
        maxClockMhz: 0,
        resetToDefault: true,
        reason,
        failure: "SEE_MESSAGE_CENTRE",
      });
      return false;
    }

    try {
      await resetGpuLockedClocks(targetUuid);
      if (lastLockedClockDevice?.uuid === targetUuid) lastLockedClockDevice = null;
      pendingClockWakeReset = null;
      logEvent({
        type: "gpuClockLimitChanged",
        device: deviceName,
        maxClockMhz: 0,
        resetToDefault: true,
        reason,
      });
      return true;
    } catch (err) {
      const code = parseClockLockError(err);
      if (reason === "SLEEP_MODE_DISABLED" && code !== "Unsupported") {
        pendingClockWakeReset = { uuid: targetUuid, deviceName, transition };
      }
      logEvent({
        type: "gpuClockLimitChanged",
        device: deviceName,
        maxClockMhz: 0,
        resetToDefault: true,
        reason,
        failure: code === "SidecarUnavailable" ? "SEE_MESSAGE_CENTRE" : "UNKNOWN",
      });
      return false;
    }
  }

  // Strictly match `selectedDeviceId`; never silently fall back to a different GPU.
  const device = selectedId ? gpuDevices().find((d) => d.id === selectedId) : undefined;
  if (!device) {
    logEvent({
      type: "gpuClockLimitChanged",
      device: "",
      maxClockMhz: 0,
      resetToDefault: false,
      reason,
      failure: nvmlFailureHint(),
    });
    return false;
  }

  const minClock = device.minGraphicsClockMhz;
  const maxClock = device.maxGraphicsClockMhz;
  const fallbackClock =
    reason === "SLEEP_MODE_DISABLED" ? maxClock : (defaultSleepClockMhz(device) ?? minClock);
  const targetMax =
    minClock !== undefined && maxClock !== undefined && fallbackClock !== undefined
      ? Math.max(minClock, Math.min(maxClock, Math.floor(stepConfig.maxClockMhz ?? fallbackClock)))
      : undefined;

  if (!device.supportsClockLocking || minClock === undefined || targetMax === undefined) {
    logEvent({
      type: "gpuClockLimitChanged",
      device: device.name,
      maxClockMhz: targetMax ?? 0,
      resetToDefault: false,
      reason,
      failure: nvmlFailureHint(),
    });
    return false;
  }

  try {
    await setGpuLockedClocks(device.id, minClock, targetMax);
    lastLockedClockDevice = { uuid: device.id, name: device.name };
    pendingClockWakeReset = null;
    logEvent({
      type: "gpuClockLimitChanged",
      device: device.name,
      maxClockMhz: targetMax,
      resetToDefault: false,
      reason,
    });
    return true;
  } catch (err) {
    const code = parseClockLockError(err);
    logEvent({
      type: "gpuClockLimitChanged",
      device: device.name,
      maxClockMhz: targetMax,
      resetToDefault: false,
      reason,
      failure: code === "SidecarUnavailable" ? "SEE_MESSAGE_CENTRE" : "UNKNOWN",
    });
    return false;
  }
}

async function handleSleepChange(transition: SleepModeTransition): Promise<void> {
  if (transition !== lastSleepModeTransition()) return;
  const asleep = transition.enabled;
  if (asleep) pendingClockWakeReset = null;

  const configs = automationConfigs();
  const limits = configs.GPU_POWER_LIMITS;
  const clocks = configs.GPU_CLOCK_LIMITS;
  const msi = configs.MSI_AFTERBURNER;
  const step = asleep ? limits.onSleepEnable : limits.onSleepDisable;
  const clockStep = asleep ? clocks.onSleepEnable : clocks.onSleepDisable;
  const profile = asleep ? msi.onSleepEnableProfile : msi.onSleepDisableProfile;
  const applyLimit = limits.enabled && step.enabled;
  const applyClock = clocks.enabled && clockStep.enabled;
  const applyProfile = msi.enabled && profile > 0;
  if (!applyLimit && !applyClock && !applyProfile) return;

  const reason = asleep ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED";
  if (applyLimit || applyClock) {
    const ready = await ensureGpuSidecar();
    if (transition !== lastSleepModeTransition()) return;
    if (ready && (nvmlStatus() !== "InitComplete" || gpuDevices().length === 0)) {
      await refreshNvml();
    }
    if (transition !== lastSleepModeTransition()) return;
    if (applyLimit) {
      const current = automationConfigs().GPU_POWER_LIMITS;
      const currentStep = asleep ? current.onSleepEnable : current.onSleepDisable;
      if (current.enabled && currentStep.enabled) await applyPowerLimit(currentStep, reason);
    }
    if (applyClock && transition === lastSleepModeTransition()) {
      const currentClocks = automationConfigs().GPU_CLOCK_LIMITS;
      const currentClockStep = asleep
        ? currentClocks.onSleepEnable
        : currentClocks.onSleepDisable;
      if (currentClocks.enabled && currentClockStep.enabled) {
        await applyClockLimit(currentClockStep, reason, transition);
      }
    }
  }
  if (applyProfile && transition === lastSleepModeTransition()) {
    const current = automationConfigs().MSI_AFTERBURNER;
    if (current.enabled) {
      const release = retainGpuSidecar();
      await setMsiAfterburnerProfile(
        asleep ? current.onSleepEnableProfile : current.onSleepDisableProfile,
        reason
      ).finally(release);
    }
  }
}

async function recoverPendingClockWakeReset(): Promise<void> {
  const pending = pendingClockWakeReset;
  if (!pending) return;
  pendingClockWakeReset = null;

  if (sleepMode() || pending.transition !== lastSleepModeTransition()) return;
  const cfg = automationConfigs();
  const wakeStep = cfg.GPU_CLOCK_LIMITS.onSleepDisable;
  if (!cfg.GPU_CLOCK_LIMITS.enabled || !wakeStep.enabled || !wakeStep.resetToDefault) return;
  const selectedId = cfg.GPU_POWER_LIMITS.selectedDeviceId;
  if (selectedId && selectedId !== pending.uuid) return;
  if (!elevatedSidecarActive()) return;

  await applyClockLimit(wakeStep, "SLEEP_MODE_DISABLED", pending.transition);
}

export function initGpuAutomationsService(): void {
  if (initialized) return;
  initialized = true;

  const autoSelect = () => {
    const config = automationConfigs().GPU_POWER_LIMITS;
    if (!config.enabled || config.selectedDeviceId !== null) return;
    const first = gpuDevices().find((d) => d.supportsPowerLimiting || d.supportsClockLocking);
    if (first) updateAutomationConfig("GPU_POWER_LIMITS", { selectedDeviceId: first.id });
  };
  autoSelect();

  unsubscribers = [
    onNvmlDevicesChange(autoSelect),
    onElevatedSidecarChange((active) => {
      if (active && pendingClockWakeReset) {
        transitionQueue = transitionQueue
          .then(() => recoverPendingClockWakeReset())
          .catch((err) => console.error("[GPU] Clock wake recovery failed:", err));
      }
    }),
    onSleepModeChange((transition) => {
      transitionQueue = transitionQueue
        .then(() => handleSleepChange(transition))
        .catch((err) => console.error("[GPU] Sleep transition failed:", err));
    }),
  ];
}

export function resetGpuAutomationsForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  msiValidationGeneration += 1;
  transitionQueue = Promise.resolve();
  lastLockedClockDevice = null;
  pendingClockWakeReset = null;
  msiAfterburnerStatus.set("UNKNOWN");
}
