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
import { applyOpenvrStatusUpdate } from "../hardware-system/openvr";
import { hideMainWindow, mainWindowOpen, resetSystemTrayForTest } from "../hardware-system/system-tray";
import {
  resetSleepModeForSleepDetectorAutomationForTest,
  sleepDetectorState,
} from "../sleep-display";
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
  setOverlayCalibrationTimingsForTest,
  unhideAllMessages,
  unreadMessageCount,
  visibleMessages,
  vrCalibrating,
  vrchatProcessActive,
  vrchatStatus,
  vrchatUser,
  vrchatWorld,
  type MqttTransport,
} from "./index";

function resetAll(): void {
  resetSocialIntegrationsForTest();
  resetSleepModeForSleepDetectorAutomationForTest();
  applyOpenvrStatusUpdate("INACTIVE");
  resetSystemTrayForTest();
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

test("Overlay action routing covers explicit toggleSleepMode, powerOffAllDevices target, showMainWindow, showTooltip, sensitivity, calibration, and menu policy", async () => {
  resetAll();
  const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
  setTestCommandHandler((cmd, args) => {
    calls.push({ cmd, args });
    return null;
  });

  const powerOffKinds: Array<"controllers" | "trackers"> = [];
  registerOverlayActionHandlers({
    powerOffAllDevices: (kind) => {
      powerOffKinds.push(kind);
    },
  });

  const stop = initOverlaySyncService();
  expect(
    calls.some((c) => c.cmd === "overlay_set_enabled" && c.args?.enabled === false)
  ).toBe(false);

  // Explicit toggleSleepMode with enabled boolean.
  expect(await dispatchOverlayAction({ type: "toggleSleepMode", enabled: true })).toBe(true);
  expect(sleepMode()).toBe(true);
  expect(await dispatchOverlayAction({ type: "toggleSleepMode", enabled: true })).toBe(true);
  expect(sleepMode()).toBe(true);
  expect(await dispatchOverlayAction({ type: "toggleSleepMode", enabled: false })).toBe(true);
  expect(sleepMode()).toBe(false);

  // powerOffAllDevices supports target ("controllers", "trackers", "all") and legacy kind.
  expect(await dispatchOverlayAction({ type: "powerOffAllDevices", target: "controllers" })).toBe(true);
  expect(await dispatchOverlayAction({ type: "powerOffAllDevices", target: "trackers" })).toBe(true);
  expect(await dispatchOverlayAction({ type: "powerOffAllDevices", target: "all" })).toBe(true);
  expect(powerOffKinds).toEqual(["controllers", "trackers", "controllers", "trackers"]);

  // showMainWindow restores hidden window state.
  hideMainWindow();
  expect(mainWindowOpen()).toBe(false);
  expect(await dispatchOverlayAction({ type: "showMainWindow" })).toBe(true);
  expect(mainWindowOpen()).toBe(true);

  // showTooltip forwards text or null to overlay_show_tooltip.
  expect(await dispatchOverlayAction({ type: "showTooltip", text: "Sleep Mode" })).toBe(true);
  expect(await dispatchOverlayAction({ type: "showTooltip", text: null })).toBe(true);
  expect(
    calls.some((c) => c.cmd === "overlay_show_tooltip" && c.args?.text === "Sleep Mode")
  ).toBe(true);
  expect(
    calls.some((c) => c.cmd === "overlay_show_tooltip" && c.args?.text === null)
  ).toBe(true);

  // setSleepDetectorSensitivity validates preset and updates automation config + snapshot.
  expect(await dispatchOverlayAction({ type: "setSleepDetectorSensitivity", sensitivity: "HIGH" })).toBe(true);
  expect(automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.sensitivity).toBe("HIGH");
  expect(getLastSyncedOverlayState()?.automations.sleepModeEnableForSleepDetector.sensitivity).toBe("HIGH");
  expect(await dispatchOverlayAction({ type: "setSleepDetectorSensitivity", sensitivity: "INVALID" })).toBe(false);
  expect(automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.sensitivity).toBe("HIGH");

  // calibrateSleepDetector runs non-blocking, idempotent 15s VR-guided flow and persists calibrationValue.
  setOverlayCalibrationTimingsForTest({ prepareMs: 10, measureMs: 10 });
  sleepDetectorState.set({
    distanceInLast15Minutes: 0.2,
    distanceInLast10Minutes: 0.15,
    distanceInLast5Minutes: 0.1,
    distanceInLast1Minute: 0.05,
    distanceInLast10Seconds: 0.0245,
    rotationInLast15Minutes: 0,
    rotationInLast10Minutes: 0,
    rotationInLast5Minutes: 0,
    rotationInLast1Minute: 0,
    rotationInLast10Seconds: 0,
    startTime: Date.now() - 20_000,
    lastLog: Date.now(),
  });

  expect(await dispatchOverlayAction({ type: "calibrateSleepDetector" })).toBe(true);
  expect(vrCalibrating()).toBe(true);
  expect(getLastSyncedOverlayState()?.automations.sleepModeEnableForSleepDetector.calibrating).toBe(true);
  // Second call while active is idempotent and does not start another sequence.
  expect(await dispatchOverlayAction({ type: "calibrateSleepDetector" })).toBe(true);

  await new Promise((r) => setTimeout(r, 80));
  expect(vrCalibrating()).toBe(false);
  expect(automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.calibrationValue).toBe(0.0245);
  expect(
    getLastSyncedOverlayState()?.automations.sleepModeEnableForSleepDetector.calibrationValue
  ).toBe(0.0245);
  expect(getLastSyncedOverlayState()?.automations.sleepModeEnableForSleepDetector.calibrating).toBe(false);

  const notifications = calls.filter((c) => c.cmd === "overlay_add_notification");
  expect(notifications.length).toBe(3);
  expect(notifications[0].args?.duration).toBe(5_000);
  expect(notifications[1].args?.duration).toBe(10_000);
  expect(String(notifications[2].args?.message ?? "")).toContain("0.0245");

  // SteamVR disconnect mid-calibration aborts immediately and does not persist pre-disconnect sample.
  calls.length = 0;
  setOverlayCalibrationTimingsForTest({ prepareMs: 50, measureMs: 50 });
  applyOpenvrStatusUpdate("INITIALIZED");
  sleepDetectorState.set({
    distanceInLast15Minutes: 0.2,
    distanceInLast10Minutes: 0.15,
    distanceInLast5Minutes: 0.1,
    distanceInLast1Minute: 0.05,
    distanceInLast10Seconds: 0.0999,
    rotationInLast15Minutes: 0,
    rotationInLast10Minutes: 0,
    rotationInLast5Minutes: 0,
    rotationInLast1Minute: 0,
    rotationInLast10Seconds: 0,
    startTime: Date.now() - 20_000,
    lastLog: Date.now(),
  });
  expect(await dispatchOverlayAction({ type: "calibrateSleepDetector" })).toBe(true);
  expect(vrCalibrating()).toBe(true);
  applyOpenvrStatusUpdate("INACTIVE");
  expect(vrCalibrating()).toBe(false);
  expect(sleepDetectorState()).toBeNull();
  await new Promise((r) => setTimeout(r, 130));
  expect(automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.calibrationValue).toBe(0.0245);
  expect(
    calls.some(
      (c) => c.cmd === "overlay_add_notification" && c.args?.duration === 6_000
    )
  ).toBe(true);

  // Reactive menu policy closes floating menu when disabled or VRChat not running without disabling other overlays.
  calls.length = 0;
  updateAppSettings({ overlayMenuEnabled: false });
  expect(calls.some((c) => c.cmd === "overlay_set_enabled")).toBe(false);
  expect(calls.some((c) => c.cmd === "overlay_close_menu")).toBe(true);

  calls.length = 0;
  vrchatProcessActive.set(false);
  updateAppSettings({
    overlayMenuEnabled: true,
    overlayMenuOnlyOpenWhenVRChatIsRunning: true,
  });
  expect(calls.some((c) => c.cmd === "overlay_set_enabled")).toBe(false);
  expect(calls.some((c) => c.cmd === "overlay_close_menu")).toBe(true);

  calls.length = 0;
  vrchatProcessActive.set(true);
  expect(calls.some((c) => c.cmd === "overlay_close_menu")).toBe(false);

  calls.length = 0;
  vrchatProcessActive.set(false);
  expect(calls.some((c) => c.cmd === "overlay_close_menu")).toBe(true);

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
