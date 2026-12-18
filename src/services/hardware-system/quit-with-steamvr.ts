import { effect, signal, untracked } from "nsh";
import type { OpenVRStatus } from "../../models";
import { sleep } from "../../utils/promise-utils";
import { appSettings, dismissToast, showToast } from "../foundation";
import { onOpenvrStatusChange, openvrStatus } from "./openvr";
import {
  onShutdownSequenceCancelled,
  shutdownSequenceStage,
} from "./shutdown-automations";
import { requestQuit } from "./system-tray";

const DEFAULT_QUIT_GRACE_PERIOD_MS = 10_000;

export const quitWithSteamvrPending = signal<boolean>(false);

let gracePeriodMs = DEFAULT_QUIT_GRACE_PERIOD_MS;
let generation = 0;
let ignoreNextSteamvrStop = false;
let activeToastId: string | null = null;
let lastEnabled = false;
let unsubscribers: Array<() => void> = [];
let initialized = false;
let effectRegistered = false;
const activeEpoch = signal(0);

function isCurrent(runGeneration: number): boolean {
  return (
    quitWithSteamvrPending() &&
    appSettings().quitWithSteamVR &&
    generation === runGeneration
  );
}

export function cancelPendingQuitWithSteamvr(message?: string): void {
  const wasPending = quitWithSteamvrPending();
  if (!wasPending && !message) return;
  quitWithSteamvrPending.set(false);
  generation += 1;

  if (activeToastId !== null) {
    dismissToast(activeToastId);
    activeToastId = null;
  }

  if (message) {
    showToast("Quit with SteamVR cancelled", {
      description: message,
      tone: "success",
      timeout: 3000,
    });
  }
}

async function scheduleQuit(): Promise<void> {
  if (!appSettings().quitWithSteamVR) return;
  const runGeneration = ++generation;
  quitWithSteamvrPending.set(true);

  if (activeToastId !== null) {
    dismissToast(activeToastId);
    activeToastId = null;
  }

  if (gracePeriodMs > 0) {
    activeToastId = showToast("SteamVR stopped", {
      description: "OyasumiVR will quit shortly.",
      tone: "warning",
      timeout: gracePeriodMs,
    });
    await sleep(gracePeriodMs);
  }
  if (!isCurrent(runGeneration)) return;

  while (isCurrent(runGeneration)) {
    if (shutdownSequenceStage() === "IDLE" && openvrStatus() === "INACTIVE") {
      break;
    }
    await sleep(50);
  }
  if (!isCurrent(runGeneration)) return;

  if (activeToastId !== null) {
    dismissToast(activeToastId);
    activeToastId = null;
  }
  quitWithSteamvrPending.set(false);
  requestQuit();
}

function handleOpenvrStatusTransition(current: OpenVRStatus, previous: OpenVRStatus): void {
  if (current === "INITIALIZED") {
    if (quitWithSteamvrPending()) {
      cancelPendingQuitWithSteamvr("SteamVR restarted.");
    }
    return;
  }
  if (previous === "INACTIVE" || current !== "INACTIVE") return;

  const suppress = ignoreNextSteamvrStop;
  ignoreNextSteamvrStop = false;
  if (previous !== "INITIALIZED" || suppress) return;

  void scheduleQuit();
}

function handleShutdownSequenceCancelled(): void {
  const suppressStop =
    appSettings().quitWithSteamVR &&
    shutdownSequenceStage() === "QUITTING_STEAMVR" &&
    openvrStatus() !== "INACTIVE";
  if (suppressStop) {
    ignoreNextSteamvrStop = true;
  }
  if (quitWithSteamvrPending() || suppressStop) {
    cancelPendingQuitWithSteamvr("Shutdown sequence was cancelled.");
  }
}

function ensureSettingsEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const enabled = appSettings().quitWithSteamVR;
    const stage = shutdownSequenceStage();
    untracked(() => {
      if (lastEnabled && !enabled) {
        queueMicrotask(() => cancelPendingQuitWithSteamvr());
      }
      lastEnabled = enabled;
      if (stage !== "IDLE") {
        ignoreNextSteamvrStop = false;
      }
    });
  });
}

export function initQuitWithSteamvrService(options?: { gracePeriodMs?: number }): void {
  if (initialized) return;
  initialized = true;
  gracePeriodMs = options?.gracePeriodMs ?? DEFAULT_QUIT_GRACE_PERIOD_MS;
  lastEnabled = appSettings().quitWithSteamVR;
  ensureSettingsEffect();

  unsubscribers = [
    onOpenvrStatusChange((next, prev) => handleOpenvrStatusTransition(next, prev)),
    onShutdownSequenceCancelled(() => handleShutdownSequenceCancelled()),
  ];

  activeEpoch.update((n) => n + 1);
}

export function resetQuitWithSteamvrForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  gracePeriodMs = DEFAULT_QUIT_GRACE_PERIOD_MS;
  generation += 1;
  ignoreNextSteamvrStop = false;
  lastEnabled = false;
  if (activeToastId !== null) {
    dismissToast(activeToastId);
    activeToastId = null;
  }
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  quitWithSteamvrPending.set(false);
}
