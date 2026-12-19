import { afterEach, expect, test } from "nsh/test";
import { resetBridgeForTest, setTestCommandHandler } from "./bridge";
import { clearStoreData, initStores, resetStoreCacheForTest } from "./store";

afterEach(() => {
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("startup skips the legacy cache and clearing it removes both live and recovery data", async () => {
  let reads = 0;
  let disk: unknown = { private: true };
  let snapshot: unknown = disk;
  setTestCommandHandler((command, args) => {
    if (args?.storeName === "cache.dat") {
      if (command === "read_store_json") {
        reads++;
        return disk;
      }
      if (command === "write_store_json") disk = args.value;
    }
    if (args?.storeName === "cache") {
      if (command === "store_safety_clear_history" && Array.isArray(args.keys) && !args.keys.length) snapshot = null;
      if (command === "store_safety_save_snapshot") snapshot = args.contents;
    }
    return null;
  });
  await initStores();
  expect(reads).toBe(0);
  await clearStoreData("cache");
  expect(disk).toEqual({});
  expect(snapshot).toBe(null);
});

test("cache clearing reports a failed removal of the legacy snapshot", async () => {
  setTestCommandHandler((command) => {
    if (command === "store_safety_clear_history") throw new Error("snapshot locked");
    return null;
  });
  await expect(clearStoreData("cache")).rejects.toThrow("snapshot locked");
});
