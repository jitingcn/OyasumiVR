import { afterEach, expect, test } from "nsh/test";
import {
  emitTestCoreEvent,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  updateAutomationConfig,
} from "../foundation";
import {
  initAudioDeviceService,
  initSystemMicMuteAutomationService,
  openvrStatus,
  resetHardwareSystemForTest,
  systemMicVoiceActive,
  toggleSystemMicMute,
} from "./index";

const mic = {
  id: "usb",
  name: "Microphone",
  deviceType: "Capture",
  volume: 1,
  mute: false,
  default: true,
  defaultCommunications: true,
};

afterEach(() => {
  resetHardwareSystemForTest();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("speaking follows the selected source independently of mute and live level samples", async () => {
  const speech: unknown[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "get_audio_devices") return [mic];
    if (command === "overlay_set_mic_active") speech.push(args?.active);
    return null;
  });
  await initAudioDeviceService();
  openvrStatus.set("INITIALIZED");
  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
    overlayMuteIndicator: true,
    audioDevicePersistentId: "DEFAULT_CAPTURE",
    voiceActivationMode: "VRCHAT",
  });
  initSystemMicMuteAutomationService();
  const report = (mode: string, active: boolean) =>
    emitTestCoreEvent("microphone-activity-event", { mode, active });

  report("Hardware", true);
  emitTestCoreEvent("mic-level-event", { deviceId: mic.id, active: true, level: 1 });
  expect(systemMicVoiceActive()).toBe(false);
  report("VRChat", true);
  await toggleSystemMicMute();
  await toggleSystemMicMute();
  report("Hardware", false);
  expect(systemMicVoiceActive()).toBe(true);
  emitTestCoreEvent("vrchat-process-active-event", false);
  expect(systemMicVoiceActive()).toBe(false);
  report("VRChat", true);
  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", { voiceActivationMode: "HARDWARE" });
  expect(systemMicVoiceActive()).toBe(false);
  report("VRChat", true);
  report("Hardware", true);
  emitTestCoreEvent("audio-devices-updated-event", [{ ...mic, id: "replacement" }]);
  expect(systemMicVoiceActive()).toBe(false);
  report("Hardware", true);
  report("Hardware", false);
  expect(speech).toEqual([false, true, false, true, false, true, false, true, false]);
});

test("hardware detection needs a capture device and a running indicator, not raw reporting", async () => {
  let detecting: unknown;
  let reporting = false;
  setTestCommandHandler((command, args) => {
    if (command === "get_audio_devices") return [mic];
    if (command === "set_hardware_mic_activity_enabled") detecting = args?.enabled;
    if (command === "set_mic_level_reporting_enabled") reporting = args?.enabled === true;
    return null;
  });
  await initAudioDeviceService();
  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
    voiceActivationMode: "HARDWARE",
    audioDevicePersistentId: "DEFAULT_CAPTURE",
    overlayMuteIndicator: true,
  });
  initSystemMicMuteAutomationService();
  expect(detecting).toBe(false);
  openvrStatus.set("INITIALIZED");
  expect(detecting).toBe(true);
  expect(reporting).toBe(false);
  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", { overlayMuteIndicator: false });
  expect(detecting).toBe(false);
  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", { overlayMuteIndicator: true });
  expect(detecting).toBe(true);
  emitTestCoreEvent("audio-devices-updated-event", []);
  expect(detecting).toBe(false);
  emitTestCoreEvent("audio-devices-updated-event", [mic]);
  expect(detecting).toBe(true);
  openvrStatus.set("INACTIVE");
  expect(detecting).toBe(false);
});
