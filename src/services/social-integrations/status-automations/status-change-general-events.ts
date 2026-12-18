import { t } from "../../../i18n";
import type {
  EventLogFailure,
  EventLogStatusChangedOnGeneralEvent,
} from "../../../models/event-log-entry";
import { UserStatus } from "../../../models/vrchat";
import {
  automationConfigs,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
} from "../../foundation";
import { isNotificationTypeEnabled, sendNotification } from "../notifications";
import { setStatus, vrchatFailure, vrchatUser } from "../vrchat-api";

export interface GeneralStatusAutomationOptions {
  debounceMs?: number;
}

let unsubSleep: (() => void) | null = null;
let unsubPrep: (() => void) | null = null;
let sleepTimer: ReturnType<typeof setTimeout> | null = null;
let configuredDebounceMs = 3000;

async function applyGeneralStatusChange(
  status: UserStatus | null,
  statusMessage: string | null,
  reason: EventLogStatusChangedOnGeneralEvent["reason"]
): Promise<boolean> {
  if (status === null && statusMessage === null) return false;
  const user = vrchatUser();
  if (!user || user.status === UserStatus.Offline) return false;

  const oldStatus = user.status;
  const oldStatusMessage = user.statusDescription;

  let failure: EventLogFailure | undefined;
  const success = await setStatus(status, statusMessage).catch((err) => {
    failure = vrchatFailure(err);
    return false;
  });
  if (!success && !failure) return false;

  if (success && isNotificationTypeEnabled("AUTO_UPDATED_VRC_STATUS")) {
    const label = `${statusMessage ?? oldStatusMessage} (${status ?? oldStatus})`.trim();
    await sendNotification(
      "OyasumiVR",
      t("notifications.vrcStatusChanged.content", { newStatus: label })
    );
  }

  logEvent({
    type: "statusChangedOnGeneralEvent",
    reason,
    newStatus: status ?? undefined,
    oldStatus,
    newStatusMessage: statusMessage ?? undefined,
    oldStatusMessage,
    failure,
  });
  return success;
}

function handleSleepModeChange(enabled: boolean): void {
  if (sleepTimer !== null) {
    clearTimeout(sleepTimer);
    sleepTimer = null;
  }
  const run = () => {
    const config = automationConfigs().CHANGE_STATUS_GENERAL_EVENTS;
    if (!config.enabled) return;
    const status = enabled
      ? config.changeStatusOnSleepModeEnable
        ? config.statusOnSleepModeEnable
        : null
      : config.changeStatusOnSleepModeDisable
        ? config.statusOnSleepModeDisable
        : null;
    const message = enabled
      ? config.changeStatusMessageOnSleepModeEnable
        ? config.statusMessageOnSleepModeEnable
        : null
      : config.changeStatusMessageOnSleepModeDisable
        ? config.statusMessageOnSleepModeDisable
        : null;
    void applyGeneralStatusChange(
      status,
      message,
      enabled ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED"
    );
  };
  if (configuredDebounceMs <= 0) {
    run();
  } else {
    sleepTimer = setTimeout(() => {
      sleepTimer = null;
      run();
    }, configuredDebounceMs);
  }
}

function handleSleepPreparation(): void {
  const config = automationConfigs().CHANGE_STATUS_GENERAL_EVENTS;
  if (!config.enabled) return;
  const status = config.changeStatusOnSleepPreparation ? config.statusOnSleepPreparation : null;
  const message = config.changeStatusMessageOnSleepPreparation
    ? config.statusMessageOnSleepPreparation
    : null;
  void applyGeneralStatusChange(status, message, "SLEEP_PREPARATION");
}

export function initStatusChangeGeneralEventsAutomation(
  options: GeneralStatusAutomationOptions = {}
): void {
  configuredDebounceMs = options.debounceMs ?? 3000;
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => handleSleepModeChange(transition.enabled));
  }
  if (!unsubPrep) {
    unsubPrep = onSleepPreparation(handleSleepPreparation);
  }
}

export function resetStatusChangeGeneralEventsForTest(): void {
  if (sleepTimer !== null) {
    clearTimeout(sleepTimer);
    sleepTimer = null;
  }
  unsubSleep?.();
  unsubSleep = null;
  unsubPrep?.();
  unsubPrep = null;
  configuredDebounceMs = 3000;
}
