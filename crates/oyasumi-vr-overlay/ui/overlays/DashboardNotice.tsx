import { Image, Text, View } from "nsh";
import { t } from "../../../../src/i18n";
import { OverlayButton } from "./OverlayControls";
import type { OverlayUiAction } from "../types";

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
      class="flex-1 items-center justify-center bg-background p-6"
    >
      <View class="max-w-[440px] items-center gap-4 rounded-(--radius) border border-border bg-overlay-card p-6">
        <Image src="asset:/overlay/logo_icon.png" class="size-12" />
        <Text
          role="header"
          class="text-center text-(length:--type-lg) font-semibold text-foreground"
        >
          {t("steamvr-dashboard.desktopNotice.title")}
        </Text>
        <Text class="text-center text-(length:--type-sm) text-muted-foreground">
          {message()}
        </Text>
        <View class="flex-row items-center gap-2">
          <OverlayButton
            testID="overlay-dashboard-notice-action"
            variant="primary"
            size="md"
            icon="home"
            label={t("steamvr-dashboard.desktopNotice.button")}
            onPress={() => props.onAction({ type: "showMainWindow" })}
          />
        </View>
      </View>
    </View>
  );
}
