import { cleanup, effect, signal, Text, View } from "nsh";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import type { OverlayDashboardTab, OverlayUiAction } from "../types";
import { AutomationsPanel } from "./AutomationsPanel";
import { DeviceControlPanel } from "./DeviceControlPanel";
import { OverlayIcon, VrCard } from "./OverlayControls";
import { OverviewPanel } from "./OverviewPanel";

export interface DashboardOverlayProps {
  state: OverlayStateSnapshot;
  activeTab: OverlayDashboardTab;
  onSelectTab: (tab: OverlayDashboardTab) => void;
  onAction: (action: OverlayUiAction) => void;
}

const SHUTDOWN_CONFIRM_LOCK_MS = 2000;

export function DashboardOverlay(props: DashboardOverlayProps) {
  const shutdownConfirmOpen = signal(false);
  const shutdownConfirmLocked = signal(false);
  let lockTimer: ReturnType<typeof setTimeout> | null = null;

  function clearLockTimer(): void {
    if (lockTimer !== null) {
      clearTimeout(lockTimer);
      lockTimer = null;
    }
  }

  cleanup(clearLockTimer);

  function openShutdownDialog(): void {
    clearLockTimer();
    shutdownConfirmOpen.set(true);
    shutdownConfirmLocked.set(true);
    lockTimer = setTimeout(() => {
      shutdownConfirmLocked.set(false);
      lockTimer = null;
    }, SHUTDOWN_CONFIRM_LOCK_MS);
  }

  function closeShutdownDialog(): void {
    clearLockTimer();
    shutdownConfirmOpen.set(false);
    shutdownConfirmLocked.set(false);
  }

  effect(() => {
    if (props.state.automations.shutdownAutomations.running && shutdownConfirmOpen()) {
      closeShutdownDialog();
    }
  });

  function confirmShutdownSequence(): void {
    if (
      shutdownConfirmLocked() ||
      props.state.automations.shutdownAutomations.running ||
      !props.state.automations.shutdownAutomations.canStart
    ) {
      return;
    }
    props.onAction({ type: "triggerShutdownSequence" });
    closeShutdownDialog();
    props.onAction({ type: "closeDashboard" });
  }

  function navigateTo(tab: OverlayDashboardTab): void {
    props.onSelectTab(tab);
    props.onAction({ type: "setTab", tab });
  }

  const isShutdownRunning = () => props.state.automations.shutdownAutomations.running;
  const confirmDisabled = () =>
    shutdownConfirmLocked() ||
    isShutdownRunning() ||
    !props.state.automations.shutdownAutomations.canStart;

  return (
    <View testID="overlay-dashboard" class="flex-1 items-center justify-center">
      <If
        when={isShutdownRunning()}
        else={
          <If
            when={shutdownConfirmOpen()}
            else={
              <View class="items-center justify-center">
                <If when={props.activeTab === "overview"}>
                  <OverviewPanel
                    state={props.state}
                    onNavigate={navigateTo}
                    onOpenShutdown={openShutdownDialog}
                    onAction={props.onAction}
                  />
                </If>
                <If when={props.activeTab === "automations"}>
                  <AutomationsPanel
                    state={props.state}
                    onBack={() => navigateTo("overview")}
                    onAction={props.onAction}
                  />
                </If>
                <If when={props.activeTab === "devices"}>
                  <DeviceControlPanel
                    state={props.state}
                    onBack={() => navigateTo("overview")}
                    onAction={props.onAction}
                  />
                </If>
              </View>
            }
          >
            <VrCard
              testID="overlay-shutdown-dialog"
              role="alertdialog"
              class="w-[440px] items-center gap-[16px] p-[24px]"
            >
              <Text class="text-center text-[22px] leading-[30px] font-semibold text-foreground">
                {t("overlay.dashboard.shutdownSequence.dialog.title")}
              </Text>
              <View class="h-[2px] w-[50px] rounded-full bg-foreground/80" />
              <Text class="text-center text-[17px] leading-[24px] text-foreground/90">
                {t("overlay.dashboard.shutdownSequence.dialog.message")}
              </Text>
              <View class="mt-[8px] w-full flex-row gap-[16px]">
                <VrCard
                  testID="overlay-shutdown-dialog-cancel"
                  clickable
                  accessibilityLabel={t("shared.modals.cancel")}
                  onPress={closeShutdownDialog}
                  class="flex-1 items-center justify-center px-[16px] py-[14px]"
                >
                  <Text class="text-center text-[18px] font-medium text-foreground">
                    {t("shared.modals.cancel")}
                  </Text>
                </VrCard>
                <VrCard
                  testID="overlay-shutdown-confirm"
                  clickable
                  active="red"
                  disabled={confirmDisabled()}
                  accessibilityLabel={t("overlay.dashboard.shutdownSequence.dialog.start")}
                  onPress={confirmShutdownSequence}
                  class="flex-1 items-center justify-center px-[16px] py-[14px]"
                >
                  <Text class="text-center text-[18px] font-medium text-foreground">
                    {t("overlay.dashboard.shutdownSequence.dialog.start")}
                  </Text>
                </VrCard>
              </View>
            </VrCard>
          </If>
        }
      >
        <VrCard
          testID="overlay-shutdown-running"
          role="alertdialog"
          class="w-[420px] items-center gap-[22px] p-[28px]"
        >
          <OverlayIcon
            name="loader"
            size={48}
            tone="overlay-active"
            class="motion-safe:animate-spin"
          />
          <Text class="text-center text-[28px] leading-[36px] font-semibold text-foreground">
            {t("shutdown-automations.overlay.title")}
          </Text>
          <VrCard
            testID="overlay-shutdown-cancel"
            clickable
            active="red"
            accessibilityLabel={t("shutdown-automations.overlay.cancel")}
            onPress={() => props.onAction({ type: "cancelShutdownSequence" })}
            class="w-full items-center justify-center px-[20px] py-[14px]"
          >
            <Text class="text-center text-[20px] font-medium text-foreground">
              {t("shutdown-automations.overlay.cancel")}
            </Text>
          </VrCard>
        </VrCard>
      </If>
    </View>
  );
}
