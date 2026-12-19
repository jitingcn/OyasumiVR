import { afterEach, expect, test } from "nsh/test";
import { resetBridgeForTest, setTestCommandHandler } from "./bridge";
import {
  clearStoreData,
  createStoreCheckpoint,
  flushPendingStores,
  getStoreKey,
  initStores,
  persistEventLog,
  resetStoreCacheForTest,
  setStoreKey,
  storesLoaded,
} from "./store";

afterEach(() => {
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("a locked log prevents settings recovery and service writes until all stores can load", async () => {
  let locked = true;
  const writes: string[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "read_store_json") {
      if (args?.storeName === "event_log.dat" && locked) throw new Error("locked");
      return null;
    }
    if (command === "store_safety_read_snapshot") {
      return args?.storeName === "settings" ? '{"language":"ja"}' : null;
    }
    if (command === "store_safety_list_checkpoints") return [];
    writes.push(command);
    return null;
  });

  const loading = initStores();
  setStoreKey("settings", "language", "en");
  expect(getStoreKey("settings", "language", null)).toBe(null);
  await expect(loading).rejects.toThrow();
  expect(storesLoaded()).toBe(false);
  setStoreKey("settings", "language", "de");
  persistEventLog({ version: 6, logs: [] });
  await expect(setStoreKey("settings", "language", "fr", { immediate: true })).rejects.toThrow();
  await expect(clearStoreData("settings")).rejects.toThrow();
  expect(await createStoreCheckpoint("settings", "manual")).toBe(null);
  await flushPendingStores();
  expect(writes).toEqual([]);

  locked = false;
  await initStores();
  expect(getStoreKey("settings", "language", "")).toBe("ja");
  expect(writes).toContain("store_safety_save_snapshot");
  await setStoreKey("settings", "language", "fr", { immediate: true });
  expect(writes).toContain("write_store_json");
});
