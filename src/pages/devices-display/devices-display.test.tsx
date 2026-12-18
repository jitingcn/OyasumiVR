import { expect, open, test } from "nsh/test";

const openHarness = () =>
  open("./devices-display.fixture.tsx", {
    width: 1280,
    height: 920,
    platform: "linux",
    reducedMotion: true,
  });

test("Device Manager switches tabs, shows grouped live devices, and creates a tag", async () => {
  const app = await openHarness();

  await app.waitFor("id:device-manager-page");
  await app.waitFor("id:dm-group-HMD");
  await app.waitFor("id:dm-group-CONTROLLER");
  await app.waitFor("id:dm-group-TRACKER");
  await app.waitFor("id:dm-group-LIGHTHOUSE");
  await app.waitFor("text:84%");
  // Tag filter is hidden when no tags exist
  expect(app.shows("id:dm-tag-filter-select")).toBe(false);

  // Trigger Bluetooth scan
  await app.press("id:dm-scan-bluetooth-btn");
  await app.waitUntil(() => app.texts().some((line) => line.includes("lighthouse_start_scan")));

  // Switch to Tags tab and create a new tag
  await app.press("text:Tags");
  await app.waitFor("id:dm-tags-tab-panel");
  await app.type("id:dm-new-tag-input", "Sleep Trackers");
  await app.press("id:dm-create-tag-btn");
  await app.waitFor("text:Sleep Trackers");

  // Return to Devices tab: tag filter now appears, and clicking device row opens Bigscreen Beyond detail
  await app.press("text:Devices");
  await app.waitFor("id:dm-devices-tab-panel");
  await app.waitFor("id:dm-tag-filter-select");
  await app.press("id:dm-device-row-body-OVR_HMD_BSB-001");
  await app.waitFor("id:device-detail-page");
  await app.waitFor("id:device-detail-bsb-section");
});

test("Device Detail renders Bigscreen Beyond and Steam Frame panels with interactive controls", async () => {
  const app = await openHarness();

  // Bigscreen Beyond detail
  await app.press("id:nav-detail-bsb");
  await app.waitFor("id:device-detail-bsb-section");
  await app.waitFor("id:device-detail-hmd-display-card");
  await app.waitFor("id:device-detail-bsb-fan-slider");
  await app.waitFor("id:device-detail-bsb-preset-cyan");

  await app.press("id:device-detail-bsb-preset-cyan");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("bigscreen_beyond_set_led_color"))
  );

  // Steam Frame detail
  await app.press("id:nav-detail-sf");
  await app.waitFor("id:device-detail-steam-frame-section");
  await app.waitFor("id:device-detail-sf-discover-btn");
  await app.waitFor("id:device-detail-sf-fade-section");

  await app.press("id:device-detail-sf-discover-btn");
  await app.waitFor("text:Steam Frame Living Room");
  await app.waitFor("text:192.168.1.77");

  await app.press("id:device-detail-sf-create-keys-btn");
  await app.waitFor("id:device-detail-sf-keys-badge");

  await app.press("id:device-detail-sf-request-approval-btn");
  await app.waitFor("text:Approve: registered");

  await app.press("id:device-detail-sf-check-ssh-btn");
  await app.waitFor("text:SSH: ok");

  await app.press("id:device-detail-sf-install-helper-btn");
  await app.waitFor("text:Install helper: complete");

  await app.press("id:device-detail-sf-start-fade-btn");
  await app.waitFor("text:Brightness: 50% (5 Seconds)");
  await app.waitUntil(() => app.texts().some((line) => line.includes("steam_frame_fade")));

  // Nickname edit and save on Device Detail
  await app.clear("id:device-detail-nickname-input");
  await app.type("id:device-detail-nickname-input", "Bedroom Frame");
  await app.press("id:device-detail-nickname-save");
  await app.waitFor("text:Bedroom Frame");
});

test("Brightness Automations shows compact 6-event list, mode info modal, detail panel, and mutual exclusion", async () => {
  const app = await openHarness();

  await app.press("id:nav-brightness");
  await app.waitFor("id:brightness-automations-page");
  await app.waitFor("id:brightness-events-card");
  expect(app.shows("id:brightness-event-detail-panel")).toBe(false);
  await app.waitFor("text:Mode:simple SleepEnable:off");

  // Open and close mode-info modal via header ? button
  await app.press("id:brightness-mode-info-btn");
  await app.waitFor("id:brightness-mode-info-modal");
  await app.press("id:brightness-mode-info-close");
  await app.waitFor("id:brightness-mode-info-modal", { state: "gone" });

  // Switch to Advanced Mode
  await app.press("text:Advanced Mode");
  await app.waitFor("text:Mode:advanced SleepEnable:off");

  // Enable SLEEP_MODE_ENABLE automation from compact list
  await app.press("id:brightness-event-enable-SLEEP_MODE_ENABLE");
  await app.waitFor("text:Mode:advanced SleepEnable:on");

  // Open detail panel for SLEEP_MODE_ENABLE and verify mutual-exclusion guard
  await app.press("id:brightness-event-edit-SLEEP_MODE_ENABLE");
  await app.waitFor("id:brightness-event-detail-panel");
  await app.waitFor("id:brightness-event-advanced-sliders-SLEEP_MODE_ENABLE");

  // Default SLEEP_MODE_ENABLE has both changeBrightness and changeColorTemperature enabled.
  expect(app.enabled("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE")).toBe(true);
  expect(app.enabled("id:brightness-event-change-cct-SLEEP_MODE_ENABLE")).toBe(true);

  // Turning off CCT locks the remaining brightness toggle; re-enabling CCT unlocks it.
  await app.press("id:brightness-event-change-cct-SLEEP_MODE_ENABLE");
  await app.waitUntil(() => !app.enabled("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE"));
  await app.press("id:brightness-event-change-cct-SLEEP_MODE_ENABLE");
  await app.waitUntil(() => app.enabled("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE"));

  // Turning off brightness locks the remaining CCT toggle.
  await app.press("id:brightness-event-change-brightness-SLEEP_MODE_ENABLE");
  await app.waitUntil(() => !app.enabled("id:brightness-event-change-cct-SLEEP_MODE_ENABLE"));

  await app.press("id:brightness-detail-close-btn");
  await app.waitFor("id:brightness-event-detail-panel", { state: "gone" });

  // Verify HMD Automations page also renders supported HMDs
  await app.press("id:nav-hmd");
  await app.waitFor("id:hmd-automations-page");
  await app.waitFor("id:hmd-quick-link-VALVE_INDEX");
  await app.waitFor("id:hmd-quick-link-BIGSCREEN_BEYOND");
  await app.waitFor("id:hmd-quick-link-PSVR2");
  await app.waitFor("id:hmd-quick-link-STEAM_FRAME");
});

test("Resolution and Chaperone sliders update automation values", async () => {
  const app = await openHarness();

  // Resolution Automations
  await app.press("id:nav-resolution");
  await app.waitFor("id:resolution-automations-page");
  await app.waitFor("text:Res:50 Chap:0.00");

  await app.press("id:resolution-sleep-enable-enable-switch");
  const resBox = app.layout("id:resolution-sleep-enable-slider");
  expect(resBox).not.toBeNull();
  await app.drag("label:When I go to sleep Change the render resolution to", { x: 180, y: 0 });
  await app.waitUntil(() =>
    app.texts().some((line) => line.startsWith("Res:") && !line.startsWith("Res:50 "))
  );

  await app.press("id:resolution-sleep-enable-apply-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("openvr_set_supersample_scale"))
  );

  // Chaperone Automations
  await app.press("id:nav-chaperone");
  await app.waitFor("id:chaperone-automations-page");
  await app.press("id:chaperone-sleep-enable-enable-switch");
  const chapBox = app.layout("id:chaperone-sleep-enable-slider");
  expect(chapBox).not.toBeNull();
  await app.drag("label:When I go to sleep Change the chaperone's fade distance to", {
    x: 180,
    y: 0,
  });
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("Chap:") && !line.includes("Chap:0.00"))
  );

  await app.press("id:chaperone-sleep-enable-apply-btn");
  await app.waitUntil(() =>
    app.texts().some((line) => line.includes("openvr_set_fade_distance"))
  );
});

test("Frame Limiter adds and removes an application entry", async () => {
  const app = await openHarness();

  await app.press("id:nav-frame-limiter");
  await app.waitFor("id:frame-limiter-page");
  await app.waitFor("id:frame-limiter-app-card-438100");
  expect(app.shows("id:frame-limiter-app-card-2519830")).toBe(false);

  // Open Add Application dialog and add Resonite
  await app.press("id:frame-limiter-add-btn");
  await app.waitFor("id:frame-limiter-add-dialog");
  await app.press("id:frame-limiter-preset-2519830");
  await app.press("id:frame-limiter-add-confirm");

  await app.waitFor("id:frame-limiter-add-dialog", { state: "gone" });
  await app.waitFor("id:frame-limiter-app-card-2519830");
  await app.waitFor("text:Resonite");

  // Update Resonite's onSleepEnable option via Select
  await app.press("label:Resonite When I go to sleep");
  await app.waitFor("text:45 FPS (50%)");
  await app.press("text:45 FPS (50%)");
  await app.waitFor("text:45 FPS (50%)");

  // Remove Resonite with confirmation AlertDialog
  await app.press("id:frame-limiter-remove-2519830");
  await app.waitFor("id:frame-limiter-remove-dialog");
  await app.press("id:frame-limiter-remove-dialog >> text:Remove");
  await app.waitFor("id:frame-limiter-app-card-2519830", { state: "gone" });
});
