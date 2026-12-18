import { computed, signal } from "nsh";
import { t } from "../../i18n";
import type {
  EventLogFailure,
  EventLogShutdownSequenceStartedReason,
  EventLogShutdownSequenceStepFailed,
  OVRDevice,
  PowerDownWindowsMode,
  ShutdownSequenceStage,
} from "../../models";
import {
  appSettings,
  automationConfigs,
  invokeCore,
  logEvent,
  onCoreEvent,
  onSleepModeChange,
  sleepMode,
} from "../foundation";
import {
  powerOffFailureForOvrDevices,
  resolveDeviceSelection,
  turnOffOvrDevices,
} from "./device-manager";
import { deviceNeedsIdentifier, setLighthousePowerState } from "./lighthouse";
import { openvrDevices, openvrStatus } from "./openvr";

export interface ShutdownSequenceTimings {
  deviceWaitMs: number;
  devicePollMs: number;
  steamvrForceKillDelayMs: number;
  steamvrQuitTimeoutMs: number;
  postStageDelayMs: number;
  powerDownCountdownSec: number;
  delayedPowerCommandMs: number;
}

const DEFAULT_TIMINGS: ShutdownSequenceTimings = {
  deviceWaitMs: 10_000,
  devicePollMs: 250,
  steamvrForceKillDelayMs: 5_000,
  steamvrQuitTimeoutMs: 10_000,
  postStageDelayMs: 1_000,
  powerDownCountdownSec: 20,
  delayedPowerCommandMs: 500,
};

let timings: ShutdownSequenceTimings = { ...DEFAULT_TIMINGS };

export const shutdownSequenceRunning = signal<boolean>(false);
export const shutdownSequenceStage = signal<ShutdownSequenceStage>("IDLE");
export const shutdownSequenceReason = signal<EventLogShutdownSequenceStartedReason | null>(null);
export const shutdownSequenceCountdown = signal<number | null>(null);

export const shutdownSequenceStages = computed<ShutdownSequenceStage[]>(() => {
  const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
  const stages: ShutdownSequenceStage[] = [];
  const selected = resolveDeviceSelection(cfg.turnOffDevices);
  if (
    selected.knownDevices.length > 0 ||
    selected.ovrDevices.length > 0 ||
    (selected.lighthouseDevices.length > 0 && appSettings().lighthousePowerControl)
  ) {
    stages.push("TURNING_OFF_DEVICES");
  }
  if (cfg.quitSteamVR) {
    stages.push("QUITTING_STEAMVR");
  }
  if (cfg.powerDownWindows) {
    stages.push("POWERING_DOWN");
  }
  return stages;
});

export const canStartShutdownSequence = computed<boolean>(
  () => !shutdownSequenceRunning() && shutdownSequenceStages().length > 0
);

let cancelFlag = false;
let activeCancelResolvers = new Set<() => void>();
const cancelledListeners = new Set<() => void>();

let sleepModeLastSet = 0;
let triggeredThisSleep = false;
let isAlone = false;
let aloneSince = 0;
let lastAloneTriggerAt = 0;

let triggerInterval: ReturnType<typeof setInterval> | null = null;
let unsubscribers: Array<() => void> = [];
let initialized = false;

export function setShutdownSequenceTimingsForTest(
  overrides: Partial<ShutdownSequenceTimings>
): void {
  timings = { ...DEFAULT_TIMINGS, ...overrides };
}

export function onShutdownSequenceCancelled(listener: () => void): () => void {
  cancelledListeners.add(listener);
  return () => {
    cancelledListeners.delete(listener);
  };
}

export function isInShutdownActivationWindow(
  start: [number, number],
  end: [number, number],
  now?: [number, number]
): boolean {
  const current: [number, number] = now ?? [new Date().getHours(), new Date().getMinutes()];
  const startMinutes = start[0] * 60 + start[1];
  const endMinutes = end[0] * 60 + end[1];
  const nowMinutes = current[0] * 60 + current[1];
  if (startMinutes < endMinutes) {
    return nowMinutes >= startMinutes && nowMinutes <= endMinutes;
  }
  return nowMinutes <= endMinutes || nowMinutes >= startMinutes;
}

export function areAllTrackedDevicesOffOrCharging(): boolean {
  const tracked = openvrDevices().filter(
    (d) => d.class === "Controller" || d.class === "GenericTracker"
  );
  return tracked.every((d) => !d.isConnected || Boolean(d.isCharging));
}

export function updateShutdownAloneState(alone: boolean, timestamp = Date.now()): void {
  if (alone && !isAlone) {
    aloneSince = timestamp;
  }
  isAlone = alone;
}

export function setSleepModeLastSetForTest(timestamp: number): void {
  sleepModeLastSet = timestamp;
}

function waitOrCancel(ms: number): Promise<boolean> {
  if (cancelFlag) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const onCancel = () => {
      clearTimeout(timer);
      activeCancelResolvers.delete(onCancel);
      resolve(false);
    };
    const timer = setTimeout(() => {
      activeCancelResolvers.delete(onCancel);
      resolve(!cancelFlag);
    }, ms);
    activeCancelResolvers.add(onCancel);
  });
}

function logStepFailed(
  step: EventLogShutdownSequenceStepFailed["step"],
  failure: EventLogFailure
): void {
  logEvent({
    type: "shutdownSequenceStepFailed",
    step,
    failure,
  });
}

async function runTurnOffDevicesStage(stepTimings: ShutdownSequenceTimings): Promise<boolean> {
  if (cancelFlag) return false;
  const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
  const selected = resolveDeviceSelection(cfg.turnOffDevices);
  const lhEnabled = appSettings().lighthousePowerControl;

  if (
    selected.ovrDevices.length === 0 &&
    (selected.lighthouseDevices.length === 0 || !lhEnabled)
  ) {
    return true;
  }

  shutdownSequenceStage.set("TURNING_OFF_DEVICES");

  const controllers = selected.ovrDevices.filter(
    (d) => d.class === "Controller" && Boolean(d.canPowerOff) && d.isConnected
  );
  const trackers = selected.ovrDevices.filter(
    (d) => d.class === "GenericTracker" && Boolean(d.canPowerOff) && d.isConnected
  );
  const otherOvr = selected.ovrDevices.filter(
    (d) =>
      d.class !== "Controller" &&
      d.class !== "GenericTracker" &&
      Boolean(d.canPowerOff) &&
      d.isConnected
  );
  const allRequestedOvr: OVRDevice[] = [...controllers, ...trackers, ...otherOvr];
  const dispatchedSerials = new Set<string>();

  if (controllers.length > 0) {
    if (cancelFlag) return false;
    const dispatched = await turnOffOvrDevices(controllers);
    for (const d of dispatched) {
      if (d.serialNumber) dispatchedSerials.add(d.serialNumber);
    }
  }

  if (trackers.length > 0) {
    if (cancelFlag) return false;
    const dispatched = await turnOffOvrDevices(trackers);
    for (const d of dispatched) {
      if (d.serialNumber) dispatchedSerials.add(d.serialNumber);
    }
  }

  if (otherOvr.length > 0) {
    if (cancelFlag) return false;
    const dispatched = await turnOffOvrDevices(otherOvr);
    for (const d of dispatched) {
      if (d.serialNumber) dispatchedSerials.add(d.serialNumber);
    }
  }

  let failedOvrDevices: OVRDevice[] = [];
  if (allRequestedOvr.length > 0) {
    const deadline = Date.now() + stepTimings.deviceWaitMs;
    while (!cancelFlag && Date.now() < deadline) {
      const live = openvrDevices().filter(
        (d) =>
          Boolean(d.serialNumber) &&
          allRequestedOvr.some((req) => req.serialNumber === d.serialNumber)
      );
      if (live.every((d) => !d.isTurningOff && !d.isConnected)) {
        break;
      }
      if (!(await waitOrCancel(Math.min(stepTimings.devicePollMs, Math.max(1, deadline - Date.now()))))) {
        return false;
      }
    }
    if (cancelFlag) return false;
    const liveAll = openvrDevices();
    failedOvrDevices = allRequestedOvr.filter((req) => {
      const live = liveAll.find((d) => d.serialNumber === req.serialNumber);
      if (!live) return false;
      // Treat still-connected devices that were never dispatched or never turned off as failed.
      return live.isConnected && !dispatchedSerials.has(req.serialNumber ?? "");
    });
  }

  let lighthousesFailed = false;
  if (selected.lighthouseDevices.length > 0 && lhEnabled) {
    if (cancelFlag) return false;
    const offState = appSettings().lighthousePowerOffState;
    const eligibleLighthouses = selected.lighthouseDevices.filter(
      (d) => (d.powerState === "on" || d.powerState === "booting") && !deviceNeedsIdentifier(d)
    );
    if (eligibleLighthouses.length > 0) {
      const results = await Promise.all(
        eligibleLighthouses.map((device) => setLighthousePowerState(device, offState))
      );
      if (cancelFlag) return false;
      lighthousesFailed = results.some((ok) => !ok);
    }
  }

  if (!cancelFlag && (failedOvrDevices.length > 0 || lighthousesFailed)) {
    let failure: EventLogFailure = "UNKNOWN";
    if (failedOvrDevices.length === 0) {
      failure = "BASE_STATION_NO_RESPONSE";
    } else if (!lighthousesFailed) {
      failure = powerOffFailureForOvrDevices(failedOvrDevices);
    }
    logStepFailed("TURNING_OFF_DEVICES", failure);
  }

  return await waitOrCancel(stepTimings.postStageDelayMs);
}

async function runQuitSteamvrStage(stepTimings: ShutdownSequenceTimings): Promise<boolean> {
  if (cancelFlag) return false;
  const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
  if (!cfg.quitSteamVR) return true;

  shutdownSequenceStage.set("QUITTING_STEAMVR");
  await invokeCore("quit_steamvr", { kill: false }).catch(() => {});

  const startTime = Date.now();
  const forceDeadline = startTime + stepTimings.steamvrForceKillDelayMs;
  const hardDeadline = startTime + stepTimings.steamvrQuitTimeoutMs;
  let forceKilled = false;

  while (!cancelFlag && openvrStatus() !== "INACTIVE" && Date.now() < hardDeadline) {
    if (!forceKilled && Date.now() >= forceDeadline) {
      forceKilled = true;
      await invokeCore("quit_steamvr", { kill: true }).catch(() => {});
    }
    if (!(await waitOrCancel(Math.min(50, Math.max(1, hardDeadline - Date.now()))))) {
      return false;
    }
  }

  if (!cancelFlag && openvrStatus() !== "INACTIVE") {
    logStepFailed("QUITTING_STEAMVR", "UNKNOWN");
  }

  return await waitOrCancel(stepTimings.postStageDelayMs);
}

async function runPowerCommand(
  mode: PowerDownWindowsMode,
  invoke: () => Promise<unknown>
): Promise<boolean> {
  try {
    await invoke();
    return true;
  } catch {
    logStepFailed(mode, "UNKNOWN");
    return false;
  }
}

async function runPowerDownWindowsStage(stepTimings: ShutdownSequenceTimings): Promise<boolean> {
  if (cancelFlag) return false;
  const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
  if (!cfg.powerDownWindows) return true;

  shutdownSequenceStage.set("POWERING_DOWN");
  const mode = cfg.powerDownWindowsMode;

  switch (mode) {
    case "SHUTDOWN":
    case "REBOOT": {
      const messageKey =
        mode === "SHUTDOWN"
          ? "shutdown-automations.sequence.powerDownWindows.shutdownMessage"
          : "shutdown-automations.sequence.powerDownWindows.rebootMessage";
      const message = t(messageKey);
      const commandName = mode === "SHUTDOWN" ? "windows_shutdown" : "windows_reboot";
      const timeoutSec = stepTimings.powerDownCountdownSec;
      const ok = await runPowerCommand(mode, () =>
        invokeCore(commandName, {
          message,
          timeout: timeoutSec,
          forceCloseApps: true,
        })
      );
      if (ok && timeoutSec > 0) {
        shutdownSequenceCountdown.set(timeoutSec);
        for (let remaining = timeoutSec; remaining > 0; remaining -= 1) {
          shutdownSequenceCountdown.set(remaining);
          if (!(await waitOrCancel(1000))) {
            return false;
          }
        }
        shutdownSequenceCountdown.set(0);
      }
      return !cancelFlag;
    }
    case "SLEEP": {
      if (!(await waitOrCancel(stepTimings.delayedPowerCommandMs))) return false;
      await runPowerCommand("SLEEP", () => invokeCore("windows_sleep"));
      return true;
    }
    case "HIBERNATE": {
      if (!(await waitOrCancel(stepTimings.delayedPowerCommandMs))) return false;
      await runPowerCommand("HIBERNATE", () => invokeCore("windows_hibernate"));
      return true;
    }
    case "LOGOUT": {
      if (!(await waitOrCancel(stepTimings.delayedPowerCommandMs))) return false;
      await runPowerCommand("LOGOUT", () => invokeCore("windows_logout"));
      return true;
    }
  }
}

export async function cancelShutdownSequence(reason: "MANUAL" = "MANUAL"): Promise<void> {
  if (!shutdownSequenceRunning() || cancelFlag) return;
  cancelFlag = true;
  shutdownSequenceCountdown.set(null);

  for (const resolver of Array.from(activeCancelResolvers)) {
    resolver();
  }
  activeCancelResolvers.clear();

  for (const listener of Array.from(cancelledListeners)) {
    try {
      listener();
    } catch (err) {
      console.error("[ShutdownAutomations] cancel listener failed:", err);
    }
  }

  logEvent({
    type: "shutdownSequenceCancelled",
    reason,
  });

  await invokeCore("run_command", {
    command: "shutdown",
    args: ["/a"],
  }).catch(() => {});
}

export async function runShutdownSequence(
  reason: EventLogShutdownSequenceStartedReason = "MANUAL",
  timingOverrides?: Partial<ShutdownSequenceTimings>
): Promise<boolean> {
  const stages = shutdownSequenceStages();
  if (shutdownSequenceRunning() || stages.length === 0) return false;

  const stepTimings: ShutdownSequenceTimings = { ...timings, ...timingOverrides };
  cancelFlag = false;
  shutdownSequenceRunning.set(true);
  shutdownSequenceReason.set(reason);
  shutdownSequenceCountdown.set(null);

  logEvent({
    type: "shutdownSequenceStarted",
    reason,
    stages: [...stages],
  });

  let completed = false;
  try {
    if (!(await runTurnOffDevicesStage(stepTimings))) return false;
    if (!(await runQuitSteamvrStage(stepTimings))) return false;
    if (!(await runPowerDownWindowsStage(stepTimings))) return false;
    completed = !cancelFlag;
    return completed;
  } finally {
    shutdownSequenceStage.set("IDLE");
    shutdownSequenceRunning.set(false);
    shutdownSequenceReason.set(null);
    shutdownSequenceCountdown.set(null);
    cancelFlag = false;
    activeCancelResolvers.clear();
  }
}

export function evaluateShutdownTriggers(nowDate = new Date()): void {
  if (shutdownSequenceRunning() || shutdownSequenceStage() !== "IDLE") return;
  const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
  if (!cfg.enabled || !cfg.triggersEnabled) return;

  const nowMs = nowDate.getTime();
  const nowHm: [number, number] = [nowDate.getHours(), nowDate.getMinutes()];

  if (
    cfg.triggerOnSleep &&
    sleepMode() &&
    !triggeredThisSleep &&
    sleepModeLastSet > 0 &&
    nowMs - sleepModeLastSet >= cfg.triggerOnSleepDuration &&
    (!cfg.triggerOnSleepActivationWindow ||
      isInShutdownActivationWindow(
        cfg.triggerOnSleepActivationWindowStart,
        cfg.triggerOnSleepActivationWindowEnd,
        nowHm
      ))
  ) {
    triggeredThisSleep = true;
    void runShutdownSequence("SLEEP_TRIGGER");
    return;
  }

  if (
    cfg.triggerWhenAlone &&
    isAlone &&
    aloneSince > 0 &&
    nowMs - aloneSince >= cfg.triggerWhenAloneDuration &&
    (!cfg.triggerWhenAloneOnlyWhenSleepModeActive || sleepMode()) &&
    (!cfg.triggerWhenAloneActivationWindow ||
      isInShutdownActivationWindow(
        cfg.triggerWhenAloneActivationWindowStart,
        cfg.triggerWhenAloneActivationWindowEnd,
        nowHm
      )) &&
    nowMs - lastAloneTriggerAt >= 300_000
  ) {
    lastAloneTriggerAt = nowMs;
    void runShutdownSequence("VRC_ALONE_TRIGGER");
  }
}

export function initShutdownAutomationsService(options?: { poll?: boolean }): void {
  if (initialized) return;
  initialized = true;
  sleepModeLastSet = Date.now();
  triggeredThisSleep = false;

  unsubscribers = [
    onSleepModeChange((transition) => {
      if (!transition.enabled) {
        triggeredThisSleep = false;
      }
      sleepModeLastSet = transition.time;
    }),
    onCoreEvent("startShutdownSequence", () => {
      void runShutdownSequence("MANUAL");
    }),
    onCoreEvent("vrchat-process-active-event", (payload) => {
      if (payload === false) {
        isAlone = false;
      }
    }),
  ];

  if (options?.poll !== false) {
    triggerInterval = setInterval(() => {
      evaluateShutdownTriggers();
    }, 1000);
  }
}

export function resetShutdownAutomationsForTest(): void {
  initialized = false;
  cancelFlag = false;
  timings = { ...DEFAULT_TIMINGS };
  if (triggerInterval !== null) {
    clearInterval(triggerInterval);
    triggerInterval = null;
  }
  for (const resolver of Array.from(activeCancelResolvers)) {
    resolver();
  }
  activeCancelResolvers.clear();
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  cancelledListeners.clear();
  sleepModeLastSet = 0;
  triggeredThisSleep = false;
  isAlone = false;
  aloneSince = 0;
  lastAloneTriggerAt = 0;
  shutdownSequenceRunning.set(false);
  shutdownSequenceStage.set("IDLE");
  shutdownSequenceReason.set(null);
  shutdownSequenceCountdown.set(null);
}
