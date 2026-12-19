import { batch } from "nsh";
import { afterEach, expect, test } from "nsh/test";
import { sleep } from "../../../utils/promise-utils";
import {
  emitTestCoreEvent,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  sleepMode,
  updateAutomationConfig,
} from "../../foundation";
import {
  initSleepModeForSleepDetectorAutomation,
  resetSleepModeForSleepDetectorAutomationForTest,
  setSleepDetectorTimingsForTest,
  sleepCheckActive,
} from "./sleep-mode-for-sleep-detector";

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  resetSleepModeForSleepDetectorAutomationForTest();
  resetSleepModeForTest();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

for (const phase of ["sending", "countdown"]) {
  test(`Disabling and re-enabling sleep detection cancels a check during ${phase}`, async () => {
    const cleared: unknown[] = [];
    setTestCommandHandler((command, args) => {
      if (command === "overlay_add_notification") return { notificationId: "prompt" };
      if (command === "overlay_clear_notification") cleared.push(args?.notificationId);
      return null;
    });
    const detector = "SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR";
    stop = initSleepModeForSleepDetectorAutomation();
    setSleepDetectorTimingsForTest({ sleepCheckCountdownMs: 20 });
    updateAutomationConfig(detector, { enabled: true, sleepCheck: true, activationWindow: false });
    emitTestCoreEvent("sleep-detector-state-report-event", {
      startTime: 0, distanceInLast15Minutes: 0, distanceInLast10Seconds: 0,
    });
    if (phase === "countdown") {
      await sleep(0);
      updateAutomationConfig(detector, { sensitivity: "HIGH" });
      expect(sleepCheckActive()).toBe(true);
    }
    batch(() => {
      updateAutomationConfig(detector, { enabled: false });
      updateAutomationConfig(detector, { enabled: true });
    });
    expect(sleepCheckActive()).toBe(false);
    await sleep(30);
    expect(cleared).toEqual(["prompt"]);
    expect(sleepMode()).toBe(false);
  });
}
