import { expect, open, test } from "nsh/test";

const openApp = () =>
  open("./App.tsx", {
    width: 1280,
    height: 840,
    platform: "linux",
    reducedMotion: true,
    modules: {
      "nsh/desktop": {
        "GlobalShortcut.register": () => true,
        "GlobalShortcut.unregister": () => undefined,
        "GlobalShortcut.unregisterAll": () => undefined,
      },
      "oyasumi-native": {
        "OyasumiNative.initCore": async () => undefined,
        "OyasumiNative.invoke": async (command: string) => {
          if (command === "osc_valid_addr") return true;
          if (command === "store_safety_list_checkpoints") return [];
          return null;
        },
        "OyasumiNative.syncOverlayState": () => undefined,
        "OyasumiNative.onEvent": () => () => undefined,
      },
    },
  });

test("OyasumiVR mounts DesktopShell, navigates across all route groups, and toggles Sleep Mode", async () => {
  const app = await openApp();
  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:overview-page");

  await app.press("id:status-sleep-toggle");
  await app.waitFor("id:overview-page");

  await app.press("id:status-pill-brightness");
  await app.waitFor("id:status-brightness-popover");
  await app.press("id:status-pill-brightness");
  await app.waitFor("id:status-brightness-popover", { state: "gone" });

  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");

  await app.press("id:nav-group-hardware");
  await app.press("id:nav-brightnessAutomations");
  await app.waitFor("id:brightness-automations-page");

  await app.press("id:nav-powerAutomations");
  await app.waitFor("id:power-automations-page");

  await app.press("id:nav-submenu-back");
  await app.press("id:nav-group-vrchat");
  await app.press("id:nav-oscAutomations");
  await app.waitFor("id:osc-automations-page");

  await app.press("id:nav-submenu-back");
  await app.press("id:nav-group-settings");
  await app.press("id:nav-settingsGeneral");
  await app.waitFor("id:settings-general-page");

  await app.press("id:nav-submenu-back");
  await app.press("id:nav-about");
  await app.waitFor("id:about-page");
});

test("OyasumiVR switches locales live from General Settings and supports close-to-tray reopen", async () => {
  const app = await openApp();
  await app.waitFor("id:desktop-shell");

  await app.press("id:nav-group-settings");
  await app.press("id:nav-settingsGeneral");
  await app.waitFor("id:settings-general-page");

  // Switch locale live en -> ja -> cn -> en via General Settings language selector
  await app.press("label:Language");
  await app.waitFor("text:日本語 (Japanese)");
  await app.press("text:日本語 (Japanese)");
  await app.waitFor("text:一般設定");

  await app.press("label:言語");
  await app.waitFor("text:简体中文 (Chinese (Simplified))");
  await app.press("text:简体中文 (Chinese (Simplified))");
  await app.waitFor("text:语言");

  await app.press("label:语言");
  await app.waitFor("text:English (English)");
  await app.press("text:English (English)");
  await app.waitFor("text:General Settings");

  // Enable close-to-tray, close window via titlebar button, confirm app stays running and reopens
  await app.press("id:general-exit-tray-switch");
  await app.press("id:shell-window-close");
  expect(app.quit()).toBe(false);

  await app.reopen();
  await app.waitFor("id:desktop-shell");
});
