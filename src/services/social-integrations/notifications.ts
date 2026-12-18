import { effect, signal } from "nsh";
import type { SoundEffectConfig } from "../../models/automations";
import type { NotificationSound } from "../../models/notification-sounds";
import type { NotificationProvider, NotificationType } from "../../models/settings";
import { appSettings, invokeCore, onCoreEvent, runtimeInfo, showToast, updateAppSettings } from "../foundation";

export interface SendNotificationOptions {
  duration?: number;
  provider?: NotificationProvider;
  sound?: boolean;
  tone?: "default" | "info" | "success" | "warning" | "danger" | "destructive";
}

export interface NotificationSocketLike {
  send(data: string): void;
  close(): void;
  readonly isOpen: boolean;
}

export type NotificationWebSocketFactory = (url: string) => NotificationSocketLike;

const OVRT_WS_URL = "ws://127.0.0.1:11450/api";

export const lastOverlayNotificationId = signal<string | null>(null);

const notificationsActive = signal(false);
let ovrtEffectInstalled = false;
let ovrtSocket: NotificationSocketLike | null = null;
let ovrtSocketFactory: NotificationWebSocketFactory | null = null;
let stopAddNotificationEvent: (() => void) | null = null;

function createDefaultOvrtSocket(url: string): NotificationSocketLike {
  const ws = new WebSocket(url);
  return {
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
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

export function setNotificationProvider(provider: NotificationProvider): NotificationProvider {
  updateAppSettings({ notificationProvider: provider });
  return provider;
}

function disconnectOvrtSocket(): void {
  if (!ovrtSocket) return;
  try {
    ovrtSocket.close();
  } catch {
    // Ignore close errors.
  }
  ovrtSocket = null;
}

function ensureOvrtSocket(): void {
  if (ovrtSocket?.isOpen) return;
  disconnectOvrtSocket();
  try {
    const factory = ovrtSocketFactory ?? createDefaultOvrtSocket;
    ovrtSocket = factory(OVRT_WS_URL);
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

  try {
    switch (provider) {
      case "OYASUMIVR": {
        const result = await invokeCore<{ notificationId?: string } | null>(
          "overlay_add_notification",
          {
            message: body,
            duration,
          }
        );
        const id = result?.notificationId ?? null;
        if (id) lastOverlayNotificationId.set(id);
        return id;
      }
      case "DESKTOP": {
        const mappedTone =
          options.tone === "danger" ? "destructive" : (options.tone ?? "default");
        const toastId = showToast(displayTitle, {
          description: body === displayTitle ? undefined : body,
          tone: mappedTone,
          timeout: duration,
        });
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
        if (!ovrtSocket?.isOpen) return null;
        const packet = {
          messageType: "SendNotification",
          json: JSON.stringify({
            title: displayTitle,
            body,
            icon: [],
          }),
        };
        ovrtSocket.send(JSON.stringify(packet));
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
  disconnectOvrtSocket();
  ovrtSocketFactory = null;
  stopAddNotificationEvent?.();
  stopAddNotificationEvent = null;
  lastOverlayNotificationId.set(null);
}
