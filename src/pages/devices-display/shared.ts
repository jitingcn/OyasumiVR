import type {
  DMDeviceType,
  DMKnownDevice,
  LighthouseDevice,
  LighthouseDevicePowerState,
  OVRDevice,
  SteamFrameConnectionState,
  SteamFrameConnectionStatus,
  SteamFramePairing,
} from "../../models";
import { hasTranslation, t } from "../../i18n";
import {
  getLighthouseIdForKnownDevice,
  getOpenVRIdForKnownDevice,
  getSteamFramePairingForDevice,
  isDeviceObserved,
  lighthouseDevices,
  openvrDevices,
  steamFrameConnectionStates,
  steamFrameIdentityOf,
  steamFrameReinstalls,
} from "../../services";
import type { BadgeTone, IconName } from "../../ui";

export type HmdDisplayModel =
  | "VALVE_INDEX"
  | "BIGSCREEN_BEYOND"
  | "STEAM_FRAME"
  | "PSVR2"
  | "OTHER_HMD";

export interface SteamFramePill {
  key: string;
  icon: IconName;
  tone: "neutral" | "warn" | "bad";
  params?: Record<string, string>;
  /** Key under `steamFrame.statusDetail` whose title and body explain the pill when clicked. */
  detail?: "notRecognized" | "helperMissing" | "needsAppUpdate" | "updateFailed";
  /** Clicking the pill starts a helper update instead of opening an explanation dialog. */
  startsUpdate?: boolean;
}

export type SteamFrameRowAction = "pair" | "pairAgain" | "retryUpdate" | "reinstall";

export interface SteamFrameRowState {
  badge?: "connected" | "connecting";
  pill?: SteamFramePill;
  action?: SteamFrameRowAction;
}

export type SteamFrameDetailState =
  | {
      paired: false;
      canPair: boolean;
    }
  | {
      paired: true;
      pairing: SteamFramePairing;
      state: SteamFrameConnectionState | undefined;
      version: string | undefined;
      updating: boolean;
      canUpdate: boolean;
      upToDate: boolean;
      repairing: boolean;
      canRepair: boolean;
      pairAgain: boolean;
      removedOnHeadset: boolean;
    };

const FRAME_STATUS_ROWS: Partial<Record<SteamFrameConnectionStatus, SteamFrameRowState>> = {
  hostKeyChanged: {
    pill: {
      key: "notRecognized",
      icon: "exclamation-circle",
      tone: "bad",
      detail: "notRecognized",
    },
    action: "pairAgain",
  },
  helperMissing: {
    pill: {
      key: "helperMissing",
      icon: "exclamation-circle",
      tone: "bad",
      detail: "helperMissing",
    },
    action: "reinstall",
  },
  needsAppUpdate: {
    pill: {
      key: "updateApp",
      icon: "update",
      tone: "warn",
      detail: "needsAppUpdate",
    },
  },
};

const UPDATABLE_STATUSES: readonly SteamFrameConnectionStatus[] = [
  "connecting",
  "connected",
  "offline",
  "helperOutdated",
];

const UNREPAIRABLE_STATUSES: ReadonlyArray<SteamFrameConnectionStatus | undefined> = [
  "hostKeyChanged",
  "pairingRemoved",
  "needsAppUpdate",
];

const pendingDeviceManagerTabs = new Map<boolean, "devices" | "tags">();

export function setNextDeviceManagerTab(vr: boolean, tab: "devices" | "tags"): void {
  pendingDeviceManagerTabs.set(vr, tab);
}

export function consumeNextDeviceManagerTab(vr: boolean) {
  const next = pendingDeviceManagerTabs.get(vr);
  pendingDeviceManagerTabs.delete(vr);
  return next;
}

export function sliderNumber(value: number | [number, number]): number {
  return Array.isArray(value) ? value[0] : value;
}

export function stripHtmlTags(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
}

export function formatBatteryPercent(battery: number | undefined): number {
  if (typeof battery !== "number" || !Number.isFinite(battery) || battery <= 0) return 0;
  const pct = battery <= 1 ? battery * 100 : battery;
  return Math.round(Math.max(0, Math.min(100, pct)));
}

export function batteryBadgeTone(battery: number | undefined, isCharging?: boolean): BadgeTone {
  if (isCharging) return "success";
  const pct = formatBatteryPercent(battery);
  if (pct <= 20) return "destructive";
  if (pct <= 40) return "warning";
  return "default";
}

export function deviceDisplayName(device: DMKnownDevice): string {
  return device.nickname?.trim() || device.defaultName;
}

export function deviceTypeIcon(type: DMDeviceType): IconName {
  switch (type) {
    case "HMD":
      return "headset";
    case "CONTROLLER":
      return "controller";
    case "TRACKER":
      return "tracker";
    case "LIGHTHOUSE":
      return "base-station";
  }
}

export function findLiveOvrForKnown(
  device: DMKnownDevice,
  liveOvr: readonly OVRDevice[] = openvrDevices()
): OVRDevice | undefined {
  const serial = getOpenVRIdForKnownDevice(device);
  if (!serial) return undefined;
  return liveOvr.find((d) => d.serialNumber === serial);
}

export function findLiveLighthouseForKnown(
  device: DMKnownDevice,
  liveLighthouses: readonly LighthouseDevice[] = lighthouseDevices()
): LighthouseDevice | undefined {
  const lhId = getLighthouseIdForKnownDevice(device);
  if (!lhId) return undefined;
  return liveLighthouses.find((d) => d.id === lhId);
}

export function deviceRoleLabel(
  device: DMKnownDevice,
  liveOvr: OVRDevice | undefined = findLiveOvrForKnown(device)
): string | null {
  const handleType = liveOvr?.handleType;
  if (!handleType) return null;
  const key = `comp.device-list.deviceRole.${handleType}`;
  return hasTranslation(key) ? t(key) : null;
}

export function deviceSerialOf(
  device: DMKnownDevice,
  liveOvr: OVRDevice | undefined = findLiveOvrForKnown(device),
  liveLighthouse: LighthouseDevice | undefined = findLiveLighthouseForKnown(device)
): string | null {
  return liveOvr?.serialNumber || liveLighthouse?.deviceName || null;
}

export function settledLighthouseStateOf(
  liveLighthouse: LighthouseDevice | undefined
): LighthouseDevicePowerState | null {
  if (!liveLighthouse || liveLighthouse.transitioningToPowerState) return null;
  return liveLighthouse.powerState;
}

export function detectHmdModel(device: DMKnownDevice): HmdDisplayModel {
  if (steamFrameIdentityOf(device) !== null) return "STEAM_FRAME";
  if (
    device.settings?.model === "STEAM_FRAME" ||
    device.typeName.toLowerCase().includes("steam frame")
  ) {
    return "STEAM_FRAME";
  }
  if (device.manufacturer === "Valve" && device.typeName === "Index") {
    return "VALVE_INDEX";
  }
  if (
    device.manufacturer === "Bigscreen" ||
    device.typeName.toLowerCase().includes("beyond")
  ) {
    return "BIGSCREEN_BEYOND";
  }
  if (device.manufacturer === "SIE" && device.typeName === "PS VR2") {
    return "PSVR2";
  }
  return "OTHER_HMD";
}

export function isSteamFrameSupportedDevice(device: DMKnownDevice): boolean {
  return steamFrameIdentityOf(device) !== null;
}

function steamFrameMaintenanceRow(
  state?: SteamFrameConnectionState
): SteamFrameRowState | null {
  const maintenance = state?.maintenance;
  switch (maintenance?.kind) {
    case "updating":
      return { pill: { key: "updatingHelper", icon: "refresh", tone: "neutral" } };
    case "updated":
      return {
        pill: {
          key: "helperUpdated",
          icon: "check-circle",
          tone: "neutral",
          params: { version: maintenance.version },
        },
      };
    case "failed":
      return {
        pill: {
          key: "updateFailed",
          icon: "exclamation-circle",
          tone: "bad",
          detail: "updateFailed",
        },
        action: "retryUpdate",
      };
    default:
      return null;
  }
}

export function getSteamFrameRow(
  device: DMKnownDevice,
  observed = isDeviceObserved(device.id)
): SteamFrameRowState | null {
  if (!isSteamFrameSupportedDevice(device)) return null;
  const pairing = getSteamFramePairingForDevice(device.id);
  const state = pairing?.complete ? steamFrameConnectionStates()[pairing.id] : undefined;
  const status: SteamFrameConnectionStatus = state?.status ?? "connecting";

  if (!pairing?.complete || status === "pairingRemoved") {
    return observed ? { action: "pair" } : null;
  }

  if (steamFrameReinstalls()[pairing.id]) {
    return { pill: { key: "reinstalling", icon: "refresh", tone: "neutral" } };
  }

  const statusRow = FRAME_STATUS_ROWS[status];
  if (statusRow) {
    return statusRow.action === "pairAgain" && !observed
      ? { pill: statusRow.pill }
      : statusRow;
  }

  const maintenanceRow = steamFrameMaintenanceRow(state);
  if (maintenanceRow) return maintenanceRow;

  if (status === "connected" || status === "connecting") {
    return { badge: status };
  }

  if (status === "offline") {
    return { pill: { key: "offline", icon: "plug", tone: "neutral" } };
  }

  return { pill: { key: "updateHelper", icon: "update", tone: "warn", startsUpdate: true } };
}

export function getSteamFrameDetails(
  device: DMKnownDevice,
  observed = isDeviceObserved(device.id)
): SteamFrameDetailState | null {
  if (!isSteamFrameSupportedDevice(device)) return null;
  const pairing = getSteamFramePairingForDevice(device.id);
  const state = pairing?.complete ? steamFrameConnectionStates()[pairing.id] : undefined;
  const action = getSteamFrameRow(device, observed)?.action;

  if (!pairing?.complete) {
    return { paired: false, canPair: action === "pair" };
  }

  const removedOnHeadset = state?.status === "pairingRemoved";
  const maintenance = state?.maintenance?.kind;

  return {
    paired: true,
    pairing,
    state,
    version: state?.helperVersion ?? pairing.helperVersion,
    updating: maintenance === "updating",
    canUpdate:
      Boolean(state) &&
      UPDATABLE_STATUSES.includes(state!.status) &&
      Boolean(state!.updateAvailable || maintenance === "failed"),
    upToDate: state?.status === "connected" && !state.updateAvailable,
    repairing: Boolean(steamFrameReinstalls()[pairing.id]),
    canRepair: !UNREPAIRABLE_STATUSES.includes(state?.status),
    pairAgain: action === "pairAgain" || (removedOnHeadset && action === "pair"),
    removedOnHeadset,
  };
}

export function steamFramePillBadgeTone(tone: SteamFramePill["tone"]): BadgeTone {
  switch (tone) {
    case "warn":
      return "warning";
    case "bad":
      return "destructive";
    case "neutral":
    default:
      return "secondary";
  }
}

export function formatLastSeenDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "";
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return new Date(timestamp).toISOString();
  }
}

export function sanitizeTagIdForTest(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_");
}
