import { expect, open, test } from "nsh/test";
import { DEFAULT_OVERLAY_STATE, type OverlayHostPayload } from "./types";

const BASE_OPTIONS = {
  width: 1024,
  height: 1024,
  platform: "linux" as const,
  host: { handlers: { action: null } },
};

test("3x2 overview layout is transparent, centered at 500px, and navigates across subviews", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.waitFor("id:overlay-overview-panel");

  expect(app.viewStyle("id:overlay-root")?.backgroundColor ?? null).toBeNull();
  expect(app.viewStyle("id:overlay-dashboard")?.backgroundColor ?? null).toBeNull();

  const overviewLayout = app.layout("id:overlay-overview-panel");
  expect(overviewLayout).not.toBeNull();
  expect(overviewLayout!.width).toBe(500);
  expect(overviewLayout!.clipped).toBe(false);

  const sleepTile = app.layout("id:overlay-sleep-mode-toggle");
  const prepTile = app.layout("id:overlay-sleep-prep-button");
  const autoTile = app.layout("id:overlay-tab-automations");
  const devicesTile = app.layout("id:overlay-tab-devices");
  const shutdownTile = app.layout("id:overlay-open-shutdown-dialog");
  expect(sleepTile?.width).toBe(326);
  expect(sleepTile?.height).toBe(150);
  expect(prepTile?.width).toBe(150);
  expect(prepTile?.height).toBe(150);
  expect(autoTile?.width).toBe(150);
  expect(devicesTile?.width).toBe(150);
  expect(shutdownTile?.width).toBe(150);

  await app.hover("id:overlay-tab-automations");
  await app.hover("id:overlay-sleep-mode-toggle");
  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "showTooltip", text: "Automations" } },
    { name: "action", data: { type: "showTooltip", text: null } },
  ]);

  await app.press("id:overlay-tab-automations");
  await app.waitFor("id:overlay-automations-panel");
  expect(app.shows("text:Automation Settings")).toBe(true);
  expect(app.shows("text:Auto Accept Invite Requests")).toBe(true);
  expect(app.shows("text:Automatic Shutdown")).toBe(true);
  expect(app.shows("text:Sleep Detection")).toBe(true);

  await app.press("id:overlay-tab-overview");
  await app.waitFor("id:overlay-overview-panel");

  await app.press("id:overlay-tab-devices");
  await app.waitFor("id:overlay-devices-panel");
  expect(app.shows("text:Device Control")).toBe(true);
  expect(app.shows("id:overlay-power-off-all-controllers")).toBe(true);
  expect(app.shows("id:overlay-power-off-all-trackers")).toBe(true);
  expect(app.shows("id:overlay-power-off-all-both")).toBe(true);

  await app.press("id:overlay-devices-back");
  await app.waitFor("id:overlay-overview-panel");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "showTooltip", text: "Automations" } },
    { name: "action", data: { type: "showTooltip", text: null } },
    { name: "action", data: { type: "setTab", tab: "automations" } },
    { name: "action", data: { type: "setTab", tab: "overview" } },
    { name: "action", data: { type: "setTab", tab: "devices" } },
    { name: "action", data: { type: "setTab", tab: "overview" } },
  ]);
});

test("shutdown dialog enforces 2s safety lock, confirms and closes dashboard, and running view cancels", async () => {
  const app = await open("./App.tsx", { ...BASE_OPTIONS, clock: {} });
  await app.waitFor("id:overlay-open-shutdown-dialog");

  await app.press("id:overlay-open-shutdown-dialog");
  await app.waitFor("id:overlay-shutdown-dialog");
  expect(app.shows("text:Shutdown Sequence")).toBe(true);
  expect(app.enabled("id:overlay-shutdown-confirm")).toBe(false);

  await app.clock!.runFor(1500);
  expect(app.enabled("id:overlay-shutdown-confirm")).toBe(false);

  await app.clock!.runFor(600);
  expect(app.enabled("id:overlay-shutdown-confirm")).toBe(true);

  await app.press("id:overlay-shutdown-dialog-cancel");
  await app.waitFor("id:overlay-overview-panel");
  expect(app.host.posts()).toEqual([]);

  await app.press("id:overlay-open-shutdown-dialog");
  await app.waitFor("id:overlay-shutdown-dialog");
  expect(app.enabled("id:overlay-shutdown-confirm")).toBe(false);
  await app.clock!.runFor(2100);
  expect(app.enabled("id:overlay-shutdown-confirm")).toBe(true);

  await app.press("id:overlay-shutdown-confirm");
  await app.waitFor("id:overlay-overview-panel");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "triggerShutdownSequence" } },
    { name: "action", data: { type: "closeDashboard" } },
  ]);

  await app.host.send("overlay", {
    role: "dashboard",
    state: {
      ...DEFAULT_OVERLAY_STATE,
      automations: {
        ...DEFAULT_OVERLAY_STATE.automations,
        shutdownAutomations: {
          ...DEFAULT_OVERLAY_STATE.automations.shutdownAutomations,
          running: true,
        },
      },
    },
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-shutdown-running");
  expect(app.shows("text:Shutting Down")).toBe(true);

  await app.press("id:overlay-shutdown-cancel");
  expect(app.host.posts().at(-1)).toEqual({
    name: "action",
    data: { type: "cancelShutdownSequence" },
  });
});

test("sleep mode enables with 500ms auto-close, prepare for sleep works, and status bar hides offline VRC user", async () => {
  const app = await open("./App.tsx", { ...BASE_OPTIONS, clock: {} });
  await app.waitFor("id:overlay-sleep-mode-toggle");
  expect(app.shows("text:Inactive")).toBe(true);
  expect(app.shows("id:overlay-vrc-status")).toBe(true);
  expect(app.shows("text:OyasumiUser")).toBe(true);

  await app.press("id:overlay-sleep-prep-button");
  await app.press("id:overlay-sleep-mode-toggle");
  await app.waitFor("text:Active");

  await app.clock!.runFor(400);
  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "prepareForSleep" } },
    { name: "action", data: { type: "toggleSleepMode", enabled: true } },
  ]);

  await app.clock!.runFor(200);
  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "prepareForSleep" } },
    { name: "action", data: { type: "toggleSleepMode", enabled: true } },
    { name: "action", data: { type: "closeDashboard" } },
  ]);

  await app.press("id:overlay-sleep-mode-toggle");
  await app.waitFor("text:Inactive");
  await app.clock!.runFor(600);
  expect(app.host.posts().at(-1)).toEqual({
    name: "action",
    data: { type: "toggleSleepMode", enabled: false },
  });

  await app.host.send("overlay", {
    role: "dashboard",
    state: { ...DEFAULT_OVERLAY_STATE, vrcStatus: "Offline" },
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-clock");
  expect(app.shows("id:overlay-vrc-status")).toBe(false);
});

test("slider mode switches between Brightness (simple & advanced Software-on-top) and CCT with 6600K snap", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.waitFor("id:overlay-brightness-simple");
  expect(app.shows("text:Brightness")).toBe(true);
  expect(app.shows("text:80%")).toBe(true);
  expect(app.shows("id:overlay-cct-slider")).toBe(false);

  const sliderLayout = app.layout("label:Brightness");
  expect(sliderLayout).not.toBeNull();
  expect(sliderLayout!.clipped).toBe(false);
  expect(sliderLayout!.y + sliderLayout!.height).toBeLessThanOrEqual(1024);

  await app.drag("label:Brightness", { x: -80, y: 0 });
  expect(
    app.host.posts().some(
      (p) =>
        p.name === "action" &&
        typeof p.data === "object" &&
        p.data !== null &&
        (p.data as { type?: string }).type === "setBrightness",
    ),
  ).toBe(true);

  await app.press("id:overlay-slider-mode-toggle");
  await app.waitFor("id:overlay-cct-slider");
  expect(app.shows("text:Colour Temperature")).toBe(true);
  expect(app.shows("text:6600K")).toBe(true);

  // Small drag within ±400K around 6600K snaps back to 6600K
  await app.drag("label:Colour Temperature", { x: 8, y: 0 });
  const cctValuesAfterSmallDrag = app.host
    .posts()
    .filter(
      (p) =>
        p.name === "action" &&
        typeof p.data === "object" &&
        p.data !== null &&
        (p.data as { type?: string }).type === "setCct",
    )
    .map((p) => (p.data as { value: number }).value);
  expect(cctValuesAfterSmallDrag.length).toBeGreaterThan(0);
  expect(cctValuesAfterSmallDrag.at(-1)).toBe(6600);

  // Larger drag away from 6600K moves past the ±400K snap zone
  await app.drag("label:Colour Temperature", { x: -120, y: 0 });
  const cctValuesAfterBigDrag = app.host
    .posts()
    .filter(
      (p) =>
        p.name === "action" &&
        typeof p.data === "object" &&
        p.data !== null &&
        (p.data as { type?: string }).type === "setCct",
    )
    .map((p) => (p.data as { value: number }).value);
  expect(cctValuesAfterBigDrag.at(-1)).toBeLessThan(6200);

  // Toggle back to Brightness and verify advanced mode renders Software on top of Hardware
  await app.press("id:overlay-slider-mode-toggle");
  await app.waitFor("id:overlay-brightness-simple");

  await app.host.send("overlay", {
    role: "dashboard",
    state: {
      ...DEFAULT_OVERLAY_STATE,
      brightnessState: {
        ...DEFAULT_OVERLAY_STATE.brightnessState,
        advancedMode: true,
        hardwareBrightnessAvailable: true,
        softwareBrightness: 70,
        hardwareBrightness: 110,
      },
    },
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-brightness-software");
  expect(app.shows("id:overlay-brightness-hardware")).toBe(true);
  expect(app.shows("text:70%")).toBe(true);
  expect(app.shows("text:110%")).toBe(true);

  const softwareLayout = app.layout("id:overlay-brightness-software");
  const hardwareLayout = app.layout("id:overlay-brightness-hardware");
  expect(softwareLayout).not.toBeNull();
  expect(hardwareLayout).not.toBeNull();
  expect(softwareLayout!.y).toBeLessThan(hardwareLayout!.y);
});

test("automations 5 switches (including toggleShutdownTriggers) and sleep detector sensitivity & calibration work", async () => {
  const app = await open("./App.tsx", BASE_OPTIONS);
  await app.press("id:overlay-tab-automations");
  await app.waitFor("id:overlay-automations-panel");

  const panelLayout = app.layout("id:overlay-automations-panel");
  expect(panelLayout).not.toBeNull();
  expect(panelLayout!.height).toBeLessThan(960);

  const calibrateLayout = app.layout("id:overlay-calibrate-sleep-detector");
  expect(calibrateLayout).not.toBeNull();
  expect(calibrateLayout!.clipped).toBe(false);
  expect(calibrateLayout!.y + calibrateLayout!.height).toBeLessThanOrEqual(1024);

  await app.press("id:overlay-switch-auto-invite");
  await app.press("id:overlay-switch-auto-status");
  await app.press("id:overlay-switch-auto-animations");
  expect(app.accessibility("id:overlay-switch-auto-shutdown")?.checked).toBe("false");
  await app.press("id:overlay-switch-auto-shutdown");
  expect(app.accessibility("id:overlay-switch-auto-shutdown")?.checked).toBe("true");
  await app.press("id:overlay-switch-auto-sleep-detector");

  expect(app.shows("id:overlay-sleep-detector-sensitivity")).toBe(true);
  expect(app.shows("id:overlay-sleep-detector-calibration-value")).toBe(true);
  expect(app.shows("text:0.0100")).toBe(true);

  await app.press("id:overlay-sleep-sensitivity-high");
  await app.waitFor("text:High sensitivity, 23:00 - 07:00");

  await app.press("id:overlay-calibrate-sleep-detector");
  await app.waitFor("text:Calibrating");

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "setTab", tab: "automations" } },
    { name: "action", data: { type: "toggleAutoAcceptInviteRequests" } },
    { name: "action", data: { type: "toggleStatusBasedOnPlayerCount" } },
    { name: "action", data: { type: "toggleSleepingAnimations" } },
    { name: "action", data: { type: "toggleShutdownTriggers" } },
    { name: "action", data: { type: "toggleSleepDetector" } },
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

test("device control 3 bulk tiles emit addNotification, powerOffAllDevices, cooldown, and auto-close", async () => {
  const app = await open("./App.tsx", { ...BASE_OPTIONS, clock: {} });
  await app.press("id:overlay-tab-devices");
  await app.waitFor("id:overlay-devices-panel");

  await app.press("id:overlay-power-off-all-trackers");
  expect(app.enabled("id:overlay-power-off-all-trackers")).toBe(false);
  await app.clock!.runFor(600);
  expect(app.enabled("id:overlay-power-off-all-trackers")).toBe(true);

  await app.press("id:overlay-power-off-all-controllers");
  expect(app.enabled("id:overlay-power-off-all-controllers")).toBe(false);
  await app.clock!.runFor(600);
  expect(app.enabled("id:overlay-power-off-all-controllers")).toBe(true);

  await app.press("id:overlay-power-off-all-both");
  await app.clock!.runFor(600);

  expect(app.host.posts()).toEqual([
    { name: "action", data: { type: "setTab", tab: "devices" } },
    {
      name: "action",
      data: {
        type: "addNotification",
        message: "Turning off your trackers",
        duration: 3000,
      },
    },
    { name: "action", data: { type: "powerOffAllDevices", target: "trackers" } },
    {
      name: "action",
      data: {
        type: "addNotification",
        message: "Turning off your controllers",
        duration: 3000,
      },
    },
    { name: "action", data: { type: "powerOffAllDevices", target: "controllers" } },
    { name: "action", data: { type: "closeDashboard" } },
    {
      name: "action",
      data: {
        type: "addNotification",
        message: "Turning off both your controllers and your trackers",
        duration: 3000,
      },
    },
    { name: "action", data: { type: "powerOffAllDevices", target: "all" } },
    { name: "action", data: { type: "closeDashboard" } },
  ]);
});

test("queued notifications leave room for a long translated message and reset the progress bar", async () => {
  const app = await open("./App.tsx", { ...BASE_OPTIONS, height: 512, clock: { time: 0 } });
  const notifications = [
    { id: "long", message: "睡眠检测已启动。如果您仍然醒着，请摇头取消。".repeat(10), duration: 60000 },
    { id: "next", message: "Next", duration: 3000 },
    { id: "last", message: "Last", duration: 3000 },
  ];
  await app.host.send("overlay", { role: "notifications", state: DEFAULT_OVERLAY_STATE, notifications });
  await app.waitFor("id:overlay-notification-long");
  const card = app.layout("id:overlay-notification-long")!;
  expect(card.y).toBeGreaterThanOrEqual(22);
  expect(card.y + card.height).toBeLessThanOrEqual(512);
  await app.clock!.runFor(31000);
  const bar = app.layout("id:overlay-notification-progress")!;
  expect(bar.width).toBeGreaterThan(280);
  expect(bar.width).toBeLessThan(320);
  await app.host.send("overlay", { role: "notifications", state: DEFAULT_OVERLAY_STATE, notifications: notifications.slice(1) });
  await app.waitFor("id:overlay-notification-next");
  expect(app.shows("id:overlay-notification-progress")).toBe(false);
  await app.clock!.runFor(1900);
  expect(app.layout("id:overlay-notification-progress")!.width).toBe(300);
});

test("notifications 800px toast, top-half tooltip, frameless splash, dashboardNotice, and CJK locale render cleanly", async () => {
  const app = await open("./App.tsx", { ...BASE_OPTIONS, height: 512 });

  await app.host.send("overlay", {
    role: "notifications",
    state: DEFAULT_OVERLAY_STATE,
    notifications: [
      { id: "n-1", message: "Sleep Mode Enabled", duration: 3000 },
      { id: "n-2", message: "Brightness 40%", duration: 3000 },
    ],
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-notification-n-1");
  expect(app.viewStyle("id:overlay-notifications")?.backgroundColor ?? null).toBeNull();
  const notifLayout = app.layout("id:overlay-notification-n-1");
  expect(notifLayout).not.toBeNull();
  expect(notifLayout!.width).toBe(800);
  expect(app.shows("text:Sleep Mode Enabled")).toBe(true);

  await app.setViewport(512, 512);
  await app.host.send("overlay", {
    role: "tooltip",
    state: DEFAULT_OVERLAY_STATE,
    tooltipText: "Prepare for sleep",
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-tooltip-card");
  expect(app.viewStyle("id:overlay-tooltip")?.backgroundColor ?? null).toBeNull();
  const tooltipLayout = app.layout("id:overlay-tooltip-card");
  expect(tooltipLayout).not.toBeNull();
  expect(tooltipLayout!.y + tooltipLayout!.height).toBeLessThanOrEqual(256);
  expect(app.shows("text:Prepare for sleep")).toBe(true);

  await app.setViewport(1024, 1024);
  await app.host.send("overlay", {
    role: "splash",
    state: DEFAULT_OVERLAY_STATE,
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-splash");
  expect(app.viewStyle("id:overlay-splash")?.backgroundColor ?? null).toBeNull();
  expect(app.shows("text:Oyasumi")).toBe(true);
  expect(app.shows("text:VR")).toBe(true);
  expect(app.shows("text:VR Sleeping Utilities")).toBe(true);

  await app.setViewport(1280, 720);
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

  await app.setViewport(1024, 1024);
  await app.host.send("overlay", {
    role: "dashboard",
    state: { ...DEFAULT_OVERLAY_STATE, locale: "ja" },
  } satisfies OverlayHostPayload);
  await app.waitFor("id:overlay-dashboard");
  expect(app.shows("text:睡眠モード")).toBe(true);
});
