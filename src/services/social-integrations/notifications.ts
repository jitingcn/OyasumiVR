import { effect, Notifications, signal } from "nsh";
import { t } from "../../i18n";
import type { SoundEffectConfig } from "../../models/automations";
import {
  getBuiltInNotificationSound,
  type NotificationSound,
} from "../../models/notification-sounds";
import type { NotificationProvider, NotificationType } from "../../models/settings";
import {
  appSettings,
  dismissToast,
  invokeCore,
  onCoreEvent,
  onSleepModeChange,
  runtimeInfo,
  showToast,
  updateAppSettings,
} from "../foundation";
import { registerSleepDetectorNotificationAdapter } from "../sleep-display";

export interface SendNotificationOptions {
  duration?: number;
  immediate?: boolean;
  provider?: NotificationProvider;
  sound?: boolean;
  tone?: "default" | "info" | "success" | "warning" | "danger" | "destructive";
}

export interface NotificationSocketLike {
  send(data: string): void;
  close(): void;
  readonly isOpen: boolean;
  readonly isConnecting?: boolean;
  onOpen?: (listener: () => void) => void;
}

export type NotificationWebSocketFactory = (url: string) => NotificationSocketLike;

const OVRT_WS_URL = "ws://127.0.0.1:11450/api";
const MAX_OVRT_PENDING_PACKETS = 8;
const MAX_TRACKED_DESKTOP_TOASTS = 64;
const DEFAULT_NOTIFICATION_SOUND = getBuiltInNotificationSound("pebbles");

export const lastOverlayNotificationId = signal<string | null>(null);

const notificationsActive = signal(false);
const desktopToastExpiries = new Map<string, number>();
const ovrtPendingPackets: Array<{ id: string; data: string }> = [];
let ovrtNextPacketId = 0;
let desktopNotificationId = 0;
let providerSelection = 0;
let ovrtEffectInstalled = false;
let ovrtSocket: NotificationSocketLike | null = null;
let ovrtSocketFactory: NotificationWebSocketFactory | null = null;
let stopAddNotificationEvent: (() => void) | null = null;
let stopSleepModeListener: (() => void) | null = null;

function createDefaultOvrtSocket(url: string): NotificationSocketLike {
  const ws = new WebSocket(url);
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    get isConnecting() {
      return ws.readyState === WebSocket.CONNECTING;
    },
    onOpen(listener: () => void) {
      ws.addEventListener("open", listener);
    },
    send(data: string) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    },
    close() {
      try {
        ws.close();
      } catch {
        // Ignore close errors.
      }
    },
  };
}

export function setOvrToolkitWebSocketFactory(factory: NotificationWebSocketFactory | null): void {
  ovrtSocketFactory = factory;
}

export function isNotificationTypeEnabled(type: NotificationType): boolean {
  return appSettings().notificationsEnabled.types.includes(type);
}

export async function playSound(
  sound: NotificationSound,
  volume: number | null = null
): Promise<void> {
  const effectiveVolume =
    volume === null ? appSettings().generalNotificationVolume / 100.0 : volume;
  if (effectiveVolume <= 0) return;
  if (sound.type === "BUILT_IN") {
    await invokeCore("play_sound", {
      name: sound.id,
      volume: effectiveVolume,
    }).catch((err) => {
      console.error(`[Notifications] Could not play sound "${sound.id}":`, err);
    });
  }
}

export async function playSoundConfig(config: SoundEffectConfig | undefined): Promise<void> {
  if (!config || !config.enabled) return;
  await playSound(config.sound, config.volume / 100.0);
}

export async function setNotificationProvider(provider: NotificationProvider): Promise<NotificationProvider> {
  const selection = ++providerSelection;
  if (provider === "DESKTOP") {
    let permission = await Notifications.permission().catch(() => "unavailable");
    if (permission === "default") {
      permission = await Notifications.requestPermission().catch(() => "denied");
    }
    if (selection !== providerSelection) return appSettings().notificationProvider;
    if (permission !== "granted") {
      provider = "OYASUMIVR";
      showToast(t("toasts.desktopNotificationsBlocked.title"), {
        description: t("toasts.desktopNotificationsBlocked.message"),
        tone: "warning",
        timeout: 8000,
      });
    }
  }
  updateAppSettings({ notificationProvider: provider });
  return provider;
}

function pruneExpiredDesktopToasts(now = Date.now()): void {
  for (const [toastId, expiresAt] of desktopToastExpiries) {
    if (expiresAt <= now) {
      desktopToastExpiries.delete(toastId);
    }
  }
}

function flushOvrtPendingPackets(): void {
  if (!ovrtSocket?.isOpen || ovrtPendingPackets.length === 0) return;
  const queued = ovrtPendingPackets.splice(0, ovrtPendingPackets.length);
  for (const entry of queued) {
    if (!ovrtSocket?.isOpen) break;
    ovrtSocket.send(entry.data);
  }
}

function disconnectOvrtSocket(): void {
  ovrtPendingPackets.length = 0;
  if (!ovrtSocket) return;
  try {
    ovrtSocket.close();
  } catch {
    // Ignore close errors.
  }
  ovrtSocket = null;
}

function ensureOvrtSocket(): void {
  if (ovrtSocket?.isOpen || ovrtSocket?.isConnecting) return;
  disconnectOvrtSocket();
  try {
    const factory = ovrtSocketFactory ?? createDefaultOvrtSocket;
    const socket = factory(OVRT_WS_URL);
    ovrtSocket = socket;
    socket.onOpen?.(() => {
      if (ovrtSocket === socket) {
        flushOvrtPendingPackets();
      }
    });
  } catch {
    ovrtSocket = null;
  }
}

export async function sendNotification(
  title: string,
  message?: string,
  options: SendNotificationOptions = {}
): Promise<string | null> {
  const duration = options.duration ?? 3000;
  const provider = options.provider ?? appSettings().notificationProvider;
  const body = message !== undefined && message.length > 0 ? message : title;
  const displayTitle = message !== undefined && message.length > 0 ? title : "OyasumiVR";

  if (options.sound && provider !== "XSOVERLAY") {
    void playSound(DEFAULT_NOTIFICATION_SOUND);
  }

  try {
    switch (provider) {
      case "OYASUMIVR": {
        const result = await invokeCore<{ notificationId?: string } | null>(
          "overlay_add_notification",
          {
            message: body,
            duration,
            ...(options.immediate ? { immediate: true } : {}),
          }
        );
        const id = result?.notificationId ?? null;
        if (id) lastOverlayNotificationId.set(id);
        return id;
      }
      case "DESKTOP": {
        const id = `desktop-${Date.now()}-${++desktopNotificationId}`;
        const shown = await Notifications.show({
          id,
          title: displayTitle,
          body,
          silent: true,
        }).catch(() => false);
        if (shown) return id;
        pruneExpiredDesktopToasts();
        const mappedTone =
          options.tone === "danger" ? "destructive" : (options.tone ?? "default");
        const toastId = showToast(displayTitle, {
          description: body === displayTitle ? undefined : body,
          tone: mappedTone,
          timeout: duration,
        });
        if (toastId) {
          while (desktopToastExpiries.size >= MAX_TRACKED_DESKTOP_TOASTS) {
            const oldest = desktopToastExpiries.keys().next().value;
            if (oldest === undefined) break;
            desktopToastExpiries.delete(oldest);
          }
          const ttlMs = duration > 0 ? duration + 1_000 : 60_000;
          desktopToastExpiries.set(toastId, Date.now() + ttlMs);
        }
        return toastId;
      }
      case "XSOVERLAY": {
        const payload = {
          messageType: 1,
          index: 0,
          volume: options.sound ? 1.0 : 0.0,
          audioPath: options.sound ? "default" : "",
          timeout: duration / 1000,
          title: displayTitle,
          content: body,
          icon: "",
          height: 175,
          opacity: 0,
          useBase64Icon: false,
          sourceApp: `OyasumiVR/${runtimeInfo().version}`,
        };
        const bytes = Array.from(new TextEncoder().encode(JSON.stringify(payload)));
        await invokeCore("xsoverlay_send_message", { message: bytes });
        return null;
      }
      case "OVRTOOLKIT": {
        ensureOvrtSocket();
        if (!ovrtSocket) return null;
        const serialized = JSON.stringify({
          messageType: "SendNotification",
          json: JSON.stringify({
            title: displayTitle,
            body,
            icon: [],
          }),
        });
        if (ovrtSocket.isOpen) {
          flushOvrtPendingPackets();
          ovrtSocket.send(serialized);
        } else if (ovrtSocket.isConnecting) {
          if (ovrtPendingPackets.length >= MAX_OVRT_PENDING_PACKETS) {
            ovrtPendingPackets.shift();
          }
          const pendingId = `ovrt-pending-${++ovrtNextPacketId}`;
          ovrtPendingPackets.push({ id: pendingId, data: serialized });
          return pendingId;
        }
        return null;
      }
    }
  } catch (err) {
    console.warn("[Notifications] Failed to send notification:", err);
  }
  return null;
}

export async function clearOverlayNotification(id: string): Promise<void> {
  if (!id) return;
  if (id.startsWith("desktop-")) {
    await Notifications.close(id);
    return;
  }
  const pendingIdx = ovrtPendingPackets.findIndex((entry) => entry.id === id);
  if (pendingIdx !== -1) {
    ovrtPendingPackets.splice(pendingIdx, 1);
    return;
  }
  pruneExpiredDesktopToasts();
  if (desktopToastExpiries.delete(id)) {
    dismissToast(id);
    return;
  }
  await invokeCore("overlay_clear_notification", { notificationId: id }).catch(() => undefined);
  if (lastOverlayNotificationId() === id) {
    lastOverlayNotificationId.set(null);
  }
}

export function initNotificationsService(): void {
  notificationsActive.set(true);
  if (!stopAddNotificationEvent) {
    stopAddNotificationEvent = onCoreEvent<{ message: string; duration?: number }>(
      "add-notification-event",
      (payload) => {
        if (!payload?.message) return;
        void sendNotification("OyasumiVR", payload.message, {
          duration: payload.duration ?? 3000,
        });
      }
    );
  }
  if (!stopSleepModeListener) {
    stopSleepModeListener = onSleepModeChange((transition) => {
      if (!notificationsActive()) return;
      if (transition.enabled) {
        if (isNotificationTypeEnabled("SLEEP_MODE_ENABLED")) {
          void sendNotification(t("notifications.sleepModeEnabled.content"));
        }
      } else {
        if (isNotificationTypeEnabled("SLEEP_MODE_DISABLED")) {
          void sendNotification(t("notifications.sleepModeDisabled.content"));
        }
      }
    });
  }
  registerSleepDetectorNotificationAdapter({
    sendNotification: (message, duration, immediate) =>
      sendNotification(message, undefined, { duration, immediate }),
    clearNotification: (id) => clearOverlayNotification(id),
    playCancelSound: () => playSound(DEFAULT_NOTIFICATION_SOUND),
  });
  if (!ovrtEffectInstalled) {
    ovrtEffectInstalled = true;
    effect(() => {
      if (!notificationsActive()) return;
      const provider = appSettings().notificationProvider;
      if (provider === "OVRTOOLKIT") {
        ensureOvrtSocket();
      } else {
        disconnectOvrtSocket();
      }
    });
  }
}

export function resetNotificationsForTest(): void {
  notificationsActive.set(false);
  desktopToastExpiries.clear();
  disconnectOvrtSocket();
  ovrtNextPacketId = 0;
  ovrtSocketFactory = null;
  stopAddNotificationEvent?.();
  stopAddNotificationEvent = null;
  stopSleepModeListener?.();
  stopSleepModeListener = null;
  registerSleepDetectorNotificationAdapter(null);
  lastOverlayNotificationId.set(null);
}
