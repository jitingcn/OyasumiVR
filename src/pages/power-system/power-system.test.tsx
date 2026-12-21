import { expect, open, test } from "nsh/test";

const openFixture = () =>
  open("./power-system.fixture.tsx", {
    width: 1280,
    height: 920,
    platform: "linux",
    reducedMotion: true,
  });

test("PowerAutomationsPage switches tabs, selects devices, toggles battery-only-asleep switch, and selects power policy", async () => {
  const app = await openFixture();
  await app.waitFor("id:power-automations-page");
  await app.waitFor("text:onlyWhileAsleep:false");

  // Select a device for the battery-level trigger so the nested "Only while sleep mode is enabled" switch activates.
  await app.press("id:power-turnoff-battery");
  await app.waitFor("text:All Controllers");
  await app.press("id:power-turnoff-battery-type-CONTROLLER");
  await app.press("text:Close");

  await app.press("id:power-battery-only-asleep-switch");
  await app.waitFor("text:onlyWhileAsleep:true");

  await app.press("id:power-turnoff-sleep-enable");
  await app.waitFor("text:All Controllers");
  await app.press("id:power-turnoff-sleep-enable-type-CONTROLLER");
  await app.press("text:Close");
  await app.waitFor("text:1 Device");

  await app.press("id:power-automations-tabs >> text:Power Policy");
  await app.waitFor("id:windows-power-policy-card");
  await app.waitFor("text:Balanced");

  await app.press("label:When sleep mode is enabled");
  await app.waitFor("text:Power Saver");
  await app.press("text:Power Saver");
  await app.waitFor("text:policyEnable:SAVER-GUID");
});

test("GpuAutomationsPage completes opt-in and sidecar gates, toggles NVML power limits, and configures Afterburner tab", async () => {
  const app = await openFixture();
  await app.press("id:nav-gpu");
  await app.waitFor("id:gpu-automations-page");
  await app.waitFor("id:gpu-gate-disabled");

  await app.press("id:gpu-enable-btn");
  await app.waitFor("id:gpu-elevated-sidecar-banner");
  await app.waitFor("text:elevated:inactive");

  await app.press("id:gpu-enable-elevated-btn");
  await app.waitFor("text:elevated:active");
  await app.waitFor("id:gpu-power-limits-tab");
  await app.waitFor("text:NVIDIA GeForce RTX 4090");
  await app.press("id:gpu-disable-btn");
  await app.waitFor("text:elevated:inactive");
  await app.press("id:gpu-enable-btn");
  await app.waitFor("id:gpu-power-limits-tab");

  await app.press("id:gpu-sleep-enable-switch");
  await app.waitFor("id:gpu-sleep-enable-slider");
  await app.press("id:gpu-sleep-enable-default-switch");

  await app.waitFor("id:gpu-current-clock-text");
  await app.press("id:gpu-clock-sleep-enable-switch");
  await app.waitFor("id:gpu-clock-sleep-enable-slider");
  await app.waitFor("text:clockEnable:450");
  await app.press("id:gpu-clock-sleep-enable-default-switch");
  await app.waitFor("text:clockEnable:reset");

  await app.press("id:gpu-automations-tabs >> text:MSI Afterburner");
  await app.waitFor("id:gpu-afterburner-tab");

  await app.press("id:gpu-afterburner-enable-select");
  await app.waitFor("text:Profile 2");
  await app.press("text:Profile 2");
  await app.waitFor("text:afterburnerEnable:2");

  await app.clear("id:gpu-afterburner-path-input");
  await app.type("id:gpu-afterburner-path-input", "D:\\Tools\\MSIAfterburner.exe");
  expect(app.value("id:gpu-afterburner-path-input")).toBe("D:\\Tools\\MSIAfterburner.exe");
});

test("ShutdownAutomationsPage configures sequence actions, opens confirmation dialog, and edits triggers tab", async () => {
  const app = await openFixture();
  await app.press("id:nav-shutdown");
  await app.waitFor("id:shutdown-automations-page");
  await app.waitFor("id:shutdown-sequence-card");

  await app.press("id:shutdown-turnoff-devices-btn");
  await app.waitFor("text:All Controllers");
  await app.press("id:shutdown-turnoff-devices-btn-type-CONTROLLER");
  await app.press("text:Close");

  await app.press("id:shutdown-power-down-mode-select");
  await app.waitFor("text:Hibernate");
  await app.press("text:Hibernate");
  await app.waitFor("text:shutdownMode:HIBERNATE");

  await app.press("id:shutdown-run-now-btn");
  await app.waitFor("text:Are you sure?");
  await app.press("text:Cancel");
  await app.waitFor("text:Are you sure?", { state: "gone" });

  await app.press("id:shutdown-automations-tabs >> text:Triggers");
  await app.waitFor("id:shutdown-triggers-tab");

  await app.press("id:shutdown-trigger-sleep-switch");
  await app.waitFor("id:shutdown-sleep-duration-input");
  await app.press("id:shutdown-sleep-window-switch");
  await app.waitFor("id:shutdown-sleep-window-start");
  await app.waitFor("id:shutdown-sleep-window-end");

  await app.press("id:shutdown-trigger-alone-switch");
  await app.waitFor("id:shutdown-alone-only-asleep-switch");
  await app.press("id:shutdown-alone-only-asleep-switch");
});

test("SystemMicMuteAutomationsPage selects capture device, toggles mute, overlay indicator, and controller binding", async () => {
  const app = await openFixture();
  await app.press("id:nav-mic");
  await app.waitFor("id:system-mic-mute-page");
  await app.waitFor("text:micOverlay:false");
  await app.waitFor("text:micMuted:null");

  await app.press("label:Microphone audio device");
  await app.waitFor("text:Default Device: Microphone");
  await app.press("text:Default Device: Microphone");
  await app.waitFor("text:micMuted:false");

  await app.press("id:mic-quick-toggle-btn");
  await app.waitFor("text:micMuted:true");

  await app.press("id:mic-overlay-indicator-switch");
  await app.waitFor("text:micOverlay:true");
  await app.waitFor("id:mic-overlay-opacity-slider");
  await app.waitFor("id:mic-overlay-fade-switch");

  await app.press("label:Voice activation mode");
  await app.waitFor("text:By Mic Volume");
  await app.press("text:By Mic Volume");
  await app.waitFor("id:mic-hardware-threshold-slider");

  await app.press("id:mic-controller-binding-switch");
  await app.waitFor("id:mic-mute-sound-volume-slider");
  await app.press("label:Default button behaviour");
  await app.waitFor("text:Push to talk");
  await app.press("text:Push to talk");
  await app.waitFor("id:mic-active-behavior-badge");
});

test("AudioVolumeAutomationsPage adds and removes an audio device action via modal dialog", async () => {
  const app = await openFixture();
  await app.press("id:nav-audio");
  await app.waitFor("id:audio-volume-automations-page");
  await app.waitFor("text:audioEnableCount:0");

  await app.press("id:audio-add-action-btn");
  await app.waitFor("text:Select a device");
  await app.waitFor("text:Headphones");
  await app.press("id:audio-pick-device-DEFAULT_RENDER");

  await app.waitFor("text:audioEnableCount:1");
  await app.waitFor("id:audio-volume-slider-DEFAULT_RENDER");
  await app.waitFor("text:75%");

  await app.press("id:audio-remove-btn-DEFAULT_RENDER");
  await app.waitFor("text:audioEnableCount:0");
  await app.waitFor("id:audio-slot-empty");
});

test("NightmareDetectionPage links to integrations, updates BPM threshold, and tests alarm sound", async () => {
  const app = await openFixture();
  await app.press("id:nav-nightmare");
  await app.waitFor("id:nightmare-detection-page");
  await app.waitFor("id:nightmare-pulsoid-banner");
  await app.waitFor("text:82 BPM");
  await app.waitFor("text:nightmareBpm:130");

  await app.press("id:nightmare-integrations-link");
  await app.waitFor("text:navigated:settingsIntegrations");

  await app.press("id:nightmare-disable-sleep-switch");

  await app.clear("id:nightmare-bpm-input");
  await app.type("id:nightmare-bpm-input", "145");
  await app.submit("id:nightmare-bpm-input");
  await app.waitFor("text:nightmareBpm:145");

  await app.press("id:nightmare-test-sound-btn");
  await app.waitFor("text:lastSound:gentle_chime_long");
});

test("RunAutomationsPage edits sleep-enable command and triggers test execution", async () => {
  const app = await openFixture();
  await app.press("id:nav-run");
  await app.waitFor("id:run-automations-page");

  await app.press("id:run-enable-switch");
  await app.type("id:run-enable-commands", "echo goodnight");
  await app.waitFor("text:runCmd:echo goodnight");
  expect(app.value("id:run-enable-commands")).toBe("echo goodnight");

  await app.press("id:run-enable-test-btn");
  await app.waitFor("text:lastRun:echo goodnight");
});
