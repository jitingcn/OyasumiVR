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
import type { AppSettings, EventLog } from "../../models";
import { deepClone, isPlainObject } from "../../utils/object-utils";
import { protectMqttPassword } from "../../utils/secrets";
import { invokeCore, runtimeInfo } from "./bridge";

export type StoreName = "settings" | "event_log" | "cache";
type StoreData = Record<string, unknown>;

export interface StoreCheckpointMetadata {
  id: string;
  createdAt: string;
  createdAtMillis?: number;
  sequence?: number;
  reason: string;
  appVersion: string;
  schemaVersions: Record<string, number>;
  contentSizeBytes?: number;
  contentFileExists?: boolean;
}

interface StoreState {
  data: StoreData;
  dirty: boolean;
  timer?: number;
  edits: Map<string, number>;
  writing?: Promise<void>;
  pendingRestart?: Set<string> | "all";
}

const STORE_FILE_NAMES: Record<StoreName, string> = {
  settings: "settings.dat",
  event_log: "event_log.dat",
  cache: "cache.dat",
};
const STORE_SPECS: Partial<Record<StoreName, StoreMigrationSpec>> = {
  settings: SETTINGS_STORE_MIGRATION,
  event_log: EVENT_LOG_STORE_MIGRATION,
};
const stores = new Map<StoreName, StoreState>();
export const storeRecoveryFallbacks = signal<StoreName[]>([]);
export const storesLoaded = signal(false);
let hydrationPending = false;

export function beginStoreHydration(): void {
  hydrationPending = true;
}

function store(name: StoreName): StoreState {
  let state = stores.get(name);
  if (!state) {
    state = { data: {}, dirty: false, edits: new Map() };
    stores.set(name, state);
  }
  return state;
}

function stableSortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableSortKeys);
  if (!isPlainObject(value)) return value;
  const out: StoreData = {};
  for (const key of Object.keys(value).sort()) out[key] = stableSortKeys(value[key]);
  return out;
}

export function serializeSortedStore(data: StoreData): string {
  return JSON.stringify(stableSortKeys(data));
}

function parseStore(contents: string | null): StoreData | null {
  if (!contents) return null;
  try {
    const parsed: unknown = JSON.parse(contents);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readLive(fileName: string): Promise<LiveStoreState> {
  let contents: string | null = null;
  let parsed: StoreData | null = null;
  let exists = true;
  try {
    const value = await invokeCore<unknown>("read_store_json", { storeName: fileName });
    exists = value != null;
    if (isPlainObject(value)) {
      parsed = value;
    } else if (exists) {
      contents = typeof value === "string" ? value : JSON.stringify(value);
      parsed = parseStore(contents);
    }
  } catch (error) {
    console.warn(`[Store] Cannot read ${fileName}`, error);
  }
  return { exists, contents, parsed, parsesAsObject: parsed !== null };
}

function checkpointTime(cp: StoreCheckpointMetadata): number {
  return cp.createdAtMillis ?? (Date.parse(cp.createdAt) || 0);
}

export async function listStoreCheckpoints(storeName: StoreName): Promise<StoreCheckpointMetadata[]> {
  const list = await invokeCore<StoreCheckpointMetadata[]>("store_safety_list_checkpoints", { storeName });
  return Array.isArray(list) ? list.sort((a, b) =>
    checkpointTime(b) - checkpointTime(a) || (b.sequence ?? 0) - (a.sequence ?? 0)
  ) : [];
}

async function* candidates(storeName: StoreName, live: LiveStoreState): AsyncGenerator<StoreCandidate> {
  if (live.exists) yield { id: "live", kind: "live", contents: live.parsed ?? live.contents };
  if (storeName === "event_log" && !live.exists) {
    const legacy = await readLive("event-log.dat");
    if (legacy.exists) yield { id: "event-log.dat", kind: "snapshot", contents: legacy.parsed ?? legacy.contents };
  }
  let snapshot: { contents: string | null; modifiedAtMillis: number } | null = null;
  try {
    const raw = await invokeCore<{ contents: string; modifiedAtMillis: number } | string | null>(
      "store_safety_read_snapshot", { storeName }
    );
    snapshot = typeof raw === "string" ? { contents: raw, modifiedAtMillis: 0 } : raw;
  } catch (error) {
    console.warn(`[Store] Cannot read ${storeName} snapshot`, error);
    snapshot = { contents: null, modifiedAtMillis: 0 };
  }
  let checkpoints: StoreCheckpointMetadata[] = [];
  try {
    checkpoints = await listStoreCheckpoints(storeName);
  } catch (error) {
    console.warn(`[Store] Cannot list ${storeName} checkpoints`, error);
    yield { id: "checkpoints", kind: "checkpoint", contents: null };
  }
  for (const cp of checkpoints) {
    if (snapshot && snapshot.modifiedAtMillis > checkpointTime(cp)) {
      yield { id: "snapshot", kind: "snapshot", contents: snapshot.contents };
      snapshot = null;
    }
    let contents: string | null = null;
    if (cp.contentFileExists !== false) {
      try {
        contents = await invokeCore<string>("store_safety_read_checkpoint", { storeName, checkpointId: cp.id });
      } catch (error) {
        console.warn(`[Store] Cannot read checkpoint ${cp.id}`, error);
      }
    }
    yield { id: cp.id, kind: "checkpoint", contents };
  }
  if (snapshot) yield { id: "snapshot", kind: "snapshot", contents: snapshot.contents };
}

async function saveSnapshot(storeName: StoreName, contents: string): Promise<void> {
  try {
    await invokeCore("store_safety_save_snapshot", { storeName, contents });
  } catch (error) {
    // The main file has already committed. Rolling it back would lose the user's change.
    console.error(`[Store] Could not update ${storeName} recovery snapshot`, error);
  }
}

export async function protectMqttStoreSettings(store: StoreData): Promise<boolean> {
  const settings = store.APP_SETTINGS as Partial<AppSettings> | undefined;
  if (!settings?.mqttPassword) return false;
  const mqttProtectedPassword = await protectMqttPassword(settings.mqttPassword);
  store.APP_SETTINGS = { ...settings, mqttPassword: null, mqttProtectedPassword };
  return true;
}

async function prepareStore(storeName: StoreName): Promise<{ data: StoreData; commit?: () => Promise<void> }> {
  const spec = STORE_SPECS[storeName];
  const storeFileName = STORE_FILE_NAMES[storeName];
  const live = await readLive(storeFileName);
  if (!spec) return { data: live.parsed ?? {} };
  const decision = await decideStoreMigration(candidates(storeName, live), spec);
  if (decision.action === "defer") throw new Error(`Cannot safely replace unreadable ${storeFileName}`);
  if (decision.action === "keep-live") {
    const data = live.parsed!;
    if (storeName === "settings" && await protectMqttStoreSettings(data)) {
      return {
        data,
        async commit() {
          const contents = serializeSortedStore(data);
          await invokeCore("store_safety_replace_store", { storeFileName, contents });
          await saveSnapshot(storeName, contents);
        },
      };
    }
    return { data };
  }
  const data: StoreData = JSON.parse(decision.contents);
  if (storeName === "settings" && await protectMqttStoreSettings(data)) {
    decision.contents = serializeSortedStore(data);
  }
  const commit = () => applyStoreMigration(decision, live, spec, {
    async createCheckpoint(name, reason, schemaVersions, contents) {
      if (name === "settings" && live.parsed && await protectMqttStoreSettings(live.parsed)) {
        contents = serializeSortedStore(live.parsed);
      }
      await invokeCore("store_safety_create_checkpoint", {
        storeName: name, contents, reason, appVersion: runtimeInfo().version, schemaVersions,
      });
    },
    async quarantineStore(name) {
      await invokeCore("store_safety_quarantine_store", { storeName: name, storeFileName });
    },
    async replaceStore(_name, contents) {
      await invokeCore("store_safety_replace_store", { storeFileName, contents });
      await saveSnapshot(storeName, contents);
    },
    async notifyFallback() {
      storeRecoveryFallbacks.update((prev) => prev.includes(storeName) ? prev : [...prev, storeName]);
    },
  });
  return { data, commit };
}

export async function initStores(): Promise<void> {
  beginStoreHydration();
  storesLoaded.set(false);
  const names: StoreName[] = ["settings", "event_log"];
  const loaded = await Promise.all(names.map(prepareStore));
  await Promise.all(loaded.map((entry) => entry.commit?.()));
  names.forEach((name, i) => stores.set(name, { data: loaded[i].data, dirty: false, edits: new Map() }));
  hydrationPending = false;
  storesLoaded.set(true);
}

export function getStoreKey<T>(storeName: StoreName, key: string, defaultValue: T): T {
  const value = stores.get(storeName)?.data[key];
  return deepClone(value === undefined ? defaultValue : value as T);
}

function enqueue(state: StoreState, operation: () => Promise<void>): Promise<void> {
  if (hydrationPending) return Promise.reject(new Error("Stores are not loaded"));
  if (state.timer !== undefined) {
    clearTimeout(state.timer);
    state.timer = undefined;
  }
  const result = state.writing ? state.writing.then(operation, operation) : operation();
  state.writing = result;
  const done = () => {
    if (state.writing === result) state.writing = undefined;
  };
  result.then(done, done);
  return result;
}

async function writeStore(storeName: StoreName, data: StoreData, snapshot: boolean): Promise<void> {
  if (storeName === "settings") await protectMqttStoreSettings(data);
  await invokeCore("write_store_json", { storeName: STORE_FILE_NAMES[storeName], value: data, snapshot });
}

async function persist(
  state: StoreState,
  name: StoreName,
  update?: { key: string; value: unknown; revision: number | undefined }
): Promise<void> {
  if (!update && !state.dirty) return;
  const before = state.data;
  const next = { ...before };
  if (update) next[update.key] = unlockedValue(state, update.key, update.value);
  await writeStore(name, next, name !== "cache");
  if (update && state.edits.get(update.key) !== update.revision) {
    state.dirty = true;
    scheduleFlush(name, state);
  } else if (state.data === before) {
    state.data = next;
    state.dirty = false;
  } else if (update) {
    state.data[update.key] = next[update.key];
  }
}

export function setStoreKey<T>(storeName: StoreName, key: string, value: T): void;
export function setStoreKey<T>(storeName: StoreName, key: string, value: T, options: { immediate: true }): Promise<void>;
export function setStoreKey<T>(storeName: StoreName, key: string, value: T, options?: { immediate?: boolean }): void | Promise<void>;
export function setStoreKey<T>(storeName: StoreName, key: string, value: T, options?: { immediate?: boolean }): void | Promise<void> {
  if (hydrationPending && !options?.immediate) return;
  const state = store(storeName);
  if (state.pendingRestart === "all" || state.pendingRestart?.has(key)) {
    if (options?.immediate) return Promise.reject(new Error("Restart required before changing this setting"));
    return;
  }
  const copy = deepClone(value);
  if (options?.immediate) {
    const revision = state.edits.get(key);
    return enqueue(state, async () => {
      if (state.pendingRestart === "all" || state.pendingRestart?.has(key)) {
        throw new Error("Restart required before changing this setting");
      }
      try {
        await persist(state, storeName, { key, value: copy, revision });
      } catch (error) {
        if (state.dirty) scheduleFlush(storeName, state);
        throw error;
      }
    });
  }
  scheduleWrite(storeName, state, key, copy);
}

function unlockedValue(state: StoreState, key: string, value: unknown): unknown {
  if (key !== "APP_SETTINGS" || !state.pendingRestart || state.pendingRestart === "all") return value;
  const data = { APP_SETTINGS: value };
  removeStoreKeys(data, state.pendingRestart);
  return data.APP_SETTINGS;
}

function scheduleWrite(name: StoreName, state: StoreState, key: string, value: unknown): void {
  state.edits.set(key, (state.edits.get(key) ?? 0) + 1);
  state.data = { ...state.data, [key]: unlockedValue(state, key, value) };
  state.dirty = true;
  scheduleFlush(name, state);
}

function scheduleFlush(name: StoreName, state: StoreState): void {
  if (state.timer !== undefined) {
    if (name === "event_log") return;
    clearTimeout(state.timer);
  }
  state.timer = setTimeout(() => {
    state.timer = undefined;
    void flushStore(name).catch((error) => console.error(`[Store] Could not save ${name}`, error));
  }, name === "event_log" ? 5000 : 150);
}

export function persistEventLog(value: EventLog): void {
  if (hydrationPending) return;
  scheduleWrite("event_log", store("event_log"), "EVENT_LOG", value);
}

export function flushStore(name: StoreName): Promise<void> {
  const state = stores.get(name);
  if (!state?.dirty) return state?.writing ?? Promise.resolve();
  return enqueue(state, () => persist(state, name));
}

export async function flushPendingStores(): Promise<void> {
  if (hydrationPending) return;
  do {
    await Promise.all(Array.from(stores.keys(), flushStore));
  } while (Array.from(stores.values()).some((state) => state.dirty || state.writing));
}

export async function createStoreCheckpoint(storeName: StoreName, reason: string): Promise<StoreCheckpointMetadata | null> {
  if (hydrationPending) return null;
  try {
    await flushStore(storeName);
    const bucket = { ...store(storeName).data };
    if (storeName === "settings") await protectMqttStoreSettings(bucket);
    const schemaVersions: Record<string, number> = {};
    for (const [key, val] of Object.entries(bucket)) {
      if (isPlainObject(val) && typeof val.version === "number") schemaVersions[key] = val.version;
    }
    return await invokeCore<StoreCheckpointMetadata>("store_safety_create_checkpoint", {
      storeName, contents: serializeSortedStore(bucket), reason, appVersion: runtimeInfo().version, schemaVersions,
    });
  } catch (error) {
    console.error(`[Store] Could not create ${storeName} checkpoint`, error);
    return null;
  }
}

export async function restoreStoreCheckpoint(storeName: StoreName, checkpointId: string): Promise<boolean> {
  const contents = await invokeCore<string | null>("store_safety_read_checkpoint", { storeName, checkpointId });
  const spec = STORE_SPECS[storeName];
  let data: StoreData | null;
  if (spec) {
    const decision = await decideStoreMigration([{ id: checkpointId, kind: "checkpoint", contents }], spec);
    if (decision.action !== "install") return false;
    data = JSON.parse(decision.contents);
  } else {
    data = parseStore(contents);
  }
  if (!data) return false;
  await replaceData(storeName, data);
  return true;
}

function removeStoreKeys(data: StoreData, keys: Iterable<string>): void {
  let settings: StoreData | undefined;
  for (const key of keys) {
    if (!key.startsWith("APP_SETTINGS.")) {
      delete data[key];
    } else if (isPlainObject(data.APP_SETTINGS)) {
      if (!settings) data.APP_SETTINGS = settings = { ...data.APP_SETTINGS };
      delete settings[key.slice("APP_SETTINGS.".length)];
    }
  }
}

function replaceData(name: StoreName, replacement: StoreData | null, keys?: string[]): Promise<void> {
  const state = store(name);
  const logRevision = state.edits.get("EVENT_LOG");
  return enqueue(state, async () => {
    const data = replacement ?? (keys ? { ...state.data } : deepClone(STORE_SPECS[name]?.defaults ?? {}));
    if (keys) removeStoreKeys(data, keys);
    const previousLock = state.pendingRestart;
    if (name !== "event_log" && previousLock !== "all") {
      state.pendingRestart = keys ? new Set([...(previousLock ?? []), ...keys]) : "all";
    }
    const before = state.data;
    try {
      await writeStore(name, data, false);
    } catch (error) {
      state.pendingRestart = previousLock;
      if (state.dirty) scheduleFlush(name, state);
      throw error;
    }
    if (name === "event_log" && logRevision !== state.edits.get("EVENT_LOG")) {
      state.dirty = true;
      scheduleFlush(name, state);
    } else if (state.data === before || state.pendingRestart === "all") {
      state.data = data;
      state.dirty = false;
    } else if (keys) {
      removeStoreKeys(state.data, keys);
    }
    if (name === "cache") {
      if (replacement === null) await invokeCore("store_safety_clear_history", { storeName: name, keys: [] });
      return;
    }
    const contents = JSON.stringify(data);
    if (replacement !== null) {
      await saveSnapshot(name, contents);
      return;
    }
    try {
      await invokeCore("store_safety_clear_history", { storeName: name, keys: keys ?? [] });
    } finally {
      await invokeCore("store_safety_save_snapshot", { storeName: name, contents });
    }
  });
}

export function clearStoreData(name: StoreName, keys?: string[]): Promise<void> {
  if (keys?.length === 0) return Promise.resolve();
  return replaceData(name, null, keys);
}

export function seedStoreForTest(storeName: StoreName, data: StoreData): void {
  stores.set(storeName, { data: deepClone(data), dirty: false, edits: new Map() });
}

export function resetStoreCacheForTest(): void {
  for (const state of stores.values()) {
    clearTimeout(state.timer);
  }
  stores.clear();
  hydrationPending = false;
  storeRecoveryFallbacks.set([]);
  storesLoaded.set(false);
}
