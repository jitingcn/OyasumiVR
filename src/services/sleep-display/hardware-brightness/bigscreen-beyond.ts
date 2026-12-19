import { signal } from "nsh";
import type { DMKnownDevice } from "../../../models";
import { knownDeviceIdForOpenVR } from "../../../utils/device-manager-utils";
import { ownDeviceSettings } from "../../../utils/device-settings-utils";
import { clamp } from "../../../utils/number-utils";
import { appSettings, invokeCore } from "../../foundation";
import {
  bsbPreferencesOnConnect,
  onBsbConnectionChange,
  setBsbHardwareBrightnessForSafety,
} from "../../hardware-system/bigscreen-beyond-automations";
import { knownDevices, onOpenVrDevicesChange, openVrDevices } from "../runtime-state";
import {
  mapHardwarePercentageToSoftware,
  mapSoftwarePercentageToHardware,
  type HardwareBrightnessDriver,
  type HardwareBrightnessDriverBounds,
  type HardwareBrightnessDriverId,
} from "./driver";

export const BIGSCREEN_BEYOND_BOUNDS: HardwareBrightnessDriverBounds = {
  softwareStops: [10, 100, 237],
  hardwareStops: [-23, 100, 237],
  overdriveThreshold: 100,
  riskThreshold: 150,
};

export function bigscreenBeyondSwToHwValue(hwPercentage: number): number {
  const clamped = clamp(hwPercentage, -23, 237);
  const hwValue = Math.round(
    clamped <= 100 ? 2.1621 * clamped + 49.845 : 5.5259 * clamped - 286.7
  );
  return clamp(hwValue, 0, 1023);
}

export class BigscreenBeyondHardwareBrightnessDriver implements HardwareBrightnessDriver {
  readonly id: HardwareBrightnessDriverId = "bigscreen-beyond";
  readonly name = "Bigscreen Beyond";
  readonly pushesBrightnessChanges = false;

  readonly connected = signal<boolean>(false);
  private lastSetBrightnessPercentage = 100;
  private revision = 0;
  private restoring: Promise<void> | null = null;
  private hmdId: string | null = null;
  private readonly availabilityListeners = new Set<() => void>();

  onAvailabilityChange(listener: () => void): () => void {
    this.availabilityListeners.add(listener);
    return () => {
      this.availabilityListeners.delete(listener);
    };
  }

  private notifyAvailability(): void {
    for (const listener of Array.from(this.availabilityListeners)) {
      listener();
    }
  }

  syncHmdIdentity(): void {
    const hmd = openVrDevices().find(
      (d) => d.class === "HMD" && d.isConnected && d.manufacturerName === "Bigscreen"
    );
    if (hmd) {
      this.hmdId = knownDeviceIdForOpenVR(hmd);
    }
  }

  setConnected(nextConnected: boolean): void {
    const prev = this.connected();
    if (prev === nextConnected) return;
    if (prev && !nextConnected) {
      this.hmdId = null;
    }
    this.revision++;
    this.connected.set(nextConnected);
    this.restoring = nextConnected ? this.loadSavedDriverBrightness(this.revision) : null;
    this.notifyAvailability();
  }

  getBrightnessConfiguration(): HardwareBrightnessDriverBounds {
    return BIGSCREEN_BEYOND_BOUNDS;
  }

  getBrightnessBounds(known: DMKnownDevice[] = knownDevices()): [number, number] {
    this.syncHmdIdentity();
    const config = this.getBrightnessConfiguration();
    return [config.softwareStops[0], this.maxBrightness(known)];
  }

  private maxBrightness(known: DMKnownDevice[]): number {
    const { riskThreshold } = this.getBrightnessConfiguration();
    const unsafeAllowed = appSettings().bigscreenBeyondUnsafeBrightness;
    const maxOf = (device: DMKnownDevice | undefined) => {
      const max = ownDeviceSettings(device, "BIGSCREEN_BEYOND")?.maxBrightness ?? riskThreshold;
      return unsafeAllowed ? max : Math.min(max, riskThreshold);
    };
    if (this.hmdId) {
      return maxOf(known.find((d) => d.id === this.hmdId));
    }
    const beyonds = known.filter(
      (d) => d.deviceType === "HMD" && d.manufacturer === "Bigscreen"
    );
    return beyonds.length > 0 ? Math.min(...beyonds.map(maxOf)) : maxOf(undefined);
  }

  isAvailable(): boolean {
    return this.connected();
  }

  matches(): boolean {
    return this.connected();
  }

  async getBrightness(): Promise<number> {
    if (this.restoring) await this.restoring;
    return this.lastSetBrightnessPercentage;
  }

  async setBrightness(percentage: number): Promise<void> {
    if (!this.connected()) return;
    const bounds = this.getBrightnessBounds();
    const clampedSw = clamp(percentage, bounds[0], bounds[1]);
    const hwPercentage = mapSoftwarePercentageToHardware(
      clampedSw,
      this.getBrightnessConfiguration(),
      bounds
    );
    this.revision++;
    this.restoring = null;
    this.lastSetBrightnessPercentage = clampedSw;
    setBsbHardwareBrightnessForSafety(clampedSw);
    const hwValue = bigscreenBeyondSwToHwValue(hwPercentage);
    try {
      await invokeCore("bigscreen_beyond_set_brightness", { brightness: hwValue });
    } catch {
      // Ignore write failures when USB device disconnects.
    }
  }

  private async loadSavedDriverBrightness(revision: number): Promise<void> {
    const prefs = await bsbPreferencesOnConnect();
    if (!this.connected() || this.revision !== revision) return;
    const brightness = prefs?.overdrive ? prefs.overdrive_brightness : prefs?.brightness;
    if (typeof brightness !== "number" || !Number.isFinite(brightness)) {
      this.lastSetBrightnessPercentage = 100;
      return;
    }
    await this.setBrightness(mapHardwarePercentageToSoftware(
      brightness,
      this.getBrightnessConfiguration(),
      this.getBrightnessBounds()
    ));
  }

  init(options?: { pollIntervalMs?: number }): () => void {
    this.syncHmdIdentity();
    const unsubDevices = onOpenVrDevicesChange(() => this.syncHmdIdentity());
    const unsubConnected = onBsbConnectionChange(
      (connected) => this.setConnected(connected),
      options?.pollIntervalMs
    );
    return () => {
      unsubDevices();
      unsubConnected();
      this.setConnected(false);
    };
  }

  resetForTest(): void {
    this.revision++;
    this.restoring = null;
    this.connected.set(false);
    this.lastSetBrightnessPercentage = 100;
    this.hmdId = null;
    this.availabilityListeners.clear();
  }
}

export const bigscreenBeyondHardwareBrightnessDriver =
  new BigscreenBeyondHardwareBrightnessDriver();
