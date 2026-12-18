import { cleanup, effect, Image, signal, Text, View } from "nsh";
import type {
  OverlayStateSnapshot,
  VrcStatusName,
} from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import {
  formatClockTime,
  type OverlayDashboardTab,
  type OverlayUiAction,
} from "../types";
import {
  OverlayBrightnessSlider,
  OverlayColorTempSlider,
  OverlayIcon,
  VrCard,
} from "./OverlayControls";

export interface OverviewPanelProps {
  state: OverlayStateSnapshot;
  onNavigate: (tab: OverlayDashboardTab) => void;
  onOpenShutdown: () => void;
  onAction: (action: OverlayUiAction) => void;
}

type SliderMode = "BRIGHTNESS" | "COLOR_TEMP";

function vrcStatusDotClass(status: VrcStatusName): string {
  switch (status) {
    case "Active":
      return "bg-vrc-green";
    case "JoinMe":
      return "bg-vrc-blue";
    case "AskMe":
      return "bg-vrc-orange";
    case "Busy":
      return "bg-vrc-red";
    case "Offline":
    default:
      return "bg-muted-foreground";
  }
}

export function OverviewPanel(props: OverviewPanelProps) {
  const clock = signal(formatClockTime(new Date()));
  const sliderMode = signal<SliderMode>("BRIGHTNESS");
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  function clearCloseTimer(): void {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  const clockTimer = setInterval(() => {
    clock.set(formatClockTime(new Date()));
  }, 1000);

  cleanup(() => {
    clearInterval(clockTimer);
    clearCloseTimer();
  });

  effect(() => {
    if (!props.state.cctState.enabled) {
      sliderMode.set("BRIGHTNESS");
    }
  });

  const sleepPrepDisabled = () =>
    !props.state.sleepPreparationAvailable ||
    props.state.sleepPreparationTimedOut ||
    props.state.sleepMode;

  const vrcLoggedIn = () =>
    props.state.vrcUsername.trim().length > 0 && props.state.vrcStatus !== "Offline";

  const nextSliderMode = (): SliderMode =>
    sliderMode() === "BRIGHTNESS" ? "COLOR_TEMP" : "BRIGHTNESS";

  const useAdvancedBrightness = () =>
    props.state.brightnessState.advancedMode &&
    props.state.brightnessState.hardwareBrightnessAvailable;

  function handleTooltip(text: string | null): void {
    props.onAction({ type: "showTooltip", text });
  }

  function handleToggleSleepMode(): void {
    const nextEnabled = !props.state.sleepMode;
    props.onAction({ type: "toggleSleepMode", enabled: nextEnabled });
    clearCloseTimer();
    if (nextEnabled) {
      closeTimer = setTimeout(() => {
        closeTimer = null;
        props.onAction({ type: "closeDashboard" });
      }, 500);
    }
  }

  return (
    <View testID="overlay-overview-panel" class="w-[500px] items-center">
      <Image src="asset:/overlay/logo.png" class="mb-[20px] h-[54px] w-[340px]" />

      <View class="w-[500px] gap-[24px]">
        <View class="w-[500px] flex-row gap-[24px]">
          <VrCard
            testID="overlay-sleep-mode-toggle"
            clickable
            active={props.state.sleepMode ? "blue" : undefined}
            accessibilityLabel={t("overlay.dashboard.overview.sleepMode")}
            accessibilityState={{ pressed: props.state.sleepMode }}
            onPress={handleToggleSleepMode}
            class="h-[150px] w-[326px] flex-row items-center justify-center gap-[16px] px-[16px]"
          >
            <OverlayIcon name="moon" size={76} tone="foreground" />
            <View class="min-w-0 flex-1 items-center justify-center">
              <Text class="text-center text-[20px] leading-[26px] text-foreground/60">
                {t("overlay.dashboard.overview.sleepMode")}
              </Text>
              <Text
                testID="overlay-sleep-mode-status"
                class="text-center text-[30px] leading-[36px] font-semibold text-foreground"
              >
                {props.state.sleepMode
                  ? t("overlay.dashboard.overview.active")
                  : t("overlay.dashboard.overview.inactive")}
              </Text>
            </View>
          </VrCard>

          <VrCard
            testID="overlay-sleep-prep-button"
            clickable
            active={props.state.sleepPreparationTimedOut ? "blue" : undefined}
            disabled={sleepPrepDisabled()}
            tooltip={t("overlay.dashboard.overview.tooltip.prepareForSleep")}
            onTooltip={handleTooltip}
            onPress={() => {
              if (!sleepPrepDisabled()) {
                props.onAction({ type: "prepareForSleep" });
              }
            }}
            class="h-[150px] w-[150px] items-center justify-center"
          >
            <OverlayIcon name="bedtime" size={72} tone="foreground" />
          </VrCard>
        </View>

        <View class="w-[500px] flex-row justify-between">
          <VrCard
            testID="overlay-tab-automations"
            clickable
            tooltip={t("overlay.dashboard.overview.tooltip.automations")}
            onTooltip={handleTooltip}
            onPress={() => props.onNavigate("automations")}
            class="h-[150px] w-[150px] items-center justify-center"
          >
            <OverlayIcon name="sparkles" size={72} tone="foreground" />
          </VrCard>

          <VrCard
            testID="overlay-tab-devices"
            clickable
            tooltip={t("overlay.dashboard.overview.tooltip.deviceControl")}
            onTooltip={handleTooltip}
            onPress={() => props.onNavigate("devices")}
            class="h-[150px] w-[150px] items-center justify-center"
          >
            <Image src="asset:/overlay/icon_device_control.png" class="size-[76px]" />
          </VrCard>

          <VrCard
            testID="overlay-open-shutdown-dialog"
            clickable
            disabled={!props.state.automations.shutdownAutomations.canStart}
            tooltip={t("overlay.dashboard.overview.tooltip.shutdown")}
            onTooltip={handleTooltip}
            onPress={() => {
              if (props.state.automations.shutdownAutomations.canStart) {
                props.onOpenShutdown();
              }
            }}
            class="h-[150px] w-[150px] items-center justify-center"
          >
            <OverlayIcon name="power" size={72} tone="foreground" />
          </VrCard>
        </View>
      </View>

      <View class="mt-[24px] w-[500px] flex-row gap-[24px]">
        <VrCard class="h-[54px] flex-1 flex-row items-center justify-between gap-[12px] px-[16px]">
          <If when={vrcLoggedIn()}>
            <View testID="overlay-vrc-status" class="min-w-0 flex-1 flex-row items-center gap-[8px]">
              <View
                testID="overlay-vrc-status-dot"
                accessible
                accessibilityLabel={props.state.vrcStatus}
                role="status"
                class={`size-[14px] shrink-0 rounded-full ${vrcStatusDotClass(props.state.vrcStatus)}`}
              />
              <Text
                style={{ numberOfLines: 1 }}
                class="min-w-0 shrink truncate text-[20px] font-semibold text-foreground"
              >
                {props.state.vrcUsername}
              </Text>
            </View>
          </If>

          <View class="ml-auto shrink-0 flex-row items-center gap-[8px]">
            <Text
              testID="overlay-clock"
              class="text-[20px] font-semibold tabular-nums text-foreground"
            >
              {clock()}
            </Text>
            <OverlayIcon name="clock" size={20} tone="foreground" class="opacity-60" />
          </View>
        </VrCard>

        <If when={props.state.cctState.enabled}>
          <VrCard
            testID="overlay-slider-mode-toggle"
            clickable
            tooltip={t(`overlay.dashboard.overview.tooltip.sliderMode.${nextSliderMode()}`)}
            onTooltip={handleTooltip}
            onPress={() => sliderMode.set(nextSliderMode())}
            class="size-[54px] shrink-0 items-center justify-center"
          >
            <OverlayIcon
              name={sliderMode() === "BRIGHTNESS" ? "thermometer" : "sun"}
              size={28}
              tone="foreground"
            />
          </VrCard>
        </If>
      </View>

      <View
        testID="overlay-sliders-section"
        class="mt-[24px] min-h-[190px] w-[500px] justify-center gap-[18px]"
      >
        <If
          when={sliderMode() === "BRIGHTNESS"}
          else={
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
          }
        >
          <If
            when={useAdvancedBrightness()}
            else={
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
            }
          >
            <View class="w-full gap-[18px]">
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
              <OverlayBrightnessSlider
                testID="overlay-brightness-hardware"
                mode="hardware"
                label={t("overlay.brightness.hardware")}
                min={props.state.brightnessState.hardwareMinBrightness}
                max={props.state.brightnessState.hardwareMaxBrightness}
                step={1}
                value={props.state.brightnessState.hardwareBrightness}
                transitioning={props.state.brightnessState.hardwareBrightnessTransitioning}
                transitionTarget={props.state.brightnessState.hardwareBrightnessTransitionTarget}
                onChange={(value) => props.onAction({ type: "setHardwareBrightness", value })}
              />
            </View>
          </If>
        </If>
      </View>
    </View>
  );
}
