import type { EventLogFailure } from "../../models/event-log-entry";
import type { VRChatLimitedUserGroup } from "../../models/vrchat";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
} from "../foundation";
import { listUserGroups, representGroup, vrchatFailure, vrchatGroups } from "./vrchat-api";

export interface GroupAutomationInitOptions {
  debounceMs?: number;
}

let unsubSleep: (() => void) | null = null;
let unsubPrep: (() => void) | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let configuredDebounceMs = 3000;

async function findGroup(
  predicate: (group: VRChatLimitedUserGroup) => boolean | undefined
): Promise<VRChatLimitedUserGroup | undefined> {
  const cached = vrchatGroups().find(predicate);
  if (cached) return cached;
  const fresh = await listUserGroups(true).catch(() => []);
  return fresh.find(predicate);
}

async function applyGroupChange(
  settingValue: string | "DONT_CHANGE" | "CLEAR_GROUP",
  reason: "SLEEP_MODE_ENABLED" | "SLEEP_MODE_DISABLED" | "SLEEP_PREPARATION"
): Promise<void> {
  if (settingValue === "DONT_CHANGE") return;
  const groupId = settingValue === "CLEAR_GROUP" ? null : settingValue || null;

  let group: VRChatLimitedUserGroup | undefined;
  let failure: EventLogFailure | undefined;

  try {
    if (groupId) {
      await representGroup(groupId, true);
      group = await findGroup((g) => g.groupId === groupId).catch(() => undefined);
    } else {
      group = await findGroup((g) => g.isRepresenting);
      if (!group) return;
      await representGroup(group.groupId, false);
    }
  } catch (err) {
    failure = vrchatFailure(err, groupId ? "VRCHAT_NOT_GROUP_MEMBER" : undefined);
    if (!failure) return;
    if (groupId) {
      group = await findGroup((g) => g.groupId === groupId).catch(() => undefined);
    }
  }

  const resolvedId = groupId ?? group?.groupId ?? "";
  logEvent({
    type: "vrchatGroupChanged",
    groupId: resolvedId,
    groupName: group?.name || resolvedId,
    isClearing: !groupId,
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
    const config = automationConfigs().VRCHAT_GROUP_AUTOMATIONS;
    if (!config.enabled) return;
    const target = enabled
      ? config.representGroupIdOnSleepModeEnable
      : config.representGroupIdOnSleepModeDisable;
    void applyGroupChange(target, enabled ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED");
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
  const config = automationConfigs().VRCHAT_GROUP_AUTOMATIONS;
  if (!config.enabled) return;
  void applyGroupChange(config.representGroupIdOnSleepPreparation, "SLEEP_PREPARATION");
}

export function initVrchatGroupAutomations(options: GroupAutomationInitOptions = {}): void {
  configuredDebounceMs = options.debounceMs ?? 3000;
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => handleSleepModeTransition(transition.enabled));
  }
  if (!unsubPrep) {
    unsubPrep = onSleepPreparation(handleSleepPreparation);
  }
}

export function resetVrchatGroupAutomationsForTest(): void {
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
