import type { EventLogFailure, EventLogVRChatAvatarChanged } from "../../models/event-log-entry";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
} from "../foundation";
import { selectAvatar, vrchatFailure } from "./vrchat-api";

export interface AvatarAutomationInitOptions {
  debounceMs?: number;
}

let unsubSleep: (() => void) | null = null;
let unsubPrep: (() => void) | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let configuredDebounceMs = 3000;

async function applyAvatarChange(
  avatar: { id: string; name: string },
  reason: EventLogVRChatAvatarChanged["reason"]
): Promise<void> {
  let failure: EventLogFailure | undefined;
  try {
    await selectAvatar(avatar.id);
  } catch (err) {
    failure = vrchatFailure(err, "VRCHAT_AVATAR_UNAVAILABLE");
    if (!failure) return;
  }
  logEvent({
    type: "vrchatAvatarChanged",
    avatarName: avatar.name,
    reason,
    failure,
  });
}

function handleSleepModeTransition(enabled: boolean): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const run = () => {
    const config = automationConfigs().VRCHAT_AVATAR_AUTOMATIONS;
    if (!config.enabled) return;
    if (enabled && config.onSleepEnable) {
      void applyAvatarChange(config.onSleepEnable, "SLEEP_MODE_ENABLED");
    } else if (!enabled && config.onSleepDisable) {
      void applyAvatarChange(config.onSleepDisable, "SLEEP_MODE_DISABLED");
    }
  };
  if (configuredDebounceMs <= 0) {
    run();
  } else {
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      run();
    }, configuredDebounceMs);
  }
}

function handleSleepPreparation(): void {
  const config = automationConfigs().VRCHAT_AVATAR_AUTOMATIONS;
  if (!config.enabled || !config.onSleepPreparation) return;
  void applyAvatarChange(config.onSleepPreparation, "SLEEP_PREPARATION");
}

export function initVrchatAvatarAutomations(options: AvatarAutomationInitOptions = {}): void {
  configuredDebounceMs = options.debounceMs ?? 3000;
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => handleSleepModeTransition(transition.enabled));
  }
  if (!unsubPrep) {
    unsubPrep = onSleepPreparation(handleSleepPreparation);
  }
}

export function resetVrchatAvatarAutomationsForTest(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  unsubSleep?.();
  unsubSleep = null;
  unsubPrep?.();
  unsubPrep = null;
  configuredDebounceMs = 3000;
}
