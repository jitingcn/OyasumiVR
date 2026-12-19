import { computed, effect, signal } from "nsh";
import {
  SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  type SetBrightnessOrCCTOptions,
  type SetBrightnessOrCCTReason,
} from "../../models";
import { CancellableTask } from "../../utils/cancellable-task";
import { clamp, lerp } from "../../utils/number-utils";
import { automationConfigs, onCoreEvent, updateAutomationConfig } from "../foundation";
import { BrightnessTransitionTask, createTransitionTracker } from "./brightness-transition";
import {
  activeHardwareBrightnessDriver,
  bigscreenBeyondHardwareBrightnessDriver,
  cancelHardwareBrightnessTransition,
  getLastAdoptedHardwareBrightness,
  hardwareBrightness,
  hardwareBrightnessBounds,
  onHardwareBrightnessAdopted,
  onHardwareBrightnessAvailabilityChange,
  onHardwareBrightnessDriverChange,
  setHardwareBrightness,
  type AdoptedBrightness,
  type HardwareBrightnessDriver,
} from "./hardware-brightness";
import { knownDevices } from "./runtime-state";
import {
  cancelSoftwareBrightnessTransition,
  setSoftwareBrightness,
  softwareBrightness,
} from "./software-brightness";

export type SimpleBrightnessTransition = CancellableTask & {
  readonly targetBrightness: number;
};

/**
 * Splits a 0-100 simple brightness percentage across software dimming below the hardware
 * minimum and hardware brightness above it.
 */
export function splitSimpleBrightness(
  percentage: number,
  [min, max]: [number, number]
): { software: number; hardware: number } {
  const clamped = clamp(percentage, 0, 100);
  const floor = Math.max(min, 0);
  if (floor > 0 && clamped < floor) {
    return { software: lerp(0, 100, clamped / floor), hardware: min };
  }
  if (floor >= 100) {
    return { software: 100, hardware: min };
  }
  return {
    software: 100,
    hardware: lerp(min, max, (clamped - floor) / (100 - floor)),
  };
}

const transitionTracker = createTransitionTracker<SimpleBrightnessTransition>(
  (task) => task.targetBrightness
);

export const simpleBrightness = signal<number>(100);

export const brightnessAdvancedMode = computed<boolean>(
  () => automationConfigs().BRIGHTNESS_AUTOMATIONS.advancedMode
);

export const activeSimpleBrightnessTransition = transitionTracker.active;
export const simpleBrightnessTransitioning = transitionTracker.transitioning;
export const simpleBrightnessTransitionTarget = transitionTracker.target;

const activeEpoch = signal<number>(0);
let effectRegistered = false;
let lastObservedAdvancedMode: boolean | null = null;
let modeGeneration = 0;
let writeGeneration = 0;
let settingBrightness = 0;
let lastDriver: HardwareBrightnessDriver | null = null;
let deferredAdoption: AdoptedBrightness | null = null;

async function applyAdvancedModeChange(advancedMode: boolean): Promise<void> {
  modeGeneration += 1;
  cancelSimpleBrightnessTransition();
  cancelHardwareBrightnessTransition();
  cancelSoftwareBrightnessTransition();
  if (!advancedMode) {
    await setSimpleBrightness(simpleBrightness(), {
      cancelActiveTransition: true,
      logReason: null,
    });
  }
}

function ensureModeEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const nextAdvanced = brightnessAdvancedMode();
    if (nextAdvanced === lastObservedAdvancedMode) return;
    lastObservedAdvancedMode = nextAdvanced;
    queueMicrotask(() => {
      if (activeEpoch() && nextAdvanced === brightnessAdvancedMode()) {
        void applyAdvancedModeChange(nextAdvanced);
      }
    });
  });
}

async function adoptHardwareBrightness(adopted: AdoptedBrightness): Promise<void> {
  if (brightnessAdvancedMode() || activeSimpleBrightnessTransition() !== null) return;
  if (!activeHardwareBrightnessDriver()) return;
  if (settingBrightness > 0) {
    deferredAdoption = adopted;
    return;
  }
  const { percentage: hardware, bounds } = adopted;
  const [min, max] = bounds;
  if (hardware <= min + 0.01) {
    simpleBrightness.set(clamp((min * softwareBrightness()) / 100, 0, 100));
    return;
  }
  const span = max - min;
  const derived =
    span > 0
      ? clamp(min + ((hardware - min) / span) * (100 - min), 0, 100)
      : clamp(hardware, 0, 100);
  simpleBrightness.set(derived);
  if (softwareBrightness() < 100) {
    await setSoftwareBrightness(100, {
      cancelActiveTransition: true,
      logReason: null,
    });
  }
}

function adoptDeferredReport(): void {
  const deferred = deferredAdoption;
  if (settingBrightness > 0 || !deferred) return;
  deferredAdoption = null;
  if (deferred.percentage === hardwareBrightness()) {
    void adoptHardwareBrightness(deferred);
  }
}

async function applySoftwarePart(simple: number, bounds: [number, number]): Promise<void> {
  const clamped = clamp(simple, 0, 100);
  simpleBrightness.set(clamped);
  await setSoftwareBrightness(splitSimpleBrightness(clamped, bounds).software, {
    cancelActiveTransition: true,
    logReason: null,
  });
}

function createDeviceFade(
  target: number,
  durationMs: number,
  logReason: SetBrightnessOrCCTReason | null
): SimpleBrightnessTransition | null {
  const driver = activeHardwareBrightnessDriver();
  if (!driver?.fade) return null;
  const from = simpleBrightness();
  const bounds = driver.getBrightnessBounds(knownDevices());
  let softwareTask: BrightnessTransitionTask | null = null;

  const fade = driver.fade({
    target: splitSimpleBrightness(target, bounds).hardware,
    durationMs,
    simple: { from, to: target },
    shownTarget: target,
    onAccept: () => {
      softwareTask = new BrightnessTransitionTask(
        "SIMPLE",
        (simple) => applySoftwarePart(simple, bounds),
        async () => from,
        target,
        fade!.durationMs,
        { logReason }
      );
      void softwareTask.start();
    },
  });
  if (!fade) return null;

  cancelSimpleBrightnessTransition();
  writeGeneration += 1;

  fade.onCancelled.subscribe(() => {
    softwareTask?.cancel();
    if (fade.end !== "changedOnDevice") return;
    const unsub = onHardwareBrightnessAdopted((adopted) => {
      unsub();
      void adoptHardwareBrightness(adopted);
    });
  });

  fade.onComplete.subscribe(() => {
    if (fade.end !== "completed") return;
    softwareTask?.cancel();
    void applySoftwarePart(target, bounds);
  });

  return transitionTracker.activate(fade);
}

async function applySimpleBrightness(
  percentage: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS
): Promise<void> {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const clamped = clamp(percentage, 0, 100);
  const currentModeGen = modeGeneration;
  const currentWriteGen = ++writeGeneration;
  if (opt.cancelActiveTransition) {
    cancelSimpleBrightnessTransition();
  }
  const driver = activeHardwareBrightnessDriver();
  const beyond = driver === bigscreenBeyondHardwareBrightnessDriver;
  if (!beyond) simpleBrightness.set(clamped);

  let softwareTarget = clamped;
  let hardwareTarget = 100;
  const usesHardware = driver !== null;
  if (usesHardware) {
    const bounds = hardwareBrightnessBounds();
    ({ software: softwareTarget, hardware: hardwareTarget } = splitSimpleBrightness(
      clamped,
      bounds
    ));
  }

  if (currentModeGen !== modeGeneration) return;
  if (beyond) {
    await setHardwareBrightness(hardwareTarget, { cancelActiveTransition: true, logReason: null });
    if (currentModeGen !== modeGeneration || currentWriteGen !== writeGeneration ||
        activeHardwareBrightnessDriver() !== driver || hardwareBrightness() !== hardwareTarget) return;
    simpleBrightness.set(clamped);
  }
  await setSoftwareBrightness(softwareTarget, {
    cancelActiveTransition: true,
    logReason: null,
  });

  if (currentModeGen !== modeGeneration) return;
  if (currentWriteGen !== writeGeneration) return;
  if (usesHardware && !beyond) {
    await setHardwareBrightness(hardwareTarget, {
      cancelActiveTransition: true,
      logReason: null,
    });
  }
}

export function cancelSimpleBrightnessTransition(): void {
  transitionTracker.cancel();
}

export async function setSimpleBrightness(
  percentage: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS
): Promise<void> {
  settingBrightness += 1;
  try {
    await applySimpleBrightness(percentage, options);
  } finally {
    settingBrightness -= 1;
    adoptDeferredReport();
  }
}

export function transitionSimpleBrightness(
  percentage: number,
  durationMs: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS
): CancellableTask {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const target = clamp(percentage, 0, 100);

  if (simpleBrightness() === target) {
    cancelSimpleBrightnessTransition();
    const driver = activeHardwareBrightnessDriver();
    const write = driver?.pushesBrightnessChanges || driver === bigscreenBeyondHardwareBrightnessDriver
      ? () =>
          setSimpleBrightness(target, {
            cancelActiveTransition: true,
            logReason: opt.logReason,
          })
      : undefined;
    const noopTask = new CancellableTask<unknown>(write);
    void noopTask.start();
    return noopTask;
  }

  const fade = createDeviceFade(target, durationMs, opt.logReason);
  if (fade) return fade;

  const task = new BrightnessTransitionTask(
    "SIMPLE",
    (val, writeOpt) => setSimpleBrightness(val, writeOpt),
    async () => simpleBrightness(),
    target,
    durationMs,
    { logReason: opt.logReason }
  );
  return transitionTracker.activate(task);
}

export async function setAdvancedBrightnessMode(advancedMode: boolean): Promise<void> {
  const previous = brightnessAdvancedMode();
  if (previous === advancedMode) {
    lastObservedAdvancedMode = advancedMode;
    return;
  }
  lastObservedAdvancedMode = advancedMode;
  updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", { advancedMode });
  await applyAdvancedModeChange(advancedMode);
}

export function initSimpleBrightnessService(): () => void {
  ensureModeEffect();
  lastObservedAdvancedMode = brightnessAdvancedMode();
  lastDriver = activeHardwareBrightnessDriver();
  activeEpoch.update((n) => n + 1);

  const unsubs = [
    onCoreEvent<number>("setSimpleBrightness", (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        void setSimpleBrightness(value, { cancelActiveTransition: true });
      }
    }),
    onHardwareBrightnessDriverChange((driver) => {
      if (driver) lastDriver = driver;
    }),
    onHardwareBrightnessAvailabilityChange((available) => {
      if (available || brightnessAdvancedMode()) return;
      if ((activeHardwareBrightnessDriver() ?? lastDriver)?.pushesBrightnessChanges) return;
      void setSimpleBrightness(simpleBrightness(), {
        cancelActiveTransition: true,
        logReason: null,
      });
    }),
    onHardwareBrightnessAdopted((adopted) => {
      void adoptHardwareBrightness(adopted);
    }),
  ];

  const initial = getLastAdoptedHardwareBrightness();
  if (initial) void adoptHardwareBrightness(initial);

  return () => {
    for (const unsub of unsubs) unsub();
    activeEpoch.set(0);
    lastObservedAdvancedMode = null;
    cancelSimpleBrightnessTransition();
  };
}

export function resetSimpleBrightnessForTest(): void {
  activeEpoch.set(0);
  transitionTracker.reset();
  simpleBrightness.set(100);
  lastObservedAdvancedMode = null;
  modeGeneration = 0;
  writeGeneration = 0;
  settingBrightness = 0;
  lastDriver = null;
  deferredAdoption = null;
}
