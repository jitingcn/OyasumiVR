import { effect, signal } from "nsh";
import type { VRChatMicMuteStateOption } from "../../models/automations";
import type { EventLogChangedVRChatMicMuteState } from "../../models/event-log-entry";
import type { OSCBoolValue } from "../../models/osc-message";
import { sleep } from "../../utils/promise-utils";
import {
  automationConfigs,
  invokeCore,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
} from "../foundation";
import { onOscMessage, oscVrchatOscQueryAddress, sendOscInt } from "./osc";
import { vrchatProcessActive, type NativeHttpResponse } from "./vrchat-api";

const READ_ADDR = "/avatar/parameters/MuteSelf";
const WRITE_ADDR = "/input/Voice";

export interface VrchatMicMuteOptions {
  pulseDelayMs?: number;
  pollIntervalMs?: number;
}

export const vrchatMicMuted = signal<boolean | null>(null);

const activeSignal = signal(false);
let processEffectInstalled = false;
let unsubOsc: (() => void) | null = null;
let unsubSleep: (() => void) | null = null;
let unsubPrep: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let muteQueue: Promise<void> = Promise.resolve();
let pulseDelayMs = 150;

export async function fetchVrchatMutedState(): Promise<boolean> {
  if (vrchatMicMuted() !== null) return true;
  const oscqAddr = oscVrchatOscQueryAddress();
  if (!oscqAddr) return false;
  try {
    const response = await invokeCore<NativeHttpResponse>("http_request", {
      url: `http://${oscqAddr}${READ_ADDR}`,
      method: "GET",
      headers: [],
      body: null,
    });
    if (vrchatMicMuted() !== null) return true;
    if (response.status < 200 || response.status >= 300) return false;
    const data = JSON.parse(response.body) as { VALUE?: unknown[] };
    if (
      vrchatProcessActive() &&
      Array.isArray(data.VALUE) &&
      data.VALUE.length > 0 &&
      typeof data.VALUE[0] === "boolean"
    ) {
      vrchatMicMuted.set(data.VALUE[0]);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function toggleVrchatMicMute(ensureStateKnown = true): Promise<void> {
  if (ensureStateKnown && !(await fetchVrchatMutedState())) return;
  await sendOscInt(WRITE_ADDR, 0);
  if (pulseDelayMs > 0) await sleep(pulseDelayMs);
  await sendOscInt(WRITE_ADDR, 1);
  if (pulseDelayMs > 0) await sleep(pulseDelayMs);
  await sendOscInt(WRITE_ADDR, 0);
  if (pulseDelayMs > 0) await sleep(pulseDelayMs);
}

export function setVrchatMicMute(state: boolean): Promise<void> {
  const run = muteQueue.then(async () => {
    if (vrchatMicMuted() !== state) {
      if (vrchatMicMuted() !== null) {
        vrchatMicMuted.set(state);
      }
      await toggleVrchatMicMute(false);
    }
  });
  muteQueue = run.catch(() => undefined);
  return run;
}

async function applyMicMuteOption(
  option: VRChatMicMuteStateOption,
  reason: EventLogChangedVRChatMicMuteState["reason"]
): Promise<void> {
  if (option === "NONE" || !vrchatProcessActive()) return;
  const targetMuted = option === "MUTE";

  await fetchVrchatMutedState();
  if (!vrchatProcessActive()) return;

  if (vrchatMicMuted() === null) {
    logEvent({
      type: "changedVRChatMicMuteState",
      muted: targetMuted,
      reason,
      failure: "MUTE_STATE_UNKNOWN",
    });
    return;
  }

  if (vrchatMicMuted() === targetMuted) return;

  await setVrchatMicMute(targetMuted);
  logEvent({
    type: "changedVRChatMicMuteState",
    muted: targetMuted,
    reason,
  });
}

export function initVrchatMicMuteAutomation(options: VrchatMicMuteOptions = {}): void {
  pulseDelayMs = options.pulseDelayMs ?? 150;
  const pollMs = options.pollIntervalMs ?? 3000;
  activeSignal.set(true);

  if (!unsubOsc) {
    unsubOsc = onOscMessage((message) => {
      if (message.address === READ_ADDR || message.address === "/MuteSelf") {
        const first = message.values[0];
        if (first && first.kind === "bool" && vrchatProcessActive()) {
          vrchatMicMuted.set((first as OSCBoolValue).value);
        }
      }
    });
  }

  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => {
      const cfg = automationConfigs().VRCHAT_MIC_MUTE_AUTOMATIONS;
      if (!cfg.enabled) return;
      const option = transition.enabled ? cfg.onSleepModeEnable : cfg.onSleepModeDisable;
      void applyMicMuteOption(
        option,
        transition.enabled ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED"
      );
    });
  }

  if (!unsubPrep) {
    unsubPrep = onSleepPreparation(() => {
      const cfg = automationConfigs().VRCHAT_MIC_MUTE_AUTOMATIONS;
      if (!cfg.enabled) return;
      void applyMicMuteOption(cfg.onSleepPreparation, "SLEEP_PREPARATION");
    });
  }

  if (!processEffectInstalled) {
    processEffectInstalled = true;
    effect(() => {
      if (!activeSignal()) return;
      if (!vrchatProcessActive()) {
        queueMicrotask(() => {
          if (!vrchatProcessActive()) vrchatMicMuted.set(null);
        });
      }
    });
  }

  if (pollTimer === null && pollMs > 0) {
    pollTimer = setInterval(() => {
      if (vrchatMicMuted() === null && vrchatProcessActive()) {
        void fetchVrchatMutedState();
      }
    }, pollMs);
  }
}

export function resetVrchatMicMuteAutomationForTest(): void {
  activeSignal.set(false);
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  unsubOsc?.();
  unsubOsc = null;
  unsubSleep?.();
  unsubSleep = null;
  unsubPrep?.();
  unsubPrep = null;
  vrchatMicMuted.set(null);
  muteQueue = Promise.resolve();
  pulseDelayMs = 150;
}
