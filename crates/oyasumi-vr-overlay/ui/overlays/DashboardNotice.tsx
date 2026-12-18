import { Image, Text, View } from "nsh";
import { t } from "../../../../src/i18n";
import type { OverlayUiAction } from "../types";
import { OverlayIcon, VrCard } from "./OverlayControls";

export interface DashboardNoticeProps {
  notice?: string;
  onAction: (action: OverlayUiAction) => void;
}

export function DashboardNotice(props: DashboardNoticeProps) {
  const message = () => {
    const custom = props.notice?.trim();
    return custom && custom.length > 0
      ? custom
      : t("steamvr-dashboard.desktopNotice.message");
  };

  return (
    <View
      testID="overlay-dashboard-notice"
      class="flex-1 items-center justify-center bg-scrim/60 p-[24px]"
    >
      <View
        testID="overlay-dashboard-notice-card"
        class="w-[480px] items-center gap-[16px] rounded-[12px] border border-overlay-card-border bg-overlay-card/85 p-[28px]"
      >
        <Image src="asset:/overlay/logo_icon.png" class="size-[64px] rounded-[14px]" />
        <Text
          role="header"
          class="text-center text-[24px] leading-[32px] font-semibold text-foreground"
        >
          {t("steamvr-dashboard.desktopNotice.title")}
        </Text>
        <Text class="text-center text-[16px] leading-[24px] text-foreground/80">
          {message()}
        </Text>
        <VrCard
          testID="overlay-dashboard-notice-action"
          clickable
          active="blue"
          accessibilityLabel={t("steamvr-dashboard.desktopNotice.button")}
          onPress={() => props.onAction({ type: "showMainWindow" })}
          class="mt-[4px] flex-row items-center justify-center gap-[10px] px-[24px] py-[12px]"
        >
          <OverlayIcon name="home" size={20} tone="foreground" />
          <Text class="text-[18px] font-medium text-foreground">
            {t("steamvr-dashboard.desktopNotice.button")}
          </Text>
        </VrCard>
      </View>
    </View>
  );
}
