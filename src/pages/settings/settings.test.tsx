import { expect, open, test } from "nsh/test";
import { resolveCapturedKey } from "./HotkeySelectorModal";

const openSettingsHarness = () =>
  open("./settings.fixture.tsx", {
    width: 1280,
    height: 960,
    platform: "linux",
    reducedMotion: true,
    modules: {
      "nsh/desktop": {
        "GlobalShortcut.register": () => true,
        "GlobalShortcut.unregister": () => undefined,
        "GlobalShortcut.unregisterAll": () => undefined,
      },
    },
  });

test("SettingsGeneralPage switches language live from en to ja and navigates to translationLoader", async () => {
  const app = await openSettingsHarness();
  await app.waitFor("text:General Settings");
  await app.waitFor("id:general-language-select");

  await app.press("label:Language");
  await app.waitFor("text:日本語 (Japanese)");
  await app.press("text:日本語 (Japanese)");

  await app.waitFor("text:一般設定");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Lang:ja")));

  await app.press("id:general-translation-loader-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Route:translationLoader"))
  );
});

test("SettingsNotificationsPage selects provider, toggles types, and sends test notification", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-notifications");
  await app.waitFor("id:settings-notifications-page");

  await app.press("label:Notification Provider");
  await app.waitFor("text:XSOverlay");
  await app.press("text:XSOverlay");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Provider:XSOVERLAY")));

  await app.press("id:notif-type-SLEEP_MODE_ENABLED");
  await app.press("id:notif-test-btn");

  await app.waitFor("id:notif-test-sent-badge");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("xsoverlay_send_message"))
  );
});

test("SettingsHotkeysPage records a live hotkey via modal and clears it", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-hotkeys");
  await app.waitFor("id:settings-hotkeys-page");
  await app.waitFor("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");

  // Open live key-capture modal, press Escape to verify cancel
  await app.press("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitFor("id:hotkey-selector-modal");
  await app.keyboard.press("escape");
  await app.waitFor("id:hotkey-selector-modal", { state: "gone" });

  // Open again and record Ctrl+Shift+S immediately via auto-focused live keyDown
  await app.press("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitFor("id:hotkey-selector-modal");
  await app.keyboard.press("ctrl+shift+s");
  await app.waitFor("id:hotkey-selector-modal", { state: "gone" });

  await app.waitFor("id:hotkey-pill-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitUntil(() =>
    app.texts().some((line) => line === "Ctrl+Shift+S")
  );

  // Clear binding via joined close button
  await app.press("id:hotkey-clear-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitUntil(() =>
    !app.texts().some((line) => line === "Ctrl+Shift+S")
  );
  await app.waitFor("id:hotkey-pill-HOTKEY_TOGGLE_SLEEP_MODE", { state: "gone" });

  // Shifted printable keys like Shift+1 (key: "!", code: "Digit1") resolve via physical code
  expect(resolveCapturedKey({ key: "!", code: "Digit1" })).toBe("1");
});

test("SettingsOscPage toggles OSC server and validates custom target address", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-osc");
  await app.waitFor("id:settings-osc-page");
  await app.waitUntil(() => app.texts().some((line) => line.includes("OscEnabled:true")));

  await app.press("id:osc-server-enabled-switch");
  await app.waitUntil(() => app.texts().some((line) => line.includes("OscEnabled:false")));

  await app.press("id:osc-target-custom-checkbox");
  await app.clear("id:osc-custom-host-input");
  await app.type("id:osc-custom-host-input", "invalid host");
  await app.waitFor("text:Please enter a valid hostname or IP address");

  await app.clear("id:osc-custom-host-input");
  await app.type("id:osc-custom-host-input", "192.168.1.50");
  await app.waitFor("text:192.168.1.50:9000");
  await app.waitUntil(() => app.texts().some((line) => line.includes("osc_valid_addr")));
});

test("SettingsIntegrationsPage manages VRChat, Pulsoid, MQTT, and Discord/VRCX settings", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-integrations");
  await app.waitFor("id:settings-integrations-page");

  await app.press("id:vrc-login-btn");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Modal:vrchatLogin")));

  await app.press("text:Pulsoid");
  await app.waitFor("id:integration-pulsoid-card");
  await app.type("id:pulsoid-token-input", "test-pulsoid-token");
  await app.press("id:pulsoid-token-connect-btn");
  await app.waitFor("text:72 BPM");
  await app.press("id:pulsoid-disconnect-btn");
  await app.waitFor("text:-- BPM");

  await app.press("text:Home Assistant (over MQTT)");
  await app.waitFor("id:integration-mqtt-card");
  await app.press("id:mqtt-enabled-switch");
  await app.type("id:mqtt-host-input", "homeassistant.local");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Mqtt:true/homeassistant.local"))
  );
  await app.press("id:mqtt-reconnect-btn");
  await app.waitFor("text:MQTT: 14");

  await app.press("text:Discord & VRCX");
  await app.waitFor("id:integration-discord-card");
  await app.press("label:Discord Rich Presence");
  await app.waitFor("text:Only while asleep");
  await app.press("text:Only while asleep");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Discord:ONLY_ASLEEP"))
  );
  await app.press("id:discord-vrc-only-switch");
  await app.press("id:vrcx-log-Invites");
});

test("SettingsUpdatesPage displays version, build flavour, and disabled updater alert", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-updates");
  await app.waitFor("id:settings-updates-page");
  await app.waitFor("id:updates-version-badge");
  await app.waitFor("id:updates-disabled-alert");
  expect(app.enabled("id:updates-check-btn")).toBe(false);
});

test("SettingsTranslationAndDataPage creates checkpoints, restores, and guards reset with AlertDialog", async () => {
  const app = await openSettingsHarness();
  await app.press("label:Language");
  await app.waitFor("text:日本語 (Japanese)");
  await app.press("text:日本語 (Japanese)");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Lang:ja")));

  await app.press("id:nav-data");
  await app.waitFor("id:settings-translation-data-page");

  await app.press("id:data-create-checkpoint-btn");
  await app.waitFor("id:checkpoint-row-cp-1");
  await app.press("id:checkpoint-restore-cp-1");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("store_safety_read_checkpoint"))
  );

  await app.press("id:data-reset-all-btn");
  await app.waitFor("id:data-reset-confirm-dialog");
  await app.press("id:data-reset-confirm-dialog >> text:データクリア");
  await app.waitFor("id:data-reset-confirm-dialog", { state: "gone" });
  await app.waitUntil(() => app.texts().some((line) => line.includes("Lang:en")));

  await app.press("id:nav-translation-editor-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Route:translationEditor"))
  );
});

test("SettingsTroubleshootingPage runs maintenance tools and completes DebugReportModal flow", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-troubleshooting");
  await app.waitFor("id:settings-troubleshooting-page");

  await app.waitFor("id:status-tile-openvr");
  await app.waitFor("id:status-tile-osc");
  await app.waitFor("id:status-tile-sidecar");
  await app.waitFor("id:status-tile-vrchat");
  await app.waitFor("id:status-tile-lighthouse");
  await app.waitFor("id:status-tile-store");

  await app.press("id:troubleshoot-clear-image-cache-btn");
  await app.waitUntil(() => app.texts().some((line) => line.includes("clean_image_cache")));

  await app.press("id:troubleshoot-clear-logs-btn");
  await app.waitUntil(() => app.texts().some((line) => line.includes("clear_log_files")));

  await app.press("id:troubleshoot-reregister-manifest-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("openvr_reregister_manifest"))
  );

  await app.scroll("id:settings-troubleshooting-page", 220);
  await app.press("id:troubleshoot-init-delay-fix-switch");
  await app.waitUntil(() => app.texts().some((line) => line.includes("DelayFix:true")));

  await app.press("id:troubleshoot-reset-lighthouse-btn");
  await app.waitUntil(() => app.texts().some((line) => line.includes("lighthouse_reset")));

  await app.scroll("id:settings-troubleshooting-page", -220);
  await app.press("id:troubleshoot-open-debug-report-btn");
  await app.waitFor("id:debug-report-modal");
  await app.press("id:debug-report-steamvr-switch");
  await app.press("id:debug-report-vrchat-switch");
  await app.press("id:debug-report-generate-btn");

  await app.waitFor("id:debug-report-ready-panel");
  await app.press("id:debug-report-save-btn");
  await app.waitFor("id:debug-report-saved-alert");

  await app.press("id:debug-report-upload-btn");
  await app.waitFor("text:DBG-7742");

  await app.press("id:debug-report-discard-btn");
  await app.waitFor("id:debug-report-generate-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("debug_report_discard"))
  );
});
