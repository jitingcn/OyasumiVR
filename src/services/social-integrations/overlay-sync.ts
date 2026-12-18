import { effect, signal } from "nsh";
import type {
  MicrophoneActivityMode,
  OverlayBrightnessSnapshot,
  OverlayCctSnapshot,
  OverlayDeviceSummary,
  OverlayStateSnapshot,
  VrcStatusName,
} from "../../contracts/overlay-state";
import { UserStatus } from "../../models/vrchat";
import {
  appSettings,
  automationConfigs,
  disableSleepMode,
  enableSleepMode,
  invokeCore,
  onCoreEvent,
  sleepMode,
  sleepPreparationAvailable,
  sleepPreparationTimedOut,
  syncOverlayState,
  toggleSleepMode,
  triggerSleepPreparation,
  updateAutomationConfig,
} from "../foundation";
import { vrchatUser } from "./vrchat-api";

export interface OverlayStateProviders {
  getBrightnessSnapshot?: () => OverlayBrightnessSnapshot;
  getCctSnapshot?: () => OverlayCctSnapshot;
  getSystemMicMuted?: () => boolean;
  getDeviceInfo?: () => {
    controllers: OverlayDeviceSummary[];
    trackers: OverlayDeviceSummary[];
  };
  isShutdownRunning?: () => boolean;
  canStartShutdown?: () => boolean;
}

export interface OverlayActionHandlers {
  setBrightness?: (value: number) => void | Promise<void>;
  setHardwareBrightness?: (value: number) => void | Promise<void>;
  setSoftwareBrightness?: (value: number) => void | Promise<void>;
  setCct?: (value: number) => void | Promise<void>;
  toggleSystemMicMute?: () => void | Promise<void>;
  triggerShutdownSequence?: () => void | Promise<void>;
  powerOffDevice?: (index: number) => void | Promise<void>;
  powerOffAllDevices?: (kind: "controllers" | "trackers") => void | Promise<void>;
}

export type OverlayActionPayload =
  | { type: "toggleSleepMode" }
  | { type: "setSleepMode"; enabled: boolean }
  | { type: "prepareForSleep" }
  | { type: "setBrightness"; value: number }
  | { type: "setHardwareBrightness"; value: number }
  | { type: "setSoftwareBrightness"; value: number }
  | { type: "setCct"; value: number }
  | { type: "toggleSystemMicMute" }
  | { type: "toggleAutoAcceptInviteRequests" }
  | { type: "toggleStatusBasedOnPlayerCount" }
  | { type: "toggleSleepingAnimations" }
  | { type: "toggleSleepDetector" }
  | { type: "triggerShutdownSequence" }
  | { type: "powerOffDevice"; index: number }
  | { type: "powerOffAllDevices"; kind: "controllers" | "trackers" }
  | { type: "closeDashboard" };

const DEFAULT_BRIGHTNESS: OverlayBrightnessSnapshot = {
  advancedMode: false,
  brightness: 100,
  hardwareBrightness: 100,
  softwareBrightness: 100,
  brightnessTransitioning: false,
  hardwareBrightnessTransitioning: false,
  softwareBrightnessTransitioning: false,
  brightnessTransitionTarget: 100,
  hardwareBrightnessTransitionTarget: 100,
  softwareBrightnessTransitionTarget: 100,
  hardwareBrightnessAvailable: false,
  hardwareMinBrightness: 20,
  hardwareMaxBrightness: 160,
};

const DEFAULT_CCT: OverlayCctSnapshot = {
  enabled: false,
  value: 6600,
  min: 1000,
  max: 10000,
  transitioning: false,
  transitionTarget: 6600,
};

let stateProviders: OverlayStateProviders = {};
let actionHandlers: OverlayActionHandlers = {};
const overlaySyncActive = signal(false);
const providerRevision = signal(0);
let syncEffectInstalled = false;
let stopActionListener: (() => void) | null = null;

function mapVrcStatus(status: UserStatus | undefined): VrcStatusName {
  switch (status) {
    case UserStatus.Active:
      return "Active";
    case UserStatus.AskMe:
      return "AskMe";
    case UserStatus.Busy:
      return "Busy";
    case UserStatus.JoinMe:
      return "JoinMe";
    default:
      return "Offline";
  }
}

/** Registers reactive state readers supplied by sibling service groups (`sleep-display`, `hardware-system`). */
export function registerOverlayStateProviders(providers: OverlayStateProviders): void {
  stateProviders = { ...stateProviders, ...providers };
  providerRevision.update((v) => v + 1);
}

/** Registers action callbacks invoked when the VR overlay sends `"overlay:action"` events. */
export function registerOverlayActionHandlers(handlers: OverlayActionHandlers): void {
  actionHandlers = { ...actionHandlers, ...handlers };
}

/** Computes a complete `OverlayStateSnapshot` from live reactive signals. */
export function buildOverlayStateSnapshot(): OverlayStateSnapshot {
  providerRevision();
  const settings = appSettings();
  const configs = automationConfigs();
  const user = vrchatUser();
  const inviteCfg = configs.AUTO_ACCEPT_INVITE_REQUESTS;
  const inviteMode =
    inviteCfg.listMode === "WHITELIST"
      ? "Whitelist"
      : inviteCfg.listMode === "BLACKLIST"
        ? "Blacklist"
        : "Disabled";
  const shutdownCfg = configs.SHUTDOWN_AUTOMATIONS;
  const triggersConfigured = [
    shutdownCfg.triggerOnSleep,
    shutdownCfg.triggerWhenAlone,
  ].filter(Boolean).length;
  const micCfg = configs.SYSTEM_MIC_MUTE_AUTOMATIONS;
  const voiceMode: MicrophoneActivityMode =
    micCfg.voiceActivationMode === "HARDWARE" ? "Hardware" : "VRChat";

  return {
    sleepMode: sleepMode(),
    vrcStatus: mapVrcStatus(user?.status),
    vrcUsername: user?.displayName ?? "",
    locale: settings.userLanguage,
    sleepPreparationAvailable: sleepPreparationAvailable(),
    sleepPreparationTimedOut: sleepPreparationTimedOut(),
    systemMicMuted: stateProviders.getSystemMicMuted?.() ?? false,
    automations: {
      autoAcceptInviteRequests: {
        enabled: inviteCfg.enabled,
        mode: inviteMode,
        playerCount: inviteCfg.playerIds.length,
      },
      changeStatusBasedOnPlayerCount: {
        enabled: configs.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled,
        threshold: configs.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.limit,
      },
      sleepingAnimations: {
        enabled: configs.SLEEPING_ANIMATIONS.enabled,
        presetName: configs.SLEEPING_ANIMATIONS.preset ?? "",
      },
      shutdownAutomations: {
        triggersEnabled: shutdownCfg.triggersEnabled,
        running: stateProviders.isShutdownRunning?.() ?? false,
        canStart: stateProviders.canStartShutdown?.() ?? true,
        triggersConfigured,
      },
      sleepModeEnableForSleepDetector: {
        enabled: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled,
        sensitivity: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.sensitivity,
        activationWindow: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.activationWindow,
        activationWindowStart: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.activationWindowStart,
        activationWindowEnd: configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.activationWindowEnd,
      },
    },
    deviceInfo: stateProviders.getDeviceInfo?.() ?? { controllers: [], trackers: [] },
    settings: {
      enabled: micCfg.overlayMuteIndicator,
      opacity: micCfg.overlayMuteIndicatorOpacity,
      fadeout: micCfg.overlayMuteIndicatorFade,
      voiceActivationMode: voiceMode,
    },
    brightnessState: stateProviders.getBrightnessSnapshot?.() ?? DEFAULT_BRIGHTNESS,
    cctState: stateProviders.getCctSnapshot?.() ?? DEFAULT_CCT,
  };
}

/** Routes a single VR overlay UI action payload into the corresponding desktop service. */
export async function dispatchOverlayAction(action: unknown): Promise<boolean> {
  if (!action || typeof action !== "object" || !("type" in action)) return false;
  const typed = action as OverlayActionPayload;
  switch (typed.type) {
    case "toggleSleepMode":
      toggleSleepMode({ type: "MANUAL" });
      return true;
    case "setSleepMode":
      if (typed.enabled) enableSleepMode({ type: "MANUAL" });
      else disableSleepMode({ type: "MANUAL" });
      return true;
    case "prepareForSleep":
      triggerSleepPreparation();
      return true;
    case "setBrightness":
      if (typeof typed.value === "number") {
        await actionHandlers.setBrightness?.(typed.value);
        return true;
      }
      return false;
    case "setHardwareBrightness":
      if (typeof typed.value === "number") {
        await actionHandlers.setHardwareBrightness?.(typed.value);
        return true;
      }
      return false;
    case "setSoftwareBrightness":
      if (typeof typed.value === "number") {
        await actionHandlers.setSoftwareBrightness?.(typed.value);
        return true;
      }
      return false;
    case "setCct":
      if (typeof typed.value === "number") {
        await actionHandlers.setCct?.(typed.value);
        return true;
      }
      return false;
    case "toggleSystemMicMute":
      await actionHandlers.toggleSystemMicMute?.();
      return true;
    case "toggleAutoAcceptInviteRequests":
      updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", {
        enabled: !automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS.enabled,
      });
      return true;
    case "toggleStatusBasedOnPlayerCount":
      updateAutomationConfig("CHANGE_STATUS_BASED_ON_PLAYER_COUNT", {
        enabled: !automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled,
      });
      return true;
    case "toggleSleepingAnimations":
      updateAutomationConfig("SLEEPING_ANIMATIONS", {
        enabled: !automationConfigs().SLEEPING_ANIMATIONS.enabled,
      });
      return true;
    case "toggleSleepDetector":
      updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", {
        enabled: !automationConfigs().SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled,
      });
      return true;
    case "triggerShutdownSequence":
      await actionHandlers.triggerShutdownSequence?.();
      return true;
    case "powerOffDevice":
      if (typeof typed.index === "number") {
        await actionHandlers.powerOffDevice?.(typed.index);
        return true;
      }
      return false;
    case "powerOffAllDevices":
      if (typed.kind === "controllers" || typed.kind === "trackers") {
        await actionHandlers.powerOffAllDevices?.(typed.kind);
        return true;
      }
      return false;
    case "closeDashboard":
      await invokeCore("overlay_close_menu").catch(() => undefined);
      return true;
    default:
      return false;
  }
}

/** Starts reactive `OverlayStateSnapshot` syncing and `"overlay:action"` listening. */
export function initOverlaySyncService(): () => void {
  overlaySyncActive.set(true);
  if (!syncEffectInstalled) {
    syncEffectInstalled = true;
    effect(() => {
      if (!overlaySyncActive()) return;
      syncOverlayState(buildOverlayStateSnapshot());
    });
  } else {
    syncOverlayState(buildOverlayStateSnapshot());
  }

  if (!stopActionListener) {
    stopActionListener = onCoreEvent<unknown>("overlay:action", (payload) => {
      void dispatchOverlayAction(payload);
    });
  }

  return () => {
    overlaySyncActive.set(false);
    stopActionListener?.();
    stopActionListener = null;
  };
}

/** Resets overlay sync providers, action handlers, and listeners between tests. */
export function resetOverlaySyncForTest(): void {
  overlaySyncActive.set(false);
  stopActionListener?.();
  stopActionListener = null;
  stateProviders = {};
  actionHandlers = {};
}
