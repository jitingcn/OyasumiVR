import { afterEach, expect, test } from "nsh/test";
import {
  flushPendingStores,
  resetBridgeForTest,
  resetStoreCacheForTest,
  seedStoreForTest,
  setStoreKey,
  setTestCommandHandler,
} from "../../services";
import { clearSelectedSettings } from "./SettingsTranslationAndDataPage";

afterEach(() => {
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("Other Data clears local device and pairing records without changing integrations or preferences", async () => {
  const retained = {
    APP_SETTINGS: { userLanguage: "ja", mqttProtectedPassword: "protected" },
    PULSOID_API: { accessToken: "token" },
    AUTOMATION_CONFIGS: { version: 3 },
  };
  const devices = { version: 1, devices: [{ id: "tracker" }] };
  const frames = { version: 1, pairings: [{ id: "frame" }] };
  seedStoreForTest("settings", {
    ...retained,
    DEVICE_MANAGER: devices,
    STEAM_FRAME_PAIRING: frames,
    THEMING_SETTINGS: { version: 1 },
    TELEMETRY_SETTINGS: { version: 1 },
  });
  let disk: unknown;
  setTestCommandHandler((command, args) => {
    if (command === "write_store_json") disk = args?.value;
    return null;
  });
  await clearSelectedSettings(["miscData"]);
  expect(disk).toEqual(retained);
  setStoreKey("settings", "DEVICE_MANAGER", devices);
  await expect(setStoreKey("settings", "STEAM_FRAME_PAIRING", frames, { immediate: true })).rejects.toThrow();
  const next = { ...retained.APP_SETTINGS, userLanguage: "fr" };
  setStoreKey("settings", "APP_SETTINGS", next);
  await flushPendingStores();
  expect(disk).toEqual({ ...retained, APP_SETTINGS: next });
});
