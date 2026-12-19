import { afterEach, expect, test } from "nsh/test";
import type { CoreOVRDevice } from "../../models";
import { sleep } from "../../utils/promise-utils";
import {
  resetAutomationConfigs,
  resetBridgeForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  updateAutomationConfig,
} from "../foundation";
import {
  applyOpenvrDeviceUpdate,
  initFadeDistanceAutomationService,
  initFrameLimiterService,
  initOpenvrService,
  initRenderResolutionAutomationService,
  resetHardwareSystemForTest,
} from "./index";

afterEach(() => {
  resetHardwareSystemForTest();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("applies wake settings once to a cached HMD and cancels a short reconnect", async () => {
  resetSleepModeForTest();
  const hmd: CoreOVRDevice = {
    index: 0, class: "HMD", role: "Invalid", serialNumber: "", isConnected: true,
    battery: 1, providesBatteryStatus: false, isCharging: false, canPowerOff: false,
    dongleId: "", manufacturerName: "Valve", modelNumber: "Index", powerMethod: "Lighthouse",
  };
  const writes: string[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "openvr_status") return "INITIALIZED";
    if (command === "openvr_get_devices") return [hmd];
    if (command === "openvr_set_app_framelimit") writes.push(`limit ${args?.appId} ${args?.limits}`);
    if (command === "openvr_set_supersample_scale") writes.push(`scale ${args?.supersampleScale}`);
    if (command === "openvr_set_fade_distance") writes.push(`fade ${args?.fadeDistance}`);
    return null;
  });
  updateAutomationConfig("FRAME_LIMIT_AUTOMATIONS", {
    enabled: true,
    configs: [{ appId: 438100, appLabel: "VRChat", onSleepEnable: 3, onSleepDisable: "AUTO", onSleepPreparation: 1 }],
  });
  updateAutomationConfig("RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE", { enabled: true, resolution: 80 });
  updateAutomationConfig("CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE", { enabled: true, fadeDistance: 0.7 });
  await initOpenvrService({ pollAutoLaunch: false });
  initFrameLimiterService({ poll: false, debounceMs: 0 });
  initRenderResolutionAutomationService({ debounceMs: 0 });
  initFadeDistanceAutomationService({ debounceMs: 0 });
  expect(writes).toEqual([]);
  await sleep(10);
  const expected = ["fade 0.7", "limit 438100 null", "scale 0.8"];
  expect(writes.sort()).toEqual(expected);
  writes.length = 0;
  applyOpenvrDeviceUpdate({ ...hmd, battery: 0.5 });
  await sleep(10);
  applyOpenvrDeviceUpdate({ ...hmd, isConnected: false });
  applyOpenvrDeviceUpdate(hmd);
  applyOpenvrDeviceUpdate({ ...hmd, isConnected: false });
  await sleep(10);
  expect(writes).toEqual([]);
  applyOpenvrDeviceUpdate(hmd);
  await sleep(10);
  expect(writes.sort()).toEqual(expected);
});
