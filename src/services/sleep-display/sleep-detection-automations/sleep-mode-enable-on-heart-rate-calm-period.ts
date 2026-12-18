import { automationConfigs, onCoreEvent } from "../../foundation";
import { enableSleepMode, onSleepModeChange, sleepMode } from "../sleep";

const HEART_RATE_STALE_GAP_MS = 20_000;
const SLEEP_DISABLE_COOLDOWN_MS = 15 * 60 * 1000;
const RETRIGGER_COOLDOWN_MS = 5 * 60 * 1000;

let thresholdLastExceeded = 0;
let heartRateLastReceived = 0;
let sleepModeLastDisabled = 0;

export function pushHeartRateSample(bpm: number, nowMs: number = Date.now()): boolean {
  if (typeof bpm !== "number" || !Number.isFinite(bpm) || bpm <= 0) return false;

  const config = automationConfigs().SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD;
  const timeSinceLastReceived = nowMs - heartRateLastReceived;
  heartRateLastReceived = nowMs;

  if (bpm >= config.heartRateThreshold || timeSinceLastReceived > HEART_RATE_STALE_GAP_MS) {
    thresholdLastExceeded = nowMs;
    return false;
  }

  const timeSinceLastExceeded = nowMs - thresholdLastExceeded;
  const timeSinceLastSleepDisabled = nowMs - sleepModeLastDisabled;

  if (
    config.enabled &&
    timeSinceLastExceeded >= config.periodDuration &&
    timeSinceLastSleepDisabled > SLEEP_DISABLE_COOLDOWN_MS &&
    !sleepMode()
  ) {
    thresholdLastExceeded = nowMs + RETRIGGER_COOLDOWN_MS;
    return enableSleepMode({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD",
    });
  }
  return false;
}

function parseHeartRatePayload(payload: unknown): { bpm: number; nowMs?: number } | null {
  if (typeof payload === "number") return { bpm: payload };
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    const bpm =
      typeof record.bpm === "number"
        ? record.bpm
        : typeof record.heartRate === "number"
          ? record.heartRate
          : null;
    if (bpm === null) return null;
    const nowMs = typeof record.nowMs === "number" ? record.nowMs : undefined;
    return { bpm, nowMs };
  }
  return null;
}

export function initSleepModeEnableOnHeartRateCalmPeriodAutomation(): () => void {
  const unsubSleep = onSleepModeChange((transition) => {
    if (!transition.enabled) {
      sleepModeLastDisabled = transition.time;
    }
  });
  const onHeartRate = (payload: unknown) => {
    const parsed = parseHeartRatePayload(payload);
    if (!parsed) return;
    pushHeartRateSample(parsed.bpm, parsed.nowMs);
  };
  const unsubs = [
    unsubSleep,
    onCoreEvent("pulsoid-heart-rate-event", onHeartRate),
    onCoreEvent("heart_rate_update", onHeartRate),
  ];
  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export function resetSleepModeEnableOnHeartRateCalmPeriodAutomationForTest(): void {
  thresholdLastExceeded = 0;
  heartRateLastReceived = 0;
  sleepModeLastDisabled = 0;
}
