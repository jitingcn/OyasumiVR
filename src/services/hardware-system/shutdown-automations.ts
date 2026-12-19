import { computed, effect, platform, signal } from "nsh";
import { t } from "../../i18n";
import type {
  EventLogFailure,
  EventLogShutdownSequenceStartedReason,
  EventLogShutdownSequenceStepFailed,
  Output,
  OVRDevice,
  PowerDownWindowsMode,
  ShutdownAutomationsConfig,
  ShutdownSequenceStage,
} from "../../models";
import { deepEqual } from "../../utils/object-utils";
import { vrchatProcessActive, vrchatWorld } from "../social-integrations/vrchat-api/vrchat";
import {
  appSettings,
  automationConfigs,
  dismissToast,
  invokeCore,
  logEvent,
  onCoreEvent,
  onSleepModeChange,
  showToast,
  sleepMode,
} from "../foundation";
import {
  powerOffFailureForOvrDevices,
  resolveDeviceSelection,
  turnOffOvrDevices,
} from "./device-manager";
import { deviceNeedsIdentifier, setLighthousePowerState } from "./lighthouse";
import { onOpenvrStatusChange, openvrDevices, openvrStatus } from "./openvr";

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
let occupiedWorld: string | undefined;
let aloneSince = 0;
let lastAloneTriggerAt = 0;
let previousConfig: ShutdownAutomationsConfig | undefined;
let windowsSchedule: Promise<boolean> | undefined;
let windowsAbort: Promise<void> | undefined;
let triggerEffectRegistered = false;
let triggerInterval: number | undefined;
const triggerTracking = signal<"off" | "manual" | "auto">("off");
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

function trackTriggerState(): void {
  const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
  const prev = previousConfig;
  if (prev && prev !== cfg) {
    const masterChanged = prev.triggersEnabled !== cfg.triggersEnabled || prev.enabled !== cfg.enabled;
    if (
      masterChanged ||
      prev.triggerOnSleep !== cfg.triggerOnSleep ||
      prev.triggerOnSleepDuration !== cfg.triggerOnSleepDuration ||
      prev.triggerOnSleepActivationWindow !== cfg.triggerOnSleepActivationWindow ||
      !deepEqual(prev.triggerOnSleepActivationWindowStart, cfg.triggerOnSleepActivationWindowStart) ||
      !deepEqual(prev.triggerOnSleepActivationWindowEnd, cfg.triggerOnSleepActivationWindowEnd)
    ) {
      sleepModeLastSet = Date.now();
    }
    if (
      masterChanged ||
      prev.triggerWhenAlone !== cfg.triggerWhenAlone ||
      prev.triggerWhenAloneDuration !== cfg.triggerWhenAloneDuration ||
      prev.triggerWhenAloneOnlyWhenSleepModeActive !== cfg.triggerWhenAloneOnlyWhenSleepModeActive ||
      prev.triggerWhenAloneActivationWindow !== cfg.triggerWhenAloneActivationWindow ||
      !deepEqual(prev.triggerWhenAloneActivationWindowStart, cfg.triggerWhenAloneActivationWindowStart) ||
      !deepEqual(prev.triggerWhenAloneActivationWindowEnd, cfg.triggerWhenAloneActivationWindowEnd)
    ) {
      aloneSince = 0;
    }
  }
  previousConfig = cfg;
  const world = vrchatProcessActive() ? vrchatWorld() : null;
  if (!world?.loaded || world.players.length === 0) {
    occupiedWorld = undefined;
    aloneSince = 0;
    return;
  }
  const instanceId = world.instanceId ?? "";
  if (world.players.length > 1) {
    occupiedWorld = instanceId;
    aloneSince = 0;
  } else if (occupiedWorld !== instanceId) {
    occupiedWorld = undefined;
    aloneSince = 0;
  } else if (!aloneSince) {
    aloneSince = Date.now();
  }
}

export function setSleepModeLastSetForTest(timestamp: number): void {
  trackTriggerState();
  sleepModeLastSet = timestamp;
}

function waitOrCancel(ms: number, untilSteamvrStops = false): Promise<boolean> {
  if (cancelFlag) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    function finish(ok: boolean): void {
      clearTimeout(timer);
      unsubscribe?.();
      activeCancelResolvers.delete(onCancel);
      resolve(ok);
    }
    const onCancel = () => finish(false);
    const timer = setTimeout(() => finish(!cancelFlag), ms);
    const unsubscribe = untilSteamvrStops
      ? onOpenvrStatusChange((status) => {
          if (status === "INACTIVE") finish(true);
        })
      : undefined;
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

  const targets = selected.ovrDevices.filter((d) => d.canPowerOff && d.isConnected && d.serialNumber);
  const requested = new Set(targets.map((d) => d.serialNumber));
  const lighthouses = lhEnabled ? selected.lighthouseDevices.filter(
    (d) => (d.powerState === "on" || d.powerState === "booting") && !deviceNeedsIdentifier(d)
  ) : [];
  const deadline = Date.now() + stepTimings.deviceWaitMs;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const signal = controller.signal;
  const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
  const timer = setTimeout(stop, stepTimings.deviceWaitMs);
  activeCancelResolvers.add(stop);
  let lighthousesFailed = lighthouses.length > 0;
  const stillConnected = (d: OVRDevice) => d.isConnected && requested.has(d.serialNumber);
  try {
    for (const group of [
      targets.filter((d) => d.class === "Controller"),
      targets.filter((d) => d.class === "GenericTracker"),
      targets.filter((d) => d.class !== "Controller" && d.class !== "GenericTracker"),
    ]) {
      if (cancelFlag || signal.aborted || Date.now() >= deadline) break;
      if (group.length) await Promise.race([turnOffOvrDevices(group, signal), stopped]);
    }
    if (lighthouses.length && !cancelFlag && !signal.aborted && Date.now() < deadline) {
      const offState = appSettings().lighthousePowerOffState;
      const results = await Promise.all(lighthouses.map((device) =>
        setLighthousePowerState(device, offState, { signal, confirmTimeoutMs: deadline - Date.now() })
      ));
      lighthousesFailed = results.some((ok) => !ok);
    }
    while (!cancelFlag && !signal.aborted && Date.now() < deadline && openvrDevices().some(stillConnected)) {
      if (!(await waitOrCancel(Math.max(1, Math.min(stepTimings.devicePollMs, deadline - Date.now()))))) return false;
    }
  } finally {
    clearTimeout(timer);
    activeCancelResolvers.delete(stop);
    stop();
  }
  if (cancelFlag) return false;
  const failedOvrDevices = openvrDevices().filter(stillConnected);
  if (failedOvrDevices.length > 0 || lighthousesFailed) {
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
  const startTime = Date.now();
  const forceDeadline = startTime + stepTimings.steamvrForceKillDelayMs;
  const hardDeadline = startTime + stepTimings.steamvrQuitTimeoutMs;
  let forceKilled = false;
  if (!cancelFlag) void invokeCore("quit_steamvr", { kill: false }).catch(() => {});

  while (!cancelFlag && openvrStatus() !== "INACTIVE" && Date.now() < hardDeadline) {
    if (!forceKilled && Date.now() >= forceDeadline) {
      forceKilled = true;
      void invokeCore("quit_steamvr", { kill: true }).catch(() => {});
    }
    if (openvrStatus() === "INACTIVE") break;
    const nextDeadline = forceKilled ? hardDeadline : Math.min(forceDeadline, hardDeadline);
    if (!(await waitOrCancel(nextDeadline - Date.now(), true))) return false;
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
  if (cancelFlag) return false;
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
      const windows = platform.os === "windows";
      const dispatch = () => runPowerCommand(mode, () =>
        invokeCore(commandName, {
          message,
          timeout: windows ? timeoutSec : 0,
          forceCloseApps: true,
        })
      );
      if (windows) {
        windowsSchedule = dispatch();
        if (!(await windowsSchedule)) return false;
      }
      for (let remaining = timeoutSec; remaining > 0; remaining -= 1) {
        shutdownSequenceCountdown.set(remaining);
        if (!(await waitOrCancel(1000))) return false;
      }
      shutdownSequenceCountdown.set(0);
      if (!windows && !cancelFlag) await dispatch();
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

async function abortWindowsPower(schedule: Promise<boolean>, reason: "MANUAL"): Promise<void> {
  if (!(await schedule)) return;
  const output = await invokeCore<Output>("run_command", {
    command: "shutdown",
    args: ["/a"],
  }).catch(() => null);
  if (output?.status !== 0) {
    logStepFailed("ABORT", "UNKNOWN");
    showToast(t("comp.event-log-entry.type.shutdownSequenceStepFailed.title.ABORT_FAILED"), {
      id: "shutdown-abort-failed",
      tone: "destructive",
      timeout: null,
    });
    return;
  }
  dismissToast("shutdown-abort-failed");
  finishCancellation(reason);
}

export async function cancelShutdownSequence(reason: "MANUAL" = "MANUAL"): Promise<void> {
  if (!shutdownSequenceRunning() || cancelFlag) return;
  if (!windowsSchedule) {
    finishCancellation(reason);
    return;
  }
  windowsAbort ??= abortWindowsPower(windowsSchedule, reason).finally(() => {
    windowsAbort = undefined;
  });
  await windowsAbort;
}

function finishCancellation(reason: "MANUAL"): void {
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

  try {
    if (!(await runTurnOffDevicesStage(stepTimings))) return false;
    if (!(await runQuitSteamvrStage(stepTimings))) return false;
    const completed = await runPowerDownWindowsStage(stepTimings);
    if (windowsAbort) await windowsAbort;
    return completed && !cancelFlag;
  } finally {
    windowsSchedule = undefined;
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
  trackTriggerState();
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
  ];

  if (!triggerEffectRegistered) {
    triggerEffectRegistered = true;
    effect(() => {
      const mode = triggerTracking();
      if (mode === "off") return;
      trackTriggerState();
      const cfg = automationConfigs().SHUTDOWN_AUTOMATIONS;
      const shouldPoll =
        mode === "auto" && cfg.enabled && cfg.triggersEnabled &&
        ((cfg.triggerOnSleep && sleepMode()) || (cfg.triggerWhenAlone && aloneSince > 0));
      if (!shouldPoll) {
        clearInterval(triggerInterval);
        triggerInterval = undefined;
      } else if (triggerInterval === undefined) {
        triggerInterval = setInterval(() => evaluateShutdownTriggers(), 1000);
      }
    });
  }
  triggerTracking.set(options?.poll === false ? "manual" : "auto");
}

export function resetShutdownAutomationsForTest(): void {
  initialized = false;
  cancelFlag = false;
  timings = { ...DEFAULT_TIMINGS };
  triggerTracking.set("off");
  clearInterval(triggerInterval);
  triggerInterval = undefined;
  previousConfig = undefined;
  windowsSchedule = undefined;
  windowsAbort = undefined;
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
  occupiedWorld = undefined;
  aloneSince = 0;
  lastAloneTriggerAt = 0;
  shutdownSequenceRunning.set(false);
  shutdownSequenceStage.set("IDLE");
  shutdownSequenceReason.set(null);
  shutdownSequenceCountdown.set(null);
}
