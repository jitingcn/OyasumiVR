import { effect, signal, untracked } from "nsh";
import type {
  EventLogFailure,
  ExecutableReferenceStatus,
  OVRDevice,
  Output,
} from "../../models";
import { sleep } from "../../utils/promise-utils";
import {
  appSettings,
  invokeCore,
  showToast,
  updateAppSettings,
} from "../foundation";
import { dispatchOpenvrPowerOff, openvrDevices } from "./openvr";

export const LIGHTHOUSE_CONSOLE_ERROR_STATUSES: ExecutableReferenceStatus[] = [
  "NOT_FOUND",
  "PERMISSION_DENIED",
  "INVALID_FILENAME",
  "UNKNOWN_ERROR",
  "INVALID_EXECUTABLE",
];

export const lighthouseConsoleStatus = signal<ExecutableReferenceStatus>("UNKNOWN");

let powerOffQueue: Promise<void> = Promise.resolve();
let validationGeneration = 0;
let validatedPath: string | undefined;
let initialized = false;
let effectRegistered = false;
let lastCheckedPath: string | null = null;
const activeEpoch = signal(0);

function classifyCommandError(err: unknown): ExecutableReferenceStatus {
  const message = err instanceof Error ? err.message : String(err);
  if (
    message === "NOT_FOUND" ||
    message === "PERMISSION_DENIED" ||
    message === "INVALID_FILENAME"
  ) {
    return message;
  }
  return "UNKNOWN_ERROR";
}

export async function setLighthouseConsolePath(
  path: string,
  save = true
): Promise<ExecutableReferenceStatus> {
  if (save) {
    updateAppSettings({ lighthouseConsolePath: path });
  }
  const generation = ++validationGeneration;
  validatedPath = undefined;
  lighthouseConsoleStatus.set("CHECKING");

  if (!path.endsWith("lighthouse_console.exe")) {
    lighthouseConsoleStatus.set("NOT_FOUND");
    return "NOT_FOUND";
  }

  let output: Output;
  try {
    output = await invokeCore<Output>("run_command", {
      command: path,
      args: [
        "/serial",
        "bogus_device_id_that_absolutely_does_not_exist",
        "bogus_command_that_absolutely_does_not_exist",
      ],
    });
  } catch (err) {
    if (generation !== validationGeneration) return lighthouseConsoleStatus();
    const status = classifyCommandError(err);
    lighthouseConsoleStatus.set(status);
    return status;
  }

  if (generation !== validationGeneration) return lighthouseConsoleStatus();
  const firstLine = (output?.stdout ?? "").split("\n")[0]?.trim() ?? "";
  if (!firstLine.startsWith("Version:  lighthouse_console.exe")) {
    lighthouseConsoleStatus.set("INVALID_EXECUTABLE");
    return "INVALID_EXECUTABLE";
  }

  validatedPath = path;
  lighthouseConsoleStatus.set("SUCCESS");
  return "SUCCESS";
}

export function getLighthouseConsolePowerOffFailure(): EventLogFailure {
  return LIGHTHOUSE_CONSOLE_ERROR_STATUSES.includes(lighthouseConsoleStatus())
    ? "SEE_MESSAGE_CENTRE"
    : "UNKNOWN";
}

async function powerOffSingleDevice(
  device: OVRDevice,
  lighthouseConsolePath: string,
  signal?: AbortSignal
): Promise<boolean> {
  const dongleId = device.dongleId;
  if (!dongleId) return false;
  return dispatchOpenvrPowerOff(device, async () => {
    const result = await invokeCore<Output>("run_command", {
      command: lighthouseConsolePath,
      args: ["/serial", dongleId, "poweroff"],
    });
    return result?.status === 0;
  }, signal);
}

async function runTurnOffDevices(deviceSerialNumbers: string[], signal?: AbortSignal): Promise<OVRDevice[]> {
  if (signal?.aborted) return [];
  const settings = appSettings();
  const consolePath = settings.lighthouseConsolePath;
  if (lighthouseConsoleStatus() === "UNKNOWN") {
    const validation = setLighthouseConsolePath(consolePath, false);
    const validating = validationGeneration;
    const cancelValidation = () => {
      if (validating === validationGeneration && lighthouseConsoleStatus() === "CHECKING") {
        validationGeneration++;
        lighthouseConsoleStatus.set("UNKNOWN");
      }
    };
    signal?.addEventListener("abort", cancelValidation);
    await validation;
    signal?.removeEventListener("abort", cancelValidation);
  }
  const generation = validationGeneration;
  if (signal?.aborted || lighthouseConsoleStatus() !== "SUCCESS" || validatedPath !== consolePath) {
    return [];
  }

  const requestedSerials = new Set(deviceSerialNumbers);
  const candidates = openvrDevices().filter(
    (device) =>
      device.powerMethod === "Lighthouse" &&
      Boolean(device.serialNumber) &&
      requestedSerials.has(device.serialNumber!) &&
      Boolean(device.canPowerOff) &&
      Boolean(device.dongleId) &&
      !device.isTurningOff
  );

  if (candidates.length === 0) return [];

  if (!settings.lighthousePowerOffDelay) {
    if (generation !== validationGeneration) return [];
    const results = await Promise.all(
      candidates.map((device) => powerOffSingleDevice(device, consolePath, signal))
    );
    return candidates.filter((_, index) => results[index]);
  }

  const dispatched: OVRDevice[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    if (signal?.aborted || generation !== validationGeneration) break;
    if (await powerOffSingleDevice(candidates[i], consolePath, signal)) {
      dispatched.push(candidates[i]);
    }
    if (!signal?.aborted && i < candidates.length - 1) {
      await sleep(100);
    }
  }
  return dispatched;
}

export function turnOffLighthouseConsoleDevices(ovrDevices: OVRDevice[], signal?: AbortSignal): Promise<OVRDevice[]> {
  const serials = ovrDevices
    .filter((device) => device.powerMethod === "Lighthouse")
    .map((device) => device.serialNumber)
    .filter((serial): serial is string => Boolean(serial));
  if (serials.length === 0) return Promise.resolve([]);
  const batch = powerOffQueue.then(async () => {
    if (!signal) return runTurnOffDevices(serials);
    if (signal.aborted) return [];
    let abort: () => void;
    const cancelled = new Promise<OVRDevice[]>((resolve) => {
      abort = () => resolve([]);
      signal.addEventListener("abort", abort);
    });
    try {
      return await Promise.race([runTurnOffDevices(serials, signal), cancelled]);
    } finally {
      signal.removeEventListener("abort", abort!);
    }
  });
  powerOffQueue = batch.then(
    () => undefined,
    () => undefined
  );
  return batch;
}

export async function turnOffLighthouseConsoleDeviceForUser(
  ovrDevice: OVRDevice,
  deviceName: string
): Promise<OVRDevice[]> {
  const dispatched = await turnOffLighthouseConsoleDevices([ovrDevice]);
  if (dispatched.length === 0) {
    showToast(`Could not turn off ${deviceName}`, {
      description:
        lighthouseConsoleStatus() === "SUCCESS"
          ? "Lighthouse console power-off command failed."
          : "Lighthouse console executable is not ready.",
      tone: "destructive",
      timeout: 6000,
    });
  }
  return dispatched;
}

function ensureSettingsSyncEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const path = appSettings().lighthouseConsolePath;
    if (lastCheckedPath !== path) {
      lastCheckedPath = path;
      untracked(() => {
        void setLighthouseConsolePath(path, false);
      });
    }
  });
}

export async function initLighthouseConsoleService(): Promise<void> {
  if (initialized) return;
  initialized = true;
  ensureSettingsSyncEffect();
  const path = appSettings().lighthouseConsolePath;
  lastCheckedPath = path;
  await setLighthouseConsolePath(path, false);
  activeEpoch.update((n) => n + 1);
}

export function resetLighthouseConsoleForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  lastCheckedPath = null;
  validationGeneration += 1;
  validatedPath = undefined;
  powerOffQueue = Promise.resolve();
  lighthouseConsoleStatus.set("UNKNOWN");
}
