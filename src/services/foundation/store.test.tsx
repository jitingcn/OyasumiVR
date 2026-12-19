import { afterEach, expect, test } from "nsh/test";
import { resetBridgeForTest, setTestCommandHandler } from "./bridge";
import { clearEventLog, eventLog, initEventLog, logEvent, resetEventLogForTest } from "./event-log";
import {
  clearStoreData,
  flushPendingStores,
  flushStore,
  getStoreKey,
  initStores,
  resetStoreCacheForTest,
  restoreStoreCheckpoint,
  seedStoreForTest,
  setStoreKey,
} from "./store";

afterEach(() => {
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("recovery tries newer checkpoints independently and uses the dated snapshot before older backups", async () => {
  const reads: unknown[] = [];
  let installed = "";
  setTestCommandHandler((command, args) => {
    if (args?.storeName === "settings.dat") return { APP_SETTINGS: { version: 900 } };
    if (command === "store_safety_replace_store" && args?.storeFileName === "settings.dat") {
      installed = String(args.contents);
    }
    if (args?.storeName !== "settings") return null;
    if (command === "store_safety_read_snapshot") {
      return { modifiedAtMillis: 20, contents: '{"source":"snapshot"}' };
    }
    if (command === "store_safety_list_checkpoints") {
      return [10, 30, 40, 50].map((time) => ({ id: String(time), createdAtMillis: time }));
    }
    if (command === "store_safety_read_checkpoint") {
      reads.push(args.checkpointId);
      if (args.checkpointId === "50") throw new Error("missing content");
      if (args.checkpointId === "40") return "not JSON";
      if (args.checkpointId === "30") return '{"VRCHAT_API":{"version":999}}';
      return '{"source":"older"}';
    }
    return null;
  });
  await initStores();
  expect(reads).toEqual(["50", "40", "30"]);
  expect(JSON.parse(installed).source).toBe("snapshot");
  expect(getStoreKey("settings", "source", "")).toBe("snapshot");
});

test("an unreadable live store with no backup is not replaced with defaults", async () => {
  let replaced = false;
  setTestCommandHandler((command, args) => {
    if (command === "read_store_json" && args?.storeName === "settings.dat") throw new Error("locked");
    if (args?.storeFileName === "settings.dat") replaced = true;
    return null;
  });
  await expect(initStores()).rejects.toThrow();
  expect(replaced).toBe(false);
});

test("a failed immediate write does not leak into the next write or discard debounced settings", async () => {
  seedStoreForTest("settings", { token: "old" });
  let writes = 0;
  let disk: unknown;
  setTestCommandHandler((command, args) => {
    if (command === "write_store_json") {
      if (++writes === 1) throw new Error("disk full");
      disk = args?.value;
    }
    return null;
  });
  setStoreKey("settings", "language", "ja");
  await expect(setStoreKey("settings", "token", "rejected", { immediate: true })).rejects.toThrow("disk full");
  expect(getStoreKey("settings", "token", "")).toBe("old");
  await setStoreKey("settings", "paired", true, { immediate: true });
  await flushPendingStores();
  expect(disk).toEqual({ language: "ja", token: "old", paired: true });
  expect(getStoreKey("settings", "paired", false)).toBe(true);
  expect(writes).toBe(2);
});

test("a queued reset wins over an in-flight flush and stale service writes without losing other keys", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  let disk: unknown;
  setTestCommandHandler(async (command, args) => {
    if (command === "write_store_json") {
      if (!disk) await blocked;
      disk = args?.value;
    }
    return null;
  });
  setStoreKey("settings", "SLEEP_MODE", true);
  setStoreKey("settings", "theme", "dark");
  const writing = flushStore("settings");
  const clearing = clearStoreData("settings", ["SLEEP_MODE"]);
  release();
  await Promise.all([writing, clearing]);
  setStoreKey("settings", "SLEEP_MODE", true);
  setStoreKey("settings", "other", 3);
  await flushPendingStores();
  expect(disk).toEqual({ theme: "dark", other: 3 });
});

test("manual restore rejects bad schema before replacement and updates the recovery snapshot", async () => {
  seedStoreForTest("settings", { source: "live" });
  let snapshot = "";
  setTestCommandHandler((command, args) => {
    if (command === "store_safety_read_checkpoint") {
      return args?.checkpointId === "bad" ? '{"APP_SETTINGS":{"version":999}}' : '{"source":"restored"}';
    }
    if (command === "store_safety_save_snapshot") snapshot = String(args?.contents);
    return null;
  });
  expect(await restoreStoreCheckpoint("settings", "bad")).toBe(false);
  expect(getStoreKey("settings", "source", "")).toBe("live");
  expect(await restoreStoreCheckpoint("settings", "good")).toBe(true);
  expect(JSON.parse(snapshot).source).toBe("restored");
  expect(getStoreKey("settings", "source", "")).toBe("restored");
});

test("legacy history migrates to event_log.dat, keeps 48 hours without a count limit and clears durably", async () => {
  const logs = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), time: Date.now(), type: "sleepDetectorEnableCancelled" }));
  logs.push({ id: "expired", time: Date.now() - 49 * 3600_000, type: "sleepDetectorEnableCancelled" });
  let disk: unknown;
  setTestCommandHandler((command, args) => {
    if (command === "read_store_json" && args?.storeName === "event-log.dat") return { EVENT_LOG: { version: 6, logs } };
    if (command === "write_store_json" && args?.storeName === "event_log.dat") disk = args.value;
    return null;
  });
  await initStores();
  expect(initEventLog().logs.length).toBe(1001);
  logEvent({ type: "sleepDetectorEnableCancelled" });
  expect(eventLog().logs.length).toBe(1002);
  const clearing = clearEventLog();
  const after = logEvent({ type: "sleepDetectorEnableCancelled" });
  await clearing;
  await flushPendingStores();
  expect(disk).toEqual({ EVENT_LOG: { version: 6, logs: [after] } });
});
