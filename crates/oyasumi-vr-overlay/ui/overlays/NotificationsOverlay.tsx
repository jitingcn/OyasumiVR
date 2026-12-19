import { cleanup, effect, Image, signal, Text, View } from "nsh";
import type { OverlayNotificationItem } from "../../../../src/contracts/overlay-state";

export interface NotificationsOverlayProps {
  notifications: OverlayNotificationItem[];
}

const PROGRESS_START_DELAY_MS = 800;
const PROGRESS_TICK_MS = 50;
const MIN_PROGRESS_DURATION_MS = 100;

export function NotificationsOverlay(props: NotificationsOverlayProps) {
  const front = (): OverlayNotificationItem | null => props.notifications[0] ?? null;
  const queuedCount = (): number => Math.max(0, props.notifications.length - 1);
  const progress = signal({ id: "", percent: 0 });
  let activeId: string | null = null;
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;

  function stopTimers(): void {
    if (delayTimer !== null) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
    if (intervalTimer !== null) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }
  }

  cleanup(stopTimers);

  effect(() => {
    const active = front();
    const id = active?.id ?? null;
    if (id === activeId) return;
    activeId = id;
    stopTimers();
    if (!id) return;

    const duration = active?.duration ?? 0;
    const animDuration = Math.max(MIN_PROGRESS_DURATION_MS, duration - PROGRESS_START_DELAY_MS);
    delayTimer = setTimeout(() => {
      delayTimer = null;
      const startedAt = Date.now();
      const tick = Math.max(PROGRESS_TICK_MS, Math.ceil(animDuration / 100));
      intervalTimer = setInterval(() => {
        const pct = Math.min(100, Math.round(((Date.now() - startedAt) / animDuration) * 100));
        if (progress().id !== id || progress().percent !== pct) progress.set({ id, percent: pct });
        if (pct >= 100 && intervalTimer !== null) {
          clearInterval(intervalTimer);
          intervalTimer = null;
        }
      }, tick);
    }, PROGRESS_START_DELAY_MS);
  });

  return (
    <View testID="overlay-notifications" class="flex-1 items-center justify-center">
      <If when={front()}>
        {(item) => (
          <View class="items-center">
            <If when={queuedCount() >= 2}>
              <View class="h-[10px] w-[640px] rounded-t-[12px] border border-b-0 border-overlay-card-border bg-overlay-card/50" />
            </If>
            <If when={queuedCount() >= 1}>
              <View class="h-[12px] w-[720px] rounded-t-[14px] border border-b-0 border-overlay-card-border bg-overlay-card/65" />
            </If>
            <View
              testID={`overlay-notification-${item().id}`}
              role="status"
              class="w-[800px] items-center rounded-[16px] border border-overlay-card-border bg-overlay-card/80"
            >
              <Image src="asset:/overlay/logo.png" class="mt-[32px] mb-[20px] h-[48px] w-[300px]" />
              <View class="h-[3px] w-[600px] items-start overflow-hidden rounded-full bg-foreground/20">
                <View
                  testID="overlay-notification-progress"
                  class="h-full rounded-full bg-foreground"
                  style={{ width: `${progress().id === item().id ? progress().percent : 0}%` }}
                />
              </View>
              <Text class={`px-[40px] py-[28px] text-center text-foreground ${
                item().message.length > 180 ? "text-[21px] leading-[28px]" : "text-[28px] leading-[38px]"
              }`}>
                {item().message}
              </Text>
              <View class="mb-[10px] h-[10px] w-[128px] rounded-full bg-foreground" />
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
