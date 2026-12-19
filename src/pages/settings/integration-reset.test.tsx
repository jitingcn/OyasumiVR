import { afterEach, expect, test } from "nsh/test";
import { APP_SETTINGS_DEFAULT } from "../../models";
import {
  appSettings,
  flushPendingStores,
  getStoreKey,
  initMqttService,
  mqttStatus,
  reconnectMqtt,
  resetAppSettings,
  resetBridgeForTest,
  resetMqttForTest,
  resetPulsoidForTest,
  resetStoreCacheForTest,
  saveMqttSettings,
  seedStoreForTest,
  setMqttTransportFactory,
  setStoreKey,
  setTestCommandHandler,
  updateAppSettings,
} from "../../services";
import { clearSelectedSettings } from "./SettingsTranslationAndDataPage";

afterEach(() => {
  resetMqttForTest();
  resetPulsoidForTest();
  resetAppSettings();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("Integration Data disconnects MQTT until restart and keeps unrelated preferences writable", async () => {
  const broker = {
    mqttEnabled: true, mqttHost: "broker.local", mqttPort: 8884, mqttUsername: "user", mqttSecureSocket: true,
  };
  const stale = { ...broker, mqttPassword: null, mqttProtectedPassword: "protected", userLanguage: "ja" };
  const retained = { VRCHAT_API: { profiles: ["profile"] }, DEVICE_MANAGER: { version: 1 } };
  seedStoreForTest("settings", { ...retained, APP_SETTINGS: stale, PULSOID_API: { accessToken: "token" } });
  let disk: unknown;
  setTestCommandHandler((command, args) => {
    if (command === "write_store_json") disk = args?.value;
    return null;
  });
  let connections = 0;
  let closed = false;
  setMqttTransportFactory(async () => {
    connections++;
    let receive: ((data: Uint8Array) => void) | undefined;
    return {
      async send(bytes) {
        if (bytes[0] === 0x10) receive?.(Uint8Array.from([0x20, 2, 0, 0]));
      },
      onData(handler) { receive = handler; },
      onClose() {},
      close() { closed = true; },
    };
  });
  initMqttService();
  resetAppSettings({ ...APP_SETTINGS_DEFAULT, ...broker, userLanguage: "ja" });
  expect(await reconnectMqtt()).toBe(true);
  await clearSelectedSettings(["integrations"]);
  expect(closed).toBe(true);
  expect(mqttStatus()).toBe("DISABLED");
  expect(appSettings().mqttHost).toBeNull();
  expect(disk).toEqual({ ...retained, APP_SETTINGS: { userLanguage: "ja" } });
  expect(getStoreKey("settings", "APP_SETTINGS", {})).toEqual({ userLanguage: "ja" });
  await expect(saveMqttSettings(broker)).rejects.toThrow();
  updateAppSettings({ ...broker, userLanguage: "en" });
  expect(appSettings().mqttEnabled).toBe(false);
  expect(appSettings().userLanguage).toBe("en");
  expect(await reconnectMqtt()).toBe(false);
  expect(connections).toBe(1);
  setStoreKey("settings", "APP_SETTINGS", { ...stale, userLanguage: "fr" });
  await flushPendingStores();
  expect(disk).toEqual({ ...retained, APP_SETTINGS: { userLanguage: "fr" } });
  await setStoreKey("settings", "APP_SETTINGS", { ...stale, userLanguage: "de" }, { immediate: true });
  expect(disk).toEqual({ ...retained, APP_SETTINGS: { userLanguage: "de" } });
});
