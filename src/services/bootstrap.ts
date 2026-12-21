import { signal } from "nsh";
import type { OverlayDeviceSummary } from "../contracts/overlay-state";
import type { RouteId, RouteState } from "../contracts/routes";
import {
  appSettings,
  desktopModals,
  initAppSettings,
  initAutomationConfigs,
  initCore,
  initDeepLinkHandler,
  initEventLog,
  initSleepModeState,
  initStores,
  resetAppSettings,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetDeepLinkForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
} from "./foundation";
import {
  cancelShutdownSequence,
  canStartShutdownSequence,
  disableElevatedFeatures,
  disableGpuAutomations,
  disableRtssFrameLimiter,
  elevatedSidecarActive,
  elevatedSidecarFailure,
  elevatedSidecarOperation,
  enableElevatedFeatures,
  enabledLighthouseDevices,
  getSteamFramePairingForDevice,
  gpuAutomationsSidecarRequired,
  initDeviceManagerService,
  initHardwareSystemServices,
  initSteamFrameService,
  knownDevices,
  LIGHTHOUSE_CONSOLE_ERROR_STATUSES,
  lighthouseConsoleStatus,
  lighthouseDevices,
  msiAfterburnerStatus,
  nvmlStatus,
  observedDeviceIds,
  onQuitRequested,
  openvrDevices,
  openvrStatus,
  resetHardwareSystemForTest,
  rtssFrameLimiterRequired,
  runShutdownSequence,
  setLighthousesPowerState,
  setSystemMicMute,
  shutdownSequenceRunning,
  steamFrameConnectionStates,
  steamFrameIdentityOf,
  systemMicMuted,
  toggleSystemMicMute,
  turnOffDevices,
  turnOffOvrDeviceForUser,
} from "./hardware-system";
import {
  brightnessAdvancedMode,
  cctBounds,
  cctEnabled,
  cctTransitioning,
  cctTransitionTarget,
  cctValue,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  hardwareBrightnessTransitioning,
  hardwareBrightnessTransitionTarget,
  initSleepDisplayServices,
  resetSleepDisplayForTest,
  setAdvancedBrightnessMode,
  setCct,
  setHardwareBrightness,
  setSimpleBrightness,
  setSoftwareBrightness,
  simpleBrightness,
  simpleBrightnessTransitioning,
  simpleBrightnessTransitionTarget,
  softwareBrightness,
  softwareBrightnessTransitioning,
  softwareBrightnessTransitionTarget,
} from "./sleep-display";
import {
  initMessageCenterMonitors,
  initSocialIntegrationServices,
  registerMqttProviders,
  registerOverlayActionHandlers,
  registerOverlayStateProviders,
  resetSocialIntegrationsForTest,
  stopMqttService,
  stopVrchatService,
} from "./social-integrations";
import type { SurfaceUi } from "./surface-ui";

/** Active desktop route (`RouteId` + optional `deviceId`). */
export const activeRoute = signal<RouteState>({ id: "overview" });

/** True once initial store migration, core init, and reactive service subscriptions are active. */
export const servicesReady = signal(false);

let bootstrapPromise: Promise<void> | null = null;
let stopCallbacks: Array<() => void> = [];

/** Navigates the desktop shell to a typed `RouteId`. */
export function navigateTo(id: RouteId, deviceId?: string): void {
  activeRoute.set(deviceId ? { id, deviceId } : { id });
}

function navigateFromMessage(ui: SurfaceUi | undefined, id: RouteId, deviceId?: string) {
  const modals = ui?.modals ?? desktopModals;
  modals.closeModal("messageCenter");
  (ui?.navigate ?? navigateTo)(id, deviceId);
  return modals;
}

function mapOverlayDevice(d: ReturnType<typeof openvrDevices>[number]): OverlayDeviceSummary {
  return {
    index: d.index,
    manufacturerName: d.manufacturerName ?? "",
    modelNumber: d.modelNumber ?? "",
    serialNumber: d.serialNumber ?? "",
    hardwareRevision: d.hardwareRevision ?? "",
    dongleId: d.dongleId ?? "",
    battery: d.battery ?? 0,
    isTurningOff: Boolean(d.isTurningOff),
    canPowerOff: Boolean(d.canPowerOff),
    isCharging: Boolean(d.isCharging),
    providesBatteryStatus: Boolean(d.providesBatteryStatus),
  };
}

/** Idempotently initializes all OyasumiVR stores, Rust core, automations, and cross-service bridges. */
export async function bootstrapApp(): Promise<void> {
  if (bootstrapPromise) return bootstrapPromise;
  bootstrapPromise = (async () => {
    await initCore();
    await initStores();
    initAppSettings();
    initAutomationConfigs();
    initEventLog();
    initSleepModeState();

    stopCallbacks.push(initDeepLinkHandler());
    initDeviceManagerService();
    await initSteamFrameService();
    stopCallbacks.push(initSleepDisplayServices());
    await initHardwareSystemServices();

    registerOverlayStateProviders({
      getBrightnessSnapshot: () => {
        const [minHw, maxHw] = hardwareBrightnessBounds();
        return {
          advancedMode: brightnessAdvancedMode(),
          brightness: simpleBrightness(),
          hardwareBrightness: hardwareBrightness(),
          softwareBrightness: softwareBrightness(),
          brightnessTransitioning: simpleBrightnessTransitioning(),
          hardwareBrightnessTransitioning: hardwareBrightnessTransitioning(),
          softwareBrightnessTransitioning: softwareBrightnessTransitioning(),
          brightnessTransitionTarget: simpleBrightnessTransitionTarget() ?? simpleBrightness(),
          hardwareBrightnessTransitionTarget:
            hardwareBrightnessTransitionTarget() ?? hardwareBrightness(),
          softwareBrightnessTransitionTarget:
            softwareBrightnessTransitionTarget() ?? softwareBrightness(),
          hardwareBrightnessAvailable: hardwareBrightnessAvailable(),
          hardwareMinBrightness: minHw,
          hardwareMaxBrightness: maxHw,
        };
      },
      getCctSnapshot: () => {
        const [minK, maxK] = cctBounds();
        return {
          enabled: cctEnabled(),
          value: cctValue(),
          min: minK,
          max: maxK,
          transitioning: cctTransitioning(),
          transitionTarget: cctTransitionTarget() ?? cctValue(),
        };
      },
      getSystemMicMuted: () => Boolean(systemMicMuted()),
      getDeviceInfo: () => {
        const devices = openvrDevices();
        return {
          controllers: devices
            .filter((d) => d.class === "Controller")
            .map(mapOverlayDevice),
          trackers: devices
            .filter((d) => d.class === "GenericTracker")
            .map(mapOverlayDevice),
        };
      },
      isShutdownRunning: () => shutdownSequenceRunning(),
      canStartShutdown: () => canStartShutdownSequence(),
    });

    registerOverlayActionHandlers({
      setBrightness: (value) => setSimpleBrightness(value),
      setHardwareBrightness: (value) => setHardwareBrightness(value),
      setSoftwareBrightness: (value) => setSoftwareBrightness(value),
      setCct: (value) => setCct(value),
      toggleSystemMicMute: () => toggleSystemMicMute().then(() => undefined),
      triggerShutdownSequence: () => runShutdownSequence("MANUAL").then(() => undefined),
      cancelShutdownSequence: () => cancelShutdownSequence("MANUAL"),
      powerOffDevice: async (index) => {
        const match = openvrDevices().find((d) => d.index === index);
        if (match) {
          await turnOffOvrDeviceForUser(
            match,
            match.modelNumber || match.serialNumber || `Device ${index}`
          );
        }
      },
      powerOffAllDevices: async (kind) => {
        await turnOffDevices(
          {
            devices: [],
            types: [kind === "controllers" ? "CONTROLLER" : "TRACKER"],
            tagIds: [],
          },
          "MANUAL"
        );
      },
    });

    registerMqttProviders({
      getAdvancedMode: brightnessAdvancedMode,
      setAdvancedMode: setAdvancedBrightnessMode,
      getHardwareBounds: hardwareBrightnessBounds,
      getHardwareAvailable: hardwareBrightnessAvailable,
      getCctAvailable: cctEnabled,
      getOpenvrActive: () => openvrStatus() === "INITIALIZED",
      getLighthouses: enabledLighthouseDevices,
      setLighthouseOn: (device, on) =>
        setLighthousesPowerState(
          [device],
          on ? "on" : appSettings().lighthousePowerOffState,
          "MANUAL"
        ).then(() => undefined),
      getSimpleBrightness: () => simpleBrightness(),
      setSimpleBrightness: (v) => setSimpleBrightness(v),
      getHardwareBrightness: () => hardwareBrightness(),
      setHardwareBrightness: (v) => setHardwareBrightness(v),
      getSoftwareBrightness: () => softwareBrightness(),
      setSoftwareBrightness: (v) => setSoftwareBrightness(v),
      getCct: () => cctValue(),
      setCct: (v) => setCct(v),
      getSystemMicMuted: () => Boolean(systemMicMuted()),
      setSystemMicMuted: (muted) => setSystemMicMute(muted).then(() => undefined),
      getBatterySummary: () =>
        openvrDevices()
          .filter((d) => d.providesBatteryStatus)
          .map((d) => `${d.modelNumber}:${Math.round((d.battery ?? 0) * 100)}%`)
          .join(", ") || "none",
      getLighthousesOn: () => lighthouseDevices().some((d) => d.powerState === "on"),
      setLighthousesOn: (on) =>
        setLighthousesPowerState(
          lighthouseDevices(),
          on ? "on" : appSettings().lighthousePowerOffState,
          "MANUAL"
        ).then(() => undefined),
      triggerShutdownSequence: () => runShutdownSequence("MANUAL").then(() => undefined),
    });

    stopCallbacks.push(onQuitRequested(stopMqttService), onQuitRequested(stopVrchatService));
    stopCallbacks.push(await initSocialIntegrationServices());
    stopCallbacks.push(
      initMessageCenterMonitors({
        isGpuAutomationsEnabled: gpuAutomationsSidecarRequired,
        isRtssFrameLimiterEnabled: rtssFrameLimiterRequired,
        isElevatedSidecarActive: () => elevatedSidecarActive(),
        getElevatedSidecarOperation: () => elevatedSidecarOperation(),
        getElevatedSidecarFailure: () => elevatedSidecarFailure(),
        getMsiAfterburnerStatus: () => msiAfterburnerStatus(),
        getNvmlStatus: () => nvmlStatus(),
        getEnabledLighthouseCount: () => enabledLighthouseDevices().length,
        hasLighthouseConsoleError: () =>
          LIGHTHOUSE_CONSOLE_ERROR_STATUSES.includes(lighthouseConsoleStatus()) &&
          openvrDevices().some((d) => d.powerMethod === "Lighthouse" && d.canPowerOff),
        isPsvr2ToolkitMissing: () => {
          if (openvrStatus() !== "INITIALIZED") return false;
          const hmd = openvrDevices().find((d) => d.index === 0 && d.class === "HMD");
          return (
            hmd?.manufacturerName === "SIE" &&
            hmd.modelNumber === "PS VR2" &&
            hmd.displaySupportsAnalogGain !== true
          );
        },
        getPairableSteamFrameDeviceIds: () => {
          const observed = new Set(observedDeviceIds());
          const connections = steamFrameConnectionStates();
          const ids: string[] = [];
          for (const device of knownDevices()) {
            if (!observed.has(device.id) || !steamFrameIdentityOf(device)) continue;
            const pairing = getSteamFramePairingForDevice(device.id);
            const status = pairing ? connections[pairing.id]?.status : undefined;
            if (pairing?.complete && status !== "pairingRemoved") continue;
            ids.push(device.id);
          }
          return ids;
        },
        onEnableElevatedFeatures: () => {
          void enableElevatedFeatures(true);
        },
        onDisableElevatedFeatures: () => {
          void disableElevatedFeatures();
        },
        onDisableGpuAutomations: () => {
          disableGpuAutomations();
        },
        onDisableRtssFrameLimiter: () => {
          disableRtssFrameLimiter();
        },
        onCalibrateSleepDetector: (ui) => {
          navigateFromMessage(ui, "sleepDetection").openModal("sleepDetectorCalibration");
        },
        onPairSteamFrame: (deviceId, ui) => {
          navigateFromMessage(ui, "deviceDetail", deviceId);
        },
        onOpenDebugReport: (ui) => {
          navigateFromMessage(ui, "settingsTroubleshooting").openModal("debugReport");
        },
        onOpenSettingsRoute: (route, ui) => {
          navigateFromMessage(ui, route);
        },
      })
    );

    servicesReady.set(true);
  })();
  return bootstrapPromise;
}

/** Tears down all reactive services and resets state cleanly between headless test runs. */
export function resetAllServicesForTest(): void {
  for (let i = stopCallbacks.length - 1; i >= 0; i--) {
    try {
      stopCallbacks[i]();
    } catch {
      // Ignore cleanup errors during test teardown.
    }
  }
  stopCallbacks = [];
  bootstrapPromise = null;
  servicesReady.set(false);
  activeRoute.set({ id: "overview" });
  resetSocialIntegrationsForTest();
  resetHardwareSystemForTest();
  resetSleepDisplayForTest();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetDeepLinkForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
}
