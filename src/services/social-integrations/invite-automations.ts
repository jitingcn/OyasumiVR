import { openUrl } from "nsh";
import { t } from "../../i18n";
import type { AutoAcceptInviteRequestsAutomationConfig } from "../../models/automations";
import type {
  EventLogDeclinedInviteRequest,
  EventLogFailure,
} from "../../models/event-log-entry";
import { UserStatus, type VRChatNotification } from "../../models/vrchat";
import {
  appSettings,
  automationConfigs,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
  sleepMode,
  updateAutomationConfig,
} from "../foundation";
import { addMessage } from "./message-center";
import { isNotificationTypeEnabled, playSoundConfig, sendNotification } from "./notifications";
import { trackEvent } from "./telemetry";
import {
  acceptInviteRequest,
  currentInviteWorld,
  declineInvite,
  declineInviteRequest,
  onVrchatNotification,
  vrchatFailure,
  VRChatInviteRefusedError,
  vrchatProcessActive,
  vrchatUser,
} from "./vrchat-api";

const MAX_REFUSAL_TEXT = 200;
const UUID_PATTERN =
  /\b(?:[a-z]+_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

let unsubNotification: (() => void) | null = null;
let unsubSleep: (() => void) | null = null;
let unsubPrep: (() => void) | null = null;

function anonymizeVrchatMessage(
  message: string,
  names: Array<string | null | undefined>
): string {
  const withoutIds = message.replace(UUID_PATTERN, "<id>");
  return names
    .filter((name): name is string => Boolean(name))
    .sort((a, b) => b.length - a.length)
    .reduce((text, name) => text.split(name).join("<name>"), withoutIds);
}

function getInviteRequestAcceptMessage(
  config: AutoAcceptInviteRequestsAutomationConfig
): string | undefined {
  if (!config.acceptMessageEnabled) return undefined;
  let message = config.acceptInviteRequestMessage.replace(/\s+/g, " ").trim();
  if (message.length === 0) {
    message = t(
      "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.customMessage.placeholder"
    )
      .replace(/\s+/g, " ")
      .trim();
  }
  return message || undefined;
}

function getInviteRequestDeclineMessage(
  config: AutoAcceptInviteRequestsAutomationConfig,
  isSleeping: boolean
): string | undefined {
  if (config.declineOnRequest === "DISABLED") return undefined;
  if (config.declineOnRequest === "WHEN_SLEEPING" && !isSleeping) return undefined;
  let message = config.declineInviteRequestMessage.replace(/\s+/g, " ").trim();
  if (message.length === 0) {
    message = t(
      "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.customMessage.placeholder"
    )
      .replace(/\s+/g, " ")
      .trim();
  }
  return message || undefined;
}

function getInviteDeclineMessage(
  config: AutoAcceptInviteRequestsAutomationConfig,
  isSleeping: boolean
): string | undefined {
  if (!config.declineInvitesWhileAsleep || !isSleeping) return undefined;
  let message = config.declineInviteMessage.replace(/\s+/g, " ").trim();
  if (message.length === 0) {
    message = t(
      "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.customMessage.placeholder"
    )
      .replace(/\s+/g, " ")
      .trim();
  }
  return message || undefined;
}

async function playInviteRequestSound(
  config: AutoAcceptInviteRequestsAutomationConfig,
  handled: boolean,
  isSleeping: boolean
): Promise<void> {
  if (!config.playSoundOnInviteRequest?.enabled) return;
  if (handled && config.playSoundOnInviteRequest_onlyWhenUnhandled) return;
  if (!isSleeping && config.playSoundOnInviteRequest_onlyWhenAsleep) return;
  await playSoundConfig(config.playSoundOnInviteRequest);
}

async function notifyInviteAutomation(
  key:
    | "autoAcceptedInviteRequest"
    | "autoDeclinedInvite"
    | "autoDeclinedInviteRequest"
    | "failedInviteRequest",
  username: string
): Promise<void> {
  if (!isNotificationTypeEnabled("INVITE_AUTOMATIONS")) return;
  await sendNotification("OyasumiVR", t(`notifications.${key}.content`, { username }));
}

async function performAcceptInviteRequest(
  notification: VRChatNotification,
  message?: string
): Promise<{ reply?: string } | null> {
  const currentDisplayName = vrchatUser()?.displayName;
  try {
    return await acceptInviteRequest(notification.id, undefined, {
      senderUserId: notification.senderUserId,
      message,
    });
  } catch (err) {
    if (err instanceof VRChatInviteRefusedError) {
      logEvent({
        type: "failedInviteRequest",
        displayName: notification.senderUsername ?? "",
        vrchatMessage: err.vrchatMessage,
      });
      void notifyInviteAutomation("failedInviteRequest", notification.senderUsername ?? "");
      const props: Record<string, string> = {
        message: anonymizeVrchatMessage(err.vrchatMessage ?? "", [
          notification.senderUsername,
          currentDisplayName,
        ]).slice(0, MAX_REFUSAL_TEXT),
      };
      if (!err.vrchatMessage) {
        props["body"] = anonymizeVrchatMessage(err.body, [
          notification.senderUsername,
          currentDisplayName,
        ]).slice(0, MAX_REFUSAL_TEXT);
      }
      void trackEvent("vrchat_invite_refused", props);
      return null;
    }
    const failure = vrchatFailure(err);
    if (!failure) return null;
    logEvent({
      type: "failedInviteRequest",
      displayName: notification.senderUsername ?? "",
      failure,
    });
    void notifyInviteAutomation("failedInviteRequest", notification.senderUsername ?? "");
    return null;
  }
}

async function performDeclineInviteRequest(
  notification: VRChatNotification,
  config: AutoAcceptInviteRequestsAutomationConfig,
  reason: EventLogDeclinedInviteRequest["reason"],
  isSleeping: boolean
): Promise<boolean> {
  const message = getInviteRequestDeclineMessage(config, isSleeping);
  if (!message) return false;

  let reply: string | undefined;
  let failure: EventLogFailure | undefined;
  try {
    const res = await declineInviteRequest(notification.id, undefined, message);
    reply = res.reply;
  } catch (err) {
    failure = vrchatFailure(err);
    if (!failure) return false;
  }

  logEvent({
    type: "declinedInviteRequest",
    displayName: notification.senderUsername ?? "",
    reason,
    message: reply,
    failure,
  });
  if (failure) return false;
  void notifyInviteAutomation("autoDeclinedInviteRequest", notification.senderUsername ?? "");
  return true;
}

async function handleInvite(notification: VRChatNotification): Promise<void> {
  const user = vrchatUser();
  if (!user) return;
  const isSleeping = sleepMode();
  const config = automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS;
  const senderName = notification.senderUsername ?? "";

  const message = getInviteDeclineMessage(config, isSleeping);
  if (message) {
    let declined: { reply?: string } | undefined;
    let failure: EventLogFailure | undefined;
    try {
      declined = await declineInvite(notification.id, undefined, message);
    } catch (err) {
      failure = vrchatFailure(err);
    }
    if (declined || failure) {
      logEvent({
        type: "declinedInvite",
        displayName: senderName,
        reason: "SLEEP_MODE_ENABLED",
        message: declined?.reply,
        failure,
      });
      if (declined) {
        void notifyInviteAutomation("autoDeclinedInvite", senderName);
      }
    }
  }

  if (config.playSoundOnInvite?.enabled) {
    if (config.playSoundOnInvite_onlyWhenAsleep && !isSleeping) return;
    await playSoundConfig(config.playSoundOnInvite);
  }
}

async function handleRequestInvite(notification: VRChatNotification): Promise<void> {
  const user = vrchatUser();
  if (!user) return;
  const isSleeping = sleepMode();
  const config = automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS;
  const senderName = notification.senderUsername ?? "";

  if (!vrchatProcessActive()) {
    await playInviteRequestSound(config, false, isSleeping);
    return;
  }

  if (!config.enabled) {
    await playInviteRequestSound(config, false, isSleeping);
    return;
  }

  const world = currentInviteWorld();
  if (!world) {
    await playInviteRequestSound(config, false, isSleeping);
    addMessage({
      id: `vrcInviteRequestFailedWorldUnknown_${senderName}`,
      title: "message-center.messages.vrcInviteRequestFailedWorldUnknown.title",
      message: {
        string: "message-center.messages.vrcInviteRequestFailedWorldUnknown.message",
        values: {
          senderUsername:
            senderName ||
            t("message-center.messages.vrcInviteRequestFailedWorldUnknown.unknownFriend"),
        },
      },
      closeable: true,
      type: "warning",
      actions: [
        {
          label: "message-center.actions.moreInfo",
          action: () => {
            void openUrl(
              "https://raphii.co/oyasumivr/hidden/troubleshooting/vrchat-invite-request-auto-accept-world-unknown/"
            ).catch(() => undefined);
          },
        },
      ],
    });
    return;
  }

  if (user.status === UserStatus.JoinMe) {
    const accepted = await performAcceptInviteRequest(notification);
    await playInviteRequestSound(config, Boolean(accepted), isSleeping);
    if (!accepted) return;
    logEvent({
      type: "acceptedInviteRequest",
      displayName: senderName,
      mode: "JOIN_ME",
    });
    return;
  }

  if (config.onlyIfSleepModeEnabled && !isSleeping) {
    const declined = await performDeclineInviteRequest(
      notification,
      config,
      "SLEEP_MODE_ENABLED_CONDITION_FAILED",
      isSleeping
    );
    await playInviteRequestSound(config, declined, isSleeping);
    return;
  }

  if (config.onlyBelowPlayerCountEnabled && world.players.length >= config.onlyBelowPlayerCount) {
    const declined = await performDeclineInviteRequest(
      notification,
      config,
      "PLAYER_COUNT_CONDITION_FAILED",
      isSleeping
    );
    await playInviteRequestSound(config, declined, isSleeping);
    return;
  }

  if (config.listMode === "WHITELIST" && !config.playerIds.includes(notification.senderUserId)) {
    const declined = await performDeclineInviteRequest(
      notification,
      config,
      "NOT_ON_WHITELIST",
      isSleeping
    );
    await playInviteRequestSound(config, declined, isSleeping);
    return;
  }

  if (config.listMode === "BLACKLIST" && config.playerIds.includes(notification.senderUserId)) {
    const declined = await performDeclineInviteRequest(
      notification,
      config,
      "ON_BLACKLIST",
      isSleeping
    );
    await playInviteRequestSound(config, declined, isSleeping);
    return;
  }

  const acceptMsg = getInviteRequestAcceptMessage(config);
  const accepted = await performAcceptInviteRequest(notification, acceptMsg);
  await playInviteRequestSound(config, Boolean(accepted), isSleeping);
  if (!accepted) return;

  await notifyInviteAutomation("autoAcceptedInviteRequest", senderName);
  logEvent({
    type: "acceptedInviteRequest",
    displayName: senderName,
    mode: config.listMode,
    message: accepted.reply,
  });
}

export async function handleVrchatInviteNotification(
  notification: VRChatNotification
): Promise<void> {
  if (notification.receiverUserId && notification.receiverUserId !== vrchatUser()?.id) return;
  if (notification.type === "requestInvite" && notification.senderUserId) {
    await handleRequestInvite(notification);
  } else if (notification.type === "invite") {
    await handleInvite(notification);
  }
}

function applyPresetById(presetId: string | null): void {
  if (!presetId) return;
  const preset = appSettings().playerListPresets.find((p) => p.id === presetId);
  if (!preset) return;
  updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", {
    playerIds: [...preset.playerIds],
  });
}

export function initInviteAutomations(): void {
  if (!unsubNotification) {
    unsubNotification = onVrchatNotification((notification) => {
      void handleVrchatInviteNotification(notification);
    });
  }
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => {
      const config = automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS;
      applyPresetById(
        transition.enabled ? config.presetOnSleepEnable : config.presetOnSleepDisable
      );
    });
  }
  if (!unsubPrep) {
    unsubPrep = onSleepPreparation(() => {
      const config = automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS;
      applyPresetById(config.presetOnSleepPreparation);
    });
  }
}

export function resetInviteAutomationsForTest(): void {
  unsubNotification?.();
  unsubNotification = null;
  unsubSleep?.();
  unsubSleep = null;
  unsubPrep?.();
  unsubPrep = null;
}
