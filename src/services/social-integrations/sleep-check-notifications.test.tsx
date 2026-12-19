import { afterEach, expect, test } from "nsh/test";
import { sleep } from "../../utils/promise-utils";
import {
  emitTestCoreEvent,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  updateAppSettings,
  updateAutomationConfig,
} from "../foundation";
import {
  dismissSleepCheck,
  initSleepModeForSleepDetectorAutomation,
  resetSleepModeForSleepDetectorAutomationForTest,
} from "../sleep-display";
import { initNotificationsService, resetNotificationsForTest } from "./notifications";

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  resetNotificationsForTest();
  resetSleepModeForSleepDetectorAutomationForTest();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAutomationConfigs();
  resetAppSettings();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

for (const path of ["direct", "adapter"]) {
  test(`Only the sleep check prompt bypasses the overlay queue (${path})`, async () => {
    const messages: Record<string, unknown>[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "overlay_add_notification" && args) messages.push(args);
      return null;
    });
    updateAppSettings({ notificationProvider: "OYASUMIVR" });
    if (path === "adapter") initNotificationsService();
    stop = initSleepModeForSleepDetectorAutomation();
    updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
      enabled: true, sleepCheck: true, activationWindow: false,
    });
    emitTestCoreEvent("sleep-detector-state-report-event", {
      startTime: 0, distanceInLast15Minutes: 0, distanceInLast10Seconds: 0,
    });
    await sleep(0);
    expect(await dismissSleepCheck()).toBe(true);
    expect(messages.length).toBe(2);
    expect(messages[0]).toMatchObject({ duration: 8000, immediate: true });
    expect(messages[1].immediate === true).toBe(false);
  });
}
