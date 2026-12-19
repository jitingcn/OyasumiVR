import { computed, signal } from "nsh";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type EventLogFailure,
  type EventLogGpuPowerLimitChanged,
  type ExecutableReferenceStatus,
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
} from "../foundation";
import { elevatedSidecarActive, ensureGpuSidecar, retainGpuSidecar } from "./elevated-sidecar";
import {
  NVML_ERROR_STATUSES,
  nvmlDevices,
  nvmlStatus,
  onNvmlDevicesChange,
  refreshNvml,
  setGpuPowerManagementLimit,
} from "./nvml";

export const MSI_AFTERBURNER_ERROR_STATUSES: ExecutableReferenceStatus[] = [
  "NOT_FOUND",
  "INVALID_EXECUTABLE",
  "INVALID_SIGNATURE",
  "UNKNOWN_ERROR",
];

export const msiAfterburnerStatus = signal<ExecutableReferenceStatus>("UNKNOWN");

export function mapNvmlDeviceToGPUDevice(nvmlDevice: NvmlDevice): GPUDevice {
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

let msiValidationGeneration = 0;
let transitionQueue = Promise.resolve();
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

export function selectPowerLimitingDevice(device: GPUDevice): void {
  const current = automationConfigs().GPU_POWER_LIMITS;
  if (device.id === current.selectedDeviceId) return;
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
}

export function enableGpuAutomations(): void {
  updateAutomationConfig("GPU_POWER_LIMITS", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS),
    enabled: true,
  });
  updateAutomationConfig("MSI_AFTERBURNER", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER),
    enabled: true,
  });
  if (automationConfigs().GPU_POWER_LIMITS.selectedDeviceId === null) {
    const first = gpuDevices().find((d) => d.supportsPowerLimiting);
    if (first) selectPowerLimitingDevice(first);
  }
}

export function disableGpuAutomations(): void {
  updateAutomationConfig("GPU_POWER_LIMITS", {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS),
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
      ) return;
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

async function handleSleepChange(asleep: boolean): Promise<void> {
  const configs = automationConfigs();
  const limits = configs.GPU_POWER_LIMITS;
  const msi = configs.MSI_AFTERBURNER;
  const step = asleep ? limits.onSleepEnable : limits.onSleepDisable;
  const profile = asleep ? msi.onSleepEnableProfile : msi.onSleepDisableProfile;
  const applyLimit = limits.enabled && step.enabled;
  const applyProfile = msi.enabled && profile > 0;
  if ((!applyLimit && !applyProfile) || asleep !== sleepMode()) return;

  const reason = asleep ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED";
  if (applyLimit) {
    if ((await ensureGpuSidecar()) && nvmlStatus() !== "InitComplete") await refreshNvml();
    if (asleep !== sleepMode()) return;
    const current = automationConfigs().GPU_POWER_LIMITS;
    const currentStep = asleep ? current.onSleepEnable : current.onSleepDisable;
    if (current.enabled && currentStep.enabled) await applyPowerLimit(currentStep, reason);
  }
  if (applyProfile && asleep === sleepMode()) {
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

export function initGpuAutomationsService(): void {
  if (initialized) return;
  initialized = true;

  const autoSelect = () => {
    const config = automationConfigs().GPU_POWER_LIMITS;
    if (!config.enabled || config.selectedDeviceId !== null) return;
    const first = gpuDevices().find((d) => d.supportsPowerLimiting);
    if (first) updateAutomationConfig("GPU_POWER_LIMITS", { selectedDeviceId: first.id });
  };
  autoSelect();

  unsubscribers = [
    onNvmlDevicesChange(autoSelect),
    onSleepModeChange((transition) => {
      transitionQueue = transitionQueue
        .then(() => handleSleepChange(transition.enabled))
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
  msiAfterburnerStatus.set("UNKNOWN");
}
