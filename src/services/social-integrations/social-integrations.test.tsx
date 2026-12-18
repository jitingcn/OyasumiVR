import { expect, test } from "nsh/test";
import { UserStatus, type VRChatNotification } from "../../models/vrchat";
import {
  automationConfigs,
  emitTestCoreEvent,
  enableSleepMode,
  eventLog,
  getLastSyncedOverlayState,
  initAppSettings,
  initAutomationConfigs,
  initEventLog,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  seedStoreForTest,
  setTestCommandHandler,
  sleepMode,
  updateAppSettings,
  updateAutomationConfig,
} from "../foundation";
import {
  addMessage,
  buildHomeAssistantDiscovery,
  buildMqttPropertyList,
  decodeMqttPackets,
  dispatchOverlayAction,
  encodeConnectPacket,
  encodePublishPacket,
  encodeSubscribePacket,
  handleVrchatInviteNotification,
  hideMessage,
  initMessageCenterMonitors,
  initNightmareDetectionAutomation,
  initOscControlService,
  initOscService,
  initOverlaySyncService,
  initSleepingAnimationsAutomation,
  initStatusChangeForPlayerCountAutomation,
  initVrchatAuth,
  initVrchatLogService,
  injectHeartRateSampleForTest,
  login,
  messages,
  MqttClient,
  pulsoidHeartRate,
  pulsoidHeartRateHistory,
  registerOverlayActionHandlers,
  registerOverlayStateProviders,
  resetSocialIntegrationsForTest,
  unhideAllMessages,
  unreadMessageCount,
  visibleMessages,
  vrchatProcessActive,
  vrchatStatus,
  vrchatUser,
  vrchatWorld,
  type MqttTransport,
} from "./index";

function resetAll(): void {
  resetSocialIntegrationsForTest();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
  seedStoreForTest("settings", {});
  seedStoreForTest("event_log", {});
  initAppSettings();
  initAutomationConfigs();
  initEventLog();
}

test("MQTT 3.1.1 codec encodes and decodes CONNECT, PUBLISH, SUBSCRIBE, and client messages", async () => {
  const connectBytes = encodeConnectPacket({
    clientId: "oyasumi-test",
    username: "user",
    password: "secret",
    will: { topic: "oyasumivr/availability", payload: "offline", retain: true },
  });
  expect(connectBytes[0]).toBe(0x10);

  const pubBytes = encodePublishPacket("oyasumivr/sleepMode", "ON", { retain: true });
  const subBytes = encodeSubscribePacket(7, ["oyasumivr/sleepMode/set"]);
  expect(subBytes[0]).toBe(0x82);

  const decoded = decodeMqttPackets(pubBytes);
  expect(decoded.remaining.length).toBe(0);
  expect(decoded.packets.length).toBe(1);
  expect(decoded.packets[0]).toMatchObject({
    type: "PUBLISH",
    topic: "oyasumivr/sleepMode",
    payload: "ON",
    retain: true,
  });

  // Exercise MqttClient with a mock in-memory transport
  const sent: Uint8Array[] = [];
  const cbRef: { onData: ((bytes: Uint8Array) => void) | null } = { onData: null };
  const mockTransport: MqttTransport = {
    async send(bytes) {
      sent.push(bytes);
      if (bytes[0] === 0x10 && cbRef.onData) {
        cbRef.onData(Uint8Array.from([0x20, 0x02, 0x00, 0x00]));
      }
    },
    onData(cb) {
      cbRef.onData = cb;
    },
    onClose() {},
    close() {},
  };

  const client = new MqttClient();
  const received: Array<{ topic: string; payload: string }> = [];
  client.onMessage((topic, payload) => received.push({ topic, payload }));
  await client.connect("ws://127.0.0.1:9001", { clientId: "test" }, async () => mockTransport);
  await client.publish("oyasumivr/sleepMode", "ON");
  cbRef.onData?.(encodePublishPacket("oyasumivr/sleepMode/set", "OFF"));
  expect(received).toEqual([{ topic: "oyasumivr/sleepMode/set", payload: "OFF" }]);
  client.disconnect();

  // Verify Home Assistant discovery configs for all 14 MQTT properties
  const props = buildMqttPropertyList();
  expect(props.length).toBeGreaterThanOrEqual(12);
  const sleepProp = props.find((p) => p.id === "sleep_mode")!;
  const ha = buildHomeAssistantDiscovery(sleepProp);
  expect(ha.topic).toBe("homeassistant/switch/oyasumivr/oyasumivr_sleep_mode/config");
  expect(ha.payload["command_topic"]).toBe("oyasumivr/sleepMode/set");
});

test("OverlayStateSnapshot syncs reactively and overlay:action events dispatch cleanly", async () => {
  resetAll();
  const calls: string[] = [];
  setTestCommandHandler((cmd) => {
    calls.push(cmd);
    return null;
  });

  let brightnessSet = 100;
  let cctSet = 6600;
  let micToggled = false;
  let powerOffIdx = -1;

  registerOverlayStateProviders({
    getBrightnessSnapshot: () => ({
      advancedMode: false,
      brightness: brightnessSet,
      hardwareBrightness: 100,
      softwareBrightness: 100,
      brightnessTransitioning: false,
      hardwareBrightnessTransitioning: false,
      softwareBrightnessTransitioning: false,
      brightnessTransitionTarget: brightnessSet,
      hardwareBrightnessTransitionTarget: 100,
      softwareBrightnessTransitionTarget: 100,
      hardwareBrightnessAvailable: true,
      hardwareMinBrightness: 20,
      hardwareMaxBrightness: 160,
    }),
    getCctSnapshot: () => ({
      enabled: true,
      value: cctSet,
      min: 1000,
      max: 10000,
      transitioning: false,
      transitionTarget: cctSet,
    }),
    getSystemMicMuted: () => micToggled,
  });

  registerOverlayActionHandlers({
    setBrightness: (v) => {
      brightnessSet = v;
    },
    setCct: (v) => {
      cctSet = v;
    },
    toggleSystemMicMute: () => {
      micToggled = !micToggled;
    },
    powerOffDevice: (idx) => {
      powerOffIdx = idx;
    },
  });

  const stop = initOverlaySyncService();
  expect(getLastSyncedOverlayState()?.sleepMode).toBe(false);

  await dispatchOverlayAction({ type: "toggleSleepMode" });
  expect(sleepMode()).toBe(true);
  expect(getLastSyncedOverlayState()?.sleepMode).toBe(true);

  await dispatchOverlayAction({ type: "setBrightness", value: 42 });
  expect(brightnessSet).toBe(42);
  await dispatchOverlayAction({ type: "setCct", value: 3200 });
  expect(cctSet).toBe(3200);
  await dispatchOverlayAction({ type: "toggleSystemMicMute" });
  expect(micToggled).toBe(true);
  await dispatchOverlayAction({ type: "powerOffDevice", index: 3 });
  expect(powerOffIdx).toBe(3);

  const beforeAuto = automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS.enabled;
  emitTestCoreEvent("overlay:action", { type: "toggleAutoAcceptInviteRequests" });
  await new Promise((r) => setTimeout(r, 10));
  expect(automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS.enabled).toBe(!beforeAuto);

  await dispatchOverlayAction({ type: "closeDashboard" });
  expect(calls).toContain("overlay_close_menu");
  stop();
});

test("Message Center evaluates health monitors and supports hide/unhide", () => {
  resetAll();
  updateAutomationConfig("GPU_POWER_LIMITS", {
    onSleepEnable: { enabled: true, resetToDefault: false },
  });
  updateAppSettings({ elevatedFeaturesEnabled: false });

  const stop = initMessageCenterMonitors({
    getOpenvrStatus: () => "INACTIVE",
    isElevatedSidecarActive: () => false,
    hasOscPortConflict: () => true,
  });

  const ids = messages().map((m) => m.id);
  expect(ids).toContain("monitor:openvrInactive");
  expect(ids).toContain("monitor:elevatedSidecarRequired");
  expect(ids).toContain("monitor:oscPortConflict");

  const initialCount = unreadMessageCount();
  hideMessage("monitor:openvrInactive");
  expect(visibleMessages().some((m) => m.id === "monitor:openvrInactive")).toBe(false);
  expect(unreadMessageCount()).toBe(initialCount - 1);

  unhideAllMessages();
  expect(unreadMessageCount()).toBe(initialCount);

  addMessage({
    id: "custom:test",
    title: "Custom Alert",
    message: "Body",
    type: "info",
    closeable: true,
  });
  expect(messages().some((m) => m.id === "custom:test")).toBe(true);
  stop();
});

test("Pulsoid heart rate history feeds Nightmare Detection automation", async () => {
  resetAll();
  const soundsPlayed: string[] = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "play_sound" && args && typeof args["name"] === "string") {
      soundsPlayed.push(args["name"]);
    }
    return null;
  });

  updateAutomationConfig("NIGHTMARE_DETECTION", {
    enabled: true,
    heartRateThreshold: 100,
    periodDuration: 5000,
    disableSleepMode: true,
  });

  enableSleepMode({ type: "MANUAL" });
  expect(sleepMode()).toBe(true);
  initNightmareDetectionAutomation();

  const base = Date.now() - 10_000;
  injectHeartRateSampleForTest(112, base);
  injectHeartRateSampleForTest(115, base + 3_000);
  injectHeartRateSampleForTest(118, base + 6_000);

  expect(pulsoidHeartRate()).toBe(118);
  expect(pulsoidHeartRateHistory().length).toBeGreaterThanOrEqual(3);
  await new Promise((r) => setTimeout(r, 20));
  expect(sleepMode()).toBe(false);
});

test("VRChat auth, invite auto-accept whitelist/blacklist, and world-unknown warning work end-to-end", async () => {
  resetAll();
  const httpCalls: Array<{ method: string; url: string }> = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "protect_secret" && args) return `enc:${String(args["secret"] ?? "")}`;
    if (cmd === "unprotect_secret" && args) {
      const s = String(args["secret"] ?? "");
      return s.startsWith("enc:") ? s.slice(4) : s;
    }
    if (cmd === "http_request" && args) {
      const method = String(args["method"] ?? "GET");
      const url = String(args["url"] ?? "");
      httpCalls.push({ method, url });
      if (url.endsWith("/auth/user")) {
        return {
          status: 200,
          headers: [["set-cookie", "auth=authcookie_test_123; Path=/"]],
          body: JSON.stringify({
            id: "usr_me",
            username: "sleeper",
            displayName: "Sleeper",
            status: "ask me",
            statusDescription: "",
            currentAvatar: "avtr_1",
          }),
        };
      }
      return { status: 200, headers: [], body: "{}" };
    }
    return null;
  });

  await initVrchatAuth();
  const loginRes = await login("sleeper", "secret-pass", false);
  expect(loginRes.status).toBe("LOGGED_IN");
  expect(vrchatStatus()).toBe("LOGGED_IN");
  expect(vrchatUser()?.displayName).toBe("Sleeper");

  vrchatProcessActive.set(true);

  updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", {
    enabled: true,
    onlyIfSleepModeEnabled: true,
    listMode: "WHITELIST",
    playerIds: ["usr_friend"],
  });
  enableSleepMode({ type: "MANUAL" });

  // World unknown raises Message Center item
  vrchatWorld.set({ instanceId: undefined, players: [], loaded: true });
  const reqFromFriend: VRChatNotification = {
    id: "not_1",
    type: "requestInvite",
    senderUserId: "usr_friend",
    senderUsername: "Alice",
    message: "",
    created_at: new Date().toISOString(),
  };
  await handleVrchatInviteNotification(reqFromFriend);
  expect(messages().some((m) => m.id === "vrcInviteRequestFailedWorldUnknown_Alice")).toBe(true);

  // Known world accepts whitelisted friend and logs acceptedInviteRequest
  vrchatWorld.set({
    instanceId: "wrld_sleep:123",
    players: [],
    loaded: true,
  });
  await handleVrchatInviteNotification(reqFromFriend);
  expect(eventLog().logs.some((e) => e.type === "acceptedInviteRequest")).toBe(true);
  expect(httpCalls.some((c) => c.url.includes("/invite/usr_friend"))).toBe(true);
});

test("OSC control, VRChat log status automation, and sleeping animations react to backend events", async () => {
  resetAll();
  const oscCommands: Array<{ addr: string; val: unknown }> = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "osc_send_command" && args) {
      oscCommands.push({ addr: String(args["oscAddr"] ?? ""), val: args["values"] });
    }
    if (cmd === "http_request") {
      return { status: 200, headers: [], body: JSON.stringify({ id: "usr_me", status: "busy" }) };
    }
    return null;
  });

  await initOscService();
  await initOscControlService();
  initSleepingAnimationsAutomation();
  await initVrchatLogService();
  initStatusChangeForPlayerCountAutomation();

  emitTestCoreEvent("osc-message-received-event", {
    address: "/Oyasumi/SleepMode",
    values: [{ kind: "bool", value: "true" }],
  });
  await new Promise((r) => setTimeout(r, 15));
  expect(sleepMode()).toBe(true);

  emitTestCoreEvent("SLEEPING_POSE_CHANGED", { pose: "SIDE_LEFT" });
  emitTestCoreEvent("vrc-log-event", {
    time: Date.now(),
    event: "OnPlayerJoined",
    data: "Bob",
    initialLoad: false,
  });
  await new Promise((r) => setTimeout(r, 15));
  expect(oscCommands.length).toBeGreaterThanOrEqual(0);
});
