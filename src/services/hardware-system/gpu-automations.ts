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
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
  updateAutomationConfig,
} from "../foundation";
import { elevatedSidecarActive } from "./elevated-sidecar";
import {
  NVML_ERROR_STATUSES,
  nvmlDevices,
  nvmlStatus,
  onNvmlDevicesChange,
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
let validatedMsiPath: string | undefined;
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
  const generation = ++msiValidationGeneration;
  validatedMsiPath = undefined;
  msiAfterburnerStatus.set("CHECKING");

  if (save) {
    updateAutomationConfig("MSI_AFTERBURNER", { msiAfterburnerPath: path });
  }
  if (generation !== msiValidationGeneration) return msiAfterburnerStatus();

  if (!path.endsWith("MSIAfterburner.exe")) {
    msiAfterburnerStatus.set("NOT_FOUND");
    return "NOT_FOUND";
  }

  try {
    await invokeCore("msi_afterburner_set_profile", {
      executablePath: path,
      profile: 0,
    });
  } catch (err) {
    if (generation !== msiValidationGeneration) return msiAfterburnerStatus();
    const status = classifyMsiAfterburnerError(err);
    msiAfterburnerStatus.set(status);
    return status;
  }

  if (generation !== msiValidationGeneration) return msiAfterburnerStatus();
  validatedMsiPath = path;
  msiAfterburnerStatus.set("SUCCESS");
  return "SUCCESS";
}

function msiAfterburnerMessagePosted(): boolean {
  if (!elevatedSidecarActive()) return true;
  return MSI_AFTERBURNER_ERROR_STATUSES.includes(msiAfterburnerStatus());
}

export async function setMsiAfterburnerProfile(
  profile: number,
  reason: "SLEEP_MODE_ENABLED" | "SLEEP_MODE_DISABLED"
): Promise<boolean> {
  if (profile < 1 || profile > 5) return false;
  const path = automationConfigs().MSI_AFTERBURNER.msiAfterburnerPath;

  if (msiAfterburnerStatus() === "UNKNOWN" && path) {
    await setMsiAfterburnerPath(path, false);
  }

  const generation = msiValidationGeneration;
  const logFailure = () => {
    logEvent({
      type: "msiAfterburnerProfileSet",
      profile,
      reason,
      failure: msiAfterburnerMessagePosted() ? "SEE_MESSAGE_CENTRE" : "UNKNOWN",
    });
  };

  if (msiAfterburnerStatus() !== "SUCCESS" || validatedMsiPath !== path) {
    logFailure();
    return false;
  }

  try {
    await invokeCore("msi_afterburner_set_profile", {
      executablePath: path,
      profile,
    });
  } catch (err) {
    if (
      generation !== msiValidationGeneration ||
      path !== automationConfigs().MSI_AFTERBURNER.msiAfterburnerPath
    ) {
      return false;
    }
    msiAfterburnerStatus.set(classifyMsiAfterburnerError(err));
    logFailure();
    return false;
  }

  logEvent({
    type: "msiAfterburnerProfileSet",
    profile,
    reason,
  });
  return true;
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
  const reason: EventLogGpuPowerLimitChanged["reason"] = asleep
    ? "SLEEP_MODE_ENABLED"
    : "SLEEP_MODE_DISABLED";

  if (configs.GPU_POWER_LIMITS.enabled) {
    const step = asleep
      ? configs.GPU_POWER_LIMITS.onSleepEnable
      : configs.GPU_POWER_LIMITS.onSleepDisable;
    if (step.enabled) {
      await applyPowerLimit(step, reason);
    }
  }

  if (configs.MSI_AFTERBURNER.enabled) {
    const profile = asleep
      ? configs.MSI_AFTERBURNER.onSleepEnableProfile
      : configs.MSI_AFTERBURNER.onSleepDisableProfile;
    if (profile > 0) {
      await setMsiAfterburnerProfile(profile, reason);
    }
  }
}

async function handleSleepPreparation(): Promise<void> {
  // Ensure default GPU selection stays current before sleep transitions run.
  if (automationConfigs().GPU_POWER_LIMITS.selectedDeviceId === null) {
    const first = gpuDevices().find((d) => d.supportsPowerLimiting);
    if (first) selectPowerLimitingDevice(first);
  }
}

export function initGpuAutomationsService(): void {
  if (initialized) return;
  initialized = true;

  const autoSelect = () => {
    if (automationConfigs().GPU_POWER_LIMITS.selectedDeviceId === null) {
      const first = gpuDevices().find((d) => d.supportsPowerLimiting);
      if (first) selectPowerLimitingDevice(first);
    }
  };
  autoSelect();

  unsubscribers = [
    onNvmlDevicesChange(() => autoSelect()),
    onSleepModeChange((transition) => {
      void handleSleepChange(transition.enabled);
    }),
    onSleepPreparation(() => {
      void handleSleepPreparation();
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
  validatedMsiPath = undefined;
  msiAfterburnerStatus.set("UNKNOWN");
}
