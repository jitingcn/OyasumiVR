import { afterEach, expect, test } from "nsh/test";
import { sleep } from "../../utils/promise-utils";
import {
  appSettings,
  resetAppSettings,
  resetBridgeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
} from "../foundation";
import {
  applyOpenvrStatusUpdate,
  initOpenvrService,
  reregisterManifest,
  resetOpenvrForTest,
  setStartWithSteamVR,
} from "./openvr";

afterEach(() => {
  resetOpenvrForTest();
  resetAppSettings();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("SteamVR startup, settings and manifest changes synchronize without waiting for a poll", async () => {
  let enabled = false;
  const writes: boolean[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "openvr_status") return "INACTIVE";
    if (command === "openvr_get_application_auto_launch") return enabled;
    if (command === "openvr_set_application_auto_launch") {
      enabled = Boolean(args?.enabled);
      writes.push(enabled);
    }
    if (command === "openvr_reregister_manifest") enabled = true;
    return null;
  });
  await initOpenvrService();
  await setStartWithSteamVR(true);
  expect(writes).toEqual([]);
  expect(appSettings().startWithSteamVRPending).toBe(true);
  applyOpenvrStatusUpdate("INITIALIZED");
  await sleep(10);
  expect(writes).toEqual([true]);
  expect(appSettings().startWithSteamVRPending).toBe(false);
  await setStartWithSteamVR(false);
  expect(writes).toEqual([true, false]);
  await reregisterManifest();
  expect(appSettings().startWithSteamVR).toBe(true);
  applyOpenvrStatusUpdate("INACTIVE");
  enabled = false;
  applyOpenvrStatusUpdate("INITIALIZED");
  await sleep(10);
  expect(appSettings().startWithSteamVR).toBe(false);
  expect(writes).toEqual([true, false]);
});
