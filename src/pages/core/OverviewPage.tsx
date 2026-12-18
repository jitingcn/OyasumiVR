import { computed, Image, Scroll, signal, Text, View } from "nsh";
import illustrationAwakeHover from "../../../assets/images/illustration_awake-hover.png";
import illustrationAwake from "../../../assets/images/illustration_awake.png";
import illustrationPeek from "../../../assets/images/illustration_peek.png";
import illustrationSleep from "../../../assets/images/illustration_sleep.png";
import type { RouteId } from "../../contracts/routes";
import { hasTranslation, t } from "../../i18n";
import {
  UserStatus,
  type EventLogEntry,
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
  getIdForLighthouseDevice,
  getIdForOpenVRDevice,
  getKnownDeviceById,
  lastSleepModeTransition,
  logTurnedOffOpenVRDevices,
  navigateTo,
  openvrDevices,
  powerOffFailureForOvrDevices,
  prepareForSleep,
  setLighthousePowerStateForUser,
  sleepMode,
  sleepPreparationTimedOut,
  toggleSleepMode,
  turnOffOvrDeviceForUser,
  turnOffOvrDevices,
  visibleEventLogEntries,
} from "../../services";
import {
  Badge,
  Button,
  Icon,
  IconButton,
  StatusDot,
  Tooltip,
  type IconName,
  type IconTone,
  type StatusDotKind,
} from "../../ui";

export interface OverviewPageProps {
  onNavigate?: (id: RouteId, deviceId?: string) => void;
}

const OVR_CATEGORY_ORDER: readonly OVRDeviceClass[] = ["HMD", "Controller", "GenericTracker"];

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

function batteryTone(battery: number, isCharging?: boolean): IconTone {
  if (isCharging) return "success";
  const pct = toBatteryPercent(battery);
  if (pct <= 20) return "destructive";
  if (pct <= 40) return "warning";
  return "foreground";
}

/** Overview dashboard with 2-column full-height layout: Sleep Mode hero + Event Log on the left, fixed 225px DeviceList on the right. */
export function OverviewPage(props: OverviewPageProps) {
  const visibleLogCount = signal(15);
  const illustrationHovered = signal(false);
  const bulkPoweringOff = signal(false);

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

  const illustrationSrc = computed(() => {
    if (sleepMode()) {
      return illustrationHovered() ? illustrationPeek : illustrationSleep;
    }
    return illustrationHovered() ? illustrationAwakeHover : illustrationAwake;
  });

  const lastSleepSubtitle = computed<string | null>(() => {
    const transition = lastSleepModeTransition();
    if (!transition) return null;
    return formatSleepReason(
      transition.enabled ? "sleepModeEnabled" : "sleepModeDisabled",
      transition.reason
    );
  });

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

  const handleTurnOffAllOvrDevices = async () => {
    const targets = powerableOvrDevices().filter((device) => !device.isTurningOff);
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

  return (
    <View testID="overview-page" class="flex-1 min-h-0 flex-row gap-3 bg-surface-0">
      {/* Left column: Sleep Mode hero card + Event Log pane */}
      <View testID="overview-main-col" class="flex-1 min-w-0 min-h-0 flex-col gap-3">
        {/* Top .sleep-mode hero card */}
        <View
          testID="overview-sleep-card"
          class="shrink-0 rounded-(--radius) overflow-hidden bg-surface-1 flex-col"
        >
          <View class="px-6 py-5 flex-row items-center justify-between gap-4 min-h-[144px]">
            <View class="min-w-0 flex-1 gap-1">
              <Text class="text-sm font-light text-text-3">
                {t("overview.sleep-mode.label")}
              </Text>
              <Text
                testID="overview-sleep-status"
                class="text-2xl font-normal text-foreground"
              >
                {sleepMode()
                  ? t("overview.sleep-mode.active")
                  : t("overview.sleep-mode.inactive")}
              </Text>
              <If when={lastSleepSubtitle() !== null}>
                <Text
                  testID="overview-sleep-reason"
                  class="text-(length:--type-xs) text-text-3"
                >
                  {lastSleepSubtitle()!}
                </Text>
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
              class="shrink-0 cursor-pointer items-center justify-center rounded-(--radius) active:opacity-80"
              onMouseEnter={() => illustrationHovered.set(true)}
              onMouseLeave={() => illustrationHovered.set(false)}
              onPress={() => toggleSleepMode({ type: "MANUAL" })}
            >
              <Image
                testID="overview-sleep-illustration-img"
                src={illustrationSrc()}
                class="w-[160px] h-[124px]"
                style={{ objectFit: "contain" }}
              />
            </View>
          </View>

          <View
            testID="overview-sleep-actions"
            class={`px-5 py-2.5 flex-row items-center justify-between gap-3 ${
              sleepMode() ? "bg-primary" : "bg-surface-0"
            }`}
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="overview-sleep-toggle"
                variant={sleepMode() ? "secondary" : "primary"}
                icon={sleepMode() ? "brightness" : "sleep"}
                label={
                  sleepMode()
                    ? t("overview.sleep-mode.deactivate")
                    : t("overview.sleep-mode.activate")
                }
                onPress={() => toggleSleepMode({ type: "MANUAL" })}
              />

              <If when={!sleepMode()}>
                <Button
                  testID="overview-sleep-prep-btn"
                  variant="outline"
                  icon="sparkle"
                  loading={sleepPreparationTimedOut()}
                  disabled={!sleepPrepAvailable() || sleepPreparationTimedOut()}
                  tooltip={
                    !sleepPrepAvailable() ? (
                      <Tooltip label={t("overview.sleep-preparation.disabledTooltip")} />
                    ) : undefined
                  }
                  label={t("overview.sleep-preparation.activate")}
                  onPress={() => {
                    prepareForSleep();
                  }}
                />
              </If>
            </View>

            <StatusDot
              testID="overview-sleep-status-dot"
              status={sleepMode() ? "sleeping" : "offline"}
              size="sm"
              pulse={sleepMode()}
            />
          </View>
        </View>

        {/* Bottom Event Log pane */}
        <View
          testID="overview-event-log-card"
          class="flex-1 min-h-0 bg-surface-2 rounded-(--radius) overflow-hidden flex-col"
        >
          <View class="shrink-0 px-5 py-3 border-b border-surface-3 flex-row items-center justify-between gap-2">
            <View class="flex-row items-center gap-2 min-w-0">
              <Text
                role="header"
                class="truncate text-(length:--type-lg) font-medium text-foreground"
              >
                {t("comp.event-log.title")}
              </Text>
              <Badge
                testID="overview-event-log-count"
                size="sm"
                tone="secondary"
                label={String(visibleEventLogEntries().length)}
              />
            </View>
            <Button
              testID="overview-clear-log-btn"
              variant="ghost"
              size="sm"
              icon="delete"
              disabled={visibleEventLogEntries().length === 0}
              label={t("comp.event-log.clearLog")}
              onPress={() => clearEventLog()}
            />
          </View>

          <Scroll
            testID="overview-event-log-scroll"
            class="flex-1 min-h-0"
            contentClass="px-4 pt-3 pb-4 gap-2 grow"
          >
            <If
              when={shownLogEntries().length > 0}
              else={
                <View
                  testID="overview-event-log-empty"
                  class="flex-1 items-center justify-center gap-2 py-8 px-4"
                >
                  <Icon name="info" size={22} tone="muted-foreground" />
                  <Text class="text-center text-(length:--type-sm) text-text-3">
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
                      class="flex-row items-start justify-between gap-3 rounded-(--radius) bg-surface-1 px-3 py-2"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <View class="flex-row items-center gap-2">
                          <Text class="min-w-0 flex-1 text-(length:--type-sm) font-normal text-foreground">
                            {summary().title}
                          </Text>
                          <If when={entry().failure !== undefined}>
                            <Icon name="warning" size={13} tone="destructive" />
                          </If>
                        </View>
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
                      <Text class="shrink-0 font-mono text-(length:--type-xs) tabular-nums text-text-4">
                        {formatClockTimestamp(entry().time)}
                      </Text>
                    </View>
                  );
                }}
              </Each>

              <If when={visibleEventLogEntries().length > visibleLogCount()}>
                <Button
                  testID="overview-event-log-more-btn"
                  variant="secondary"
                  size="sm"
                  fullWidth
                  label={t("comp.event-log.show-more")}
                  onPress={() => visibleLogCount.update((n) => n + 15)}
                />
              </If>
            </If>
          </Scroll>
        </View>
      </View>

      {/* Right column: 225px DeviceList pane */}
      <View
        testID="overview-device-list"
        class="w-[225px] shrink-0 min-h-0 bg-surface-2 rounded-(--radius) overflow-hidden flex-col"
      >
        <View class="shrink-0 px-4 py-3 border-b border-surface-3 flex-row items-center justify-between gap-2">
          <Text
            role="header"
            class="min-w-0 flex-1 truncate text-(length:--type-lg) font-medium text-foreground"
          >
            {t("comp.device-list.title")}
          </Text>
          <If when={powerableOvrDevices().length > 0}>
            <IconButton
              testID="overview-devices-poweroff-all-btn"
              icon="power"
              size="sm"
              variant="destructive"
              loading={bulkPoweringOff()}
              disabled={powerableOvrDevices().every((d) => d.isTurningOff)}
              accessibilityLabel={t("device-manager.actions.powerOff")}
              tooltip={<Tooltip label={t("device-manager.actions.powerOff")} />}
              onPress={() => void handleTurnOffAllOvrDevices()}
            />
          </If>
        </View>

        <Scroll
          testID="overview-device-list-scroll"
          class="flex-1 min-h-0"
          contentClass="p-3 gap-3 grow"
        >
          <If
            when={totalConnectedDevices() > 0}
            else={
              <View
                testID="overview-devices-empty"
                class="flex-1 items-center justify-center gap-2 py-8 px-3"
              >
                <Icon name="info" size={22} tone="muted-foreground" />
                <Text class="text-center text-(length:--type-sm) text-text-3">
                  {t("comp.device-list.noDevices")}
                </Text>
              </View>
            }
          >
            <Each of={ovrCategories()} key={(group) => group.deviceClass}>
              {(group) => (
                <View class="gap-1.5">
                  <Text class="px-1 text-(length:--type-xs) font-medium text-text-3">
                    {ovrDeviceCategoryLabel(group().deviceClass)}
                  </Text>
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
                      const isLow = () => !device().isCharging && pct() <= 20;

                      return (
                        <View
                          testID={`overview-ovr-device-${device().index}`}
                          class="rounded-(--radius) bg-surface-1 overflow-hidden"
                        >
                          <View class="px-2.5 py-2 flex-row items-center justify-between gap-2">
                            <View
                              role="button"
                              accessible
                              accessibilityLabel={displayName()}
                              class="min-w-0 flex-1 flex-row items-center gap-2 cursor-pointer"
                              onPress={() =>
                                navigate("deviceDetail", getIdForOpenVRDevice(device()))
                              }
                            >
                              <Icon
                                name={ovrDeviceIcon(device().class)}
                                size={16}
                                tone="primary"
                              />
                              <View class="min-w-0 flex-1">
                                <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                  {displayName()}
                                </Text>
                                <If when={subtitle() !== null}>
                                  <Text class="truncate text-(length:--type-xs) text-text-4">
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
                            <View class="bg-surface-3/70">
                              <View class="h-1 w-full bg-surface-0 overflow-hidden">
                                <View
                                  class={`h-full ${isLow() ? "bg-destructive" : "bg-primary"}`}
                                  style={{ width: `${pct()}%` }}
                                />
                              </View>
                              <View class="px-2.5 py-1 flex-row items-center justify-end gap-1.5">
                                <Text class="font-mono text-(length:--type-xs) tabular-nums text-text-2">
                                  {`${pct()}%`}
                                </Text>
                                <Icon
                                  name={device().isCharging ? "battery" : "battery-level"}
                                  size={12}
                                  tone={batteryTone(device().battery, device().isCharging)}
                                />
                              </View>
                            </View>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              )}
            </Each>

            <If when={activeLighthouses().length > 0}>
              <View class="gap-1.5">
                <Text class="px-1 text-(length:--type-xs) font-medium text-text-3">
                  {t("comp.device-list.category.Lighthouse")}
                </Text>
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
                        class="rounded-(--radius) bg-surface-1 overflow-hidden"
                      >
                        <View class="px-2.5 py-2 flex-row items-center justify-between gap-2">
                          <View
                            role="button"
                            accessible
                            accessibilityLabel={displayName()}
                            class="min-w-0 flex-1 flex-row items-center gap-2 cursor-pointer"
                            onPress={() =>
                              navigate("deviceDetail", getIdForLighthouseDevice(device()))
                            }
                          >
                            <Icon name="base-station" size={16} tone="primary" />
                            <View class="min-w-0 flex-1">
                              <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                                {displayName()}
                              </Text>
                              <If when={displayName() !== device().deviceName}>
                                <Text class="truncate text-(length:--type-xs) text-text-4">
                                  {device().deviceName}
                                </Text>
                              </If>
                            </View>
                          </View>

                          <If when={canControl()}>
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
                          </If>
                        </View>

                        <View class="px-2.5 py-1 bg-surface-3/70 flex-row items-center justify-between gap-2">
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

        <View class="shrink-0 p-2.5 border-t border-surface-3">
          <Button
            testID="overview-manage-devices-btn"
            variant="secondary"
            size="sm"
            fullWidth
            icon="controller"
            trailingIcon="chevron-right"
            label={t("comp.dashboard-navbar.deviceManager")}
            onPress={() => navigate("deviceManager")}
          />
        </View>
      </View>
    </View>
  );
}
