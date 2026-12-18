import { host } from "nsh";
import type {
  OverlayAutomationsSummary,
  OverlayBrightnessSnapshot,
  OverlayCctSnapshot,
  OverlayDeviceSummary,
  OverlayMicIndicatorSettings,
  OverlayNotificationItem,
  OverlayStateSnapshot,
  OverlaySurfaceRole,
  VrcStatusName,
} from "../../../src/contracts/overlay-state";
import type { StatusDotKind } from "../../../src/ui/Badge";

export type OverlayDashboardTab = "overview" | "automations" | "devices";

export type SleepDetectorSensitivity = "LOWEST" | "LOW" | "MEDIUM" | "HIGH" | "HIGHEST";

export const SLEEP_DETECTOR_SENSITIVITIES: readonly SleepDetectorSensitivity[] = [
  "LOWEST",
  "LOW",
  "MEDIUM",
  "HIGH",
  "HIGHEST",
];

export interface OverlayHostPayload {
  role: OverlaySurfaceRole;
  state: OverlayStateSnapshot;
  notifications?: OverlayNotificationItem[];
  tooltipText?: string;
  dashboardNotice?: string;
}

export type OverlayUiAction =
  | { type: "toggleSleepMode"; enabled?: boolean }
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
  | { type: "setSleepDetectorSensitivity"; sensitivity: SleepDetectorSensitivity }
  | { type: "calibrateSleepDetector" }
  | { type: "toggleShutdownTriggers" }
  | { type: "triggerShutdownSequence" }
  | { type: "cancelShutdownSequence" }
  | { type: "addNotification"; message: string; duration?: number }
  | { type: "powerOffDevice"; index: number; deviceClass?: "controller" | "tracker" }
  | { type: "powerOffAllDevices"; target: "controllers" | "trackers" | "all" }
  | { type: "closeDashboard" }
  | { type: "showMainWindow" }
  | { type: "showTooltip"; text: string | null }
  | { type: "setTab"; tab: OverlayDashboardTab };

export const DEFAULT_OVERLAY_AUTOMATIONS: OverlayAutomationsSummary = {
  autoAcceptInviteRequests: {
    enabled: true,
    mode: "Whitelist",
    playerCount: 3,
  },
  changeStatusBasedOnPlayerCount: {
    enabled: false,
    threshold: 4,
  },
  sleepingAnimations: {
    enabled: true,
    presetName: "GoGo Loco",
  },
  shutdownAutomations: {
    triggersEnabled: false,
    running: false,
    canStart: true,
    triggersConfigured: 2,
  },
  sleepModeEnableForSleepDetector: {
    enabled: true,
    sensitivity: "MEDIUM",
    activationWindow: true,
    activationWindowStart: [23, 0],
    activationWindowEnd: [7, 0],
    calibrationValue: 0.01,
    calibrating: false,
  },
};

export const DEFAULT_OVERLAY_BRIGHTNESS: OverlayBrightnessSnapshot = {
  advancedMode: false,
  brightness: 80,
  hardwareBrightness: 100,
  softwareBrightness: 80,
  brightnessTransitioning: false,
  hardwareBrightnessTransitioning: false,
  softwareBrightnessTransitioning: false,
  brightnessTransitionTarget: 80,
  hardwareBrightnessTransitionTarget: 100,
  softwareBrightnessTransitionTarget: 80,
  hardwareBrightnessAvailable: true,
  hardwareMinBrightness: 20,
  hardwareMaxBrightness: 160,
};

export const DEFAULT_OVERLAY_CCT: OverlayCctSnapshot = {
  enabled: true,
  value: 6600,
  min: 1000,
  max: 10000,
  transitioning: false,
  transitionTarget: 6600,
};

export const DEFAULT_OVERLAY_SETTINGS: OverlayMicIndicatorSettings = {
  enabled: false,
  opacity: 100,
  fadeout: true,
  voiceActivationMode: "VRChat",
};

export const DEFAULT_OVERLAY_DEVICES: {
  controllers: OverlayDeviceSummary[];
  trackers: OverlayDeviceSummary[];
} = {
  controllers: [
    {
      index: 1,
      manufacturerName: "Valve",
      modelNumber: "Index Controller Left",
      serialNumber: "LHR-CTRL-L",
      hardwareRevision: "1.0",
      dongleId: "D-1",
      battery: 0.84,
      isTurningOff: false,
      canPowerOff: true,
      isCharging: false,
      providesBatteryStatus: true,
    },
    {
      index: 2,
      manufacturerName: "Valve",
      modelNumber: "Index Controller Right",
      serialNumber: "LHR-CTRL-R",
      hardwareRevision: "1.0",
      dongleId: "D-2",
      battery: 0.92,
      isTurningOff: false,
      canPowerOff: true,
      isCharging: true,
      providesBatteryStatus: true,
    },
  ],
  trackers: [
    {
      index: 3,
      manufacturerName: "HTC",
      modelNumber: "VIVE Tracker 3.0",
      serialNumber: "LHR-TRK-WAIST",
      hardwareRevision: "3.0",
      dongleId: "D-3",
      battery: 0.68,
      isTurningOff: false,
      canPowerOff: true,
      isCharging: false,
      providesBatteryStatus: true,
    },
  ],
};

export const DEFAULT_OVERLAY_STATE: OverlayStateSnapshot = {
  sleepMode: false,
  vrcStatus: "Active",
  vrcUsername: "OyasumiUser",
  locale: "en",
  sleepPreparationAvailable: true,
  sleepPreparationTimedOut: false,
  systemMicMuted: false,
  automations: DEFAULT_OVERLAY_AUTOMATIONS,
  deviceInfo: DEFAULT_OVERLAY_DEVICES,
  settings: DEFAULT_OVERLAY_SETTINGS,
  brightnessState: DEFAULT_OVERLAY_BRIGHTNESS,
  cctState: DEFAULT_OVERLAY_CCT,
};

export const DEFAULT_OVERLAY_PAYLOAD: OverlayHostPayload = {
  role: "dashboard",
  state: DEFAULT_OVERLAY_STATE,
  notifications: [],
};

const VALID_ROLES = new Set<OverlaySurfaceRole>([
  "dashboard",
  "notifications",
  "tooltip",
  "splash",
  "dashboardNotice",
]);

const VALID_VRC_STATUSES = new Set<VrcStatusName>([
  "Offline",
  "Busy",
  "AskMe",
  "Active",
  "JoinMe",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asTimePair(value: unknown, fallback: [number, number]): [number, number] {
  if (Array.isArray(value) && value.length >= 2) {
    const h = Number(value[0]);
    const m = Number(value[1]);
    if (Number.isFinite(h) && Number.isFinite(m)) {
      return [Math.max(0, Math.min(23, Math.trunc(h))), Math.max(0, Math.min(59, Math.trunc(m)))];
    }
  }
  return fallback;
}

function normalizeDevice(raw: unknown): OverlayDeviceSummary | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const index = Number(rec.index);
  if (!Number.isFinite(index)) return null;
  return {
    index: Math.trunc(index),
    manufacturerName: typeof rec.manufacturerName === "string" ? rec.manufacturerName : "",
    modelNumber: typeof rec.modelNumber === "string" ? rec.modelNumber : "",
    serialNumber: typeof rec.serialNumber === "string" ? rec.serialNumber : "",
    hardwareRevision: typeof rec.hardwareRevision === "string" ? rec.hardwareRevision : "",
    dongleId: typeof rec.dongleId === "string" ? rec.dongleId : "",
    battery: typeof rec.battery === "number" && Number.isFinite(rec.battery) ? rec.battery : 0,
    isTurningOff: Boolean(rec.isTurningOff),
    canPowerOff: Boolean(rec.canPowerOff),
    isCharging: Boolean(rec.isCharging),
    providesBatteryStatus: Boolean(rec.providesBatteryStatus),
  };
}

function normalizeNotifications(raw: unknown): OverlayNotificationItem[] {
  if (!Array.isArray(raw)) return [];
  const items: OverlayNotificationItem[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    if (!rec || typeof rec.id !== "string" || typeof rec.message !== "string") continue;
    const dur =
      typeof rec.duration === "number"
        ? rec.duration
        : typeof rec.durationMs === "number"
          ? rec.durationMs
          : 3000;
    items.push({ id: rec.id, message: rec.message, duration: dur });
  }
  return items;
}

export function normalizeOverlayPayload(raw: unknown): OverlayHostPayload {
  const root = asRecord(raw);
  if (!root) return DEFAULT_OVERLAY_PAYLOAD;

  const roleCandidate = typeof root.role === "string" ? (root.role as OverlaySurfaceRole) : "dashboard";
  const role: OverlaySurfaceRole = VALID_ROLES.has(roleCandidate) ? roleCandidate : "dashboard";

  const st = asRecord(root.state) ?? {};
  const rawBrightness = asRecord(st.brightnessState) ?? asRecord(st.brightness) ?? {};
  const rawCct = asRecord(st.cctState) ?? asRecord(st.cct) ?? {};
  const rawSettings = asRecord(st.settings) ?? {};
  const rawAutomations = asRecord(st.automations) ?? {};
  const rawInvite = asRecord(rawAutomations.autoAcceptInviteRequests) ?? {};
  const rawStatusCount = asRecord(rawAutomations.changeStatusBasedOnPlayerCount) ?? {};
  const rawSleepAnim = asRecord(rawAutomations.sleepingAnimations) ?? {};
  const rawShutdown = asRecord(rawAutomations.shutdownAutomations) ?? {};
  const rawDetector = asRecord(rawAutomations.sleepModeEnableForSleepDetector) ?? {};
  const rawDeviceInfo = asRecord(st.deviceInfo);

  const vrcStatusRaw = typeof st.vrcStatus === "string" ? (st.vrcStatus as VrcStatusName) : "Offline";
  const vrcStatus: VrcStatusName = VALID_VRC_STATUSES.has(vrcStatusRaw) ? vrcStatusRaw : "Offline";

  const inviteMode =
    rawInvite.mode === "Disabled" || rawInvite.mode === "Whitelist" || rawInvite.mode === "Blacklist"
      ? rawInvite.mode
      : DEFAULT_OVERLAY_AUTOMATIONS.autoAcceptInviteRequests.mode;

  const controllers = Array.isArray(rawDeviceInfo?.controllers)
    ? rawDeviceInfo.controllers.map(normalizeDevice).filter((d): d is OverlayDeviceSummary => d !== null)
    : [];
  const trackers = Array.isArray(rawDeviceInfo?.trackers)
    ? rawDeviceInfo.trackers.map(normalizeDevice).filter((d): d is OverlayDeviceSummary => d !== null)
    : [];

  const state: OverlayStateSnapshot = {
    sleepMode: Boolean(st.sleepMode),
    vrcStatus,
    vrcUsername: typeof st.vrcUsername === "string" ? st.vrcUsername : "",
    locale: typeof st.locale === "string" && st.locale.trim().length > 0 ? st.locale : "en",
    sleepPreparationAvailable: Boolean(st.sleepPreparationAvailable),
    sleepPreparationTimedOut: Boolean(st.sleepPreparationTimedOut),
    systemMicMuted: Boolean(st.systemMicMuted),
    automations: {
      autoAcceptInviteRequests: {
        enabled: Boolean(rawInvite.enabled),
        mode: inviteMode,
        playerCount:
          typeof rawInvite.playerCount === "number" && Number.isFinite(rawInvite.playerCount)
            ? rawInvite.playerCount
            : 0,
      },
      changeStatusBasedOnPlayerCount: {
        enabled: Boolean(rawStatusCount.enabled),
        threshold:
          typeof rawStatusCount.threshold === "number" && Number.isFinite(rawStatusCount.threshold)
            ? rawStatusCount.threshold
            : 1,
      },
      sleepingAnimations: {
        enabled: Boolean(rawSleepAnim.enabled),
        presetName: typeof rawSleepAnim.presetName === "string" ? rawSleepAnim.presetName : "",
      },
      shutdownAutomations: {
        triggersEnabled: Boolean(rawShutdown.triggersEnabled),
        running: Boolean(rawShutdown.running),
        canStart: Boolean(rawShutdown.canStart),
        triggersConfigured:
          typeof rawShutdown.triggersConfigured === "number" && Number.isFinite(rawShutdown.triggersConfigured)
            ? rawShutdown.triggersConfigured
            : 0,
      },
      sleepModeEnableForSleepDetector: {
        enabled: Boolean(rawDetector.enabled),
        sensitivity:
          typeof rawDetector.sensitivity === "string" && rawDetector.sensitivity.length > 0
            ? rawDetector.sensitivity
            : "MEDIUM",
        activationWindow: Boolean(rawDetector.activationWindow),
        activationWindowStart: asTimePair(rawDetector.activationWindowStart, [23, 0]),
        activationWindowEnd: asTimePair(rawDetector.activationWindowEnd, [7, 0]),
        calibrationValue:
          typeof rawDetector.calibrationValue === "number" &&
          Number.isFinite(rawDetector.calibrationValue)
            ? rawDetector.calibrationValue
            : DEFAULT_OVERLAY_AUTOMATIONS.sleepModeEnableForSleepDetector.calibrationValue,
        calibrating: Boolean(rawDetector.calibrating),
      },
    },
    deviceInfo: {
      controllers,
      trackers,
    },
    settings: {
      enabled: Boolean(rawSettings.enabled),
      opacity:
        typeof rawSettings.opacity === "number" && Number.isFinite(rawSettings.opacity)
          ? rawSettings.opacity
          : DEFAULT_OVERLAY_SETTINGS.opacity,
      fadeout:
        typeof rawSettings.fadeout === "boolean"
          ? rawSettings.fadeout
          : DEFAULT_OVERLAY_SETTINGS.fadeout,
      voiceActivationMode:
        rawSettings.voiceActivationMode === "Hardware" ? "Hardware" : "VRChat",
    },
    brightnessState: {
      advancedMode: Boolean(rawBrightness.advancedMode),
      brightness:
        typeof rawBrightness.brightness === "number"
          ? rawBrightness.brightness
          : DEFAULT_OVERLAY_BRIGHTNESS.brightness,
      hardwareBrightness:
        typeof rawBrightness.hardwareBrightness === "number"
          ? rawBrightness.hardwareBrightness
          : DEFAULT_OVERLAY_BRIGHTNESS.hardwareBrightness,
      softwareBrightness:
        typeof rawBrightness.softwareBrightness === "number"
          ? rawBrightness.softwareBrightness
          : DEFAULT_OVERLAY_BRIGHTNESS.softwareBrightness,
      brightnessTransitioning: Boolean(rawBrightness.brightnessTransitioning),
      hardwareBrightnessTransitioning: Boolean(rawBrightness.hardwareBrightnessTransitioning),
      softwareBrightnessTransitioning: Boolean(rawBrightness.softwareBrightnessTransitioning),
      brightnessTransitionTarget:
        typeof rawBrightness.brightnessTransitionTarget === "number"
          ? rawBrightness.brightnessTransitionTarget
          : DEFAULT_OVERLAY_BRIGHTNESS.brightnessTransitionTarget,
      hardwareBrightnessTransitionTarget:
        typeof rawBrightness.hardwareBrightnessTransitionTarget === "number"
          ? rawBrightness.hardwareBrightnessTransitionTarget
          : DEFAULT_OVERLAY_BRIGHTNESS.hardwareBrightnessTransitionTarget,
      softwareBrightnessTransitionTarget:
        typeof rawBrightness.softwareBrightnessTransitionTarget === "number"
          ? rawBrightness.softwareBrightnessTransitionTarget
          : DEFAULT_OVERLAY_BRIGHTNESS.softwareBrightnessTransitionTarget,
      hardwareBrightnessAvailable: Boolean(rawBrightness.hardwareBrightnessAvailable),
      hardwareMinBrightness:
        typeof rawBrightness.hardwareMinBrightness === "number"
          ? rawBrightness.hardwareMinBrightness
          : DEFAULT_OVERLAY_BRIGHTNESS.hardwareMinBrightness,
      hardwareMaxBrightness:
        typeof rawBrightness.hardwareMaxBrightness === "number"
          ? rawBrightness.hardwareMaxBrightness
          : DEFAULT_OVERLAY_BRIGHTNESS.hardwareMaxBrightness,
    },
    cctState: {
      enabled: Boolean(rawCct.enabled),
      value: typeof rawCct.value === "number" ? rawCct.value : DEFAULT_OVERLAY_CCT.value,
      min: typeof rawCct.min === "number" ? rawCct.min : DEFAULT_OVERLAY_CCT.min,
      max: typeof rawCct.max === "number" ? rawCct.max : DEFAULT_OVERLAY_CCT.max,
      transitioning: Boolean(rawCct.transitioning),
      transitionTarget:
        typeof rawCct.transitionTarget === "number"
          ? rawCct.transitionTarget
          : DEFAULT_OVERLAY_CCT.transitionTarget,
    },
  };

  return {
    role,
    state,
    notifications: normalizeNotifications(root.notifications),
    tooltipText: typeof root.tooltipText === "string" ? root.tooltipText : undefined,
    dashboardNotice: typeof root.dashboardNotice === "string" ? root.dashboardNotice : undefined,
  };
}

export function postOverlayAction(action: OverlayUiAction): void {
  host.post("action", action);
}

export function formatBatteryPercent(battery: number): number {
  if (!Number.isFinite(battery) || battery <= 0) return 0;
  const pct = battery <= 1 ? battery * 100 : battery;
  return Math.round(Math.max(0, Math.min(100, pct)));
}

export function formatWindowTime(pair: [number, number]): string {
  const [hour = 0, minute = 0] = pair;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function formatClockTime(date: Date): string {
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function normalizeSensitivityKey(sensitivity: string): SleepDetectorSensitivity {
  const upper = sensitivity.trim().toUpperCase();
  if (upper === "LOWEST" || upper === "LOW" || upper === "MEDIUM" || upper === "HIGH" || upper === "HIGHEST") {
    return upper;
  }
  return "MEDIUM";
}

export function vrcStatusDotKind(status: VrcStatusName): StatusDotKind {
  switch (status) {
    case "Active":
      return "online";
    case "JoinMe":
      return "join-me";
    case "AskMe":
      return "ask-me";
    case "Busy":
      return "busy";
    case "Offline":
    default:
      return "offline";
  }
}
