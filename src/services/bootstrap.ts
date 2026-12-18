import { signal } from "nsh";
import type { OverlayDeviceSummary } from "../contracts/overlay-state";
import type { RouteId, RouteState } from "../contracts/routes";
import {
  appSettings,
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
  availableUpdate,
  canStartShutdownSequence,
  elevatedSidecarActive,
  enableElevatedFeatures,
  initHardwareSystemServices,
  lighthouseDevices,
  lighthouseStatus,
  openvrDevices,
  openvrStatus,
  resetHardwareSystemForTest,
  runShutdownSequence,
  setLighthousesPowerState,
  setSystemMicMute,
  shutdownSequenceRunning,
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
} from "./social-integrations";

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
    try {
      await initCore();
    } catch {
      // Headless unit tests may run without native core background services.
    }
    await initStores();
    initAppSettings();
    initAutomationConfigs();
    initEventLog();
    initSleepModeState();

    stopCallbacks.push(initDeepLinkHandler());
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

    stopCallbacks.push(await initSocialIntegrationServices());
    stopCallbacks.push(
      initMessageCenterMonitors({
        getOpenvrStatus: () => openvrStatus(),
        isElevatedSidecarActive: () => elevatedSidecarActive(),
        getLighthouseStatus: () => lighthouseStatus().toUpperCase(),
        hasUpdateAvailable: () => availableUpdate() !== null,
        onEnableElevatedFeatures: () => {
          void enableElevatedFeatures(true);
        },
        onOpenSettingsRoute: (route) => navigateTo(route as RouteId),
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
