import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { APP_SETTINGS_DEFAULT, type LighthouseDevice } from "../../../models";
import { setSecretProtector } from "../../../utils/secrets";
import {
  appSettings,
  initAppSettings,
  protectMqttStoreSettings,
  resetAppSettings,
  resetBridgeForTest,
  resetStoreCacheForTest,
  resolveMqttPassword,
  saveMqttSettings,
  seedStoreForTest,
  setTestCommandHandler,
  updateAppSettings,
} from "../../foundation";
import { vrchatProcessActive, vrchatWorld } from "../vrchat-api";
import { vrchatMicMuted } from "../vrchat-mic-mute-automation";
import {
  buildHomeAssistantDiscovery,
  buildMqttPropertyList,
  decodeMqttPackets,
  encodePublishPacket,
  initMqttService,
  mqttStatus,
  reconnectMqtt,
  registerMqttProviders,
  resetMqttForTest,
  setMqttTransportFactory,
  stopMqttService,
  type MqttTransport,
} from "./index";

const broker = {
  mqttHost: "broker.local", mqttPort: 1884, mqttUsername: "user", mqttEnabled: true, mqttSecureSocket: false,
};

test("MQTT settings protect legacy plaintext and bind an untouched locked secret to one host", async () => {
  const writes: string[] = [];
  setTestCommandHandler((name, args) => {
    if (name === "write_store_json") writes.push(JSON.stringify(args));
    return null;
  });
  setSecretProtector({
    async protect(plain) { return plain === " legacy " ? "protected-1" : "protected-2"; },
    async unprotect() { return null; },
  });
  try {
    const settings = { ...APP_SETTINGS_DEFAULT, ...broker, mqttPassword: " legacy " };
    const record = { APP_SETTINGS: settings };
    await protectMqttStoreSettings(record);
    expect(record.APP_SETTINGS.mqttPassword).toBeNull();
    expect(record.APP_SETTINGS.mqttProtectedPassword).toBe("protected-1");
    expect(settings.mqttPassword).toBe(" legacy ");
    seedStoreForTest("settings", record);
    initAppSettings();
    await saveMqttSettings({ ...broker, mqttPort: 9001 });
    expect(appSettings().mqttProtectedPassword).toBe("protected-1");
    expect(await resolveMqttPassword("other.local")).toBeNull();
    expect(await resolveMqttPassword(broker.mqttHost, "")).toBeNull();
    expect(await resolveMqttPassword(broker.mqttHost).then(() => false, () => true)).toBe(true);
    await saveMqttSettings({ ...broker, mqttHost: "other.local" });
    expect(appSettings().mqttProtectedPassword).toBeNull();
    await saveMqttSettings(broker, "replacement-password");
    expect(appSettings().mqttProtectedPassword).toBe("protected-2");
    updateAppSettings({ startInSystemTray: true });
    expect(appSettings().mqttProtectedPassword).toBe("protected-2");
    await saveMqttSettings(broker, "");
    expect(appSettings().mqttProtectedPassword).toBeNull();
    expect(writes.some((s) => s.includes("protected-2"))).toBe(true);
    expect(writes.some((s) => s.includes(" legacy ") || s.includes("replacement-password"))).toBe(false);
    setTestCommandHandler((name) => {
      if (name === "write_store_json") throw new Error("settings unavailable");
      return null;
    });
    const rejected = await saveMqttSettings(broker, "replacement-password").then(() => false, () => true);
    expect(rejected).toBe(true);
    expect(appSettings().mqttProtectedPassword).toBeNull();
    expect(initAppSettings().mqttProtectedPassword).toBeNull();
  } finally {
    resetStoreCacheForTest();
    resetAppSettings();
    resetBridgeForTest();
  }
});

test("VRChat MQTT discovery combines broker and world availability and exposes the mic only when known", () => {
  const oldWorld = vrchatWorld();
  const oldActive = vrchatProcessActive();
  const oldMic = vrchatMicMuted();
  try {
    vrchatProcessActive.set(true);
    vrchatWorld.set({ loaded: true, players: [], instanceId: "wrld_test:42" });
    vrchatMicMuted.set(null);
    const list = buildMqttPropertyList();
    const world = list.find((prop) => prop.id === "vrcWorldInstanceId")!;
    expect(world.available).toBe(true);
    expect(world.type === "SENSOR" && world.value).toBe("wrld_test:42");
    expect(buildHomeAssistantDiscovery(world).payload["availability"]).toEqual([
      { topic: "OyasumiVR/available" }, { topic: "OyasumiVR/vrcWorldInstanceId/available" },
    ]);
    expect(list.find((prop) => prop.id === "vrcMicMuted")?.available).toBe(false);
    vrchatProcessActive.set(false);
    expect(buildMqttPropertyList().find((prop) => prop.id === "vrcWorldPlayerCount")?.available).toBe(false);
  } finally {
    vrchatProcessActive.set(oldActive);
    vrchatWorld.set(oldWorld);
    vrchatMicMuted.set(oldMic);
  }
});

test("MQTT republishes only changed state, resubscribes after a drop and retires removed base stations", async () => {
  resetMqttForTest();
  resetAppSettings();
  const station: LighthouseDevice = {
    id: "a:b-c", deviceName: "Desk", deviceType: "lighthouseV2", powerState: "booting", v1Timeout: null,
  };
  const devices = signal<LighthouseDevice[]>([station, { ...station, id: "v1", deviceType: "lighthouseV1" }]);
  const commands: string[] = [];
  let reads = 0;
  registerMqttProviders({
    getLighthouses: () => { reads++; return devices(); },
    setLighthouseOn: (d, on) => { commands.push(`${d.id}:${on}`); },
  });
  const sent: string[] = [];
  let subscriptions = 0;
  let receive: ((bytes: Uint8Array) => void) | undefined;
  let drop: (() => void) | undefined;
  let subscribed: (() => void) | undefined;
  const secondSubscription = new Promise<void>((resolve) => { subscribed = resolve; });
  setMqttTransportFactory(async (): Promise<MqttTransport> => ({
    async send(bytes) {
      if (bytes[0] === 0x10) receive?.(Uint8Array.from([0x20, 2, 0, 0]));
      if (bytes[0] === 0x82 && ++subscriptions === 2) subscribed?.();
      if (bytes[0] === 0xe0) sent.push("disconnect");
      for (const packet of decodeMqttPackets(bytes).packets) {
        if (packet.type === "PUBLISH" && packet.retain) sent.push(`${packet.topic}=${packet.payload}`);
      }
    },
    onData(handler) { receive = handler; },
    onClose(handler) { drop = handler; },
    close() {},
  }));
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  try {
    initMqttService();
    expect(reads).toBe(0);
    resetAppSettings({ ...APP_SETTINGS_DEFAULT, ...broker });
    expect(await reconnectMqtt()).toBe(true);
    await settle();
    expect(sent.includes("OyasumiVR/device/LH-ab-c/state=ON")).toBe(true);
    expect(sent.some((s) => s.includes("LH-v1"))).toBe(false);
    receive?.(encodePublishPacket("OyasumiVR/device/LH-ab-c/set", "OFF"));
    expect(commands).toEqual(["a:b-c:false"]);
    sent.length = 0;
    devices.set([{ ...station }]);
    await settle();
    devices.set([{ ...station, powerState: "on" }]);
    await settle();
    expect(sent).toEqual(["OyasumiVR/device/LH-ab-c-power_state/state=on"]);
    drop?.();
    expect(mqttStatus()).toBe("DISCONNECTED");
    await secondSubscription;
    await settle();
    expect(mqttStatus()).toBe("CONNECTED");
    sent.length = 0;
    devices.set([]);
    await settle();
    expect(sent.includes("OyasumiVR/device/LH-ab-c/available=offline")).toBe(true);
    expect(sent.includes("OyasumiVR/device/LH-ab-c-power_state/available=offline")).toBe(true);
    await stopMqttService();
    expect(sent.slice(-2)).toEqual(["OyasumiVR/available=offline", "disconnect"]);
    const before = reads;
    devices.set([station]);
    await settle();
    expect(reads).toBe(before);
  } finally {
    resetMqttForTest();
    resetAppSettings();
  }
});
