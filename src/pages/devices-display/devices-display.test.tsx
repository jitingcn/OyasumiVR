import { expect, open, test } from "nsh/test";

const openHarness = () =>
  open("./devices-display.fixture.tsx", {
    width: 1280,
    height: 920,
    platform: "linux",
    reducedMotion: true,
  });

test("Device Manager shows grouped devices, Lighthouse V2 force-on confirm, V1 wizard, and tag management", async () => {
  const app = await openHarness();

  await app.waitFor("id:device-manager-page");
  await app.waitFor("id:dm-group-HMD");
  await app.waitFor("id:dm-group-CONTROLLER");
  await app.waitFor("id:dm-group-TRACKER");
  await app.waitFor("id:dm-group-LIGHTHOUSE");
  await app.waitFor("text:84%");
  await app.waitFor("text:Primary Hand");

  // Tag filter is hidden when no tags exist
  expect(app.shows("id:dm-tag-filter-select")).toBe(false);

  // V2 Lighthouse has On, Standby, Sleep force buttons; clicking On while already On opens warning AlertDialog
  await app.waitFor("id:dm-lh-on-LH_lighthouseV2_LHB-01");
  await app.waitFor("id:dm-lh-standby-LH_lighthouseV2_LHB-01");
  await app.waitFor("id:dm-lh-sleep-LH_lighthouseV2_LHB-01");
  await app.press("id:dm-lh-on-LH_lighthouseV2_LHB-01");
  await app.waitFor("id:lh-force-on-confirm-dialog");
  await app.press("id:lh-force-on-confirm-dialog >> text:Cancel");
  await app.waitFor("id:lh-force-on-confirm-dialog", { state: "gone" });

  // V1 Lighthouse without identifier shows attention power button opening V1 ID wizard (and NEVER shows Standby)
  expect(app.shows("id:dm-lh-standby-LH_lighthouseV1_LHB-V1")).toBe(false);
  await app.press("id:dm-power-btn-LH_lighthouseV1_LHB-V1");
  await app.waitFor("id:lighthouse-v1-id-wizard-modal");
  await app.press("id:lv1-wizard-manual-btn");
  await app.type("id:lv1-wizard-manual-input", "A1B2C3D4");
  await app.press("id:lv1-wizard-verify-btn");
  await app.waitFor("id:lv1-wizard-success");
  await app.press("id:lv1-wizard-close-btn");
  await app.waitFor("id:lighthouse-v1-id-wizard-modal", { state: "gone" });

  // After setting V1 ID, V1 shows On & Sleep force buttons but STILL NEVER shows Standby
  await app.waitFor("id:dm-lh-on-LH_lighthouseV1_LHB-V1");
  await app.waitFor("id:dm-lh-sleep-LH_lighthouseV1_LHB-V1");
  expect(app.shows("id:dm-lh-standby-LH_lighthouseV1_LHB-V1")).toBe(false);

  // Switch to Tags tab and create a new tag
  await app.press("text:Tags");
  await app.waitFor("id:dm-tags-tab-panel");
  await app.type("id:dm-new-tag-input", "Sleep Trackers");
  await app.press("id:dm-create-tag-btn");
  await app.waitFor("text:Sleep Trackers");

  // Return to Devices tab: tag filter appears, clicking device row opens Bigscreen Beyond detail
  await app.press("text:Devices");
  await app.waitFor("id:dm-devices-tab-panel");
  await app.waitFor("id:dm-tag-filter-select");
  await app.press("id:dm-device-row-body-OVR_HMD_BSB-001");
  await app.waitFor("id:device-detail-page");
  await app.waitFor("id:device-detail-bsb-fan-settings");

  // Assign the created tag to BSB, navigate back via breadcrumb, and verify tag accent strip appears
  await app.press("label:Sleep Trackers");
  await app.press("id:device-detail-back-btn");
  await app.waitFor("id:device-manager-page");
  await app.waitFor("id:dm-device-tag-strip-OVR_HMD_BSB-001");
});

test("Device Detail renders BSB fan/display safety, OTHER_HMD alerts, inline rename, and Steam Frame pairing/unpair modals", async () => {
  const app = await openHarness();

  // Bigscreen Beyond detail: has HMD display settings and 2-row global fan safety (no duplicated live controls)
  await app.press("id:nav-detail-bsb");
  await app.waitFor("id:device-detail-hmd-display-card");
  await app.waitFor("id:device-detail-bsb-fan-settings");
  await app.waitFor("id:device-detail-bsb-safe-fan-switch");
  await app.waitFor("id:device-detail-bsb-overdrive-fan-switch");
  await app.waitFor("id:device-detail-last-seen-row");
  expect(app.shows("id:device-detail-bsb-fan-slider")).toBe(false);

  // OTHER_HMD detail: shows both unlistedHmd info alerts
  await app.press("id:nav-detail-other");
  await app.waitFor("id:device-detail-other-hmd-brightness-alert");
  await app.waitFor("id:device-detail-other-hmd-cct-alert");

  // Steam Frame detail: switch to Steam Frame tab and run guided pairing modal -> paired view -> unpair modal
  await app.press("id:nav-detail-sf");
  await app.waitFor("id:device-detail-tabs");

  // Inline click-to-rename in sticky device header
  await app.press("id:device-detail-name-btn");
  await app.waitFor("id:device-detail-nickname-input");
  await app.clear("id:device-detail-nickname-input");
  await app.type("id:device-detail-nickname-input", "Bedroom Frame");
  await app.press("id:device-detail-nickname-save");
  await app.waitFor("text:Bedroom Frame");

  // Open Steam Frame tab and launch guided SteamFramePairingModal
  await app.press("id:device-detail-tabs >> text:Steam Frame");
  await app.waitFor("id:device-detail-sf-pair-card");
  await app.press("id:device-detail-sf-pair-this-btn");
  await app.waitFor("id:steam-frame-pairing-modal");
  await app.press("id:sf-pairing-continue-btn"); // intro -> devmode
  await app.press("id:sf-pairing-continue-btn"); // devmode -> pairhost
  await app.press("id:sf-pairing-discover-btn"); // pairhost -> search -> found
  await app.waitFor("text:192.168.1.77");
  await app.press("id:sf-pairing-confirm-pair-btn"); // found -> pair -> setup -> success
  await app.waitFor("id:sf-pairing-success-text");
  await app.press("id:sf-pairing-done-btn");
  await app.waitFor("id:steam-frame-pairing-modal", { state: "gone" });

  // Paired Steam Frame tab now displays Helper & Pairing sections
  await app.waitFor("id:device-detail-steam-frame-paired");
  await app.waitFor("text:Version 1.2.0");

  // Open SteamFrameUnpairModal and confirm unpair
  await app.press("id:device-detail-sf-unpair-btn");
  await app.waitFor("id:steam-frame-unpair-modal");
  await app.waitFor("id:sf-unpair-confirm-btn");
  await app.press("id:sf-unpair-confirm-btn");
  await app.waitFor("id:steam-frame-unpair-modal", { state: "gone" });
  await app.waitFor("id:device-detail-sf-pair-card");
});

test("HMD Automations uses Bigscreen Beyond tab, compact fan sliders, and ColorPicker popover", async () => {
  const app = await openHarness();

  await app.press("id:nav-hmd");
  await app.waitFor("id:hmd-automations-page");
  await app.waitFor("id:hmd-automations-tabs");
  await app.waitFor("id:hmd-automations-bsb-fan-card");
  await app.waitFor("id:hmd-automations-bsb-rgb-card");
  expect(app.shows("id:hmd-automations-supported-hmds")).toBe(false);

  // Enable fan speed trigger
  await app.press("id:hmd-bsb-fan-switch-onSleepEnable");
  await app.waitUntil(() => app.texts().some((line) => line.includes("FanOn:1")));

  // Enable RGB trigger and select preset via ColorPicker popover
  await app.press("id:hmd-bsb-rgb-switch-onSleepEnable");
  await app.press("id:hmd-bsb-rgb-picker-onSleepEnable");
  await app.waitFor("id:hmd-bsb-rgb-picker-onSleepEnable-popover");
  await app.press("label:Cyan");
  await app.waitUntil(() => app.texts().some((line) => line.includes("Rgb:32,200,232")));
});

test("Brightness Automations shows HMD-connect indicators, interactive Mode Info modal, DurationInput, and mutual exclusion", async () => {
  const app = await openHarness();

  await app.press("id:nav-brightness");
  await app.waitFor("id:brightness-automations-page");
  await app.waitFor("id:brightness-events-card");
  expect(app.shows("id:brightness-event-detail-panel")).toBe(false);
  await app.waitFor("text:Mode:simple SleepEnable:off");

  // Open mode-info modal with interactive stage and close via Ok button
  await app.press("id:brightness-mode-info-btn");
  await app.waitFor("id:brightness-mode-info-modal");
  await app.waitFor("id:brightness-mode-info-stage");
  await app.waitFor("id:brightness-mode-info-simple-slider");
  await app.press("id:brightness-mode-info-close");
  await app.waitFor("id:brightness-mode-info-modal", { state: "gone" });

  // Switch to Advanced Mode
  await app.press("text:Advanced Mode");
  await app.waitFor("text:Mode:advanced SleepEnable:off");

  // Enable SLEEP_MODE_ENABLE -> becomes potential HMD-connect indicator
  await app.press("id:brightness-event-enable-SLEEP_MODE_ENABLE");
  await app.waitFor("text:Mode:advanced SleepEnable:on");
  await app.waitFor("id:brightness-hmd-connect-SLEEP_MODE_ENABLE");

  // Open detail panel and verify DurationInput & mutual-exclusion guard
  await app.press("id:brightness-event-edit-SLEEP_MODE_ENABLE");
  await app.waitFor("id:brightness-event-detail-panel");
  await app.waitFor("id:brightness-event-advanced-sliders-SLEEP_MODE_ENABLE");
  await app.waitFor("id:brightness-event-transition-time-SLEEP_MODE_ENABLE");

  expect(app.enabled("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE")).toBe(true);
  expect(app.enabled("id:brightness-event-change-cct-SLEEP_MODE_ENABLE")).toBe(true);

  await app.press("id:brightness-event-change-cct-SLEEP_MODE_ENABLE");
  await app.waitUntil(() => !app.enabled("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE"));
  await app.press("id:brightness-event-change-cct-SLEEP_MODE_ENABLE");
  await app.waitUntil(() => app.enabled("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE"));

  await app.press("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE");
  await app.waitUntil(() => !app.enabled("id:brightness-event-change-cct-SLEEP_MODE_ENABLE"));

  await app.press("id:brightness-detail-close-btn");
  await app.waitFor("id:brightness-event-detail-panel", { state: "gone" });
});

test("Resolution and Chaperone sliders update automation values cleanly", async () => {
  const app = await openHarness();

  // Resolution Automations
  await app.press("id:nav-resolution");
  await app.waitFor("id:resolution-automations-page");
  await app.waitFor("text:Res:50 Chap:0.00");

  await app.press("id:resolution-sleep-enable-enable-switch");
  const resBox = app.layout("id:resolution-sleep-enable-slider");
  expect(resBox).not.toBeNull();
  await app.drag("label:When I go to sleep Change the render resolution to", { x: 120, y: 0 });
  await app.waitUntil(() =>
    app.texts().some((line) => line.startsWith("Res:") && !line.startsWith("Res:50 "))
  );

  // Chaperone Automations (step=0.01)
  await app.press("id:nav-chaperone");
  await app.waitFor("id:chaperone-automations-page");
  await app.press("id:chaperone-sleep-enable-enable-switch");
  const chapBox = app.layout("id:chaperone-sleep-enable-slider");
  expect(chapBox).not.toBeNull();
  await app.drag("label:When I go to sleep Change the chaperone's fade distance to", {
    x: 120,
    y: 0,
  });
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Chap:") && !line.includes("Chap:0.00"))
  );
});

test("Frame Limiter renders 5+2 FrameLimiterSelector, adds Resonite, configures sleep trigger, and removes it", async () => {
  const app = await openHarness();

  await app.press("id:nav-frame-limiter");
  await app.waitFor("id:frame-limiter-page");
  await app.waitFor("id:frame-limiter-app-card-438100");
  await app.waitFor("id:frame-limiter-direct-438100");
  await app.waitFor("id:frame-limiter-hardware-info");
  expect(app.shows("id:frame-limiter-app-card-2519830")).toBe(false);

  // Open Add Application dialog and add Resonite in one click
  await app.press("id:frame-limiter-add-btn");
  await app.waitFor("id:frame-limiter-add-dialog");
  await app.press("id:frame-limiter-preset-2519830");

  await app.waitFor("id:frame-limiter-add-dialog", { state: "gone" });
  await app.waitFor("id:frame-limiter-app-card-2519830");
  await app.waitFor("text:Resonite");

  // Configure Resonite's onSleepEnable option via 5+2 FrameLimiterSelector (50% = option 1)
  await app.press("id:frame-limiter-onSleepEnable-2519830-opt-1");
  await app.waitUntil(() => app.texts().some((line) => line.includes("2519830=1")));

  // Clicking the same option again toggles it back to DISABLED
  await app.press("id:frame-limiter-onSleepEnable-2519830-opt-1");
  await app.waitUntil(() => app.texts().some((line) => line.includes("2519830=DISABLED")));

  // Checkbox toggles DISABLED -> 1 (50%)
  await app.press("id:frame-limiter-toggle-onSleepEnable-2519830");
  await app.waitUntil(() => app.texts().some((line) => line.includes("2519830=1")));

  // Direct live control sends openvr_set_app_framelimit
  await app.press("id:frame-limiter-direct-2519830-opt-2");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("openvr_set_app_framelimit"))
  );

  // Remove Resonite via red Remove link
  await app.press("id:frame-limiter-remove-2519830");
  await app.waitFor("id:frame-limiter-app-card-2519830", { state: "gone" });
});

test("Frame Limiter RTSS tab enables backend, requests elevation, configures VRChat limit, adds and removes Resonite", async () => {
  const app = await openHarness();

  await app.press("id:nav-frame-limiter");
  await app.waitFor("id:frame-limiter-page");
  await app.press("id:frame-limiter-tabs >> text:Software (RTSS)");
  await app.waitFor("id:frame-limiter-rtss-tab");

  await app.press("id:rtss-enable-switch");
  await app.waitFor("id:rtss-no-sidecar-alert");
  await app.press("id:rtss-enable-elevated-btn");
  await app.waitFor("id:rtss-status-alert");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Connected to verified RTSS"))
  );
  await app.waitFor("id:rtss-app-card-VRChat.exe");

  // Enable sleep trigger (defaults to 15 FPS) and switch to 20 FPS
  await app.press("id:rtss-toggle-onSleepEnable-VRChat.exe");
  await app.waitUntil(() => app.texts().some((line) => line.includes("VRChat.exe=15")));
  await app.press("id:rtss-onSleepEnable-VRChat.exe-opt-20");
  await app.waitUntil(() => app.texts().some((line) => line.includes("VRChat.exe=20")));

  // Direct live FPS button sends rtss_set_frame_limit
  await app.press("id:rtss-direct-VRChat.exe-15");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("rtss_set_frame_limit") && line.includes("15"))
  );

  // Add Resonite.exe from modal, verify non-ASCII custom profile is rejected, and remove Resonite
  await app.press("id:rtss-add-btn");
  await app.waitFor("id:rtss-add-dialog");
  await app.press("id:rtss-preset-Resonite.exe");
  await app.waitFor("id:rtss-add-dialog", { state: "gone" });
  await app.waitFor("id:rtss-app-card-Resonite.exe");
  await app.press("id:rtss-remove-Resonite.exe");
  await app.waitFor("id:rtss-app-card-Resonite.exe", { state: "gone" });

  // Reject non-ASCII custom executable name
  await app.press("id:rtss-add-btn");
  await app.waitFor("id:rtss-add-dialog");
  await app.press("text:Custom Executable");
  await app.waitFor("id:rtss-add-custom-profile");
  await app.type("id:rtss-add-custom-profile", "游戏.exe");
  await app.press("id:rtss-add-custom-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("valid ASCII executable filename"))
  );
  await app.press("id:rtss-add-cancel");
  await app.waitFor("id:rtss-add-dialog", { state: "gone" });

  // NotFound state reveals the RTSS installation guide with download and re-detect buttons.
  await app.type("id:rtss-path-input", "MISSING_RTSS");
  await app.press("id:rtss-verify-btn");
  await app.waitFor("id:rtss-install-guide");
  await app.waitFor("id:rtss-download-btn");
  await app.waitFor("id:rtss-redetect-btn");

  // NotRunning state (with auto-start off) reveals the Start RTSS button and connects on click.
  await app.press("id:rtss-autostart-switch");
  await app.type("id:rtss-path-input", "STOPPED_RTSS");
  await app.press("id:rtss-verify-btn");
  await app.waitFor("id:rtss-launch-btn");
  await app.press("id:rtss-launch-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("rtss_start"))
  );
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Connected to verified RTSS"))
  );
});
