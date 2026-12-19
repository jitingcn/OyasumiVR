import { automationConfigs } from "../../foundation";
import { onPulsoidHeartRateSample } from "../../social-integrations/pulsoid";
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

export function initSleepModeEnableOnHeartRateCalmPeriodAutomation(): () => void {
  const unsubSleep = onSleepModeChange((transition) => {
    if (!transition.enabled) {
      sleepModeLastDisabled = transition.time;
    }
  });
  const unsubHeartRate = onPulsoidHeartRateSample((sample) => {
    pushHeartRateSample(sample.bpm, sample.timestamp);
  });
  return () => {
    unsubSleep();
    unsubHeartRate();
    resetCalmPeriod();
  };
}

function resetCalmPeriod(): void {
  thresholdLastExceeded = 0;
  heartRateLastReceived = 0;
  sleepModeLastDisabled = 0;
}

export function resetSleepModeEnableOnHeartRateCalmPeriodAutomationForTest(): void {
  resetCalmPeriod();
}
