import { afterEach, expect, test } from "nsh/test";
import { sleep } from "../../utils/promise-utils";
import {
  enableSleepMode,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  sleepMode,
  updateAutomationConfig,
} from "../foundation";
import {
  initNightmareDetectionAutomation,
  lastNightmareDetectedAt,
  resetNightmareDetectionForTest,
} from "./nightmare-detection-automation";
import { injectHeartRateSampleForTest, resetPulsoidForTest } from "./pulsoid";

afterEach(() => {
  resetNightmareDetectionForTest();
  resetPulsoidForTest();
  resetSleepModeForTest();
  resetAutomationConfigs();
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("nightmare detection needs a full elevated period after a stale Pulsoid gap", async () => {
  setTestCommandHandler(() => null);
  updateAutomationConfig("NIGHTMARE_DETECTION", {
    enabled: true,
    heartRateThreshold: 100,
    periodDuration: 12_000,
    disableSleepMode: true,
  });
  enableSleepMode({ type: "MANUAL" });
  initNightmareDetectionAutomation();
  const resumed = Date.now() - 12_000;
  injectHeartRateSampleForTest(110, resumed - 70_000);
  injectHeartRateSampleForTest(110, resumed);
  injectHeartRateSampleForTest(110, resumed + 6_000);
  injectHeartRateSampleForTest(110, resumed + 11_999);
  expect(lastNightmareDetectedAt()).toBe(null);
  expect(sleepMode()).toBe(true);
  injectHeartRateSampleForTest(110, resumed + 12_000);
  expect(lastNightmareDetectedAt()).toBe(resumed + 12_000);
  await sleep(0);
  expect(sleepMode()).toBe(false);
});
