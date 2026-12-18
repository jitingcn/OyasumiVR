import { effect, signal } from "nsh";
import { t } from "../../../i18n";
import type { EventLogFailure } from "../../../models/event-log-entry";
import { UserStatus, type VRChatCurrentUser } from "../../../models/vrchat";
import { vrcStatusMessagesMatch } from "../../../utils/status-utils";
import { automationConfigs, logEvent, sleepMode } from "../../foundation";
import { isNotificationTypeEnabled, sendNotification } from "../notifications";
import { setStatus, vrchatFailure, vrchatUser, vrchatWorld } from "../vrchat-api";
import { vrcLogWorldPlayers } from "../vrchat-log";

export interface PlayerCountStatusAutomationOptions {
  debounceMs?: number;
}

interface StatusTransitionPlan {
  oldStatus: UserStatus;
  oldStatusMessage: string;
  status: UserStatus | null;
  statusMessage: string | null;
  reason: "BELOW_LIMIT" | "AT_LIMIT_OR_ABOVE";
  threshold: number;
}

const activeSignal = signal(false);
let effectInstalled = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let configuredDebounceMs = 1000;
let inFlightEvaluation: Promise<boolean> | null = null;

function determineStatusPlan(
  playerCount: number,
  user: VRChatCurrentUser
): StatusTransitionPlan {
  const config = automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT;
  const isBelow = playerCount < config.limit;
  let status: UserStatus | null = isBelow
    ? config.statusBelowLimitEnabled
      ? config.statusBelowLimit
      : null
    : config.statusAtLimitOrAboveEnabled
      ? config.statusAtLimitOrAbove
      : null;
  let statusMessage: string | null = isBelow
    ? config.statusMessageBelowLimitEnabled
      ? config.statusMessageBelowLimit
      : null
    : config.statusMessageAtLimitOrAboveEnabled
      ? config.statusMessageAtLimitOrAbove
      : null;

  if (status === user.status) {
    status = null;
  }
  if (statusMessage !== null && vrcStatusMessagesMatch(statusMessage, user.statusDescription)) {
    statusMessage = null;
  }

  return {
    oldStatus: user.status,
    oldStatusMessage: user.statusDescription,
    status,
    statusMessage,
    reason: isBelow ? "BELOW_LIMIT" : "AT_LIMIT_OR_ABOVE",
    threshold: config.limit,
  };
}

export async function evaluatePlayerCountStatusNow(): Promise<boolean> {
  const config = automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT;
  if (!config.enabled) return false;
  if (config.onlyIfSleepModeEnabled && !sleepMode()) return false;

  const user = vrchatUser();
  if (!user || user.status === UserStatus.Offline) return false;

  const world = vrchatWorld();
  const logPlayers = vrcLogWorldPlayers();
  if (!world.loaded && logPlayers.length === 0) return false;

  const playerCount = world.loaded ? world.players.length : logPlayers.length;
  const plan = determineStatusPlan(playerCount, user);
  if (plan.status === null && plan.statusMessage === null) return false;

  let failure: EventLogFailure | undefined;
  const success = await setStatus(plan.status, plan.statusMessage).catch((err) => {
    failure = vrchatFailure(err);
    return false;
  });

  if (failure) {
    logEvent({
      type: "statusChangedOnPlayerCountChange",
      reason: plan.reason,
      threshold: plan.threshold,
      newStatus: plan.status ?? undefined,
      oldStatus: plan.oldStatus,
      newStatusMessage: plan.statusMessage ?? undefined,
      oldStatusMessage: plan.oldStatusMessage,
      failure,
    });
    return false;
  }

  if (success) {
    if (isNotificationTypeEnabled("AUTO_UPDATED_VRC_STATUS")) {
      const label = `${plan.statusMessage ?? plan.oldStatusMessage} (${plan.status ?? plan.oldStatus})`.trim();
      await sendNotification(
        "OyasumiVR",
        t("notifications.vrcStatusChanged.content", { newStatus: label })
      );
    }
    logEvent({
      type: "statusChangedOnPlayerCountChange",
      reason: plan.reason,
      threshold: plan.threshold,
      newStatus: plan.status ?? undefined,
      oldStatus: plan.oldStatus,
      newStatusMessage: plan.statusMessage ?? undefined,
      oldStatusMessage: plan.oldStatusMessage,
    });
    return true;
  }

  return false;
}

function scheduleEvaluation(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const run = () => {
    inFlightEvaluation = evaluatePlayerCountStatusNow().finally(() => {
      inFlightEvaluation = null;
    });
  };
  if (configuredDebounceMs <= 0) {
    queueMicrotask(run);
  } else {
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      run();
    }, configuredDebounceMs);
  }
}

export function initStatusChangeForPlayerCountAutomation(
  options: PlayerCountStatusAutomationOptions = {}
): void {
  configuredDebounceMs = options.debounceMs ?? 1000;
  activeSignal.set(true);
  if (!effectInstalled) {
    effectInstalled = true;
    effect(() => {
      if (!activeSignal()) return;
      const cfg = automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT;
      const isSleeping = sleepMode();
      const user = vrchatUser();
      const world = vrchatWorld();
      const players = vrcLogWorldPlayers();
      if (!cfg.enabled) return;
      if (cfg.onlyIfSleepModeEnabled && !isSleeping) return;
      if (!user || user.status === UserStatus.Offline) return;
      if (!world.loaded && players.length === 0) return;
      scheduleEvaluation();
    });
  }
}

export async function flushPlayerCountStatusEvaluation(): Promise<void> {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
    await evaluatePlayerCountStatusNow();
    return;
  }
  if (inFlightEvaluation) {
    await inFlightEvaluation;
  }
}

export function resetStatusChangeForPlayerCountForTest(): void {
  activeSignal.set(false);
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  inFlightEvaluation = null;
  configuredDebounceMs = 1000;
}
