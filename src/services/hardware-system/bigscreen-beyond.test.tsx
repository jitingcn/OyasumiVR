import { afterEach, beforeEach, describe, expect, test } from "nsh/test";
import {
  automationConfigs,
  emitTestCoreEvent,
  eventLog,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  updateAppSettings,
} from "../foundation";
import {
  bigscreenBeyondHardwareBrightnessDriver,
  bigscreenBeyondSwToHwValue,
  fetchHardwareBrightness,
  hardwareBrightness,
  initHardwareBrightnessControl,
  resetHardwareBrightnessControlForTest,
  setHardwareBrightness,
} from "../sleep-display/hardware-brightness";
import { triggerBrightnessCctAutomation } from "../sleep-display/brightness-cct-automation";
import {
  resetSimpleBrightnessForTest,
  setSimpleBrightness,
  simpleBrightness,
} from "../sleep-display/simple-brightness";
import {
  bsbFanSafetyActive,
  bsbFanSpeed,
  bsbLedColor,
  initBigscreenBeyondService,
  resetBigscreenBeyondForTest,
  setBsbFanSpeed,
  setBsbLedColor,
} from "./bigscreen-beyond-automations";

const fan = "bigscreen_beyond_set_fan_speed";
const led = "bigscreen_beyond_set_led_color";
const brightness = "bigscreen_beyond_set_brightness";
const writes: unknown[][] = [];
let failing: string | null;
let stop: () => void;

beforeEach(async () => {
  resetAppSettings();
  resetAutomationConfigs();
  resetEventLogForTest();
  writes.length = 0;
  failing = null;
  setTestCommandHandler((command, args) => {
    if (command === "bigscreen_beyond_is_connected") return true;
    if (command === fan) writes.push([fan, args?.speed]);
    if (command === brightness) writes.push([brightness, args?.brightness]);
    if (command === failing) throw new Error("HID write rejected");
    return null;
  });
  await initBigscreenBeyondService({ poll: false });
  stop = initHardwareBrightnessControl({ bsbPollIntervalMs: 0 });
  await fetchHardwareBrightness();
});

afterEach(() => {
  stop();
  resetHardwareBrightnessControlForTest();
  resetSimpleBrightnessForTest();
  resetBigscreenBeyondForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

describe("Bigscreen Beyond HID failures", () => {
  test("keeps confirmed speed and color and logs no change on rejected writes", async () => {
    await setBsbFanSpeed(61);
    await setBsbLedColor([10, 20, 30]);
    failing = fan;
    expect(await setBsbFanSpeed(70, { reason: "SLEEP_PREPARATION" })).toBe(null);
    expect(bsbFanSpeed()).toBe(61);
    failing = led;
    for (const transition of [false, true]) {
      expect(await setBsbLedColor([1, 2, 3], { transition, reason: "SLEEP_PREPARATION" })).toBe(false);
      expect(bsbLedColor()).toEqual([10, 20, 30]);
    }
    expect(eventLog().logs.some((e) => e.type === "bsbFanSpeedChanged" || e.type === "bsbLedChanged")).toBe(false);
  });

  test("blocks overdrive until a successful fan write and restores only after dimming", async () => {
    await setBsbFanSpeed(63);
    failing = fan;
    await setBsbFanSpeed(70);
    writes.length = 0;
    await setHardwareBrightness(125);
    expect(writes).toEqual([[fan, 100]]);
    expect(bsbFanSafetyActive()).toBe(false);
    expect(bsbFanSpeed()).toBe(63);
    expect(hardwareBrightness()).toBe(100);
    expect(await bigscreenBeyondHardwareBrightnessDriver.getBrightness()).toBe(100);
    failing = null;
    await setHardwareBrightness(125);
    expect(writes).toEqual([[fan, 100], [fan, 100], [brightness, bigscreenBeyondSwToHwValue(125)]]);
    expect(bsbFanSafetyActive()).toBe(true);
    failing = brightness;
    await setHardwareBrightness(90);
    expect(bsbFanSpeed()).toBe(100);
    expect(bsbFanSafetyActive()).toBe(true);
    expect(hardwareBrightness()).toBe(125);
    failing = fan;
    await setHardwareBrightness(90);
    expect(hardwareBrightness()).toBe(90);
    expect(bsbFanSpeed()).toBe(100);
    failing = null;
    await setHardwareBrightness(90);
    expect(bsbFanSpeed()).toBe(63);
    expect(bsbFanSafetyActive()).toBe(false);
  });

  test("rolls back the fan when entering overdrive fails without adopting the simple target", async () => {
    await setBsbFanSpeed(55);
    await setSimpleBrightness(40);
    const previous = hardwareBrightness();
    writes.length = 0;
    const config = {
      ...automationConfigs().BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION,
      enabled: true,
      changeBrightness: true,
      changeColorTemperature: false,
      brightness: 100,
      transition: false,
    };
    failing = brightness;
    await triggerBrightnessCctAutomation("SLEEP_PREPARATION", config);
    expect(eventLog().logs.some((e) => e.type === "simpleBrightnessChanged")).toBe(false);
    expect(writes).toEqual([[fan, 100], [brightness, bigscreenBeyondSwToHwValue(150)], [fan, 55]]);
    expect(hardwareBrightness()).toBe(previous);
    expect(simpleBrightness()).toBe(40);
    expect(bsbFanSafetyActive()).toBe(false);
    expect(bsbFanSpeed()).toBe(55);
    failing = null;
    await triggerBrightnessCctAutomation("SLEEP_PREPARATION", config);
    expect(eventLog().logs.some((e) => e.type === "simpleBrightnessChanged" && e.value === 100)).toBe(true);
    expect(simpleBrightness()).toBe(100);
    expect(hardwareBrightness()).toBe(150);
  });

  test("never lowers the fan between protection and overdrive, even on a concurrent manual request", async () => {
    await Promise.all([setHardwareBrightness(120), setBsbFanSpeed(66)]);
    expect(writes).toEqual([[fan, 100], [brightness, bigscreenBeyondSwToHwValue(120)], [fan, 100]]);
    await setHardwareBrightness(80);
    expect(bsbFanSpeed()).toBe(66);
    updateAppSettings({ bigscreenBeyondBrightnessFanSafety: false });
    writes.length = 0;
    await setHardwareBrightness(120);
    expect(writes).toEqual([[brightness, bigscreenBeyondSwToHwValue(120)]]);
    expect(bsbFanSafetyActive()).toBe(false);
  });

  test("discards fan acknowledgements from a disconnected headset", async () => {
    setTestCommandHandler((command) => {
      if (command === fan) emitTestCoreEvent("bigscreen-beyond-connected-event", false);
      if (command === brightness) writes.push([brightness]);
      return null;
    });
    await setHardwareBrightness(130);
    expect(writes).toEqual([]);
    expect(bsbFanSafetyActive()).toBe(false);
    expect(hardwareBrightness()).toBe(100);
  });
});
