import { effect, signal } from "nsh";
import { t } from "../../i18n";
import { appSettings, invokeCore, sleepMode } from "../foundation";
import { vrchatProcessActive, vrchatUser } from "./vrchat-api";

export const discordActivityActive = signal(false);

const discordServiceActive = signal(false);
let discordEffectInstalled = false;

/** Pushes localized Discord Rich Presence matching `appSettings().discordActivityMode`. */
export async function syncDiscordActivity(): Promise<boolean> {
  const settings = appSettings();
  const mode = settings.discordActivityMode;
  const sleeping = sleepMode();
  const vrcRunning = vrchatProcessActive();

  const shouldShow =
    mode === "ENABLED"
      ? !settings.discordActivityOnlyWhileVRChatIsRunning || vrcRunning
      : mode === "ONLY_ASLEEP"
        ? sleeping && (!settings.discordActivityOnlyWhileVRChatIsRunning || vrcRunning)
        : false;

  if (!shouldShow) {
    if (discordActivityActive()) {
      await clearDiscordActivity();
    }
    return false;
  }

  const user = vrchatUser();
  const details = sleeping
    ? t("discord.activity.sleeping")
    : t("discord.activity.awake");
  const state = user?.displayName
    ? t("discord.activity.asUser", { username: user.displayName })
    : "";
  const asset = sleeping ? "oyasumivr_sleeping" : "oyasumivr_awake";
  const assetLabel = sleeping ? "Sleeping in VR" : "OyasumiVR";

  try {
    const ok = await invokeCore<boolean>("discord_update_activity", {
      details,
      state,
      asset,
      assetLabel,
    });
    discordActivityActive.set(Boolean(ok));
    return Boolean(ok);
  } catch {
    discordActivityActive.set(false);
    return false;
  }
}

/** Clears Discord Rich Presence immediately. */
export async function clearDiscordActivity(): Promise<boolean> {
  try {
    const ok = await invokeCore<boolean>("discord_clear_activity");
    discordActivityActive.set(false);
    return Boolean(ok);
  } catch {
    discordActivityActive.set(false);
    return false;
  }
}

/** Activates reactive Discord Rich Presence syncing. */
export function initDiscordService(): () => void {
  discordServiceActive.set(true);
  if (!discordEffectInstalled) {
    discordEffectInstalled = true;
    effect(() => {
      if (!discordServiceActive()) return;
      appSettings();
      sleepMode();
      vrchatUser();
      vrchatProcessActive();
      void syncDiscordActivity();
    });
  }
  return () => {
    discordServiceActive.set(false);
  };
}

/** Resets Discord service signals between tests. */
export function resetDiscordForTest(): void {
  discordServiceActive.set(false);
  discordActivityActive.set(false);
}
