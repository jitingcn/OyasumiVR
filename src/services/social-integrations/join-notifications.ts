import { effect, signal } from "nsh";
import { t } from "../../i18n";
import type { JoinNotificationsMode } from "../../models/automations";
import { joinModeNeedsFriends } from "../../utils/automation-utils";
import { automationConfigs, sleepMode } from "../foundation";
import { playSoundConfig, sendNotification } from "./notifications";
import {
  listFriends,
  vrchatFriends,
  vrchatProcessActive,
  vrchatUser,
  vrchatWorld,
} from "./vrchat-api";
import { onVrcPlayerJoin, onVrcPlayerLeave } from "./vrchat-log";

export interface JoinNotificationsOptions {
  deliveryDelayMs?: number;
  aloneCheckDelayMs?: number;
  cooldownMs?: number;
}

interface QueuedJoinNotification {
  id: string;
  type: "join" | "leave";
  displayName?: string;
  sound: boolean;
}

const activeSignal = signal(false);
let worldEffectInstalled = false;
let unsubJoin: (() => void) | null = null;
let unsubLeave: (() => void) | null = null;
let wasAlone = true;
let notAloneSince = 0;
let lastInstanceId: string | undefined;
let lastWorldLoaded = false;
let queuedIds = new Set<string>();
let deliveryChain: Promise<void> = Promise.resolve();
let deliveryDelayMs = 500;
let aloneCheckDelayMs = 1000;
let cooldownMs = 3000;
let idSeq = 0;

function matchesPlayerMode(
  mode: JoinNotificationsMode,
  displayName: string,
  userId: string,
  playerIds: string[]
): boolean {
  const friends = vrchatFriends();
  const resolvedId =
    userId || friends.find((f) => f.displayName === displayName)?.id || "";
  const isFriend =
    (resolvedId !== "" && friends.some((f) => f.id === resolvedId)) ||
    friends.some((f) => f.displayName === displayName);
  const onList = resolvedId !== "" && playerIds.includes(resolvedId);

  switch (mode) {
    case "EVERYONE":
      return true;
    case "FRIEND":
      return isFriend;
    case "WHITELIST":
      return onList;
    case "BLACKLIST":
      return !onList;
    case "DISABLED":
      return false;
  }
}

function enqueueDelivery(item: Omit<QueuedJoinNotification, "id">): void {
  const id = `jn-${++idSeq}`;
  queuedIds.add(id);

  const dispatch = async () => {
    if (deliveryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, deliveryDelayMs));
    }
    if (!queuedIds.has(id)) return;
    queuedIds.delete(id);

    const config = automationConfigs().JOIN_NOTIFICATIONS;
    if (item.displayName) {
      const message = t(`join-notifications.notification.${item.type}`, {
        name: item.displayName,
      });
      await sendNotification("OyasumiVR", message, { duration: 5000 });
    }
    if (item.sound) {
      await playSoundConfig(item.type === "join" ? config.joinSound : config.leaveSound);
    }
    if (cooldownMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, cooldownMs));
    }
  };

  deliveryChain = deliveryChain.then(dispatch, dispatch);
}

async function handlePlayerEvent(
  type: "join" | "leave",
  displayName: string,
  userId: string,
  initialLoad: boolean
): Promise<void> {
  if (initialLoad) return;
  const world = vrchatWorld();
  if (!world.loaded || !vrchatProcessActive()) return;

  const user = vrchatUser();
  if (user && (user.displayName === displayName || (userId && user.id === userId))) {
    return;
  }

  const config = automationConfigs().JOIN_NOTIFICATIONS;
  if (config.onlyDuringSleepMode && !sleepMode()) return;

  const notifMode = type === "join" ? config.joinNotification : config.leaveNotification;
  const soundMode = type === "join" ? config.joinSoundMode : config.leaveSoundMode;
  const shouldNotify = matchesPlayerMode(notifMode, displayName, userId, config.playerIds);
  const shouldPlaySound = matchesPlayerMode(soundMode, displayName, userId, config.playerIds);

  if (!shouldNotify && !shouldPlaySound) return;

  if (type === "join" && config.onlyWhenPreviouslyAlone) {
    if (aloneCheckDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, aloneCheckDelayMs));
    }
    if (Date.now() - notAloneSince > 10_000) return;
  }

  if (type === "leave" && config.onlyWhenLeftAlone) {
    if (aloneCheckDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, aloneCheckDelayMs));
    }
    if (vrchatWorld().players.length > 1) return;
  }

  enqueueDelivery({
    type,
    displayName: shouldNotify ? displayName : undefined,
    sound: shouldPlaySound,
  });
}

export function initJoinNotifications(options: JoinNotificationsOptions = {}): void {
  deliveryDelayMs = options.deliveryDelayMs ?? 500;
  aloneCheckDelayMs = options.aloneCheckDelayMs ?? 1000;
  cooldownMs = options.cooldownMs ?? 3000;
  activeSignal.set(true);

  if (!unsubJoin) {
    unsubJoin = onVrcPlayerJoin((event) => {
      void handlePlayerEvent("join", event.displayName, event.userId, event.initialLoad);
    });
  }
  if (!unsubLeave) {
    unsubLeave = onVrcPlayerLeave((event) => {
      void handlePlayerEvent("leave", event.displayName, event.userId, event.initialLoad);
    });
  }

  if (!worldEffectInstalled) {
    worldEffectInstalled = true;
    effect(() => {
      if (!activeSignal()) return;
      const world = vrchatWorld();
      const vrcActive = vrchatProcessActive();
      const cfg = automationConfigs().JOIN_NOTIFICATIONS;
      const user = vrchatUser();

      if (!vrcActive) {
        queuedIds.clear();
      }
      if (world.instanceId !== lastInstanceId || world.loaded !== lastWorldLoaded) {
        lastInstanceId = world.instanceId;
        lastWorldLoaded = world.loaded;
        queuedIds.clear();
      }
      const nowAlone = world.players.length <= 1;
      if (wasAlone && !nowAlone) {
        notAloneSince = Date.now();
      }
      wasAlone = nowAlone;

      const needsFriends = [
        cfg.joinNotification,
        cfg.leaveNotification,
        cfg.joinSoundMode,
        cfg.leaveSoundMode,
      ].some((mode) => joinModeNeedsFriends(mode, cfg.playerIds));
      if (user && needsFriends && vrchatFriends().length === 0) {
        void listFriends().catch(() => undefined);
      }
    });
  }
}

export async function flushJoinNotificationQueue(): Promise<void> {
  await deliveryChain;
}

export function resetJoinNotificationsForTest(): void {
  activeSignal.set(false);
  unsubJoin?.();
  unsubJoin = null;
  unsubLeave?.();
  unsubLeave = null;
  queuedIds.clear();
  deliveryChain = Promise.resolve();
  wasAlone = true;
  notAloneSince = 0;
  lastInstanceId = undefined;
  lastWorldLoaded = false;
  deliveryDelayMs = 500;
  aloneCheckDelayMs = 1000;
  cooldownMs = 3000;
}
