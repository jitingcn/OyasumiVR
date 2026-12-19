import { expect, test } from "nsh/test";
import { currentLocale, setAppLocale } from "../../i18n";
import { appSettings, setTestCommandHandler, sleepMode } from "../foundation";
import {
  discordActivityActive,
  initDiscordService,
  resetDiscordForTest,
  syncDiscordActivity,
} from "./discord";
import { vrchatProcessActive } from "./vrchat-api";

function setup() {
  resetDiscordForTest();
  const settings = appSettings();
  const locale = currentLocale();
  setAppLocale("en");
  const sleeping = sleepMode();
  const running = vrchatProcessActive();
  sleepMode.set(false);
  vrchatProcessActive.set(true);
  appSettings.set({
    ...settings,
    discordActivityMode: "ENABLED",
    discordActivityOnlyWhileVRChatIsRunning: true,
  });
  const calls: unknown[] = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "discord_update_activity") calls.push(args?.details);
    if (cmd === "discord_clear_activity") calls.push("clear");
    return false;
  });
  return {
    calls,
    restore() {
      resetDiscordForTest();
      setTestCommandHandler(null);
      appSettings.set(settings);
      setAppLocale(locale);
      sleepMode.set(sleeping);
      vrchatProcessActive.set(running);
    },
  };
}

test("Discord clears offline presence on every privacy transition and resumes after re-enabling", async () => {
  const { calls, restore } = setup();
  try {
    expect(await syncDiscordActivity()).toBe(false);
    vrchatProcessActive.set(false);
    await syncDiscordActivity();
    await syncDiscordActivity();
    vrchatProcessActive.set(true);
    await syncDiscordActivity();
    appSettings.set({ ...appSettings(), discordActivityMode: "ONLY_ASLEEP" });
    await syncDiscordActivity();
    sleepMode.set(true);
    await syncDiscordActivity();
    appSettings.set({ ...appSettings(), discordActivityMode: "DISABLED" });
    await syncDiscordActivity();
    expect(calls).toEqual([
      "VR Sleeping Software", "clear",
      "VR Sleeping Software", "clear",
      "VR Sleeping Software", "clear",
    ]);
  } finally {
    restore();
  }
});

test("Discord follows locale changes without republishing for unrelated settings and clears on stop", async () => {
  const { calls, restore } = setup();
  const stop = initDiscordService();
  try {
    await syncDiscordActivity();
    appSettings.set({ ...appSettings(), exitInSystemTray: !appSettings().exitInSystemTray });
    await syncDiscordActivity();
    setAppLocale("cn");
    await new Promise((resolve) => setTimeout(resolve, 0));
    stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual(["VR Sleeping Software", "VR 睡眠软件", "clear"]);
  } finally {
    restore();
  }
});

test("Discord clears after an in-flight update without restoring its late success", async () => {
  const { restore } = setup();
  const calls: string[] = [];
  setTestCommandHandler(async (cmd) => {
    calls.push(cmd);
    if (cmd === "discord_update_activity") await Promise.resolve();
    return true;
  });
  try {
    const update = syncDiscordActivity();
    await Promise.resolve();
    vrchatProcessActive.set(false);
    const hidden = syncDiscordActivity();
    await Promise.all([update, hidden]);
    expect(calls).toEqual(["discord_update_activity", "discord_clear_activity"]);
    expect(discordActivityActive()).toBe(false);
  } finally {
    restore();
  }
});
