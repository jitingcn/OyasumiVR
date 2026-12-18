import { computed, signal } from "nsh";
import {
  SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  type SetBrightnessOrCCTOptions,
} from "../../../models";
import { CancellableTask } from "../../../utils/cancellable-task";
import { clamp } from "../../../utils/number-utils";
import { appSettings, onCoreEvent } from "../../foundation";
import {
  BrightnessTransitionTask,
  createTransitionTracker,
} from "../brightness-transition";
import {
  acquireDisplayRuntimeBridge,
  knownDevices,
  onKnownDevicesChange,
  onOpenVrDevicesChange,
  onOpenVrStatusChange,
  onSteamFrameStateChange,
  openVrDevices,
} from "../runtime-state";
import { bigscreenBeyondHardwareBrightnessDriver } from "./bigscreen-beyond";
import type { HardwareBrightnessDriver } from "./driver";
import { psvr2HardwareBrightnessDriver } from "./psvr2";
import { steamFrameHardwareBrightnessDriver } from "./steam-frame";
import { steamVrAnalogGainHardwareBrightnessDriver } from "./steamvr-analog-gain";
import { valveIndexHardwareBrightnessDriver } from "./valve-index";

export type HardwareBrightnessTransition = CancellableTask & {
  readonly targetBrightness: number;
};

export interface AdoptedBrightness {
  percentage: number;
  bounds: [number, number];
}

const HEADSET_DRIVERS: HardwareBrightnessDriver[] = [
  valveIndexHardwareBrightnessDriver,
  steamFrameHardwareBrightnessDriver,
  bigscreenBeyondHardwareBrightnessDriver,
  psvr2HardwareBrightnessDriver,
];

const ALL_DRIVERS: HardwareBrightnessDriver[] = [
  ...HEADSET_DRIVERS,
  steamVrAnalogGainHardwareBrightnessDriver,
];

const transitionTracker = createTransitionTracker<HardwareBrightnessTransition>(
  (task) => task.targetBrightness
);

export const activeHardwareBrightnessDriver = signal<HardwareBrightnessDriver | null>(null);
export const hardwareBrightness = signal<number>(100);

export const hardwareBrightnessBounds = computed<[number, number]>(() => {
  const driver = activeHardwareBrightnessDriver();
  const known = knownDevices();
  openVrDevices();
  appSettings();
  if (!driver) return [0, 100];
  return driver.getBrightnessBounds(known);
});

export const hardwareBrightnessAvailable = computed<boolean>(() => {
  const driver = activeHardwareBrightnessDriver();
  return driver ? driver.isAvailable() : false;
});

export const headsetBrightnessDriverAvailable = computed<boolean>(() =>
  HEADSET_DRIVERS.some((driver) => driver.isAvailable())
);

export const activeHardwareBrightnessTransition = transitionTracker.active;
export const hardwareBrightnessTransitioning = transitionTracker.transitioning;
export const hardwareBrightnessTransitionTarget = transitionTracker.target;

const driverChangeListeners = new Set<(driver: HardwareBrightnessDriver | null) => void>();
const availabilityChangeListeners = new Set<(available: boolean) => void>();
const adoptedBrightnessListeners = new Set<(adopted: AdoptedBrightness) => void>();

let lastAvailability = false;
let lastGenericGainRange: [number, number] | null = null;
let lastAdopted: AdoptedBrightness | null = null;
let lastDriverBounds: [number, number] | null = null;

export function getLastAdoptedHardwareBrightness(): AdoptedBrightness | null {
  return lastAdopted;
}

export function onHardwareBrightnessDriverChange(
  listener: (driver: HardwareBrightnessDriver | null) => void
): () => void {
  driverChangeListeners.add(listener);
  return () => {
    driverChangeListeners.delete(listener);
  };
}

export function onHardwareBrightnessAvailabilityChange(
  listener: (available: boolean) => void
): () => void {
  availabilityChangeListeners.add(listener);
  return () => {
    availabilityChangeListeners.delete(listener);
  };
}

export function onHardwareBrightnessAdopted(
  listener: (adopted: AdoptedBrightness) => void
): () => void {
  adoptedBrightnessListeners.add(listener);
  return () => {
    adoptedBrightnessListeners.delete(listener);
  };
}

function handleAdoptedUpdate(driver: HardwareBrightnessDriver, percentage: number): void {
  if (activeHardwareBrightnessDriver() !== driver) return;
  const adopted: AdoptedBrightness = {
    percentage,
    bounds: driver.getBrightnessBounds(knownDevices()),
  };
  lastAdopted = adopted;
  hardwareBrightness.set(percentage);
  for (const listener of Array.from(adoptedBrightnessListeners)) {
    listener(adopted);
  }
}

export function syncHardwareBrightnessDriverState(): HardwareBrightnessDriver | null {
  const previousDriver = activeHardwareBrightnessDriver();
  const nextDriver = ALL_DRIVERS.find((driver) => driver.matches()) ?? null;

  if (nextDriver !== previousDriver) {
    if (
      previousDriver === steamVrAnalogGainHardwareBrightnessDriver &&
      nextDriver === null &&
      steamVrAnalogGainHardwareBrightnessDriver.restoreMaximumGain()
    ) {
      hardwareBrightness.set(100);
    }
    activeHardwareBrightnessDriver.set(nextDriver);
    lastDriverBounds = nextDriver ? nextDriver.getBrightnessBounds(knownDevices()) : null;
    for (const listener of Array.from(driverChangeListeners)) {
      listener(nextDriver);
    }
  } else if (nextDriver) {
    const nextBounds = nextDriver.getBrightnessBounds(knownDevices());
    if (
      lastDriverBounds &&
      (lastDriverBounds[0] !== nextBounds[0] || lastDriverBounds[1] !== nextBounds[1])
    ) {
      const clamped = clamp(hardwareBrightness(), nextBounds[0], nextBounds[1]);
      if (clamped !== hardwareBrightness()) {
        void setHardwareBrightness(clamped);
      }
    }
    lastDriverBounds = nextBounds;
  }

  if (nextDriver === steamVrAnalogGainHardwareBrightnessDriver) {
    const range = steamVrAnalogGainHardwareBrightnessDriver.getCurrentGainRange();
    if (
      range &&
      lastGenericGainRange &&
      (range[0] !== lastGenericGainRange[0] || range[1] !== lastGenericGainRange[1])
    ) {
      void setHardwareBrightness(
        hardwareBrightness(),
        { cancelActiveTransition: false, logReason: null },
        true
      );
    }
    lastGenericGainRange = range;
  } else {
    lastGenericGainRange = null;
  }

  const nextAvailable = nextDriver ? nextDriver.isAvailable() : false;
  if (nextAvailable !== lastAvailability) {
    lastAvailability = nextAvailable;
    for (const listener of Array.from(availabilityChangeListeners)) {
      listener(nextAvailable);
    }
  }

  return nextDriver;
}

export function cancelHardwareBrightnessTransition(): void {
  transitionTracker.cancel();
}

export async function fetchHardwareBrightness(): Promise<number | undefined> {
  const driver = syncHardwareBrightnessDriverState();
  if (!driver || !driver.isAvailable()) return undefined;
  const value = await driver.getBrightness();
  if (typeof value === "number" && Number.isFinite(value)) {
    hardwareBrightness.set(value);
    return value;
  }
  return undefined;
}

export async function setHardwareBrightness(
  percentage: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  force = false
): Promise<void> {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const driver = syncHardwareBrightnessDriverState();
  if (!driver) return;
  if (opt.cancelActiveTransition) {
    cancelHardwareBrightnessTransition();
  }
  const [min, max] = driver.getBrightnessBounds(knownDevices());
  const clamped = clamp(percentage, min, max);
  if (!force && clamped === hardwareBrightness() && !driver.pushesBrightnessChanges) {
    return;
  }
  hardwareBrightness.set(clamped);
  await driver.setBrightness(clamped);
}

export function transitionHardwareBrightness(
  percentage: number,
  durationMs: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS
): CancellableTask {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const driver = syncHardwareBrightnessDriverState();
  const bounds = driver ? driver.getBrightnessBounds(knownDevices()) : ([0, 100] as [number, number]);
  const target = clamp(percentage, bounds[0], bounds[1]);

  if (hardwareBrightness() === target) {
    const write = driver?.pushesBrightnessChanges
      ? () =>
          setHardwareBrightness(target, {
            cancelActiveTransition: true,
            logReason: opt.logReason,
          })
      : undefined;
    const noopTask = new CancellableTask<unknown>(write);
    void noopTask.start();
    return noopTask;
  }

  const fade = driver?.fade?.({
    target,
    durationMs,
    shownTarget: target,
  });
  if (fade) {
    return transitionTracker.activate(fade);
  }

  const task = new BrightnessTransitionTask(
    "HARDWARE",
    (val, writeOpt) => setHardwareBrightness(val, writeOpt),
    async () => (driver?.isAvailable() ? await fetchHardwareBrightness() : hardwareBrightness()),
    target,
    durationMs,
    { logReason: opt.logReason }
  );
  return transitionTracker.activate(task);
}

export function initHardwareBrightnessControl(options?: {
  bsbPollIntervalMs?: number;
}): () => void {
  const releaseBridge = acquireDisplayRuntimeBridge();
  const stopIndex = valveIndexHardwareBrightnessDriver.ensureListening();
  const stopFrame = steamFrameHardwareBrightnessDriver.ensureListening();
  const stopBsb = bigscreenBeyondHardwareBrightnessDriver.init({
    pollIntervalMs: options?.bsbPollIntervalMs,
  });

  const unsubs = [
    valveIndexHardwareBrightnessDriver.onBrightnessUpdate((pct) =>
      handleAdoptedUpdate(valveIndexHardwareBrightnessDriver, pct)
    ),
    steamFrameHardwareBrightnessDriver.onBrightnessUpdate((pct) =>
      handleAdoptedUpdate(steamFrameHardwareBrightnessDriver, pct)
    ),
    bigscreenBeyondHardwareBrightnessDriver.onAvailabilityChange(() =>
      syncHardwareBrightnessDriverState()
    ),
    onOpenVrStatusChange(() => syncHardwareBrightnessDriverState()),
    onOpenVrDevicesChange(() => syncHardwareBrightnessDriverState()),
    onKnownDevicesChange(() => syncHardwareBrightnessDriverState()),
    onSteamFrameStateChange(() => syncHardwareBrightnessDriverState()),
    onCoreEvent<number>("setHardwareBrightness", (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        void setHardwareBrightness(value, { cancelActiveTransition: true });
      }
    }),
  ];

  syncHardwareBrightnessDriverState();

  return () => {
    for (const unsub of unsubs) unsub();
    stopIndex();
    stopFrame();
    stopBsb();
    releaseBridge();
    cancelHardwareBrightnessTransition();
  };
}

export function resetHardwareBrightnessControlForTest(): void {
  transitionTracker.reset();
  valveIndexHardwareBrightnessDriver.resetForTest();
  steamFrameHardwareBrightnessDriver.resetForTest();
  bigscreenBeyondHardwareBrightnessDriver.resetForTest();
  activeHardwareBrightnessDriver.set(null);
  hardwareBrightness.set(100);
  lastAvailability = false;
  lastGenericGainRange = null;
  lastAdopted = null;
  lastDriverBounds = null;
  driverChangeListeners.clear();
  availabilityChangeListeners.clear();
  adoptedBrightnessListeners.clear();
}
