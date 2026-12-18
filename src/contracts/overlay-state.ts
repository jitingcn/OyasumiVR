/**
 * Typed state snapshot pushed from the desktop services into `oyasumi-vr-overlay`
 * via in-process `tokio::sync::watch`. Replaces `proto/overlay-sidecar.proto`.
 */
export type VrcStatusName = "Offline" | "Busy" | "AskMe" | "Active" | "JoinMe";

export type OverlayControllerRole = "left" | "right";

export type MicrophoneActivityMode = "Hardware" | "VRChat";

export interface OverlayDeviceSummary {
  index: number;
  manufacturerName: string;
  modelNumber: string;
  serialNumber: string;
  hardwareRevision: string;
  dongleId: string;
  battery: number;
  isTurningOff: boolean;
  canPowerOff: boolean;
  isCharging: boolean;
  providesBatteryStatus: boolean;
}

export interface OverlayAutomationsSummary {
  autoAcceptInviteRequests: {
    enabled: boolean;
    mode: "Disabled" | "Whitelist" | "Blacklist";
    playerCount: number;
  };
  changeStatusBasedOnPlayerCount: {
    enabled: boolean;
    threshold: number;
  };
  sleepingAnimations: {
    enabled: boolean;
    presetName: string;
  };
  shutdownAutomations: {
    triggersEnabled: boolean;
    running: boolean;
    canStart: boolean;
    triggersConfigured: number;
  };
  sleepModeEnableForSleepDetector: {
    enabled: boolean;
    sensitivity: string;
    activationWindow: boolean;
    activationWindowStart: [number, number];
    activationWindowEnd: [number, number];
    calibrationValue?: number;
    calibrating?: boolean;
  };
}

export interface OverlayBrightnessSnapshot {
  advancedMode: boolean;
  brightness: number;
  hardwareBrightness: number;
  softwareBrightness: number;
  brightnessTransitioning: boolean;
  hardwareBrightnessTransitioning: boolean;
  softwareBrightnessTransitioning: boolean;
  brightnessTransitionTarget: number;
  hardwareBrightnessTransitionTarget: number;
  softwareBrightnessTransitionTarget: number;
  hardwareBrightnessAvailable: boolean;
  hardwareMinBrightness: number;
  hardwareMaxBrightness: number;
}

export interface OverlayCctSnapshot {
  enabled: boolean;
  value: number;
  min: number;
  max: number;
  transitioning: boolean;
  transitionTarget: number;
}

export interface OverlayMicIndicatorSettings {
  enabled: boolean;
  opacity: number;
  fadeout: boolean;
  voiceActivationMode: MicrophoneActivityMode;
}

export interface OverlayStateSnapshot {
  sleepMode: boolean;
  vrcStatus: VrcStatusName;
  vrcUsername: string;
  locale: string;
  sleepPreparationAvailable: boolean;
  sleepPreparationTimedOut: boolean;
  systemMicMuted: boolean;
  automations: OverlayAutomationsSummary;
  deviceInfo: {
    controllers: OverlayDeviceSummary[];
    trackers: OverlayDeviceSummary[];
  };
  settings: OverlayMicIndicatorSettings;
  brightnessState: OverlayBrightnessSnapshot;
  cctState: OverlayCctSnapshot;
}

export type OverlaySurfaceRole =
  | "dashboard"
  | "notifications"
  | "tooltip"
  | "splash"
  | "dashboardNotice";

export interface OverlayNotificationItem {
  id: string;
  message: string;
  duration: number;
}
