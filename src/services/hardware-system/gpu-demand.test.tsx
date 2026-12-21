import { afterEach, beforeEach, expect, test } from "nsh/test";
import { sleep } from "../../utils/promise-utils";
import {
  appSettings,
  disableSleepMode,
  emitTestCoreEvent,
  enableSleepMode,
  eventLog,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  triggerSleepPreparation,
  updateAppSettings,
  updateAutomationConfig,
} from "../foundation";
import {
  elevatedSidecarActive,
  elevatedSidecarFailure,
  enableElevatedFeatures,
  gpuAutomationsSidecarRequired,
  initElevatedSidecarService,
  resetElevatedSidecarForTest,
  retainGpuSidecar,
  rtssFrameLimiterRequired,
} from "./elevated-sidecar";
import {
  enableGpuAutomations,
  gpuDevices,
  initGpuAutomationsService,
  resetGpuAutomationsForTest,
  setMsiAfterburnerPath,
} from "./gpu-automations";
import { initNvmlService, nvmlDevices, refreshNvml, resetNvmlForTest } from "./nvml";
import {
  disableRtssFrameLimiter,
  initRtssFrameLimiterService,
  refreshRtssStatus,
  resetRtssFrameLimiterForTest,
  rtssChecking,
  rtssStatusInfo,
  startRtss,
} from "./rtss-frame-limiter";
import {
  initMessageCenterMonitors,
  messages,
  resetMessageCenterForTest,
} from "../social-integrations/message-center";

function reset() {
  resetMessageCenterForTest();
  resetRtssFrameLimiterForTest();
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

test("NVML GPU clock locking locks ceiling on sleep and resets to default on wake", async () => {
  const clockCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "elevated_features_enable") return { result: "ok" };
    if (command === "nvml_status") return "InitComplete";
    if (command === "nvml_get_devices") {
      return [
        {
          uuid: "gpu-4070tis",
          name: "NVIDIA GeForce RTX 4070 Ti SUPER",
          minPowerLimit: 100000,
          maxPowerLimit: 285000,
          defaultPowerLimit: 285000,
          powerLimit: 285000,
          minGraphicsClockMhz: 210,
          maxGraphicsClockMhz: 3105,
          currentGraphicsClockMhz: 2610,
          supportsClockLocking: true,
        },
      ];
    }
    if (
      command === "nvml_set_gpu_locked_clocks" ||
      command === "nvml_reset_gpu_locked_clocks"
    ) {
      clockCalls.push({ cmd: command, args });
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  enableGpuAutomations();
  updateAutomationConfig("GPU_POWER_LIMITS", { selectedDeviceId: "gpu-4070tis" });
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepEnable: { enabled: true, maxClockMhz: 450, resetToDefault: false },
    onSleepDisable: { enabled: true, resetToDefault: true },
  });

  await initElevatedSidecarService();
  await initNvmlService();
  initGpuAutomationsService();

  enableSleepMode();
  await sleep(0);
  expect(clockCalls).toEqual([
    {
      cmd: "nvml_set_gpu_locked_clocks",
      args: { uuid: "gpu-4070tis", minClockMhz: 210, maxClockMhz: 450 },
    },
  ]);
  expect(
    eventLog().logs.some(
      (e) =>
        e.type === "gpuClockLimitChanged" &&
        e.maxClockMhz === 450 &&
        e.resetToDefault === false &&
        e.reason === "SLEEP_MODE_ENABLED"
    )
  ).toBe(true);

  disableSleepMode();
  await sleep(0);
  expect(clockCalls[1]).toEqual({
    cmd: "nvml_reset_gpu_locked_clocks",
    args: { uuid: "gpu-4070tis" },
  });
  expect(
    eventLog().logs.some(
      (e) =>
        e.type === "gpuClockLimitChanged" &&
        e.resetToDefault === true &&
        e.reason === "SLEEP_MODE_DISABLED"
    )
  ).toBe(true);
});

test("RTSS frame limiter retains sidecar on demand and applies sleep preparation, sleep, and wake limits", async () => {
  const rtssCalls: Array<{ profile: unknown; limit: unknown }> = [];
  const sidecarEvents: string[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return false;
    if (command === "elevated_features_enable") {
      sidecarEvents.push("enable");
      return { result: "ok" };
    }
    if (command === "elevated_sidecar_release") {
      sidecarEvents.push("release");
      return true;
    }
    if (command === "rtss_set_frame_limit") {
      rtssCalls.push({ profile: args?.profile, limit: args?.framerateLimit });
      return null;
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  await initElevatedSidecarService();
  initRtssFrameLimiterService({ poll: false });
  expect(sidecarEvents).toEqual([]);

  updateAutomationConfig("RTSS_FRAME_LIMITER", {
    enabled: true,
    installPath: "",
    configs: [
      {
        profile: "VRChat.exe",
        appLabel: "VRChat",
        appId: 438100,
        onSleepPreparation: 30,
        onSleepEnable: 15,
        onSleepDisable: 0,
      },
    ],
  });
  await sleep(0);
  expect(sidecarEvents).toEqual(["enable"]);

  triggerSleepPreparation(0);
  await sleep(0);
  enableSleepMode();
  await sleep(0);
  disableSleepMode();
  await sleep(0);

  expect(rtssCalls).toEqual([
    { profile: "VRChat.exe", limit: 30 },
    { profile: "VRChat.exe", limit: 15 },
    { profile: "VRChat.exe", limit: 0 },
  ]);
  expect(rtssStatusInfo().status).toBe("Ready");
  expect(
    eventLog().logs.some(
      (e) =>
        e.type === "frameLimitChanged" &&
        e.appName === "VRChat" &&
        e.limit === "15 FPS" &&
        e.reason === "SLEEP_MODE_ENABLED"
    )
  ).toBe(true);
  expect(
    eventLog().logs.some(
      (e) =>
        e.type === "frameLimitChanged" &&
        e.appName === "VRChat" &&
        e.limit === "frame-limiter.selector.noLimit" &&
        e.reason === "SLEEP_MODE_DISABLED"
    )
  ).toBe(true);

  updateAutomationConfig("RTSS_FRAME_LIMITER", { enabled: false });
  await sleep(0);
  expect(sidecarEvents).toEqual(["enable", "release"]);
});

test("GPU clock locking never falls back to a different GPU when the selected GPU disappears", async () => {
  const clockCalls: string[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "elevated_features_enable") return { result: "ok" };
    if (command === "nvml_status") return "InitComplete";
    if (command === "nvml_get_devices") {
      return [
        {
          uuid: "gpu-B",
          name: "NVIDIA GeForce RTX 4060",
          minPowerLimit: 100000,
          maxPowerLimit: 150000,
          defaultPowerLimit: 115000,
          powerLimit: 115000,
          minGraphicsClockMhz: 210,
          maxGraphicsClockMhz: 2500,
          currentGraphicsClockMhz: 1800,
          supportsClockLocking: true,
        },
      ];
    }
    if (command === "nvml_set_gpu_locked_clocks" || command === "nvml_reset_gpu_locked_clocks") {
      clockCalls.push(`${command}:${String(args?.uuid)}`);
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  enableGpuAutomations();
  updateAutomationConfig("GPU_POWER_LIMITS", { selectedDeviceId: "gpu-A" });
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepEnable: { enabled: true, maxClockMhz: 450, resetToDefault: false },
    onSleepDisable: { enabled: false, resetToDefault: true },
  });

  await initElevatedSidecarService();
  await initNvmlService();
  initGpuAutomationsService();

  enableSleepMode();
  await sleep(0);
  expect(clockCalls).toEqual([]);
  expect(
    eventLog().logs.some(
      (e) =>
        e.type === "gpuClockLimitChanged" &&
        e.device === "" &&
        e.failure !== undefined
    )
  ).toBe(true);
});

test("GPU wake reset still runs by UUID even if re-enumeration omits clock bounds, and recovers after sidecar reconnect", async () => {
  const clockCalls: string[] = [];
  let omitClockBounds = false;
  let failResetOnce = false;
  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "elevated_features_enable") return { result: "ok" };
    if (command === "nvml_status") return "InitComplete";
    if (command === "nvml_get_devices") {
      return [
        {
          uuid: "gpu-A",
          name: "NVIDIA GeForce RTX 4070 Ti SUPER",
          minPowerLimit: 100000,
          maxPowerLimit: 285000,
          defaultPowerLimit: 285000,
          powerLimit: 285000,
          minGraphicsClockMhz: omitClockBounds ? 0 : 210,
          maxGraphicsClockMhz: omitClockBounds ? 0 : 3105,
          currentGraphicsClockMhz: 2610,
          supportsClockLocking: !omitClockBounds,
        },
      ];
    }
    if (command === "nvml_set_gpu_locked_clocks") {
      clockCalls.push(`set:${String(args?.uuid)}:${String(args?.maxClockMhz)}`);
      return null;
    }
    if (command === "nvml_reset_gpu_locked_clocks") {
      if (failResetOnce) {
        failResetOnce = false;
        throw new Error('"SidecarUnavailable"');
      }
      clockCalls.push(`reset:${String(args?.uuid)}`);
      return null;
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  enableGpuAutomations();
  updateAutomationConfig("GPU_POWER_LIMITS", { selectedDeviceId: "gpu-A" });
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepEnable: { enabled: true, maxClockMhz: 450, resetToDefault: false },
    onSleepDisable: { enabled: true, resetToDefault: true },
  });

  await initElevatedSidecarService();
  await initNvmlService();
  initGpuAutomationsService();

  enableSleepMode();
  await sleep(0);
  expect(clockCalls).toEqual(["set:gpu-A:450"]);

  // Drop clock bounds and force first wake reset to fail with SidecarUnavailable.
  omitClockBounds = true;
  failResetOnce = true;
  await refreshNvml();
  disableSleepMode();
  await sleep(0);
  expect(clockCalls).toEqual(["set:gpu-A:450"]);

  // Sidecar reconnect compensates once and clears pending recovery.
  emitTestCoreEvent("elevated-sidecar-stopped-event", null);
  emitTestCoreEvent("elevated-sidecar-started-event", 12345);
  await sleep(0);
  expect(clockCalls).toEqual(["set:gpu-A:450", "reset:gpu-A"]);
});

test("GPU clock Unsupported response marks the device unsupported in reactive state", async () => {
  setTestCommandHandler((command) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "elevated_features_enable") return { result: "ok" };
    if (command === "nvml_status") return "InitComplete";
    if (command === "nvml_get_devices") {
      return [
        {
          uuid: "gpu-pascal",
          name: "NVIDIA GeForce GTX 1080",
          minPowerLimit: 100000,
          maxPowerLimit: 200000,
          defaultPowerLimit: 180000,
          powerLimit: 180000,
          minGraphicsClockMhz: 210,
          maxGraphicsClockMhz: 1900,
          currentGraphicsClockMhz: 1600,
          supportsClockLocking: true,
        },
      ];
    }
    if (command === "nvml_set_gpu_locked_clocks") {
      throw new Error('"Unsupported"');
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  enableGpuAutomations();
  updateAutomationConfig("GPU_POWER_LIMITS", { selectedDeviceId: "gpu-pascal" });
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepEnable: { enabled: true, maxClockMhz: 450, resetToDefault: false },
  });

  await initElevatedSidecarService();
  await initNvmlService();
  initGpuAutomationsService();
  await refreshNvml();
  expect(gpuDevices()[0].supportsClockLocking).toBe(true);

  enableSleepMode();
  await sleep(0);
  expect(gpuDevices()[0].supportsClockLocking).toBe(false);
});

test("RTSS skips stale sleep transitions, stale sleep preparation, and recovers wake limit when RTSS comes back", async () => {
  const calls: Array<{ profile: unknown; limit: unknown }> = [];
  let resolvePrepEnable: (() => void) | null = null;
  let rtssRunning = true;

  setTestCommandHandler(async (command, args) => {
    if (command === "elevated_sidecar_started") return false;
    if (command === "elevated_features_enable") {
      if (resolvePrepEnable) {
        const wait = new Promise<void>((resolve) => {
          const prev = resolvePrepEnable;
          resolvePrepEnable = () => {
            prev?.();
            resolve();
          };
        });
        await wait;
      }
      return { result: "ok" };
    }
    if (command === "elevated_sidecar_release") return true;
    if (command === "rtss_status") {
      return {
        status: rtssRunning ? "Ready" : "NotRunning",
        resolvedPath: "C:\\Program Files (x86)\\RivaTuner Statistics Server\\RTSS.exe",
        running: rtssRunning,
      };
    }
    if (command === "rtss_set_frame_limit") {
      if (!rtssRunning) throw new Error('"NotRunning"');
      calls.push({ profile: args?.profile, limit: args?.framerateLimit });
      return null;
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  updateAutomationConfig("RTSS_FRAME_LIMITER", {
    enabled: true,
    installPath: "",
    configs: [
      {
        profile: "VRChat.exe",
        appLabel: "VRChat",
        appId: 438100,
        onSleepPreparation: 30,
        onSleepEnable: 15,
        onSleepDisable: 0,
      },
    ],
  });
  await initElevatedSidecarService({ autoEnable: false });
  initRtssFrameLimiterService({ poll: false });

  // 1) Pause elevation during SLEEP_PREPARATION, remove the profile, then resume -> must not write.
  let releaseGate!: () => void;
  resolvePrepEnable = () => {};
  const prepPromise = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });
  setTestCommandHandler(async (command, args) => {
    if (command === "elevated_sidecar_started") return false;
    if (command === "elevated_features_enable") {
      await prepPromise;
      return { result: "ok" };
    }
    if (command === "elevated_sidecar_release") return true;
    if (command === "rtss_status") {
      return {
        status: rtssRunning ? "Ready" : "NotRunning",
        resolvedPath: "C:\\Program Files (x86)\\RivaTuner Statistics Server\\RTSS.exe",
        running: rtssRunning,
      };
    }
    if (command === "rtss_set_frame_limit") {
      if (!rtssRunning) throw new Error('"NotRunning"');
      calls.push({ profile: args?.profile, limit: args?.framerateLimit });
      return null;
    }
    return null;
  });

  triggerSleepPreparation(0);
  updateAutomationConfig("RTSS_FRAME_LIMITER", { configs: [] });
  releaseGate();
  await sleep(0);
  expect(calls).toEqual([]);

  // 2) Restore config and trigger rapid sleep -> wake -> sleep -> only final sleep runs once.
  updateAutomationConfig("RTSS_FRAME_LIMITER", {
    enabled: true,
    configs: [
      {
        profile: "VRChat.exe",
        appLabel: "VRChat",
        appId: 438100,
        onSleepPreparation: null,
        onSleepEnable: 15,
        onSleepDisable: 0,
      },
    ],
  });
  enableSleepMode();
  disableSleepMode();
  enableSleepMode();
  await sleep(0);
  expect(calls).toEqual([{ profile: "VRChat.exe", limit: 15 }]);

  // 3) Wake while RTSS is NotRunning with auto-start disabled -> later RTSS Ready probe compensates once.
  updateAutomationConfig("RTSS_FRAME_LIMITER", { autoStartRtss: false });
  rtssRunning = false;
  disableSleepMode();
  await sleep(0);
  expect(calls).toEqual([{ profile: "VRChat.exe", limit: 15 }]);
  expect(rtssStatusInfo().status).toBe("NotRunning");

  rtssRunning = true;
  await refreshRtssStatus();
  await sleep(0);
  expect(calls).toEqual([
    { profile: "VRChat.exe", limit: 15 },
    { profile: "VRChat.exe", limit: 0 },
  ]);
});

test("RTSS silent polling avoids checking-state flicker and auto-starts RTSS once when NotRunning", async () => {
  let rtssRunning = false;
  let startCount = 0;
  const setCalls: Array<{ profile: unknown; limit: unknown }> = [];
  const checkingStates: boolean[] = [];

  setTestCommandHandler((command, args) => {
    if (command === "elevated_sidecar_started") return true;
    if (command === "elevated_features_enable") return { result: "ok" };
    if (command === "elevated_sidecar_release") return true;
    if (command === "rtss_status") {
      checkingStates.push(rtssChecking());
      return {
        status: rtssRunning ? "Ready" : "NotRunning",
        resolvedPath: "C:\\Program Files (x86)\\RivaTuner Statistics Server\\RTSS.exe",
        running: rtssRunning,
      };
    }
    if (command === "rtss_start") {
      startCount++;
      rtssRunning = true;
      return {
        status: "Ready",
        resolvedPath: "C:\\Program Files (x86)\\RivaTuner Statistics Server\\RTSS.exe",
        running: true,
      };
    }
    if (command === "rtss_get_frame_limit") return 0;
    if (command === "rtss_set_frame_limit") {
      if (!rtssRunning) throw new Error('"NotRunning"');
      setCalls.push({ profile: args?.profile, limit: args?.framerateLimit });
      return null;
    }
    return null;
  });

  updateAppSettings({ elevatedFeaturesEnabled: true });
  updateAutomationConfig("RTSS_FRAME_LIMITER", {
    enabled: true,
    installPath: "",
    autoStartRtss: true,
    configs: [
      {
        profile: "VRChat.exe",
        appLabel: "VRChat",
        appId: 438100,
        onSleepPreparation: null,
        onSleepEnable: 15,
        onSleepDisable: 0,
      },
    ],
  });
  await initElevatedSidecarService();
  initRtssFrameLimiterService({ poll: false });

  // Sleep automation auto-starts RTSS when NotRunning and retries set_frame_limit seamlessly.
  enableSleepMode();
  await sleep(0);
  expect(startCount).toBe(1);
  expect(setCalls).toEqual([{ profile: "VRChat.exe", limit: 15 }]);
  expect(rtssStatusInfo().status).toBe("Ready");

  // Silent background poll never toggles rtssChecking once status is known.
  checkingStates.length = 0;
  await refreshRtssStatus(undefined, { silent: true });
  expect(checkingStates).toEqual([false]);
  expect(rtssChecking()).toBe(false);

  // Explicit startRtss remains callable after user closes RTSS.
  rtssRunning = false;
  await refreshRtssStatus(undefined, { silent: true });
  expect(rtssStatusInfo().status).toBe("NotRunning");
  const started = await startRtss();
  expect(started.status).toBe("Ready");
  expect(startCount).toBe(2);
});

test("Message Center separates RTSS sidecar alerts from GPU automations and surfaces NVML errors for clock locking", async () => {
  updateAutomationConfig("RTSS_FRAME_LIMITER", {
    enabled: true,
    installPath: "",
    configs: [
      {
        profile: "VRChat.exe",
        appLabel: "VRChat",
        appId: 438100,
        onSleepEnable: 15,
        onSleepDisable: 0,
        onSleepPreparation: null,
      },
    ],
  });

  const stop = initMessageCenterMonitors({
    isGpuAutomationsEnabled: gpuAutomationsSidecarRequired,
    isRtssFrameLimiterEnabled: rtssFrameLimiterRequired,
    isElevatedSidecarActive: () => false,
    getNvmlStatus: () => "DriverNotLoaded",
    gpuSidecarGraceDelayMs: 0,
    onDisableRtssFrameLimiter: disableRtssFrameLimiter,
  });
  await sleep(10);

  const ids = messages().map((m) => m.id);
  expect(ids).toContain("rtssSidecarNotRunning");
  expect(ids).not.toContain("gpuAutomationsSidecarNotRunning");

  const rtssMsg = messages().find((m) => m.id === "rtssSidecarNotRunning");
  await rtssMsg?.actions?.[0]?.action();
  await sleep(0);
  expect(rtssFrameLimiterRequired()).toBe(false);
  expect(messages().some((m) => m.id === "rtssSidecarNotRunning")).toBe(false);
  stop();

  // Clock-locking-only NVML error surfaces gpuAutomationsNvmlError even when GPU_POWER_LIMITS steps are off.
  resetMessageCenterForTest();
  enableGpuAutomations();
  updateAutomationConfig("GPU_CLOCK_LIMITS", {
    enabled: true,
    onSleepEnable: { enabled: true, maxClockMhz: 450, resetToDefault: false },
  });
  const stopNvml = initMessageCenterMonitors({
    isGpuAutomationsEnabled: gpuAutomationsSidecarRequired,
    isRtssFrameLimiterEnabled: rtssFrameLimiterRequired,
    isElevatedSidecarActive: () => true,
    getNvmlStatus: () => "DriverNotLoaded",
    gpuSidecarGraceDelayMs: 0,
  });
  await sleep(10);
  expect(messages().some((m) => m.id === "gpuAutomationsNvmlError")).toBe(true);
  stopNvml();
});
