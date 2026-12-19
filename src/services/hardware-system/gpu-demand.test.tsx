import { afterEach, beforeEach, expect, test } from "nsh/test";
import { sleep } from "../../utils/promise-utils";
import {
  appSettings,
  disableSleepMode,
  emitTestCoreEvent,
  enableSleepMode,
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
  elevatedSidecarActive,
  elevatedSidecarFailure,
  enableElevatedFeatures,
  initElevatedSidecarService,
  resetElevatedSidecarForTest,
  retainGpuSidecar,
} from "./elevated-sidecar";
import {
  enableGpuAutomations,
  initGpuAutomationsService,
  resetGpuAutomationsForTest,
  setMsiAfterburnerPath,
} from "./gpu-automations";
import { initNvmlService, nvmlDevices, refreshNvml, resetNvmlForTest } from "./nvml";

function reset() {
  resetGpuAutomationsForTest();
  resetNvmlForTest();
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

function recordGpuRequests() {
  const requests: string[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return false;
    if (command === "elevated_features_enable") {
      requests.push("enable");
      return { result: "ok" };
    }
    if (command === "elevated_sidecar_release") requests.push("release");
    if (command === "elevated_features_disable") requests.push("disable");
    if (command.startsWith("nvml_")) requests.push(command);
    if (command === "msi_afterburner_set_profile") requests.push(`profile:${args?.profile}`);
    return true;
  });
  updateAppSettings({ elevatedFeaturesEnabled: true });
  enableGpuAutomations();
  return requests;
}

test("permission and GPU opt-in alone do not start the sidecar, but an explicit test works", async () => {
  const requests = recordGpuRequests();
  await initElevatedSidecarService();
  await initNvmlService();
  expect(requests).toEqual([]);
  await enableElevatedFeatures();
  expect(requests).toEqual(["enable", "release"]);
  expect(elevatedSidecarActive()).toBe(false);
  expect(appSettings().elevatedFeaturesEnabled).toBe(true);
  expect(await setMsiAfterburnerPath("D:\\Tools\\MSIAfterburner.exe")).toBe("SUCCESS");
  await sleep(0);
  expect(requests).toEqual(["enable", "release", "enable", "profile:0", "release"]);
});

test("closing configuration releases only after the last configured automation is removed", async () => {
  const requests = recordGpuRequests();
  const close = retainGpuSidecar();
  await initElevatedSidecarService();
  await sleep(0);
  updateAutomationConfig("MSI_AFTERBURNER", { onSleepEnableProfile: 3 });
  close();
  await sleep(0);
  expect(requests).toEqual(["enable"]);
  updateAutomationConfig("MSI_AFTERBURNER", { onSleepEnableProfile: 0 });
  await sleep(0);
  expect(requests).toEqual(["enable", "release"]);
  expect(appSettings().elevatedFeaturesEnabled).toBe(true);
});

test("an in-flight GPU read keeps the helper alive after the configuration closes", async () => {
  const requests: string[] = [];
  const close = retainGpuSidecar();
  setTestCommandHandler(async (command) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "nvml_status") return "InitComplete";
    if (command === "nvml_get_devices") {
      close();
      await sleep(0);
      requests.push("devices");
      return [];
    }
    if (command === "elevated_sidecar_release") requests.push("release");
    return true;
  });
  updateAppSettings({ elevatedFeaturesEnabled: true });
  await initElevatedSidecarService();
  await initNvmlService();
  await refreshNvml();
  await sleep(0);
  expect(requests).toEqual(["devices", "release"]);
  expect(elevatedSidecarActive()).toBe(false);
});

test("wake-only Afterburner restores after a sidecar exit without probing NVML or launching twice", async () => {
  const requests = recordGpuRequests();
  updateAutomationConfig("MSI_AFTERBURNER", { onSleepDisableProfile: 3 });
  await initElevatedSidecarService();
  await initNvmlService();
  initGpuAutomationsService();
  await sleep(0);
  expect(requests).toEqual(["enable"]);
  enableSleepMode();
  emitTestCoreEvent("elevated-sidecar-stopped-event", null);
  disableSleepMode();
  await sleep(0);
  expect(requests).toEqual(["enable", "enable", "profile:3"]);
});

test("wake restores the default limit after reconnect even when no sleep limit was configured", async () => {
  const limits: unknown[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "elevated_features_enable") return { result: "ok" };
    if (command === "nvml_status") return "InitComplete";
    if (command === "nvml_get_devices") {
      return [{
        uuid: "gpu",
        name: "NVIDIA",
        minPowerLimit: 150000,
        maxPowerLimit: 350000,
        defaultPowerLimit: 300000,
        powerLimit: 200000,
      }];
    }
    if (command === "nvml_set_power_management_limit") limits.push(args?.powerLimit);
    return null;
  });
  updateAppSettings({ elevatedFeaturesEnabled: true });
  enableGpuAutomations();
  updateAutomationConfig("GPU_POWER_LIMITS", {
    onSleepDisable: { enabled: true, resetToDefault: true },
  });
  await initElevatedSidecarService();
  await initNvmlService();
  initGpuAutomationsService();
  enableSleepMode();
  emitTestCoreEvent("elevated-sidecar-stopped-event", null);
  disableSleepMode();
  await sleep(0);
  expect(limits).toEqual([300000]);
});

test("power refresh shares a device read and discards results from a disconnected sidecar", async () => {
  const close = retainGpuSidecar();
  let reads = 0;
  setTestCommandHandler(async (command) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "nvml_status") return "InitComplete";
    if (command !== "nvml_get_devices") return null;
    if (++reads === 1) {
      emitTestCoreEvent("elevated-sidecar-stopped-event", null);
      emitTestCoreEvent("elevated-sidecar-started-event", 10000);
      await refreshNvml();
      return [{ uuid: "old" }];
    }
    return [{ uuid: "current" }];
  });
  await initElevatedSidecarService();
  await initNvmlService();
  const first = refreshNvml();
  const second = refreshNvml();
  await Promise.all([first, second]);
  expect(reads).toBe(2);
  expect(nvmlDevices()[0].uuid).toBe("current");
  close();
  await sleep(0);
});

test("a failed administrative request does not grant permission or hide the failure", async () => {
  setTestCommandHandler(() => ({ result: "notSupported" }));
  expect((await enableElevatedFeatures()).result).toBe("notSupported");
  expect(elevatedSidecarActive()).toBe(false);
  expect(elevatedSidecarFailure()?.result.result).toBe("notSupported");
});
