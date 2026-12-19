import { computed, effect, signal } from "nsh";
import type { JoinNotificationsMode, VRChatLogEvent } from "../../../models";
import { joinModeNeedsFriends } from "../../../utils/automation-utils";
import { sleep } from "../../../utils/promise-utils";
import { automationConfigs } from "../../foundation";
import {
  listFriends,
  vrchatFriends,
  vrchatIsFetchingFriends,
  vrchatProcessActive,
  vrchatStatus,
  vrchatUser,
  vrchatWorld,
} from "../../social-integrations/vrchat-api";
import { onVrcLogEvent, vrcLogInitialLoadComplete } from "../../social-integrations/vrchat-log";
import { disableSleepMode, lastSleepModeTransition, sleepMode } from "../sleep";

const active = signal(false);
let effectInstalled = false;
let unsubscribe: (() => void) | null = null;
let notAloneSince = 0;

const friendLookupUser = computed(() => {
  if (!active()) return null;
  const config = automationConfigs().SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE;
  if (!config.enabled) return null;
  if (
    !joinModeNeedsFriends(config.joinMode, config.playerIds) &&
    !joinModeNeedsFriends(config.leaveMode, config.playerIds)
  ) return null;
  return vrchatStatus() === "LOGGED_IN" ? vrchatUser()?.id : null;
});

function appliesForPlayer(
  mode: JoinNotificationsMode,
  displayName: string,
  userId: string,
  playerIds: string[]
): boolean {
  if (mode === "DISABLED") return false;
  if (mode === "EVERYONE") return true;
  const id = userId || vrchatFriends().find((f) => f.displayName === displayName)?.id;
  if (mode === "FRIEND") {
    return Boolean(id && (vrchatUser()?.friends?.includes(id) || vrchatFriends().some((f) => f.id === id)));
  }
  const listed = Boolean(id && playerIds.includes(id));
  return mode === "WHITELIST" ? listed : !listed;
}

async function handlePlayerEvent(event: VRChatLogEvent, delayMs: number): Promise<void> {
  if (event.type === "OnLocationChange" || event.initialLoad || !vrcLogInitialLoadComplete()) {
    notAloneSince = 0;
    return;
  }
  const world = vrchatWorld();
  const user = vrchatUser();
  if (!world.loaded || !vrchatProcessActive() || !user) return;
  if (event.userId === user.id || event.displayName === user.displayName) return;

  const joined = event.type === "OnPlayerJoined";
  if (joined && world.players.length <= 1) notAloneSince = Date.now();
  const config = automationConfigs().SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE;
  if (!config.enabled || !sleepMode()) return;
  const mode = joined ? config.joinMode : config.leaveMode;
  if (!appliesForPlayer(mode, event.displayName, event.userId, config.playerIds)) return;

  if (joined ? config.onlyWhenPreviouslyAlone : config.onlyWhenLeftAlone) {
    const transition = lastSleepModeTransition();
    await sleep(delayMs);
    const current = vrchatWorld();
    if (
      !active() ||
      !current.loaded ||
      !vrchatProcessActive() ||
      current.joinedAt !== world.joinedAt ||
      current.instanceId !== world.instanceId ||
      vrchatUser()?.id !== user.id ||
      lastSleepModeTransition() !== transition ||
      automationConfigs().SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE !== config
    ) return;
    if (joined ? Date.now() - notAloneSince > 10_000 : current.players.length > 1) return;
  }
  disableSleepMode({
    type: "AUTOMATION",
    automation: "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE",
    event: joined ? "join" : "leave",
    displayName: event.displayName,
  });
}

function stop(): void {
  unsubscribe?.();
  unsubscribe = null;
  active.set(false);
  notAloneSince = 0;
}

export function initSleepModeDisableOnPlayerJoinOrLeaveAutomation(delayMs = 1000): () => void {
  active.set(true);
  if (!effectInstalled) {
    effectInstalled = true;
    effect(() => {
      const userId = friendLookupUser();
      if (!userId) return;
      queueMicrotask(() => {
        if (friendLookupUser() !== userId || vrchatIsFetchingFriends()) return;
        void listFriends().catch((err) => console.error("[SleepDetection] Friend lookup failed:", err));
      });
    });
  }
  unsubscribe ??= onVrcLogEvent((event) => {
    void handlePlayerEvent(event, delayMs);
  });
  return stop;
}

export function resetSleepModeDisableOnPlayerJoinOrLeaveAutomationForTest(): void {
  stop();
}
