import { afterEach, expect, test } from "nsh/test";
import type { CoreOVRDevice } from "../../models";
import { sleep } from "../../utils/promise-utils";
import { emitTestCoreEvent, resetBridgeForTest, setTestCommandHandler } from "../foundation";
import {
  hardwareBrightness,
  initHardwareBrightnessControl,
  resetSleepDisplayForTest,
  updateOpenVrDevices,
  updateOpenVrStatus,
} from "./index";

const index: CoreOVRDevice = {
  index: 0, class: "HMD", role: "Invalid", serialNumber: "INDEX", isConnected: true,
  battery: 1, providesBatteryStatus: false, isCharging: false, canPowerOff: false,
  dongleId: "", manufacturerName: "Valve", modelNumber: "Index", powerMethod: "Lighthouse",
};

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  resetSleepDisplayForTest();
  resetBridgeForTest();
});

test("reads Index brightness once from a cached headset, then follows gain reports", async () => {
  let reads = 0;
  setTestCommandHandler((command) => {
    if (command !== "openvr_get_analog_gain") return null;
    reads++;
    return 0.5;
  });
  updateOpenVrStatus("INITIALIZED");
  updateOpenVrDevices([index]);
  stop = initHardwareBrightnessControl({ bsbPollIntervalMs: 0 });
  await sleep(10);
  expect(hardwareBrightness()).toBe(73);
  emitTestCoreEvent("ovr-analog-gain-update-event", 1.25);
  updateOpenVrDevices([{ ...index, battery: 0.5 }]);
  await sleep(10);
  expect(hardwareBrightness()).toBe(125);
  expect(reads).toBe(1);
});

test("late Index snapshots cannot overwrite a gain report or survive disconnection", async () => {
  let finish!: (gain: number) => void;
  setTestCommandHandler((command) => command === "openvr_get_analog_gain"
    ? new Promise<number>((resolve) => { finish = resolve; })
    : null);
  stop = initHardwareBrightnessControl({ bsbPollIntervalMs: 0 });
  updateOpenVrStatus("INITIALIZED");
  updateOpenVrDevices([index]);
  emitTestCoreEvent("ovr-analog-gain-update-event", 1.3);
  finish(0.5);
  await sleep(10);
  expect(hardwareBrightness()).toBe(130);
  updateOpenVrDevices([]);
  updateOpenVrDevices([index]);
  const first = finish;
  updateOpenVrDevices([]);
  updateOpenVrDevices([index]);
  first(0.5);
  await sleep(10);
  expect(hardwareBrightness()).toBe(130);
  finish(1.1);
  await sleep(10);
  expect(hardwareBrightness()).toBe(110);
});
