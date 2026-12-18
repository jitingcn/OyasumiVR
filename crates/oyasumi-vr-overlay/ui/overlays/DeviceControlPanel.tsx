import { cleanup, Image, signal, Text, View, type Signal } from "nsh";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import type { OverlayUiAction } from "../types";
import { OverlayIcon, VrCard } from "./OverlayControls";

export interface DeviceControlPanelProps {
  state: OverlayStateSnapshot;
  onBack: () => void;
  onAction: (action: OverlayUiAction) => void;
}

const PRESS_COOLDOWN_MS = 400;
const AUTO_CLOSE_DELAY_MS = 500;
const NOTIFICATION_DURATION_MS = 3000;

export function DeviceControlPanel(props: DeviceControlPanelProps) {
  const controllersReady = signal(true);
  const trackersReady = signal(true);
  const bothReady = signal(true);
  const timers: ReturnType<typeof setTimeout>[] = [];

  function scheduleTimer(ms: number, fn: () => void): void {
    const id = setTimeout(() => {
      const idx = timers.indexOf(id);
      if (idx >= 0) timers.splice(idx, 1);
      fn();
    }, ms);
    timers.push(id);
  }

  cleanup(() => {
    for (const id of timers) {
      clearTimeout(id);
    }
    timers.length = 0;
  });

  const hasActiveControllers = () =>
    props.state.deviceInfo.controllers.some((d) => d.canPowerOff && !d.isTurningOff);

  const hasActiveTrackers = () =>
    props.state.deviceInfo.trackers.some((d) => d.canPowerOff && !d.isTurningOff);

  const canTurnOffControllers = () => hasActiveControllers() && controllersReady();
  const canTurnOffTrackers = () => hasActiveTrackers() && trackersReady();
  const canTurnOffBoth = () =>
    canTurnOffControllers() && canTurnOffTrackers() && bothReady();

  function startCooldown(ready: Signal<boolean>): void {
    ready.set(false);
    scheduleTimer(PRESS_COOLDOWN_MS, () => ready.set(true));
  }

  function handleTooltip(text: string | null): void {
    props.onAction({ type: "showTooltip", text });
  }

  function handleTurnOffControllers(): void {
    if (!canTurnOffControllers()) return;
    startCooldown(controllersReady);
    props.onAction({
      type: "addNotification",
      message: t("notifications.turningOffControllers.content"),
      duration: NOTIFICATION_DURATION_MS,
    });
    props.onAction({ type: "powerOffAllDevices", target: "controllers" });
    scheduleTimer(AUTO_CLOSE_DELAY_MS, () => props.onAction({ type: "closeDashboard" }));
  }

  function handleTurnOffTrackers(): void {
    if (!canTurnOffTrackers()) return;
    startCooldown(trackersReady);
    props.onAction({
      type: "addNotification",
      message: t("notifications.turningOffTrackers.content"),
      duration: NOTIFICATION_DURATION_MS,
    });
    props.onAction({ type: "powerOffAllDevices", target: "trackers" });
  }

  function handleTurnOffBoth(): void {
    if (!canTurnOffBoth()) return;
    startCooldown(controllersReady);
    startCooldown(trackersReady);
    startCooldown(bothReady);
    props.onAction({
      type: "addNotification",
      message: t("notifications.turningOffControllersAndTrackers.content"),
      duration: NOTIFICATION_DURATION_MS,
    });
    props.onAction({ type: "powerOffAllDevices", target: "all" });
    scheduleTimer(AUTO_CLOSE_DELAY_MS, () => props.onAction({ type: "closeDashboard" }));
  }

  return (
    <View testID="overlay-devices-panel" class="w-[500px] items-center">
      <View class="h-[56px] w-full flex-row items-center justify-between">
        <VrCard
          testID="overlay-devices-back"
          clickable
          accessibilityLabel={t("shared.modals.back")}
          onPress={props.onBack}
          class="size-[56px] shrink-0 items-center justify-center"
        >
          <OverlayIcon name="arrow-left" size={28} tone="foreground" />
        </VrCard>
        <Text class="flex-1 text-center text-[28px] leading-[36px] font-medium text-foreground">
          {t("overlay.dashboard.deviceControl.title")}
        </Text>
        <View class="size-[56px] shrink-0" />
      </View>

      <View class="my-[20px] h-[2px] w-[100px] rounded-full bg-foreground/80" />

      <View class="w-[500px] flex-row justify-center gap-[24px]">
        <VrCard
          testID="overlay-power-off-all-controllers"
          clickable
          disabled={!canTurnOffControllers()}
          tooltip={t("overlay.dashboard.deviceControl.turnOff.AllControllers")}
          onTooltip={handleTooltip}
          onPress={handleTurnOffControllers}
          class="h-[164px] w-[150px] items-center justify-center gap-[10px] p-[12px]"
        >
          <Image src="asset:/overlay/icon_controller.png" class="size-[68px]" />
          <Text class="text-center text-[13px] leading-[17px] font-medium text-foreground/90">
            {t("overlay.dashboard.deviceControl.turnOff.AllControllers")}
          </Text>
        </VrCard>

        <VrCard
          testID="overlay-power-off-all-trackers"
          clickable
          disabled={!canTurnOffTrackers()}
          tooltip={t("overlay.dashboard.deviceControl.turnOff.AllTrackers")}
          onTooltip={handleTooltip}
          onPress={handleTurnOffTrackers}
          class="h-[164px] w-[150px] items-center justify-center gap-[10px] p-[12px]"
        >
          <Image src="asset:/overlay/icon_tracker.png" class="size-[68px]" />
          <Text class="text-center text-[13px] leading-[17px] font-medium text-foreground/90">
            {t("overlay.dashboard.deviceControl.turnOff.AllTrackers")}
          </Text>
        </VrCard>

        <VrCard
          testID="overlay-power-off-all-both"
          clickable
          disabled={!canTurnOffBoth()}
          tooltip={t("overlay.dashboard.deviceControl.turnOff.AllControllersAndTrackers")}
          onTooltip={handleTooltip}
          onPress={handleTurnOffBoth}
          class="h-[164px] w-[150px] items-center justify-center gap-[10px] p-[12px]"
        >
          <View class="flex-row items-center justify-center gap-[8px]">
            <Image src="asset:/overlay/icon_controller.png" class="size-[50px]" />
            <Image src="asset:/overlay/icon_tracker.png" class="size-[50px]" />
          </View>
          <Text class="text-center text-[13px] leading-[17px] font-medium text-foreground/90">
            {t("overlay.dashboard.deviceControl.turnOff.AllControllersAndTrackers")}
          </Text>
        </VrCard>
      </View>
    </View>
  );
}
