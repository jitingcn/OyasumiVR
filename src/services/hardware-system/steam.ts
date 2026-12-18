import { signal } from "nsh";
import {
  invokeCore,
  onCoreEvent,
  onSleepModeChange,
  runtimeInfo,
} from "../foundation";

export const SteamAchievements = {
  START_OYASUMIVR: "START_OYASUMIVR",
  SMSPAM: "SMSPAM",
  SLEEP_8H: "SLEEP_8H",
  QUICK_EEPER: "QUICK_EEPER3",
  DEV_SLEEP: "DEV_SLEEP",
  HASS_CON: "HASS_CON",
} as const;

export type SteamAchievementId = (typeof SteamAchievements)[keyof typeof SteamAchievements];

export const steamActive = signal<boolean>(false);

let sleepToggleTimestamps: number[] = [];
let lastSpamUnlockAt = 0;
let unlockedStartAchievement = false;
let unsubscribers: Array<() => void> = [];
let initialized = false;

export async function refreshSteamActive(): Promise<boolean> {
  try {
    const active = Boolean(await invokeCore<boolean>("steam_active"));
    setSteamActive(active);
    return active;
  } catch {
    return steamActive();
  }
}

function setSteamActive(active: boolean): void {
  steamActive.set(active);
  if (active && !unlockedStartAchievement) {
    unlockedStartAchievement = true;
    void unlockSteamAchievement(SteamAchievements.START_OYASUMIVR);
  }
}

export async function getSteamAchievement(achievementId: string): Promise<boolean> {
  if (!steamActive()) {
    throw new Error("STEAMWORKS_INACTIVE");
  }
  return Boolean(await invokeCore<boolean>("steam_achievement_get", { achievementId }));
}

export async function setSteamAchievement(
  achievementId: string,
  unlocked: boolean
): Promise<void> {
  if (!steamActive()) {
    throw new Error("STEAMWORKS_INACTIVE");
  }
  await invokeCore("steam_achievement_set", { achievementId, unlocked });
}

export async function unlockSteamAchievement(achievementId: string): Promise<boolean> {
  if (!steamActive()) return false;
  try {
    if (await getSteamAchievement(achievementId)) return true;
    await setSteamAchievement(achievementId, true);
    return true;
  } catch {
    return false;
  }
}

function handleSleepModeSpamCheck(): void {
  const now = Date.now();
  const cutoff = now - 5000;
  sleepToggleTimestamps = [...sleepToggleTimestamps, now].filter((ts) => ts > cutoff);
  if (sleepToggleTimestamps.length >= 6 && now - lastSpamUnlockAt >= 10_000) {
    lastSpamUnlockAt = now;
    void unlockSteamAchievement(SteamAchievements.SMSPAM);
  }
}

export async function initSteamService(): Promise<void> {
  if (initialized) return;
  initialized = true;

  const flavour = runtimeInfo().flavour;
  if (flavour !== "Steam" && flavour !== "Dev") {
    return;
  }

  const onReady = (payload: unknown) => {
    setSteamActive(Boolean(payload));
  };

  unsubscribers = [
    onCoreEvent("steamworks-ready-event", onReady),
    onCoreEvent("STEAMWORKS_READY", onReady),
    onSleepModeChange(() => handleSleepModeSpamCheck()),
  ];

  await refreshSteamActive();
}

export function resetSteamForTest(): void {
  initialized = false;
  unlockedStartAchievement = false;
  sleepToggleTimestamps = [];
  lastSpamUnlockAt = 0;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  steamActive.set(false);
}
