import { Image, Text, View } from "nsh";
import type { OverlayNotificationItem } from "../../../../src/contracts/overlay-state";
import { OverlayBadge } from "./OverlayControls";

export interface NotificationsOverlayProps {
  notifications: OverlayNotificationItem[];
}

export function NotificationsOverlay(props: NotificationsOverlayProps) {
  return (
    <View
      testID="overlay-notifications"
      class="flex-1 items-center justify-end p-5 gap-2.5"
    >
      <Each of={props.notifications.slice(-4)} key={(item) => item.id}>
        {(item) => (
          <View
            testID={`overlay-notification-${item().id}`}
            role="status"
            class="w-full max-w-[440px] flex-row items-start gap-3 rounded-(--radius) border border-primary/50 bg-overlay-card px-4 py-3"
          >
            <View class="mt-0.5 shrink-0">
              <Image src="asset:/overlay/logo_icon.png" class="size-5" />
            </View>
            <View class="min-w-0 flex-1 gap-1">
              <OverlayBadge size="sm" tone="primary" label="OyasumiVR" />
              <Text class="text-(length:--type-sm) font-medium text-foreground">
                {item().message}
              </Text>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}
