import {
  cleanup,
  computed,
  createAnimatedValue,
  effect,
  Image,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
} from "nsh";
import { Button as BaseButton } from "nsh/base";
import illustrationAwakeHover from "../../../assets/images/illustration_awake-hover.png";
import illustrationAwake from "../../../assets/images/illustration_awake.png";
import holidaysAwakeHover from "../../../assets/images/illustration_holidays_awake-hover.png";
import holidaysAwake from "../../../assets/images/illustration_holidays_awake.png";
import holidaysPeek from "../../../assets/images/illustration_holidays_peek.png";
import holidaysSleep from "../../../assets/images/illustration_holidays_sleep.png";
import illustrationPeek from "../../../assets/images/illustration_peek.png";
import illustrationSleep from "../../../assets/images/illustration_sleep.png";
import type { RouteId } from "../../contracts/routes";
import { hasTranslation, t } from "../../i18n";
import {
  UserStatus,
  type EventLogEntry,
  type EventLogType,
  type LighthouseDevice,
  type OVRDevice,
  type OVRDeviceClass,
  type SleepModeStatusChangeReason,
} from "../../models";
import {
  appSettings,
  automationConfigs,
  clearEventLog,
  computeSleepPreparationAvailable,
  deviceNeedsIdentifier,
  enabledLighthouseDevices,
  eventLog,
  getIdForLighthouseDevice,
  getIdForOpenVRDevice,
  getKnownDeviceById,
  logTurnedOffOpenVRDevices,
  navigateTo,
  openvrDevices,
  powerOffFailureForOvrDevices,
  prepareForSleep,
  setLighthousePowerStateForUser,
  showToast,
  sleepMode,
  sleepPreparationTimedOut,
  toggleSleepMode,
  turnOffOvrDeviceForUser,
  turnOffOvrDevices,
  updateAppSettings,
  visibleEventLogEntries,
} from "../../services";
import { HolidaySeason } from "../../shell/Seasonal";
import {
  AlertDialog,
  animateLayoutChange,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  Popover,
  Spinner,
  StatusDot,
  Tooltip,
  controlMotion,
  focusRing,
  type IconName,
  type StatusDotKind,
} from "../../ui";

export interface OverviewPageProps {
  onNavigate?: (id: RouteId, deviceId?: string) => void;
}

const OVR_CATEGORY_ORDER: readonly OVRDeviceClass[] = ["HMD", "Controller", "GenericTracker"];

const ILLUSTRATION_VARIANTS = [
  { key: "sleep", src: illustrationSleep, holiday: holidaysSleep },
  { key: "peek", src: illustrationPeek, holiday: holidaysPeek },
  { key: "awake", src: illustrationAwake, holiday: holidaysAwake },
  { key: "awake-hover", src: illustrationAwakeHover, holiday: holidaysAwakeHover },
] as const;
const LOW_BATTERY_PERCENTAGE = 15;

interface EventFilterCategory {
  readonly id: string;
  readonly group: "" | "vrchat" | "hardware" | "general";
  readonly icon: IconName;
  readonly types: readonly EventLogType[];
}

const FILTER_CATEGORIES: readonly EventFilterCategory[] = [
  {
    id: "sleepMode",
    group: "",
    icon: "sleep",
    types: ["sleepModeEnabled", "sleepModeDisabled", "sleepDetectorEnableCancelled"],
  },
  {
    id: "vrchatStatus",
    group: "vrchat",
    icon: "status",
    types: ["statusChangedOnPlayerCountChange", "statusChangedOnGeneralEvent"],
  },
  {
    id: "vrchatInvites",
    group: "vrchat",
    icon: "invite",
    types: ["acceptedInviteRequest", "declinedInviteRequest", "failedInviteRequest", "declinedInvite"],
  },
  {
    id: "vrchatMicMute",
    group: "vrchat",
    icon: "mic-off",
    types: ["changedVRChatMicMuteState"],
  },
  {
    id: "vrchatAvatar",
    group: "vrchat",
    icon: "avatar",
    types: ["vrchatAvatarChanged"],
  },
  {
    id: "vrchatGroup",
    group: "vrchat",
    icon: "group",
    types: ["vrchatGroupChanged"],
  },
  {
    id: "devicePower",
    group: "hardware",
    icon: "base-station",
    types: ["turnedOffOpenVRDevices", "lighthouseSetPowerState"],
  },
  {
    id: "windowsPowerPolicy",
    group: "hardware",
    icon: "battery-settings",
    types: ["windowsPowerPolicySet"],
  },
  {
    id: "gpu",
    group: "hardware",
    icon: "gpu",
    types: ["gpuPowerLimitChanged", "gpuClockLimitChanged", "msiAfterburnerProfileSet"],
  },
  {
    id: "brightnessCct",
    group: "hardware",
    icon: "brightness-cct",
    types: [
      "simpleBrightnessChanged",
      "hardwareBrightnessChanged",
      "softwareBrightnessChanged",
      "cctChanged",
    ],
  },
  {
    id: "bigscreenBeyond",
    group: "hardware",
    icon: "fan",
    types: ["bsbFanSpeedChanged", "bsbLedChanged"],
  },
  {
    id: "volume",
    group: "hardware",
    icon: "volume",
    types: ["changedAudioDeviceVolume", "mutedAudioDevice", "unmutedAudioDevice"],
  },
  {
    id: "systemMic",
    group: "hardware",
    icon: "mic",
    types: ["changedSystemMicMuteState", "changedSystemMicControllerButtonBehavior"],
  },
  {
    id: "resolution",
    group: "hardware",
    icon: "resolution",
    types: ["renderResolutionChanged"],
  },
  {
    id: "shutdownSequence",
    group: "general",
    icon: "shutdown",
    types: ["shutdownSequenceStarted", "shutdownSequenceCancelled", "shutdownSequenceStepFailed"],
  },
  {
    id: "fadeDistance",
    group: "general",
    icon: "chaperone",
    types: ["chaperoneFadeDistanceChanged"],
  },
  {
    id: "frameLimiting",
    group: "general",
    icon: "monitor-gauge",
    types: ["frameLimitChanged"],
  },
  {
    id: "runCommands",
    group: "general",
    icon: "run",
    types: ["runAutomationExecuted"],
  },
];

const FILTER_GROUP_ICONS: Record<"vrchat" | "hardware" | "general", IconName> = {
  vrchat: "vrchat",
  hardware: "headset",
  general: "automations",
};

const FILTER_GROUPS = (["", "vrchat", "hardware", "general"] as const).map((id) => ({
  id,
  icon: id === "" ? undefined : FILTER_GROUP_ICONS[id],
  categories: FILTER_CATEGORIES.filter((cat) => cat.group === id),
}));

function stripMarkup(text: string): string {
  return text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
}

function formatClockTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatDateTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${month}/${day}`;
}

function eventLogEntryIcon(entry: EventLogEntry): IconName {
  switch (entry.type) {
    case "sleepModeEnabled":
      return "sleep";
    case "sleepModeDisabled":
      return "sleep-off";
    case "sleepDetectorEnableCancelled":
      return "sleep-cancelled";
    case "simpleBrightnessChanged":
    case "hardwareBrightnessChanged":
    case "softwareBrightnessChanged":
      return "brightness";
    case "cctChanged":
      return "brightness-cct";
    case "turnedOffOpenVRDevices":
      if (entry.devices === "CONTROLLER" || entry.devices === "CONTROLLERS") return "controller";
      if (entry.devices === "TRACKER" || entry.devices === "TRACKERS") return "tracker";
      return "power";
    case "lighthouseSetPowerState":
      return "base-station";
    case "shutdownSequenceStarted":
    case "shutdownSequenceStepFailed":
      return "shutdown";
    case "shutdownSequenceCancelled":
      return "shutdown-cancelled";
    case "frameLimitChanged":
      return "monitor-gauge";
    case "renderResolutionChanged":
      return "resolution";
    case "chaperoneFadeDistanceChanged":
      return "chaperone";
    case "gpuPowerLimitChanged":
    case "gpuClockLimitChanged":
    case "msiAfterburnerProfileSet":
      return "gpu";
    case "windowsPowerPolicySet":
      return "battery-settings";
    case "changedVRChatMicMuteState":
    case "changedSystemMicMuteState":
      return entry.muted ? "mic-off" : "mic";
    case "changedSystemMicControllerButtonBehavior":
      return "mic-button";
    case "changedAudioDeviceVolume":
    case "unmutedAudioDevice":
      return "volume";
    case "mutedAudioDevice":
      return "volume-off";
    case "bsbFanSpeedChanged":
      return "fan";
    case "bsbLedChanged":
      return "light-bulb";
    case "vrchatAvatarChanged":
      return "avatar";
    case "vrchatGroupChanged":
      return "group";
    case "acceptedInviteRequest":
      return "invite";
    case "declinedInviteRequest":
    case "failedInviteRequest":
    case "declinedInvite":
      return "invite-declined";
    case "statusChangedOnGeneralEvent":
    case "statusChangedOnPlayerCountChange":
      return "status";
    case "runAutomationExecuted":
      return "run";
    default:
      return "info";
  }
}

function formatSleepReason(
  direction: "sleepModeEnabled" | "sleepModeDisabled",
  reason: SleepModeStatusChangeReason
): string {
  const base = `comp.event-log-entry.type.${direction}.reason`;
  switch (reason.type) {
    case "MANUAL":
      return t(`${base}.manual`);
    case "HOTKEY":
      return t(`${base}.hotkey`);
    case "MQTT":
      return t(`${base}.mqtt`);
    case "OSC_CONTROL":
      return t(`${base}.osc-control`);
    case "AUTOMATION": {
      if (reason.automation === "SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE") {
        return t(`${base}.automation.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE.${reason.event}`, {
          name: reason.displayName,
        });
      }
      const key = `${base}.automation.${reason.automation}`;
      const translated = t(key);
      return translated === key ? t(`${base}.automation.unknown`) : translated;
    }
  }
}

function toBatteryPercent(battery: number | undefined): number {
  if (typeof battery !== "number" || !Number.isFinite(battery) || battery <= 0) return 0;
  const pct = battery <= 1 ? battery * 100 : battery;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function vrcStatusLabel(status: UserStatus, message?: string): string {
  const statusName = (() => {
    switch (status) {
      case UserStatus.Active:
        return "Online";
      case UserStatus.JoinMe:
        return "Join Me";
      case UserStatus.AskMe:
        return "Ask Me";
      case UserStatus.Busy:
        return "Do Not Disturb";
      case UserStatus.Offline:
        return "Offline";
      default:
        return "Unknown";
    }
  })();
  const trimmed = message?.trim();
  return trimmed ? `${statusName} (${trimmed})` : statusName;
}

function formatEventLogSummary(entry: EventLogEntry): {
  title: string;
  subtitle?: string;
  failureHint?: string;
} {
  const failureHint = entry.failure
    ? t(`comp.event-log-entry.failure.${entry.failure}`)
    : undefined;
  const suffix = entry.failure ? "_FAILED" : "";

  switch (entry.type) {
    case "sleepModeEnabled":
      return {
        title: t("comp.event-log-entry.type.sleepModeEnabled.title"),
        subtitle: formatSleepReason("sleepModeEnabled", entry.reason),
        failureHint,
      };
    case "sleepModeDisabled":
      return {
        title: t("comp.event-log-entry.type.sleepModeDisabled.title"),
        subtitle: formatSleepReason("sleepModeDisabled", entry.reason),
        failureHint,
      };
    case "simpleBrightnessChanged":
      return {
        title: t(
          `comp.event-log-entry.type.simpleBrightnessChanged.title.${entry.transition ? "transition" : "set"}`,
          { value: `${Math.round(entry.value)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.simpleBrightnessChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "hardwareBrightnessChanged":
      return {
        title: t(
          `comp.event-log-entry.type.hardwareBrightnessChanged.title.${entry.transition ? "transition" : "set"}`,
          { value: `${Math.round(entry.value)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.hardwareBrightnessChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "softwareBrightnessChanged":
      return {
        title: t(
          `comp.event-log-entry.type.softwareBrightnessChanged.title.${entry.transition ? "transition" : "set"}`,
          { value: `${Math.round(entry.value)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.softwareBrightnessChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "cctChanged":
      return {
        title: stripMarkup(
          t(
            `comp.event-log-entry.type.cctChanged.title.${entry.transition ? "transition" : "set"}`,
            { icon: "", temperature: Math.round(entry.value) }
          )
        ).replace(/\s+/g, " "),
        subtitle: t(`comp.event-log-entry.type.cctChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "turnedOffOpenVRDevices":
      return {
        title: t(`comp.event-log-entry.type.turnedOffOpenVRDevices.title.${entry.devices}${suffix}`),
        subtitle: t(`comp.event-log-entry.type.turnedOffOpenVRDevices.reason.${entry.reason}`, {
          threshold: entry.batteryThreshold ?? 0,
        }),
        failureHint,
      };
    case "lighthouseSetPowerState":
      return {
        title: t(
          `comp.event-log-entry.type.lighthouseSetPowerState.${entry.devices}.${entry.state}${suffix}`
        ),
        subtitle: t(`comp.event-log-entry.type.lighthouseSetPowerState.reasons.${entry.reason}`),
        failureHint,
      };
    case "shutdownSequenceStarted":
      return {
        title: t("comp.event-log-entry.type.shutdownSequenceStarted.title"),
        subtitle: t(`comp.event-log-entry.type.shutdownSequenceStarted.reason.${entry.reason}`),
        failureHint,
      };
    case "shutdownSequenceCancelled":
      return {
        title: t("comp.event-log-entry.type.shutdownSequenceCancelled.title"),
        subtitle: t(`comp.event-log-entry.type.shutdownSequenceCancelled.reason.${entry.reason}`),
        failureHint,
      };
    case "shutdownSequenceStepFailed":
      return {
        title: t(`comp.event-log-entry.type.shutdownSequenceStepFailed.title.${entry.step}_FAILED`),
        failureHint,
      };
    case "sleepDetectorEnableCancelled":
      return {
        title: t("comp.event-log-entry.type.sleepDetectorEnableCancelled.title"),
        subtitle: t("comp.event-log-entry.type.sleepDetectorEnableCancelled.subtitle"),
        failureHint,
      };
    case "frameLimitChanged":
      return {
        title: t(`comp.event-log-entry.type.frameLimitChanged.title${suffix}`, {
          appName: entry.appName,
          limit: t(entry.limit),
        }),
        subtitle: t(`comp.event-log-entry.type.frameLimitChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "renderResolutionChanged": {
      const modeKey = entry.resolution === null ? "auto" : "custom";
      return {
        title: t(
          `comp.event-log-entry.type.renderResolutionChanged.title.${modeKey}${suffix}`,
          entry.resolution === null ? undefined : { value: `${Math.round(entry.resolution)}%` }
        ),
        subtitle: t(`comp.event-log-entry.type.renderResolutionChanged.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "chaperoneFadeDistanceChanged":
      return {
        title: t(`comp.event-log-entry.type.chaperoneFadeDistanceChanged.title${suffix}`, {
          value: `${entry.fadeDistance.toFixed(2)}m`,
        }),
        subtitle: t(
          `comp.event-log-entry.type.chaperoneFadeDistanceChanged.reason.${entry.reason}`
        ),
        failureHint,
      };
    case "gpuPowerLimitChanged":
      return {
        title:
          entry.failure && !entry.device
            ? t("comp.event-log-entry.type.gpuPowerLimitChanged.title.noDevice_FAILED")
            : t(
                `comp.event-log-entry.type.gpuPowerLimitChanged.title.${entry.resetToDefault ? "reset" : "set"}${suffix}`,
                { device: entry.device, limit: `${entry.limit}W` }
              ),
        subtitle: t(`comp.event-log-entry.type.gpuPowerLimitChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "gpuClockLimitChanged":
      return {
        title:
          entry.failure && !entry.device
            ? t("comp.event-log-entry.type.gpuClockLimitChanged.title.noDevice_FAILED")
            : t(
                `comp.event-log-entry.type.gpuClockLimitChanged.title.${entry.resetToDefault ? "reset" : "set"}${suffix}`,
                { device: entry.device, limit: `${entry.maxClockMhz} MHz` }
              ),
        subtitle: t(`comp.event-log-entry.type.gpuClockLimitChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "msiAfterburnerProfileSet":
      return {
        title: t(`comp.event-log-entry.type.msiAfterburnerProfileSet.title${suffix}`, {
          profile: entry.profile,
        }),
        subtitle: t(`comp.event-log-entry.type.msiAfterburnerProfileSet.reason.${entry.reason}`),
        failureHint,
      };
    case "windowsPowerPolicySet":
      return {
        title: t(`comp.event-log-entry.type.windowsPowerPolicySet.title${suffix}`, {
          policy: entry.policyName,
        }),
        subtitle: t(`comp.event-log-entry.type.windowsPowerPolicySet.reason.${entry.reason}`),
        failureHint,
      };
    case "changedVRChatMicMuteState": {
      const state = entry.muted ? "MUTE" : "UNMUTE";
      return {
        title: t(`comp.event-log-entry.type.changedVRChatMicMuteState.title.${state}${suffix}`),
        subtitle: t(`comp.event-log-entry.type.changedVRChatMicMuteState.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "changedSystemMicMuteState": {
      const state = entry.muted ? "MUTE" : "UNMUTE";
      return {
        title: t(`comp.event-log-entry.type.changedSystemMicMuteState.title.${state}${suffix}`, {
          deviceName: entry.deviceName,
        }),
        subtitle: t(`comp.event-log-entry.type.changedSystemMicMuteState.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "changedSystemMicControllerButtonBehavior":
      return {
        title: t(
          `comp.event-log-entry.type.changedSystemMicControllerButtonBehavior.title.${entry.behavior}`
        ),
        subtitle: t(
          `comp.event-log-entry.type.changedSystemMicControllerButtonBehavior.reason.${entry.reason}`
        ),
        failureHint,
      };
    case "changedAudioDeviceVolume": {
      const devName = entry.deviceName.display || entry.deviceName.driver || "";
      return {
        title: t(`comp.event-log-entry.type.changedAudioDeviceVolume.title${suffix}`, {
          deviceName: devName,
          percentage: `${Math.round(entry.volume)}%`,
        }),
        subtitle: t(`comp.event-log-entry.type.changedAudioDeviceVolume.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "mutedAudioDevice":
    case "unmutedAudioDevice": {
      const devName = entry.deviceName.display || entry.deviceName.driver || "";
      return {
        title: t(`comp.event-log-entry.type.${entry.type}.title${suffix}`, {
          deviceName: devName,
        }),
        subtitle: t(`comp.event-log-entry.type.${entry.type}.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "bsbFanSpeedChanged": {
      const key = entry.effectiveSpeed !== entry.speed ? "adjusted" : "exact";
      return {
        title: t(`comp.event-log-entry.type.bsbFanSpeedChanged.title.${key}`, {
          setPercentage: Math.round(entry.effectiveSpeed),
          requestedPercentage: Math.round(entry.speed),
        }),
        subtitle: t(`comp.event-log-entry.type.bsbFanSpeedChanged.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "bsbLedChanged": {
      const hexColor =
        "#" +
        entry.color
          .map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0"))
          .join("")
          .toUpperCase();
      return {
        title: t("comp.event-log-entry.type.bsbLedChanged.title", { color: hexColor }),
        subtitle: t(`comp.event-log-entry.type.bsbLedChanged.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "vrchatAvatarChanged":
      return {
        title: t(`comp.event-log-entry.type.vrchatAvatarChanged.title${suffix}`, {
          avatarName: entry.avatarName,
        }),
        subtitle: t(`comp.event-log-entry.type.vrchatAvatarChanged.reason.${entry.reason}`),
        failureHint,
      };
    case "vrchatGroupChanged": {
      const titleSubkey = !entry.isClearing
        ? `set${suffix}`
        : entry.groupId
          ? `clear${suffix}`
          : "clearUnknown_FAILED";
      return {
        title: t(`comp.event-log-entry.type.vrchatGroupChanged.title.${titleSubkey}`, {
          groupName: entry.groupName || entry.groupId,
        }),
        subtitle: entry.reason
          ? t(`comp.event-log-entry.type.vrchatGroupChanged.reason.${entry.reason}`)
          : undefined,
        failureHint,
      };
    }
    case "acceptedInviteRequest": {
      const subKey =
        entry.mode === "WHITELIST"
          ? "whitelist"
          : entry.mode === "BLACKLIST"
            ? "blacklist"
            : entry.mode === "JOIN_ME"
              ? "joinMe"
              : "anyone";
      return {
        title: t("comp.event-log-entry.type.acceptedInviteRequest.title", {
          displayName: entry.displayName,
        }),
        subtitle: t(`comp.event-log-entry.type.acceptedInviteRequest.subtitle.${subKey}`),
        failureHint,
      };
    }
    case "declinedInviteRequest":
      return {
        title: t(`comp.event-log-entry.type.declinedInviteRequest.title${suffix}`, {
          displayName: entry.displayName,
        }),
        subtitle: t(`comp.event-log-entry.type.declinedInviteRequest.reason.${entry.reason}`),
        failureHint,
      };
    case "failedInviteRequest":
      return {
        title: t(`comp.event-log-entry.type.failedInviteRequest.title${suffix}`, {
          displayName: entry.displayName,
        }),
        subtitle: entry.vrchatMessage
          ? t("comp.event-log-entry.type.failedInviteRequest.subtitle.vrchatMessage", {
              message: entry.vrchatMessage,
            })
          : t("comp.event-log-entry.type.failedInviteRequest.subtitle.noMessage"),
        failureHint,
      };
    case "declinedInvite":
      return {
        title: t(`comp.event-log-entry.type.declinedInvite.title${suffix}`, {
          displayName: entry.displayName,
        }),
        subtitle: t(`comp.event-log-entry.type.declinedInvite.reason.${entry.reason}`),
        failureHint,
      };
    case "statusChangedOnGeneralEvent": {
      const oldLabel = vrcStatusLabel(entry.oldStatus, entry.oldStatusMessage);
      const newLabel = vrcStatusLabel(
        entry.newStatus ?? entry.oldStatus,
        entry.newStatusMessage ?? entry.oldStatusMessage
      );
      return {
        title: stripMarkup(
          t(`comp.event-log-entry.type.statusChangedOnGeneralEvent.title${suffix}`, {
            statusChange: `${oldLabel} -> ${newLabel}`,
          })
        ),
        subtitle: t(`comp.event-log-entry.type.statusChangedOnGeneralEvent.reason.${entry.reason}`),
        failureHint,
      };
    }
    case "statusChangedOnPlayerCountChange": {
      const oldLabel = vrcStatusLabel(entry.oldStatus, entry.oldStatusMessage);
      const newLabel = vrcStatusLabel(
        entry.newStatus ?? entry.oldStatus,
        entry.newStatusMessage ?? entry.oldStatusMessage
      );
      return {
        title: stripMarkup(
          t(`comp.event-log-entry.type.statusChangedOnPlayerCountChange.title${suffix}`, {
            statusChange: `${oldLabel} -> ${newLabel}`,
          })
        ),
        subtitle: t(
          `comp.event-log-entry.type.statusChangedOnPlayerCountChange.reason.${entry.reason}`,
          { threshold: entry.threshold }
        ),
        failureHint,
      };
    }
    case "runAutomationExecuted":
      return {
        title: t(`comp.event-log-entry.type.runAutomationExecuted.title${suffix}`, {
          automationName: entry.automationName,
        }),
        subtitle: t(`comp.event-log-entry.type.runAutomationExecuted.reason.${entry.reason}`),
        failureHint,
      };
    default: {
      const unknownType = (entry as { type?: string }).type ?? "unknown";
      return {
        title: unknownType,
        failureHint,
      };
    }
  }
}

function ovrDeviceIcon(deviceClass: OVRDevice["class"]): IconName {
  switch (deviceClass) {
    case "HMD":
      return "headset";
    case "Controller":
      return "controller";
    case "GenericTracker":
      return "tracker";
    default:
      return "device";
  }
}

function ovrDeviceCategoryLabel(deviceClass: OVRDevice["class"]): string {
  switch (deviceClass) {
    case "HMD":
      return t("comp.device-list.category.HMD");
    case "Controller":
      return t("comp.device-list.category.Controller");
    case "GenericTracker":
      return t("comp.device-list.category.GenericTracker");
    default:
      return t("comp.device-list.category.other");
  }
}

function ovrDeviceDisplayName(device: OVRDevice): string {
  const known = getKnownDeviceById(getIdForOpenVRDevice(device));
  return known?.nickname ?? device.modelNumber ?? device.serialNumber ?? ovrDeviceCategoryLabel(device.class);
}

function ovrDeviceSubtitle(device: OVRDevice): string | null {
  const displayName = ovrDeviceDisplayName(device);
  const roleKey = `comp.device-list.deviceRole.${device.role}`;
  if (hasTranslation(roleKey)) {
    const roleLabel = t(roleKey);
    if (roleLabel !== displayName) return roleLabel;
  }
  if (device.serialNumber && device.serialNumber !== displayName) {
    return device.serialNumber;
  }
  return null;
}

function lighthouseDisplayName(device: LighthouseDevice): string {
  const known = getKnownDeviceById(getIdForLighthouseDevice(device));
  return known?.nickname ?? device.deviceName;
}

function lighthouseDotStatus(state: LighthouseDevice["powerState"]): StatusDotKind {
  switch (state) {
    case "on":
      return "success";
    case "booting":
      return "warning";
    case "sleep":
    case "standby":
    default:
      return "offline";
  }
}

/** Overview dashboard with 2-column full-height layout: Sleep Mode hero + Event Log on the left, fixed 225px DeviceList on the right. */
export function OverviewPage(props: OverviewPageProps) {
  const visibleLogCount = signal(15);
  const illustrationHovered = signal(false);
  const bulkPoweringOff = signal(false);
  const filterPopoverOpen = signal(false);
  const filterHover = signal(false);
  const clearHover = signal(false);

  const navigate = (id: RouteId, deviceId?: string) => {
    if (props.onNavigate) {
      props.onNavigate(id, deviceId);
    } else {
      navigateTo(id, deviceId);
    }
  };

  const sleepPrepAvailable = computed(() =>
    computeSleepPreparationAvailable(automationConfigs())
  );

  const illustrationVariant = computed(() => {
    if (sleepMode()) {
      return illustrationHovered() ? "peek" : "sleep";
    }
    return illustrationHovered() ? "awake-hover" : "awake";
  });

  const illustrationScale = createAnimatedValue(1);
  let lastSleepMode: boolean | null = null;
  effect(() => {
    const active = sleepMode();
    if (lastSleepMode === null) {
      lastSleepMode = active;
      return;
    }
    if (lastSleepMode === active) return;
    lastSleepMode = active;
    if (reduceMotion()) {
      illustrationScale.set(1);
      return;
    }
    void illustrationScale.keyframes(
      [
        { offset: 0, value: 1 },
        { offset: 0.5, value: 1.1 },
        { offset: 1, value: 1 },
      ],
      { duration: 150, easing: "easeInOut" }
    );
  });
  cleanup(() => {
    void illustrationScale.stop();
  });

  const setButtonHover = (target: { set: (value: boolean) => void }, hovered: boolean) => {
    animateLayoutChange(180);
    target.set(hovered);
  };

  const hiddenEventTypes = computed(() => new Set(appSettings().eventLogTypesHidden));

  const isCategoryHidden = (category: EventFilterCategory): boolean => {
    const hidden = hiddenEventTypes();
    return category.types.every((type) => hidden.has(type));
  };

  const hiddenFilterCategories = computed(() =>
    FILTER_CATEGORIES.filter((cat) => isCategoryHidden(cat))
  );

  const categoryEventCounts = computed<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    const typeCounts = new Map<EventLogType, number>();
    for (const entry of eventLog().logs) {
      typeCounts.set(entry.type, (typeCounts.get(entry.type) ?? 0) + 1);
    }
    for (const cat of FILTER_CATEGORIES) {
      let total = 0;
      for (const type of cat.types) {
        total += typeCounts.get(type) ?? 0;
      }
      counts[cat.id] = total;
    }
    return counts;
  });

  const toggleFilterCategory = (category: EventFilterCategory) => {
    const next = new Set(appSettings().eventLogTypesHidden);
    const hide = !isCategoryHidden(category);
    for (const type of category.types) {
      if (hide) next.add(type);
      else next.delete(type);
    }
    updateAppSettings({ eventLogTypesHidden: Array.from(next) });
  };

  const toggleFilterGroup = (categories: readonly EventFilterCategory[]) => {
    const allShown = categories.every((cat) => !isCategoryHidden(cat));
    const next = new Set(appSettings().eventLogTypesHidden);
    for (const cat of categories) {
      for (const type of cat.types) {
        if (allShown) next.add(type);
        else next.delete(type);
      }
    }
    updateAppSettings({ eventLogTypesHidden: Array.from(next) });
  };

  const showAllEventCategories = () => {
    updateAppSettings({ eventLogTypesHidden: [] });
  };

  const connectedOvrDevices = computed<OVRDevice[]>(() =>
    openvrDevices().filter((device) => {
      if (!device.isConnected) return false;
      if (
        device.class !== "HMD" &&
        device.class !== "Controller" &&
        device.class !== "GenericTracker"
      ) {
        return false;
      }
      const known = getKnownDeviceById(getIdForOpenVRDevice(device));
      return !known?.disabled;
    })
  );

  const ovrCategories = computed<Array<{ deviceClass: OVRDeviceClass; devices: OVRDevice[] }>>(() => {
    const connected = connectedOvrDevices();
    return OVR_CATEGORY_ORDER.map((deviceClass) => ({
      deviceClass,
      devices: connected.filter((d) => d.class === deviceClass),
    })).filter((group) => group.devices.length > 0);
  });

  const powerableOvrDevices = computed<OVRDevice[]>(() =>
    connectedOvrDevices().filter((device) => device.canPowerOff)
  );

  const activeLighthouses = computed<LighthouseDevice[]>(() => enabledLighthouseDevices());

  const totalConnectedDevices = computed(
    () => connectedOvrDevices().length + activeLighthouses().length
  );

  const shownLogEntries = computed<EventLogEntry[]>(() =>
    visibleEventLogEntries().slice(0, visibleLogCount())
  );

  const clearLogConfirmOpen = signal(false);

  const handleTurnOffOvrDevices = async (devices: readonly OVRDevice[]) => {
    const targets = devices.filter((device) => device.canPowerOff && !device.isTurningOff);
    if (targets.length === 0 || bulkPoweringOff()) return;
    bulkPoweringOff.set(true);
    try {
      const dispatched = await turnOffOvrDevices(targets);
      if (dispatched.length > 0) {
        logTurnedOffOpenVRDevices(dispatched, "MANUAL", { allDevices: targets });
      }
      const dispatchedIndices = new Set(dispatched.map((d) => d.index));
      const failed = targets.filter((d) => !dispatchedIndices.has(d.index));
      if (failed.length > 0) {
        logTurnedOffOpenVRDevices(failed, "MANUAL", {
          allDevices: targets,
          failure: powerOffFailureForOvrDevices(failed),
        });
      }
    } finally {
      bulkPoweringOff.set(false);
    }
  };

  const handleTurnOffAllOvrDevices = () => handleTurnOffOvrDevices(powerableOvrDevices());

  return (
    <View testID="overview-page" class="flex-1 min-h-0 flex-row gap-3 bg-surface-0">
      {/* Left column: Sleep Mode hero card + Event Log pane */}
      <View testID="overview-main-col" class="flex-1 min-w-0 min-h-0 flex-col gap-3">
        {/* Top .sleep-mode hero card */}
        <View
          testID="overview-sleep-card"
          class="shrink-0 rounded-(--radius) overflow-hidden bg-surface-1 border-[3px] border-surface-1 flex-col relative"
        >
          <View class="pt-6 px-6 pb-4 pr-[185px] flex-col gap-0.5">
            <Text class="text-[15px] font-light text-foreground/75">
              {t("overview.sleep-mode.label")}
            </Text>
            <Text
              testID="overview-sleep-status"
              class="text-[30px] leading-tight font-normal text-foreground"
            >
              {sleepMode()
                ? t("overview.sleep-mode.active")
                : t("overview.sleep-mode.inactive")}
            </Text>
          </View>

          <View
            testID="overview-sleep-actions"
            class={`rounded-(--radius) px-3 py-3 pr-[185px] flex-row items-center gap-3 transition-[background-color] duration-150 ease-out motion-reduce:transition-none ${
              sleepMode() ? "bg-primary/60" : "bg-surface-0"
            }`}
          >
            <BaseButton
              testID="overview-sleep-toggle"
              class={`h-9 px-4 rounded-(--radius) items-center justify-center ${
                sleepMode()
                  ? "bg-surface-0 hover:bg-surface-1"
                  : "bg-primary hover:bg-primary/90"
              } active:opacity-80 ${focusRing} ${controlMotion}`}
              accessibilityLabel={
                sleepMode()
                  ? t("overview.sleep-mode.deactivate")
                  : t("overview.sleep-mode.activate")
              }
              onPress={() => toggleSleepMode({ type: "MANUAL" })}
            >
              <Text
                class={`text-(length:--type-sm) font-medium ${
                  sleepMode() ? "text-foreground" : "text-primary-foreground"
                }`}
              >
                {sleepMode()
                  ? t("overview.sleep-mode.deactivate")
                  : t("overview.sleep-mode.activate")}
              </Text>
            </BaseButton>

            <If when={!sleepMode()}>
              <BaseButton
                testID="overview-sleep-prep-btn"
                disabled={!sleepPrepAvailable() || sleepPreparationTimedOut()}
                class={`h-9 px-4 rounded-(--radius) bg-surface-0 hover:bg-surface-1 active:opacity-80 disabled:opacity-50 flex-row items-center justify-center gap-2 ${focusRing} ${controlMotion}`}
                accessibilityLabel={t("overview.sleep-preparation.activate")}
                tooltip={
                  !sleepPrepAvailable() ? (
                    <Tooltip label={t("overview.sleep-preparation.disabledTooltip")} />
                  ) : undefined
                }
                onPress={() => {
                  prepareForSleep();
                }}
              >
                <If when={sleepPreparationTimedOut()}>
                  <Spinner size={14} />
                </If>
                <Text class="text-(length:--type-sm) font-normal text-foreground">
                  {t("overview.sleep-preparation.activate")}
                </Text>
              </BaseButton>
            </If>
          </View>

          <View
            testID="overview-sleep-illustration"
            role="button"
            accessible
            accessibilityLabel={
              sleepMode()
                ? t("overview.sleep-mode.deactivate")
                : t("overview.sleep-mode.activate")
            }
            class="absolute inset-y-0 right-0 w-[186px] py-1.5 px-3 items-center justify-center cursor-pointer active:opacity-80 transition-[opacity] duration-150 ease-in-out motion-reduce:transition-none"
            style={{ transformOrigin: "75% 50%", transform: [{ scale: illustrationScale }] }}
            onMouseEnter={() => illustrationHovered.set(true)}
            onMouseLeave={() => illustrationHovered.set(false)}
            onPress={() => toggleSleepMode({ type: "MANUAL" })}
          >
            <Each of={ILLUSTRATION_VARIANTS} key={(item) => item.key}>
              {(item) => (
                <View
                  style={{ pointerEvents: "none" }}
                  class={`absolute inset-0 items-center justify-center transition-[opacity] duration-150 ease-in-out motion-reduce:transition-none ${
                    illustrationVariant() === item().key ? "opacity-100" : "opacity-0"
                  }`}
                >
                  <Image
                    testID={`overview-sleep-illustration-${item().key}`}
                    src={HolidaySeason() ? item().holiday : item().src}
                    class="w-[162px] h-[148px]"
                    style={{ objectFit: "contain" }}
                  />
                </View>
              )}
            </Each>
          </View>
        </View>

        {/* Bottom Event Log pane */}
        <View
          testID="overview-event-log-card"
          class="flex-1 min-h-0 bg-surface-1 rounded-(--radius) overflow-hidden flex-col"
        >
          <View class="shrink-0 min-h-[42px] px-4 py-2 bg-surface-2 border-b border-surface-3 flex-row items-center justify-between gap-2">
            <Text
              role="header"
              class="min-w-0 flex-1 truncate text-[18px] font-medium text-foreground"
            >
              {t("comp.event-log.title")}
            </Text>

            <View class="flex-row items-center gap-2 shrink-0">
              <Popover
                open={filterPopoverOpen()}
                onOpenChange={(event) => filterPopoverOpen.set(event.open)}
                placement="bottom"
                align="end"
                offset={6}
                popupClass="w-[290px] p-0 gap-0 overflow-hidden"
                trigger={
                  <BaseButton
                    testID="overview-filter-log-btn"
                    class={`h-7 px-2.5 rounded-(--radius) bg-surface-0 hover:bg-surface-1 active:opacity-80 border ${
                      hiddenFilterCategories().length > 0
                        ? "border-primary"
                        : "border-transparent"
                    } flex-row items-center justify-center gap-1.5 ${focusRing} ${controlMotion}`}
                    accessibilityLabel={t("comp.event-log.openFilters")}
                    onMouseEnter={() => setButtonHover(filterHover, true)}
                    onMouseLeave={() => setButtonHover(filterHover, false)}
                  >
                    <Icon name="filter" size={13} />
                    <If
                      when={hiddenFilterCategories().length > 0}
                      else={
                        <If when={filterHover()}>
                          <Text class="text-xs text-text-2">
                            {t("comp.event-log.openFilters")}
                          </Text>
                        </If>
                      }
                    >
                      <Text class="text-xs text-text-2">
                        {t("comp.event-log.filters.hiddenCount", {
                          count: hiddenFilterCategories().length,
                        })}
                      </Text>
                    </If>
                  </BaseButton>
                }
              >
                <View testID="overview-filter-popover" class="flex-col">
                  <View class="px-3.5 py-2.5 border-b border-surface-3 bg-surface-2">
                    <Text class="text-(length:--type-sm) font-medium text-foreground">
                      {t("comp.event-log.filters.title")}
                    </Text>
                  </View>

                  <Scroll class="max-h-[340px]" contentClass="py-1.5">
                    <Each of={FILTER_GROUPS} key={(group) => group.id || "root"}>
                      {(group) => (
                        <View class="flex-col">
                          <If when={group().id !== ""}>
                            <View class="px-3.5 pt-2.5 pb-1 flex-row items-center justify-between gap-2">
                              <View class="flex-row items-center gap-2 min-w-0 flex-1">
                                <If when={group().icon !== undefined}>
                                  <Icon name={group().icon!} size={13} />
                                </If>
                                <Text class="truncate text-xs font-medium text-text-3">
                                  {t(`comp.event-log.filters.groups.${group().id}`)}
                                </Text>
                              </View>
                              <BaseButton
                                testID={`overview-filter-group-${group().id}`}
                                class={`px-1 py-0.5 rounded-sm hover:bg-surface-3 active:opacity-80 ${focusRing} ${controlMotion}`}
                                onPress={() => toggleFilterGroup(group().categories)}
                              >
                                <Text class="text-xs text-primary">
                                  {group().categories.every((cat) => !isCategoryHidden(cat))
                                    ? t("comp.event-log.filters.hideAll")
                                    : t("comp.event-log.filters.showAll")}
                                </Text>
                              </BaseButton>
                            </View>
                          </If>

                          <Each of={group().categories} key={(cat) => cat.id}>
                            {(cat) => {
                              const hidden = () => isCategoryHidden(cat());
                              const count = () => categoryEventCounts()[cat().id] ?? 0;
                              return (
                                <BaseButton
                                  testID={`overview-filter-cat-${cat().id}`}
                                  class={`w-full px-3.5 py-1.5 hover:bg-surface-2 active:opacity-80 flex-row items-center justify-between gap-2 ${focusRing} ${controlMotion}`}
                                  onPress={() => toggleFilterCategory(cat())}
                                >
                                  <View class="flex-row items-center gap-2 min-w-0 flex-1">
                                    <Icon
                                      name={cat().icon}
                                      size={14}
                                      class={hidden() ? "opacity-40" : ""}
                                    />
                                    <Text
                                      class={`truncate text-(length:--type-sm) ${
                                        hidden() ? "text-text-4" : "text-foreground"
                                      }`}
                                    >
                                      {t(`comp.event-log.filters.categories.${cat().id}`)}
                                    </Text>
                                  </View>
                                  <View class="flex-row items-center gap-2 shrink-0">
                                    <If when={count() > 0}>
                                      <Text class="font-mono text-xs tabular-nums text-text-4">
                                        {String(count())}
                                      </Text>
                                    </If>
                                    <View
                                      class={`w-7 h-4 rounded-full p-0.5 flex-row items-center transition-[background-color] duration-150 ease-out motion-reduce:transition-none ${
                                        hidden() ? "bg-surface-4" : "bg-primary"
                                      }`}
                                    >
                                      <View
                                        class={`size-3 rounded-full bg-primary-foreground transition-[transform] duration-150 ease-out motion-reduce:transition-none ${
                                          hidden() ? "translate-x-0" : "translate-x-3"
                                        }`}
                                      />
                                    </View>
                                  </View>
                                </BaseButton>
                              );
                            }}
                          </Each>
                        </View>
                      )}
                    </Each>
                  </Scroll>

                  <View class="px-3.5 py-2 border-t border-surface-3 bg-surface-2 flex-row items-center justify-between gap-2">
                    <Text class="text-xs text-text-3">
                      {t("comp.event-log.filters.shownCount", {
                        shown: FILTER_CATEGORIES.length - hiddenFilterCategories().length,
                        total: FILTER_CATEGORIES.length,
                      })}
                    </Text>
                    <BaseButton
                      testID="overview-filter-show-all-btn"
                      class={`px-1 py-0.5 rounded-sm hover:bg-surface-3 active:opacity-80 ${focusRing} ${controlMotion}`}
                      onPress={showAllEventCategories}
                    >
                      <Text class="text-xs text-primary">
                        {t("comp.event-log.filters.showEverything")}
                      </Text>
                    </BaseButton>
                  </View>
                </View>
              </Popover>

              <BaseButton
                testID="overview-clear-log-btn"
                disabled={visibleEventLogEntries().length === 0}
                class={`h-7 px-2.5 rounded-(--radius) bg-surface-0 hover:bg-surface-1 active:opacity-80 disabled:opacity-40 border border-transparent flex-row items-center justify-center gap-1.5 ${focusRing} ${controlMotion}`}
                accessibilityLabel={t("comp.event-log.clearLog")}
                onMouseEnter={() => setButtonHover(clearHover, true)}
                onMouseLeave={() => setButtonHover(clearHover, false)}
                onPress={() => clearLogConfirmOpen.set(true)}
              >
                <Icon name="close" size={12} />
                <If when={clearHover()}>
                  <Text class="text-xs text-text-2">{t("comp.event-log.clearLog")}</Text>
                </If>
              </BaseButton>
            </View>
          </View>

          <If when={hiddenFilterCategories().length > 0}>
            <View
              testID="overview-event-log-hidden-bar"
              class="shrink-0 px-4 py-1.5 bg-surface-1 border-b border-surface-3 flex-row items-center justify-between gap-2"
            >
              <View class="flex-row items-center gap-1.5 min-w-0 flex-1 flex-wrap">
                <Text class="text-xs text-text-3">{t("comp.event-log.filters.hiding")}</Text>
                <Each of={hiddenFilterCategories()} key={(cat) => cat.id}>
                  {(cat) => (
                    <Icon
                      name={cat().icon}
                      size={13}
                      class="opacity-50"
                      accessibilityLabel={t(`comp.event-log.filters.categories.${cat().id}`)}
                    />
                  )}
                </Each>
              </View>
              <BaseButton
                testID="overview-event-log-unhide-btn"
                class={`px-1 py-0.5 rounded-sm hover:bg-surface-2 active:opacity-80 shrink-0 ${focusRing} ${controlMotion}`}
                onPress={showAllEventCategories}
              >
                <Text class="text-xs text-primary">{t("comp.event-log.filters.showAll")}</Text>
              </BaseButton>
            </View>
          </If>

          <Scroll
            testID="overview-event-log-scroll"
            class="flex-1 min-h-0 bg-surface-1"
            contentClass="grow"
          >
            <If
              when={shownLogEntries().length > 0}
              else={
                <View
                  testID="overview-event-log-empty"
                  class="flex-1 items-center justify-center gap-2 py-8 px-4"
                >
                  <Icon name="info" size={28} />
                  <Text class="text-center text-(length:--type-sm) text-text-2">
                    {t("comp.event-log.no-logs")}
                  </Text>
                </View>
              }
            >
              <Each of={shownLogEntries()} key={(entry) => entry.id}>
                {(entry) => {
                  const summary = () => formatEventLogSummary(entry());
                  return (
                    <View
                      testID={`overview-event-entry-${entry().id}`}
                      class="px-4 py-2.5 border-b border-surface-3 flex-row items-center gap-3"
                    >
                      <View class="relative size-8 shrink-0 rounded-full bg-surface-3 items-center justify-center">
                        <Icon name={eventLogEntryIcon(entry())} size={16} />
                        <If when={entry().failure !== undefined}>
                          <View class="absolute -right-0.5 -bottom-0.5">
                            <Icon name="warning" size={12} mono tone="warning" />
                          </View>
                        </If>
                      </View>
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-(length:--type-sm) font-normal text-foreground leading-snug">
                          {summary().title}
                        </Text>
                        <If when={summary().subtitle !== undefined}>
                          <Text class="text-(length:--type-xs) text-text-3">
                            {summary().subtitle}
                          </Text>
                        </If>
                        <If when={summary().failureHint !== undefined}>
                          <Text class="text-(length:--type-xs) text-destructive">
                            {summary().failureHint}
                          </Text>
                        </If>
                      </View>
                      <View class="shrink-0 items-end gap-0.5">
                        <Text class="font-mono text-(length:--type-xs) tabular-nums text-text-3">
                          {formatClockTimestamp(entry().time)}
                        </Text>
                        <Text class="font-mono text-[11px] tabular-nums text-text-4">
                          {formatDateTimestamp(entry().time)}
                        </Text>
                      </View>
                    </View>
                  );
                }}
              </Each>

              <If when={visibleEventLogEntries().length > visibleLogCount()}>
                <View class="py-3 items-center justify-center">
                  <BaseButton
                    testID="overview-event-log-more-btn"
                    class={`rounded-full bg-surface-3 hover:bg-surface-4 active:bg-surface-2 px-4 py-1.5 ${focusRing} ${controlMotion}`}
                    onPress={() => visibleLogCount.update((n) => n + 15)}
                  >
                    <Text class="text-(length:--type-sm) text-foreground">
                      {t("comp.event-log.show-more")}
                    </Text>
                  </BaseButton>
                </View>
              </If>
            </If>
          </Scroll>
        </View>
      </View>

      {/* Right column: 225px DeviceList pane */}
      <View
        testID="overview-device-list"
        class="w-[225px] shrink-0 min-h-0 bg-surface-1 rounded-(--radius) overflow-hidden flex-col"
      >
        <View class="shrink-0 min-h-[42px] px-4 py-2 bg-surface-2 border-b border-surface-3 flex-row items-center justify-between gap-2">
          <Text
            role="header"
            class="min-w-0 flex-1 truncate text-[18px] font-medium text-foreground"
          >
            {t("comp.device-list.title")}
          </Text>
          <If when={powerableOvrDevices().length > 0}>
            <BaseButton
              testID="overview-devices-poweroff-all-btn"
              disabled={bulkPoweringOff() || powerableOvrDevices().every((d) => d.isTurningOff)}
              class={`h-7 pl-1.5 pr-1 rounded-sm bg-surface-1 hover:bg-surface-3 active:opacity-80 disabled:opacity-50 border border-surface-3 flex-row items-center gap-1 ${focusRing} ${controlMotion}`}
              accessibilityLabel={t("device-manager.actions.powerOff")}
              tooltip={<Tooltip label={t("device-manager.actions.powerOff")} />}
              onPress={() => void handleTurnOffAllOvrDevices()}
            >
              <Icon name="controller" size={14} />
              <Icon name="tracker" size={14} />
              <View class="size-5 rounded-sm bg-destructive/20 items-center justify-center">
                <If
                  when={bulkPoweringOff()}
                  else={<Icon name="power" size={12} mono tone="destructive" />}
                >
                  <Spinner size={11} />
                </If>
              </View>
            </BaseButton>
          </If>
        </View>

        <Scroll
          testID="overview-device-list-scroll"
          class="flex-1 min-h-0 bg-surface-1"
          contentClass="pb-2 grow"
        >
          <If
            when={totalConnectedDevices() > 0}
            else={
              <View
                testID="overview-devices-empty"
                class="flex-1 items-center justify-center gap-2 py-8 px-4"
              >
                <Icon name="info" size={28} />
                <Text class="text-center text-(length:--type-sm) text-text-2">
                  {t("comp.device-list.noDevices")}
                </Text>
              </View>
            }
          >
            <Each of={ovrCategories()} key={(group) => group.deviceClass}>
              {(group) => {
                const powerableInGroup = () => group().devices.filter((d) => d.canPowerOff);
                return (
                  <View class="flex-col">
                    <View class="min-h-[34px] px-4 py-1.5 flex-row items-center justify-between gap-2">
                      <Text class="text-(length:--type-sm) font-normal text-text-2">
                        {ovrDeviceCategoryLabel(group().deviceClass)}
                      </Text>
                      <If when={powerableInGroup().length > 1}>
                        <IconButton
                          testID={`overview-category-poweroff-${group().deviceClass}`}
                          icon="power"
                          size="sm"
                          variant="ghost"
                          disabled={bulkPoweringOff() || powerableInGroup().every((d) => d.isTurningOff)}
                          accessibilityLabel={`${t("device-manager.actions.powerOff")} ${ovrDeviceCategoryLabel(group().deviceClass)}`}
                          onPress={() => void handleTurnOffOvrDevices(powerableInGroup())}
                        />
                      </If>
                    </View>
                  <Each
                    of={group().devices}
                    key={(device) => `ovr-${device.index}-${device.serialNumber ?? ""}`}
                  >
                    {(device) => {
                      const displayName = () => ovrDeviceDisplayName(device());
                      const subtitle = () => ovrDeviceSubtitle(device());
                      const hasBattery = () =>
                        Boolean(device().providesBatteryStatus) && device().battery >= 0;
                      const pct = () => toBatteryPercent(device().battery);
                      const isLow = () => !device().isCharging && pct() < LOW_BATTERY_PERCENTAGE;

                      return (
                        <View
                          testID={`overview-ovr-device-${device().index}`}
                          class="bg-surface-2 mb-1.5 overflow-hidden"
                        >
                          <View class="px-3 py-2.5 flex-row items-center justify-between gap-2">
                            <View
                              role="button"
                              accessible
                              accessibilityLabel={displayName()}
                              class="min-w-0 flex-1 flex-row items-center gap-2.5 cursor-pointer"
                              onPress={() =>
                                navigate("deviceDetail", getIdForOpenVRDevice(device()))
                              }
                            >
                              <Icon
                                name={ovrDeviceIcon(device().class)}
                                size={18}
                                mirrored={
                                  device().class === "Controller" && device().role === "RightHand"
                                }
                              />
                              <View class="min-w-0 flex-1">
                                <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                  {displayName()}
                                </Text>
                                <If when={subtitle() !== null}>
                                  <Text class="truncate text-(length:--type-xs) text-text-3">
                                    {subtitle()!}
                                  </Text>
                                </If>
                              </View>
                            </View>

                            <If when={Boolean(device().canPowerOff)}>
                              <IconButton
                                testID={`overview-ovr-poweroff-${device().index}`}
                                icon="power"
                                size="sm"
                                variant="ghost"
                                disabled={device().isTurningOff}
                                loading={device().isTurningOff}
                                accessibilityLabel={`${t("device-manager.actions.powerOff")} ${displayName()}`}
                                onPress={() => {
                                  void turnOffOvrDeviceForUser(device(), displayName());
                                }}
                              />
                            </If>
                          </View>

                          <If when={hasBattery()}>
                            <View class="bg-surface-3">
                              <View class="h-[3px] w-full bg-surface-1 overflow-hidden">
                                <View
                                  class={`h-full transition-[background-color] duration-150 ease-out motion-reduce:transition-none ${
                                    isLow() ? "bg-destructive" : "bg-primary"
                                  }`}
                                  style={{ width: `${pct()}%` }}
                                />
                              </View>
                              <View class="px-3 py-1 flex-row items-center justify-end gap-1.5">
                                <Text class="font-mono text-(length:--type-xs) tabular-nums text-text-2">
                                  {`${pct()}%`}
                                </Text>
                                <Icon
                                  name={device().isCharging ? "battery" : "battery-level"}
                                  size={13}
                                  tone={
                                    device().isCharging
                                      ? "success"
                                      : isLow()
                                        ? "destructive"
                                        : undefined
                                  }
                                />
                              </View>
                            </View>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                  </View>
                );
              }}
            </Each>

            <If when={activeLighthouses().length > 0}>
              <View class="flex-col">
                <View class="min-h-[34px] px-4 py-1.5 flex-row items-center">
                  <Text class="text-(length:--type-sm) font-normal text-text-2">
                    {t("comp.device-list.category.Lighthouse")}
                  </Text>
                </View>
                <Each of={activeLighthouses()} key={(device) => `lh-${device.id}`}>
                  {(device) => {
                    const displayName = () => lighthouseDisplayName(device());
                    const isOn = () =>
                      device().powerState === "on" || device().powerState === "booting";
                    const canControl = () =>
                      appSettings().lighthousePowerControl && !deviceNeedsIdentifier(device());

                    return (
                      <View
                        testID={`overview-lh-device-${device().id}`}
                        class="bg-surface-2 mb-1.5 overflow-hidden"
                      >
                        <View class="px-3 py-2.5 flex-row items-center justify-between gap-2">
                          <View
                            role="button"
                            accessible
                            accessibilityLabel={displayName()}
                            class="min-w-0 flex-1 flex-row items-center gap-2.5 cursor-pointer"
                            onPress={() =>
                              navigate("deviceDetail", getIdForLighthouseDevice(device()))
                            }
                          >
                            <Icon name="base-station" size={18} />
                            <View class="min-w-0 flex-1">
                              <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                {displayName()}
                              </Text>
                              <If when={displayName() !== device().deviceName}>
                                <Text class="truncate text-(length:--type-xs) text-text-3">
                                  {device().deviceName}
                                </Text>
                              </If>
                            </View>
                          </View>

                          <If when={canControl()}>
                            <View class="flex-row items-center gap-0.5">
                              <IconButton
                                testID={`overview-lh-power-${device().id}`}
                                icon="power"
                                size="sm"
                                variant={isOn() ? "ghost" : "secondary"}
                                loading={device().transitioningToPowerState !== undefined}
                                accessibilityLabel={
                                  isOn()
                                    ? `${t("device-manager.actions.powerOff")} ${displayName()}`
                                    : `${t("device-manager.actions.powerOn")} ${displayName()}`
                                }
                                onPress={() => {
                                  const nextState = isOn()
                                    ? appSettings().lighthousePowerOffState
                                    : "on";
                                  void setLighthousePowerStateForUser(
                                    device(),
                                    nextState,
                                    displayName()
                                  );
                                }}
                              />
                              <Menu
                                placement="bottom"
                                align="end"
                                trigger={
                                  <IconButton
                                    testID={`overview-lh-force-menu-${device().id}`}
                                    icon="more-vertical"
                                    size="sm"
                                    variant="ghost"
                                    accessibilityLabel={`Force state ${displayName()}`}
                                  />
                                }
                              >
                                <MenuItem
                                  icon="power"
                                  label={t("comp.device-list.lighthouseStatus.on")}
                                  onSelect={() => {
                                    void setLighthousePowerStateForUser(
                                      device(),
                                      "on",
                                      displayName()
                                    );
                                  }}
                                />
                                <If when={device().deviceType === "lighthouseV2"}>
                                  <MenuItem
                                    icon="hourglass"
                                    label={t("comp.device-list.lighthouseStatus.standby")}
                                    onSelect={() => {
                                      void setLighthousePowerStateForUser(
                                        device(),
                                        "standby",
                                        displayName()
                                      );
                                    }}
                                  />
                                </If>
                                <MenuItem
                                  icon="sleep"
                                  label={t("comp.device-list.lighthouseStatus.sleep")}
                                  onSelect={() => {
                                    void setLighthousePowerStateForUser(
                                      device(),
                                      "sleep",
                                      displayName()
                                    );
                                  }}
                                />
                              </Menu>
                            </View>
                          </If>
                        </View>

                        <View class="px-3 py-1 bg-surface-3 flex-row items-center justify-between gap-2">
                          <View class="flex-row items-center gap-1.5 min-w-0">
                            <StatusDot
                              status={lighthouseDotStatus(device().powerState)}
                              size="sm"
                            />
                            <Text class="truncate text-(length:--type-xs) text-text-2">
                              {t(`comp.device-list.lighthouseStatus.${device().powerState}`)}
                            </Text>
                          </View>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </If>
        </Scroll>

        <View class="shrink-0 bg-surface-1 border-t border-surface-3 p-2.5">
          <BaseButton
            testID="overview-manage-devices-btn"
            class={`w-full rounded-(--radius) bg-surface-2 hover:bg-surface-3 active:opacity-80 border border-surface-3 px-3.5 py-2.5 flex-row items-center justify-between gap-2.5 ${focusRing} ${controlMotion}`}
            accessibilityLabel={t("comp.dashboard-navbar.deviceManager")}
            onPress={() => navigate("deviceManager")}
          >
            <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
              <Icon name="controller" size={16} />
              <Text class="truncate text-(length:--type-sm) font-normal text-text-2">
                {t("comp.dashboard-navbar.deviceManager")}
              </Text>
            </View>
            <Icon name="chevron-right" size={12} mono tone="muted-foreground" class="opacity-70" />
          </BaseButton>
        </View>
      </View>

      <AlertDialog
        open={clearLogConfirmOpen()}
        title={t("comp.event-log.clearLogModal.title")}
        description={t("comp.event-log.clearLogModal.message")}
        cancelLabel={t("shared.modals.cancel")}
        confirmLabel={t("comp.event-log.clearLog")}
        destructive
        onCancel={() => clearLogConfirmOpen.set(false)}
        onConfirm={() => {
          clearLogConfirmOpen.set(false);
          void clearEventLog().catch(() => {
            showToast(t("toasts.clearEventLogFailed"), { tone: "destructive" });
          });
        }}
      />
    </View>
  );
}
