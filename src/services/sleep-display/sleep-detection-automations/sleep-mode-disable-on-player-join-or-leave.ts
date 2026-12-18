import type { JoinNotificationsMode, VRChatLogEvent } from "../../../models";
import { joinModeNeedsFriends } from "../../../utils/automation-utils";
import { automationConfigs, onCoreEvent } from "../../foundation";
import { disableSleepMode, sleepMode } from "../sleep";

export interface SleepDetectionFriendRef {
  id: string;
  displayName: string;
}

export interface PlayerJoinLeaveEventInput {
  type: "OnPlayerJoined" | "OnPlayerLeft";
  displayName: string;
  userId?: string;
  initialLoad?: boolean;
}

export interface PlayerSleepDetectionContext {
  ownDisplayName: string;
  friends: SleepDetectionFriendRef[];
  worldLoaded: boolean;
  alone: boolean;
  notAloneSince: number;
  vrcActive: boolean;
  worldCheckDelayMs: number;
}

let context: PlayerSleepDetectionContext = {
  ownDisplayName: "",
  friends: [],
  worldLoaded: true,
  alone: false,
  notAloneSince: 0,
  vrcActive: true,
  worldCheckDelayMs: 1000,
};

export function updatePlayerContextForSleepDetection(
  patch: Partial<PlayerSleepDetectionContext>
): void {
  const wasAlone = context.alone;
  context = { ...context, ...patch };
  if (patch.alone !== undefined && wasAlone && !patch.alone && patch.notAloneSince === undefined) {
    context.notAloneSince = Date.now();
  }
}

export function setWorldPlayersForSleepDetection(players: string[], loaded = true): void {
  const alone = players.length <= 1;
  const wasAlone = context.alone;
  if (wasAlone && !alone) {
    context.notAloneSince = Date.now();
  }
  context.alone = alone;
  context.worldLoaded = loaded;
}

export function playerJoinLeaveNeedsFriends(): boolean {
  const config = automationConfigs().SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE;
  return (
    config.enabled &&
    (joinModeNeedsFriends(config.joinMode, config.playerIds) ||
      joinModeNeedsFriends(config.leaveMode, config.playerIds))
  );
}

function getPlayerId(displayName: string, explicitUserId?: string): string | null {
  if (explicitUserId && explicitUserId.length > 0) return explicitUserId;
  const friend = context.friends.find((f) => f.displayName === displayName);
  return friend?.id ?? null;
}

function isPlayerOnList(displayName: string, playerIds: string[], userId?: string): boolean {
  const resolvedId = getPlayerId(displayName, userId);
  if (!resolvedId) return false;
  return playerIds.includes(resolvedId);
}

function appliesForPlayer(
  mode: JoinNotificationsMode,
  displayName: string,
  playerIds: string[],
  userId?: string
): boolean {
  switch (mode) {
    case "EVERYONE":
      return true;
    case "FRIEND":
      return context.friends.some(
        (f) => f.displayName === displayName || (userId !== undefined && f.id === userId)
      );
    case "WHITELIST":
      return isPlayerOnList(displayName, playerIds, userId);
    case "BLACKLIST":
      return !isPlayerOnList(displayName, playerIds, userId);
    case "DISABLED":
      return false;
  }
}

export async function handlePlayerJoinOrLeaveEvent(
  event: VRChatLogEvent | PlayerJoinLeaveEventInput,
  nowMs: number = Date.now()
): Promise<boolean> {
  const config = automationConfigs().SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE;
  if (!config.enabled || !sleepMode() || event.initialLoad || !context.worldLoaded) return false;
  if (event.type !== "OnPlayerJoined" && event.type !== "OnPlayerLeft") return false;
  if (!context.vrcActive) return false;
  if (context.ownDisplayName && event.displayName === context.ownDisplayName) return false;

  if (event.type === "OnPlayerJoined") {
    if (!appliesForPlayer(config.joinMode, event.displayName, config.playerIds, event.userId)) {
      return false;
    }
    if (config.onlyWhenPreviouslyAlone) {
      if (context.worldCheckDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, context.worldCheckDelayMs));
      }
      const checkTime = context.worldCheckDelayMs > 0 ? Date.now() : nowMs;
      if (checkTime - context.notAloneSince > 10_000) return false;
    }
    return disableSleepMode({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE",
      event: "join",
      displayName: event.displayName,
    });
  }

  if (!appliesForPlayer(config.leaveMode, event.displayName, config.playerIds, event.userId)) {
    return false;
  }
  if (config.onlyWhenLeftAlone) {
    if (context.worldCheckDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, context.worldCheckDelayMs));
    }
    if (!context.alone) return false;
  }
  return disableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE",
    event: "leave",
    displayName: event.displayName,
  });
}

function parsePlayerLogPayload(payload: unknown): PlayerJoinLeaveEventInput | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const type = record.type ?? record.event;
  if (type !== "OnPlayerJoined" && type !== "OnPlayerLeft") return null;
  const displayName =
    typeof record.displayName === "string"
      ? record.displayName
      : typeof record.data === "string"
        ? record.data
        : null;
  if (!displayName) return null;
  return {
    type,
    displayName,
    userId: typeof record.userId === "string" ? record.userId : undefined,
    initialLoad: Boolean(record.initialLoad),
  };
}

export function initSleepModeDisableOnPlayerJoinOrLeaveAutomation(): () => void {
  const onLog = (payload: unknown) => {
    const parsed = parsePlayerLogPayload(payload);
    if (!parsed) return;
    void handlePlayerJoinOrLeaveEvent(parsed);
  };
  const unsubs = [
    onCoreEvent("vrc-log-event", onLog),
    onCoreEvent("vrc_log_event", onLog),
    onCoreEvent("player_join_or_leave", onLog),
  ];
  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export function resetSleepModeDisableOnPlayerJoinOrLeaveAutomationForTest(): void {
  context = {
    ownDisplayName: "",
    friends: [],
    worldLoaded: true,
    alone: false,
    notAloneSince: 0,
    vrcActive: true,
    worldCheckDelayMs: 1000,
  };
}
