import type { OVRDevice } from "../../../models";
import type {
  HardwareBrightnessDriverBounds,
  HardwareBrightnessDriverId,
} from "./driver";
import { SteamVrAnalogGainHardwareBrightnessDriver } from "./steamvr-analog-gain";

const PSVR2_BRIGHTNESS_GAMMA = 2.2;

export const PSVR2_BOUNDS: HardwareBrightnessDriverBounds = {
  softwareStops: [50, 100],
  hardwareStops: [0, 100],
  overdriveThreshold: 100,
  riskThreshold: 100,
};

export class Psvr2HardwareBrightnessDriver extends SteamVrAnalogGainHardwareBrightnessDriver {
  override readonly id: HardwareBrightnessDriverId = "psvr2";
  override readonly name = "PlayStation VR2";

  protected override servesHmd(hmd: OVRDevice): boolean {
    return (
      hmd.manufacturerName === "SIE" &&
      hmd.modelNumber === "PS VR2" &&
      hmd.displaySupportsAnalogGain === true
    );
  }

  protected override gainRange(): [number, number] {
    return [0, 1];
  }

  protected override gainToHardwarePercentage(gain: number): number {
    return Math.pow(Math.max(0, gain), 1 / PSVR2_BRIGHTNESS_GAMMA) * 100;
  }

  protected override hardwarePercentageToGain(percentage: number): number {
    return Math.pow(Math.max(0, percentage) / 100, PSVR2_BRIGHTNESS_GAMMA);
  }

  override getBrightnessConfiguration(): HardwareBrightnessDriverBounds {
    return PSVR2_BOUNDS;
  }
}

export const psvr2HardwareBrightnessDriver = new Psvr2HardwareBrightnessDriver();
