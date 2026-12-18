import { signal } from "nsh";
import type { DMKnownDevice } from "../../../models";
import { knownDeviceIdForOpenVR } from "../../../utils/device-manager-utils";
import { ownDeviceSettings } from "../../../utils/device-settings-utils";
import { clamp } from "../../../utils/number-utils";
import { appSettings, invokeCore, onCoreEvent } from "../../foundation";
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
    this.connected.set(nextConnected);
    this.notifyAvailability();
    if (nextConnected) {
      void this.loadSavedDriverBrightness();
    }
  }

  async refreshConnection(): Promise<boolean> {
    try {
      const isConn = await invokeCore<boolean>("bigscreen_beyond_is_connected");
      const normalized = Boolean(isConn);
      this.setConnected(normalized);
      return normalized;
    } catch {
      return this.connected();
    }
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
    this.lastSetBrightnessPercentage = clampedSw;
    const hwValue = bigscreenBeyondSwToHwValue(hwPercentage);
    try {
      await invokeCore("bigscreen_beyond_set_brightness", { brightness: hwValue });
    } catch {
      // Ignore write failures when USB device disconnects.
    }
  }

  private async loadSavedDriverBrightness(): Promise<void> {
    try {
      const raw = await invokeCore<string | null>("bigscreen_beyond_get_saved_preferences");
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        brightness?: number;
        overdrive?: boolean;
        overdrive_brightness?: number;
      };
      if (
        !parsed ||
        typeof parsed.brightness !== "number" ||
        !Number.isFinite(parsed.brightness) ||
        typeof parsed.overdrive_brightness !== "number" ||
        !Number.isFinite(parsed.overdrive_brightness)
      ) {
        return;
      }
      const hwBrightness = parsed.overdrive ? parsed.overdrive_brightness : parsed.brightness;
      const swPercentage = mapHardwarePercentageToSoftware(
        hwBrightness,
        this.getBrightnessConfiguration(),
        this.getBrightnessBounds()
      );
      this.lastSetBrightnessPercentage = swPercentage;
      await this.setBrightness(swPercentage);
    } catch {
      // Saved preferences are optional.
    }
  }

  init(options?: { pollIntervalMs?: number }): () => void {
    this.syncHmdIdentity();
    const unsubDevices = onOpenVrDevicesChange(() => this.syncHmdIdentity());
    const unsubConnected = onCoreEvent<boolean>("bigscreen-beyond-connected-event", (connected) => {
      if (typeof connected === "boolean") {
        this.setConnected(connected);
      }
    });
    void this.refreshConnection();
    const pollMs = options?.pollIntervalMs ?? 10_000;
    const timer =
      pollMs > 0
        ? setInterval(() => {
            void this.refreshConnection();
          }, pollMs)
        : null;
    return () => {
      unsubDevices();
      unsubConnected();
      if (timer !== null) clearInterval(timer);
    };
  }

  resetForTest(): void {
    this.connected.set(false);
    this.lastSetBrightnessPercentage = 100;
    this.hmdId = null;
    this.availabilityListeners.clear();
  }
}

export const bigscreenBeyondHardwareBrightnessDriver =
  new BigscreenBeyondHardwareBrightnessDriver();
