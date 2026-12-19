import { effect, signal, untracked } from "nsh";
import type { OpenVRStatus } from "../../models";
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
let graceTimer: ReturnType<typeof setTimeout> | null = null;
let ignoreNextSteamvrStop = false;
let activeToastId: string | null = null;
let lastEnabled = false;
let unsubscribers: Array<() => void> = [];
let initialized = false;
let effectRegistered = false;
const activeEpoch = signal(0);

function finishPendingQuit(): void {
  if (
    graceTimer !== null ||
    !quitWithSteamvrPending() ||
    !appSettings().quitWithSteamVR ||
    shutdownSequenceStage() !== "IDLE" ||
    openvrStatus() !== "INACTIVE"
  ) return;
  cancelPendingQuitWithSteamvr();
  requestQuit();
}

export function cancelPendingQuitWithSteamvr(message?: string): void {
  const wasPending = quitWithSteamvrPending();
  if (!wasPending && !message) return;
  quitWithSteamvrPending.set(false);
  if (graceTimer !== null) {
    clearTimeout(graceTimer);
    graceTimer = null;
  }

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

function scheduleQuit(): void {
  if (!appSettings().quitWithSteamVR || quitWithSteamvrPending()) return;
  quitWithSteamvrPending.set(true);

  if (gracePeriodMs > 0) {
    activeToastId = showToast("SteamVR stopped", {
      description: "OyasumiVR will quit shortly.",
      tone: "warning",
      timeout: gracePeriodMs,
    });
    graceTimer = setTimeout(() => {
      graceTimer = null;
      finishPendingQuit();
    }, gracePeriodMs);
  } else {
    finishPendingQuit();
  }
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

  scheduleQuit();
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
    const stopped = openvrStatus() === "INACTIVE";
    untracked(() => {
      if (lastEnabled && !enabled) {
        queueMicrotask(() => cancelPendingQuitWithSteamvr());
      }
      lastEnabled = enabled;
      if (stage === "IDLE" && stopped && quitWithSteamvrPending()) {
        queueMicrotask(finishPendingQuit);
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
  ignoreNextSteamvrStop = false;
  lastEnabled = false;
  cancelPendingQuitWithSteamvr();
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
}
