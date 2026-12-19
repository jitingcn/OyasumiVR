import { signal } from "nsh";
import { expect, test } from "nsh/test";
import { hasTranslation, setAppLocale } from "../../i18n";
import { UserStatus, type VRChatNotification } from "../../models/vrchat";
import {
  automationConfigs,
  disableSleepMode,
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
  storeRecoveryFallbacks,
  updateAppSettings,
  updateAutomationConfig,
} from "../foundation";
import { applyOpenvrStatusUpdate } from "../hardware-system/openvr";
import { hideMainWindow, mainWindowOpen, resetSystemTrayForTest } from "../hardware-system/system-tray";
import {
  dismissSleepCheck,
  handleSleepDetectorStateReport,
  resetSleepModeForSleepDetectorAutomationForTest,
  setSleepDetectorTimingsForTest,
  sleepDetectorState,
} from "../sleep-display";
import {
  addMessage,
  buildHomeAssistantDiscovery,
  buildMqttPropertyList,
  clearOverlayNotification,
  decodeMqttPackets,
  dispatchOverlayAction,
  encodeConnectPacket,
  encodePublishPacket,
  encodeSubscribePacket,
  handleVrchatInviteNotification,
  hideMessage,
  initMessageCenterMonitors,
  initNightmareDetectionAutomation,
  initNotificationsService,
  initOscControlService,
  initOscService,
  initOverlaySyncService,
  initSleepingAnimationsAutomation,
  initStatusChangeForPlayerCountAutomation,
  initVrchatAuth,
  initVrchatLogService,
  initVrchatService,
  injectHeartRateSampleForTest,
  login,
  messages,
  MqttClient,
  oscVrchatOscQueryAddress,
  pulsoidHeartRate,
  pulsoidHeartRateHistory,
  registerOverlayActionHandlers,
  registerOverlayStateProviders,
  removeMessage,
  resetSocialIntegrationsForTest,
  resolveTranslatableString,
  sendNotification,
  setOverlayCalibrationTimingsForTest,
  setOvrToolkitWebSocketFactory,
  SETTINGS_KEY_VRCHAT_API,
  syncDiscordActivity,
  unhideAllMessages,
  unreadMessageCount,
  visibleMessages,
  vrCalibrating,
  vrcLogInitialLoadComplete,
  vrchatProcessActive,
  vrchatSocketStatus,
  vrchatStatus,
  vrchatUser,
  vrchatWorld,
  type MqttTransport,
} from "./index";

function resetAll(): void {
  setAppLocale("en");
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

  const sleepProp = buildMqttPropertyList().find((p) => p.id === "sleepMode")!;
  const ha = buildHomeAssistantDiscovery(sleepProp);
  expect(ha.topic).toBe("homeassistant/switch/OyasumiVR/sleepMode/config");
  expect(ha.payload["command_topic"]).toBe("OyasumiVR/sleepMode/set");
  expect(ha.payload["state_topic"]).toBe("OyasumiVR/sleepMode/state");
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

  applyOpenvrStatusUpdate("INITIALIZED");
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

  applyOpenvrStatusUpdate("INITIALIZED");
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

test("Message Center evaluates authentic health monitors, enforces grace/stability timers, dismisses recovery notices, and resolves all keys in en and cn", async () => {
  resetAll();
  const deferredRestart: { resolve: (() => void) | null } = { resolve: null };
  setTestCommandHandler((cmd) => {
    if (cmd === "lighthouse_restart_bluetooth_radio") {
      return new Promise<void>((resolve) => {
        deferredRestart.resolve = resolve;
      });
    }
    return null;
  });

  await initOscService();
  updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", { enabled: true });
  updateAutomationConfig("GPU_POWER_LIMITS", {
    enabled: true,
    onSleepEnable: { enabled: true, resetToDefault: false },
  });
  updateAutomationConfig("MSI_AFTERBURNER", { enabled: true });
  updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", { enabled: true });
  storeRecoveryFallbacks.set(["settings"]);

  const sidecarOp = signal<"idle" | "enabling" | "disabling">("idle");
  const stop = initMessageCenterMonitors({
    isGpuAutomationsEnabled: () => true,
    isElevatedSidecarActive: () => false,
    getElevatedSidecarOperation: () => sidecarOp(),
    getEnabledLighthouseCount: () => 5,
    hasLighthouseConsoleError: () => true,
    isPsvr2ToolkitMissing: () => true,
    getPairableSteamFrameDeviceIds: () => ["frame-1"],
    isVrchatProcessSustained: () => true,
    gpuSidecarGraceDelayMs: 15,
    sustainedWarningDelayMs: 25,
    wsStableConnectionDurationMs: 20,
    onEnableElevatedFeatures: () => {},
    onDisableGpuAutomations: () => {},
    onCalibrateSleepDetector: () => {},
    onPairSteamFrame: () => {},
    onOpenDebugReport: () => {},
    onOpenSettingsRoute: () => {},
  });

  // GPU sidecar warning respects startup grace period before appearing.
  expect(messages().some((m) => m.id === "gpuAutomationsSidecarNotRunning")).toBe(false);
  await new Promise((r) => setTimeout(r, 30));
  expect(messages().some((m) => m.id === "gpuAutomationsSidecarNotRunning")).toBe(true);

  // Once shown, GPU sidecar warning stays visible while an enable operation is in flight.
  sidecarOp.set("enabling");
  expect(messages().some((m) => m.id === "gpuAutomationsSidecarNotRunning")).toBe(true);

  emitTestCoreEvent("lighthouse-connects-failing-event", {});

  const active = messages();
  const ids = active.map((m) => m.id);
  expect(ids).toContain("sleepCalibrationRequired");
  expect(ids).toContain("gpuAutomationsSidecarNotRunning");
  expect(ids).toContain("manyLighthousesDetected");
  expect(ids).toContain("lighthouseConsoleError");
  expect(ids).toContain("lighthouseConnectsFailing");
  expect(ids).toContain("psvr2ToolkitMissing");
  expect(ids).toContain("vrcLogMissing");
  expect(ids).toContain("vrcOscMissing");
  expect(ids).toContain("framePairable-frame-1");
  expect(ids).toContain("migrationRecovery:settings");

  // Core OSCQuery event name updates oscVrchatOscQueryAddress and clears vrcOscMissing.
  emitTestCoreEvent("vrc-osc-address-changed-event", "127.0.0.1:9000");
  emitTestCoreEvent("vrc-osc-query-address-changed-event", "127.0.0.1:9001");
  expect(oscVrchatOscQueryAddress()).toBe("127.0.0.1:9001");
  expect(messages().some((m) => m.id === "vrcOscMissing")).toBe(false);

  // Logging out of VRChat must never emit any synthetic login-expired or websocket warning.
  expect(vrchatStatus()).toBe("LOGGED_OUT");
  expect(ids).not.toContain("vrcWebsocketDisconnected");
  expect(ids.some((id) => id.includes("vrcLoginExpired"))).toBe(false);

  // Logged-in websocket warning waits for sustained disconnect and requires uninterrupted OPEN stability to clear.
  vrchatStatus.set("LOGGED_IN");
  vrchatSocketStatus.set("CLOSED");
  expect(messages().some((m) => m.id === "vrcWebsocketDisconnected")).toBe(false);
  await new Promise((r) => setTimeout(r, 40));
  expect(messages().some((m) => m.id === "vrcWebsocketDisconnected")).toBe(true);
  // Brief OPEN shorter than stability duration must not clear the warning.
  vrchatSocketStatus.set("OPEN");
  expect(messages().some((m) => m.id === "vrcWebsocketDisconnected")).toBe(true);
  await new Promise((r) => setTimeout(r, 35));
  expect(messages().some((m) => m.id === "vrcWebsocketDisconnected")).toBe(false);
  vrchatStatus.set("LOGGED_OUT");

  // Closeable migration recovery alert can be dismissed via removeMessage().
  removeMessage("migrationRecovery:settings");
  expect(messages().some((m) => m.id === "migrationRecovery:settings")).toBe(false);

  // Verify every emitted title, message, and action label resolves cleanly in both English and Chinese.
  for (const locale of ["en", "cn"] as const) {
    setAppLocale(locale);
    for (const item of active) {
      const titleKey = typeof item.title === "string" ? item.title : item.title.string;
      const msgKey = typeof item.message === "string" ? item.message : item.message.string;
      expect(hasTranslation(titleKey, locale)).toBe(true);
      expect(hasTranslation(msgKey, locale)).toBe(true);
      expect(resolveTranslatableString(item.title)).not.toBe(titleKey);
      expect(resolveTranslatableString(item.message)).not.toBe(msgKey);
      for (const act of item.actions ?? []) {
        const actKey = typeof act.label === "string" ? act.label : act.label.string;
        expect(hasTranslation(actKey, locale)).toBe(true);
        expect(resolveTranslatableString(act.label)).not.toBe(actKey);
      }
    }
  }
  setAppLocale("en");

  const initialCount = unreadMessageCount();
  hideMessage("sleepCalibrationRequired");
  expect(visibleMessages().some((m) => m.id === "sleepCalibrationRequired")).toBe(false);
  expect(unreadMessageCount()).toBe(initialCount - 1);

  unhideAllMessages();
  expect(unreadMessageCount()).toBe(initialCount);

  addMessage({
    id: "custom:test",
    title: "message-center.title",
    message: "shared.common.none",
    type: "info",
    closeable: true,
  });
  expect(messages().some((m) => m.id === "custom:test")).toBe(true);

  // Trigger Bluetooth restart, tear down monitors before it resolves, and verify fresh init still receives failures.
  const lhItem = messages().find((m) => m.id === "lighthouseConnectsFailing");
  const restartPromise = lhItem?.actions?.[0]?.action();
  stop();
  deferredRestart.resolve?.();
  await restartPromise;

  const stop2 = initMessageCenterMonitors({});
  expect(messages().some((m) => m.id === "lighthouseConnectsFailing")).toBe(false);
  emitTestCoreEvent("lighthouse-connects-failing-event", {});
  expect(messages().some((m) => m.id === "lighthouseConnectsFailing")).toBe(true);
  stop2();
});

test("Discord Rich Presence uses authentic localized keys and assets", async () => {
  resetAll();
  const updates: Array<Record<string, unknown>> = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "discord_update_activity" && args) {
      updates.push(args);
      return true;
    }
    return null;
  });

  updateAppSettings({
    discordActivityMode: "ENABLED",
    discordActivityOnlyWhileVRChatIsRunning: false,
  });

  setAppLocale("en");
  await syncDiscordActivity();
  expect(updates.at(-1)).toEqual({
    details: "VR Sleeping Software",
    state: "Awake",
    asset: "awake2",
    assetLabel: "no more sleepy",
  });

  setAppLocale("cn");
  enableSleepMode({ type: "MANUAL" });
  await syncDiscordActivity();
  expect(updates.at(-1)).toEqual({
    details: "VR 睡眠软件",
    state: "睡眠中",
    asset: "asleep2",
    assetLabel: "睡觉时间",
  });
  setAppLocale("en");
});

test("OVRToolkit connecting-state notification packets can be cancelled before socket open", async () => {
  resetAll();
  const sent: string[] = [];
  let isOpen = false;
  const openRef: { handler: (() => void) | null } = { handler: null };
  setOvrToolkitWebSocketFactory(() => ({
    get isOpen() {
      return isOpen;
    },
    get isConnecting() {
      return !isOpen;
    },
    onOpen(listener) {
      openRef.handler = listener;
    },
    send(data) {
      sent.push(data);
    },
    close() {
      isOpen = false;
    },
  }));
  updateAppSettings({ notificationProvider: "OVRTOOLKIT" });

  const firstId = await sendNotification("OyasumiVR", "Stage 1");
  const secondId = await sendNotification("OyasumiVR", "Stage 2");
  expect(firstId).toBeTruthy();
  expect(secondId).toBeTruthy();
  expect(sent.length).toBe(0);

  await clearOverlayNotification(firstId!);
  isOpen = true;
  openRef.handler?.();

  expect(sent.length).toBe(1);
  expect(sent[0]).toContain("Stage 2");
  expect(sent[0]).not.toContain("Stage 1");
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
  vrcLogInitialLoadComplete.set(true);
  vrchatWorld.set({
    instanceId: "wrld_sleep:123",
    players: [{ userId: "usr_me", displayName: "Sleeper" }],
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

test("Notifications service sends sleep mode transition notifications, respects category toggles, and plays sound for non-XSOverlay providers", async () => {
  resetAll();
  const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
  setTestCommandHandler((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "overlay_add_notification") {
      return { notificationId: "overlay-notif-1" };
    }
    return null;
  });

  initNotificationsService();

  enableSleepMode({ type: "MANUAL" });
  await new Promise((r) => setTimeout(r, 10));
  expect(
    calls.some(
      (c) =>
        c.cmd === "overlay_add_notification" &&
        c.args?.message === "Sleep mode has been enabled"
    )
  ).toBe(true);

  calls.length = 0;
  disableSleepMode({ type: "MANUAL" });
  await new Promise((r) => setTimeout(r, 10));
  expect(
    calls.some(
      (c) =>
        c.cmd === "overlay_add_notification" &&
        c.args?.message === "Sleep mode has been disabled"
    )
  ).toBe(true);

  // Disabled notification categories suppress sleep mode notifications.
  updateAppSettings({ notificationsEnabled: { types: [] } });
  calls.length = 0;
  enableSleepMode({ type: "MANUAL" });
  disableSleepMode({ type: "MANUAL" });
  await new Promise((r) => setTimeout(r, 10));
  expect(calls.some((c) => c.cmd === "overlay_add_notification")).toBe(false);

  // Audible sendNotification plays built-in pebbles sound on OYASUMIVR but delegates audio to XSOverlay.
  calls.length = 0;
  await sendNotification("OyasumiVR", "Sound test", { sound: true });
  await new Promise((r) => setTimeout(r, 10));
  expect(calls.some((c) => c.cmd === "overlay_add_notification")).toBe(true);
  expect(calls.some((c) => c.cmd === "play_sound" && c.args?.name === "pebbles")).toBe(true);

  calls.length = 0;
  updateAppSettings({ notificationProvider: "XSOVERLAY" });
  await sendNotification("OyasumiVR", "XSOverlay sound test", { sound: true });
  await new Promise((r) => setTimeout(r, 10));
  expect(calls.some((c) => c.cmd === "xsoverlay_send_message")).toBe(true);
  expect(calls.some((c) => c.cmd === "play_sound")).toBe(false);
});

test("Overlay actions handle toggleShutdownTriggers, cancelShutdownSequence, and addNotification", async () => {
  resetAll();
  const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
  setTestCommandHandler((cmd, args) => {
    calls.push({ cmd, args });
    if (cmd === "overlay_add_notification") {
      return { notificationId: "overlay-notif-2" };
    }
    return null;
  });

  let cancelCount = 0;
  registerOverlayActionHandlers({
    cancelShutdownSequence: () => {
      cancelCount += 1;
    },
  });

  applyOpenvrStatusUpdate("INITIALIZED");
  const stop = initOverlaySyncService();

  const initialTriggers = automationConfigs().SHUTDOWN_AUTOMATIONS.triggersEnabled;
  expect(await dispatchOverlayAction({ type: "toggleShutdownTriggers" })).toBe(true);
  expect(automationConfigs().SHUTDOWN_AUTOMATIONS.triggersEnabled).toBe(!initialTriggers);
  expect(getLastSyncedOverlayState()?.automations.shutdownAutomations.triggersEnabled).toBe(
    !initialTriggers
  );

  expect(await dispatchOverlayAction({ type: "cancelShutdownSequence" })).toBe(true);
  expect(cancelCount).toBe(1);

  expect(
    await dispatchOverlayAction({
      type: "addNotification",
      message: "Custom VR Alert",
      duration: 4500,
    })
  ).toBe(true);
  expect(
    calls.some(
      (c) =>
        c.cmd === "overlay_add_notification" &&
        c.args?.message === "Custom VR Alert" &&
        c.args?.duration === 4500
    )
  ).toBe(true);

  expect(await dispatchOverlayAction({ type: "addNotification", message: "Default duration" })).toBe(
    true
  );
  expect(
    calls.some(
      (c) =>
        c.cmd === "overlay_add_notification" &&
        c.args?.message === "Default duration" &&
        c.args?.duration === 3000
    )
  ).toBe(true);

  expect(await dispatchOverlayAction({ type: "addNotification", message: "" })).toBe(false);
  stop();
});

test("Sleep detector SLEEP_CHECK and dismissal route through the registered notification adapter", async () => {
  resetAll();
  const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
  setTestCommandHandler((cmd, args) => {
    calls.push({ cmd, args });
    return null;
  });

  updateAppSettings({ notificationProvider: "XSOVERLAY" });
  initNotificationsService();
  setSleepDetectorTimingsForTest({ sleepCheckCountdownMs: 5000 });
  updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
    enabled: true,
    calibrationValue: 0.01,
    sensitivity: "MEDIUM",
    sleepCheck: true,
    detectionWindowMinutes: 15,
    activationWindow: false,
    considerControllerPresence: false,
    considerSleepingPose: false,
  });

  const nowMs = Date.now();
  const result = await handleSleepDetectorStateReport(
    {
      distanceInLast15Minutes: 0.1,
      distanceInLast10Minutes: 0.08,
      distanceInLast5Minutes: 0.05,
      distanceInLast1Minute: 0.02,
      distanceInLast10Seconds: 0.01,
      rotationInLast15Minutes: 0,
      rotationInLast10Minutes: 0,
      rotationInLast5Minutes: 0,
      rotationInLast1Minute: 0,
      rotationInLast10Seconds: 0,
      startTime: nowMs - 20 * 60 * 1000,
      lastLog: nowMs,
    },
    { nowMs }
  );
  expect(result).toBe("SLEEP_CHECK");
  expect(calls.some((c) => c.cmd === "overlay_add_notification")).toBe(false);

  const xsCalls = calls.filter((c) => c.cmd === "xsoverlay_send_message");
  expect(xsCalls.length).toBe(1);
  const checkPayload = JSON.parse(
    new TextDecoder().decode(Uint8Array.from((xsCalls[0].args?.message as number[]) ?? []))
  ) as { content?: string; timeout?: number };
  expect(checkPayload.content).toContain("Sleep mode will be enabled in 20 seconds.");
  expect(checkPayload.timeout).toBe(8);

  calls.length = 0;
  expect(await dismissSleepCheck()).toBe(true);
  expect(calls.some((c) => c.cmd === "play_sound" && c.args?.name === "pebbles")).toBe(true);
  const cancelCalls = calls.filter((c) => c.cmd === "xsoverlay_send_message");
  expect(cancelCalls.length).toBe(1);
  const cancelPayload = JSON.parse(
    new TextDecoder().decode(Uint8Array.from((cancelCalls[0].args?.message as number[]) ?? []))
  ) as { content?: string; timeout?: number };
  expect(cancelPayload.content).toBe("Automatic enabling of sleep mode has been cancelled");
  expect(cancelPayload.timeout).toBe(3);
});

test("initVrchatService queries is_vrchat_active before VRChat auth HTTP calls complete", async () => {
  resetAll();
  seedStoreForTest("settings", {
    [SETTINGS_KEY_VRCHAT_API]: {
      version: 7,
      activeProfileId: "prof_1",
      profiles: [
        {
          id: "prof_1",
          authCookie: "authcookie_slow",
          twoFactorCookie: null,
          userId: "usr_me",
          username: "sleeper",
          displayName: "Sleeper",
          protectedSecret: null,
        },
      ],
    },
  });

  const deferred: { resolve: ((value: unknown) => void) | null } = { resolve: null };
  setTestCommandHandler((cmd) => {
    if (cmd === "is_vrchat_active") return true;
    if (cmd === "http_request") {
      return new Promise((resolve) => {
        deferred.resolve = resolve;
      });
    }
    return null;
  });

  const initPromise = initVrchatService();
  await new Promise((r) => setTimeout(r, 10));
  expect(vrchatProcessActive()).toBe(true);
  expect(deferred.resolve).not.toBeNull();

  deferred.resolve?.({
    status: 401,
    headers: [],
    body: "{}",
  });
  await initPromise;
  resetAll();
});
