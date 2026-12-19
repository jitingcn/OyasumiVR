import { expect, open, test } from "nsh/test";
import { parseChangelog } from "./changelog";
import { formatHotkeyDisplay, resolveCapturedKey } from "./HotkeySelectorModal";

const openSettingsHarness = (notificationsAllowed = true) =>
  open("./settings.fixture.tsx", {
    width: 1280,
    height: 960,
    platform: "linux",
    reducedMotion: true,
    modules: {
      nsh: {
        "Notifications.permission": () => "default",
        "Notifications.requestPermission": () => notificationsAllowed ? "granted" : "denied",
      },
      "nsh/desktop": {
        "GlobalShortcut.register": (shortcut: string) => shortcut !== "ctrl+shift+x",
        "GlobalShortcut.unregister": () => undefined,
        "GlobalShortcut.unregisterAll": () => undefined,
      },
    },
  });

test("SettingsGeneralPage switches language via LanguagePickerModal, validates Lighthouse Console, and toggles admin permissions", async () => {
  const app = await openSettingsHarness();
  await app.waitFor("text:General Settings");
  await app.waitFor("id:general-language-select");

  // Open LanguagePickerModal, search for Japanese, and select it
  await app.press("id:general-language-select");
  await app.waitFor("id:general-language-picker-modal");
  await app.type("id:language-picker-search", "japan");
  await app.waitFor("id:language-picker-option-ja");
  await app.press("id:language-picker-option-ja");
  await app.waitFor("id:general-language-picker-modal", { state: "gone" });

  await app.waitFor("text:一般設定");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Lang:ja")));

  // Switch back to English so subsequent labels stay predictable
  await app.press("id:general-language-select");
  await app.waitFor("id:general-language-picker-modal");
  await app.press("id:language-picker-option-en");
  await app.waitFor("text:General Settings");

  // Verify Lighthouse Console path validation and Administrative Permissions switch
  await app.scroll("id:settings-general-page", 700);
  await app.waitFor("id:general-lighthouse-console-path-input");
  await app.clear("id:general-lighthouse-console-path-input");
  await app.type(
    "id:general-lighthouse-console-path-input",
    "C:\\valid\\lighthouse_console.exe"
  );
  await app.press("id:general-lighthouse-console-validate-btn");
  await app.waitFor("id:general-lighthouse-console-status-alert");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("found and is working correctly"))
  );

  await app.scroll("id:settings-general-page", 400);
  await app.waitFor("id:general-admin-privileges-switch");
  await app.press("id:general-admin-privileges-switch");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Elevated:true")));
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("elevated_features_enable"))
  );
});

test("SettingsNotificationsPage selects provider, toggles types, and plays test notification sound", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-notifications");
  await app.waitFor("id:settings-notifications-page");

  await app.press("label:Notification Provider");
  await app.waitFor("text:XSOverlay");
  await app.waitFor("text:Desktop");
  await app.press("text:XSOverlay");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Provider:XSOVERLAY")));

  await app.press("id:notif-type-SLEEP_MODE_ENABLED");
  await app.press("id:notif-test-btn");

  await app.waitUntil(() => app.texts().some((line) => line.includes("play_sound")));
});

test("Desktop notifications require permission and fall back to the VR overlay when denied", async () => {
  for (const allowed of [true, false]) {
    const app = await openSettingsHarness(allowed);
    await app.press("id:nav-notifications");
    await app.press("label:Notification Provider");
    await app.press("text:XSOverlay");
    await app.waitUntil(() => app.texts().some((line) => line.includes("Provider:XSOVERLAY")));
    await app.press("label:Notification Provider");
    await app.press("text:Desktop");
    const expected = allowed ? "DESKTOP" : "OYASUMIVR";
    await app.waitUntil(() => app.texts().some((line) => line.includes(`Provider:${expected}`)));
  }
});

test("SettingsHotkeysPage records a live hotkey via modal, formats Super on Windows, and clears binding", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-hotkeys");
  await app.waitFor("id:settings-hotkeys-page");
  await app.waitFor("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");

  // Open live key-capture modal, press Escape to verify cancel
  await app.press("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitFor("id:hotkey-selector-modal");
  await app.keyboard.press("escape");
  await app.waitFor("id:hotkey-selector-modal", { state: "gone" });

  // Open again and record Ctrl+Shift+S via auto-focused live keyDown (500ms success hold)
  await app.press("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitFor("id:hotkey-selector-modal");
  await app.keyboard.press("ctrl+shift+s");
  await app.waitFor("id:hotkey-selector-modal", { state: "gone" });

  await app.waitFor("id:hotkey-pill-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitUntil(() => app.texts().some((line) => line === "Ctrl+Shift+S"));

  await app.press("id:hotkey-select-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitFor("id:hotkey-selector-modal");
  await app.keyboard.press("ctrl+shift+x");
  await app.waitFor("id:hotkey-register-error");
  await app.keyboard.press("escape");
  await app.waitFor("id:hotkey-selector-modal", { state: "gone" });
  await app.waitFor("text:Ctrl+Shift+S");

  // Clear binding via joined close button
  await app.press("id:hotkey-clear-HOTKEY_TOGGLE_SLEEP_MODE");
  await app.waitUntil(() => !app.texts().some((line) => line === "Ctrl+Shift+S"));
  await app.waitFor("id:hotkey-pill-HOTKEY_TOGGLE_SLEEP_MODE", { state: "gone" });

  // Unit checks for key resolution and Windows Super -> Win display formatting
  expect(resolveCapturedKey({ key: "!", code: "Digit1" })).toBe("1");
  expect(formatHotkeyDisplay("Ctrl+Super+S", "windows")).toBe("Ctrl+Win+S");
  expect(formatHotkeyDisplay("Ctrl+Super+S", "linux")).toBe("Ctrl+Super+S");
});

test("SettingsOscPage validates custom host with debounce, auto-disables CUSTOM on invalid input, and toggles OSC server", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-osc");
  await app.waitFor("id:settings-osc-page");
  await app.waitUntil(() => app.texts().some((line) => line.includes("OscEnabled:true")));

  // Enable CUSTOM target with default 127.0.0.1:9000 -> matches oscVrchatAddress() -> duplicate warning shows
  await app.press("id:osc-target-custom-switch");
  await app.waitUntil(() => app.texts().some((line) => line.includes("CUSTOM")));
  await app.waitFor("id:osc-duplicate-warning");

  // Enter an invalid host and confirm debounced validation auto-disables CUSTOM
  await app.clear("id:osc-custom-host-input");
  await app.type("id:osc-custom-host-input", "invalid host");
  await app.waitFor("id:osc-host-validation-error");
  await app.waitUntil(() => !app.texts().some((line) => line.includes("CUSTOM")));

  // Enter valid non-local host -> clears error & duplicate warning stays hidden
  await app.clear("id:osc-custom-host-input");
  await app.type("id:osc-custom-host-input", "192.168.1.50");
  await app.waitFor("id:osc-host-validation-error", { state: "gone" });
  await app.waitUntil(() => app.texts().some((line) => line.includes("osc_valid_addr")));

  // Toggle Advanced Options OSC Server switch (positioned last)
  await app.press("id:osc-server-enabled-switch");
  await app.waitUntil(() => app.texts().some((line) => line.includes("OscEnabled:false")));
});

test("SettingsIntegrationsPage manages Providers (VRChat, Pulsoid reveal, MqttConfigModal), VRCX switches, and Discord tab", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-integrations");
  await app.waitFor("id:settings-integrations-page");
  await app.waitFor("id:integration-providers-list");

  // VRChat connect opens vrchatLogin modal
  await app.press("id:vrc-login-btn");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Modal:vrchatLogin")));

  // Pulsoid copy link fires toast & connect dialog authenticates with obfuscated click-to-reveal username
  await app.press("id:pulsoid-copy-url-btn");
  await app.waitFor("text:Open the link in your browser to connect Pulsoid.");

  await app.press("id:pulsoid-connect-btn");
  await app.waitFor("id:pulsoid-connect-modal");
  await app.press("id:pulsoid-token-connect-btn");
  await app.waitFor("text:Could not verify your Pulsoid token. Check the token and your connection.");
  await app.type("id:pulsoid-token-input", "test-pulsoid-token");
  await app.press("id:pulsoid-token-connect-btn");
  await app.waitFor("id:pulsoid-connect-modal", { state: "gone" });

  await app.waitFor("id:pulsoid-username-reveal");
  await app.waitFor("text:72 BPM");
  await app.press("id:pulsoid-username-reveal");
  await app.waitFor("text:pulsoid_tester");

  await app.press("id:pulsoid-disconnect-btn");
  await app.waitFor("id:pulsoid-connect-btn");

  // Home Assistant opens MqttConfigModal, configures host+port, and saves+connects
  await app.press("id:mqtt-configure-btn");
  await app.waitFor("id:mqtt-config-modal");
  await app.press("id:mqtt-enabled-switch");
  await app.type("id:mqtt-host-input", "homeassistant.local");
  await app.type("id:mqtt-port-input", "1884");
  await app.press("id:mqtt-save-btn");
  await app.waitFor("id:mqtt-config-modal", { state: "gone" });

  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Mqtt:true/homeassistant.local:1884"))
  );
  await app.waitFor("id:mqtt-connected-info");

  // VRCX tab uses switches
  await app.press("text:VRCX");
  await app.waitFor("id:integration-vrcx-card");
  await app.press("id:vrcx-log-Invites");

  // Discord tab updates activity mode and VRC-only switch
  await app.press("text:Discord");
  await app.waitFor("id:integration-discord-card");
  await app.press("label:Discord Rich Presence");
  await app.waitFor("text:Only while asleep");
  await app.press("text:Only while asleep");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Discord:ONLY_ASLEEP"))
  );
  await app.press("id:discord-vrc-only-switch");
});

test("SettingsUpdatesPage renders version card without DEV check button and collapsible changelog timeline", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-updates");
  await app.waitFor("id:settings-updates-page");
  await app.waitFor("id:updates-version-badge");
  await app.waitFor("id:updates-status-message");
  await app.waitFor("id:updates-changelog-timeline");

  // Check button is hidden on DEV builds
  await app.waitFor("id:updates-check-btn", { state: "gone" });

  // First release (Unreleased / Upcoming) is expanded by default and toggles cleanly
  await app.waitFor("text:Upcoming");
  await app.waitFor("id:changelog-body-Unreleased");
  await app.press("id:changelog-toggle-Unreleased");
  await app.waitFor("id:changelog-body-Unreleased", { state: "gone" });

  // Expanding a versioned release shows its entries
  await app.press("id:changelog-toggle-26.11.3");
  await app.waitFor("id:changelog-body-26.11.3");

  // Parser unit test
  const parsed = parseChangelog(
    [
      "## [Unreleased]",
      "### Added",
      "- Added feature A",
      "  - Nested detail",
      "### Fixed",
      "- Fixed [issue](https://example.com)",
      "## [1.0.0]",
      "### Changed",
      "- Changed **something**",
    ].join("\n")
  );
  expect(parsed.length).toBe(2);
  expect(parsed[0].unreleased).toBe(true);
  expect(parsed[0].entryCount).toBe(2);
  expect(parsed[0].sections[0].items[0].children[0].text).toBe("Nested detail");
  expect(parsed[0].sections[1].items[0].text).toBe("Fixed issue");
  expect(parsed[1].latest).toBe(true);
  expect(parsed[1].sections[0].items[0].text).toBe("Changed something");
});

test("SettingsTranslationAndDataPage supports selective clearing, checkpoints, and translation links", async () => {
  const app = await openSettingsHarness();

  // Change language to ja first via LanguagePickerModal
  await app.press("id:general-language-select");
  await app.waitFor("id:general-language-picker-modal");
  await app.press("id:language-picker-option-ja");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Lang:ja")));

  await app.press("id:nav-data");
  await app.waitFor("id:settings-translation-data-page");

  // Translation section is first; navigate to Translation Editor works
  await app.waitFor("id:translation-tools-card");
  await app.press("id:nav-translation-editor-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Route:translationEditor"))
  );

  // Selective clearing: pick only imageCache + logs -> does NOT reset language
  expect(app.enabled("id:data-clear-btn")).toBe(false);
  await app.press("id:data-category-imageCache");
  await app.press("id:data-category-logs");
  expect(app.enabled("id:data-clear-btn")).toBe(true);

  await app.press("id:data-clear-btn");
  await app.waitFor("id:data-clear-confirm-dialog");
  await app.press("id:data-clear-confirm-dialog >> text:データクリア");
  await app.waitFor("id:data-clear-confirm-dialog", { state: "gone" });
  await app.waitUntil(() =>
    app.texts().some(
      (line) => line.includes("clean_image_cache") && line.includes("clear_log_files")
    )
  );
  await app.waitUntil(() => app.texts().some((line) => line.includes("Lang:ja")));

  // Store checkpoints create & restore
  await app.scroll("id:settings-translation-data-page", 700);
  await app.press("id:data-create-checkpoint-btn");
  await app.waitFor("id:checkpoint-row-cp-1");
  await app.press("id:checkpoint-restore-cp-1");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("store_safety_read_checkpoint"))
  );
});

test("Clearing all data offers a restart after committing defaults", async () => {
  const app = await openSettingsHarness();
  await app.press("id:nav-data");
  await app.waitFor("id:settings-translation-data-page");
  await app.press("id:data-category-all");
  await app.press("id:data-clear-btn");
  await app.waitFor("id:data-clear-confirm-dialog");
  await app.press("id:data-clear-confirm-dialog >> text:Clear Data");
  await app.waitFor("id:data-relaunch-dialog");
  await app.press("id:data-relaunch-confirm-btn");
  await app.waitFor("id:data-relaunch-dialog", { state: "gone" });
});

test("SettingsTroubleshootingPage renders 3 upstream tabs, live OSC/sidecar tiles, gated manifest tool, and 1-click DebugReportModal", async () => {
  const app = await openSettingsHarness();
  await app.press("id:harness-seed-diag");
  await app.press("id:nav-troubleshooting");
  await app.waitFor("id:settings-troubleshooting-page");

  // Status tab: Support card + upstream status tiles including OSC timing & admin failure detail
  await app.waitFor("id:troubleshooting-support-card");
  await app.waitFor("id:status-tile-openvr");
  await app.waitFor("id:status-tile-hmd");
  await app.waitFor("id:status-tile-osc");
  await app.waitFor("id:status-tile-sidecar");
  await app.waitFor("id:status-detail-sidecar");
  await app.waitFor("id:status-tile-vrchat");
  await app.waitFor("id:status-tile-lighthouse");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Last message")));

  // Copy version works
  await app.press("id:troubleshoot-copy-version-btn");
  await app.waitFor("text:Copied to clipboard");

  // 1-click DebugReportModal flow: VRChat toggle auto-expands privacy detail, upload returns DBG-7742 and auto-discards zip
  await app.press("id:troubleshoot-open-debug-report-btn");
  await app.waitFor("id:debug-report-modal");
  await app.waitFor("id:debug-report-vrchat-detail", { state: "gone" });
  await app.press("id:debug-report-vrchat-switch");
  await app.waitFor("id:debug-report-vrchat-detail");

  await app.press("id:debug-report-upload-btn");
  await app.waitFor("id:debug-report-done-panel");
  await app.waitFor("text:DBG-7742");
  await app.waitFor("id:debug-report-discord-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("debug_report_discard"))
  );
  await app.press("id:debug-report-close-btn");
  await app.waitFor("id:debug-report-modal", { state: "gone" });

  // Recent code row is now visible on Status tab
  await app.waitFor("id:troubleshoot-recent-code-row");
  await app.waitFor("text:DBG-7742");

  // REPORT_TOO_LARGE handling shows tooLarge step with Save to file
  await app.press("id:harness-toggle-too-large");
  await app.press("id:troubleshoot-open-debug-report-btn");
  await app.waitFor("id:debug-report-modal");
  await app.press("id:debug-report-upload-btn");
  await app.waitFor("id:debug-report-too-large-panel");
  await app.press("id:debug-report-save-btn");
  await app.waitFor("id:debug-report-modal", { state: "gone" });
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("debug_report_save"))
  );

  // Tools tab: Reregister Manifest disabled until OpenVR is INITIALIZED
  await app.press("text:Tools");
  await app.waitFor("id:troubleshooting-tools-card");
  expect(app.enabled("id:troubleshoot-reregister-manifest-btn")).toBe(false);
  await app.press("id:harness-init-openvr");
  await app.waitUntil(() => app.enabled("id:troubleshoot-reregister-manifest-btn"));
  await app.press("id:troubleshoot-reregister-manifest-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("openvr_reregister_manifest"))
  );

  // Tweaks tab: toggle OpenVR Init Delay Fix
  await app.press("text:Tweaks");
  await app.waitFor("id:troubleshooting-tweaks-card");
  await app.press("id:troubleshoot-init-delay-fix-switch");
  await app.waitUntil(() => app.texts().some((line) => line.includes("DelayFix:true")));
});
