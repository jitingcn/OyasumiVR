import { cleanup, Image, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import type { OverlayStateSnapshot } from "../../../../src/contracts/overlay-state";
import { t } from "../../../../src/i18n";
import { controlMotion, focusRing, pressScale } from "../../../../src/ui/styles";
import {
  formatClockTime,
  type OverlayDashboardTab,
  type OverlayUiAction,
} from "../types";
import { AutomationsPanel } from "./AutomationsPanel";
import { DeviceControlPanel } from "./DeviceControlPanel";
import {
  OverlayBadge,
  OverlayIcon,
  OverlayIconButton,
  type OverlayIconName,
} from "./OverlayControls";
import { OverviewPanel } from "./OverviewPanel";

export interface DashboardOverlayProps {
  state: OverlayStateSnapshot;
  activeTab: OverlayDashboardTab;
  onSelectTab: (tab: OverlayDashboardTab) => void;
  onAction: (action: OverlayUiAction) => void;
}

interface TabDef {
  id: OverlayDashboardTab;
  icon: OverlayIconName;
  labelKey: string;
}

const TABS: readonly TabDef[] = [
  { id: "overview", icon: "home", labelKey: "comp.dashboard-navbar.overview" },
  { id: "automations", icon: "sliders", labelKey: "overlay.dashboard.overview.tooltip.automations" },
  { id: "devices", icon: "gamepad", labelKey: "comp.device-list.title" },
];

export function DashboardOverlay(props: DashboardOverlayProps) {
  const clock = signal(formatClockTime(new Date()));
  const timer = setInterval(() => {
    clock.set(formatClockTime(new Date()));
  }, 30_000);
  cleanup(() => clearInterval(timer));

  return (
    <View
      testID="overlay-dashboard"
      class="flex-1 bg-background p-3 gap-2"
    >
      <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-1.5">
        <View class="flex-row items-center gap-2">
          <Image src="asset:/overlay/logo_icon.png" class="size-6 shrink-0" />
          <Text class="text-(length:--type-base) font-semibold text-foreground">
            OyasumiVR
          </Text>
          <If when={props.state.sleepMode}>
            <OverlayBadge
              size="sm"
              tone="overlay-active"
              icon="moon"
              label={t("overlay.dashboard.overview.active")}
            />
          </If>
        </View>

        <View class="flex-row items-center gap-2">
          <View class="flex-row items-center gap-1 rounded-full bg-surface-2 px-2.5 py-1">
            <OverlayIcon name="clock" size={12} tone="muted-foreground" />
            <Text
              testID="overlay-clock"
              class="font-mono text-(length:--type-xs) tabular-nums text-foreground"
            >
              {clock()}
            </Text>
          </View>
          <OverlayIconButton
            testID="overlay-close-dashboard"
            icon="x"
            size="sm"
            variant="ghost"
            accessibilityLabel={t("shared.modals.close")}
            onPress={() => props.onAction({ type: "closeDashboard" })}
          />
        </View>
      </View>

      <View
        role="tablist"
        class="flex-row gap-1.5 rounded-(--radius) border border-border bg-surface-1 p-1"
      >
        <Each of={TABS} key={(tab) => tab.id}>
          {(tab) => {
            const isSelected = () => props.activeTab === tab().id;
            return (
              <BaseButton
                testID={`overlay-tab-${tab().id}`}
                accessibilityLabel={t(tab().labelKey)}
                onPress={() => {
                  props.onSelectTab(tab().id);
                  props.onAction({ type: "setTab", tab: tab().id });
                }}
                class={`flex-1 flex-row items-center justify-center gap-1.5 rounded-(--radius) px-2.5 py-1.5 ${focusRing} ${controlMotion} ${pressScale} ${
                  isSelected()
                    ? "bg-primary"
                    : "bg-transparent hover:bg-surface-2"
                }`}
              >
                <OverlayIcon
                  name={tab().icon}
                  size={14}
                  tone={isSelected() ? "primary-foreground" : "muted-foreground"}
                />
                <Text
                  style={{ numberOfLines: 1, textAlignVertical: "center" }}
                  class={`truncate text-(length:--type-xs) font-semibold ${
                    isSelected() ? "text-primary-foreground" : "text-muted-foreground"
                  }`}
                >
                  {t(tab().labelKey)}
                </Text>
              </BaseButton>
            );
          }}
        </Each>
      </View>

      <View class="flex-1 min-h-0">
        <If when={props.activeTab === "overview"}>
          <OverviewPanel state={props.state} onAction={props.onAction} />
        </If>
        <If when={props.activeTab === "automations"}>
          <AutomationsPanel state={props.state} onAction={props.onAction} />
        </If>
        <If when={props.activeTab === "devices"}>
          <DeviceControlPanel state={props.state} onAction={props.onAction} />
        </If>
      </View>
    </View>
  );
}
