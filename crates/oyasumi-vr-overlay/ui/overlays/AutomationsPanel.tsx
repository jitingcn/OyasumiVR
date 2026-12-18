import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import { Switch } from "../../../../src/ui/Controls";
import { controlMotion, focusRing, pressScale } from "../../../../src/ui/styles";
import {
  formatWindowTime,
  normalizeSensitivityKey,
  SLEEP_DETECTOR_SENSITIVITIES,
  type OverlayUiAction,
} from "../types";
import { OverlayBadge, OverlayButton, OverlayIcon } from "./OverlayControls";

export interface AutomationsPanelProps {
  state: OverlayStateSnapshot;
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

  const sleepingPreset = () => {
    const preset = props.state.automations.sleepingAnimations.presetName.trim();
    return preset.length > 0 ? preset : t("oscAutomations.sleepingAnimations.customPreset");
  };

  const shutdownSubtitle = () => {
    const shutdown = props.state.automations.shutdownAutomations;
    if (shutdown.running) {
      return t("shutdown-automations.overlay.title");
    }
    return t("overlay.dashboard.automations.shutdownAutomations.subtitle", {
      triggerCount: shutdown.triggersConfigured,
    });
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
    <View testID="overlay-automations-panel" class="flex-1 gap-1.5">
      <View
        testID="overlay-auto-invite"
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-1.5"
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
          <OverlayIcon name="mail" size={16} tone="primary" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-sm) font-medium text-foreground">
              {t("overlay.dashboard.automations.autoAcceptInviteRequests.title")}
            </Text>
            <OverlayBadge size="sm" tone="secondary" label={inviteSubtitle()} />
          </View>
        </View>
        <Switch
          testID="overlay-switch-auto-invite"
          size="sm"
          accessibilityLabel={t("overlay.dashboard.automations.autoAcceptInviteRequests.title")}
          checked={props.state.automations.autoAcceptInviteRequests.enabled}
          onChange={() => props.onAction({ type: "toggleAutoAcceptInviteRequests" })}
        />
      </View>

      <View
        testID="overlay-auto-status"
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-1.5"
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
          <OverlayIcon name="users" size={16} tone="vrc-green" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-sm) font-medium text-foreground">
              {t("overlay.dashboard.automations.changeStatusBasedOnPlayerCount.title")}
            </Text>
            <OverlayBadge
              size="sm"
              tone="secondary"
              label={t("overlay.dashboard.automations.changeStatusBasedOnPlayerCount.subtitle", {
                threshold: props.state.automations.changeStatusBasedOnPlayerCount.threshold,
              })}
            />
          </View>
        </View>
        <Switch
          testID="overlay-switch-auto-status"
          size="sm"
          accessibilityLabel={t("overlay.dashboard.automations.changeStatusBasedOnPlayerCount.title")}
          checked={props.state.automations.changeStatusBasedOnPlayerCount.enabled}
          onChange={() => props.onAction({ type: "toggleStatusBasedOnPlayerCount" })}
        />
      </View>

      <View
        testID="overlay-auto-animations"
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-1.5"
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
          <OverlayIcon name="sparkles" size={16} tone="overlay-active" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-sm) font-medium text-foreground">
              {t("overlay.dashboard.automations.sleepingAnimations.title")}
            </Text>
            <OverlayBadge size="sm" tone="secondary" label={sleepingPreset()} />
          </View>
        </View>
        <Switch
          testID="overlay-switch-auto-animations"
          size="sm"
          accessibilityLabel={t("overlay.dashboard.automations.sleepingAnimations.title")}
          checked={props.state.automations.sleepingAnimations.enabled}
          onChange={() => props.onAction({ type: "toggleSleepingAnimations" })}
        />
      </View>

      <View
        testID="overlay-auto-sleep-detector"
        class="gap-1.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-1.5"
      >
        <View class="flex-row items-center justify-between gap-2.5">
          <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
            <OverlayIcon name="moon" size={16} tone="info" />
            <View class="min-w-0 flex-1 gap-0.5">
              <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-sm) font-medium text-foreground">
                {t("overlay.dashboard.automations.sleepModeEnableForSleepDetector.title")}
              </Text>
              <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-xs) text-muted-foreground">
                {detectorSubtitle()}
              </Text>
            </View>
          </View>
          <Switch
            testID="overlay-switch-auto-sleep-detector"
            size="sm"
            accessibilityLabel={t("overlay.dashboard.automations.sleepModeEnableForSleepDetector.title")}
            checked={props.state.automations.sleepModeEnableForSleepDetector.enabled}
            onChange={() => props.onAction({ type: "toggleSleepDetector" })}
          />
        </View>

        <View class="gap-1.5 border-t border-border pt-1.5">
          <View
            testID="overlay-sleep-detector-sensitivity"
            class="flex-row gap-1 rounded-(--radius) border border-border bg-surface-1 p-0.5"
          >
            <Each of={SLEEP_DETECTOR_SENSITIVITIES} key={(level) => level}>
              {(level) => {
                const isSelected = () => currentSensitivity() === level();
                const label = () =>
                  t(`sleep-detection.modals.enableForSleepDetector.sensitivity.presets.${level()}`);
                return (
                  <BaseButton
                    testID={`overlay-sleep-sensitivity-${level().toLowerCase()}`}
                    accessibilityLabel={`${t("sleep-detection.modals.enableForSleepDetector.sensitivity.title")}: ${label()}`}
                    onPress={() =>
                      props.onAction({
                        type: "setSleepDetectorSensitivity",
                        sensitivity: level(),
                      })
                    }
                    class={`min-h-6 flex-1 items-center justify-center rounded-(--radius) px-1.5 py-0.5 ${focusRing} ${controlMotion} ${pressScale} ${
                      isSelected()
                        ? "bg-primary"
                        : "bg-transparent hover:bg-surface-2"
                    }`}
                  >
                    <Text
                      style={{ numberOfLines: 1, textAlignVertical: "center" }}
                      class={`truncate text-(length:--type-xs) font-medium leading-tight ${
                        isSelected() ? "text-primary-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {label()}
                    </Text>
                  </BaseButton>
                );
              }}
            </Each>
          </View>

          <View class="flex-row items-center justify-between gap-2">
            <View class="min-w-0 flex-1 flex-row items-center gap-1.5">
              <Text
                style={{ numberOfLines: 1 }}
                class="truncate text-(length:--type-xs) text-muted-foreground"
              >
                {t("sleep-detection.modals.enableForSleepDetector.calibration.title")}
              </Text>
              <If when={calibrationValueText() !== null}>
                <OverlayBadge
                  testID="overlay-sleep-detector-calibration-value"
                  size="sm"
                  tone="secondary"
                  label={calibrationValueText()!}
                />
              </If>
            </View>
            <OverlayButton
              testID="overlay-calibrate-sleep-detector"
              variant="secondary"
              size="sm"
              icon="sliders"
              loading={isCalibrating()}
              disabled={isCalibrating()}
              label={
                isCalibrating()
                  ? t("sleep-detection.modals.sleepDetectorCalibration.calibrating.instruction")
                  : t("sleep-detection.modals.enableForSleepDetector.calibration.action")
              }
              onPress={() => props.onAction({ type: "calibrateSleepDetector" })}
            />
          </View>
        </View>
      </View>

      <View
        testID="overlay-auto-shutdown"
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-1.5"
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
          <OverlayIcon name="power" size={16} tone="destructive" />
          <View class="min-w-0 flex-1 gap-0.5">
            <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-sm) font-medium text-foreground">
              {t("overlay.dashboard.automations.shutdownAutomations.title")}
            </Text>
            <Text style={{ numberOfLines: 1 }} class="truncate text-(length:--type-xs) text-muted-foreground">
              {shutdownSubtitle()}
            </Text>
          </View>
        </View>
        <OverlayButton
          testID="overlay-trigger-shutdown"
          variant="destructive"
          size="sm"
          icon="power"
          loading={props.state.automations.shutdownAutomations.running}
          disabled={
            !props.state.automations.shutdownAutomations.canStart ||
            props.state.automations.shutdownAutomations.running
          }
          label={
            props.state.automations.shutdownAutomations.running
              ? t("shutdown-automations.overlay.title")
              : t("overlay.dashboard.shutdownSequence.dialog.start")
          }
          onPress={() => props.onAction({ type: "triggerShutdownSequence" })}
        />
      </View>
    </View>
  );
}
