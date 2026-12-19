import { expect, open, test } from "nsh/test";
import { APP_SETTINGS_DEFAULT } from "./src/models/settings";
import { VRCHAT_ACCOUNT_SECRET_EMPTY } from "./src/models/vrchat-api-settings";

type Invoke = (command: string, args?: Record<string, unknown>) => unknown;

const openApp = (invoke?: Invoke, options?: { notifications?: string[]; clock?: { time: number }; onRestart?: () => void }) =>
  open("./App.tsx", {
    clock: options?.clock,
    width: 1280,
    height: 840,
    platform: "linux",
    reducedMotion: true,
    modules: {
      "nsh/desktop": {
        ...(options?.onRestart ? { "Application.restart": options.onRestart } : {}),
        "GlobalShortcut.register": () => true,
        "GlobalShortcut.unregister": () => undefined,
        "GlobalShortcut.unregisterAll": () => undefined,
      },
      nsh: {
        "Notifications.show": (notification: { body: string }) => {
          options?.notifications?.push(notification.body);
          return true;
        },
      },
      "oyasumi-native": {
        "OyasumiNative.initCore": async () => undefined,
        "OyasumiNative.invoke": async (command: string, args?: Record<string, unknown>) => {
          if (command === "osc_valid_addr") return true;
          if (command === "store_safety_list_checkpoints") return [];
          return invoke?.(command, args) ?? null;
        },
        "OyasumiNative.syncOverlayState": () => undefined,
        "OyasumiNative.onEvent": () => () => undefined,
      },
    },
  });

test("An unreadable event log blocks the shell and lets the user restart or quit without writing", async () => {
  const writes: string[] = [];
  let restarted = false;
  const app = await openApp((command, args) => {
    if (command === "read_store_json") {
      if (args?.storeName === "event_log.dat") throw new Error("locked");
      if (args?.storeName === "settings.dat") {
        return { APP_SETTINGS: { ...APP_SETTINGS_DEFAULT, userLanguagePicked: true, startInSystemTray: true } };
      }
    }
    if (command === "write_store_json" || command === "store_safety_replace_store" || command === "store_safety_save_snapshot") {
      writes.push(command);
    }
    return null;
  }, { onRestart: () => { restarted = true; } });
  await app.waitFor("id:startup-restart");
  expect(app.shows("id:desktop-shell")).toBe(false);
  expect(app.shows("id:overview-page")).toBe(false);
  expect(app.shows("id:first-run-onboarding-modal")).toBe(false);
  await app.press("id:startup-restart");
  await app.waitUntil(() => restarted);
  await app.press("id:startup-quit");
  await app.waitUntil(() => app.quit());
  expect(writes).toEqual([]);
});

test("developer tools open on the third click and stop pose streaming when leaving the tab", async () => {
  const live: unknown[] = [];
  const previews: unknown[] = [];
  const app = await openApp((command, args) => {
    if (command === "sleeping_pose_set_debug") live.push(args?.enabled);
    if (command === "sleeping_pose_debug_preview") previews.push(args?.quaternion);
    return null;
  });
  await app.waitFor("id:first-run-onboarding-modal");
  await app.press("id:onboarding-lang-en");
  await app.waitFor("id:overview-page");
  await app.press("id:shell-logo");
  await app.press("id:shell-logo");
  expect(app.shows("id:developer-debug")).toBe(false);
  await app.press("id:shell-logo");
  await app.waitFor("id:debug-record");
  await app.press("id:debug-record");
  await app.waitFor("text:Stop recording");
  await app.press("id:debug-record");
  await app.press("text:Sleeping pose");
  await app.waitFor("id:debug-source");
  expect(live).toEqual([true]);
  expect(previews).toEqual([[0, 0, 0, 1]]);
  await app.press("text:Toasts");
  await app.waitFor("text:Test countdown");
  expect(live).toEqual([true, false]);
  await app.press("text:Test countdown");
  await app.press("text:Cancel");
  expect(app.shows("text:Countdown · 10 s")).toBe(false);
});

test("OyasumiVR mounts DesktopShell, navigates across all route groups, and toggles Sleep Mode", async () => {
  const app = await openApp();
  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:first-run-onboarding-modal");
  await app.press("id:onboarding-lang-en");
  await app.waitFor("id:first-run-onboarding-modal", { state: "gone" });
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

test("Tray startup stays hidden until reopen, then delivers sleep changes to the desktop", async () => {
  const notifications: string[] = [];
  const app = await openApp((command, args) => {
    if (command === "read_store_json" && args?.storeName === "settings.dat") {
      return {
        APP_SETTINGS: {
          ...APP_SETTINGS_DEFAULT,
          startInSystemTray: true,
          userLanguagePicked: true,
          notificationProvider: "DESKTOP",
        },
      };
    }
    return null;
  }, { notifications });
  expect(app.window("main").state()?.visible ?? false).toBe(false);
  expect(app.quit()).toBe(false);
  await app.reopen();
  await app.waitFor("id:desktop-shell");
  await app.press("id:status-sleep-toggle");
  await app.waitUntil(() => notifications.includes("Sleep mode has been enabled"));
});

test("Offline startup retries the saved VRChat session after a minute and opens the verification form", async () => {
  let attempts = 0;
  const app = await openApp((command, args) => {
    if (command === "read_store_json" && args?.storeName === "settings.dat") {
      return {
        APP_SETTINGS: { ...APP_SETTINGS_DEFAULT, userLanguagePicked: true },
        VRCHAT_API: {
          version: 7,
          activeProfileId: "saved",
          profiles: [{ id: "saved", username: "sleeper", protectedSecret: "sealed" }],
        },
      };
    }
    if (command === "unprotect_secret" && args?.secret === "sealed") {
      return JSON.stringify({ ...VRCHAT_ACCOUNT_SECRET_EMPTY, authCookie: "stored-session" });
    }
    if (command === "http_request" && String(args?.url).endsWith("/auth/user")) {
      if (++attempts === 1) throw new Error("offline");
      return { status: 200, headers: [], body: JSON.stringify({ requiresTwoFactorAuth: ["totp"] }) };
    }
    return null;
  }, { clock: { time: Date.now() } });
  await app.waitUntil(() => attempts === 1);
  await app.clock!.fastForward(59_000);
  expect(attempts).toBe(1);
  expect(app.shows("id:vrchat-login-modal")).toBe(false);
  await app.clock!.fastForward(1_000);
  await app.waitFor("id:vrc-2fa-form");
  expect(attempts).toBe(2);
});

test("An immediate quit saves the chosen language and permits a retry after a write failure", async () => {
  let rejectWrite = false;
  let saved: { APP_SETTINGS?: { userLanguagePicked: boolean } } = {};
  const app = await openApp((command, args) => {
    if (command === "write_store_json" && args?.storeName === "settings.dat") {
      if (rejectWrite) throw new Error("disk full");
      saved = args.value as typeof saved;
    }
    return null;
  });
  await app.waitFor("id:first-run-onboarding-modal");
  rejectWrite = true;
  await app.press("id:onboarding-lang-en");
  await app.quitRequest();
  await app.waitUntil(() => app.texts().some((text) => text.includes("could not save changes")));
  expect(app.quit()).toBe(false);
  rejectWrite = false;
  await app.quitRequest();
  await app.waitUntil(() => app.quit());
  expect(saved.APP_SETTINGS?.userLanguagePicked).toBe(true);
});

test("OyasumiVR switches locales live from General Settings and supports close-to-tray reopen", async () => {
  const app = await openApp();
  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:first-run-onboarding-modal");
  await app.press("id:onboarding-lang-en");
  await app.waitFor("id:first-run-onboarding-modal", { state: "gone" });

  await app.press("id:nav-group-settings");
  await app.press("id:nav-settingsGeneral");
  await app.waitFor("id:settings-general-page");

  // Switch locale live en -> ja -> cn -> en via General Settings searchable LanguagePickerModal
  await app.press("id:general-language-select");
  await app.waitFor("id:general-language-picker-modal");
  await app.press("id:language-picker-option-ja");
  await app.waitFor("text:一般設定");

  await app.press("id:general-language-select");
  await app.waitFor("id:general-language-picker-modal");
  await app.press("id:language-picker-option-cn");
  await app.waitFor("text:语言");

  await app.press("id:general-language-select");
  await app.waitFor("id:general-language-picker-modal");
  await app.press("id:language-picker-option-en");
  await app.waitFor("text:General Settings");

  // Enable close-to-tray, close window via titlebar button, confirm app stays running and reopens
  await app.press("id:general-exit-tray-switch");
  await app.press("id:shell-window-close");
  expect(app.quit()).toBe(false);

  await app.reopen();
  await app.waitFor("id:desktop-shell");
});
