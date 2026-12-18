import { parseTime } from "../../../utils/time-utils";
import { automationConfigs, onCoreEvent } from "../../foundation";
import { disableSleepMode, enableSleepMode } from "../sleep";

export function isTimeInWindow(
  start: [number, number],
  end: [number, number],
  now: [number, number] = [new Date().getHours(), new Date().getMinutes()]
): boolean {
  const startMinutes = start[0] * 60 + start[1];
  const endMinutes = end[0] * 60 + end[1];
  const nowMinutes = now[0] * 60 + now[1];
  if (startMinutes < endMinutes) {
    return nowMinutes >= startMinutes && nowMinutes <= endMinutes;
  }
  return nowMinutes <= endMinutes || nowMinutes >= startMinutes;
}

function matchesScheduledTime(timeStr: string | null, date: Date): boolean {
  if (!timeStr) return false;
  const parsed = parseTime(timeStr);
  if (!parsed) return false;
  return date.getHours() === parsed[0] && date.getMinutes() === parsed[1];
}

export function evaluateSleepModeEnableAtTime(now: Date = new Date()): boolean {
  const config = automationConfigs().SLEEP_MODE_ENABLE_AT_TIME;
  if (!config.enabled || !matchesScheduledTime(config.time, now)) return false;
  return enableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_ENABLE_AT_TIME",
  });
}

export function evaluateSleepModeDisableAtTime(now: Date = new Date()): boolean {
  const config = automationConfigs().SLEEP_MODE_DISABLE_AT_TIME;
  if (!config.enabled || !matchesScheduledTime(config.time, now)) return false;
  return disableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_DISABLE_AT_TIME",
  });
}

export function evaluateSleepModeForTime(now: Date = new Date()): {
  enabled: boolean;
  disabled: boolean;
} {
  const enabled = evaluateSleepModeEnableAtTime(now);
  const disabled = evaluateSleepModeDisableAtTime(now);
  return { enabled, disabled };
}

function resolveCronDate(payload: unknown): Date {
  if (payload instanceof Date) return payload;
  if (typeof payload === "number" && Number.isFinite(payload)) return new Date(payload);
  if (payload && typeof payload === "object" && "now" in payload) {
    const raw = (payload as { now: unknown }).now;
    if (raw instanceof Date) return raw;
    if (typeof raw === "number" && Number.isFinite(raw)) return new Date(raw);
    if (typeof raw === "string") {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return new Date();
}

export function initSleepModeForTimeAutomation(): () => void {
  const unsub = onCoreEvent("CronMinuteStartEvent", (payload) => {
    evaluateSleepModeForTime(resolveCronDate(payload));
  });
  return () => {
    unsub();
  };
}

export function resetSleepModeForTimeAutomationForTest(): void {
  // Stateless evaluator driven by automationConfigs and CronMinuteStartEvent.
}
