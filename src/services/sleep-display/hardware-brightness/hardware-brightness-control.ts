import { computed, effect, signal } from "nsh";
import {
  SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  type SetBrightnessOrCCTOptions,
} from "../../../models";
import { CancellableTask } from "../../../utils/cancellable-task";
import { clamp } from "../../../utils/number-utils";
import { appSettings, onCoreEvent } from "../../foundation";
import { bsbCoolingPending } from "../../hardware-system/bigscreen-beyond-automations";
import {
  BrightnessTransitionTask,
  createTransitionTracker,
} from "../brightness-transition";
import {
  acquireDisplayRuntimeBridge,
  knownDevices,
  onKnownDevicesChange,
  onSteamFrameStateChange,
  openVrDevices,
} from "../runtime-state";
import { bigscreenBeyondHardwareBrightnessDriver } from "./bigscreen-beyond";
import type { HardwareBrightnessDriver } from "./driver";
import { psvr2HardwareBrightnessDriver } from "./psvr2";
import { steamFrameHardwareBrightnessDriver } from "./steam-frame";
import { findConnectedHmd, steamVrAnalogGainHardwareBrightnessDriver } from "./steamvr-analog-gain";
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
let lastHmdSerial: string | undefined;
let readRevision = 0;
let hasDeviceValue = false;
const running = signal(false);
let settingsObserved = false;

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
  readRevision++;
  hasDeviceValue = true;
  lastAdopted = adopted;
  hardwareBrightness.set(percentage);
  for (const listener of Array.from(adoptedBrightnessListeners)) {
    listener(adopted);
  }
}

export function syncHardwareBrightnessDriverState(readOnConnect = true): HardwareBrightnessDriver | null {
  const previousDriver = activeHardwareBrightnessDriver();
  const nextDriver = ALL_DRIVERS.find((driver) => driver.matches()) ?? null;

  const serial = findConnectedHmd()?.serialNumber;
  const changed = nextDriver !== previousDriver ||
    (nextDriver !== bigscreenBeyondHardwareBrightnessDriver && serial !== lastHmdSerial);
  const bounds = nextDriver?.getBrightnessBounds(knownDevices()) ?? null;
  const range = nextDriver === steamVrAnalogGainHardwareBrightnessDriver
    ? steamVrAnalogGainHardwareBrightnessDriver.getCurrentGainRange()
    : null;
  const boundsChanged = !changed && bounds && lastDriverBounds &&
    (bounds[0] !== lastDriverBounds[0] || bounds[1] !== lastDriverBounds[1]);
  const rangeChanged = !changed && range && lastGenericGainRange &&
    (range[0] !== lastGenericGainRange[0] || range[1] !== lastGenericGainRange[1]);
  const available = nextDriver?.isAvailable() ?? false;
  const availabilityChanged = available !== lastAvailability;

  lastDriverBounds = bounds;
  lastGenericGainRange = range;
  lastHmdSerial = serial;
  lastAvailability = available;

  if (changed) {
    readRevision++;
    hasDeviceValue = false;
    lastAdopted = null;
    if (previousDriver === steamVrAnalogGainHardwareBrightnessDriver &&
        !nextDriver && steamVrAnalogGainHardwareBrightnessDriver.restoreMaximumGain()) {
      hardwareBrightness.set(100);
    }
    activeHardwareBrightnessDriver.set(nextDriver);
    for (const listener of driverChangeListeners) listener(nextDriver);
  }
  if (nextDriver && bounds && hasDeviceValue && (boundsChanged || rangeChanged)) {
    const clamped = clamp(hardwareBrightness(), bounds[0], bounds[1]);
    if (rangeChanged || clamped !== hardwareBrightness()) {
      if (boundsChanged) cancelHardwareBrightnessTransition();
      void writeBrightness(nextDriver, clamped);
    }
  }
  if (availabilityChanged) {
    for (const listener of availabilityChangeListeners) listener(available);
  }
  if (readOnConnect && nextDriver && available && (changed || availabilityChanged) &&
      (!nextDriver.pushesBrightnessChanges || nextDriver === valveIndexHardwareBrightnessDriver)) {
    void readBrightness(nextDriver);
  }
  return nextDriver;
}

export function cancelHardwareBrightnessTransition(): void {
  transitionTracker.cancel();
}

export async function fetchHardwareBrightness(): Promise<number | undefined> {
  const driver = syncHardwareBrightnessDriverState(false);
  if (!driver || !driver.isAvailable()) return undefined;
  return readBrightness(driver);
}

async function readBrightness(driver: HardwareBrightnessDriver): Promise<number | undefined> {
  const revision = ++readRevision;
  const value = await driver.getBrightness();
  if (revision !== readRevision || !driver.isAvailable() || !Number.isFinite(value)) return undefined;
  handleAdoptedUpdate(driver, value);
  return value;
}

async function writeBrightness(driver: HardwareBrightnessDriver, percentage: number): Promise<void> {
  readRevision++;
  const beyond = driver === bigscreenBeyondHardwareBrightnessDriver;
  if (beyond) {
    const applied = await driver.setBrightness(percentage);
    if (!applied || activeHardwareBrightnessDriver() !== driver) return;
  }
  hasDeviceValue = true;
  hardwareBrightness.set(percentage);
  if (!beyond) await driver.setBrightness(percentage);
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
  if (!force && hasDeviceValue && clamped === hardwareBrightness() && !driver.pushesBrightnessChanges &&
      !(driver === bigscreenBeyondHardwareBrightnessDriver && bsbCoolingPending())) {
    return;
  }
  await writeBrightness(driver, clamped);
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
    const write = driver?.pushesBrightnessChanges || driver === bigscreenBeyondHardwareBrightnessDriver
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
    onKnownDevicesChange(() => syncHardwareBrightnessDriverState()),
    onSteamFrameStateChange(() => syncHardwareBrightnessDriverState()),
    onCoreEvent<number>("setHardwareBrightness", (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        void setHardwareBrightness(value, { cancelActiveTransition: true });
      }
    }),
  ];

  const stopFrame = steamFrameHardwareBrightnessDriver.ensureListening();
  syncHardwareBrightnessDriverState();
  steamFrameHardwareBrightnessDriver.onStateUpdated();
  running.set(true);
  if (!settingsObserved) {
    settingsObserved = true;
    let unsafe = appSettings().bigscreenBeyondUnsafeBrightness;
    effect(() => {
      if (!running()) return;
      const next = appSettings().bigscreenBeyondUnsafeBrightness;
      if (unsafe === next) return;
      unsafe = next;
      queueMicrotask(() => {
        if (running()) syncHardwareBrightnessDriverState();
      });
    });
  }

  return () => {
    running.set(false);
    readRevision++;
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
  lastHmdSerial = undefined;
  hasDeviceValue = false;
  readRevision++;
  running.set(false);
  driverChangeListeners.clear();
  availabilityChangeListeners.clear();
  adoptedBrightnessListeners.clear();
}
