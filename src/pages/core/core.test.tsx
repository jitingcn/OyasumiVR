import { expect, open, test } from "nsh/test";
import { runtimeInfo } from "../../services";

const openCoreHarness = (options?: { clock?: { time?: Date | number } }) =>
  open("./core.fixture.tsx", {
    width: 1280,
    height: 900,
    platform: "linux",
    reducedMotion: true,
    ...(options?.clock ? { clock: options.clock } : {}),
  });

test("DesktopShell supports 2-level sidebar drill-down, route navigation, and status bar Sleep Mode toggle", async () => {
  const app = await openCoreHarness();

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:overview-page");

  // Titlebar version shows semantic version plus hover-reveal flavour/buildId metadata.
  const info = runtimeInfo();
  const expectedExtra = `-${info.flavour.toUpperCase()}${info.buildId ? ` (${info.buildId})` : ""}`;
  await app.waitFor(`id:shell-version-btn >> text:v${info.version}`);
  await app.waitFor(`id:shell-version-btn >> text:${expectedExtra}`);
  const versionColorRest = app.spanStyle(`id:shell-version-btn >> text:v${info.version}`).color;
  const extraStyleRest = app.viewStyle("id:shell-version-extra");
  expect(extraStyleRest?.opacity).toBe(0);
  await app.hover("id:shell-version-btn");
  await app.waitUntil(() => app.viewStyle("id:shell-version-extra")?.opacity === 1);
  const versionColorHover = app.spanStyle(`id:shell-version-btn >> text:v${info.version}`).color;
  expect(versionColorHover).not.toBe(versionColorRest);

  const sidebarBox = app.layout("id:shell-sidebar");
  expect(sidebarBox).not.toBeNull();
  expect(sidebarBox!.width).toBeGreaterThanOrEqual(220);

  // Drill into Hardware Automations submenu and return via back button.
  await app.press("id:nav-group-hardware");
  await app.waitFor("id:nav-submenu-back");
  await app.waitFor("id:nav-brightnessAutomations");
  await app.press("id:nav-submenu-back");
  await app.waitFor("id:nav-overview");

  // Toggle Sleep Mode from bottom status bar (prefix hidden at rest, revealed on hover) and verify Overview hero card + event log react.
  await app.waitFor("id:overview-sleep-card >> text:Inactive");
  expect(app.shows("id:status-sleep-toggle >> text:Sleep Mode:")).toBe(false);
  await app.hover("id:status-sleep-toggle");
  await app.waitFor("id:status-sleep-toggle >> text:Sleep Mode:");
  await app.press("id:status-sleep-toggle");
  await app.waitFor("id:overview-sleep-card >> text:Active");
  await app.waitFor("text:Sleep mode enabled");

  // Navigate to Sleep Detection via sidebar and to Device Manager.
  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");

  await app.press("id:nav-deviceManager");
  await app.waitFor("id:placeholder-route-deviceManager");
});

test("Message Center drawer opens, hides messages, unhides hidden messages, and closes", async () => {
  const app = await openCoreHarness();

  await app.waitFor("id:shell-unread-dot");

  await app.press("id:shell-message-center-btn");
  await app.waitFor("id:message-center-drawer");
  await app.waitFor("id:message-item-fixture-warning");
  await app.waitFor("id:message-item-fixture-info");

  await app.press("id:message-hide-fixture-warning");
  await app.waitFor("id:message-item-fixture-warning", { state: "gone" });
  await app.waitFor("id:message-unhide-all-btn");

  await app.press("id:message-unhide-all-btn");
  await app.waitFor("id:message-item-fixture-warning");

  await app.press("id:message-center-close-btn");
  await app.waitFor("id:message-center-drawer", { state: "gone" });
});

test("VRChat 2FA saves a reusable session on disconnect and revokes it on forget", async () => {
  const app = await openCoreHarness();

  await app.press("id:status-pill-vrchat");
  await app.waitFor("id:placeholder-route-settingsIntegrations");
  await app.press("id:fixture-open-vrchat-login-btn");
  await app.waitFor("id:vrchat-login-modal");
  await app.waitFor("id:vrc-login-form");

  // Invalid credentials error path.
  await app.type("id:vrc-username-input", "bad_user");
  await app.type("id:vrc-password-input", "wrong-pass");
  await app.press("id:vrc-login-submit-btn");
  await app.waitFor("id:vrc-login-error");

  // 2FA verification -> logged-in path.
  await app.clear("id:vrc-username-input");
  await app.type("id:vrc-username-input", "vrc_2fa_user");
  await app.clear("id:vrc-password-input");
  await app.type("id:vrc-password-input", "fixture-password");
  await app.press("id:vrc-remember-checkbox");
  await app.press("id:vrc-login-submit-btn");

  await app.waitFor("id:vrc-2fa-form");
  await app.type("id:vrc-2fa-code-input", "123456");
  await app.press("id:vrc-2fa-submit-btn");

  await app.waitFor("id:vrchat-login-modal", { state: "gone" });
  await app.waitFor("id:status-pill-vrchat >> text:SleepyCat");

  await app.press("id:fixture-open-vrchat-login-btn");
  await app.waitFor("id:vrc-account-panel");
  await app.press("id:vrc-logout-btn");
  await app.waitFor("id:vrc-login-form >> text:SleepyCat");
  await app.press("id:vrc-login-cancel-btn");
  await app.waitFor("id:vrchat-login-modal", { state: "gone" });
  await app.waitFor("text:Revoked sessions: 0");

  await app.press("id:fixture-open-vrchat-login-btn");
  await app.waitFor("id:vrc-saved-accounts >> text:SleepyCat");
  await app.press("id:vrc-saved-accounts >> text:Log in");
  await app.waitFor("id:vrc-account-panel >> text:SleepyCat");
  await app.press("label:Forget account");
  await app.waitFor("text:Forget VRChat Account");
  await app.press("text:Forget Account");
  await app.waitFor("id:vrc-login-form");
  await app.waitFor("id:vrc-saved-accounts", { state: "gone" });
  await app.press("id:vrc-login-cancel-btn");
  await app.waitFor("text:Revoked sessions: 1");
});

test("ShutdownSequenceModal and FirstRunOnboardingModal render and complete actions", async () => {
  const app = await openCoreHarness();

  await app.press("id:nav-shutdownAutomations");
  await app.waitFor("id:placeholder-route-shutdownAutomations");

  // Open Shutdown Sequence modal via real runShutdownSequence and verify stage + countdown + cancel.
  await app.press("id:fixture-open-shutdown-btn");
  await app.waitFor("id:shutdown-sequence-modal");
  await app.waitFor("id:shutdown-stage-POWERING_DOWN");
  await app.waitFor("id:shutdown-countdown-alert");
  await app.press("id:shutdown-cancel-btn");
  await app.waitFor("id:shutdown-sequence-modal", { state: "gone" });

  // Open First-Run Onboarding modal and pick a language tile from the 4-column flag grid.
  await app.press("id:fixture-open-onboarding-btn");
  await app.waitFor("id:first-run-onboarding-modal");
  await app.press("id:onboarding-lang-en");
  await app.waitFor("id:first-run-onboarding-modal", { state: "gone" });
  await app.waitFor("text:LangPicked: yes | Flag: yes | Lang: en");
});

test("OverviewPage renders 2-column layout with sleeping character illustration, DeviceList, and Event Log", async () => {
  const app = await openCoreHarness();

  await app.waitFor("id:overview-page");
  await app.waitFor("id:overview-sleep-card");
  await app.waitFor("id:overview-sleep-illustration");
  await app.waitFor("id:overview-event-log-card");
  await app.waitFor("id:overview-device-list");

  // Brightness card no longer lives on Overview (belongs in status bar popovers).
  expect(app.shows("id:overview-brightness-card")).toBe(false);

  // Verify 2-column geometry: 225px right-hand DeviceList sits beside the left main column.
  const mainCol = app.layout("id:overview-main-col");
  const deviceList = app.layout("id:overview-device-list");
  expect(mainCol).not.toBeNull();
  expect(deviceList).not.toBeNull();
  expect(deviceList!.width).toBeGreaterThanOrEqual(220);
  expect(deviceList!.width).toBeLessThanOrEqual(230);
  expect(deviceList!.x).toBeGreaterThan(mainCol!.x);

  // Trigger Sleep Preparation and verify cooldown disables immediate re-trigger.
  await app.press("id:overview-sleep-prep-btn");
  await expect(app.press("id:overview-sleep-prep-btn")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });

  // Verify right-hand DeviceList renders HMD, controller (with battery + bulk power off), tracker (1.0 -> 100%), and base station.
  await app.waitFor("id:overview-ovr-device-0");
  await app.waitFor("id:overview-ovr-device-1");
  await app.waitFor("id:overview-ovr-device-1 >> text:78%");
  await app.waitFor("id:overview-ovr-device-2");
  await app.waitFor("id:overview-ovr-device-2 >> text:100%");
  await app.waitFor("id:overview-devices-poweroff-all-btn");
  await app.waitFor("id:overview-lh-device-LH-V2-001");

  // Hover & click the sleeping character illustration to toggle Sleep Mode on.
  await app.hover("id:overview-sleep-illustration");
  await app.press("id:overview-sleep-illustration");
  await app.waitFor("id:overview-sleep-card >> text:Active");
  await app.waitFor("text:Sleep mode enabled");

  // Toggle Sleep Mode back off via the hero action bar button, then clear the event log via confirmation dialog.
  await app.press("id:overview-sleep-toggle");
  await app.waitFor("id:overview-sleep-card >> text:Inactive");
  await app.waitFor("text:Sleep mode disabled");
  await app.press("id:overview-clear-log-btn");
  await app.waitFor("text:Confirm clear");
  await app.press("text:Clear");
  await app.waitFor("id:overview-event-log-empty");

  // Sticky footer button navigates to Device Manager.
  await app.press("id:overview-manage-devices-btn");
  await app.waitFor("id:placeholder-route-deviceManager");

  // Seed parameterized and nested-title Event Log entries and verify localized interpolation.
  await app.press("id:fixture-seed-event-logs-btn");
  await app.press("id:nav-overview");
  await app.waitFor("id:overview-page");
  await app.waitFor("text:Frame limit for 'SteamVR' set to 30%");
  await app.waitFor("text:SteamVR render resolution set to 'auto'");
  await app.waitFor("text:SteamVR render resolution set to 150%");
  expect(app.shows("text:{appName}")).toBe(false);
  expect(app.shows("text:renderResolutionChanged")).toBe(false);

  // Open Event Log filter popover, hide Frame limiting category, verify hidden bar, then restore all.
  await app.press("id:overview-filter-log-btn");
  await app.waitFor("id:overview-filter-popover");
  await app.press("id:overview-filter-cat-frameLimiting");
  await app.waitFor("id:overview-event-log-hidden-bar");
  expect(app.shows("text:Frame limit for 'SteamVR' set to 30%")).toBe(false);
  await app.press("id:overview-filter-show-all-btn");
  await app.waitFor("text:Frame limit for 'SteamVR' set to 30%");
  expect(app.shows("id:overview-event-log-hidden-bar")).toBe(false);
});

test("SleepDetectionPage Calibration Wizard disables Start without SteamVR and steps through INFO -> PREPARE -> COUNTDOWN -> CALIBRATING -> DONE", async () => {
  const app = await openCoreHarness({ clock: {} });
  const clock = app.clock!;

  // Turn SteamVR INACTIVE via fixture toggle and verify Start button is disabled with warning.
  await app.press("id:nav-deviceManager");
  await app.waitFor("id:fixture-toggle-steamvr-btn");
  await app.press("id:fixture-toggle-steamvr-btn");
  await app.waitFor("text:SteamVRStatus: INACTIVE");

  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");
  await app.press("id:open-calibration-modal-btn");
  await app.waitFor("id:sleep-detector-calibration-modal");
  await app.waitFor("id:calibration-stage-INFO");
  await app.waitFor("id:calibration-no-steamvr-alert");
  expect(app.enabled("id:calibration-start-btn")).toBe(false);
  await expect(app.press("id:calibration-start-btn")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });
  await app.press("id:calibration-cancel-btn");
  await app.waitFor("id:sleep-detector-calibration-modal", { state: "gone" });

  // Re-enable SteamVR INITIALIZED.
  await app.press("id:nav-deviceManager");
  await app.press("id:fixture-toggle-steamvr-btn");
  await app.waitFor("text:SteamVRStatus: INITIALIZED");
  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");

  // Open wizard, verify cancel during COUNTDOWN stops timer cleanly without calibrating.
  await app.press("id:open-calibration-modal-btn");
  await app.waitFor("id:calibration-stage-INFO");
  await app.waitFor("id:calibration-stage-INFO >> text:0.0100");
  expect(app.enabled("id:calibration-start-btn")).toBe(true);
  await app.press("id:calibration-start-btn");
  await app.waitFor("id:calibration-stage-PREPARE");
  await app.press("id:calibration-start-btn");
  expect(app.shows("id:calibration-stage-COUNTDOWN")).toBe(true);
  await clock.runFor(90);
  expect(app.shows("id:calibration-stage-COUNTDOWN")).toBe(true);
  await app.press("id:calibration-cancel-btn");
  await app.waitFor("id:sleep-detector-calibration-modal", { state: "gone" });
  await clock.runFor(1000);
  await app.waitFor("text:Your Current Calibration Value: 0.0100");

  // Re-open wizard and verify full flow: INFO -> PREPARE -> COUNTDOWN (5 ticks) -> CALIBRATING (10 ticks) -> DONE.
  await app.press("id:open-calibration-modal-btn");
  await app.waitFor("id:calibration-stage-INFO");
  await app.waitFor("id:calibration-stage-INFO >> text:0.0100");

  // INFO -> PREPARE
  await app.press("id:calibration-start-btn");
  await app.waitFor("id:calibration-stage-PREPARE");

  // PREPARE -> COUNTDOWN (5s prep countdown; calibration must not run yet)
  await app.press("id:calibration-start-btn");
  expect(app.shows("id:calibration-stage-COUNTDOWN")).toBe(true);
  expect(app.shows("id:calibration-stage-CALIBRATING")).toBe(false);
  expect(app.shows("id:calibration-done-alert")).toBe(false);

  // After 4 ticks (of 5), still in COUNTDOWN.
  await clock.runFor(4 * 45);
  expect(app.shows("id:calibration-stage-COUNTDOWN")).toBe(true);
  expect(app.shows("id:calibration-stage-CALIBRATING")).toBe(false);
  expect(app.shows("id:calibration-done-alert")).toBe(false);

  // After 5th tick -> CALIBRATING (10s stillness; calibrateSleepDetector() must still not have run).
  await clock.runFor(45);
  expect(app.shows("id:calibration-stage-CALIBRATING")).toBe(true);
  expect(app.shows("id:calibration-done-alert")).toBe(false);

  // After 9 stillness ticks (of 10), still CALIBRATING and calibration value is still unpersisted.
  await clock.runFor(9 * 45);
  expect(app.shows("id:calibration-stage-CALIBRATING")).toBe(true);
  expect(app.shows("id:calibration-done-alert")).toBe(false);

  // After 10th stillness tick -> calibrateSleepDetector() runs and transitions to DONE (0.0245).
  await clock.runFor(45);
  await app.waitFor("id:calibration-stage-DONE");
  await app.waitFor("id:calibration-done-alert");
  await app.waitFor("id:calibration-stage-DONE >> text:0.0245");

  await app.press("id:calibration-close-btn");
  await app.waitFor("id:sleep-detector-calibration-modal", { state: "gone" });
  await app.waitFor("text:Your Current Calibration Value: 0.0245");
});

test("SleepDetectionPage displays live monitor, always-visible advanced tweaks, friend whitelist/blacklist picker, and clean enable/disable tabs", async () => {
  const app = await openCoreHarness();

  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");
  await app.waitFor("id:sleep-detection-tab-detection");

  // Detection tab: enable detector, verify calibration warning, live monitor, localized pose, and always-visible advanced slider.
  await app.press("id:sleep-detector-enable-switch");
  await app.waitFor("id:sleep-detector-calibration-warning");
  await app.waitFor("id:sleep-detector-live-monitor");
  await app.waitFor("id:sleep-detector-live-monitor >> text:0.0245");
  await app.waitFor("id:sleeping-pose-badge >> text:Left Side");
  await app.waitFor("id:sleep-detector-advanced-section");
  await app.waitFor("id:sleep-detector-window-minutes");

  // Sensitivity Select popup interaction updates active threshold readout.
  await app.press("label:Sensitivity");
  await app.waitFor("text:Highest");
  await app.press("text:Highest");
  await app.waitFor("id:sleep-detector-active-threshold >> text:Highest · 3.00");

  // Toggle activation window and verify TimeInputs mount.
  await app.press("id:sleep-detector-window-switch");
  await app.waitFor("id:sleep-detector-window-start");
  await app.waitFor("id:sleep-detector-window-end");

  // Switch to Enabling Sleep Mode tab, verify clean .settings card, toggle automations, and reveal Heart-Rate History chart.
  await app.press("text:Enabling Sleep Mode");
  await app.waitFor("id:sleep-detection-tab-enable");
  await app.waitFor("id:sleep-enable-settings-card");
  expect(app.shows("id:enable-steamvr-status-switch")).toBe(false);
  await app.press("id:enable-at-time-switch");
  await app.press("id:enable-battery-switch");
  await app.press("id:enable-controllers-off-switch");
  await app.press("id:enable-hr-calm-switch");
  await app.press("id:sleep-detection-toggle-hr-history-btn");
  await app.waitFor("id:sleep-detection-hr-chart");

  // Switch to Disabling Sleep Mode tab, toggle automations, and verify friend whitelist picker.
  await app.press("text:Disabling Sleep Mode");
  await app.waitFor("id:sleep-detection-tab-disable");
  await app.waitFor("id:sleep-disable-settings-card");
  await app.press("id:disable-at-time-switch");
  await app.press("id:disable-after-time-switch");
  await app.press("id:disable-device-poweron-switch");
  await app.press("id:disable-steamvr-stop-switch");
  await app.press("id:disable-upright-pose-switch");
  await app.press("id:disable-player-joinleave-switch");

  // Select WHITELIST on join trigger -> friend whitelist picker mounts and lets user pick friends.
  await app.press("id:disable-player-join-mode");
  await app.waitFor("text:Players on list");
  await app.press("text:Players on list");
  await app.waitFor("id:disable-player-list-section");
  await app.waitFor("id:disable-player-list-section >> text:Player Whitelist");
  await app.press("id:disable-player-add-friends-btn");
  await app.waitFor("id:disable-player-friend-picker-dialog");
  await app.press("id:disable-player-friend-cb-usr_alice");
  await app.press("id:disable-player-picker-done-btn");
  await app.waitFor("id:disable-player-friend-picker-dialog", { state: "gone" });
  await app.waitFor("id:disable-player-row-usr_alice >> text:AliceVR");
});
