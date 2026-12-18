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
  const progressPct = signal(0);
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
    progressPct.set(0);
    if (!id) return;

    const duration = active?.duration ?? 0;
    const animDuration = Math.max(MIN_PROGRESS_DURATION_MS, duration - PROGRESS_START_DELAY_MS);
    delayTimer = setTimeout(() => {
      delayTimer = null;
      const startedAt = Date.now();
      let tickedMs = 0;
      intervalTimer = setInterval(() => {
        tickedMs += PROGRESS_TICK_MS;
        const elapsed = Math.max(tickedMs, Date.now() - startedAt);
        const pct = Math.min(100, Math.round((elapsed / animDuration) * 100));
        progressPct.set(pct);
        if (pct >= 100 && intervalTimer !== null) {
          clearInterval(intervalTimer);
          intervalTimer = null;
        }
      }, PROGRESS_TICK_MS);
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
                  style={{ width: `${progressPct()}%` }}
                />
              </View>
              <Text class="px-[40px] py-[28px] text-center text-[28px] leading-[38px] text-foreground">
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
