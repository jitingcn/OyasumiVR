import { signal } from "nsh";
import { expect, test } from "nsh/test";
import {
  getLastSyncedOverlayState,
  onOverlayStateSynced,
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

test("overlay state sync rounds brightness and skips unchanged sub-integer updates", () => {
  resetBridgeForTest();
  resetOverlaySyncForTest();
  setTestCommandHandler(() => null);
  applyOpenvrStatusUpdate("INITIALIZED");

  const swBrightness = signal(100);
  const swTransitioning = signal(true);
  const cctVal = signal(4000);
  const micMuted = signal(false);
  let pushes = 0;
  const unsub = onOverlayStateSynced(() => {
    pushes += 1;
  });

  registerOverlayStateProviders({
    getSystemMicMuted: () => micMuted(),
    getBrightnessSnapshot: () => ({
      advancedMode: false,
      brightness: swBrightness(),
      hardwareBrightness: 100,
      softwareBrightness: swBrightness(),
      brightnessTransitioning: swTransitioning(),
      hardwareBrightnessTransitioning: false,
      softwareBrightnessTransitioning: swTransitioning(),
      brightnessTransitionTarget: 40,
      hardwareBrightnessTransitionTarget: 100,
      softwareBrightnessTransitionTarget: 40,
      hardwareBrightnessAvailable: false,
      hardwareMinBrightness: 20,
      hardwareMaxBrightness: 160,
    }),
    getCctSnapshot: () => ({
      enabled: true,
      value: cctVal(),
      min: 1000,
      max: 10000,
      transitioning: false,
      transitionTarget: cctVal(),
    }),
  });

  const stop = initOverlaySyncService();
  try {
    expect(pushes).toBe(1);
    expect(getLastSyncedOverlayState()?.brightnessState.softwareBrightness).toBe(100);

    // Fractional steps that round to the same integer do not re-push the snapshot.
    swBrightness.set(99.8);
    swBrightness.set(99.6);
    cctVal.set(4000.4);
    expect(pushes).toBe(1);

    // Crossing an integer boundary pushes the rounded percentage once.
    swBrightness.set(99.4);
    expect(pushes).toBe(2);
    expect(getLastSyncedOverlayState()?.brightnessState.softwareBrightness).toBe(99);

    // Non-brightness changes still push even when integer brightness is unchanged.
    swTransitioning.set(false);
    expect(pushes).toBe(3);
    expect(getLastSyncedOverlayState()?.brightnessState.softwareBrightnessTransitioning).toBe(false);

    micMuted.set(true);
    expect(pushes).toBe(4);
    expect(getLastSyncedOverlayState()?.systemMicMuted).toBe(true);

    // Disconnecting and reconnecting pushes the current state again cleanly.
    applyOpenvrStatusUpdate("INACTIVE");
    applyOpenvrStatusUpdate("INITIALIZED");
    expect(pushes).toBe(5);
    expect(getLastSyncedOverlayState()?.brightnessState.softwareBrightness).toBe(99);
  } finally {
    unsub();
    stop();
    applyOpenvrStatusUpdate("INACTIVE");
    resetOverlaySyncForTest();
    resetBridgeForTest();
  }
});
