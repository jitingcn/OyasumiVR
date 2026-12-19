import { signal } from "nsh";
import type { VRCLogEvent } from "../../models/core-bindings";
import type {
  VRChatLogEvent,
  VRChatOnLocationChangeEvent,
  VRChatOnPlayerJoinedEvent,
  VRChatOnPlayerLeftEvent,
} from "../../models/vrchat-log-event";
import { invokeCore, onCoreEvent } from "../foundation";

export interface VrcLogWorldPlayer {
  displayName: string;
  userId: string;
  joinedAt: number;
}

const MAX_LOG_EVENT_HISTORY = 200;

export const vrcLogWorldPlayers = signal<VrcLogWorldPlayer[]>([]);
export const vrcLogCurrentLocation = signal<string | null>(null);
export const vrcLogInitialLoadComplete = signal<boolean>(false);
export const vrcLogCurrentFile = signal<string | null>(null);
export const vrcLogEvents = signal<VRChatLogEvent[]>([]);

const logEventListeners = new Set<(event: VRChatLogEvent) => void>();
const playerJoinListeners = new Set<(event: VRChatOnPlayerJoinedEvent) => void>();
const playerLeaveListeners = new Set<(event: VRChatOnPlayerLeftEvent) => void>();
const locationChangeListeners = new Set<(event: VRChatOnLocationChangeEvent) => void>();
const leftRoomListeners = new Set<(timestamp: Date, initialLoad: boolean) => void>();

let stopLogEvent: (() => void) | null = null;
let stopLogFileEvent: (() => void) | null = null;
let initialized = false;

export function parseVrcLogNameAndId(data: string): { displayName: string; userId: string } {
  const trimmed = data.trim();
  const parts = trimmed.split(" ");
  if (
    parts.length > 1 &&
    parts[parts.length - 1].startsWith("(") &&
    parts[parts.length - 1].endsWith(")")
  ) {
    return {
      displayName: parts.slice(0, parts.length - 1).join(" "),
      userId: parts[parts.length - 1].slice(1, -1),
    };
  }
  return {
    displayName: trimmed,
    userId: "",
  };
}

function recordLogEvent(event: VRChatLogEvent): void {
  vrcLogEvents.update((prev) => [event, ...prev].slice(0, MAX_LOG_EVENT_HISTORY));
  for (const listener of Array.from(logEventListeners)) {
    try {
      listener(event);
    } catch (err) {
      console.error("[VRChatLog] Event listener failed:", err);
    }
  }
}

function handleRawVrcLogEvent(raw: VRCLogEvent): void {
  if (!raw || typeof raw.event !== "string") return;
  const timestamp = new Date(typeof raw.time === "number" ? raw.time : Date.now());
  const initialLoad = Boolean(raw.initialLoad);

  switch (raw.event) {
    case "InitialLoadComplete": {
      vrcLogInitialLoadComplete.set(true);
      break;
    }
    case "OnPlayerJoined": {
      const { displayName, userId } = parseVrcLogNameAndId(raw.data ?? "");
      const event: VRChatOnPlayerJoinedEvent = {
        type: "OnPlayerJoined",
        timestamp,
        initialLoad,
        displayName,
        userId,
      };
      vrcLogWorldPlayers.update((players) => {
        const exists = players.some((p) =>
          userId ? p.userId === userId : p.displayName === displayName
        );
        if (exists) {
          return players.map((p) =>
            (userId ? p.userId === userId : p.displayName === displayName)
              ? { ...p, displayName, userId: userId || p.userId }
              : p
          );
        }
        return [...players, { displayName, userId, joinedAt: timestamp.getTime() }];
      });
      recordLogEvent(event);
      for (const listener of Array.from(playerJoinListeners)) {
        try {
          listener(event);
        } catch (err) {
          console.error("[VRChatLog] Player join listener failed:", err);
        }
      }
      break;
    }
    case "OnPlayerLeft": {
      const { displayName, userId } = parseVrcLogNameAndId(raw.data ?? "");
      const event: VRChatOnPlayerLeftEvent = {
        type: "OnPlayerLeft",
        timestamp,
        initialLoad,
        displayName,
        userId,
      };
      vrcLogWorldPlayers.update((players) =>
        players.filter((p) => (userId ? p.userId !== userId : p.displayName !== displayName))
      );
      recordLogEvent(event);
      for (const listener of Array.from(playerLeaveListeners)) {
        try {
          listener(event);
        } catch (err) {
          console.error("[VRChatLog] Player leave listener failed:", err);
        }
      }
      break;
    }
    case "OnLocationChange": {
      const instanceId = raw.data ?? "";
      const event: VRChatOnLocationChangeEvent = {
        type: "OnLocationChange",
        timestamp,
        initialLoad,
        instanceId,
      };
      vrcLogCurrentLocation.set(instanceId || null);
      vrcLogWorldPlayers.set([]);
      recordLogEvent(event);
      for (const listener of Array.from(locationChangeListeners)) {
        try {
          listener(event);
        } catch (err) {
          console.error("[VRChatLog] Location change listener failed:", err);
        }
      }
      break;
    }
    case "OnPlayerLeftRoom": {
      vrcLogWorldPlayers.set([]);
      vrcLogCurrentLocation.set(null);
      for (const listener of Array.from(leftRoomListeners)) {
        try {
          listener(timestamp, initialLoad);
        } catch (err) {
          console.error("[VRChatLog] Left room listener failed:", err);
        }
      }
      break;
    }
  }
}

export function onVrcLogEvent(listener: (event: VRChatLogEvent) => void): () => void {
  logEventListeners.add(listener);
  return () => {
    logEventListeners.delete(listener);
  };
}

export function onVrcPlayerJoin(listener: (event: VRChatOnPlayerJoinedEvent) => void): () => void {
  playerJoinListeners.add(listener);
  return () => {
    playerJoinListeners.delete(listener);
  };
}

export function onVrcPlayerLeave(listener: (event: VRChatOnPlayerLeftEvent) => void): () => void {
  playerLeaveListeners.add(listener);
  return () => {
    playerLeaveListeners.delete(listener);
  };
}

export function onVrcLocationChange(
  listener: (event: VRChatOnLocationChangeEvent) => void
): () => void {
  locationChangeListeners.add(listener);
  return () => {
    locationChangeListeners.delete(listener);
  };
}

export function onVrcPlayerLeftRoom(
  listener: (timestamp: Date, initialLoad: boolean) => void
): () => void {
  leftRoomListeners.add(listener);
  return () => {
    leftRoomListeners.delete(listener);
  };
}

export async function initVrchatLogService(): Promise<void> {
  if (!initialized) {
    initialized = true;
    stopLogEvent = onCoreEvent<VRCLogEvent>("vrc-log-event", handleRawVrcLogEvent);
    stopLogFileEvent = onCoreEvent<string | null>("vrc-log-current-file-event", (path) => {
      vrcLogCurrentFile.set(typeof path === "string" ? path : null);
    });
    await invokeCore("init_vrc_log_watcher").catch(() => {
      detachLogListeners();
    });
  }
}

export async function stopVrchatLogService(): Promise<void> {
  if (!initialized) return;
  detachLogListeners();
  await invokeCore("stop_vrc_log_watcher").catch(() => undefined);
}

function detachLogListeners(): void {
  stopLogEvent?.();
  stopLogEvent = null;
  stopLogFileEvent?.();
  stopLogFileEvent = null;
  initialized = false;
}

export function resetVrchatLogForTest(): void {
  detachLogListeners();
  vrcLogWorldPlayers.set([]);
  vrcLogCurrentLocation.set(null);
  vrcLogInitialLoadComplete.set(false);
  vrcLogCurrentFile.set(null);
  vrcLogEvents.set([]);
  logEventListeners.clear();
  playerJoinListeners.clear();
  playerLeaveListeners.clear();
  locationChangeListeners.clear();
  leftRoomListeners.clear();
}
