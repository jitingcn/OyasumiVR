import type { DMKnownDevice } from "../../../models";
import type { DeviceFade } from "../../../utils/device-fade";
import { clamp, lerp } from "../../../utils/number-utils";

export type HardwareBrightnessDriverId =
  | "valve-index"
  | "steam-frame"
  | "bigscreen-beyond"
  | "psvr2"
  | "steamvr-analog-gain";

export interface HardwareBrightnessDriverBounds {
  softwareStops: number[];
  hardwareStops: number[];
  overdriveThreshold: number;
  riskThreshold: number;
}

export interface HardwareBrightnessFadeOptions {
  target: number;
  durationMs: number;
  simple?: { from: number; to: number };
  shownTarget: number;
  onAccept?: () => void;
}

export type HardwareBrightnessFade = DeviceFade & { readonly targetBrightness: number };

export interface HardwareBrightnessDriver {
  readonly id: HardwareBrightnessDriverId;
  readonly name: string;
  readonly pushesBrightnessChanges: boolean;
  isAvailable(): boolean;
  matches(): boolean;
  getBrightnessConfiguration(): HardwareBrightnessDriverBounds;
  getBrightnessBounds(known?: DMKnownDevice[]): [number, number];
  getBrightness(): Promise<number>;
  setBrightness(percentage: number): Promise<void | boolean>;
  fade?(options: HardwareBrightnessFadeOptions): HardwareBrightnessFade | null;
  onBrightnessUpdate?(listener: (percentage: number) => void): () => void;
  resetForTest?(): void;
}

export function mapSoftwarePercentageToHardware(
  percentage: number,
  config: HardwareBrightnessDriverBounds,
  bounds: [number, number]
): number {
  const clamped = clamp(percentage, bounds[0], bounds[1]);
  const stops = config.softwareStops;
  let stopIndex = -1;
  for (let i = 0; i < stops.length - 1; i++) {
    if (stops[i] <= clamped && clamped <= stops[i + 1]) {
      stopIndex = i;
      break;
    }
  }
  if (stopIndex === -1) {
    throw new Error(
      `Could not map software percentage (${clamped}%) to brightness stops ${JSON.stringify(config)}`
    );
  }
  const frac = (clamped - stops[stopIndex]) / (stops[stopIndex + 1] - stops[stopIndex]);
  return lerp(config.hardwareStops[stopIndex], config.hardwareStops[stopIndex + 1], frac);
}

export function mapHardwarePercentageToSoftware(
  percentage: number,
  config: HardwareBrightnessDriverBounds,
  bounds: [number, number]
): number {
  const stops = config.hardwareStops;
  const clampedHw = clamp(percentage, stops[0], stops[stops.length - 1]);
  let stopIndex = -1;
  for (let i = 0; i < stops.length - 1; i++) {
    if (stops[i] <= clampedHw && clampedHw <= stops[i + 1]) {
      stopIndex = i;
      break;
    }
  }
  if (stopIndex === -1) {
    throw new Error(
      `Could not map hardware percentage (${clampedHw}%) to brightness stops ${JSON.stringify(config)}`
    );
  }
  const frac = (clampedHw - stops[stopIndex]) / (stops[stopIndex + 1] - stops[stopIndex]);
  const swPercentage = lerp(
    config.softwareStops[stopIndex],
    config.softwareStops[stopIndex + 1],
    frac
  );
  return clamp(swPercentage, bounds[0], bounds[1]);
}
