import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import { StatusDot } from "../../../../src/ui/Badge";
import { controlMotion, focusRing, pressScale } from "../../../../src/ui/styles";
import { vrcStatusDotKind, type OverlayUiAction } from "../types";
import {
  OverlayBadge,
  OverlayBrightnessSlider,
  OverlayButton,
  OverlayColorTempSlider,
  OverlayIcon,
} from "./OverlayControls";

export interface OverviewPanelProps {
  state: OverlayStateSnapshot;
  onAction: (action: OverlayUiAction) => void;
}

export function OverviewPanel(props: OverviewPanelProps) {
  const sleepPrepDisabled = () =>
    !props.state.sleepPreparationAvailable ||
    props.state.sleepPreparationTimedOut ||
    props.state.sleepMode;

  const vrcLoggedIn = () =>
    props.state.vrcUsername.trim().length > 0 && props.state.vrcStatus !== "Offline";

  return (
    <View testID="overlay-overview-panel" class="flex-1 gap-2">
      <View class="flex-row gap-2">
        <BaseButton
          testID="overlay-sleep-mode-toggle"
          accessibilityLabel={t("overlay.dashboard.overview.sleepMode")}
          onPress={() =>
            props.onAction({ type: "toggleSleepMode", enabled: !props.state.sleepMode })
          }
          class={`flex-1 flex-row items-center gap-3 rounded-(--radius) border px-4 py-3 ${focusRing} ${controlMotion} ${pressScale} ${
            props.state.sleepMode
              ? "border-overlay-active bg-overlay-active"
              : "border-border bg-overlay-card hover:bg-surface-3"
          }`}
        >
          <View
            class={`size-10 shrink-0 items-center justify-center rounded-full ${
              props.state.sleepMode ? "bg-background/20" : "bg-surface-3"
            }`}
          >
            <OverlayIcon
              name="moon"
              size={20}
              tone={props.state.sleepMode ? "overlay-active-foreground" : "primary"}
            />
          </View>
          <View class="min-w-0 flex-1 gap-0.5">
            <Text
              class={`text-(length:--type-base) font-semibold ${
                props.state.sleepMode ? "text-overlay-active-foreground" : "text-foreground"
              }`}
            >
              {t("overlay.dashboard.overview.sleepMode")}
            </Text>
            <Text
              testID="overlay-sleep-mode-status"
              class={`text-(length:--type-xs) font-medium ${
                props.state.sleepMode
                  ? "text-overlay-active-foreground"
                  : "text-muted-foreground"
              }`}
            >
              {props.state.sleepMode
                ? t("overlay.dashboard.overview.active")
                : t("overlay.dashboard.overview.inactive")}
            </Text>
          </View>
        </BaseButton>

        <OverlayButton
          testID="overlay-sleep-prep-button"
          variant={props.state.sleepPreparationTimedOut ? "info" : "outline"}
          size="md"
          icon="bed"
          disabled={sleepPrepDisabled()}
          label={t("overlay.dashboard.overview.tooltip.prepareForSleep")}
          onPress={() => props.onAction({ type: "prepareForSleep" })}
          class="px-3.5"
        />
      </View>

      <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-overlay-card px-3 py-2">
        <View testID="overlay-vrc-status" class="min-w-0 flex-1 flex-row items-center gap-2">
          <StatusDot
            status={vrcStatusDotKind(props.state.vrcStatus)}
            size="md"
            accessibilityLabel={props.state.vrcStatus}
          />
          <Text
            style={{ numberOfLines: 1 }}
            class="min-w-0 shrink truncate text-(length:--type-sm) font-medium text-foreground"
          >
            {vrcLoggedIn()
              ? props.state.vrcUsername
              : t("comp.main-status-bar.loggedOut")}
          </Text>
          <If when={vrcLoggedIn()}>
            <OverlayBadge size="sm" tone="secondary" label={props.state.vrcStatus} />
          </If>
        </View>

        <OverlayButton
          testID="overlay-mic-mute-toggle"
          variant={props.state.systemMicMuted ? "destructive" : "secondary"}
          size="sm"
          icon={props.state.systemMicMuted ? "mic-off" : "mic"}
          label={
            props.state.systemMicMuted
              ? t("comp.main-status-bar.systemMicMuted.label")
              : t("vrchatMicMuteAutomations.status.unmuted")
          }
          onPress={() => props.onAction({ type: "toggleSystemMicMute" })}
        />
      </View>

      <View
        testID="overlay-brightness-section"
        class="rounded-(--radius) border border-border bg-overlay-card px-3.5 py-2.5 gap-2"
      >
        <If
          when={props.state.brightnessState.advancedMode}
          else={
            <View class="gap-1.5">
              <If when={props.state.brightnessState.brightnessTransitioning}>
                <View class="flex-row justify-end">
                  <OverlayBadge
                    testID="overlay-brightness-transition-badge"
                    size="sm"
                    tone="info"
                    icon="arrow-right"
                    label={`${Math.round(props.state.brightnessState.brightnessTransitionTarget)}%`}
                  />
                </View>
              </If>
              <OverlayBrightnessSlider
                testID="overlay-brightness-simple"
                mode="simple"
                label={t("overlay.brightness.simple")}
                min={5}
                max={100}
                step={1}
                value={props.state.brightnessState.brightness}
                transitioning={props.state.brightnessState.brightnessTransitioning}
                transitionTarget={props.state.brightnessState.brightnessTransitionTarget}
                onChange={(value) => props.onAction({ type: "setBrightness", value })}
              />
            </View>
          }
        >
          <View class="gap-2">
            <View class="gap-1">
              <If when={props.state.brightnessState.hardwareBrightnessTransitioning}>
                <View class="flex-row justify-end">
                  <OverlayBadge
                    testID="overlay-hardware-brightness-transition-badge"
                    size="sm"
                    tone="overlay-active"
                    icon="arrow-right"
                    label={`${Math.round(props.state.brightnessState.hardwareBrightnessTransitionTarget)}%`}
                  />
                </View>
              </If>
              <OverlayBrightnessSlider
                testID="overlay-brightness-hardware"
                mode="hardware"
                label={t("overlay.brightness.hardware")}
                min={props.state.brightnessState.hardwareMinBrightness}
                max={props.state.brightnessState.hardwareMaxBrightness}
                step={1}
                disabled={!props.state.brightnessState.hardwareBrightnessAvailable}
                value={props.state.brightnessState.hardwareBrightness}
                transitioning={props.state.brightnessState.hardwareBrightnessTransitioning}
                transitionTarget={props.state.brightnessState.hardwareBrightnessTransitionTarget}
                onChange={(value) => props.onAction({ type: "setHardwareBrightness", value })}
              />
            </View>

            <View class="gap-1">
              <If when={props.state.brightnessState.softwareBrightnessTransitioning}>
                <View class="flex-row justify-end">
                  <OverlayBadge
                    testID="overlay-software-brightness-transition-badge"
                    size="sm"
                    tone="primary"
                    icon="arrow-right"
                    label={`${Math.round(props.state.brightnessState.softwareBrightnessTransitionTarget)}%`}
                  />
                </View>
              </If>
              <OverlayBrightnessSlider
                testID="overlay-brightness-software"
                mode="software"
                label={t("overlay.brightness.software")}
                min={5}
                max={100}
                step={1}
                value={props.state.brightnessState.softwareBrightness}
                transitioning={props.state.brightnessState.softwareBrightnessTransitioning}
                transitionTarget={props.state.brightnessState.softwareBrightnessTransitionTarget}
                onChange={(value) => props.onAction({ type: "setSoftwareBrightness", value })}
              />
            </View>
          </View>
        </If>
      </View>

      <If when={props.state.cctState.enabled}>
        <View
          testID="overlay-cct-section"
          class="rounded-(--radius) border border-border bg-overlay-card px-3.5 py-2.5 gap-1.5"
        >
          <If when={props.state.cctState.transitioning}>
            <View class="flex-row justify-end">
              <OverlayBadge
                testID="overlay-cct-transition-badge"
                size="sm"
                tone="warning"
                icon="arrow-right"
                label={`${Math.round(props.state.cctState.transitionTarget)}K`}
              />
            </View>
          </If>
          <OverlayColorTempSlider
            testID="overlay-cct-slider"
            label={t("overlay.colorTemp")}
            min={props.state.cctState.min}
            max={props.state.cctState.max}
            step={50}
            value={props.state.cctState.value}
            transitioning={props.state.cctState.transitioning}
            transitionTarget={props.state.cctState.transitionTarget}
            onChange={(value) => props.onAction({ type: "setCct", value })}
          />
        </View>
      </If>
    </View>
  );
}
