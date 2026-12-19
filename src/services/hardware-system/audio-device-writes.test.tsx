import { afterEach, beforeEach, expect, test } from "nsh/test";
import type { AudioDeviceDto } from "../../models";
import {
  dismissAllToasts,
  emitTestCoreEvent,
  resetBridgeForTest,
  setTestCommandHandler,
} from "../foundation";
import {
  audioDevices,
  initAudioDeviceService,
  onAudioDevicesChange,
  resetAudioDeviceForTest,
  setAudioDeviceMute,
  setAudioDeviceVolume,
} from "./audio-device";

const mic: AudioDeviceDto = {
  id: "mic",
  name: "Mic (USB Audio)",
  deviceType: "Capture",
  volume: 0.5,
  mute: false,
  default: true,
  defaultCommunications: true,
};

beforeEach(async () => {
  setTestCommandHandler((command) => command === "get_audio_devices" ? [mic] : null);
  await initAudioDeviceService();
});

afterEach(() => {
  resetAudioDeviceForTest();
  resetBridgeForTest();
  dismissAllToasts();
});

test("rejected endpoint writes never publish a mute or volume change", async () => {
  const published: AudioDeviceDto[] = [];
  onAudioDevicesChange((devices) => published.push(devices[0]));
  setTestCommandHandler(() => { throw new Error("DEVICE_NOT_FOUND"); });

  expect(await setAudioDeviceMute(mic.id, true)).toBe(null);
  expect(await setAudioDeviceVolume(mic.id, 0)).toBe(false);
  expect(audioDevices()[0].mute).toBe(false);
  expect(audioDevices()[0].volume).toBe(0.5);
  expect(published).toEqual([]);
});

test("rapid volume changes publish only accepted levels and keep the last success", async () => {
  const levels: number[] = [];
  onAudioDevicesChange((devices) => levels.push(devices[0].volume));
  setTestCommandHandler(async (_, args) => {
    if (args?.volume === 0.1) await Promise.resolve();
    if (args?.volume === 0.9) throw new Error("write rejected");
  });

  const first = setAudioDeviceVolume(mic.id, 0.1);
  const second = setAudioDeviceVolume(mic.id, 0.3);
  const last = setAudioDeviceVolume(mic.id, 0.9);
  await Promise.resolve();
  expect(audioDevices()[0].volume).toBe(0.5);
  expect(await Promise.all([first, second, last])).toEqual([true, true, false]);
  expect(levels).toEqual([0.1, 0.3]);
  expect(audioDevices()[0].volume).toBe(0.3);
});

test("consecutive toggles use the confirmed mute state and preserve endpoint notifications", async () => {
  const targets: unknown[] = [];
  setTestCommandHandler((_, args) => {
    targets.push(args?.mute);
    emitTestCoreEvent("audio-device-updated-event", { ...mic, volume: 0.8, mute: args?.mute });
  });
  await Promise.all([setAudioDeviceMute(mic.id, "toggle"), setAudioDeviceMute(mic.id, "toggle")]);
  expect(targets).toEqual([true, false]);
  expect(audioDevices()[0].mute).toBe(false);
  expect(audioDevices()[0].volume).toBe(0.8);
});
