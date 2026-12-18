import { signal } from "nsh";
import { t } from "../../i18n";
import type { NightmareDetectionAutomationsConfig } from "../../models/automations";
import type { NotificationSoundRef } from "../../models/notification-sounds.generated";
import {
  automationConfigs,
  disableSleepMode,
  onSleepModeChange,
  sleepMode,
} from "../foundation";
import { playSoundConfig, sendNotification } from "./notifications";
import {
  onPulsoidHeartRateSample,
  type PulsoidHeartRateSample,
} from "./pulsoid";

export const NIGHTMARE_DETECTION_NOTIFICATION_SOUND: NotificationSoundRef = "gentle_chime_long";

const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes

export interface NightmareDetectionOptions {
  cooldownMs?: number;
}

export const lastNightmareDetectedAt = signal<number | null>(null);

let aboveThresholdSince: number | null = null;
let lastTriggeredAt: number | null = null;
let configuredCooldownMs = DEFAULT_COOLDOWN_MS;
let unsubHeartRate: (() => void) | null = null;
let unsubSleepMode: (() => void) | null = null;

async function triggerNightmareActions(
  config: NightmareDetectionAutomationsConfig,
  timestamp: number
): Promise<void> {
  lastNightmareDetectedAt.set(timestamp);
  if (config.disableSleepMode || config.sound.enabled) {
    await sendNotification("OyasumiVR", t("nightmare-detection.notification"));
  }
  if (config.disableSleepMode) {
    disableSleepMode({
      type: "AUTOMATION",
      automation: "NIGHTMARE_DETECTION",
    });
  }
  await playSoundConfig(config.sound);
}

function evaluateHeartRateSample(sample: PulsoidHeartRateSample): void {
  if (!sleepMode()) {
    aboveThresholdSince = null;
    return;
  }

  const config = automationConfigs().NIGHTMARE_DETECTION;
  if (!config.disableSleepMode && !config.sound.enabled) {
    aboveThresholdSince = null;
    return;
  }

  if (sample.bpm < config.heartRateThreshold) {
    aboveThresholdSince = null;
    return;
  }

  if (aboveThresholdSince === null) {
    aboveThresholdSince = sample.timestamp;
  }

  const sustainedMs = sample.timestamp - aboveThresholdSince;
  if (sustainedMs < config.periodDuration) {
    return;
  }

  if (
    lastTriggeredAt !== null &&
    sample.timestamp - lastTriggeredAt < configuredCooldownMs
  ) {
    return;
  }

  lastTriggeredAt = sample.timestamp;
  aboveThresholdSince = null;
  void triggerNightmareActions(config, sample.timestamp);
}

export function initNightmareDetectionAutomation(
  options: NightmareDetectionOptions = {}
): void {
  configuredCooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;

  if (!unsubSleepMode) {
    unsubSleepMode = onSleepModeChange((transition) => {
      aboveThresholdSince = null;
      if (!transition.enabled) {
        // Keep cooldown intact across brief disable/re-enable, but reset elevated streak.
      }
    });
  }

  if (!unsubHeartRate) {
    unsubHeartRate = onPulsoidHeartRateSample(evaluateHeartRateSample);
  }
}

export function resetNightmareDetectionForTest(): void {
  unsubHeartRate?.();
  unsubHeartRate = null;
  unsubSleepMode?.();
  unsubSleepMode = null;
  aboveThresholdSince = null;
  lastTriggeredAt = null;
  configuredCooldownMs = DEFAULT_COOLDOWN_MS;
  lastNightmareDetectedAt.set(null);
}
