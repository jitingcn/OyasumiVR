import { signal } from "nsh";
import { expect, test } from "nsh/test";
import {
  getLastSyncedOverlayState,
  resetBridgeForTest,
  setTestCommandHandler,
} from "../foundation";
import { applyOpenvrStatusUpdate } from "../hardware-system/openvr";
import {
  initOverlaySyncService,
  registerOverlayStateProviders,
  resetOverlaySyncForTest,
} from "./overlay-sync";

test("VR snapshots pause offline and reconnect with the current microphone state", () => {
  resetBridgeForTest();
  resetOverlaySyncForTest();
  setTestCommandHandler(() => null);
  applyOpenvrStatusUpdate("INACTIVE");
  const muted = signal(false);
  let reads = 0;
  registerOverlayStateProviders({
    getSystemMicMuted: () => {
      reads += 1;
      return muted();
    },
  });
  const stop = initOverlaySyncService();
  try {
    expect(reads).toBe(0);
    expect(getLastSyncedOverlayState()).toBeNull();
    applyOpenvrStatusUpdate("INITIALIZED");
    expect(getLastSyncedOverlayState()?.systemMicMuted).toBe(false);
    applyOpenvrStatusUpdate("INACTIVE");
    const offlineReads = reads;
    muted.set(true);
    expect(reads).toBe(offlineReads);
    applyOpenvrStatusUpdate("INITIALIZED");
    expect(getLastSyncedOverlayState()?.systemMicMuted).toBe(true);
  } finally {
    stop();
    applyOpenvrStatusUpdate("INACTIVE");
    resetOverlaySyncForTest();
    resetBridgeForTest();
  }
});
