import { expect, open, test } from "nsh/test";
import { DEFAULT_OVERLAY_STATE, type OverlayHostPayload } from "./types";

const BASE_OPTIONS = {
  width: 512,
  height: 512,
  platform: "linux" as const,
  host: { handlers: { action: null } },
};

test("dashboard switches tabs across Overview, Automations, and Devices", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.waitFor("id:overlay-overview-panel");
  expect(app.shows("id:overlay-sleep-mode-toggle")).toBe(true);

  await app.press("id:overlay-tab-automations");
  await app.waitFor("id:overlay-automations-panel");
  expect(app.shows("text:Auto Accept Invite Requests")).toBe(true);
  expect(app.shows("text:Sleep Detection")).toBe(true);

  await app.press("id:overlay-tab-devices");
  await app.waitFor("id:overlay-devices-panel");
  expect(app.shows("text:Controllers")).toBe(true);
  expect(app.shows("text:Trackers")).toBe(true);
  expect(app.shows("text:Index Controller Left")).toBe(true);
  expect(app.shows("text:VIVE Tracker 3.0")).toBe(true);

  await app.press("id:overlay-tab-overview");
  await app.waitFor("id:overlay-overview-panel");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "setTab", tab: "automations" } },
    { name: "action", data: { type: "setTab", tab: "devices" } },
    { name: "action", data: { type: "setTab", tab: "overview" } },
  ]);
});

test("sleep mode toggle, sleep preparation, and mic mute emit host actions", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.waitFor("id:overlay-sleep-mode-toggle");
  expect(app.shows("text:Inactive")).toBe(true);
  expect(app.shows("text:OyasumiUser")).toBe(true);

  await app.press("id:overlay-sleep-prep-button");
  await app.press("id:overlay-mic-mute-toggle");
  await app.waitFor("text:Muted");

  await app.press("id:overlay-sleep-mode-toggle");
  await app.waitFor("text:Active");

  await app.press("id:overlay-sleep-mode-toggle");
  await app.waitFor("text:Inactive");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "prepareForSleep" } },
    { name: "action", data: { type: "toggleSystemMicMute" } },
    { name: "action", data: { type: "toggleSleepMode", enabled: true } },
    { name: "action", data: { type: "toggleSleepMode", enabled: false } },
  ]);
});

test("brightness and colour temperature sliders render and respond to interaction", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.waitFor("id:overlay-brightness-simple");
  expect(app.shows("text:Brightness")).toBe(true);
  expect(app.shows("text:80%")).toBe(true);
  expect(app.shows("id:overlay-cct-slider")).toBe(true);
  expect(app.shows("text:6600K")).toBe(true);

  const sliderLayout = app.layout("label:Brightness");
  expect(sliderLayout).not.toBeNull();
  expect(sliderLayout!.clipped).toBe(false);
  expect(sliderLayout!.y + sliderLayout!.height).toBeLessThanOrEqual(512);

  await app.drag("label:Brightness", { x: -60, y: 0 });
  const postsAfterDrag = app.host.posts();
  expect(
    postsAfterDrag.some(
      (p) =>
        p.name === "action" &&
        typeof p.data === "object" &&
        p.data !== null &&
        (p.data as { type?: string }).type === "setBrightness",
    ),
  ).toBe(true);

  await app.drag("label:Colour Temperature", { x: -60, y: 0 });
  expect(
    app.host.posts().some(
      (p) =>
        p.name === "action" &&
        typeof p.data === "object" &&
        p.data !== null &&
        (p.data as { type?: string }).type === "setCct",
    ),
  ).toBe(true);

  const advancedPayload: OverlayHostPayload = {
    role: "dashboard",
    state: {
      ...DEFAULT_OVERLAY_STATE,
      brightnessState: {
        ...DEFAULT_OVERLAY_STATE.brightnessState,
        advancedMode: true,
        hardwareBrightness: 110,
        hardwareBrightnessTransitioning: true,
        hardwareBrightnessTransitionTarget: 60,
        softwareBrightness: 70,
      },
      cctState: {
        ...DEFAULT_OVERLAY_STATE.cctState,
        enabled: true,
        value: 3200,
      },
    },
  };
  await app.host.send("overlay", advancedPayload);
  await app.waitFor("id:overlay-brightness-hardware");
  expect(app.shows("id:overlay-brightness-software")).toBe(true);
  expect(app.shows("id:overlay-hardware-brightness-transition-badge")).toBe(true);
  expect(app.shows("text:110%")).toBe(true);
  expect(app.shows("text:60%")).toBe(true);
  expect(app.shows("text:3200K")).toBe(true);
});

test("automations switches, shutdown action, and device power-off buttons emit actions", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.press("id:overlay-tab-automations");
  await app.waitFor("id:overlay-automations-panel");

  await app.press("id:overlay-switch-auto-invite");
  await app.press("id:overlay-switch-auto-status");
  await app.press("id:overlay-switch-auto-animations");
  await app.press("id:overlay-switch-auto-sleep-detector");
  await app.press("id:overlay-trigger-shutdown");

  await app.press("id:overlay-tab-devices");
  await app.waitFor("id:overlay-devices-panel");
  expect(app.shows("id:overlay-device-charging-2")).toBe(true);
  await app.press("id:overlay-device-power-off-1");
  await app.press("id:overlay-power-off-all-controllers");
  await app.press("id:overlay-power-off-all-trackers");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "setTab", tab: "automations" } },
    { name: "action", data: { type: "toggleAutoAcceptInviteRequests" } },
    { name: "action", data: { type: "toggleStatusBasedOnPlayerCount" } },
    { name: "action", data: { type: "toggleSleepingAnimations" } },
    { name: "action", data: { type: "toggleSleepDetector" } },
    { name: "action", data: { type: "triggerShutdownSequence" } },
    { name: "action", data: { type: "setTab", tab: "devices" } },
    { name: "action", data: { type: "powerOffDevice", index: 1, deviceClass: "controller" } },
    { name: "action", data: { type: "powerOffAllDevices", target: "controllers" } },
    { name: "action", data: { type: "powerOffAllDevices", target: "trackers" } },
  ]);
});

test("automations sleep detector sensitivity and calibration controls emit actions and update state", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.press("id:overlay-tab-automations");
  await app.waitFor("id:overlay-automations-panel");

  expect(app.shows("id:overlay-sleep-detector-sensitivity")).toBe(true);
  expect(app.shows("id:overlay-sleep-detector-calibration-value")).toBe(true);
  expect(app.shows("text:0.0100")).toBe(true);
  expect(app.shows("id:overlay-calibrate-sleep-detector")).toBe(true);

  const calibrateLayout = app.layout("id:overlay-calibrate-sleep-detector");
  expect(calibrateLayout).not.toBeNull();
  expect(calibrateLayout!.clipped).toBe(false);
  expect(calibrateLayout!.y + calibrateLayout!.height).toBeLessThanOrEqual(512);

  await app.press("id:overlay-sleep-sensitivity-high");
  await app.waitFor("text:High sensitivity, 23:00 - 07:00");

  await app.press("id:overlay-calibrate-sleep-detector");
  await app.waitFor("text:Calibrating");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "setTab", tab: "automations" } },
    { name: "action", data: { type: "setSleepDetectorSensitivity", sensitivity: "HIGH" } },
    { name: "action", data: { type: "calibrateSleepDetector" } },
  ]);

  await app.host.send("overlay", {
    role: "dashboard",
    state: {
      ...DEFAULT_OVERLAY_STATE,
      automations: {
        ...DEFAULT_OVERLAY_STATE.automations,
        sleepModeEnableForSleepDetector: {
          ...DEFAULT_OVERLAY_STATE.automations.sleepModeEnableForSleepDetector,
          sensitivity: "HIGH",
          calibrationValue: 0.0234,
          calibrating: false,
        },
      },
    },
  } satisfies OverlayHostPayload);
  await app.waitFor("text:0.0234");
  expect(app.shows("text:Calibrate")).toBe(true);
});

test("notifications, tooltip, splash, dashboardNotice, and locale switching render cleanly", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);

  await app.host.send("overlay", {
    role: "notifications",
    state: DEFAULT_OVERLAY_STATE,
    notifications: [
      { id: "n-1", message: "Sleep Mode Enabled", duration: 3000 },
      { id: "n-2", message: "Brightness 40%", duration: 3000 },
    ],
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-notifications");
  expect(app.shows("text:Sleep Mode Enabled")).toBe(true);
  expect(app.shows("text:Brightness 40%")).toBe(true);

  await app.host.send("overlay", {
    role: "tooltip",
    state: DEFAULT_OVERLAY_STATE,
    tooltipText: "Prepare for sleep",
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-tooltip-card");
  expect(app.shows("text:Prepare for sleep")).toBe(true);

  await app.host.send("overlay", {
    role: "splash",
    state: DEFAULT_OVERLAY_STATE,
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-splash");
  expect(app.shows("text:OyasumiVR")).toBe(true);
  expect(app.shows("text:VR Sleeping Utilities")).toBe(true);

  await app.host.send("overlay", {
    role: "dashboardNotice",
    state: DEFAULT_OVERLAY_STATE,
    dashboardNotice: "Window capture is disabled.",
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-dashboard-notice");
  expect(app.shows("text:Window capture is disabled.")).toBe(true);
  await app.press("id:overlay-dashboard-notice-action");
  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "showMainWindow" } },
  ]);

  await app.host.send("overlay", {
    role: "dashboard",
    state: { ...DEFAULT_OVERLAY_STATE, locale: "ja" },
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-dashboard");
  expect(app.shows("text:睡眠モード")).toBe(true);
});
