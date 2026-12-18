import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import { controlMotion, focusRing, pressScale } from "../../../../src/ui/styles";
import {
  formatWindowTime,
  normalizeSensitivityKey,
  SLEEP_DETECTOR_SENSITIVITIES,
  type OverlayUiAction,
} from "../types";
import { OverlayIcon, VrCard, VrToggle } from "./OverlayControls";

export interface AutomationsPanelProps {
  state: OverlayStateSnapshot;
  onBack: () => void;
  onAction: (action: OverlayUiAction) => void;
}

export function AutomationsPanel(props: AutomationsPanelProps) {
  const inviteSubtitle = () => {
    const invite = props.state.automations.autoAcceptInviteRequests;
    const modeLabel = t(
      `overlay.dashboard.automations.autoAcceptInviteRequests.mode.${invite.mode}`,
    );
    if (invite.mode === "Disabled") {
      return modeLabel;
    }
    return t("overlay.dashboard.automations.autoAcceptInviteRequests.subtitle", {
      mode: modeLabel,
      playerCount: invite.playerCount,
    });
  };

  const sleepingPreset = () => {
    const preset = props.state.automations.sleepingAnimations.presetName.trim();
    return preset.length > 0 ? preset : t("oscAutomations.sleepingAnimations.customPreset");
  };

  const shutdownSubtitle = () =>
    t("overlay.dashboard.automations.shutdownAutomations.subtitle", {
      triggerCount: props.state.automations.shutdownAutomations.triggersConfigured,
    });

  const detectorSubtitle = () => {
    const detector = props.state.automations.sleepModeEnableForSleepDetector;
    const sensitivity = t(
      `sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${normalizeSensitivityKey(detector.sensitivity)}`,
    );
    if (detector.activationWindow) {
      return t(
        "overlay.dashboard.automations.sleepModeEnableForSleepDetector.subtitle.withActivationWindow",
        {
          sensitivity,
          startTime: formatWindowTime(detector.activationWindowStart),
          endTime: formatWindowTime(detector.activationWindowEnd),
        },
      );
    }
    return t(
      "overlay.dashboard.automations.sleepModeEnableForSleepDetector.subtitle.withoutActivationWindow",
      { sensitivity },
    );
  };

  const currentSensitivity = () =>
    normalizeSensitivityKey(props.state.automations.sleepModeEnableForSleepDetector.sensitivity);

  const isCalibrating = () =>
    Boolean(props.state.automations.sleepModeEnableForSleepDetector.calibrating);

  const calibrationValueText = () => {
    const value = props.state.automations.sleepModeEnableForSleepDetector.calibrationValue;
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? value.toFixed(4)
      : null;
  };

  return (
    <View testID="overlay-automations-panel" class="w-[500px] items-center">
      <View class="h-[56px] w-full flex-row items-center justify-between">
        <VrCard
          testID="overlay-tab-overview"
          clickable
          accessibilityLabel={t("shared.modals.back")}
          onPress={props.onBack}
          class="size-[56px] shrink-0 items-center justify-center"
        >
          <OverlayIcon name="arrow-left" size={28} tone="foreground" />
        </VrCard>
        <Text class="flex-1 text-center text-[24px] leading-[32px] font-medium text-foreground">
          {t("overlay.dashboard.automations.title")}
        </Text>
        <View class="size-[56px] shrink-0" />
      </View>

      <View class="my-[18px] h-[2px] w-[100px] rounded-full bg-foreground/80" />

      <View class="w-full gap-[14px]">
        <VrCard
          testID="overlay-switch-auto-invite"
          clickable
          role="switch"
          accessibilityLabel={t("overlay.dashboard.automations.autoAcceptInviteRequests.title")}
          accessibilityState={{ checked: props.state.automations.autoAcceptInviteRequests.enabled }}
          onPress={() => props.onAction({ type: "toggleAutoAcceptInviteRequests" })}
          class="w-full flex-row items-center gap-[16px] p-[16px]"
        >
          <OverlayIcon name="mail" size={30} tone="foreground" />
          <View class="min-w-0 flex-1 gap-[2px]">
            <Text style={{ numberOfLines: 1 }} class="truncate text-[19px] leading-[24px] font-medium text-foreground">
              {t("overlay.dashboard.automations.autoAcceptInviteRequests.title")}
            </Text>
            <Text style={{ numberOfLines: 1 }} class="truncate text-[14px] leading-[19px] text-foreground/60">
              {inviteSubtitle()}
            </Text>
          </View>
          <VrToggle checked={props.state.automations.autoAcceptInviteRequests.enabled} />
        </VrCard>

        <VrCard
          testID="overlay-switch-auto-status"
          clickable
          role="switch"
          accessibilityLabel={t("overlay.dashboard.automations.changeStatusBasedOnPlayerCount.title")}
          accessibilityState={{
            checked: props.state.automations.changeStatusBasedOnPlayerCount.enabled,
          }}
          onPress={() => props.onAction({ type: "toggleStatusBasedOnPlayerCount" })}
          class="w-full flex-row items-center gap-[16px] p-[16px]"
        >
          <OverlayIcon name="users" size={30} tone="foreground" />
          <View class="min-w-0 flex-1 gap-[2px]">
            <Text style={{ numberOfLines: 1 }} class="truncate text-[19px] leading-[24px] font-medium text-foreground">
              {t("overlay.dashboard.automations.changeStatusBasedOnPlayerCount.title")}
            </Text>
            <Text style={{ numberOfLines: 1 }} class="truncate text-[14px] leading-[19px] text-foreground/60">
              {t("overlay.dashboard.automations.changeStatusBasedOnPlayerCount.subtitle", {
                threshold: props.state.automations.changeStatusBasedOnPlayerCount.threshold,
              })}
            </Text>
          </View>
          <VrToggle checked={props.state.automations.changeStatusBasedOnPlayerCount.enabled} />
        </VrCard>

        <VrCard
          testID="overlay-switch-auto-animations"
          clickable
          role="switch"
          accessibilityLabel={t("overlay.dashboard.automations.sleepingAnimations.title")}
          accessibilityState={{ checked: props.state.automations.sleepingAnimations.enabled }}
          onPress={() => props.onAction({ type: "toggleSleepingAnimations" })}
          class="w-full flex-row items-center gap-[16px] p-[16px]"
        >
          <OverlayIcon name="sparkles" size={30} tone="foreground" />
          <View class="min-w-0 flex-1 gap-[2px]">
            <Text style={{ numberOfLines: 1 }} class="truncate text-[19px] leading-[24px] font-medium text-foreground">
              {t("overlay.dashboard.automations.sleepingAnimations.title")}
            </Text>
            <Text style={{ numberOfLines: 1 }} class="truncate text-[14px] leading-[19px] text-foreground/60">
              {sleepingPreset()}
            </Text>
          </View>
          <VrToggle checked={props.state.automations.sleepingAnimations.enabled} />
        </VrCard>

        <VrCard
          testID="overlay-switch-auto-shutdown"
          clickable
          role="switch"
          accessibilityLabel={t("overlay.dashboard.automations.shutdownAutomations.title")}
          accessibilityState={{
            checked: props.state.automations.shutdownAutomations.triggersEnabled,
          }}
          onPress={() => props.onAction({ type: "toggleShutdownTriggers" })}
          class="w-full flex-row items-center gap-[16px] p-[16px]"
        >
          <OverlayIcon name="power" size={30} tone="foreground" />
          <View class="min-w-0 flex-1 gap-[2px]">
            <Text style={{ numberOfLines: 1 }} class="truncate text-[19px] leading-[24px] font-medium text-foreground">
              {t("overlay.dashboard.automations.shutdownAutomations.title")}
            </Text>
            <Text style={{ numberOfLines: 1 }} class="truncate text-[14px] leading-[19px] text-foreground/60">
              {shutdownSubtitle()}
            </Text>
          </View>
          <VrToggle checked={props.state.automations.shutdownAutomations.triggersEnabled} />
        </VrCard>

        <VrCard testID="overlay-auto-sleep-detector" class="w-full overflow-hidden">
          <BaseButton
            testID="overlay-switch-auto-sleep-detector"
            role="switch"
            accessibilityLabel={t("overlay.dashboard.automations.sleepModeEnableForSleepDetector.title")}
            accessibilityState={{
              checked: props.state.automations.sleepModeEnableForSleepDetector.enabled,
            }}
            onPress={() => props.onAction({ type: "toggleSleepDetector" })}
            class={`w-full flex-row items-center gap-[16px] p-[16px] hover:bg-foreground/5 ${focusRing} ${controlMotion}`}
          >
            <OverlayIcon name="bedtime" size={30} tone="foreground" />
            <View class="min-w-0 flex-1 gap-[2px]">
              <Text style={{ numberOfLines: 1 }} class="truncate text-[19px] leading-[24px] font-medium text-foreground">
                {t("overlay.dashboard.automations.sleepModeEnableForSleepDetector.title")}
              </Text>
              <Text style={{ numberOfLines: 1 }} class="truncate text-[14px] leading-[19px] text-foreground/60">
                {detectorSubtitle()}
              </Text>
            </View>
            <VrToggle checked={props.state.automations.sleepModeEnableForSleepDetector.enabled} />
          </BaseButton>

          <View class="gap-[10px] border-t border-overlay-card-border px-[14px] pt-[10px] pb-[14px]">
            <View
              testID="overlay-sleep-detector-sensitivity"
              class="flex-row gap-[6px]"
            >
              <Each of={SLEEP_DETECTOR_SENSITIVITIES} key={(level) => level}>
                {(level) => {
                  const isSelected = () => currentSensitivity() === level();
                  const label = () =>
                    t(`sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${level()}`);
                  return (
                    <BaseButton
                      testID={`overlay-sleep-sensitivity-${level().toLowerCase()}`}
                      selected={isSelected()}
                      accessibilityLabel={`${t("sleep-detection.modals.enableForSleepDetector.sensitivity.title")}: ${label()}`}
                      onPress={() =>
                        props.onAction({
                          type: "setSleepDetectorSensitivity",
                          sensitivity: level(),
                        })
                      }
                      class={`h-[30px] flex-1 items-center justify-center rounded-[6px] border px-[6px] ${focusRing} ${controlMotion} ${pressScale} ${
                        isSelected()
                          ? "border-overlay-active-blue-border bg-overlay-active-blue/90"
                          : "border-overlay-card-border bg-overlay-card/60 hover:border-overlay-card-hover"
                      }`}
                    >
                      <Text
                        style={{ numberOfLines: 1, textAlignVertical: "center" }}
                        class={`truncate text-[13px] font-medium leading-tight ${
                          isSelected() ? "text-foreground" : "text-foreground/70"
                        }`}
                      >
                        {label()}
                      </Text>
                    </BaseButton>
                  );
                }}
              </Each>
            </View>

            <View class="flex-row items-center justify-between gap-[10px]">
              <View class="min-w-0 flex-1 flex-row items-center gap-[8px]">
                <Text
                  style={{ numberOfLines: 1 }}
                  class="truncate text-[13px] text-foreground/70"
                >
                  {t("sleep-detection.modals.enableForSleepDetector.calibration.title")}
                </Text>
                <If when={calibrationValueText() !== null}>
                  <View
                    testID="overlay-sleep-detector-calibration-value"
                    class="rounded-[6px] border border-overlay-card-border bg-overlay-card/60 px-[8px] py-[2px]"
                  >
                    <Text class="font-mono text-[13px] tabular-nums text-foreground">
                      {calibrationValueText()!}
                    </Text>
                  </View>
                </If>
              </View>

              <BaseButton
                testID="overlay-calibrate-sleep-detector"
                busy={isCalibrating()}
                disabled={isCalibrating()}
                accessibilityLabel={
                  isCalibrating()
                    ? t("sleep-detection.modals.sleepDetectorCalibration.calibrating.instruction")
                    : t("sleep-detection.modals.enableForSleepDetector.calibration.action")
                }
                onPress={() => props.onAction({ type: "calibrateSleepDetector" })}
                class={`h-[32px] shrink-0 flex-row items-center justify-center gap-[6px] rounded-[6px] border border-overlay-card-border bg-overlay-card/80 px-[12px] hover:border-overlay-card-hover disabled:opacity-45 ${focusRing} ${controlMotion} ${pressScale}`}
              >
                <OverlayIcon
                  name={isCalibrating() ? "loader" : "sliders"}
                  size={14}
                  tone="foreground"
                />
                <Text class="text-[13px] font-medium text-foreground">
                  {isCalibrating()
                    ? t("sleep-detection.modals.sleepDetectorCalibration.calibrating.instruction")
                    : t("sleep-detection.modals.enableForSleepDetector.calibration.action")}
                </Text>
              </BaseButton>
            </View>
          </View>
        </VrCard>
      </View>
    </View>
  );
}
