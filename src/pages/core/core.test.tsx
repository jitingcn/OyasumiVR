import { expect, open, test } from "nsh/test";

const openCoreHarness = () =>
  open("./core.fixture.tsx", {
    width: 1280,
    height: 900,
    platform: "linux",
    reducedMotion: true,
  });

test("DesktopShell toggles sidebar collapse, navigates routes, and toggles Sleep Mode", async () => {
  const app = await openCoreHarness();

  await app.waitFor("id:desktop-shell");
  await app.waitFor("id:overview-page");

  const expandedBox = app.layout("id:shell-sidebar");
  expect(expandedBox).not.toBeNull();
  expect(expandedBox!.width).toBeGreaterThanOrEqual(200);

  await app.press("id:shell-sidebar-toggle");
  await app.waitUntil(() => {
    const collapsed = app.layout("id:shell-sidebar");
    return collapsed !== null && collapsed.width <= 80;
  });

  await app.press("id:shell-sidebar-toggle");
  await app.waitUntil(() => {
    const restored = app.layout("id:shell-sidebar");
    return restored !== null && restored.width >= 200;
  });

  // Toggle Sleep Mode from sidebar card and verify Overview hero card + active dot + event log react.
  await app.waitFor("text:Inactive");
  await app.press("id:sidebar-sleep-toggle");
  await app.waitFor("text:Sleep mode enabled");
  await app.waitFor("id:nav-dot-overview");

  // Navigate to Sleep Detection via sidebar and to Device Manager.
  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");

  await app.press("id:nav-deviceManager");
  await app.waitFor("id:placeholder-route-deviceManager");
});

test("Message Center drawer opens, hides messages, unhides hidden messages, and closes", async () => {
  const app = await openCoreHarness();

  await app.waitFor("id:shell-unread-badge");
  await app.waitFor("id:shell-unread-badge >> text:2");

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

test("VRChat Login modal handles error, 2FA verification, account view, and logout", async () => {
  const app = await openCoreHarness();

  await app.press("id:status-pill-vrchat");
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
  await app.press("id:vrc-remember-checkbox");
  await app.press("id:vrc-login-submit-btn");

  await app.waitFor("id:vrc-2fa-form");
  await app.type("id:vrc-2fa-code-input", "123456");
  await app.press("id:vrc-2fa-submit-btn");

  await app.waitFor("id:vrchat-login-modal", { state: "gone" });
  await app.waitFor("id:status-pill-vrchat >> text:VRChat: SleepyCat");

  // Re-open modal while logged in and verify account switcher + logout.
  await app.press("id:status-pill-vrchat");
  await app.waitFor("id:vrc-account-panel");
  await app.press("id:vrc-logout-btn");
  await app.waitFor("id:vrc-login-form");
  await app.press("id:vrc-login-cancel-btn");
  await app.waitFor("id:vrchat-login-modal", { state: "gone" });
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

  // Open First-Run Onboarding modal, switch options, and confirm.
  await app.press("id:fixture-open-onboarding-btn");
  await app.waitFor("id:first-run-onboarding-modal");
  await app.press("id:onboarding-telemetry-switch");
  await app.press("id:onboarding-complete-btn");
  await app.waitFor("id:first-run-onboarding-modal", { state: "gone" });
  await app.waitFor("text:LangPicked: yes | Flag: yes | Lang: en");
});

test("OverviewPage handles brightness mode/slider, software CCT, Sleep Preparation cooldown, devices, and event log", async () => {
  const app = await openCoreHarness();

  await app.waitFor("id:overview-page");
  await app.waitFor("id:overview-simple-brightness-slider");

  // Switch between Simple and Advanced brightness modes.
  await app.press("text:Advanced Mode");
  await app.waitFor("id:overview-software-brightness-slider");
  await app.waitFor("id:overview-hardware-brightness-slider");

  await app.press("text:Simple Mode");
  await app.waitFor("id:overview-simple-brightness-slider");

  // Drag simple brightness slider left to lower brightness below 100%.
  await app.drag("id:overview-simple-brightness-slider >> label:Brightness", { x: -120, y: 0 });
  await app.waitUntil(() =>
    app.texts().some((line) => /^\d+%$/.test(line) && line !== "100%" && line !== "78%")
  );

  // Enable software CCT mode and verify CCT slider is interactive.
  await app.press("id:overview-cct-software-switch");
  await app.drag("id:overview-cct-slider >> label:Colour Temperature", { x: -80, y: 0 });
  await app.waitUntil(() => app.texts().some((line) => /^\d+K$/.test(line) && line !== "6600K"));

  // Trigger Sleep Preparation and verify cooldown disables immediate re-trigger.
  await app.press("id:overview-sleep-prep-btn");
  await expect(app.press("id:overview-sleep-prep-btn")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });

  // Verify connected devices summary renders HMD, controller, and base station.
  await app.waitFor("id:overview-ovr-device-0");
  await app.waitFor("id:overview-ovr-device-1");
  await app.waitFor("id:overview-lh-device-LH-V2-001");

  // Toggle Sleep Mode to generate an event log entry, then clear the event log.
  await app.press("id:overview-sleep-toggle-btn");
  await app.waitFor("text:Sleep mode enabled");
  await app.press("id:overview-clear-log-btn");
  await app.waitFor("id:overview-event-log-empty");

  // Manage Devices link navigates to deviceManager.
  await app.press("id:overview-manage-devices-btn");
  await app.waitFor("id:placeholder-route-deviceManager");
});

test("SleepDetectionPage switches tabs, selects sensitivity, calibrates, shows HR chart, and toggles automations", async () => {
  const app = await openCoreHarness();

  await app.press("id:nav-sleepDetection");
  await app.waitFor("id:sleep-detection-page");
  await app.waitFor("id:sleep-detection-tab-detection");

  // Detection tab: enable detector, verify calibration warning, active sidebar dot, pose & HR chart.
  await app.press("id:sleep-detector-enable-switch");
  await app.waitFor("id:sleep-detector-calibration-warning");
  await app.waitFor("id:nav-dot-sleepDetection");
  await app.waitFor("id:sleeping-pose-badge");
  await app.waitFor("id:sleep-detection-hr-chart");

  // Sensitivity Select popup interaction.
  await app.press("label:Sensitivity");
  await app.waitFor("text:Highest");
  await app.press("text:Highest");
  await app.waitFor("text:Highest");

  // Toggle activation window and verify TimeInputs mount.
  await app.press("id:sleep-detector-window-switch");
  await app.waitFor("id:sleep-detector-window-start");
  await app.waitFor("id:sleep-detector-window-end");

  // Open Sleep Detector Calibration modal, calibrate with seeded state, and verify updated value.
  await app.press("id:open-calibration-modal-btn");
  await app.waitFor("id:sleep-detector-calibration-modal");
  await app.press("id:calibration-start-btn");
  await app.waitFor("id:calibration-done-alert");
  await app.waitFor("text:0.0245");
  await app.press("id:calibration-close-btn");
  await app.waitFor("id:sleep-detector-calibration-modal", { state: "gone" });

  // Switch to Enabling Sleep Mode tab and toggle automations.
  await app.press("text:Enabling Sleep Mode");
  await app.waitFor("id:sleep-detection-tab-enable");
  await app.press("id:enable-at-time-switch");
  await app.press("id:enable-battery-switch");
  await app.press("id:enable-controllers-off-switch");
  await app.press("id:enable-hr-calm-switch");
  await app.press("id:enable-steamvr-status-switch");

  // Switch to Disabling Sleep Mode tab and toggle automations.
  await app.press("text:Disabling Sleep Mode");
  await app.waitFor("id:sleep-detection-tab-disable");
  await app.press("id:disable-at-time-switch");
  await app.press("id:disable-after-time-switch");
  await app.press("id:disable-device-poweron-switch");
  await app.press("id:disable-upright-pose-switch");
  await app.press("id:disable-player-joinleave-switch");
  await app.press("id:disable-steamvr-stop-switch");
});
