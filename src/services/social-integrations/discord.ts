import { effect, signal } from "nsh";
import { t } from "../../i18n";
import { appSettings, invokeCore, sleepMode } from "../foundation";
import { vrchatProcessActive } from "./vrchat-api";

export const discordActivityActive = signal(false);

const discordServiceActive = signal(false);
let discordEffectInstalled = false;

type Activity = { details: string; state: string; asset: string; assetLabel: string };
let desired: Activity | null | undefined = null;
let pending = Promise.resolve(false);

function sendActivity(activity: Activity | null): Promise<boolean> {
  desired = activity;
  const request: Promise<boolean> = pending.then(async () => {
    if (pending !== request) return false;
    try {
      const ok = activity
        ? await invokeCore<boolean>("discord_update_activity", activity)
        : await invokeCore<boolean>("discord_clear_activity");
      if (pending === request) discordActivityActive.set(!!activity && !!ok);
      return !!ok;
    } catch {
      if (pending === request) {
        discordActivityActive.set(false);
        desired = undefined;
      }
      return false;
    }
  });
  pending = request;
  return request;
}

export async function syncDiscordActivity(): Promise<boolean> {
  const settings = appSettings();
  const mode = settings.discordActivityMode;
  if (
    !(mode === "ENABLED" || (mode === "ONLY_ASLEEP" && sleepMode())) ||
    (settings.discordActivityOnlyWhileVRChatIsRunning && !vrchatProcessActive())
  ) {
    if (desired !== null) await clearDiscordActivity();
    return false;
  }

  const sleeping = sleepMode();
  const details = t("discord.details");
  const state = t(sleeping ? "discord.state.sleeping" : "discord.state.awake");
  const asset = sleeping ? "asleep2" : "awake2";
  const assetLabel = t(sleeping ? "discord.label.sleeping" : "discord.label.awake");
  if (
    desired?.asset === asset &&
    desired.details === details &&
    desired.state === state &&
    desired.assetLabel === assetLabel
  ) {
    return pending;
  }
  return sendActivity({ details, state, asset, assetLabel });
}

export function clearDiscordActivity(): Promise<boolean> {
  return sendActivity(null);
}

export function initDiscordService(): () => void {
  discordServiceActive.set(true);
  if (!discordEffectInstalled) {
    discordEffectInstalled = true;
    effect(() => {
      if (discordServiceActive()) void syncDiscordActivity();
    });
  }
  return () => {
    discordServiceActive.set(false);
    if (desired !== null) void clearDiscordActivity();
  };
}

export function resetDiscordForTest(): void {
  discordServiceActive.set(false);
  desired = null;
  pending = Promise.resolve(false);
  discordActivityActive.set(false);
}
