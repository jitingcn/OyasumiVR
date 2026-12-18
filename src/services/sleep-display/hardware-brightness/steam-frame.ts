import {
  STEAM_FRAME_WAITING_SET_MS,
  type Brightness,
  type DMKnownDevice,
  type SimpleCurve,
} from "../../../models";
import { knownDeviceIdForOpenVR } from "../../../utils/device-manager-utils";
import { ownDeviceSettings } from "../../../utils/device-settings-utils";
import { clamp } from "../../../utils/number-utils";
import { invokeCore } from "../../foundation";
import {
  SteamFrameBrightnessFade,
  type SteamFrameFadeRequest,
} from "../brightness-transition";
import {
  knownDevices,
  onSteamFrameStateChange,
  openVrDevices,
  openVrStatus,
  steamFrameConnections,
  steamFramePairings,
} from "../runtime-state";
import {
  mapSoftwarePercentageToHardware,
  type HardwareBrightnessDriver,
  type HardwareBrightnessDriverBounds,
  type HardwareBrightnessDriverId,
  type HardwareBrightnessFadeOptions,
} from "./driver";

export const STEAM_FRAME_BOUNDS: HardwareBrightnessDriverBounds = {
  softwareStops: [9, 125],
  hardwareStops: [9, 125],
  overdriveThreshold: 100,
  riskThreshold: 125,
};

type ActiveFrameHmd =
  | { kind: "none" }
  | { kind: "frame"; pairingId: string; deviceId: string; brightness: Brightness | null };

export class SteamFrameHardwareBrightnessDriver implements HardwareBrightnessDriver {
  readonly id: HardwareBrightnessDriverId = "steam-frame";
  readonly name = "Steam Frame";
  readonly pushesBrightnessChanges = true;

  private readonly listeners = new Set<(percentage: number) => void>();
  private sending = false;
  private pending: { percentage: number; pairingId: string; setAt: number } | null = null;
  private stateUnsub: (() => void) | null = null;

  private resolveActiveHmd(): ActiveFrameHmd {
    if (openVrStatus() !== "INITIALIZED") return { kind: "none" };
    const hmd = openVrDevices().find((d) => d.class === "HMD" && d.isConnected);
    if (!hmd?.serialNumber) return { kind: "none" };
    const pairing = steamFramePairings().find(
      (p) => p.complete && p.identity.serial === hmd.serialNumber
    );
    if (!pairing) return { kind: "none" };
    const conn = steamFrameConnections()[pairing.id];
    const brightness = conn?.status === "connected" ? (conn.brightness ?? null) : null;
    return {
      kind: "frame",
      pairingId: pairing.id,
      deviceId: knownDeviceIdForOpenVR(hmd),
      brightness,
    };
  }

  private usableBrightness(brightness: Brightness | null): brightness is Brightness {
    return Boolean(brightness?.supported && brightness.percentage !== null && brightness.percentage !== undefined);
  }

  getBrightnessConfiguration(): HardwareBrightnessDriverBounds {
    return STEAM_FRAME_BOUNDS;
  }

  getBrightnessBounds(known: DMKnownDevice[] = knownDevices()): [number, number] {
    const config = this.getBrightnessConfiguration();
    const hmd = this.resolveActiveHmd();
    const frame =
      hmd.kind === "frame" ? known.find((d) => d.id === hmd.deviceId) : undefined;
    const ownMax = ownDeviceSettings(frame, "STEAM_FRAME")?.maxBrightness;
    return [config.hardwareStops[0], ownMax ?? config.riskThreshold];
  }

  matches(): boolean {
    return this.resolveActiveHmd().kind === "frame";
  }

  isAvailable(): boolean {
    const hmd = this.resolveActiveHmd();
    return hmd.kind === "frame" && this.usableBrightness(hmd.brightness);
  }

  private reportedPercentage(hmd: ActiveFrameHmd = this.resolveActiveHmd()): number | null {
    if (hmd.kind !== "frame" || !this.usableBrightness(hmd.brightness)) return null;
    const raw = hmd.brightness.percentage;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
    const [min, max] = this.getBrightnessConfiguration().hardwareStops;
    return clamp(raw, min, max);
  }

  async getBrightness(): Promise<number> {
    return this.reportedPercentage() ?? 100;
  }

  async setBrightness(percentage: number): Promise<void> {
    const hmd = this.resolveActiveHmd();
    if (hmd.kind !== "frame") return;
    this.pending = { percentage, pairingId: hmd.pairingId, setAt: Date.now() };
    if (!this.sending && this.usableBrightness(hmd.brightness)) {
      await this.sendPending();
    }
  }

  private async sendPending(): Promise<void> {
    this.sending = true;
    let applied: number | null = null;
    let sentTo: string | null = null;

    try {
      while (this.pending) {
        const hmd = this.resolveActiveHmd();
        if (
          hmd.kind !== "frame" ||
          !this.usableBrightness(hmd.brightness) ||
          hmd.pairingId !== this.pending.pairingId
        ) {
          break;
        }
        const { percentage } = this.pending;
        this.pending = null;
        sentTo = hmd.pairingId;
        const hwPercentage = mapSoftwarePercentageToHardware(
          percentage,
          this.getBrightnessConfiguration(),
          this.getBrightnessBounds()
        );
        try {
          const result = await invokeCore<number>("steam_frame_set_brightness", {
            pairingId: sentTo,
            percentage: hwPercentage,
          });
          applied = typeof result === "number" && Number.isFinite(result) ? result : hwPercentage;
        } catch {
          applied = null;
        }
      }
    } finally {
      this.sending = false;
    }

    const currentHmd = this.resolveActiveHmd();
    const replyApplies =
      applied !== null &&
      currentHmd.kind === "frame" &&
      this.usableBrightness(currentHmd.brightness) &&
      sentTo === currentHmd.pairingId;
    const nextValue = replyApplies ? applied : this.reportedPercentage(currentHmd);
    if (nextValue !== null) {
      this.emitBrightness(nextValue);
    }
  }

  fade(options: HardwareBrightnessFadeOptions): SteamFrameBrightnessFade | null {
    const hmd = this.resolveActiveHmd();
    if (hmd.kind !== "frame" || !this.usableBrightness(hmd.brightness)) return null;
    this.pending = null;
    const targetHw = mapSoftwarePercentageToHardware(
      options.target,
      this.getBrightnessConfiguration(),
      this.getBrightnessBounds()
    );
    const request: SteamFrameFadeRequest = {
      pairingId: hmd.pairingId,
      control: "brightness",
      target: targetHw,
      durationMs: options.durationMs,
      simple: options.simple
        ? this.helperSimpleCurve(options.simple, hmd.brightness)
        : undefined,
    };
    return new SteamFrameBrightnessFade(options.shownTarget, request, options.onAccept);
  }

  private helperSimpleCurve(simple: SimpleCurve, brightness: Brightness): SimpleCurve {
    const { min, max } = brightness;
    const limit = this.getBrightnessBounds()[1];
    if (min == null || max == null || max <= min || limit >= max) return simple;
    const scale = (limit - min) / (max - min);
    const rescale = (value: number) => min + (value - min) * scale;
    return { from: rescale(simple.from), to: rescale(simple.to) };
  }

  ensureListening(): () => void {
    if (!this.stateUnsub) {
      this.stateUnsub = onSteamFrameStateChange(() => this.onStateUpdated());
    }
    return () => {
      if (this.stateUnsub) {
        this.stateUnsub();
        this.stateUnsub = null;
      }
    };
  }

  private onStateUpdated(): void {
    const hmd = this.resolveActiveHmd();
    if (this.pending && hmd.kind === "frame" && hmd.pairingId !== this.pending.pairingId) {
      this.pending = null;
    }
    if (hmd.kind !== "frame" || !this.usableBrightness(hmd.brightness) || this.sending) {
      return;
    }
    if (this.pending && Date.now() - this.pending.setAt <= STEAM_FRAME_WAITING_SET_MS) {
      void this.sendPending();
      return;
    }
    this.pending = null;
    const reported = this.reportedPercentage(hmd);
    if (reported !== null) {
      this.emitBrightness(reported);
    }
  }

  onBrightnessUpdate(listener: (percentage: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitBrightness(percentage: number): void {
    for (const listener of Array.from(this.listeners)) {
      listener(percentage);
    }
  }

  resetForTest(): void {
    if (this.stateUnsub) {
      this.stateUnsub();
      this.stateUnsub = null;
    }
    this.sending = false;
    this.pending = null;
    this.listeners.clear();
  }
}

export const steamFrameHardwareBrightnessDriver = new SteamFrameHardwareBrightnessDriver();
