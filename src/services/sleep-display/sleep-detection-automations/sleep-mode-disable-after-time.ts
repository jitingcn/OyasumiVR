import { automationConfigs } from "../../foundation";
import { disableSleepMode, onSleepModeChange, sleepMode, sleepModeEnabledAt } from "../sleep";

let trackedEnabledAt: number | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;

export function parseDurationMs(duration: string | null): number {
  if (!duration) return -1;
  const parts = duration.split(":").map((v) => parseInt(v, 10));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n) || n < 0)) return -1;
  return parts[0] * 60 * 60 * 1000 + parts[1] * 60 * 1000;
}

export function evaluateSleepModeDisableAfterTime(nowMs: number = Date.now()): boolean {
  const config = automationConfigs().SLEEP_MODE_DISABLE_AFTER_TIME;
  if (!config.enabled || !config.duration) return false;
  const threshold = parseDurationMs(config.duration);
  if (threshold <= 0) return false;
  if (!sleepMode()) return false;
  const enabledAt = trackedEnabledAt ?? sleepModeEnabledAt();
  if (enabledAt === null || enabledAt <= 0) return false;
  if (nowMs - enabledAt >= threshold) {
    trackedEnabledAt = null;
    return disableSleepMode({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_DISABLE_AFTER_TIME",
    });
  }
  return false;
}

export function setSleepModeEnabledAtForDisableAfterTime(timestampMs: number | null): void {
  trackedEnabledAt = timestampMs;
}

export function initSleepModeDisableAfterTimeAutomation(options?: {
  tickIntervalMs?: number;
}): () => void {
  trackedEnabledAt = sleepMode() ? (sleepModeEnabledAt() ?? Date.now()) : null;
  const unsubSleep = onSleepModeChange((transition) => {
    trackedEnabledAt = transition.enabled ? transition.time : null;
  });
  const intervalMs = options?.tickIntervalMs ?? 1000;
  if (tickTimer !== null) clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    evaluateSleepModeDisableAfterTime();
  }, intervalMs);

  return () => {
    unsubSleep();
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  };
}

export function resetSleepModeDisableAfterTimeAutomationForTest(): void {
  if (tickTimer !== null) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
  trackedEnabledAt = null;
}
