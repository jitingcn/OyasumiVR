import { Text, View } from "nsh";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import { Switch } from "../../../../src/ui/Controls";
import {
  formatWindowTime,
  normalizeSensitivityKey,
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

  return (
    <View testID="overlay-automations-panel" class="flex-1 gap-2">
      <View
        testID="overlay-auto-invite"
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-2"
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
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-2"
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
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-2"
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
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-2"
      >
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

      <View
        testID="overlay-auto-shutdown"
        class="flex-row items-center justify-between gap-2.5 rounded-(--radius) border border-border bg-overlay-card px-3 py-2"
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
