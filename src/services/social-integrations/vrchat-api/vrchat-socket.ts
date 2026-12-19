import { signal } from "nsh";
import { connect as connectWebSocket, type WebSocketConnection } from "websocket";
import type {
  UserStatus,
  VRChatCurrentUser,
  VRChatLimitedUserFriend,
  VRChatNotification,
} from "../../../models/vrchat";
import {
  buildProfileRequestHeaders,
  getActiveInternalProfile,
  getVrchatUserAgent,
  onVrchatSessionChange,
  patchCurrentVrchatUser,
  revalidateVrchatSession,
  VRCHAT_API_BASE_URL,
  vrchatHttpRequest,
  vrchatStatus,
  vrchatUser,
} from "./vrchat-auth";

export type VRChatSocketStatus = "CLOSED" | "OPENING" | "OPEN";

export interface VrchatFriendSocketEvent {
  type: "friend-online" | "friend-offline" | "friend-location" | "friend-update" | "friend-active";
  userId: string;
  location?: string;
  worldId?: string;
  user?: Partial<VRChatLimitedUserFriend>;
}

export interface VrchatGroupMemberUpdatedEvent {
  groupId: string;
  isRepresenting: boolean;
  lastPostReadAt?: string | null;
}

export interface VrchatSocketLike {
  onOpen(handler: () => void): void;
  onMessage(handler: (data: string) => void): void;
  onError(handler: (error: unknown) => void): void;
  onClose(handler: (code: number, reason: string) => void): void;
  close(): void;
}

export type VrchatWebSocketFactory = (url: string, headers: Record<string, string>) => VrchatSocketLike;

const INITIAL_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;
const HEALTHY_CONNECTION_DURATION_MS = 30_000;
const PIPELINE_TOKEN_FETCH_INTERVAL_MS = 60_000;

export const vrchatSocketStatus = signal<VRChatSocketStatus>("CLOSED");
export const vrchatSocketConsecutiveFailures = signal<number>(0);

const notificationListeners = new Set<(notification: VRChatNotification) => void>();
const friendEventListeners = new Set<(event: VrchatFriendSocketEvent) => void>();
const groupUpdateListeners = new Set<(event: VrchatGroupMemberUpdatedEvent) => void>();

let customSocketFactory: VrchatWebSocketFactory | null = null;
let activeSocket: VrchatSocketLike | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let connectionGeneration = 0;
let openedAt: number | null = null;
let cachedPipelineToken: string | null = null;
let nextTokenFetchAt = 0;

let unsubscribeSession: (() => void) | null = null;

function createNativeSocketAdapter(url: string, headers: Record<string, string>): VrchatSocketLike {
  const handlers: {
    open: (() => void) | null;
    message: ((data: string) => void) | null;
    error: ((error: unknown) => void) | null;
    close: ((code: number, reason: string) => void) | null;
  } = {
    open: null,
    message: null,
    error: null,
    close: null,
  };
  let conn: WebSocketConnection | null = null;
  let closed = false;

  void (async () => {
    try {
      conn = await connectWebSocket(url, { headers });
      if (closed) {
        await conn.close().catch(() => undefined);
        return;
      }
      handlers.open?.();
      while (!closed) {
        const frame = await conn.read();
        if (frame === null) break;
        const text =
          typeof frame === "string" ? frame : new TextDecoder().decode(frame);
        handlers.message?.(text);
      }
      if (!closed) {
        closed = true;
        handlers.close?.(conn.closeCode ?? 1000, conn.closeReason ?? "");
      }
    } catch (err) {
      if (!closed) {
        closed = true;
        handlers.error?.(err);
        handlers.close?.(1006, err instanceof Error ? err.message : String(err));
      }
    }
  })();

  return {
    onOpen(handler) {
      handlers.open = handler;
    },
    onMessage(handler) {
      handlers.message = handler;
    },
    onError(handler) {
      handlers.error = handler;
    },
    onClose(handler) {
      handlers.close = handler;
    },
    close() {
      if (closed) return;
      closed = true;
      void conn?.close(1000, "client close").catch(() => undefined);
    },
  };
}

export function setVrchatWebSocketFactory(factory: VrchatWebSocketFactory | null): void {
  customSocketFactory = factory;
}

export function onVrchatNotification(
  listener: (notification: VRChatNotification) => void
): () => void {
  notificationListeners.add(listener);
  return () => {
    notificationListeners.delete(listener);
  };
}

export function onVrchatFriendEvent(
  listener: (event: VrchatFriendSocketEvent) => void
): () => void {
  friendEventListeners.add(listener);
  return () => {
    friendEventListeners.delete(listener);
  };
}

export function onVrchatGroupMemberUpdated(
  listener: (event: VrchatGroupMemberUpdatedEvent) => void
): () => void {
  groupUpdateListeners.add(listener);
  return () => {
    groupUpdateListeners.delete(listener);
  };
}

function clearReconnectTimer(): void {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

async function resolvePipelineAuthToken(generation: number): Promise<string | null> {
  const profile = getActiveInternalProfile();
  if (!profile) return null;
  const now = Date.now();
  if (now < nextTokenFetchAt) return cachedPipelineToken ?? profile.authCookie;
  nextTokenFetchAt = now + PIPELINE_TOKEN_FETCH_INTERVAL_MS;
  cachedPipelineToken = null;

  try {
    const response = await vrchatHttpRequest({
      url: `${VRCHAT_API_BASE_URL}/auth`,
      method: "GET",
      headers: buildProfileRequestHeaders(profile),
      timeoutMs: 10_000,
    });
    if (generation !== connectionGeneration) return null;
    if (response.status >= 200 && response.status < 300 && response.body) {
      const parsed = JSON.parse(response.body) as { ok?: boolean; token?: string };
      if (parsed.ok === true && typeof parsed.token === "string" && parsed.token.length > 0) {
        cachedPipelineToken = parsed.token;
        return parsed.token;
      }
    }
  } catch {
    // Fall back to saved auth cookie when /auth token fetch fails.
  }

  return profile.authCookie;
}

function parseContentObject(content: unknown): Record<string, unknown> | null {
  if (typeof content === "string") {
    try {
      const parsed = JSON.parse(content) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  if (content && typeof content === "object" && !Array.isArray(content)) {
    return content as Record<string, unknown>;
  }
  return null;
}

export function handleVrchatPipelineMessage(raw: string): void {
  let envelope: unknown;
  try {
    envelope = JSON.parse(raw);
  } catch {
    return;
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return;

  const record = envelope as Record<string, unknown>;
  if (typeof record["err"] === "string") {
    cachedPipelineToken = null;
    return;
  }
  const type = record["type"];
  if (typeof type !== "string") return;
  const content = parseContentObject(record["content"]);
  if (!content) return;

  switch (type) {
    case "user-update": {
      const userObj = content["user"];
      if (userObj && typeof userObj === "object") {
        patchCurrentVrchatUser(userObj as Partial<VRChatCurrentUser>, true);
      }
      break;
    }
    case "notification": {
      const notification: VRChatNotification = {
        id: String(content["id"] ?? ""),
        type: String(content["type"] ?? ""),
        senderUserId: String(content["senderUserId"] ?? ""),
        senderUsername:
          typeof content["senderUsername"] === "string" ? content["senderUsername"] : undefined,
        receiverUserId:
          typeof content["receiverUserId"] === "string" ? content["receiverUserId"] : undefined,
        message: typeof content["message"] === "string" ? content["message"] : "",
        details:
          content["details"] && typeof content["details"] === "object"
            ? (content["details"] as Record<string, unknown>)
            : undefined,
        seen: typeof content["seen"] === "boolean" ? content["seen"] : undefined,
        created_at:
          typeof content["created_at"] === "string"
            ? content["created_at"]
            : new Date().toISOString(),
      };
      if (notification.receiverUserId && notification.receiverUserId !== vrchatUser()?.id) return;
      for (const listener of Array.from(notificationListeners)) {
        try {
          listener(notification);
        } catch (err) {
          console.error("[VRChatSocket] Notification listener failed:", err);
        }
      }
      break;
    }
    case "friend-online":
    case "friend-offline":
    case "friend-location":
    case "friend-update":
    case "friend-active": {
      const userId = String(content["userId"] ?? "");
      if (!userId) break;
      const rawUser =
        content["user"] && typeof content["user"] === "object"
          ? (content["user"] as Partial<VRChatLimitedUserFriend>)
          : undefined;
      const event: VrchatFriendSocketEvent = {
        type,
        userId,
        location: typeof content["location"] === "string" ? content["location"] : undefined,
        worldId: typeof content["worldId"] === "string" ? content["worldId"] : undefined,
        user:
          type === "friend-offline"
            ? { ...rawUser, id: userId, status: "offline" as UserStatus, location: "offline" }
            : rawUser,
      };
      for (const listener of Array.from(friendEventListeners)) {
        try {
          listener(event);
        } catch (err) {
          console.error("[VRChatSocket] Friend listener failed:", err);
        }
      }
      break;
    }
    case "group-member-updated": {
      const member = content["member"];
      if (!member || typeof member !== "object") break;
      const memberRec = member as Record<string, unknown>;
      const groupId = typeof memberRec["groupId"] === "string" ? memberRec["groupId"] : "";
      if (!groupId) break;
      const event: VrchatGroupMemberUpdatedEvent = {
        groupId,
        isRepresenting: Boolean(memberRec["isRepresenting"]),
        lastPostReadAt:
          typeof memberRec["lastPostReadAt"] === "string" ? memberRec["lastPostReadAt"] : null,
      };
      for (const listener of Array.from(groupUpdateListeners)) {
        try {
          listener(event);
        } catch (err) {
          console.error("[VRChatSocket] Group update listener failed:", err);
        }
      }
      break;
    }
  }
}

function scheduleReconnect(): void {
  clearReconnectTimer();
  if (!unsubscribeSession || vrchatStatus() !== "LOGGED_IN") return;
  const failures = vrchatSocketConsecutiveFailures();
  const delay = Math.min(
    INITIAL_RECONNECT_DELAY_MS * Math.pow(2, Math.max(0, failures - 1)),
    MAX_RECONNECT_DELAY_MS
  );
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectVrchatSocket();
  }, delay);
}

export async function connectVrchatSocket(): Promise<void> {
  if (vrchatSocketStatus() === "OPEN" || vrchatSocketStatus() === "OPENING") return;
  clearReconnectTimer();
  const generation = ++connectionGeneration;
  vrchatSocketStatus.set("OPENING");

  const token = await resolvePipelineAuthToken(generation);
  if (generation !== connectionGeneration) return;
  if (!token) {
    vrchatSocketStatus.set("CLOSED");
    return;
  }

  const url = `wss://pipeline.vrchat.cloud/?authToken=${encodeURIComponent(token)}`;
  const headers = { "User-Agent": getVrchatUserAgent() };
  const factory = customSocketFactory ?? createNativeSocketAdapter;

  let socket: VrchatSocketLike;
  try {
    socket = factory(url, headers);
  } catch {
    vrchatSocketStatus.set("CLOSED");
    vrchatSocketConsecutiveFailures.update((n) => n + 1);
    scheduleReconnect();
    return;
  }

  activeSocket = socket;
  openedAt = null;

  socket.onOpen(() => {
    if (activeSocket !== socket) return;
    openedAt = Date.now();
    vrchatSocketStatus.set("OPEN");
  });

  socket.onMessage((data) => {
    if (activeSocket !== socket) return;
    handleVrchatPipelineMessage(data);
  });

  socket.onError(() => {
    if (activeSocket !== socket) return;
    // Close callback handles state transition and backoff.
  });

  socket.onClose(() => {
    if (activeSocket !== socket) return;
    activeSocket = null;
    const lifetime = openedAt === null ? 0 : Date.now() - openedAt;
    openedAt = null;
    vrchatSocketStatus.set("CLOSED");
    if (lifetime >= HEALTHY_CONNECTION_DURATION_MS) {
      vrchatSocketConsecutiveFailures.set(0);
    } else {
      vrchatSocketConsecutiveFailures.update((n) => n + 1);
      if (vrchatSocketConsecutiveFailures() % 3 === 0) {
        cachedPipelineToken = null;
        void revalidateVrchatSession();
      }
    }
    scheduleReconnect();
  });
}

export function disconnectVrchatSocket(): void {
  connectionGeneration++;
  cachedPipelineToken = null;
  nextTokenFetchAt = 0;
  vrchatSocketConsecutiveFailures.set(0);
  clearReconnectTimer();
  const socket = activeSocket;
  activeSocket = null;
  openedAt = null;
  vrchatSocketStatus.set("CLOSED");
  if (socket) {
    try {
      socket.close();
    } catch {
      // Ignore close errors.
    }
  }
}

function syncSocketSession(): void {
  disconnectVrchatSocket();
  if (vrchatStatus() === "LOGGED_IN") void connectVrchatSocket();
}

export function initVrchatSocket(): void {
  if (unsubscribeSession) return;
  unsubscribeSession = onVrchatSessionChange(syncSocketSession);
  syncSocketSession();
}

export function stopVrchatSocket(): void {
  unsubscribeSession?.();
  unsubscribeSession = null;
  disconnectVrchatSocket();
}

export function resetVrchatSocketForTest(): void {
  stopVrchatSocket();
  customSocketFactory = null;
  notificationListeners.clear();
  friendEventListeners.clear();
  groupUpdateListeners.clear();
}
