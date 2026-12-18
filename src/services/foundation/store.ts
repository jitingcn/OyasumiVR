import { signal } from "nsh";
import {
  applyStoreMigration,
  decideStoreMigration,
  EVENT_LOG_STORE_MIGRATION,
  SETTINGS_STORE_MIGRATION,
  type LiveStoreState,
  type StoreCandidate,
  type StoreMigrationSpec,
} from "../../migrations";
import { deepClone } from "../../utils/object-utils";
import { invokeCore, runtimeInfo } from "./bridge";

export type StoreName = "settings" | "event_log" | "cache";

export interface StoreCheckpointMetadata {
  id: string;
  createdAt: string;
  reason: string;
  appVersion: string;
  schemaVersions: Record<string, number>;
  sizeBytes?: number;
}

const STORE_FILE_NAMES: Record<StoreName, string> = {
  settings: "settings.dat",
  event_log: "event-log.dat",
  cache: "cache.dat",
};

const STORE_SPECS: Partial<Record<StoreName, StoreMigrationSpec>> = {
  settings: SETTINGS_STORE_MIGRATION,
  event_log: EVENT_LOG_STORE_MIGRATION,
};

const storeCache = new Map<StoreName, Record<string, unknown>>();
const flushTimers = new Map<StoreName, ReturnType<typeof setTimeout>>();

/** Set to the names of any stores that fell back to defaults after recovery failure. */
export const storeRecoveryFallbacks = signal<StoreName[]>([]);

/** True once initial store hydration and migration have completed. */
export const storesLoaded = signal(false);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stableSortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableSortKeys);
  }
  if (isPlainRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      out[key] = stableSortKeys(value[key]);
    }
    return out;
  }
  return value;
}

/** Deterministic sorted-key JSON matching upstream `settings.dat` serialization. */
export function serializeSortedStore(data: Record<string, unknown>): string {
  return JSON.stringify(stableSortKeys(data));
}

async function readStoreContents(storeName: StoreName): Promise<string | null> {
  try {
    const raw = await invokeCore<unknown>("read_store_json", {
      storeName: STORE_FILE_NAMES[storeName],
    });
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "string") return raw;
    if (isPlainRecord(raw)) return JSON.stringify(raw);
    return null;
  } catch {
    return null;
  }
}

async function loadAndMigrateStore(storeName: StoreName): Promise<Record<string, unknown>> {
  const spec = STORE_SPECS[storeName];
  const fileName = STORE_FILE_NAMES[storeName];
  const liveContents = await readStoreContents(storeName);

  if (!spec) {
    if (!liveContents) return {};
    try {
      const parsed = JSON.parse(liveContents);
      return isPlainRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  let liveParsed: Record<string, unknown> | null = null;
  if (liveContents !== null) {
    try {
      const parsed = JSON.parse(liveContents);
      if (isPlainRecord(parsed)) liveParsed = parsed;
    } catch {
      liveParsed = null;
    }
  }

  const liveState: LiveStoreState = {
    exists: liveContents !== null,
    parsesAsObject: liveParsed !== null,
    contents: liveContents,
    parsed: liveParsed,
  };

  const candidates: StoreCandidate[] = [];
  if (liveContents !== null) {
    candidates.push({ id: "live", kind: "live", contents: liveContents });
  }

  // Pull snapshot and checkpoints only when live is missing or corrupt.
  if (liveParsed === null) {
    try {
      const snapshot = await invokeCore<string | null>("store_safety_read_snapshot", {
        storeName,
      });
      if (typeof snapshot === "string" && snapshot.length > 0) {
        candidates.push({ id: "snapshot", kind: "snapshot", contents: snapshot });
      }
    } catch {
      // Snapshot is optional.
    }

    try {
      const checkpoints = await listStoreCheckpoints(storeName);
      for (const cp of checkpoints) {
        const content = await invokeCore<string | null>("store_safety_read_checkpoint", {
          storeName,
          checkpointId: cp.id,
        });
        if (typeof content === "string" && content.length > 0) {
          candidates.push({ id: cp.id, kind: "checkpoint", contents: content });
        }
      }
    } catch {
      // Checkpoints are optional.
    }
  }

  const decision = await decideStoreMigration(candidates, spec);
  let resolved: Record<string, unknown>;

  if (decision.action === "keep-live" && liveParsed !== null) {
    resolved = liveParsed;
  } else if (decision.action === "install" || decision.action === "install-defaults") {
    try {
      await applyStoreMigration(decision, liveState, spec, {
        async createCheckpoint(name, reason, schemaVersions, contents) {
          await invokeCore("store_safety_create_checkpoint", {
            storeName: name,
            contents,
            reason,
            appVersion: runtimeInfo().version,
            schemaVersions,
          });
        },
        async quarantineStore(name) {
          await invokeCore("store_safety_quarantine_store", {
            storeName: name,
            storeFileName: fileName,
          });
        },
        async replaceStore(_name, contents) {
          await invokeCore("store_safety_replace_store", {
            storeFileName: fileName,
            contents,
          });
        },
        async notifyFallback(name) {
          const typed = name as StoreName;
          storeRecoveryFallbacks.update((prev) =>
            prev.includes(typed) ? prev : [...prev, typed]
          );
        },
      });
    } catch {
      // In headless test runs without disk backing, still apply the migrated JSON in memory.
    }
    try {
      const parsed = JSON.parse(decision.contents);
      resolved = isPlainRecord(parsed) ? parsed : deepClone(spec.defaults);
    } catch {
      resolved = deepClone(spec.defaults);
    }
  } else {
    resolved = deepClone(spec.defaults);
  }

  for (const [key, fallback] of Object.entries(spec.defaults)) {
    if (!(key in resolved)) {
      resolved[key] = deepClone(fallback);
    }
  }
  return resolved;
}

/** Loads and migrates `settings`, `event_log`, and `cache` stores into memory. */
export async function initStores(): Promise<void> {
  const [settings, eventLog, cache] = await Promise.all([
    loadAndMigrateStore("settings"),
    loadAndMigrateStore("event_log"),
    loadAndMigrateStore("cache"),
  ]);
  storeCache.set("settings", settings);
  storeCache.set("event_log", eventLog);
  storeCache.set("cache", cache);
  storesLoaded.set(true);
}

/** Reads a cloned key from a loaded store, falling back to `defaultValue`. */
export function getStoreKey<T>(storeName: StoreName, key: string, defaultValue: T): T {
  const bucket = storeCache.get(storeName);
  if (!bucket || !(key in bucket) || bucket[key] === undefined) {
    return deepClone(defaultValue);
  }
  return deepClone(bucket[key] as T);
}

/** Updates a key in memory and schedules a debounced sorted-JSON flush + safety snapshot. */
export function setStoreKey<T>(
  storeName: StoreName,
  key: string,
  value: T,
  options?: { immediate?: boolean }
): void {
  let bucket = storeCache.get(storeName);
  if (!bucket) {
    bucket = {};
    storeCache.set(storeName, bucket);
  }
  bucket[key] = deepClone(value);
  if (options?.immediate) {
    void flushStore(storeName);
    return;
  }
  const existing = flushTimers.get(storeName);
  if (existing !== undefined) {
    clearTimeout(existing);
  }
  flushTimers.set(
    storeName,
    setTimeout(() => {
      flushTimers.delete(storeName);
      void flushStore(storeName);
    }, 150)
  );
}

/** Persists a store immediately as sorted JSON and records a `store_safety` snapshot. */
export async function flushStore(storeName: StoreName): Promise<void> {
  const bucket = storeCache.get(storeName);
  if (!bucket) return;
  const serialized = serializeSortedStore(bucket);
  try {
    await invokeCore("write_store_json", {
      storeName: STORE_FILE_NAMES[storeName],
      value: JSON.parse(serialized) as Record<string, unknown>,
    });
    if (storeName === "settings" || storeName === "event_log") {
      await invokeCore("store_safety_save_snapshot", {
        storeName,
        contents: serialized,
      });
    }
  } catch {
    // Allow in-memory state updates in headless tests without filesystem backing.
  }
}

/** Creates a named store-safety checkpoint for the given store. */
export async function createStoreCheckpoint(
  storeName: StoreName,
  reason: string
): Promise<StoreCheckpointMetadata | null> {
  const bucket = storeCache.get(storeName) ?? {};
  const schemaVersions: Record<string, number> = {};
  for (const [key, val] of Object.entries(bucket)) {
    if (isPlainRecord(val) && typeof val.version === "number") {
      schemaVersions[key] = val.version;
    }
  }
  try {
    return await invokeCore<StoreCheckpointMetadata>("store_safety_create_checkpoint", {
      storeName,
      contents: serializeSortedStore(bucket),
      reason,
      appVersion: runtimeInfo().version,
      schemaVersions,
    });
  } catch {
    return null;
  }
}

/** Lists existing checkpoints for a store ordered newest-first. */
export async function listStoreCheckpoints(
  storeName: StoreName
): Promise<StoreCheckpointMetadata[]> {
  try {
    const list = await invokeCore<StoreCheckpointMetadata[]>("store_safety_list_checkpoints", {
      storeName,
    });
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Restores a checkpoint by id, replacing the live store and reloading memory. */
export async function restoreStoreCheckpoint(
  storeName: StoreName,
  checkpointId: string
): Promise<boolean> {
  const contents = await invokeCore<string | null>("store_safety_read_checkpoint", {
    storeName,
    checkpointId,
  });
  if (typeof contents !== "string" || contents.length === 0) return false;
  await invokeCore("store_safety_replace_store", {
    storeFileName: STORE_FILE_NAMES[storeName],
    contents,
  });
  const migrated = await loadAndMigrateStore(storeName);
  storeCache.set(storeName, migrated);
  return true;
}

/** Resets `settings` and `event_log` stores back to clean schema defaults. */
export async function resetAllStores(): Promise<void> {
  const settingsDefaults = deepClone(SETTINGS_STORE_MIGRATION.defaults);
  const eventLogDefaults = deepClone(EVENT_LOG_STORE_MIGRATION.defaults);
  storeCache.set("settings", settingsDefaults);
  storeCache.set("event_log", eventLogDefaults);
  storeCache.set("cache", {});
  await Promise.all([flushStore("settings"), flushStore("event_log"), flushStore("cache")]);
}

/** Seeds an in-memory store directly for deterministic headless tests. */
export function seedStoreForTest(storeName: StoreName, data: Record<string, unknown>): void {
  storeCache.set(storeName, deepClone(data));
}

/** Clears cached store state and pending debounce timers between tests. */
export function resetStoreCacheForTest(): void {
  for (const timer of flushTimers.values()) {
    clearTimeout(timer);
  }
  flushTimers.clear();
  storeCache.clear();
  storeRecoveryFallbacks.set([]);
  storesLoaded.set(false);
}
