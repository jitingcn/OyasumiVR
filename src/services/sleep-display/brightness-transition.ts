import { computed, signal, type Accessor } from "nsh";
import {
  SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  type Control,
  type SetBrightnessOrCCTOptions,
  type SetBrightnessOrCCTReason,
  type SimpleCurve,
  type SteamFrameFadeOutcome,
} from "../../models";
import { CancellableTask } from "../../utils/cancellable-task";
import { DeviceFade, type DeviceFadeEnd } from "../../utils/device-fade";
import { clamp, smoothLerp } from "../../utils/number-utils";
import { invokeCore } from "../foundation";
import { onSteamFrameFadeEnded } from "./runtime-state";

export const DEFAULT_TRANSITION_STEP_MS = 1000 / 60;
export const STEAM_FRAME_MAX_FADE_MS = 24 * 60 * 60 * 1000;

export const transitionStepMs = signal<number>(DEFAULT_TRANSITION_STEP_MS);

export function getTransitionStepMs(): number {
  return transitionStepMs();
}

export function setTransitionStepMs(stepMs: number): void {
  if (!Number.isFinite(stepMs) || stepMs <= 0) return;
  transitionStepMs.set(stepMs);
}

export function resetTransitionStepMs(): void {
  transitionStepMs.set(DEFAULT_TRANSITION_STEP_MS);
}

export interface SmoothTransitionOptions {
  stepMs?: number;
  frequency?: number;
  logReason?: SetBrightnessOrCCTReason | null;
}

export class SmoothTransitionTask extends CancellableTask {
  private cancelledExplicitly = false;
  protected readonly logReason: SetBrightnessOrCCTReason | null;
  protected readonly stepMs: number;

  constructor(
    public readonly kind: "HARDWARE" | "SOFTWARE" | "SIMPLE" | "CCT",
    private readonly applyValue: (
      value: number,
      options?: Partial<SetBrightnessOrCCTOptions>
    ) => Promise<void>,
    private readonly readValue: () => Promise<number | undefined>,
    public readonly targetValue: number,
    public readonly durationMs: number,
    options?: SmoothTransitionOptions
  ) {
    super();
    this.logReason = options?.logReason ?? null;
    if (options?.stepMs !== undefined && options.stepMs > 0) {
      this.stepMs = options.stepMs;
    } else if (options?.frequency !== undefined && options.frequency > 0) {
      this.stepMs = 1000 / options.frequency;
    } else {
      this.stepMs = transitionStepMs();
    }
    this.work = () => this.run();
  }

  override cancel(): void {
    if (this.cancelledExplicitly) return;
    this.cancelledExplicitly = true;
    super.cancel();
  }

  override isCancelled(): boolean {
    return this.cancelledExplicitly || super.isCancelled();
  }

  override isComplete(): boolean {
    return !this.cancelledExplicitly && super.isComplete();
  }

  private async run(): Promise<void> {
    const startValue = await this.readValue();
    if (startValue === undefined) {
      throw this.kind === "CCT" ? "CCT_UNAVAILABLE" : "BRIGHTNESS_UNAVAILABLE";
    }
    if (this.isCancelled()) return;

    const writeOptions: Partial<SetBrightnessOrCCTOptions> = {
      ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
      cancelActiveTransition: false,
      logReason: null,
    };

    if (this.durationMs <= 0) {
      await this.applyValue(this.targetValue, writeOptions);
      return;
    }

    const startTime = Date.now();
    while (Date.now() < startTime + this.durationMs) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.stepMs));
      if (this.isCancelled()) return;
      const elapsed = Date.now() - startTime;
      const progress = clamp(elapsed / this.durationMs, 0, 1);
      const next = smoothLerp(startValue, this.targetValue, progress);
      await this.applyValue(next, writeOptions);
      if (this.isCancelled()) return;
    }

    if (this.isCancelled()) return;
    await this.applyValue(this.targetValue, writeOptions);
  }
}

export class BrightnessTransitionTask extends SmoothTransitionTask {
  public readonly type: "HARDWARE" | "SOFTWARE" | "SIMPLE";
  public readonly targetBrightness: number;

  constructor(
    type: "HARDWARE" | "SOFTWARE" | "SIMPLE",
    setBrightness: (
      percentage: number,
      options?: Partial<SetBrightnessOrCCTOptions>
    ) => Promise<void>,
    getBrightness: () => Promise<number | undefined>,
    targetBrightness: number,
    durationMs: number,
    options?: SmoothTransitionOptions
  ) {
    super(type, setBrightness, getBrightness, targetBrightness, durationMs, options);
    this.type = type;
    this.targetBrightness = targetBrightness;
  }
}

export class CctTransitionTask extends SmoothTransitionTask {
  public readonly targetCCT: number;

  constructor(
    setCct: (kelvin: number, options?: Partial<SetBrightnessOrCCTOptions>) => Promise<void>,
    getCct: () => Promise<number | undefined>,
    targetCCT: number,
    durationMs: number,
    options?: SmoothTransitionOptions
  ) {
    super("CCT", setCct, getCct, targetCCT, durationMs, options);
    this.targetCCT = targetCCT;
  }
}

let fadeOpCounter = 0;

function generateOperationId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  fadeOpCounter += 1;
  return `fade-${Date.now()}-${fadeOpCounter}`;
}

export interface SteamFrameFadeRequest {
  pairingId: string;
  control: Control;
  target: number;
  durationMs: number;
  simple?: SimpleCurve;
}

function toDeviceFadeEnd(outcome: SteamFrameFadeOutcome): DeviceFadeEnd {
  if (outcome === "completed") return "completed";
  return outcome === "externalChange" ? "changedOnDevice" : "stopped";
}

export class SteamFrameFadeTask extends DeviceFade {
  public readonly operation = generateOperationId();
  private readonly request: SteamFrameFadeRequest;
  private cancelledExplicitly = false;

  constructor(
    request: SteamFrameFadeRequest,
    private readonly onAccept?: () => void
  ) {
    super();
    this.request = {
      ...request,
      durationMs: Math.min(Math.max(0, request.durationMs), STEAM_FRAME_MAX_FADE_MS),
    };
    this.work = () => this.run();
  }

  get durationMs(): number {
    return this.request.durationMs;
  }

  override cancel(): void {
    if (this.cancelledExplicitly) return;
    this.cancelledExplicitly = true;
    super.cancel();
  }

  override isCancelled(): boolean {
    return this.cancelledExplicitly || super.isCancelled();
  }

  override isComplete(): boolean {
    return !this.cancelledExplicitly && super.isComplete();
  }

  private async run(): Promise<void> {
    let bufferedOutcome: SteamFrameFadeOutcome | null = null;
    let resolveWait: ((outcome: SteamFrameFadeOutcome | null) => void) | null = null;

    const unsubEnded = onSteamFrameFadeEnded((event) => {
      if (event.pairingId !== this.request.pairingId || event.operation !== this.operation) return;
      if (resolveWait) {
        const fn = resolveWait;
        resolveWait = null;
        fn(event.outcome);
      } else {
        bufferedOutcome = event.outcome;
      }
    });

    try {
      try {
        await invokeCore("steam_frame_fade", {
          pairingId: this.request.pairingId,
          request: {
            control: this.request.control,
            operation: this.operation,
            target: this.request.target,
            durationMs: this.request.durationMs,
            simple: this.request.simple ?? null,
          },
        });
      } catch (err) {
        if (this.isCancelled()) return;
        throw err;
      }

      if (this.isCancelled()) {
        this.cancelOnHelper();
        return;
      }

      this.onAccept?.();

      const outcome = await new Promise<SteamFrameFadeOutcome | null>((resolve) => {
        if (bufferedOutcome !== null) {
          resolve(bufferedOutcome);
          return;
        }
        if (this.isCancelled()) {
          resolve(null);
          return;
        }

        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let unsubCancel: (() => void) | null = null;

        const finish = (value: SteamFrameFadeOutcome | null) => {
          if (settled) return;
          settled = true;
          resolveWait = null;
          if (timer !== null) {
            clearTimeout(timer);
            timer = null;
          }
          if (unsubCancel) {
            unsubCancel();
            unsubCancel = null;
          }
          resolve(value);
        };

        resolveWait = finish;
        unsubCancel = this.onCancelled.subscribe(() => finish(null));
        timer = setTimeout(() => finish("completed"), this.request.durationMs);
      });

      if (outcome === null) {
        this.cancelOnHelper();
        return;
      }
      if (this.isCancelled()) return;

      this.end = toDeviceFadeEnd(outcome);
      if (outcome !== "completed") {
        this.cancel();
      }
    } finally {
      unsubEnded();
    }
  }

  private cancelOnHelper(): void {
    void invokeCore("steam_frame_cancel_fade", {
      pairingId: this.request.pairingId,
      operation: this.operation,
    }).catch(() => {});
  }
}

export class SteamFrameBrightnessFade extends SteamFrameFadeTask {
  constructor(
    public readonly targetBrightness: number,
    request: SteamFrameFadeRequest,
    onAccept?: () => void
  ) {
    super(request, onAccept);
  }
}

export class SteamFrameCctFade extends SteamFrameFadeTask {
  constructor(
    public readonly targetCCT: number,
    request: SteamFrameFadeRequest,
    onAccept?: () => void
  ) {
    super(request, onAccept);
  }
}

export interface TransitionTracker<T extends CancellableTask> {
  readonly active: Accessor<T | null>;
  readonly transitioning: Accessor<boolean>;
  readonly target: Accessor<number | null>;
  activate(task: T): T;
  cancel(): void;
  reset(): void;
}

export function createTransitionTracker<T extends CancellableTask>(
  readTarget: (task: T) => number
): TransitionTracker<T> {
  const active = signal<T | null>(null);
  const transitioning = computed<boolean>(() => active() !== null);
  const target = computed<number | null>(() => {
    const current = active();
    return current ? readTarget(current) : null;
  });

  function clearIfCurrent(task: T): void {
    if (active() === task) {
      active.set(null);
    }
  }

  function cancel(): void {
    const current = active();
    if (!current) return;
    active.set(null);
    current.cancel();
  }

  function activate(task: T): T {
    cancel();
    task.onComplete.subscribe(() => {
      if (task.isComplete()) clearIfCurrent(task);
    });
    task.onError.subscribe(() => {
      if (task.isError()) clearIfCurrent(task);
    });
    task.onCancelled.subscribe(() => {
      clearIfCurrent(task);
    });
    active.set(task);
    const started = task.start();
    started.catch(() => {
      clearIfCurrent(task);
    });
    return task;
  }

  return {
    active,
    transitioning,
    target,
    activate,
    cancel,
    reset: cancel,
  };
}
