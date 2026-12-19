import { afterEach, beforeEach, expect, test } from "nsh/test";
import {
  disableSleepMode,
  enableSleepMode,
  eventLog,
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
import { resetElevatedSidecarForTest } from "./elevated-sidecar";
import { resetGpuAutomationsForTest, setMsiAfterburnerProfile } from "./gpu-automations";

function reset() {
  resetGpuAutomationsForTest();
  resetElevatedSidecarForTest();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetStoreCacheForTest();
  resetBridgeForTest();
}

beforeEach(reset);
afterEach(reset);

for (const change of ["wake", "new sleep", "disable", "profile", "path"]) {
  test(`Afterburner skips a stale sleep profile after ${change} during elevation`, async () => {
    const calls: string[] = [];
    setTestCommandHandler((command) => {
      if (command === "elevated_features_enable") {
        calls.push("enable");
        if (change === "wake" || change === "new sleep") disableSleepMode();
        if (change === "new sleep") enableSleepMode();
        if (change === "disable") updateAutomationConfig("MSI_AFTERBURNER", { enabled: false });
        if (change === "profile") updateAutomationConfig("MSI_AFTERBURNER", { onSleepEnableProfile: 3 });
        if (change === "path") {
          updateAutomationConfig("MSI_AFTERBURNER", { msiAfterburnerPath: "D:\\MSIAfterburner.exe" });
        }
        return { result: "ok" };
      }
      if (command === "msi_afterburner_set_profile") calls.push("apply");
      return true;
    });
    updateAppSettings({ elevatedFeaturesEnabled: true });
    updateAutomationConfig("MSI_AFTERBURNER", { enabled: true, onSleepEnableProfile: 2 });
    enableSleepMode();
    expect(await setMsiAfterburnerProfile(2, "SLEEP_MODE_ENABLED")).toBe(false);
    expect(calls).toEqual(["enable"]);
    expect(eventLog().logs.some((entry) => entry.type === "msiAfterburnerProfileSet")).toBe(false);
  });
}
