import { signal } from "nsh";
import {
  SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  type SetBrightnessOrCCTOptions,
} from "../../models";
import { CancellableTask } from "../../utils/cancellable-task";
import { clamp } from "../../utils/number-utils";
import { invokeCore, onCoreEvent } from "../foundation";
import { BrightnessTransitionTask, createTransitionTracker } from "./brightness-transition";

export const DEFAULT_SOFTWARE_BRIGHTNESS_GAMMA = 0.55;

const transitionTracker = createTransitionTracker<BrightnessTransitionTask>(
  (task) => task.targetBrightness
);

export const softwareBrightness = signal<number>(100);
export const softwareBrightnessGamma = signal<number | null>(DEFAULT_SOFTWARE_BRIGHTNESS_GAMMA);
let lastApplyFailed = false;

export const activeSoftwareBrightnessTransition = transitionTracker.active;
export const softwareBrightnessTransitioning = transitionTracker.transitioning;
export const softwareBrightnessTransitionTarget = transitionTracker.target;

async function applySoftwareBrightness(percentage: number): Promise<void> {
  try {
    await invokeCore("openvr_set_image_brightness", {
      brightness: clamp(percentage, 0, 100) / 100,
      perceivedBrightnessAdjustmentGamma: softwareBrightnessGamma(),
    });
    lastApplyFailed = false;
  } catch {
    lastApplyFailed = true;
    // Ignore when OpenVR overlay bridge is unavailable in headless runs.
  }
}

export async function setSoftwareBrightnessGamma(gamma: number | null): Promise<void> {
  softwareBrightnessGamma.set(gamma);
  await applySoftwareBrightness(softwareBrightness());
}

export function cancelSoftwareBrightnessTransition(): void {
  transitionTracker.cancel();
}

export async function setSoftwareBrightness(
  percentage: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  force = false
): Promise<void> {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  if (opt.cancelActiveTransition) {
    cancelSoftwareBrightnessTransition();
  }
  const clamped = clamp(percentage, 0, 100);
  if (!force && clamped === softwareBrightness() && !lastApplyFailed) {
    return;
  }
  softwareBrightness.set(clamped);
  await applySoftwareBrightness(clamped);
}

export function transitionSoftwareBrightness(
  percentage: number,
  durationMs: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS
): CancellableTask {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const target = clamp(percentage, 0, 100);
  if (softwareBrightness() === target) {
    cancelSoftwareBrightnessTransition();
    const task = new CancellableTask();
    void task.start();
    return task;
  }
  const task = new BrightnessTransitionTask(
    "SOFTWARE",
    (val, writeOpt) => setSoftwareBrightness(val, writeOpt),
    async () => softwareBrightness(),
    target,
    durationMs,
    { logReason: opt.logReason }
  );
  return transitionTracker.activate(task);
}

export function initSoftwareBrightnessService(): () => void {
  void applySoftwareBrightness(softwareBrightness());
  const unsub = onCoreEvent<number>("setSoftwareBrightness", (value) => {
    if (typeof value === "number" && Number.isFinite(value)) {
      void setSoftwareBrightness(value, { cancelActiveTransition: true });
    }
  });
  return () => {
    unsub();
    cancelSoftwareBrightnessTransition();
  };
}

export function resetSoftwareBrightnessForTest(): void {
  transitionTracker.reset();
  lastApplyFailed = false;
  softwareBrightness.set(100);
  softwareBrightnessGamma.set(DEFAULT_SOFTWARE_BRIGHTNESS_GAMMA);
}
