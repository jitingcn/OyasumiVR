import type { DMKnownDevice, OVRDevice } from "../../../models";
import { knownDeviceIdForOpenVR } from "../../../utils/device-manager-utils";
import { ownDeviceSettings } from "../../../utils/device-settings-utils";
import { clamp } from "../../../utils/number-utils";
import { invokeCore } from "../../foundation";
import { knownDevices, openVrDevices, openVrStatus } from "../runtime-state";
import {
  mapHardwarePercentageToSoftware,
  mapSoftwarePercentageToHardware,
  type HardwareBrightnessDriver,
  type HardwareBrightnessDriverBounds,
  type HardwareBrightnessDriverId,
} from "./driver";

export const STEAMVR_ANALOG_GAIN_BOUNDS: HardwareBrightnessDriverBounds = {
  softwareStops: [20, 100],
  hardwareStops: [0, 100],
  overdriveThreshold: 100,
  riskThreshold: 100,
};

const DEFAULT_ANALOG_GAIN_RANGE: [number, number] = [0, 1];
const DEFAULT_ANALOG_GAIN = 1;

export function analogGainRange(hmd: OVRDevice): [number, number] {
  const min = hmd.displayMinAnalogGain;
  const max = hmd.displayMaxAnalogGain;
  if (typeof min !== "number" || typeof max !== "number") return DEFAULT_ANALOG_GAIN_RANGE;
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return DEFAULT_ANALOG_GAIN_RANGE;
  }
  return [min, max];
}

export function findConnectedHmd(devices: OVRDevice[] = openVrDevices()): OVRDevice | null {
  return (
    devices.find((d) => d.index === 0 && d.class === "HMD" && d.isConnected) ??
    devices.find((d) => d.class === "HMD" && d.isConnected) ??
    null
  );
}

export class SteamVrAnalogGainHardwareBrightnessDriver implements HardwareBrightnessDriver {
  readonly id: HardwareBrightnessDriverId = "steamvr-analog-gain";
  readonly name: string = "SteamVR Analog Gain";
  readonly pushesBrightnessChanges: boolean = false;

  protected servesHmd(hmd: OVRDevice, known: DMKnownDevice[]): boolean {
    const id = knownDeviceIdForOpenVR(hmd);
    const own = ownDeviceSettings(
      known.find((d) => d.id === id),
      "OTHER_HMD"
    );
    return Boolean(own?.hardwareBrightnessOnUnsupportedHmd);
  }

  protected gainRange(hmd: OVRDevice): [number, number] {
    return analogGainRange(hmd);
  }

  protected gainToHardwarePercentage(gain: number, [min, max]: [number, number]): number {
    return ((gain - min) / (max - min)) * 100;
  }

  protected hardwarePercentageToGain(percentage: number, [min, max]: [number, number]): number {
    return min + ((max - min) * percentage) / 100;
  }

  protected mapHardwareToSoftware(percentage: number, bounds: [number, number]): number {
    return mapHardwarePercentageToSoftware(percentage, this.getBrightnessConfiguration(), bounds);
  }

  protected gainToSoftwarePercentage(
    storedGain: number,
    range: [number, number],
    bounds: [number, number] = this.getBrightnessBounds()
  ): number {
    const gain = clamp(storedGain, range[0], range[1]);
    const stops = this.getBrightnessConfiguration().hardwareStops;
    const hwPercentage = clamp(
      this.gainToHardwarePercentage(gain, range),
      stops[0],
      stops[stops.length - 1]
    );
    return this.mapHardwareToSoftware(hwPercentage, bounds);
  }

  getBrightnessConfiguration(): HardwareBrightnessDriverBounds {
    return STEAMVR_ANALOG_GAIN_BOUNDS;
  }

  getBrightnessBounds(_known?: DMKnownDevice[]): [number, number] {
    const stops = this.getBrightnessConfiguration().softwareStops;
    return [stops[0], stops[stops.length - 1]];
  }

  isAvailable(): boolean {
    if (openVrStatus() !== "INITIALIZED") return false;
    const hmd = findConnectedHmd();
    if (!hmd) return false;
    return this.servesHmd(hmd, knownDevices());
  }

  matches(): boolean {
    return this.isAvailable();
  }

  getCurrentGainRange(): [number, number] | null {
    if (openVrStatus() !== "INITIALIZED") return null;
    const hmd = findConnectedHmd();
    if (!hmd) return null;
    return this.gainRange(hmd);
  }

  async getBrightness(): Promise<number> {
    const range = this.getCurrentGainRange();
    if (!range) return 100;
    let storedGain = DEFAULT_ANALOG_GAIN;
    try {
      const result = await invokeCore<number>("openvr_get_analog_gain");
      if (typeof result === "number" && Number.isFinite(result)) {
        storedGain = result;
      }
    } catch {
      storedGain = DEFAULT_ANALOG_GAIN;
    }
    return Math.round(this.gainToSoftwarePercentage(storedGain, range));
  }

  async setBrightness(percentage: number): Promise<void> {
    const range = this.getCurrentGainRange();
    if (!range) return;
    const hwPercentage = mapSoftwarePercentageToHardware(
      percentage,
      this.getBrightnessConfiguration(),
      this.getBrightnessBounds()
    );
    const gain = clamp(this.hardwarePercentageToGain(hwPercentage, range), range[0], range[1]);
    try {
      await invokeCore("openvr_set_analog_gain", { analogGain: gain });
    } catch {
      // SteamVR may disconnect mid-transition.
    }
  }

  restoreMaximumGain(): boolean {
    const range = this.getCurrentGainRange();
    if (!range) return false;
    void invokeCore("openvr_set_analog_gain", { analogGain: range[1] }).catch(() => {});
    return true;
  }
}

export const steamVrAnalogGainHardwareBrightnessDriver =
  new SteamVrAnalogGainHardwareBrightnessDriver();
