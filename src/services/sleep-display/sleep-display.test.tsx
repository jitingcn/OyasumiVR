import { afterEach, beforeEach, describe, expect, test } from "nsh/test";
import {
  APP_SETTINGS_DEFAULT,
  AUTOMATION_CONFIGS_DEFAULT,
  OVRInputEventAction,
  type CoreOVRDevice,
  type DMKnownDevice,
  type OVRDevice,
  type SleepDetectorStateReport,
  type SteamFrameConnectionState,
  type SteamFramePairing,
} from "../../models";
import { kelvinToRgb } from "../../utils/cct-utils";
import { deepClone } from "../../utils/object-utils";
import { sleep } from "../../utils/promise-utils";
import {
  appSettings,
  automationConfigs,
  emitTestCoreEvent,
  eventLog,
  getStoreKey,
  initAppSettings,
  initCore,
  initAutomationConfigs,
  initEventLog,
  initStores,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setStoreKey,
  setTestCommandHandler,
  storesLoaded,
  updateAppSettings,
  updateAutomationConfig,
} from "../foundation";
import {
  initBigscreenBeyondService,
  resetBigscreenBeyondForTest,
} from "../hardware-system/bigscreen-beyond-automations";
import {
  initDeviceManagerService,
  resetDeviceManagerForTest,
  setDeviceSettings,
} from "../hardware-system/device-manager";
import { initOpenvrService, resetOpenvrForTest } from "../hardware-system/openvr";
import {
  initSteamFrameService,
  removeSteamFramePairing,
  resetSteamFrameForTest,
  updateSteamFramePairing,
} from "../hardware-system/steam-frame";
import {
  STEAM_FRAME_BOUNDS,
  activeCctDriver,
  activeHardwareBrightnessDriver,
  anyBrightnessTransitionActive,
  anyCctTransitionActive,
  applyHmdConnectAutomations,
  autoSunriseTime,
  autoSunsetTime,
  bigscreenBeyondHardwareBrightnessDriver,
  bigscreenBeyondSwToHwValue,
  brightnessAdvancedMode,
  calibrateSleepDetector,
  cancelCctTransition,
  cancelHardwareBrightnessTransition,
  cancelSimpleBrightnessTransition,
  cancelSoftwareBrightnessTransition,
  cctBounds,
  cctCssColor,
  cctEnabled,
  cctSoftwareMode,
  cctSoftwareTint,
  cctTransitionTarget,
  cctTransitioning,
  cctValue,
  computeSleepPreparationAvailable,
  determineHmdConnectAutomations,
  disableSleepMode,
  enableSleepMode,
  evaluateSleepModeDisableAfterTime,
  evaluateSunriseSunsetTick,
  forceSleepingPose,
  getSleepDetectorThresholdValues,
  handleSleepDetectorStateReport,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  hardwareBrightnessTransitionTarget,
  hardwareBrightnessTransitioning,
  initBrightnessCctAutomationService,
  initCctControlService,
  initHardwareBrightnessControl,
  initSimpleBrightnessService,
  initSleepDetectionAutomations,
  initSleepDisplayServices,
  initSleepModeState,
  initSleepPreparationService,
  initSleepService,
  initSoftwareBrightnessService,
  isBrightnessTransitionActive,
  isCctTransitionActive,
  isInActivationWindow,
  lastSleepDetectorResult,
  lastSleepModeTransition,
  onSleepModeChange,
  onSleepPreparation,
  prepareForSleep,
  processBatteryDevicesForSleepDetection,
  processControllersPoweredOffForSleepDetection,
  processDevicePowerOnForSleepDetection,
  processUprightPoseChange,
  psvr2HardwareBrightnessDriver,
  pushHeartRateSample,
  recordControllerPresence,
  resetSleepDisplayForTest,
  setAdvancedBrightnessMode,
  setCct,
  setHardwareBrightness,
  setSimpleBrightness,
  setSleepDetectorTimingsForTest,
  setSleepMode,
  setSleepModeEnabledAtForDisableAfterTime,
  setSoftwareBrightness,
  setSoftwareBrightnessGamma,
  setSteamVrStatusDebounceMsForTest,
  setTransitionStepMs,
  setUprightPoseTimingsForTest,
  simpleBrightness,
  simpleBrightnessTransitionTarget,
  simpleBrightnessTransitioning,
  sleepCheckActive,
  sleepMode,
  sleepModeEnabledAt,
  sleepPreparationAvailable,
  sleepPreparationCount,
  sleepPreparationTimedOut,
  sleepingPose,
  softwareBrightness,
  softwareBrightnessTransitionTarget,
  softwareBrightnessTransitioning,
  splitSimpleBrightness,
  steamFrameCctControlDriver,
  steamFrameHardwareBrightnessDriver,
  steamVrAnalogGainHardwareBrightnessDriver,
  steamVrCctControlDriver,
  syncCctDriverState,
  syncHardwareBrightnessDriverState,
  toggleSleepMode,
  transitionCct,
  transitionHardwareBrightness,
  transitionSimpleBrightness,
  transitionSoftwareBrightness,
  updateKnownDevices,
  updateOpenVrDevices,
  updateOpenVrStatus,
  updateSleepingPose,
  updateSteamFrameConnections,
  updateSteamFramePairings,
  updateSunriseSunsetTimes,
  valveIndexHardwareBrightnessDriver,
} from "./index";

interface CommandCall {
  command: string;
  args: Record<string, unknown> | undefined;
}

function makeDevice(overrides: Partial<OVRDevice> = {}): OVRDevice {
  return {
    index: 0,
    class: "HMD",
    role: "Invalid",
    battery: 1,
    providesBatteryStatus: false,
    canPowerOff: false,
    isCharging: false,
    dongleId: "",
    serialNumber: "LHR-HMD-01",
    hardwareRevision: "",
    manufacturerName: "Valve",
    modelNumber: "Index",
    powerMethod: "Lighthouse",
    isTurningOff: false,
    isConnected: true,
    ...overrides,
  };
}

function makeCoreDevice(overrides: Partial<CoreOVRDevice> = {}): CoreOVRDevice {
  return {
    index: 0,
    class: "HMD",
    role: "Invalid",
    battery: 1,
    providesBatteryStatus: false,
    canPowerOff: false,
    isCharging: false,
    dongleId: "",
    serialNumber: "LHR-HMD-01",
    manufacturerName: "Valve",
    modelNumber: "Index",
    isConnected: true,
    powerMethod: "Lighthouse",
    ...overrides,
  };
}

function makeKnownHmd(
  serial: string,
  settings: DMKnownDevice["settings"]
): DMKnownDevice {
  return {
    id: `OVR_HMD_${serial}`,
    typeName: "HMD",
    deviceType: "HMD",
    defaultName: "HMD",
    disabled: false,
    tagIds: [],
    manufacturer: "Oculus",
    lastSeen: Date.now(),
    settings,
  };
}

function makeFramePairing(id = "frame-pair-1", serial = "SF-001"): SteamFramePairing {
  return {
    id,
    deviceId: `OVR_HMD_${serial}`,
    identity: { serial, model: "Steam Frame", manufacturer: "Valve" },
    address: "192.168.1.50",
    user: "deck",
    privateKey: "priv",
    publicKey: "pub",
    token: "tok",
    complete: true,
  };
}

function makeFrameConnection(
  overrides: Partial<SteamFrameConnectionState> = {}
): SteamFrameConnectionState {
  return {
    pairingId: "frame-pair-1",
    status: "connected",
    updateAvailable: false,
    address: "192.168.1.50",
    certPin: "pin-1",
    brightness: { runtime: true, supported: true, min: 9, max: 125, percentage: 80 },
    cct: { available: true, kelvin: 6600, exact: true },
    controllers: [],
    ...overrides,
  };
}

function expectClose(actual: number | undefined, expected: number, eps = 1e-5): void {
  expect(typeof actual).toBe("number");
  expect(Math.abs((actual ?? Number.NaN) - expected) <= eps).toBe(true);
}

async function flushAsync(delayMs = 10): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  if (delayMs > 0) await sleep(delayMs);
}

let activeCleanups: Array<() => void> = [];

function trackCleanup(fn: () => void): () => void {
  activeCleanups.push(fn);
  return fn;
}

beforeEach(() => {
  activeCleanups = [];
  resetSleepDisplayForTest();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

afterEach(() => {
  while (activeCleanups.length > 0) {
    activeCleanups.pop()?.();
  }
  resetSleepDisplayForTest();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

describe("Store hydration and schema migrations", () => {
  test("migrates legacy settings store, hydrates signals, and honors sleepModeStartupBehaviour", async () => {
    const calls: CommandCall[] = [];
    const legacySettings = {
      ...deepClone(APP_SETTINGS_DEFAULT),
      version: 17,
      userLanguage: "ja",
      sleepModeStartupBehaviour: "PERSIST",
      notificationsEnabled: { types: ["AUTO_ACCEPTED_INVITE_REQUEST", "SLEEP_MODE_ENABLED"] },
      valveIndexMaxBrightness: 145,
    };
    const legacyAutomations = {
      ...deepClone(AUTOMATION_CONFIGS_DEFAULT),
      version: 22,
      BIGSCREEN_BEYOND_FAN_CONTROL: {
        ...deepClone(AUTOMATION_CONFIGS_DEFAULT.BIGSCREEN_BEYOND_FAN_CONTROL),
        allowUnsafeFanSpeed: true,
      },
    };
    const rawSettingsStore = JSON.stringify({
      APP_SETTINGS: legacySettings,
      AUTOMATION_CONFIGS: legacyAutomations,
      SLEEP_MODE: true,
    });
    const rawEventLogStore = JSON.stringify({
      EVENT_LOG: {
        version: 6,
        logs: [
          {
            id: "seed-1",
            type: "sleepModeEnabled",
            time: Date.now() - 60_000,
            reason: { type: "MANUAL", enabled: true },
          },
        ],
      },
    });

    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "read_store_json") {
        if (args?.storeName === "settings.dat") return rawSettingsStore;
        if (args?.storeName === "event-log.dat") return rawEventLogStore;
        return null;
      }
      return null;
    });

    await initStores();
    expect(storesLoaded()).toBe(true);

    const hydratedSettings = initAppSettings();
    const hydratedAutomations = initAutomationConfigs();
    const hydratedLogs = initEventLog();

    expect(hydratedSettings.version).toBe(19);
    expect(hydratedSettings.userLanguage).toBe("ja");
    expect(hydratedSettings.notificationsEnabled.types).toContain("INVITE_AUTOMATIONS");
    expect(hydratedSettings.bigscreenBeyondAllowUnsafeFanSpeed).toBe(true);
    expect(hydratedAutomations.version).toBe(24);
    expect(hydratedLogs.logs.length).toBe(1);
    expect(calls.some((c) => c.command === "store_safety_replace_store")).toBe(true);

    // PERSIST uses persisted SLEEP_MODE = true
    expect(initSleepModeState()).toBe(true);
    expect(sleepMode()).toBe(true);
    expect(sleepModeEnabledAt()).not.toBeNull();

    // INACTIVE overrides persisted state to false
    updateAppSettings({ sleepModeStartupBehaviour: "INACTIVE" });
    expect(initSleepModeState()).toBe(false);
    expect(sleepMode()).toBe(false);
    expect(sleepModeEnabledAt()).toBeNull();

    // ACTIVE overrides persisted state to true
    updateAppSettings({ sleepModeStartupBehaviour: "ACTIVE" });
    expect(initSleepModeState()).toBe(true);
    expect(sleepMode()).toBe(true);
  });
});

describe("Sleep Mode, Sleeping Pose, and EventLog", () => {
  test("enable, disable, toggle, setSleepMode, and sleeping pose updates record EventLog entries", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "sleeping_pose_get") return "SIDE_BACK";
      return null;
    });

    trackCleanup(initSleepService());
    await flushAsync();
    expect(sleepingPose()).toBe("SIDE_BACK");

    const transitions: boolean[] = [];
    const unsub = onSleepModeChange((t) => transitions.push(t.enabled));

    expect(enableSleepMode({ type: "MANUAL" })).toBe(true);
    expect(enableSleepMode({ type: "MANUAL" })).toBe(false); // duplicate no-op
    expect(sleepMode()).toBe(true);
    expect(lastSleepModeTransition()?.enabled).toBe(true);

    expect(toggleSleepMode({ type: "HOTKEY" })).toBe(false);
    expect(sleepMode()).toBe(false);

    expect(setSleepMode(true, { type: "OSC_CONTROL" })).toBe(true);
    expect(sleepMode()).toBe(true);

    // Core event setSleepMode toggles sleep mode off
    emitTestCoreEvent("setSleepMode", false);
    expect(sleepMode()).toBe(false);
    expect(transitions).toEqual([true, false, true, false]);

    const types = eventLog().logs.map((entry) => entry.type);
    expect(types.filter((t) => t === "sleepModeEnabled").length).toBe(2);
    expect(types.filter((t) => t === "sleepModeDisabled").length).toBe(2);

    await forceSleepingPose("SIDE_LEFT");
    expect(sleepingPose()).toBe("SIDE_LEFT");
    expect(
      calls.some((c) => c.command === "sleeping_pose_force" && c.args?.pose === "SIDE_LEFT")
    ).toBe(true);

    emitTestCoreEvent("sleeping-pose-update-event", "UPRIGHT");
    expect(sleepingPose()).toBe("SIDE_FRONT");
    unsub();
  });
});

describe("Sleep Preparation availability and cooldown", () => {
  test("computes availability from configs, enforces cooldown, and recovers after cooldown expires", async () => {
    expect(computeSleepPreparationAvailable()).toBe(false);
    expect(prepareForSleep(40)).toBe(false);
    expect(sleepPreparationAvailable()).toBe(false);
    expect(sleepPreparationCount()).toBe(0);

    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      SLEEP_PREPARATION: {
        ...automationConfigs().BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION,
        enabled: true,
      },
    });
    expect(computeSleepPreparationAvailable()).toBe(true);

    let fired = 0;
    const unsub = onSleepPreparation(() => {
      fired += 1;
    });
    trackCleanup(initSleepPreparationService());

    expect(prepareForSleep(40)).toBe(true);
    expect(sleepPreparationAvailable()).toBe(true);
    expect(sleepPreparationCount()).toBe(1);
    expect(sleepPreparationTimedOut()).toBe(true);
    expect(fired).toBe(1);

    // Blocked while cooldown is active
    expect(prepareForSleep(40)).toBe(false);
    expect(sleepPreparationCount()).toBe(1);

    await sleep(60);
    expect(sleepPreparationTimedOut()).toBe(false);

    // Allowed again after cooldown expires
    expect(prepareForSleep(30)).toBe(true);
    expect(sleepPreparationCount()).toBe(2);
    expect(fired).toBe(2);
    unsub();
  });
});

describe("Sleep-detection automations", () => {
  test("scheduled enable/disable at time via CronMinuteStartEvent and disable after duration", () => {
    setTestCommandHandler(() => null);
    trackCleanup(initSleepDetectionAutomations());

    updateAutomationConfig("SLEEP_MODE_ENABLE_AT_TIME", { enabled: true, time: "23:30" });
    updateAutomationConfig("SLEEP_MODE_DISABLE_AT_TIME", { enabled: true, time: "07:15" });

    emitTestCoreEvent("CronMinuteStartEvent", new Date(2026, 0, 15, 22, 0, 0));
    expect(sleepMode()).toBe(false);

    emitTestCoreEvent("CronMinuteStartEvent", new Date(2026, 0, 15, 23, 30, 0));
    expect(sleepMode()).toBe(true);
    expect(lastSleepModeTransition()?.reason).toMatchObject({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_ENABLE_AT_TIME",
    });

    emitTestCoreEvent("CronMinuteStartEvent", new Date(2026, 0, 16, 7, 15, 0));
    expect(sleepMode()).toBe(false);
    expect(lastSleepModeTransition()?.reason).toMatchObject({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_DISABLE_AT_TIME",
    });

    // Disable after duration (01:30 = 90 minutes)
    updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", { enabled: true, duration: "01:30" });
    enableSleepMode({ type: "MANUAL" });
    const startMs = 1_700_000_000_000;
    setSleepModeEnabledAtForDisableAfterTime(startMs);
    expect(evaluateSleepModeDisableAfterTime(startMs + 60 * 60 * 1000)).toBe(false);
    expect(sleepMode()).toBe(true);
    expect(evaluateSleepModeDisableAfterTime(startMs + 90 * 60 * 1000)).toBe(true);
    expect(sleepMode()).toBe(false);
    expect(lastSleepModeTransition()?.reason).toMatchObject({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_DISABLE_AFTER_TIME",
    });
  });

  test("disables sleep mode on upright pose after minimum laying duration", async () => {
    updateAutomationConfig("SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE", {
      enabled: true,
      duration: 20,
    });
    setUprightPoseTimingsForTest({ debounceMs: 0, minLayingDurationMs: 1_000 });
    enableSleepMode({ type: "MANUAL" });

    const t0 = 10_000;
    processUprightPoseChange("SIDE_BACK", t0);
    // Too short laying down (< 1000ms) -> ignored
    processUprightPoseChange("SIDE_FRONT", t0 + 500);
    await sleep(35);
    expect(sleepMode()).toBe(true);

    // Lay down long enough, then sit upright -> disables after 20ms
    processUprightPoseChange("SIDE_LEFT", t0 + 1_000);
    processUprightPoseChange("SIDE_FRONT", t0 + 2_500);
    expect(sleepMode()).toBe(true);
    await sleep(35);
    expect(sleepMode()).toBe(false);
    expect(lastSleepModeTransition()?.reason).toMatchObject({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE",
    });
  });

  test("enables on battery percentage crossing, controllers off, and disables on device power on + SteamVR stop", () => {
    setTestCommandHandler(() => null);
    setSteamVrStatusDebounceMsForTest(0);
    trackCleanup(initSleepDetectionAutomations());

    // Battery threshold crossing
    updateAutomationConfig("SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE", {
      enabled: true,
      triggerClasses: ["GenericTracker"],
      threshold: 30,
    });
    const tracker = makeDevice({
      index: 3,
      class: "GenericTracker",
      serialNumber: "TRK-1",
      battery: 0.4,
      canPowerOff: true,
    });
    expect(processBatteryDevicesForSleepDetection([tracker])).toBe(false);
    // Charging tracker below threshold must not trigger
    expect(
      processBatteryDevicesForSleepDetection([{ ...tracker, battery: 0.2, isCharging: true }])
    ).toBe(false);
    expect(sleepMode()).toBe(false);
    // Discharging tracker crossing below 30% triggers sleep mode
    expect(
      processBatteryDevicesForSleepDetection([{ ...tracker, battery: 0.25, isCharging: false }])
    ).toBe(true);
    expect(sleepMode()).toBe(true);
    disableSleepMode({ type: "MANUAL" });

    // Controllers powered off (only when ALL power-controlled controllers turn off)
    updateAutomationConfig("SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF", { enabled: true });
    const leftCtrl = makeDevice({
      index: 1,
      class: "Controller",
      serialNumber: "CTRL-L",
      canPowerOff: true,
      isConnected: true,
    });
    const rightCtrl = makeDevice({
      index: 2,
      class: "Controller",
      serialNumber: "CTRL-R",
      canPowerOff: true,
      isConnected: true,
    });
    expect(processControllersPoweredOffForSleepDetection([leftCtrl, rightCtrl])).toBe(false);
    expect(
      processControllersPoweredOffForSleepDetection([
        { ...leftCtrl, isConnected: false },
        rightCtrl,
      ])
    ).toBe(false);
    expect(sleepMode()).toBe(false);
    expect(
      processControllersPoweredOffForSleepDetection([
        { ...leftCtrl, isConnected: false },
        { ...rightCtrl, isConnected: false },
      ])
    ).toBe(true);
    expect(sleepMode()).toBe(true);

    // Device power on disables sleep mode
    updateAutomationConfig("SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON", {
      enabled: true,
      triggerClasses: ["Controller"],
    });
    processDevicePowerOnForSleepDetection([
      { ...leftCtrl, isConnected: false },
      { ...rightCtrl, isConnected: false },
    ]);
    expect(
      processDevicePowerOnForSleepDetection([
        { ...leftCtrl, isConnected: true },
        { ...rightCtrl, isConnected: false },
      ])
    ).toBe(true);
    expect(sleepMode()).toBe(false);

    // SteamVR stop disables sleep mode when configured
    updateAutomationConfig("SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS", {
      enabled: true,
      disableOnSteamVRStop: true,
    });
    updateOpenVrStatus("INITIALIZED");
    enableSleepMode({ type: "MANUAL" });
    updateOpenVrStatus("INACTIVE");
    expect(sleepMode()).toBe(false);
  });

  test("enables on heart rate calm period and resets on spike or stale gap", () => {
    updateAutomationConfig("SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD", {
      enabled: true,
      heartRateThreshold: 60,
      periodDuration: 30_000,
    });

    const base = 1_000_000_000;
    // Initial sample initializes window (gap from 0 > 20s resets thresholdLastExceeded)
    expect(pushHeartRateSample(55, base)).toBe(false);
    expect(pushHeartRateSample(54, base + 15_000)).toBe(false);
    // Spike above threshold resets the calm window
    expect(pushHeartRateSample(65, base + 25_000)).toBe(false);
    expect(pushHeartRateSample(52, base + 40_000)).toBe(false);
    expect(pushHeartRateSample(50, base + 55_000)).toBe(true);
    expect(sleepMode()).toBe(true);
    expect(lastSleepModeTransition()?.reason).toMatchObject({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD",
    });
  });

  test("sleep detector enforces activation window, calibration, presence/pose guards, and sleep check dismissal", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "overlay_add_notification") {
        return { notificationId: "notif-sleep-check" };
      }
      return null;
    });
    setSleepDetectorTimingsForTest({ sleepCheckCountdownMs: 30 });
    trackCleanup(initSleepDetectionAutomations());

    // Overnight activation window 23:00 -> 07:00
    expect(isInActivationWindow([23, 0], [7, 0], [23, 30])).toBe(true);
    expect(isInActivationWindow([23, 0], [7, 0], [2, 15])).toBe(true);
    expect(isInActivationWindow([23, 0], [7, 0], [14, 0])).toBe(false);

    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
      enabled: true,
      calibrationValue: 0.01,
      sensitivity: "MEDIUM",
      sleepCheck: true,
      detectionWindowMinutes: 15,
      activationWindow: true,
      activationWindowStart: [23, 0],
      activationWindowEnd: [7, 0],
      considerControllerPresence: true,
      considerSleepingPose: true,
    });

    const nowMs = Date.now();
    const baseReport: SleepDetectorStateReport = {
      distanceInLast15Minutes: 0.5,
      distanceInLast10Minutes: 0.3,
      distanceInLast5Minutes: 0.2,
      distanceInLast1Minute: 0.05,
      distanceInLast10Seconds: 0.025,
      rotationInLast15Minutes: 0,
      rotationInLast10Minutes: 0,
      rotationInLast5Minutes: 0,
      rotationInLast1Minute: 0,
      rotationInLast10Seconds: 0,
      startTime: nowMs - 20 * 60 * 1000,
      lastLog: nowMs,
    };

    // Outside activation window
    expect(
      await handleSleepDetectorStateReport(baseReport, { nowMs, nowTime: [14, 0] })
    ).toBe("NOT_IN_ACTIVATION_WINDOW");

    // Calibration updates calibrationValue and threshold table
    const calibrated = await calibrateSleepDetector(nowMs);
    expect(calibrated).toBe(0.025);
    expect(automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.calibrationValue).toBe(0.025);
    const mediumThreshold = getSleepDetectorThresholdValues().find(
      (entry) => entry.sensitivity === "MEDIUM"
    );
    expectClose(mediumThreshold?.threshold, 0.025 * 200);

    // Too much movement rejected
    expect(
      await handleSleepDetectorStateReport(
        { ...baseReport, distanceInLast15Minutes: 99 },
        { nowMs, nowTime: [1, 0] }
      )
    ).toBe("TOO_MUCH_MOVEMENT");

    // Controller presence guard blocks recent input
    recordControllerPresence(nowMs - 60_000);
    expect(
      await handleSleepDetectorStateReport(baseReport, { nowMs, nowTime: [1, 0] })
    ).toBe("CONTROLLER_PRESENCE_INDICATED_TOO_RECENTLY");

    // Upright pose guard blocks while upright
    updateSleepingPose("SIDE_FRONT");
    expect(
      await handleSleepDetectorStateReport(baseReport, {
        nowMs: nowMs + 20 * 60 * 1000,
        nowTime: [1, 0],
      })
    ).toBe("POSE_UPRIGHT_TOO_RECENTLY");

    // Move to laying down and advance past 15m window -> sleep check starts, dismissed by head_shake
    updateSleepingPose("SIDE_BACK");
    const laterMs = nowMs + 40 * 60 * 1000;
    const checkResult = await handleSleepDetectorStateReport(
      { ...baseReport, startTime: laterMs - 20 * 60 * 1000 },
      { nowMs: laterMs, nowTime: [1, 0] }
    );
    expect(checkResult).toBe("SLEEP_CHECK");
    expect(sleepCheckActive()).toBe(true);

    emitTestCoreEvent("gesture-detected-event", { gesture: "head_shake" });
    await flushAsync(15);
    expect(sleepCheckActive()).toBe(false);
    expect(sleepMode()).toBe(false);
    expect(lastSleepDetectorResult()).toBe("SLEEP_CHECK_USER_AWAKE");
    expect(eventLog().logs.some((e) => e.type === "sleepDetectorEnableCancelled")).toBe(true);

    // Controller presence input event also works and after rate limit expires, sleep check completes
    const finalMs = laterMs + 20 * 60 * 1000;
    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.IndicatePresence,
      device: makeCoreDevice({ index: 1, class: "Controller" }),
      pressed: false,
    });
    const finalResult = await handleSleepDetectorStateReport(
      { ...baseReport, startTime: finalMs - 20 * 60 * 1000 },
      { nowMs: finalMs, nowTime: [2, 0] }
    );
    expect(finalResult).toBe("SLEEP_CHECK");
    await sleep(50);
    expect(sleepMode()).toBe(true);
    expect(lastSleepDetectorResult()).toBe("SLEEP_MODE_ENABLED");
    expect(calls.some((c) => c.command === "overlay_add_notification")).toBe(true);
  });
});

describe("Software, Simple vs Advanced Brightness, and Transition Cancellation", () => {
  test("splits simple brightness across software and hardware ranges and restores on mode change", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_get_analog_gain") return 1.0;
      return null;
    });

    trackCleanup(initSoftwareBrightnessService());
    trackCleanup(initHardwareBrightnessControl({ bsbPollIntervalMs: 0 }));
    trackCleanup(initSimpleBrightnessService());

    // Pure math verification matching upstream splitSimpleBrightness
    expect(splitSimpleBrightness(5, [20, 100])).toEqual({ software: 25, hardware: 20 });
    expect(splitSimpleBrightness(20, [20, 100])).toEqual({ software: 100, hardware: 20 });
    expect(splitSimpleBrightness(60, [20, 100])).toEqual({ software: 100, hardware: 60 });
    expect(splitSimpleBrightness(100, [9, 160])).toEqual({ software: 100, hardware: 160 });

    // Connect PSVR2 (softwareStops: [50, 100], non-pushing)
    updateOpenVrStatus("INITIALIZED");
    updateOpenVrDevices([
      makeDevice({
        manufacturerName: "SIE",
        modelNumber: "PS VR2",
        displaySupportsAnalogGain: true,
      }),
    ]);
    expect(activeHardwareBrightnessDriver()?.id).toBe("psvr2");
    expect(hardwareBrightnessBounds()).toEqual([50, 100]);

    // Below hardware minimum (25% simple -> 50% software, 50% hardware)
    await setSimpleBrightness(25);
    expect(simpleBrightness()).toBe(25);
    expect(softwareBrightness()).toBe(50);
    expect(hardwareBrightness()).toBe(50);
    expect(
      calls.some(
        (c) =>
          c.command === "openvr_set_image_brightness" &&
          Math.abs(Number(c.args?.brightness) - 0.5) < 1e-6
      )
    ).toBe(true);

    // Above hardware minimum (75% simple -> 100% software, 75% hardware)
    await setSimpleBrightness(75);
    expect(softwareBrightness()).toBe(100);
    expect(hardwareBrightness()).toBe(75);

    // Switch to advanced mode: independent software and hardware controls
    await setAdvancedBrightnessMode(true);
    expect(brightnessAdvancedMode()).toBe(true);
    await setSoftwareBrightness(40);
    await setHardwareBrightness(60);
    expect(softwareBrightness()).toBe(40);
    expect(hardwareBrightness()).toBe(60);
    expect(simpleBrightness()).toBe(75);

    // Returning to simple mode reapplies stored 75% simple brightness
    await setAdvancedBrightnessMode(false);
    expect(brightnessAdvancedMode()).toBe(false);
    expect(softwareBrightness()).toBe(100);
    expect(hardwareBrightness()).toBe(75);

    // Gamma update re-applies software brightness
    await setSoftwareBrightnessGamma(0.7);
    expect(
      calls.some(
        (c) =>
          c.command === "openvr_set_image_brightness" &&
          c.args?.perceivedBrightnessAdjustmentGamma === 0.7
      )
    ).toBe(true);

    // A failed OpenVR brightness write allows the same percentage to retry cleanly.
    let shouldFail = true;
    let retryAttempts = 0;
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_set_image_brightness") {
        retryAttempts += 1;
        if (shouldFail) {
          shouldFail = false;
          throw new Error("overlay unavailable");
        }
      }
      return null;
    });
    await setSoftwareBrightness(55);
    expect(softwareBrightness()).toBe(55);
    expect(retryAttempts).toBe(1);
    await setSoftwareBrightness(55);
    expect(retryAttempts).toBe(2);
    await setSoftwareBrightness(55);
    expect(retryAttempts).toBe(2);
  });

  test("cancels active software, simple, and hardware transitions mid-flight without reaching target", async () => {
    setTestCommandHandler((command) => {
      if (command === "openvr_get_analog_gain") return 1.0;
      return null;
    });
    setTransitionStepMs(5);

    trackCleanup(initSoftwareBrightnessService());
    trackCleanup(initHardwareBrightnessControl({ bsbPollIntervalMs: 0 }));
    trackCleanup(initSimpleBrightnessService());

    // Software transition + cancellation
    const swTask = transitionSoftwareBrightness(10, 200);
    expect(softwareBrightnessTransitioning()).toBe(true);
    expect(softwareBrightnessTransitionTarget()).toBe(10);
    await sleep(30);
    cancelSoftwareBrightnessTransition();
    expect(swTask.isCancelled()).toBe(true);
    expect(softwareBrightnessTransitioning()).toBe(false);
    expect(softwareBrightnessTransitionTarget()).toBeNull();
    const stoppedSw = softwareBrightness();
    expect(stoppedSw).toBeGreaterThan(10);
    await sleep(30);
    expect(softwareBrightness()).toBe(stoppedSw);

    // Simple transition completing cleanly
    await setSimpleBrightness(100);
    const simpleDone = transitionSimpleBrightness(40, 25);
    expect(simpleBrightnessTransitioning()).toBe(true);
    expect(simpleBrightnessTransitionTarget()).toBe(40);
    await sleep(60);
    expect(simpleDone.isComplete()).toBe(true);
    expect(simpleBrightness()).toBe(40);
    expect(simpleBrightnessTransitioning()).toBe(false);

    // Simple transition cancelled mid-flight
    const simpleCancel = transitionSimpleBrightness(100, 250);
    expect(simpleBrightnessTransitioning()).toBe(true);
    await sleep(25);
    cancelSimpleBrightnessTransition();
    expect(simpleCancel.isCancelled()).toBe(true);
    expect(simpleBrightnessTransitioning()).toBe(false);
    expect(simpleBrightness()).toBeLessThan(100);

    // Hardware transition cancelled mid-flight on PSVR2
    updateOpenVrStatus("INITIALIZED");
    updateOpenVrDevices([
      makeDevice({
        manufacturerName: "SIE",
        modelNumber: "PS VR2",
        displaySupportsAnalogGain: true,
      }),
    ]);
    await setHardwareBrightness(100);
    const hwTask = transitionHardwareBrightness(50, 250);
    expect(hardwareBrightnessTransitioning()).toBe(true);
    expect(hardwareBrightnessTransitionTarget()).toBe(50);
    await sleep(25);
    cancelHardwareBrightnessTransition();
    expect(hwTask.isCancelled()).toBe(true);
    expect(hardwareBrightnessTransitioning()).toBe(false);
    expect(hardwareBrightness()).toBeGreaterThan(50);
  });
});

describe("Hardware brightness driver dispatch", () => {
  test("loads the paired Frame and applies device settings without writing to SteamVR", async () => {
    const frame = makeDevice({ modelNumber: "Steam Frame", serialNumber: "SF-001" });
    const pairing = { ...makeFramePairing(), certPin: "pin-1", hostKeyPin: "key", port: 38440 };
    const calls: CommandCall[] = [];
    let failSave = false;
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_status") return "INITIALIZED";
      if (command === "openvr_get_devices") return [frame];
      if (command === "steam_frame_get_connection_states") {
        return [makeFrameConnection({ cct: { available: true, kelvin: 3100, exact: true } })];
      }
      if (command === "protect_secret" || command === "unprotect_secret") return args?.secret;
      if (command === "write_store_json" && failSave) throw new Error("disk full");
      if (command === "steam_frame_set_brightness") return args?.percentage;
      if (command === "steam_frame_set_cct") return { available: true, kelvin: args?.kelvin, exact: true };
      return null;
    });
    await initCore();
    setStoreKey("settings", "DEVICE_MANAGER", {
      version: 3,
      knownDevices: [makeKnownHmd("SF-001", { model: "STEAM_FRAME", maxBrightness: 115 })],
      tags: [],
    });
    setStoreKey("settings", "STEAM_FRAME_PAIRING", { version: 1, pairings: [pairing] });
    trackCleanup(resetOpenvrForTest);
    trackCleanup(resetSteamFrameForTest);
    trackCleanup(resetDeviceManagerForTest);
    initDeviceManagerService();
    trackCleanup(initHardwareBrightnessControl({ bsbPollIntervalMs: 0 }));
    trackCleanup(initCctControlService());
    await initOpenvrService({ pollAutoLaunch: false });
    await initSteamFrameService();
    expect(hardwareBrightness()).toBe(80);
    expect(cctValue()).toBe(3100);
    expect(hardwareBrightnessBounds()).toEqual([9, 115]);
    await setHardwareBrightness(125);
    expect(hardwareBrightness()).toBe(115);
    setDeviceSettings(pairing.deviceId, { model: "STEAM_FRAME", maxBrightness: 105 });
    await flushAsync();
    expect(hardwareBrightness()).toBe(105);
    expect(calls.filter((c) => c.command === "steam_frame_set_brightness").map((c) => c.args?.percentage))
      .toEqual([115, 105]);
    await setCct(2800);
    expect(calls.some((c) => c.command === "steam_frame_set_cct" && c.args?.kelvin === 2800)).toBe(true);
    failSave = true;
    const failed = await removeSteamFramePairing(pairing.deviceId).then(() => false, () => true);
    expect(failed).toBe(true);
    expect(hardwareBrightnessAvailable()).toBe(true);
    expect(getStoreKey("settings", "STEAM_FRAME_PAIRING", null)).toEqual({ version: 1, pairings: [pairing] });
    failSave = false;
    await updateSteamFramePairing(pairing.deviceId, { complete: false });
    expect(hardwareBrightnessAvailable()).toBe(false);
    expect(cctEnabled()).toBe(false);
    await setCct(3200);
    expect(calls.some((c) => c.command === "openvr_set_analog_color_temp")).toBe(false);
    await updateSteamFramePairing(pairing.deviceId, { complete: true });
    expect(hardwareBrightnessAvailable()).toBe(true);
    expect(cctEnabled()).toBe(true);
  });

  test("reads initial gain and reapplies the cached percentage when the HMD gain range changes", async () => {
    const writes: number[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "openvr_get_analog_gain") return 0.5;
      if (command === "openvr_set_analog_gain") writes.push(Number(args?.analogGain));
      return null;
    });
    const hmd = makeDevice({ manufacturerName: "Other", modelNumber: "Other", serialNumber: "G1" });
    setStoreKey("settings", "DEVICE_MANAGER", {
      version: 3, knownDevices: [makeKnownHmd("G1", undefined)], tags: [],
    });
    trackCleanup(resetDeviceManagerForTest);
    initDeviceManagerService();
    trackCleanup(initHardwareBrightnessControl({ bsbPollIntervalMs: 0 }));
    trackCleanup(initSimpleBrightnessService());
    trackCleanup(initCctControlService());
    updateOpenVrStatus("INITIALIZED");
    updateOpenVrDevices([hmd]);
    expect(hardwareBrightnessAvailable()).toBe(false);
    expect(cctEnabled()).toBe(false);
    setDeviceSettings("OVR_HMD_G1", {
      model: "OTHER_HMD", hardwareBrightnessOnUnsupportedHmd: true, cctControlOnUnsupportedHmd: true,
    });
    await flushAsync();
    expect(cctEnabled()).toBe(true);
    expect(hardwareBrightness()).toBe(60);
    expect(simpleBrightness()).toBe(60);
    expect(writes).toEqual([]);
    updateOpenVrDevices([{ ...hmd, displayMinAnalogGain: 0.2, displayMaxAnalogGain: 0.8 }]);
    expect(writes).toEqual([0.5]);
    setDeviceSettings("OVR_HMD_G1", { model: "OTHER_HMD" });
    expect(cctEnabled()).toBe(false);
    expect(hardwareBrightnessAvailable()).toBe(false);
    expect(writes).toEqual([0.5, 0.8]);
  });

  test("shares Beyond discovery and adopts saved brightness without replacing it with the default", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "bigscreen_beyond_is_connected") return true;
      if (command === "bigscreen_beyond_get_saved_preferences") {
        return JSON.stringify({ brightness: 100, overdrive: true, overdrive_brightness: 120 });
      }
      return null;
    });
    trackCleanup(resetBigscreenBeyondForTest);
    trackCleanup(initHardwareBrightnessControl({ bsbPollIntervalMs: 0 }));
    trackCleanup(initSimpleBrightnessService());
    await initBigscreenBeyondService({ poll: false });
    await flushAsync();
    expect(hardwareBrightness()).toBe(120);
    expect(calls.filter((c) => c.command === "bigscreen_beyond_is_connected").length).toBe(1);
    expect(calls.filter((c) => c.command === "bigscreen_beyond_get_saved_preferences").length).toBe(1);
    expect(calls.filter((c) => c.command === "bigscreen_beyond_set_brightness").map((c) => c.args?.brightness))
      .toEqual([bigscreenBeyondSwToHwValue(120)]);
  });

  test("dispatches across Valve Index, Bigscreen Beyond, PSVR2, Steam Frame, and generic analog gain", async () => {
    const calls: CommandCall[] = [];
    let lastAnalogGain = 1.0;

    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_set_analog_gain") {
        lastAnalogGain = Number(args?.analogGain ?? 1.0);
        return null;
      }
      if (command === "openvr_get_analog_gain") {
        return lastAnalogGain;
      }
      if (command === "steam_frame_set_brightness") {
        return Number(args?.percentage ?? 80);
      }
      if (command === "bigscreen_beyond_is_connected") {
        return false;
      }
      return null;
    });

    trackCleanup(initSoftwareBrightnessService());
    trackCleanup(initHardwareBrightnessControl({ bsbPollIntervalMs: 0 }));
    trackCleanup(initSimpleBrightnessService());

    // 1. Valve Index (gamma 2.2 + pushed analog gain adoption into simple brightness)
    updateOpenVrStatus("INITIALIZED");
    updateOpenVrDevices([makeDevice({ manufacturerName: "Valve", modelNumber: "Index" })]);
    expect(activeHardwareBrightnessDriver()).toBe(valveIndexHardwareBrightnessDriver);
    expect(hardwareBrightnessAvailable()).toBe(true);
    await setHardwareBrightness(130);
    expect(
      calls.some(
        (c) =>
          c.command === "openvr_set_analog_gain" &&
          Math.abs(Number(c.args?.analogGain) - 1.3) < 1e-5
      )
    ).toBe(true);

    emitTestCoreEvent("ovr-analog-gain-update-event", 1.6);
    expect(hardwareBrightness()).toBe(160);
    expect(simpleBrightness()).toBe(100);

    // 2. Bigscreen Beyond (risk threshold clamping + unsafe unlock + DAC value)
    updateOpenVrDevices([
      makeDevice({
        manufacturerName: "Bigscreen",
        modelNumber: "Beyond",
        serialNumber: "BSB-01",
      }),
    ]);
    emitTestCoreEvent("bigscreen-beyond-connected-event", true);
    expect(activeHardwareBrightnessDriver()).toBe(bigscreenBeyondHardwareBrightnessDriver);
    expect(hardwareBrightnessBounds()).toEqual([10, 150]);
    await setHardwareBrightness(200);
    expect(hardwareBrightness()).toBe(150);
    expect(
      calls.some(
        (c) =>
          c.command === "bigscreen_beyond_set_brightness" &&
          c.args?.brightness === bigscreenBeyondSwToHwValue(150)
      )
    ).toBe(true);
    emitTestCoreEvent("bigscreen-beyond-connected-event", false);

    // 3. PlayStation VR2
    updateOpenVrDevices([
      makeDevice({
        manufacturerName: "SIE",
        modelNumber: "PS VR2",
        displaySupportsAnalogGain: true,
      }),
    ]);
    await flushAsync();
    expect(activeHardwareBrightnessDriver()).toBe(psvr2HardwareBrightnessDriver);
    await setHardwareBrightness(50);
    expectClose(lastAnalogGain, 0);

    // 4. Steam Frame (direct set + helper-backed fade + cancel)
    const pairing = makeFramePairing();
    updateSteamFramePairings([pairing]);
    updateSteamFrameConnections({ [pairing.id]: makeFrameConnection() });
    updateOpenVrDevices([
      makeDevice({
        manufacturerName: "Valve",
        modelNumber: "Steam Frame",
        serialNumber: "SF-001",
      }),
    ]);
    expect(activeHardwareBrightnessDriver()).toBe(steamFrameHardwareBrightnessDriver);
    expect(hardwareBrightnessBounds()).toEqual([
      STEAM_FRAME_BOUNDS.hardwareStops[0],
      STEAM_FRAME_BOUNDS.riskThreshold,
    ]);
    await setHardwareBrightness(60);
    expect(
      calls.some(
        (c) =>
          c.command === "steam_frame_set_brightness" &&
          c.args?.pairingId === pairing.id &&
          c.args?.percentage === 60
      )
    ).toBe(true);

    const fadeTask = transitionHardwareBrightness(20, 500);
    await flushAsync(15);
    const fadeCall = calls.find((c) => c.command === "steam_frame_fade");
    expect(fadeCall).toBeDefined();
    cancelHardwareBrightnessTransition();
    await flushAsync(15);
    expect(fadeTask.isCancelled()).toBe(true);
    expect(calls.some((c) => c.command === "steam_frame_cancel_fade")).toBe(true);

    // 5. Generic SteamVR analog gain fallback (only when opted in on OTHER_HMD)
    updateSteamFramePairings([]);
    updateSteamFrameConnections({});
    const quest = makeDevice({
      manufacturerName: "Oculus",
      modelNumber: "Quest 3",
      serialNumber: "QST-99",
      displayMinAnalogGain: 0.1,
      displayMaxAnalogGain: 1.0,
    });
    updateOpenVrDevices([quest]);
    expect(activeHardwareBrightnessDriver()).toBeNull();

    updateKnownDevices([
      makeKnownHmd("QST-99", {
        model: "OTHER_HMD",
        hardwareBrightnessOnUnsupportedHmd: true,
      }),
    ]);
    await flushAsync();
    expect(syncHardwareBrightnessDriverState()).toBe(steamVrAnalogGainHardwareBrightnessDriver);
    await setHardwareBrightness(60);
    expectClose(lastAnalogGain, 0.55);
  });
});

describe("CCT control, Kelvin clamping, software mode, and Brightness/CCT automations", () => {
  test("looks up the other daylight boundary for one enabled rule and preserves manual times", async () => {
    let lookups = 0;
    setTestCommandHandler((command) => {
      if (command !== "get_sunrise_sunset_time") return null;
      lookups++;
      return ["05:30", "22:00"];
    });
    trackCleanup(initBrightnessCctAutomationService({ refreshIntervalMs: 0 }));
    await flushAsync();
    expect(lookups).toBe(0);
    const config = automationConfigs().BRIGHTNESS_AUTOMATIONS;
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      AT_SUNRISE: { ...config.AT_SUNRISE, enabled: true, activationTime: "08:00", autoUpdateTime: false },
    });
    await flushAsync();
    expect(lookups).toBe(1);
    expect(automationConfigs().BRIGHTNESS_AUTOMATIONS.AT_SUNRISE.activationTime).toBe("08:00");
    expect(determineHmdConnectAutomations({ now: new Date(2026, 5, 1, 21) }).brightnessAutomation)
      .toBe("AT_SUNRISE");
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      AT_SUNRISE: config.AT_SUNRISE,
    });
    await updateSunriseSunsetTimes();
    expect(lookups).toBe(2);
  });

  test("clamps Kelvin to 1000-10000K, supports SteamVR, Steam Frame, software RGB tint, and cancels transitions", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "steam_frame_set_cct") {
        return { available: true, kelvin: Number(args?.kelvin ?? 6600), exact: true };
      }
      return null;
    });
    setTransitionStepMs(5);

    trackCleanup(initCctControlService());

    expect(cctValue()).toBe(6600);
    expect(cctBounds()).toEqual([1000, 10000]);
    expect(cctEnabled()).toBe(false);

    // Valve Index uses SteamVR analog color temp
    updateOpenVrStatus("INITIALIZED");
    updateOpenVrDevices([makeDevice({ manufacturerName: "Valve", modelNumber: "Index" })]);
    expect(activeCctDriver()).toBe(steamVrCctControlDriver);
    expect(cctEnabled()).toBe(true);

    await setCct(500);
    expect(cctValue()).toBe(1000);
    await setCct(15000);
    expect(cctValue()).toBe(10000);
    expect(
      calls.some((c) => c.command === "openvr_set_analog_color_temp" && c.args?.temperature === 1000)
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.command === "openvr_set_analog_color_temp" && c.args?.temperature === 10000
      )
    ).toBe(true);

    // Cancel active CCT transition mid-flight
    await setCct(6600);
    const cctTask = transitionCct(2000, 250);
    expect(cctTransitioning()).toBe(true);
    expect(cctTransitionTarget()).toBe(2000);
    await sleep(25);
    cancelCctTransition();
    expect(cctTask.isCancelled()).toBe(true);
    expect(cctTransitioning()).toBe(false);
    expect(cctValue()).toBeGreaterThan(2000);

    // Steam Frame adopts reported CCT and routes writes to steam_frame_set_cct
    const pairing = makeFramePairing();
    updateSteamFramePairings([pairing]);
    updateSteamFrameConnections({
      [pairing.id]: makeFrameConnection({ cct: { available: true, kelvin: 3400, exact: true } }),
    });
    updateOpenVrDevices([
      makeDevice({
        manufacturerName: "Valve",
        modelNumber: "Steam Frame",
        serialNumber: "SF-001",
      }),
    ]);
    expect(activeCctDriver()).toBe(steamFrameCctControlDriver);
    expect(cctValue()).toBe(3400);

    await setCct(2800);
    expect(cctValue()).toBe(2800);
    expect(
      calls.some(
        (c) =>
          c.command === "steam_frame_set_cct" &&
          c.args?.pairingId === pairing.id &&
          c.args?.kelvin === 2800
      )
    ).toBe(true);

    // Software RGB tint mode works without any HMD and drives reactive RGB tint without hardware calls
    updateOpenVrDevices([]);
    updateSteamFramePairings([]);
    updateSteamFrameConnections({});
    expect(syncCctDriverState()).toBeNull();
    expect(cctEnabled()).toBe(false);

    updateAppSettings({ cctSoftwareMode: true });
    await flushAsync();
    expect(cctSoftwareMode()).toBe(true);
    expect(cctEnabled()).toBe(true);

    const beforeSoftwareWrites = calls.length;
    await setCct(2400);
    expect(cctValue()).toBe(2400);
    expect(cctSoftwareTint()).toEqual(kelvinToRgb(2400));
    expect(cctCssColor()).toBe(`rgb(${kelvinToRgb(2400).join(", ")})`);
    expect(calls.length).toBe(beforeSoftwareWrites);
  });

  test("executes Sleep Mode, Sleep Preparation, Sunrise/Sunset, and HMD Connect brightness/CCT automations with EventLog", async () => {
    const calls: CommandCall[] = [];
    let lastAnalogGain = 1.0;
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "get_sunrise_sunset_time") {
        return ["06:45", "19:30"];
      }
      if (command === "openvr_set_analog_gain") {
        lastAnalogGain = Number(args?.analogGain ?? lastAnalogGain);
        return null;
      }
      if (command === "openvr_get_analog_gain") {
        return lastAnalogGain;
      }
      return null;
    });
    setTransitionStepMs(5);

    trackCleanup(
      initSleepDisplayServices({
        hardwareBrightness: { bsbPollIntervalMs: 0 },
        brightnessCctAutomation: {
          hmdConnectDebounceMs: 0,
          refreshIntervalMs: 0,
          missingCheckIntervalMs: 0,
          missingCheckDelayMs: 0,
          fetchOnInit: false,
        },
      })
    );

    // Connect Index HMD so both hardware brightness and CCT drivers are active
    updateOpenVrStatus("INITIALIZED");
    updateOpenVrDevices([makeDevice({ manufacturerName: "Valve", modelNumber: "Index" })]);

    // Configure Sleep Mode Enable/Disable, Sleep Preparation, Sunset, Sunrise, and HMD Connect
    const base = automationConfigs().BRIGHTNESS_AUTOMATIONS;
    updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", {
      advancedMode: false,
      SLEEP_MODE_ENABLE: {
        ...base.SLEEP_MODE_ENABLE,
        enabled: true,
        changeBrightness: true,
        changeColorTemperature: true,
        brightness: 25,
        softwareBrightness: 30,
        hardwareBrightness: 40,
        colorTemperature: 2200,
        transition: false,
        transitionTime: 0,
      },
      SLEEP_MODE_DISABLE: {
        ...base.SLEEP_MODE_DISABLE,
        enabled: true,
        changeBrightness: true,
        changeColorTemperature: true,
        brightness: 100,
        softwareBrightness: 100,
        hardwareBrightness: 100,
        colorTemperature: 6600,
        transition: false,
        transitionTime: 0,
      },
      SLEEP_PREPARATION: {
        ...base.SLEEP_PREPARATION,
        enabled: true,
        changeBrightness: true,
        changeColorTemperature: true,
        brightness: 55,
        colorTemperature: 3200,
        transition: true,
        transitionTime: 30,
      },
      AT_SUNSET: {
        ...base.AT_SUNSET,
        enabled: true,
        changeBrightness: true,
        changeColorTemperature: true,
        brightness: 70,
        colorTemperature: 2600,
        transition: false,
        transitionTime: 0,
        onlyWhenSleepDisabled: true,
        activationTime: null,
        autoUpdateTime: true,
      },
      AT_SUNRISE: {
        ...base.AT_SUNRISE,
        enabled: true,
        changeBrightness: true,
        changeColorTemperature: true,
        brightness: 95,
        colorTemperature: 6000,
        transition: false,
        transitionTime: 0,
        onlyWhenSleepDisabled: true,
        activationTime: null,
        autoUpdateTime: true,
      },
      HMD_CONNECT: {
        ...base.HMD_CONNECT,
        enabled: true,
        changeBrightness: true,
        changeColorTemperature: false,
        brightness: 88,
        colorTemperature: 5000,
        transition: false,
        transitionTime: 0,
      },
    });

    // 1. Sunrise/sunset lookup populates activationTime
    const sunPair = await updateSunriseSunsetTimes();
    expect(sunPair).toEqual(["06:45", "19:30"]);
    expect(autoSunriseTime()).toBe("06:45");
    expect(autoSunsetTime()).toBe("19:30");
    expect(automationConfigs().BRIGHTNESS_AUTOMATIONS.AT_SUNRISE.activationTime).toBe("06:45");
    expect(automationConfigs().BRIGHTNESS_AUTOMATIONS.AT_SUNSET.activationTime).toBe("19:30");

    // 2. CronMinuteStartEvent at sunset triggers AT_SUNSET when awake
    emitTestCoreEvent("CronMinuteStartEvent", new Date(2026, 0, 15, 19, 30, 0));
    await flushAsync(20);
    expect(simpleBrightness()).toBe(70);
    expect(cctValue()).toBe(2600);
    expect(
      eventLog().logs.some((e) => e.type === "simpleBrightnessChanged" && e.reason === "AT_SUNSET")
    ).toBe(true);
    expect(
      eventLog().logs.some((e) => e.type === "cctChanged" && e.reason === "AT_SUNSET")
    ).toBe(true);

    // 3. Sleep Preparation starts smooth transitions and logs SLEEP_PREPARATION
    expect(prepareForSleep(20)).toBe(true);
    await flushAsync(5);
    expect(anyBrightnessTransitionActive()).toBe(true);
    expect(isBrightnessTransitionActive("SLEEP_PREPARATION")).toBe(true);
    expect(anyCctTransitionActive()).toBe(true);
    expect(isCctTransitionActive("SLEEP_PREPARATION")).toBe(true);
    await sleep(60);
    expect(simpleBrightness()).toBe(55);
    expect(cctValue()).toBe(3200);
    expect(
      eventLog().logs.some(
        (e) => e.type === "simpleBrightnessChanged" && e.reason === "SLEEP_PREPARATION"
      )
    ).toBe(true);

    // 4. Sleep Mode Enable in advanced mode logs software + hardware + cct
    await setAdvancedBrightnessMode(true);
    enableSleepMode({ type: "MANUAL" });
    await flushAsync(20);
    expect(softwareBrightness()).toBe(30);
    expect(hardwareBrightness()).toBe(40);
    expect(cctValue()).toBe(2200);
    expect(
      eventLog().logs.some(
        (e) => e.type === "softwareBrightnessChanged" && e.reason === "SLEEP_MODE_ENABLE"
      )
    ).toBe(true);
    expect(
      eventLog().logs.some(
        (e) => e.type === "hardwareBrightnessChanged" && e.reason === "SLEEP_MODE_ENABLE"
      )
    ).toBe(true);
    expect(
      eventLog().logs.some((e) => e.type === "cctChanged" && e.reason === "SLEEP_MODE_ENABLE")
    ).toBe(true);

    // 5. Sunrise tick ignored while asleep because onlyWhenSleepDisabled is true
    const sunWhileAsleep = await evaluateSunriseSunsetTick(new Date(2026, 0, 16, 6, 45, 0));
    expect(sunWhileAsleep).toEqual({ sunsetTriggered: false, sunriseTriggered: false });

    // 6. HMD connect selection priority: HMD_CONNECT claims brightness, SLEEP_MODE_ENABLE claims CCT
    const selectionWhileAsleep = determineHmdConnectAutomations({
      now: new Date(2026, 0, 15, 20, 0, 0),
      sleepMode: true,
    });
    expect(selectionWhileAsleep.brightnessAutomation).toBe("HMD_CONNECT");
    expect(selectionWhileAsleep.cctAutomation).toBe("SLEEP_MODE_ENABLE");
    expect(selectionWhileAsleep.potentialCctAutomations).toContain("AT_SUNSET");
    expect(selectionWhileAsleep.potentialCctAutomations).toContain("AT_SUNRISE");

    // Awake at 20:00: HMD_CONNECT claims brightness, AT_SUNSET claims CCT
    const selectionWhileAwake = determineHmdConnectAutomations({
      now: new Date(2026, 0, 15, 20, 0, 0),
      sleepMode: false,
    });
    expect(selectionWhileAwake.brightnessAutomation).toBe("HMD_CONNECT");
    expect(selectionWhileAwake.cctAutomation).toBe("AT_SUNSET");

    // Applying HMD connect runs instantly and does NOT add event log entries
    await setAdvancedBrightnessMode(false);
    disableSleepMode({ type: "MANUAL" });
    await flushAsync(20);
    const logsBeforeConnect = eventLog().logs.length;
    await applyHmdConnectAutomations(new Date(2026, 0, 15, 20, 0, 0));
    expect(simpleBrightness()).toBe(88);
    expect(cctValue()).toBe(2600);
    expect(eventLog().logs.length).toBe(logsBeforeConnect);
    expect(calls.some((c) => c.command === "get_sunrise_sunset_time")).toBe(true);
  });
});
