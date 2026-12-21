import { OyasumiNative, type AppRuntimeInfo } from "oyasumi-native";
import type { CoreEventEnvelope } from "../../contracts/native-types";
import type { OverlayStateSnapshot } from "../../contracts/overlay-state";
import { setSecretProtector } from "../../utils/secrets";

export type CoreCommandHandler = (
  command: string,
  args: Record<string, unknown> | undefined
) => unknown | Promise<unknown>;

type EventListener = (payload: unknown) => void;

const listenersByEvent = new Map<string, Set<EventListener>>();
let nativeSubscriptionStop: (() => void) | null = null;
let coreInitialized = false;
let testCommandHandler: CoreCommandHandler | null = null;
let lastSyncedOverlayState: OverlayStateSnapshot | null = null;
let overlaySyncListeners = new Set<(snapshot: OverlayStateSnapshot) => void>();

function ensureNativeEventBridge(): void {
  if (nativeSubscriptionStop !== null) return;
  try {
    nativeSubscriptionStop = OyasumiNative.onEvent((raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const envelope = raw as Partial<CoreEventEnvelope>;
      if (typeof envelope.name !== "string") return;
      dispatchCoreEvent(envelope.name, envelope.payload);
    });
  } catch {
    nativeSubscriptionStop = () => {};
  }
}

function dispatchCoreEvent(name: string, payload: unknown): void {
  const listeners = listenersByEvent.get(name);
  if (!listeners || listeners.size === 0) return;
  for (const listener of Array.from(listeners)) {
    try {
      listener(payload);
    } catch (err) {
      console.error(`[Bridge] Listener for event "${name}" failed:`, err);
    }
  }
}

/** Registers a mock command interceptor used by headless `nsh test` suites. */
export function setTestCommandHandler(handler: CoreCommandHandler | null): void {
  testCommandHandler = handler;
}

/** Emits a synthetic backend event into all active `onCoreEvent` subscribers. */
export function emitTestCoreEvent(name: string, payload: unknown): void {
  dispatchCoreEvent(name, payload);
}

/** Subscribes to outgoing `syncOverlayState` snapshots (used by tests and diagnostics). */
export function onOverlayStateSynced(listener: (snapshot: OverlayStateSnapshot) => void): () => void {
  overlaySyncListeners.add(listener);
  return () => {
    overlaySyncListeners.delete(listener);
  };
}

/** Returns the most recently pushed `OverlayStateSnapshot`, if any. */
export function getLastSyncedOverlayState(): OverlayStateSnapshot | null {
  return lastSyncedOverlayState;
}

/** Returns build metadata and host OS from `oyasumi-native` with a safe fallback. */
export function runtimeInfo(): AppRuntimeInfo {
  try {
    return OyasumiNative.runtimeInfo();
  } catch {
    return {
      version: "26.12.0-beta.8",
      flavour: "Dev",
      buildId: "dev",
      frameHelperVersion: "0.1.0",
      os: "linux",
    };
  }
}

/** Idempotently initializes the Rust `oyasumi-core` background runtime and DPAPI protector. */
export async function initCore(): Promise<void> {
  ensureNativeEventBridge();
  setSecretProtector({
    async protect(plain: string): Promise<string> {
      const result = await invokeCore<string>("protect_secret", { secret: plain });
      if (typeof result !== "string") {
        throw new Error("protect_secret did not return a string");
      }
      return result;
    },
    async unprotect(stored: string): Promise<string | null> {
      try {
        const result = await invokeCore<string>("unprotect_secret", { secret: stored });
        return typeof result === "string" ? result : null;
      } catch {
        return null;
      }
    },
  });
  if (coreInitialized) return;
  coreInitialized = true;
  if (testCommandHandler !== null) return;
  try {
    await OyasumiNative.initCore();
  } catch (err) {
    coreInitialized = false;
    throw err;
  }
}

/** Invokes a named `oyasumi-core` or in-process VR overlay command. */
export async function invokeCore<T = unknown>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (testCommandHandler !== null) {
    return (await testCommandHandler(command, args)) as T;
  }
  return (await OyasumiNative.invoke(command, args ?? null)) as T;
}

/** Subscribes to a named `oyasumi-core` event and returns an unsubscribe handle. */
export function onCoreEvent<T = unknown>(
  eventName: string,
  handler: (payload: T) => void
): () => void {
  ensureNativeEventBridge();
  let set = listenersByEvent.get(eventName);
  if (!set) {
    set = new Set<EventListener>();
    listenersByEvent.set(eventName, set);
  }
  const wrapped: EventListener = (payload) => handler(payload as T);
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
    if (set && set.size === 0) {
      listenersByEvent.delete(eventName);
    }
  };
}

/** Pushes an `OverlayStateSnapshot` directly into `oyasumi-vr-overlay` via in-process watch channel. */
export function syncOverlayState(snapshot: OverlayStateSnapshot): boolean {
  if (testCommandHandler !== null) {
    lastSyncedOverlayState = snapshot;
    for (const listener of Array.from(overlaySyncListeners)) {
      listener(snapshot);
    }
    return true;
  }
  try {
    OyasumiNative.syncOverlayState(snapshot);
  } catch (err) {
    console.error("[Bridge] syncOverlayState failed:", err);
    return false;
  }
  lastSyncedOverlayState = snapshot;
  for (const listener of Array.from(overlaySyncListeners)) {
    listener(snapshot);
  }
  return true;
}

/** Clears test handlers, synthetic listeners, and cached overlay state between test cases. */
export function resetBridgeForTest(): void {
  testCommandHandler = null;
  coreInitialized = false;
  lastSyncedOverlayState = null;
  listenersByEvent.clear();
  overlaySyncListeners.clear();
  setSecretProtector(null);
}
