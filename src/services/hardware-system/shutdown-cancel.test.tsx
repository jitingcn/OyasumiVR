import { afterEach, beforeEach, expect, test } from "nsh/test";
import type { CoreOVRDevice } from "../../models";
import { pTimeout, sleep } from "../../utils/promise-utils";
import {
  eventLog, resetAppSettings, resetAutomationConfigs, resetBridgeForTest, resetEventLogForTest, resetStoreCacheForTest,
  setTestCommandHandler, updateAppSettings, updateAutomationConfig,
} from "../foundation";
import {
  applyOpenvrDeviceUpdate, cancelShutdownSequence, lighthouseDevices, openvrDevices,
  resetHardwareSystemForTest, runShutdownSequence,
} from "./index";

const controller: CoreOVRDevice = {
  index: 1, class: "Controller", role: "RightHand", serialNumber: "controller", dongleId: "first",
  isConnected: true, canPowerOff: true, powerMethod: "Lighthouse",
};

beforeEach(() => {
  setTestCommandHandler(() => null);
  updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
    turnOffDevices: { types: ["CONTROLLER", "TRACKER", "LIGHTHOUSE"], tagIds: [], devices: [] },
    quitSteamVR: true,
    powerDownWindows: false,
  });
});

afterEach(() => {
  resetHardwareSystemForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("cancel releases an unresponsive console batch without sending its remaining power-offs", async () => {
  const commands: string[] = [];
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let notify!: () => void;
  const started = new Promise<void>((resolve) => { notify = resolve; });
  setTestCommandHandler((command, args) => {
    if (command === "quit_steamvr") commands.push(command);
    if (command !== "run_command") return null;
    if (Array.isArray(args?.args) && args.args.includes("poweroff")) {
      commands.push(args.args[1]);
      if (commands.length === 1) {
        notify();
        return blocked;
      }
    }
    return { status: 0, stdout: "Version:  lighthouse_console.exe" };
  });
  updateAppSettings({ lighthousePowerOffDelay: true });
  applyOpenvrDeviceUpdate(controller);
  applyOpenvrDeviceUpdate({ ...controller, index: 2, serialNumber: "other", dongleId: "second" });
  const run = runShutdownSequence();
  await pTimeout(started, 500);
  await cancelShutdownSequence();
  expect(await pTimeout(run, 500)).toBe(false);
  expect(openvrDevices()[0].isTurningOff).toBe(false);
  applyOpenvrDeviceUpdate({ ...controller, index: 2, serialNumber: "other", isConnected: false });
  const next = runShutdownSequence("MANUAL", { deviceWaitMs: 30, postStageDelayMs: 0 });
  expect(await pTimeout(next, 500)).toBe(true);
  release();
  await sleep(120);
  expect(commands).toEqual(["first", "first", "quit_steamvr"]);
  expect(openvrDevices()[0].isTurningOff).toBe(false);
});

test("the device deadline includes dispatch and expires before another group can start", async () => {
  const commands: string[] = [];
  setTestCommandHandler((command) => {
    if (command === "openvr_power_off_openhouse_device" || command === "quit_steamvr") commands.push(command);
    if (command === "openvr_power_off_openhouse_device") return new Promise<void>(() => {});
    return null;
  });
  applyOpenvrDeviceUpdate({ ...controller, powerMethod: "Doorman" });
  applyOpenvrDeviceUpdate({ ...controller, index: 2, serialNumber: "other", class: "GenericTracker", powerMethod: "Doorman" });
  const run = runShutdownSequence("MANUAL", { deviceWaitMs: 20, postStageDelayMs: 0 });
  expect(await pTimeout(run, 500)).toBe(true);
  expect(commands).toEqual(["openvr_power_off_openhouse_device", "quit_steamvr"]);
  expect(openvrDevices().some((d) => d.isTurningOff)).toBe(false);
  expect(eventLog().logs.some((e) => e.type === "shutdownSequenceStepFailed" && e.step === "TURNING_OFF_DEVICES")).toBe(true);
});

test("cancel stops base station retries and clears the transition without quitting SteamVR", async () => {
  const commands: string[] = [];
  setTestCommandHandler((command) => {
    if (command === "quit_steamvr") commands.push(command);
    if (command === "lighthouse_set_device_power_state") {
      commands.push(command);
      throw new Error("offline");
    }
    return null;
  });
  lighthouseDevices.set([{
    id: "station", deviceName: "station", powerState: "on", deviceType: "lighthouseV2", v1Timeout: null,
  }]);
  const run = runShutdownSequence();
  await cancelShutdownSequence();
  expect(await pTimeout(run, 300)).toBe(false);
  expect(lighthouseDevices()[0].transitioningToPowerState).toBe(undefined);
  await sleep(180);
  expect(commands).toEqual(["lighthouse_set_device_power_state"]);
});
