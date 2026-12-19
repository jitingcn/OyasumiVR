import { afterEach, expect, test } from "nsh/test";
import type { CoreOVRDevice } from "../../models";
import { resetBridgeForTest, setTestCommandHandler } from "../foundation";
import {
  applyOpenvrDeviceUpdate, openvrDevices, resetHardwareSystemForTest, turnOffOvrDevices,
} from "./index";

const controller: CoreOVRDevice = {
  index: 1, class: "Controller", role: "RightHand", serialNumber: "first", dongleId: "adapter",
  isConnected: true, canPowerOff: true, powerMethod: "Lighthouse",
};

afterEach(() => {
  resetHardwareSystemForTest();
  resetBridgeForTest();
});

test("console exit failures and rejected commands leave the device available for retry", async () => {
  let attempts = 0;
  setTestCommandHandler((command, args) => {
    if (command !== "run_command") return null;
    if (!Array.isArray(args?.args) || !args.args.includes("poweroff")) {
      return { status: 0, stdout: "Version:  lighthouse_console.exe" };
    }
    attempts++;
    if (attempts === 2) throw new Error("command failed");
    return { status: attempts === 1 ? 1 : 0 };
  });
  applyOpenvrDeviceUpdate(controller);
  for (let i = 0; i < 2; i++) {
    expect(await turnOffOvrDevices(openvrDevices())).toEqual([]);
    expect(openvrDevices()[0].isTurningOff).toBe(false);
  }
  await turnOffOvrDevices(openvrDevices());
  expect(attempts).toBe(3);
  expect(openvrDevices()[0].isTurningOff).toBe(true);
  applyOpenvrDeviceUpdate({ ...controller, serialNumber: "replacement" });
  expect(openvrDevices()[0].isTurningOff).toBe(false);
});

test("late rejection cannot clear the pending request of a replacement at the same index", async () => {
  let rejectFirst!: (reason: Error) => void;
  const first = new Promise<void>((_, reject) => { rejectFirst = reject; });
  let requests = 0;
  setTestCommandHandler((command) => {
    if (command === "openvr_power_off_openhouse_device" && ++requests === 1) return first;
    return null;
  });
  applyOpenvrDeviceUpdate({ ...controller, powerMethod: "Doorman" });
  const dispatch = turnOffOvrDevices(openvrDevices());
  applyOpenvrDeviceUpdate({ ...controller, powerMethod: "Doorman", serialNumber: "replacement" });
  await turnOffOvrDevices(openvrDevices());
  rejectFirst(new Error("old device disconnected"));
  await dispatch;
  expect(requests).toBe(2);
  expect(openvrDevices()[0].isTurningOff).toBe(true);
  applyOpenvrDeviceUpdate({ ...controller, serialNumber: "replacement", isConnected: false });
  expect(openvrDevices()[0].isTurningOff).toBe(false);
});
