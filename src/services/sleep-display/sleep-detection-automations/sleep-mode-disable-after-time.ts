import { computed, effect, signal } from "nsh";
import { automationConfigs } from "../../foundation";
import { disableSleepMode, sleepModeEnabledAt } from "../sleep";

const active = signal(false);
let effectInstalled = false;

export function parseDurationMs(duration: string | null): number {
  if (!duration) return -1;
  const parts = duration.split(":").map((v) => parseInt(v, 10));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n) || n < 0)) return -1;
  return parts[0] * 60 * 60 * 1000 + parts[1] * 60 * 1000;
}

const deadline = computed(() => {
  const enabledAt = sleepModeEnabledAt();
  if (enabledAt === null) return null;
  const config = automationConfigs().SLEEP_MODE_DISABLE_AFTER_TIME;
  const duration = config.enabled ? parseDurationMs(config.duration) : -1;
  return duration > 0 ? enabledAt + duration : null;
});

export function evaluateSleepModeDisableAfterTime(nowMs: number = Date.now()): boolean {
  const due = deadline();
  if (due === null || nowMs < due) return false;
  return disableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_DISABLE_AFTER_TIME",
  });
}

export function setSleepModeEnabledAtForDisableAfterTime(timestampMs: number | null): void {
  sleepModeEnabledAt.set(timestampMs);
}

export function initSleepModeDisableAfterTimeAutomation(): () => void {
  active.set(true);
  if (!effectInstalled) {
    effectInstalled = true;
    effect(() => {
      if (!active()) return;
      const due = deadline();
      if (due === null) return;
      const fire = () => {
        if (!active() || deadline() !== due) return;
        const remaining = due - Date.now();
        if (remaining > 0) timer = setTimeout(fire, remaining);
        else evaluateSleepModeDisableAfterTime();
      };
      let timer = setTimeout(fire, Math.max(0, due - Date.now()));
      return () => clearTimeout(timer);
    });
  }
  return () => active.set(false);
}

export function resetSleepModeDisableAfterTimeAutomationForTest(): void {
  active.set(false);
}
