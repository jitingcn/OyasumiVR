import type { DMKnownDevice, OVRDevice } from "../../../models";
import { knownDeviceIdForOpenVR } from "../../../utils/device-manager-utils";
import { ownDeviceSettings } from "../../../utils/device-settings-utils";
import { clamp } from "../../../utils/number-utils";
import { invokeCore } from "../../foundation";
import { knownDevices, onAnalogGainUpdate } from "../runtime-state";
import {
  mapSoftwarePercentageToHardware,
  type HardwareBrightnessDriverBounds,
  type HardwareBrightnessDriverId,
} from "./driver";
import {
  findConnectedHmd,
  SteamVrAnalogGainHardwareBrightnessDriver,
} from "./steamvr-analog-gain";

const VALVE_INDEX_BRIGHTNESS_GAMMA = 2.2;
const VALVE_INDEX_MAX_ANALOG_GAIN = 1.6;
const VALVE_INDEX_ANALOG_GAIN_RANGE: [number, number] = [0, VALVE_INDEX_MAX_ANALOG_GAIN];
const ANALOG_GAIN_TOLERANCE = 1e-5;

export const VALVE_INDEX_BOUNDS: HardwareBrightnessDriverBounds = {
  softwareStops: [9, 160],
  hardwareStops: [9, 160],
  overdriveThreshold: 100,
  riskThreshold: 160,
};

interface WrittenGain {
  target: number;
  gain: number;
}

export class ValveIndexHardwareBrightnessDriver extends SteamVrAnalogGainHardwareBrightnessDriver {
  override readonly id: HardwareBrightnessDriverId = "valve-index";
  override readonly name = "Valve Index";
  override readonly pushesBrightnessChanges = true;

  private readonly listeners = new Set<(percentage: number) => void>();
  private sending = false;
  private pending: number | null = null;
  private reportSkipped = false;
  private gainUnsub: (() => void) | null = null;

  protected override servesHmd(hmd: OVRDevice): boolean {
    return hmd.manufacturerName === "Valve" && hmd.modelNumber === "Index";
  }

  protected override gainRange(): [number, number] {
    return VALVE_INDEX_ANALOG_GAIN_RANGE;
  }

  protected override gainToHardwarePercentage(gain: number): number {
    if (gain >= 1) return gain * 100;
    return Math.pow(Math.max(0, gain), 1 / VALVE_INDEX_BRIGHTNESS_GAMMA) * 100;
  }

  protected override hardwarePercentageToGain(percentage: number): number {
    if (percentage >= 100) return percentage / 100;
    return Math.pow(clamp(percentage, 0, 100) / 100, VALVE_INDEX_BRIGHTNESS_GAMMA);
  }

  protected override mapHardwareToSoftware(percentage: number): number {
    return percentage;
  }

  override getBrightnessConfiguration(): HardwareBrightnessDriverBounds {
    return VALVE_INDEX_BOUNDS;
  }

  override getBrightnessBounds(known: DMKnownDevice[] = knownDevices()): [number, number] {
    const config = this.getBrightnessConfiguration();
    const hmd = findConnectedHmd();
    const hmdId = hmd ? knownDeviceIdForOpenVR(hmd) : null;
    const knownHmd = hmdId ? known.find((d) => d.id === hmdId) : undefined;
    const ownMax = ownDeviceSettings(knownHmd, "VALVE_INDEX")?.maxBrightness;
    return [config.softwareStops[0], ownMax ?? config.riskThreshold];
  }

  ensureListening(): () => void {
    if (!this.gainUnsub) {
      this.gainUnsub = onAnalogGainUpdate((gain) => this.handleGainReport(gain));
    }
    return () => {
      if (this.gainUnsub) {
        this.gainUnsub();
        this.gainUnsub = null;
      }
    };
  }

  onBrightnessUpdate(listener: (percentage: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  override async getBrightness(): Promise<number> {
    if (!this.isAvailable()) return NaN;
    const gain = await invokeCore<number>("openvr_get_analog_gain").catch(() => NaN);
    return Number.isFinite(gain) ? this.clampToBounds(this.heldPercentage(gain, null)) : NaN;
  }

  override async setBrightness(percentage: number): Promise<void> {
    if (!this.isAvailable()) return;
    this.pending = mapSoftwarePercentageToHardware(
      percentage,
      this.getBrightnessConfiguration(),
      this.getBrightnessBounds()
    );
    if (this.sending) return;
    this.sending = true;

    let written: WrittenGain | null = null;
    let current: number | null = null;

    try {
      while (this.pending !== null || this.reportSkipped) {
        const target = this.pending;
        this.pending = null;
        this.reportSkipped = false;
        if (!this.isAvailable()) break;
        if (target !== null) {
          written = await this.writeGain(target);
        }
        try {
          const held = await invokeCore<number>("openvr_get_analog_gain");
          if (typeof held === "number" && Number.isFinite(held)) {
            current = this.heldPercentage(held, written);
          } else if (written) {
            current = written.target;
          }
        } catch {
          current = written ? written.target : null;
        }
      }
    } finally {
      this.sending = false;
    }

    if (current !== null && this.isAvailable()) {
      this.emitBrightness(this.clampToBounds(current));
    }
  }

  private async writeGain(target: number): Promise<WrittenGain | null> {
    const [min, max] = VALVE_INDEX_ANALOG_GAIN_RANGE;
    const gain = clamp(this.hardwarePercentageToGain(target), min, max);
    try {
      await invokeCore("openvr_set_analog_gain", { analogGain: gain });
      return { target, gain };
    } catch {
      return null;
    }
  }

  private heldPercentage(held: number, written: WrittenGain | null): number {
    if (written && Math.abs(held - written.gain) < ANALOG_GAIN_TOLERANCE) {
      return written.target;
    }
    return Math.round(this.gainToSoftwarePercentage(held, VALVE_INDEX_ANALOG_GAIN_RANGE));
  }

  private handleGainReport(gain: number): void {
    if (!this.isAvailable()) return;
    if (this.sending) {
      this.reportSkipped = true;
      return;
    }
    const percentage = this.gainToSoftwarePercentage(gain, VALVE_INDEX_ANALOG_GAIN_RANGE);
    this.emitBrightness(this.clampToBounds(Math.round(percentage)));
  }

  private clampToBounds(percentage: number): number {
    const [min, max] = this.getBrightnessBounds();
    return clamp(percentage, min, max);
  }

  private emitBrightness(percentage: number): void {
    for (const listener of Array.from(this.listeners)) {
      listener(percentage);
    }
  }

  resetForTest(): void {
    if (this.gainUnsub) {
      this.gainUnsub();
      this.gainUnsub = null;
    }
    this.sending = false;
    this.pending = null;
    this.reportSkipped = false;
    this.listeners.clear();
  }
}

export const valveIndexHardwareBrightnessDriver = new ValveIndexHardwareBrightnessDriver();
