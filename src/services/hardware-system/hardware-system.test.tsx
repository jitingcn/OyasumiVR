import { platform } from "nsh";
import { afterEach, beforeEach, describe, expect, test } from "nsh/test";
import {
  DEVICE_MANAGER_TAG_COLORS,
  FrameLimiterPresets,
  OVRInputEventAction,
  type AudioDeviceDto,
  type CoreOVRDevice,
  type LighthouseDeviceModel_Serialize,
  type NvmlDevice,
  type WindowsPowerPolicy,
} from "../../models";
import { sleep } from "../../utils/promise-utils";
import {
  disableSleepMode,
  emitTestCoreEvent,
  enableSleepMode,
  eventLog,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  sleepMode,
  triggerSleepPreparation,
  updateAppSettings,
  updateAutomationConfig,
} from "../foundation";
import { vrchatProcessActive, vrchatWorld } from "../social-integrations/vrchat-api/vrchat";
import {
  activeWindowsPowerPolicy,
  applyOpenvrDeviceUpdate,
  applyOpenvrStatusUpdate,
  audioDevices,
  bsbConnected,
  bsbFanSpeed,
  bsbLedColor,
  buildTrayOptions,
  cancelShutdownSequence,
  canStartShutdownSequence,
  captureDevices,
  checkForAppUpdate,
  createTag,
  deviceTags,
  discoverSteamFrameHeadsets,
  elevatedSidecarActive,
  evaluateShutdownTriggers,
  gpuDevices,
  hideMainWindow,
  initAudioDeviceAutomationsService,
  initAudioDeviceService,
  initBigscreenBeyondService,
  initDeviceManagerService,
  initElevatedSidecarService,
  initFadeDistanceAutomationService,
  initFrameLimiterService,
  initGpuAutomationsService,
  initHotkeysService,
  initLighthouseConsoleService,
  initLighthouseService,
  initNvmlService,
  initOpenvrInputService,
  initOpenvrService,
  initQuitWithSteamvrService,
  initRenderResolutionAutomationService,
  initRunAutomationsService,
  initShutdownAutomationsService,
  initSteamFrameService,
  initSteamService,
  initSystemMicMuteAutomationService,
  initSystemTrayService,
  initTurnOffDevicesBelowBatteryLevelAutomation,
  initTurnOffDevicesOnSleepModeEnableAutomation,
  initTurnOffDevicesWhenChargingAutomation,
  initWindowsPowerPolicyAutomation,
  knownDevices,
  lighthouseConsoleStatus,
  lighthouseDevices,
  mainWindowOpen,
  nvmlStatus,
  onQuitRequested,
  openvrDevices,
  openvrStatus,
  playbackDevices,
  refreshNvml,
  refreshSteamActive,
  resetHardwareSystemForTest,
  resolveDeviceSelection,
  runShutdownSequence,
  setBsbFanSpeed,
  setDeviceDisabled,
  setDeviceNickname,
  setDefaultMicControllerBehavior,
  setLighthousePowerState,
  setMsiAfterburnerPath,
  setShutdownSequenceTimingsForTest,
  setSleepModeLastSetForTest,
  showMainWindow,
  shutdownSequenceCountdown,
  shutdownSequenceRunning,
  shutdownSequenceStage,
  shutdownSequenceStages,
  steamActive,
  steamFrameHeadsets,
  systemMicMuted,
  toggleSystemMicMute,
  syncDisabledLighthouses,
  triggerHotkeyAction,
  turnOffDevices,
  unlockSteamAchievement,
  updateStatus,
  windowsPowerPolicies,
  assignDeviceTags,
} from "./index";

interface CommandCall {
  command: string;
  args: Record<string, unknown> | undefined;
}

const VALID_CONSOLE_OUTPUT = {
  stdout: "Version:  lighthouse_console.exe (build 1)\n",
  stderr: "",
  status: 0,
};

function makeController(overrides: Partial<CoreOVRDevice> = {}): CoreOVRDevice {
  return {
    index: 1,
    class: "Controller",
    role: "RightHand",
    battery: 0.85,
    providesBatteryStatus: true,
    canPowerOff: true,
    isCharging: false,
    dongleId: "DONGLE-CTRL-1",
    serialNumber: "LHR-CTRL-01",
    manufacturerName: "Valve",
    modelNumber: "Knuckles Right",
    isConnected: true,
    powerMethod: "Lighthouse",
    ...overrides,
  };
}

function makeTracker(overrides: Partial<CoreOVRDevice> = {}): CoreOVRDevice {
  return {
    index: 2,
    class: "GenericTracker",
    role: "Invalid",
    battery: 0.65,
    providesBatteryStatus: true,
    canPowerOff: true,
    isCharging: false,
    dongleId: "DONGLE-TRK-1",
    serialNumber: "LHR-TRK-01",
    manufacturerName: "HTC",
    modelNumber: "VIVE Tracker 3.0",
    isConnected: true,
    powerMethod: "Doorman",
    ...overrides,
  };
}

function makeLighthouse(
  overrides: Partial<LighthouseDeviceModel_Serialize> = {}
): LighthouseDeviceModel_Serialize {
  return {
    id: "LHB-12345678",
    deviceName: "LHB-12345678",
    powerState: "on",
    deviceType: "lighthouseV2",
    v1Timeout: null,
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await sleep(15);
}

beforeEach(() => {
  resetHardwareSystemForTest();
  vrchatProcessActive.set(false);
  vrchatWorld.set({ loaded: false, players: [] });
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

afterEach(() => {
  resetHardwareSystemForTest();
  vrchatProcessActive.set(false);
  vrchatWorld.set({ loaded: false, players: [] });
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

describe("OpenVR + DeviceManager + Turn-off dispatch", () => {
  test("tracks OpenVR devices, nicknames, tags, selection resolution, and dispatches turn-off commands", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      switch (command) {
        case "openvr_status":
          return "INITIALIZED";
        case "openvr_get_devices":
          return [];
        case "lighthouse_get_status":
          return "ready";
        case "lighthouse_get_devices":
          return [makeLighthouse()];
        case "lighthouse_set_device_power_state":
          emitTestCoreEvent("lighthouse-device-power-state-changed-event", {
            deviceId: args?.deviceId,
            powerState: args?.powerState,
          });
          return null;
        case "run_command":
          return VALID_CONSOLE_OUTPUT;
        default:
          return null;
      }
    });

    await initOpenvrService({ pollAutoLaunch: false });
    await initLighthouseService({ autoScan: false });
    await initLighthouseConsoleService();
    initDeviceManagerService();

    expect(openvrStatus()).toBe("INITIALIZED");
    expect(lighthouseConsoleStatus()).toBe("SUCCESS");

    const ctrl = makeController();
    const trk = makeTracker();
    emitTestCoreEvent("ovr-device-update-event", { device: ctrl });
    emitTestCoreEvent("ovr-device-update-event", { device: trk });

    expect(openvrDevices().length).toBe(2);
    expect(knownDevices().length).toBe(3);

    const ctrlKnownId = `OVR_Controller_${ctrl.serialNumber}`;
    const trkKnownId = `OVR_GenericTracker_${trk.serialNumber}`;
    const lhKnownId = "LH_lighthouseV2_LHB-12345678";

    setDeviceNickname(ctrlKnownId, "Right Knuckles");
    expect(knownDevices().find((d) => d.id === ctrlKnownId)?.nickname).toBe("Right Knuckles");

    const tag = createTag("Bedtime", DEVICE_MANAGER_TAG_COLORS[0]);
    expect(deviceTags().length).toBe(1);
    assignDeviceTags(trkKnownId, [tag.id]);

    const resolved = resolveDeviceSelection({
      types: ["CONTROLLER", "LIGHTHOUSE"],
      tagIds: [tag.id],
      devices: [],
    });
    expect(resolved.ovrDevices.map((d) => d.serialNumber)).toEqual(["LHR-CTRL-01", "LHR-TRK-01"]);
    expect(resolved.lighthouseDevices.map((d) => d.id)).toEqual(["LHB-12345678"]);

    // Disabled devices must be excluded from selection resolution.
    setDeviceDisabled(lhKnownId, true);
    const afterDisable = resolveDeviceSelection({
      types: ["CONTROLLER", "LIGHTHOUSE"],
      tagIds: [tag.id],
      devices: [],
    });
    expect(afterDisable.lighthouseDevices.length).toBe(0);
    setDeviceDisabled(lhKnownId, false);

    // Turn off selected devices across Lighthouse Console, OpenHouse Doorman, and Lighthouse BLE.
    const result = await turnOffDevices(
      { types: ["CONTROLLER", "LIGHTHOUSE"], tagIds: [tag.id], devices: [] },
      "MANUAL"
    );

    expect(result.turnedOffOvrDevices.length).toBe(2);
    expect(result.turnedOffLighthouses).toBe(1);

    const consolePowerOff = calls.find(
      (c) =>
        c.command === "run_command" &&
        Array.isArray(c.args?.args) &&
        c.args?.args.includes("poweroff")
    );
    expect(consolePowerOff).toBeDefined();
    expect(calls.some((c) => c.command === "openvr_power_off_openhouse_device" && c.args?.deviceIndex === 2)).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.command === "lighthouse_set_device_power_state" &&
          c.args?.deviceId === "LHB-12345678" &&
          c.args?.powerState === "sleep"
      )
    ).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "turnedOffOpenVRDevices")).toBe(true);
  });
});

describe("Power Automations", () => {
  test("toggles only controllable base stations and records actual hotkey outcomes", async () => {
    const off = makeLighthouse({ id: "off", powerState: "sleep" });
    const calls: unknown[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "lighthouse_get_devices") return [off, makeLighthouse()];
      if (command === "lighthouse_set_device_power_state") {
        calls.push([args?.deviceId, args?.powerState]);
        emitTestCoreEvent("lighthouse-device-power-state-changed-event", args);
      }
      return null;
    });
    await initLighthouseService({ autoScan: false });
    await syncDisabledLighthouses([off]);
    updateAppSettings({ lighthousePowerOffState: "standby" });
    await triggerHotkeyAction("HOTKEY_TOGGLE_LIGHTHOUSE_DEVICES");
    await triggerHotkeyAction("HOTKEY_TURN_ON_LIGHTHOUSE_DEVICES");
    expect(calls).toEqual([["LHB-12345678", "standby"], ["LHB-12345678", "on"]]);
    const logs = eventLog().logs.filter((e) => e.type === "lighthouseSetPowerState");
    expect(logs.map((e) => e.devices)).toEqual(["SINGLE", "SINGLE"]);
  });

  test("requires observed BLE power and accepts V1 sleep for standby", async () => {
    const id = "LH-V1";
    setTestCommandHandler((command) => {
      if (command === "lighthouse_get_devices") {
        return [makeLighthouse({ id, deviceType: "lighthouseV1" })];
      }
      return null;
    });
    updateAppSettings({ lighthousePowerControl: true, v1LighthouseIdentifiers: { [id]: "12345678" } });
    await initLighthouseService({ autoScan: false });
    expect(await setLighthousePowerState(id, "standby", { confirmTimeoutMs: 1 })).toBe(false);
    expect(lighthouseDevices()[0].powerState).toBe("on");
    const pending = setLighthousePowerState(id, "standby", { confirmTimeoutMs: 200 });
    await flushMicrotasks();
    expect(lighthouseDevices()[0].transitioningToPowerState).toBe("standby");
    emitTestCoreEvent("lighthouse-device-power-state-changed-event", {
      deviceId: id,
      powerState: "sleep",
    });
    expect(await pending).toBe(true);
    expect(lighthouseDevices()[0].transitioningToPowerState).toBe(undefined);
  });

  test("a recent SteamVR start does not suppress power-off on stop", async () => {
    const states: unknown[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "lighthouse_get_devices") return [makeLighthouse({ powerState: "sleep" })];
      if (command === "lighthouse_set_device_power_state") {
        states.push(args?.powerState);
        emitTestCoreEvent("lighthouse-device-power-state-changed-event", {
          deviceId: args?.deviceId,
          powerState: args?.powerState,
        });
      }
      return null;
    });
    await initLighthouseService({ autoScan: false });
    initDeviceManagerService();
    updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", {
      turnOnDevicesOnSteamVRStart: { devices: [], types: ["LIGHTHOUSE"], tagIds: [] },
      turnOffDevicesOnSteamVRStop: { devices: [], types: ["LIGHTHOUSE"], tagIds: [] },
    });
    initTurnOffDevicesOnSleepModeEnableAutomation({ steamvrDebounceMs: 1 });
    applyOpenvrStatusUpdate("INITIALIZED");
    await flushMicrotasks();
    applyOpenvrStatusUpdate("INACTIVE");
    await flushMicrotasks();
    expect(states).toEqual(["on", "sleep"]);
  });

  test("turns off devices on sleep enable, below battery threshold, when charging, and switches Windows power policy", async () => {
    const calls: CommandCall[] = [];
    let activeGuid = "GUID-BALANCED";
    const policies: WindowsPowerPolicy[] = [
      { guid: "GUID-BALANCED", name: "Balanced" },
      { guid: "GUID-SAVER", name: "Power Saver" },
      { guid: "GUID-HIGH", name: "High Performance" },
    ];

    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      switch (command) {
        case "openvr_status":
          return "INITIALIZED";
        case "openvr_get_devices":
          return [];
        case "run_command":
          return VALID_CONSOLE_OUTPUT;
        case "get_windows_power_policies":
          return policies;
        case "active_windows_power_policy":
          return policies.find((p) => p.guid === activeGuid) ?? null;
        case "set_windows_power_policy":
          activeGuid = String(args?.guid ?? activeGuid);
          return null;
        default:
          return null;
      }
    });

    await initOpenvrService({ pollAutoLaunch: false });
    await initLighthouseConsoleService();
    initDeviceManagerService();
    initTurnOffDevicesOnSleepModeEnableAutomation({ steamvrDebounceMs: 0 });
    initTurnOffDevicesWhenChargingAutomation({ reconnectSettleMs: 0 });
    initTurnOffDevicesBelowBatteryLevelAutomation();
    await initWindowsPowerPolicyAutomation();

    expect(windowsPowerPolicies().length).toBe(3);
    expect(activeWindowsPowerPolicy()?.guid).toBe("GUID-BALANCED");

    const ctrl = makeController({ index: 1, serialNumber: "CTRL-SLEEP", battery: 0.7 });
    const trkBattery = makeTracker({ index: 2, serialNumber: "TRK-BAT", battery: 0.35 });
    const trkCharge = makeTracker({ index: 3, serialNumber: "TRK-CHG", battery: 0.9, isCharging: false });
    applyOpenvrDeviceUpdate(ctrl);
    applyOpenvrDeviceUpdate(trkBattery);
    applyOpenvrDeviceUpdate(trkCharge);

    updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", {
      enabled: true,
      turnOffDevicesOnSleepModeEnable: { devices: [], types: ["CONTROLLER"], tagIds: [] },
      turnOffDevicesBelowBatteryLevel: {
        devices: [`OVR_GenericTracker_${trkBattery.serialNumber}`],
        types: [],
        tagIds: [],
      },
      turnOffDevicesBelowBatteryLevel_threshold: 30,
      turnOffDevicesBelowBatteryLevel_onlyWhileAsleep: true,
      turnOffDevicesWhenCharging: {
        devices: [`OVR_GenericTracker_${trkCharge.serialNumber}`],
        types: [],
        tagIds: [],
      },
    });
    updateAutomationConfig("WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE", {
      enabled: true,
      powerPolicy: "GUID-SAVER",
    });
    updateAutomationConfig("WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE", {
      enabled: true,
      powerPolicy: "GUID-HIGH",
    });

    // 1) Sleep enable turns off controller and applies Power Saver policy.
    enableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "run_command" &&
          Array.isArray(c.args?.args) &&
          c.args?.args.includes("DONGLE-CTRL-1") &&
          c.args?.args.includes("poweroff")
      )
    ).toBe(true);
    expect(activeWindowsPowerPolicy()?.guid).toBe("GUID-SAVER");
    expect(
      eventLog().logs.some(
        (e) =>
          e.type === "windowsPowerPolicySet" &&
          e.policyName === "Power Saver" &&
          e.reason === "SLEEP_MODE_ENABLED"
      )
    ).toBe(true);

    // 2) Falling battery below threshold while asleep turns off tracker.
    applyOpenvrDeviceUpdate({ ...trkBattery, battery: 0.25 });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) => c.command === "openvr_power_off_openhouse_device" && c.args?.deviceIndex === 2
      )
    ).toBe(true);
    expect(
      eventLog().logs.some(
        (e) =>
          e.type === "turnedOffOpenVRDevices" &&
          e.reason === "BATTERY_LEVEL" &&
          e.batteryThreshold === 30
      )
    ).toBe(true);

    // 3) Newly charging tracker triggers turn-off.
    applyOpenvrDeviceUpdate({ ...trkCharge, isCharging: true });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) => c.command === "openvr_power_off_openhouse_device" && c.args?.deviceIndex === 3
      )
    ).toBe(true);
    expect(
      eventLog().logs.some(
        (e) => e.type === "turnedOffOpenVRDevices" && e.reason === "CHARGING"
      )
    ).toBe(true);

    // 4) Sleep disable applies High Performance power policy.
    disableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();
    expect(activeWindowsPowerPolicy()?.guid).toBe("GUID-HIGH");
  });
});

describe("Shutdown Sequence", () => {
  test("executes stages in strict order (controllers -> trackers -> lighthouses -> quit SteamVR -> Windows power down)", async () => {
    const order: string[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "openvr_status") return "INITIALIZED";
      if (command === "openvr_get_devices") return [];
      if (command === "lighthouse_get_status") return "ready";
      if (command === "lighthouse_get_devices") return [makeLighthouse()];
      if (command === "run_command") {
        const cliArgs = Array.isArray(args?.args) ? (args.args as string[]) : [];
        if (cliArgs.includes("poweroff")) {
          order.push("turn_off_controller");
          applyOpenvrDeviceUpdate(makeController({ isConnected: false }));
        }
        return VALID_CONSOLE_OUTPUT;
      }
      if (command === "openvr_power_off_openhouse_device") {
        order.push("turn_off_tracker");
        applyOpenvrDeviceUpdate(makeTracker({ isConnected: false }));
        return null;
      }
      if (command === "lighthouse_set_device_power_state") {
        order.push("turn_off_lighthouse");
        emitTestCoreEvent("lighthouse-device-power-state-changed-event", {
          deviceId: args?.deviceId,
          powerState: args?.powerState,
        });
        return null;
      }
      if (command === "quit_steamvr") {
        order.push("quit_steamvr");
        applyOpenvrStatusUpdate("INACTIVE");
        return null;
      }
      if (command === "windows_sleep") {
        order.push("windows_sleep");
        return null;
      }
      return null;
    });

    await initOpenvrService({ pollAutoLaunch: false });
    await initLighthouseService({ autoScan: false });
    await initLighthouseConsoleService();
    initDeviceManagerService();
    initShutdownAutomationsService({ poll: false });
    setShutdownSequenceTimingsForTest({
      deviceWaitMs: 50,
      devicePollMs: 10,
      steamvrForceKillDelayMs: 30,
      steamvrQuitTimeoutMs: 60,
      postStageDelayMs: 5,
      delayedPowerCommandMs: 5,
    });

    applyOpenvrDeviceUpdate(makeController());
    applyOpenvrDeviceUpdate(makeTracker());

    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      enabled: true,
      turnOffDevices: {
        devices: [],
        types: ["CONTROLLER", "TRACKER", "LIGHTHOUSE"],
        tagIds: [],
      },
      quitSteamVR: true,
      powerDownWindows: true,
      powerDownWindowsMode: "SLEEP",
    });

    expect(canStartShutdownSequence()).toBe(true);
    expect(shutdownSequenceStages()).toEqual([
      "TURNING_OFF_DEVICES",
      "QUITTING_STEAMVR",
      "POWERING_DOWN",
    ]);

    const completed = await runShutdownSequence("MANUAL");
    expect(completed).toBe(true);
    expect(shutdownSequenceRunning()).toBe(false);
    expect(shutdownSequenceStage()).toBe("IDLE");
    expect(order).toEqual([
      "turn_off_controller",
      "turn_off_tracker",
      "turn_off_lighthouse",
      "quit_steamvr",
      "windows_sleep",
    ]);

    const startedEntry = eventLog().logs.find((e) => e.type === "shutdownSequenceStarted");
    expect(startedEntry).toBeDefined();
    expect(startedEntry?.type === "shutdownSequenceStarted" && startedEntry.reason).toBe("MANUAL");
  });

  test("cancels mid-sequence before quitting SteamVR or shutting down Windows and logs cancellation", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_status") return "INITIALIZED";
      if (command === "openvr_get_devices") return [];
      if (command === "run_command") return VALID_CONSOLE_OUTPUT;
      return null;
    });

    await initOpenvrService({ pollAutoLaunch: false });
    await initLighthouseConsoleService();
    initDeviceManagerService();
    initShutdownAutomationsService({ poll: false });
    setShutdownSequenceTimingsForTest({
      deviceWaitMs: 400,
      devicePollMs: 10,
      steamvrForceKillDelayMs: 200,
      steamvrQuitTimeoutMs: 400,
      postStageDelayMs: 50,
      powerDownCountdownSec: 1,
    });

    applyOpenvrDeviceUpdate(makeController());
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      enabled: true,
      turnOffDevices: { devices: [], types: ["CONTROLLER"], tagIds: [] },
      quitSteamVR: true,
      powerDownWindows: true,
      powerDownWindowsMode: "SHUTDOWN",
    });

    const runPromise = runShutdownSequence("HOTKEY");
    await sleep(30);
    expect(shutdownSequenceRunning()).toBe(true);
    expect(shutdownSequenceStage()).toBe("TURNING_OFF_DEVICES");

    await cancelShutdownSequence("MANUAL");
    const completed = await runPromise;

    expect(completed).toBe(false);
    expect(shutdownSequenceRunning()).toBe(false);
    expect(shutdownSequenceStage()).toBe("IDLE");
    expect(calls.some((c) => c.command === "quit_steamvr")).toBe(false);
    expect(calls.some((c) => c.command === "windows_shutdown")).toBe(false);
    expect(
      calls.some(
        (c) =>
          c.command === "run_command" &&
          c.args?.command === "shutdown" &&
          Array.isArray(c.args?.args) &&
          c.args?.args.includes("/a")
      )
    ).toBe(false);
    expect(eventLog().logs.some((e) => e.type === "shutdownSequenceCancelled")).toBe(true);
  });

  test("cancels the countdown before dispatch on systems without scheduled shutdown", async () => {
    const commands: string[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "windows_shutdown") commands.push(command);
      if (command === "run_command" && args?.command === "shutdown") {
        commands.push("abort");
        return { status: 0, stdout: "", stderr: "" };
      }
      return null;
    });
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      quitSteamVR: false,
      powerDownWindows: true,
      powerDownWindowsMode: "SHUTDOWN",
    });
    const run = runShutdownSequence("MANUAL", { powerDownCountdownSec: 2 });
    await flushMicrotasks();
    expect(shutdownSequenceCountdown()).toBe(2);
    await cancelShutdownSequence();
    expect(await run).toBe(false);
    expect(commands).toEqual(platform.os === "windows" ? ["windows_shutdown", "abort"] : []);
  });

  test("reports a dispatched tracker that stays connected", async () => {
    let dispatched = false;
    setTestCommandHandler((command) => {
      if (command === "openvr_power_off_openhouse_device") dispatched = true;
      return null;
    });
    initDeviceManagerService();
    applyOpenvrDeviceUpdate(makeTracker());
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      quitSteamVR: false,
      powerDownWindows: false,
      turnOffDevices: { types: ["TRACKER"], tagIds: [], devices: [] },
    });
    await runShutdownSequence("MANUAL", { deviceWaitMs: 20, postStageDelayMs: 0 });
    expect(dispatched).toBe(true);
    expect(openvrDevices()[0].isTurningOff).toBe(false);
    expect(eventLog().logs.some((e) =>
      e.type === "shutdownSequenceStepFailed" && e.step === "TURNING_OFF_DEVICES"
    )).toBe(true);
  });

  test("starts the alone timer only after losing company in the same active loaded instance", async () => {
    let quits = 0;
    setTestCommandHandler((command) => {
      if (command === "quit_steamvr") quits++;
      return null;
    });
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      triggerWhenAlone: true,
      triggerWhenAloneDuration: 60_000,
      triggerWhenAloneOnlyWhenSleepModeActive: false,
      powerDownWindows: false,
      quitSteamVR: true,
    });
    initShutdownAutomationsService({ poll: false });
    setShutdownSequenceTimingsForTest({ postStageDelayMs: 0 });
    const me = { userId: "1", displayName: "Me" };
    const friend = { userId: "2", displayName: "Friend" };
    const later = new Date(Date.now() + 120_000);
    const together = { instanceId: "room", players: [me, friend], loaded: true };
    const alone = { ...together, players: [me] };
    vrchatWorld.set(together);
    evaluateShutdownTriggers();
    vrchatProcessActive.set(true);
    vrchatWorld.set({ ...alone, loaded: false });
    evaluateShutdownTriggers();
    vrchatWorld.set(alone);
    evaluateShutdownTriggers(later);
    vrchatWorld.set(together);
    evaluateShutdownTriggers();
    vrchatWorld.set({ ...alone, instanceId: "other" });
    evaluateShutdownTriggers(later);
    expect(shutdownSequenceRunning()).toBe(false);
    vrchatWorld.set(together);
    evaluateShutdownTriggers();
    vrchatWorld.set(alone);
    evaluateShutdownTriggers();
    expect(shutdownSequenceRunning()).toBe(false);
    evaluateShutdownTriggers(later);
    await flushMicrotasks();
    expect(quits).toBe(1);
    expect(eventLog().logs.some((e) =>
      e.type === "shutdownSequenceStarted" && e.reason === "VRC_ALONE_TRIGGER"
    )).toBe(true);
  });

  test("triggers shutdown sequence automatically when sleep duration threshold elapses", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "quit_steamvr") {
        applyOpenvrStatusUpdate("INACTIVE");
      }
      return null;
    });

    initShutdownAutomationsService({ poll: false });
    setShutdownSequenceTimingsForTest({
      postStageDelayMs: 0,
      steamvrQuitTimeoutMs: 20,
      delayedPowerCommandMs: 0,
    });

    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      enabled: true,
      triggersEnabled: true,
      triggerOnSleep: true,
      triggerOnSleepDuration: 60_000,
      triggerOnSleepActivationWindow: false,
      quitSteamVR: true,
      powerDownWindows: false,
      turnOffDevices: { devices: [], types: [], tagIds: [] },
    });

    enableSleepMode({ type: "MANUAL" });
    setSleepModeLastSetForTest(Date.now() - 120_000);
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", { triggerOnSleepDuration: 30_000 });
    evaluateShutdownTriggers(new Date());
    expect(shutdownSequenceRunning()).toBe(false);
    evaluateShutdownTriggers(new Date(Date.now() + 31_000));
    await flushMicrotasks();

    expect(calls.some((c) => c.command === "quit_steamvr")).toBe(true);
    expect(
      eventLog().logs.some(
        (e) => e.type === "shutdownSequenceStarted" && e.reason === "SLEEP_TRIGGER"
      )
    ).toBe(true);
  });
});

describe("GPU Automations (NVML + MSI Afterburner)", () => {
  test("applies NVML power limit in mW and MSI Afterburner profiles on sleep and wake", async () => {
    const calls: CommandCall[] = [];
    const gpu: NvmlDevice = {
      uuid: "GPU-RTX-4090",
      name: "NVIDIA GeForce RTX 4090",
      powerLimit: 450_000,
      minPowerLimit: 150_000,
      maxPowerLimit: 500_000,
      defaultPowerLimit: 450_000,
    };

    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      switch (command) {
        case "elevated_sidecar_started":
          return true;
        case "nvml_status":
          return "InitComplete";
        case "nvml_get_devices":
          return [gpu];
        case "nvml_set_power_management_limit":
          return null;
        case "msi_afterburner_set_profile":
          return true;
        default:
          return null;
      }
    });

    updateAppSettings({ elevatedFeaturesEnabled: true });
    updateAutomationConfig("MSI_AFTERBURNER", { enabled: true, onSleepEnableProfile: 2 });
    await initElevatedSidecarService({ autoEnable: false });
    await initNvmlService();
    await refreshNvml();
    initGpuAutomationsService();

    expect(elevatedSidecarActive()).toBe(true);
    expect(nvmlStatus()).toBe("InitComplete");
    expect(gpuDevices().length).toBe(1);
    expect(gpuDevices()[0].defaultPowerLimit).toBe(450);

    const abPath = "C:\\Program Files (x86)\\MSI Afterburner\\MSIAfterburner.exe";
    expect(await setMsiAfterburnerPath(abPath, true)).toBe("SUCCESS");

    updateAutomationConfig("GPU_POWER_LIMITS", {
      enabled: true,
      selectedDeviceId: gpu.uuid,
      onSleepEnable: { enabled: true, powerLimit: 200, resetToDefault: false },
      onSleepDisable: { enabled: true, powerLimit: 450, resetToDefault: true },
    });
    updateAutomationConfig("MSI_AFTERBURNER", {
      enabled: true,
      msiAfterburnerPath: abPath,
      onSleepEnableProfile: 2,
      onSleepDisableProfile: 1,
    });

    enableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "nvml_set_power_management_limit" &&
          c.args?.uuid === "GPU-RTX-4090" &&
          c.args?.powerLimit === 200_000
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.command === "msi_afterburner_set_profile" && c.args?.profile === 2
      )
    ).toBe(true);
    expect(
      eventLog().logs.some(
        (e) =>
          e.type === "gpuPowerLimitChanged" &&
          e.limit === 200 &&
          e.reason === "SLEEP_MODE_ENABLED"
      )
    ).toBe(true);
    expect(
      eventLog().logs.some(
        (e) =>
          e.type === "msiAfterburnerProfileSet" &&
          e.profile === 2 &&
          e.reason === "SLEEP_MODE_ENABLED"
      )
    ).toBe(true);

    disableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "nvml_set_power_management_limit" &&
          c.args?.uuid === "GPU-RTX-4090" &&
          c.args?.powerLimit === 450_000
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.command === "msi_afterburner_set_profile" && c.args?.profile === 1
      )
    ).toBe(true);

    const refreshed = await refreshNvml();
    expect(refreshed.status).toBe("InitComplete");
  });
});

describe("Audio, System Mic Mute, Bigscreen Beyond, and SteamVR Automations", () => {
  test("applies audio volume/mute automations and logs events", async () => {
    const calls: CommandCall[] = [];
    const devices: AudioDeviceDto[] = [
      {
        id: "render-1",
        name: "Headphones (Index HMD)",
        deviceType: "Render",
        volume: 0.8,
        mute: false,
        default: true,
        defaultCommunications: false,
      },
      {
        id: "capture-1",
        name: "Microphone (Index HMD)",
        deviceType: "Capture",
        volume: 1.0,
        mute: false,
        default: true,
        defaultCommunications: true,
      },
    ];

    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "get_audio_devices") return devices;
      return null;
    });

    await initAudioDeviceService();
    initAudioDeviceAutomationsService({ applyOnStartDelayMs: -1 });

    expect(audioDevices().length).toBe(2);
    expect(playbackDevices().length).toBe(1);
    expect(captureDevices().length).toBe(1);

    updateAutomationConfig("AUDIO_DEVICE_AUTOMATIONS", {
      enabled: false,
      onSleepEnableAutomations: [
        {
          type: "SET_VOLUME",
          volume: 30,
          applyOnStart: false,
          audioDeviceRef: {
            persistentId: "DEFAULT_RENDER",
            type: "Render",
            name: { display: "Headphones", driver: "Index HMD" },
          },
        },
        {
          type: "MUTE",
          applyOnStart: false,
          audioDeviceRef: {
            persistentId: "DEFAULT_CAPTURE",
            type: "Capture",
            name: { display: "Microphone", driver: "Index HMD" },
          },
        },
      ],
      onSleepDisableAutomations: [
        {
          type: "UNMUTE",
          applyOnStart: false,
          audioDeviceRef: {
            persistentId: "DEFAULT_CAPTURE",
            type: "Capture",
            name: { display: "Microphone", driver: "Index HMD" },
          },
        },
      ],
      onSleepPreparationAutomations: [],
    });

    enableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "set_audio_device_volume" &&
          c.args?.deviceId === "render-1" &&
          c.args?.volume === 0.3
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.command === "set_audio_device_mute" &&
          c.args?.deviceId === "capture-1" &&
          c.args?.mute === true
      )
    ).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "changedAudioDeviceVolume" && e.volume === 30)).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "mutedAudioDevice")).toBe(true);

    disableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "set_audio_device_mute" &&
          c.args?.deviceId === "capture-1" &&
          c.args?.mute === false
      )
    ).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "unmutedAudioDevice")).toBe(true);
  });

  test("toggling mute and sleep automations do not report speech", async () => {
    const calls: CommandCall[] = [];
    const mic: AudioDeviceDto = {
      id: "mic-main",
      name: "Mic (USB Audio)",
      deviceType: "Capture",
      volume: 1.0,
      mute: false,
      default: true,
      defaultCommunications: true,
    };

    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "get_audio_devices") return [mic];
      return null;
    });

    await initAudioDeviceService();
    updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
      enabled: false,
      audioDevicePersistentId: "DEFAULT_CAPTURE",
      onSleepModeEnableState: "MUTE",
      onSleepModeDisableState: "UNMUTE",
      onSleepModeEnableControllerBindingBehavior: "PUSH_TO_TALK",
    });
    initSystemMicMuteAutomationService();
    await flushMicrotasks();

    expect(systemMicMuted()).toBe(false);
    await toggleSystemMicMute();
    expect(systemMicMuted()).toBe(true);
    await toggleSystemMicMute();
    expect(systemMicMuted()).toBe(false);
    expect(
      calls.some((c) => c.command === "overlay_set_mic_active" && c.args?.active === true)
    ).toBe(false);

    enableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(systemMicMuted()).toBe(true);
    expect(
      eventLog().logs.some(
        (e) =>
          e.type === "changedSystemMicControllerButtonBehavior" &&
          e.behavior === "PUSH_TO_TALK"
      )
    ).toBe(true);
    expect(
      eventLog().logs.some(
        (e) => e.type === "changedSystemMicMuteState" && e.muted === true
      )
    ).toBe(true);
  });

  test("push to talk starts muted and distinct VRChat joins apply the selected action", async () => {
    const mutes: unknown[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "get_audio_devices") {
        return [{
          id: "mic", name: "Mic", deviceType: "Capture", mute: false,
          volume: 1, default: true, defaultCommunications: true,
        }];
      }
      if (command === "set_audio_device_mute") mutes.push(args?.mute);
      return null;
    });
    await initAudioDeviceService();
    updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
      audioDevicePersistentId: "DEFAULT_CAPTURE",
      controllerBinding: true,
      controllerBindingBehavior: "PUSH_TO_TALK",
      vrchatWorldJoinBehaviour: "UNMUTE",
    });
    initOpenvrInputService();
    applyOpenvrStatusUpdate("INITIALIZED");
    initSystemMicMuteAutomationService();
    await flushMicrotasks();
    expect(systemMicMuted()).toBe(true);
    vrchatWorld.set({ instanceId: "first", loaded: false, players: [] });
    await flushMicrotasks();
    expect(systemMicMuted()).toBe(false);
    vrchatWorld.set({ instanceId: "first", loaded: true, players: [] });
    await flushMicrotasks();
    expect(mutes).toEqual([true, false]);
    setDefaultMicControllerBehavior("TOGGLE");
    setDefaultMicControllerBehavior("PUSH_TO_TALK");
    await flushMicrotasks();
    expect(systemMicMuted()).toBe(true);
    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.MuteMicrophone,
      pressed: true,
      timeAgo: 0,
      device: makeController(),
    });
    await flushMicrotasks();
    expect(systemMicMuted()).toBe(false);
    applyOpenvrStatusUpdate("INACTIVE");
    await flushMicrotasks();
    expect(systemMicMuted()).toBe(true);
    await toggleSystemMicMute();
    updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", { vrchatWorldJoinBehaviour: "MUTE" });
    vrchatWorld.set({ instanceId: "second", loaded: true, players: [] });
    await flushMicrotasks();
    expect(systemMicMuted()).toBe(true);
  });

  test("enforces Bigscreen Beyond 40% fan safety floor and runs fan/LED automations", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "bigscreen_beyond_is_connected") return true;
      return null;
    });

    await initBigscreenBeyondService({ poll: false });
    expect(bsbConnected()).toBe(true);

    // Safe floor defaults to 40% when bigscreenBeyondAllowUnsafeFanSpeed is false.
    updateAppSettings({ bigscreenBeyondAllowUnsafeFanSpeed: false });
    const clamped = await setBsbFanSpeed(15);
    expect(clamped).toBe(40);
    expect(bsbFanSpeed()).toBe(40);
    expect(
      calls.some((c) => c.command === "bigscreen_beyond_set_fan_speed" && c.args?.speed === 40)
    ).toBe(true);

    // Allowing unsafe fan speed permits values below 40%.
    updateAppSettings({ bigscreenBeyondAllowUnsafeFanSpeed: true });
    const low = await setBsbFanSpeed(20);
    expect(low).toBe(20);
    expect(bsbFanSpeed()).toBe(20);

    updateAutomationConfig("BIGSCREEN_BEYOND_FAN_CONTROL", {
      enabled: true,
      onSleepEnable: true,
      onSleepEnableFanSpeed: 45,
      onSleepDisable: true,
      onSleepDisableFanSpeed: 80,
    });
    updateAutomationConfig("BIGSCREEN_BEYOND_RGB_CONTROL", {
      enabled: true,
      onSleepEnable: true,
      onSleepEnableRgb: [10, 20, 30],
      onSleepDisable: true,
      onSleepDisableRgb: [0, 255, 0],
    });

    enableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(bsbFanSpeed()).toBe(45);
    expect(bsbLedColor()).toEqual([10, 20, 30]);
    expect(
      calls.some(
        (c) =>
          c.command === "bigscreen_beyond_set_led_color" &&
          c.args?.r === 10 &&
          c.args?.g === 20 &&
          c.args?.b === 30
      )
    ).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "bsbFanSpeedChanged" && e.effectiveSpeed === 45)).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "bsbLedChanged")).toBe(true);
  });

  test("applies Frame Limiter, Render Resolution, Fade Distance, and Run automations on sleep/wake/prep", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_status") return "INITIALIZED";
      if (command === "openvr_get_devices") return [];
      return null;
    });

    await initOpenvrService({ pollAutoLaunch: false });
    initFrameLimiterService({ poll: false });
    initRenderResolutionAutomationService();
    initFadeDistanceAutomationService();
    initRunAutomationsService({ debounceMs: 0 });

    updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
      enabled: true,
      configs: [
        {
          appId: FrameLimiterPresets[0].appId,
          appLabel: FrameLimiterPresets[0].appLabel,
          onSleepEnable: 3,
          onSleepDisable: "AUTO",
          onSleepPreparation: 1,
        },
      ],
    });
    updateAutomationConfig("RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE", {
      enabled: true,
      resolution: 50,
    });
    updateAutomationConfig("RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE", {
      enabled: true,
      resolution: 100,
    });
    updateAutomationConfig("CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE", {
      enabled: true,
      fadeDistance: 0.0,
    });
    updateAutomationConfig("CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE", {
      enabled: true,
      fadeDistance: 0.7,
    });
    updateAutomationConfig("RUN_AUTOMATIONS", {
      enabled: true,
      onSleepModeEnable: true,
      onSleepModeEnableCommands: "echo goodnight",
      onSleepModeDisable: true,
      onSleepModeDisableCommands: "echo morning",
      onSleepPreparation: true,
      onSleepPreparationCommands: "echo prep",
    });

    triggerSleepPreparation(0);
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "openvr_set_app_framelimit" &&
          c.args?.appId === 438100 &&
          (c.args?.limits as { framesToThrottle?: number } | null)?.framesToThrottle === 1
      )
    ).toBe(true);
    expect(
      calls.some((c) => c.command === "run_cmd_commands" && c.args?.commands === "echo prep")
    ).toBe(true);

    enableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "openvr_set_app_framelimit" &&
          c.args?.appId === 438100 &&
          (c.args?.limits as { framesToThrottle?: number } | null)?.framesToThrottle === 3
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.command === "openvr_set_supersample_scale" && c.args?.supersampleScale === 0.5
      )
    ).toBe(true);
    expect(
      calls.some((c) => c.command === "openvr_set_fade_distance" && c.args?.fadeDistance === 0)
    ).toBe(true);
    expect(
      calls.some((c) => c.command === "run_cmd_commands" && c.args?.commands === "echo goodnight")
    ).toBe(true);

    expect(eventLog().logs.some((e) => e.type === "frameLimitChanged" && e.limit === "25%")).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "renderResolutionChanged" && e.resolution === 50)).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "chaperoneFadeDistanceChanged" && e.fadeDistance === 0)).toBe(true);
    expect(eventLog().logs.some((e) => e.type === "runAutomationExecuted" && e.commands === "echo goodnight")).toBe(true);

    disableSleepMode({ type: "MANUAL" });
    await flushMicrotasks();

    expect(
      calls.some(
        (c) =>
          c.command === "openvr_set_app_framelimit" &&
          c.args?.appId === 438100 &&
          c.args?.limits === null
      )
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.command === "openvr_set_supersample_scale" && c.args?.supersampleScale === 1
      )
    ).toBe(true);
    expect(
      calls.some((c) => c.command === "openvr_set_fade_distance" && c.args?.fadeDistance === 0.7)
    ).toBe(true);
  });
});

describe("OpenVR Input, Hotkeys, System Tray, Quit-with-SteamVR, Updater, Steam, and Steam Frame", () => {
  test("waits for an active shutdown sequence before quitting with SteamVR", async () => {
    setTestCommandHandler(() => null);
    updateAppSettings({ quitWithSteamVR: true });
    let quits = 0;
    onQuitRequested(() => { quits++; });
    initQuitWithSteamvrService({ gracePeriodMs: 0 });
    applyOpenvrStatusUpdate("INITIALIZED");
    shutdownSequenceStage.set("QUITTING_STEAMVR");
    applyOpenvrStatusUpdate("INACTIVE");
    await flushMicrotasks();
    expect(quits).toBe(0);
    shutdownSequenceStage.set("IDLE");
    await flushMicrotasks();
    expect(quits).toBe(1);
  });

  test("dispatches OpenVR input, hotkeys, tray state, quit-with-SteamVR, updater guard, Steam, and Steam Frame", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      switch (command) {
        case "openvr_status":
          return "INITIALIZED";
        case "openvr_get_devices":
          return [];
        case "steam_active":
          return true;
        case "steam_achievement_get":
          return false;
        case "steam_frame_get_supported_models":
          return [{ manufacturer: "Valve", model: "Steam Frame" }];
        case "steam_frame_get_connection_states":
          return [];
        case "steam_frame_discover_headsets":
          return [{ name: "Steam Frame Living Room", address: "192.168.1.42" }];
        default:
          return null;
      }
    });

    await initOpenvrService({ pollAutoLaunch: false });
    initOpenvrInputService();
    await initHotkeysService();
    updateAppSettings({ startInSystemTray: true, quitWithSteamVR: true });
    initSystemTrayService();
    initQuitWithSteamvrService({ gracePeriodMs: 10 });
    await initSteamService();
    await initSteamFrameService();

    // System tray respects startInSystemTray and exposes show/hide + menu items.
    expect(mainWindowOpen()).toBe(false);
    showMainWindow();
    expect(mainWindowOpen()).toBe(true);
    hideMainWindow();
    expect(mainWindowOpen()).toBe(false);
    const trayOpts = buildTrayOptions();
    expect((trayOpts.menu ?? []).length).toBeGreaterThanOrEqual(5);

    // OpenVR Input toggles sleep mode and overlay menu.
    emitTestCoreEvent("open-vr-input-event", {
      action: "TOGGLE_SLEEP_MODE",
      pressed: true,
      timeAgo: 0,
      device: makeController(),
    });
    expect(sleepMode()).toBe(true);

    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.OpenOverlay,
      pressed: true,
      timeAgo: 0,
      device: makeController({ role: "LeftHand" }),
    });
    await flushMicrotasks();
    expect(
      calls.some((c) => c.command === "overlay_toggle_menu" && c.args?.controllerRole === "left")
    ).toBe(true);

    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.OpenOverlay,
      pressed: true,
      timeAgo: 0,
      device: makeController({ role: "RightHand" }),
    });
    await flushMicrotasks();
    expect(
      calls.some((c) => c.command === "overlay_toggle_menu" && c.args?.controllerRole === "right")
    ).toBe(true);

    // Hotkey triggers disable sleep mode.
    await triggerHotkeyAction("HOTKEY_DISABLE_SLEEP_MODE");
    expect(sleepMode()).toBe(false);

    // Updater is disabled on Dev build flavour.
    expect(await checkForAppUpdate()).toBeNull();
    expect(updateStatus()).toBe("disabled");

    // Steam active & achievement unlock.
    expect(await refreshSteamActive()).toBe(true);
    expect(steamActive()).toBe(true);
    expect(await unlockSteamAchievement("SMSPAM")).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.command === "steam_achievement_set" &&
          c.args?.achievementId === "SMSPAM" &&
          c.args?.unlocked === true
      )
    ).toBe(true);

    // Steam Frame discovery populates headsets signal.
    const found = await discoverSteamFrameHeadsets();
    expect(found.length).toBe(1);
    expect(steamFrameHeadsets()[0].address).toBe("192.168.1.42");

    // Quit with SteamVR fires requestQuit when OpenVR goes INITIALIZED -> INACTIVE.
    let quitCount = 0;
    onQuitRequested(() => {
      quitCount += 1;
    });
    applyOpenvrStatusUpdate("INACTIVE");
    await sleep(40);
    expect(quitCount).toBe(1);
  });

  test("enforces overlayMenuEnabled and overlayMenuOnlyOpenWhenVRChatIsRunning for OpenOverlay input", async () => {
    const calls: CommandCall[] = [];
    setTestCommandHandler((command, args) => {
      calls.push({ command, args });
      if (command === "openvr_status") return "INITIALIZED";
      if (command === "openvr_get_devices") return [];
      return null;
    });

    await initOpenvrService({ pollAutoLaunch: false });
    initOpenvrInputService();

    // Disabled overlay menu blocks overlay_toggle_menu.
    updateAppSettings({
      overlayMenuEnabled: false,
      overlayMenuOnlyOpenWhenVRChatIsRunning: false,
    });
    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.OpenOverlay,
      pressed: true,
      timeAgo: 0,
      device: makeController({ role: "LeftHand" }),
    });
    await flushMicrotasks();
    expect(calls.some((c) => c.command === "overlay_toggle_menu")).toBe(false);

    // VRChat-only gate blocks while VRChat is inactive, then allows once active.
    updateAppSettings({
      overlayMenuEnabled: true,
      overlayMenuOnlyOpenWhenVRChatIsRunning: true,
    });
    vrchatProcessActive.set(false);
    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.OpenOverlay,
      pressed: true,
      timeAgo: 0,
      device: makeController({ role: "LeftHand" }),
    });
    await flushMicrotasks();
    expect(calls.some((c) => c.command === "overlay_toggle_menu")).toBe(false);

    vrchatProcessActive.set(true);
    emitTestCoreEvent("open-vr-input-event", {
      action: OVRInputEventAction.OpenOverlay,
      pressed: true,
      timeAgo: 0,
      device: makeController({ role: "RightHand" }),
    });
    await flushMicrotasks();
    expect(
      calls.some((c) => c.command === "overlay_toggle_menu" && c.args?.controllerRole === "right")
    ).toBe(true);
  });
});
