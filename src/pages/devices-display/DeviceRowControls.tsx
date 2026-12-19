import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import type {
  DMKnownDevice,
  LighthouseDevice,
  LighthouseDevicePowerState,
  OVRDevice,
} from "../../models";
import {
  appSettings,
  deviceNeedsIdentifier,
  logEvent,
  logTurnedOffOpenVRDevices,
  setLighthousePowerStateForUser,
  turnOffOvrDeviceForUser,
} from "../../services";
import {
  AlertDialog,
  Button,
  IconButton,
  Tooltip,
  type IconName,
} from "../../ui";
import { deviceDisplayName, sanitizeTagIdForTest, settledLighthouseStateOf, type SteamFramePill, type SteamFrameRowAction } from "./shared";

const LIGHTHOUSE_FORCE_STATES: ReadonlyArray<{
  state: LighthouseDevicePowerState;
  icon: IconName;
  labelKey: string;
}> = [
  { state: "on", icon: "power", labelKey: "comp.device-list.lhForceState.on" },
  { state: "standby", icon: "standby", labelKey: "comp.device-list.lhForceState.standby" },
  { state: "sleep", icon: "sleep", labelKey: "comp.device-list.lhForceState.sleep" },
];

export interface LighthouseForceStateButtonsProps {
  device: DMKnownDevice;
  lighthouse: LighthouseDevice;
  onRequestForceOnConfirm: (device: DMKnownDevice, lighthouse: LighthouseDevice) => void;
  testPrefix?: string;
}

/** Compact icon-only force-state buttons for a base station (V1 omits Standby). */
export function LighthouseForceStateButtons(props: LighthouseForceStateButtonsProps) {
  const safeId = () => sanitizeTagIdForTest(props.device.id);
  const settledState = computed(() => settledLighthouseStateOf(props.lighthouse));
  const options = computed(() =>
    props.lighthouse.deviceType === "lighthouseV1"
      ? LIGHTHOUSE_FORCE_STATES.filter((opt) => opt.state !== "standby")
      : LIGHTHOUSE_FORCE_STATES
  );

  const handleForce = (state: LighthouseDevicePowerState) => {
    if (state === "on" && props.lighthouse.powerState === "on") {
      props.onRequestForceOnConfirm(props.device, props.lighthouse);
      return;
    }
    logEvent({
      type: "lighthouseSetPowerState",
      reason: "MANUAL",
      state,
      devices: "SINGLE",
    });
    void setLighthousePowerStateForUser(
      props.lighthouse,
      state,
      deviceDisplayName(props.device),
      true
    );
  };

  return (
    <View class="flex-row items-center gap-1">
      <Each of={options()} key={(opt) => opt.state}>
        {(opt) => {
          const isCurrent = () => settledState() === opt().state;
          return (
            <IconButton
              testID={`${props.testPrefix ?? "dm-lh"}-${opt().state}-${safeId()}`}
              icon={opt().icon}
              size="sm"
              variant={isCurrent() ? "primary" : "secondary"}
              accessibilityLabel={t(opt().labelKey)}
              tooltip={<Tooltip placement="bottom" label={t(opt().labelKey)} />}
              onPress={() => handleForce(opt().state)}
            />
          );
        }}
      </Each>
    </View>
  );
}

export interface DevicePowerActionButtonProps {
  device: DMKnownDevice;
  liveOvr?: OVRDevice;
  liveLighthouse?: LighthouseDevice;
  onOpenV1IdWizard: (lighthouse: LighthouseDevice) => void;
  testID?: string;
}

/** Single power toggle button for controllable OpenVR controllers/trackers and base stations. */
export function DevicePowerActionButton(props: DevicePowerActionButtonProps) {
  const canShow = computed(() => {
    if (props.liveOvr) {
      if (props.liveOvr.class !== "Controller" && props.liveOvr.class !== "GenericTracker") {
        return false;
      }
      return Boolean(props.liveOvr.canPowerOff || props.liveOvr.isTurningOff);
    }
    return Boolean(props.liveLighthouse && !props.device.disabled);
  });

  const buttonState = computed<
    "on" | "off" | "turning-on" | "turning-off" | "attention" | "unknown"
  >(() => {
    if (props.liveOvr) {
      if (props.liveOvr.isTurningOff) return "turning-off";
      return props.liveOvr.canPowerOff ? "on" : "unknown";
    }
    const lh = props.liveLighthouse;
    if (!lh) return "unknown";
    if (deviceNeedsIdentifier(lh)) return "attention";
    const effective = lh.transitioningToPowerState ?? lh.powerState;
    switch (effective) {
      case "on":
        return lh.transitioningToPowerState ? "turning-on" : "on";
      case "sleep":
      case "standby":
        return lh.transitioningToPowerState ? "turning-off" : "off";
      case "booting":
        return "turning-on";
      default:
        return "unknown";
    }
  });

  const isBusy = () => buttonState() === "turning-on" || buttonState() === "turning-off";
  const isDisabled = () =>
    props.device.disabled || isBusy() || buttonState() === "unknown";

  const tooltipText = computed(() => {
    switch (buttonState()) {
      case "attention":
        return t("device-manager.config.v1Identifier.set");
      case "on":
        return t("device-manager.actions.powerOff");
      case "off":
        return t("device-manager.actions.powerOn");
      case "turning-on":
        return t("device-manager.status.turningOn");
      case "turning-off":
        return t("device-manager.status.turningOff");
      default:
        return t("device-manager.actions.powerOn");
    }
  });

  const handlePress = () => {
    const ovr = props.liveOvr;
    if (ovr && ovr.canPowerOff) {
      void turnOffOvrDeviceForUser(ovr, deviceDisplayName(props.device)).then((dispatched) => {
        if (dispatched.length > 0) {
          logTurnedOffOpenVRDevices(dispatched, "MANUAL");
        }
      });
      return;
    }
    const lh = props.liveLighthouse;
    if (!lh) return;
    if (deviceNeedsIdentifier(lh)) {
      props.onOpenV1IdWizard(lh);
      return;
    }
    if (lh.powerState === "unknown") return;
    if (lh.powerState === "on") {
      const offState = appSettings().lighthousePowerOffState;
      logEvent({
        type: "lighthouseSetPowerState",
        reason: "MANUAL",
        state: offState,
        devices: "SINGLE",
      });
      void setLighthousePowerStateForUser(lh, offState, deviceDisplayName(props.device));
    } else if (lh.powerState === "sleep" || lh.powerState === "standby") {
      logEvent({
        type: "lighthouseSetPowerState",
        reason: "MANUAL",
        state: "on",
        devices: "SINGLE",
      });
      void setLighthousePowerStateForUser(lh, "on", deviceDisplayName(props.device));
    }
  };

  return (
    <If when={canShow()}>
      <IconButton
        testID={props.testID}
        size="sm"
        icon={buttonState() === "attention" ? "warning" : "power"}
        variant={
          buttonState() === "attention"
            ? "warning"
            : buttonState() === "on" || buttonState() === "turning-off"
              ? "destructive"
              : buttonState() === "off" || buttonState() === "turning-on"
                ? "success"
                : "secondary"
        }
        loading={isBusy()}
        disabled={isDisabled()}
        accessibilityLabel={tooltipText()}
        tooltip={<Tooltip placement="left" label={tooltipText()} />}
        onPress={handlePress}
      />
    </If>
  );
}

export interface ForceOnConfirmDialogProps {
  target: { device: DMKnownDevice; lighthouse: LighthouseDevice } | null;
  onClose: () => void;
}

/** Confirmation AlertDialog shown before forcing On an already-On base station. */
export function LighthouseForceOnConfirmDialog(props: ForceOnConfirmDialogProps) {
  return (
    <AlertDialog
      testID="lh-force-on-confirm-dialog"
      open={props.target !== null}
      title={t("comp.device-list.forceOnBootingWarning.title")}
      description={t("comp.device-list.forceOnBootingWarning.message")}
      confirmLabel={t("comp.device-list.lhForceState.on")}
      cancelLabel={t("shared.modals.cancel")}
      onConfirm={() => {
        const target = props.target;
        if (!target) return;
        logEvent({
          type: "lighthouseSetPowerState",
          reason: "MANUAL",
          state: "on",
          devices: "SINGLE",
        });
        void setLighthousePowerStateForUser(
          target.lighthouse,
          "on",
          deviceDisplayName(target.device),
          true
        );
      }}
      onCancel={props.onClose}
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
    />
  );
}

export interface SteamFrameStatusDetailDialogProps {
  detail: {
    device: DMKnownDevice;
    pill: SteamFramePill;
    action?: SteamFrameRowAction;
  } | null;
  onAction: (device: DMKnownDevice, action: SteamFrameRowAction) => void;
  onClose: () => void;
}

/** Explanation modal opened when clicking a Steam Frame warning/error status pill. */
export function SteamFrameStatusDetailDialog(props: SteamFrameStatusDetailDialogProps) {
  const detailKey = () => props.detail?.pill.detail ?? "notRecognized";
  const hasAction = () => Boolean(props.detail?.action);

  return (
    <AlertDialog
      testID="steam-frame-status-detail-dialog"
      open={props.detail !== null}
      title={t(`steamFrame.statusDetail.${detailKey()}.title`)}
      description={t(`steamFrame.statusDetail.${detailKey()}.body`)}
      confirmLabel={
        hasAction()
          ? t(`steamFrame.actions.${props.detail!.action!}`)
          : t("shared.modals.close")
      }
      cancelLabel={t("shared.modals.close")}
      onConfirm={() => {
        const d = props.detail;
        if (d?.action) {
          props.onAction(d.device, d.action);
        }
      }}
      onCancel={props.onClose}
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
    />
  );
}

export interface SteamFrameStatusPillButtonProps {
  pill: SteamFramePill;
  onPress?: () => void;
  testID?: string;
}

/** Compact pill rendering a Steam Frame connection/maintenance status. */
export function SteamFrameStatusPill(props: SteamFrameStatusPillButtonProps) {
  const label = () => t(`steamFrame.status.${props.pill.key}`, props.pill.params);
  const clickable = () => Boolean(props.pill.detail || props.pill.startsUpdate);
  const variant = () =>
    props.pill.tone === "bad"
      ? "destructive"
      : props.pill.tone === "warn"
        ? "warning"
        : "secondary";

  return (
    <If
      when={clickable() && props.onPress !== undefined}
      else={
        <View
          testID={props.testID}
          class={`flex-row items-center gap-1.5 rounded-full px-2.5 py-1 ${
            props.pill.tone === "bad"
              ? "bg-destructive/20 border border-destructive/40"
              : props.pill.tone === "warn"
                ? "bg-warning/20 border border-warning/40"
                : "bg-surface-3 border border-border"
          }`}
        >
          <Text class="text-(length:--type-xs) font-medium text-foreground">{label()}</Text>
        </View>
      }
    >
      <Button
        testID={props.testID}
        size="sm"
        variant={variant()}
        icon={props.pill.icon}
        label={label()}
        onPress={props.onPress}
      />
    </If>
  );
}
