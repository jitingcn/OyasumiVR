import { computed, effect, signal, untracked } from "nsh";
import {
  SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  STEAM_FRAME_WAITING_SET_MS,
  type DMKnownDevice,
  type OVRDevice,
  type SetBrightnessOrCCTOptions,
  type SteamFrameCct,
} from "../../models";
import { CancellableTask } from "../../utils/cancellable-task";
import {
  MAX_CCT_KELVIN,
  MIN_CCT_KELVIN,
  NEUTRAL_CCT_KELVIN,
  getCSSColorForCCT,
  kelvinToRgb,
  kelvinToRgbGains,
} from "../../utils/cct-utils";
import type { DeviceFade } from "../../utils/device-fade";
import { knownDeviceIdForOpenVR } from "../../utils/device-manager-utils";
import { ownDeviceSettings } from "../../utils/device-settings-utils";
import { clamp } from "../../utils/number-utils";
import { appSettings, invokeCore, onCoreEvent } from "../foundation";
import {
  CctTransitionTask,
  SteamFrameCctFade,
  createTransitionTracker,
} from "./brightness-transition";
import { findConnectedHmd } from "./hardware-brightness/steamvr-analog-gain";
import {
  acquireDisplayRuntimeBridge,
  knownDevices,
  onKnownDevicesChange,
  onOpenVrDevicesChange,
  onOpenVrStatusChange,
  onSteamFrameStateChange,
  openVrDevices,
  openVrStatus,
  steamFrameConnections,
  steamFramePairings,
  steamFrameSupportedModels,
} from "./runtime-state";

export const STEAMVR_CCT_SUPPORTED_HMDS: ReadonlyArray<{ manufacturer: string; model: string }> = [
  { manufacturer: "Valve", model: "Index" },
  { manufacturer: "Bigscreen", model: "Beyond" },
  { manufacturer: "SIE", model: "PS VR2" },
];

export function isSteamVrCctSupportedHmd(
  hmd: Pick<OVRDevice, "manufacturerName" | "modelNumber">
): boolean {
  return STEAMVR_CCT_SUPPORTED_HMDS.some(
    (entry) => entry.manufacturer === hmd.manufacturerName && entry.model === hmd.modelNumber
  );
}

export type CctDriverId = "steam-frame" | "steamvr";

export interface CctFadeOptions {
  target: number;
  durationMs: number;
}

export type CctFade = DeviceFade & { readonly targetCCT: number };

export interface CctControlDriver {
  readonly id: CctDriverId;
  readonly name: string;
  readonly pushesCctChanges: boolean;
  matches(): boolean;
  isAvailable(): boolean;
  setCct(kelvin: number): Promise<void>;
  fade?(options: CctFadeOptions): CctFade | null;
  onCctUpdate?(listener: (kelvin: number) => void): () => void;
  resetForTest?(): void;
}

export type CctTransition = CancellableTask & {
  readonly targetCCT: number;
};

type FrameCctReport = SteamFrameCct & { kelvin: number };

type ActiveFrameCctHmd =
  | { kind: "none" }
  | { kind: "frame"; pairingId: string | null; cct: FrameCctReport | null };

export class SteamFrameCctControlDriver implements CctControlDriver {
  readonly id: CctDriverId = "steam-frame";
  readonly name = "Steam Frame helper";
  readonly pushesCctChanges = true;

  private readonly listeners = new Set<(kelvin: number) => void>();
  private stateUnsub: (() => void) | null = null;
  private shown: number | null = null;
  private exact = true;
  private sending = false;
  private pending: { kelvin: number; pairingId: string; setAt: number } | null = null;

  private resolveActiveHmd(): ActiveFrameCctHmd {
    if (openVrStatus() !== "INITIALIZED") return { kind: "none" };
    const hmd = findConnectedHmd(openVrDevices());
    if (!hmd) return { kind: "none" };
    const pairing = hmd.serialNumber
      ? steamFramePairings().find(
          (entry) => entry.complete && entry.identity.serial === hmd.serialNumber
        )
      : undefined;
    const isFrameModel = steamFrameSupportedModels().some(
      (model) => model.manufacturer === hmd.manufacturerName && model.model === hmd.modelNumber
    );
    if (!pairing && !isFrameModel) return { kind: "none" };
    const conn = pairing ? steamFrameConnections()[pairing.id] : undefined;
    const rawCct = conn?.status === "connected" ? (conn.cct ?? null) : null;
    const reported =
      rawCct?.available && typeof rawCct.kelvin === "number" && Number.isFinite(rawCct.kelvin)
        ? (rawCct as FrameCctReport)
        : null;
    return { kind: "frame", pairingId: pairing?.id ?? null, cct: reported };
  }

  matches(): boolean {
    return this.resolveActiveHmd().kind === "frame";
  }

  isAvailable(): boolean {
    const hmd = this.resolveActiveHmd();
    return hmd.kind === "frame" && hmd.pairingId !== null && hmd.cct !== null;
  }

  async setCct(kelvin: number): Promise<void> {
    const hmd = this.resolveActiveHmd();
    if (hmd.kind !== "frame" || !hmd.pairingId) return;
    if (!this.sending && hmd.cct && kelvin === this.shown && this.exact) return;
    this.pending = { kelvin, pairingId: hmd.pairingId, setAt: Date.now() };
    if (!hmd.cct) return;
    this.show(kelvin);
    if (!this.sending) {
      await this.sendPending();
    }
  }

  private async sendPending(): Promise<void> {
    this.sending = true;
    let applied: SteamFrameCct | null = null;
    let sentTo: string | null = null;

    try {
      while (this.pending !== null) {
        const current = this.resolveActiveHmd();
        const next = this.pending;
        if (current.kind !== "frame" || !current.cct || current.pairingId !== next.pairingId) {
          break;
        }
        this.pending = null;
        sentTo = next.pairingId;
        try {
          const result = await invokeCore<SteamFrameCct | null>("steam_frame_set_cct", {
            pairingId: sentTo,
            kelvin: next.kelvin,
          });
          applied = result && typeof result === "object" ? result : null;
        } catch {
          applied = null;
        }
      }
    } finally {
      this.sending = false;
    }

    const current = this.resolveActiveHmd();
    if (current.kind !== "frame" || !current.cct) return;
    const replyApplies =
      applied !== null &&
      typeof applied.kelvin === "number" &&
      Number.isFinite(applied.kelvin) &&
      sentTo === current.pairingId;
    this.adopt(replyApplies ? (applied as FrameCctReport) : current.cct);
  }

  fade({ target: kelvin, durationMs }: CctFadeOptions): SteamFrameCctFade | null {
    const hmd = this.resolveActiveHmd();
    if (hmd.kind !== "frame" || !hmd.pairingId || !hmd.cct) return null;
    if (kelvin === this.shown && this.exact) return null;
    this.pending = null;
    return new SteamFrameCctFade(kelvin, {
      pairingId: hmd.pairingId,
      control: "cct",
      target: kelvin,
      durationMs,
    });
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

  onStateUpdated(): void {
    const hmd = this.resolveActiveHmd();
    if (this.pending && hmd.kind === "frame" && hmd.pairingId !== this.pending.pairingId) {
      this.pending = null;
    }
    if (hmd.kind !== "frame" || !hmd.cct || this.sending) return;
    if (this.pending && Date.now() - this.pending.setAt <= STEAM_FRAME_WAITING_SET_MS) {
      this.show(this.pending.kelvin);
      void this.sendPending();
      return;
    }
    this.pending = null;
    this.adopt(hmd.cct);
  }

  onCctUpdate(listener: (kelvin: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private adopt(cct: FrameCctReport): void {
    this.exact = Boolean(cct.exact);
    this.show(cct.kelvin);
  }

  private show(kelvin: number): void {
    const clamped = clamp(Math.round(kelvin), MIN_CCT_KELVIN, MAX_CCT_KELVIN);
    this.shown = clamped;
    for (const listener of Array.from(this.listeners)) {
      listener(clamped);
    }
  }

  resetForTest(): void {
    if (this.stateUnsub) {
      this.stateUnsub();
      this.stateUnsub = null;
    }
    this.shown = null;
    this.exact = true;
    this.sending = false;
    this.pending = null;
    this.listeners.clear();
  }
}

export class SteamVrCctControlDriver implements CctControlDriver {
  readonly id: CctDriverId = "steamvr";
  readonly name = "SteamVR color gain";
  readonly pushesCctChanges = false;

  private matchesWith(known: DMKnownDevice[] = knownDevices()): boolean {
    if (openVrStatus() !== "INITIALIZED") return false;
    const hmd = findConnectedHmd(openVrDevices());
    if (!hmd) return false;
    const id = knownDeviceIdForOpenVR(hmd);
    const own = ownDeviceSettings(
      known.find((device) => device.id === id),
      "OTHER_HMD"
    );
    return Boolean(own?.cctControlOnUnsupportedHmd) || isSteamVrCctSupportedHmd(hmd);
  }

  matches(): boolean {
    return this.matchesWith();
  }

  isAvailable(): boolean {
    return this.matchesWith();
  }

  async setCct(kelvin: number): Promise<void> {
    try {
      await invokeCore("openvr_set_analog_color_temp", {
        temperature: clamp(Math.round(kelvin), MIN_CCT_KELVIN, MAX_CCT_KELVIN),
      });
    } catch {
      // SteamVR may disconnect mid-transition.
    }
  }
}

export const steamFrameCctControlDriver = new SteamFrameCctControlDriver();
export const steamVrCctControlDriver = new SteamVrCctControlDriver();

const ALL_CCT_DRIVERS: CctControlDriver[] = [
  steamFrameCctControlDriver,
  steamVrCctControlDriver,
];

const transitionTracker = createTransitionTracker<CctTransition>((task) => task.targetCCT);

export const activeCctDriver = signal<CctControlDriver | null>(null);
export const cctValue = signal<number>(NEUTRAL_CCT_KELVIN);
export const cctBounds = computed<[number, number]>(() => [MIN_CCT_KELVIN, MAX_CCT_KELVIN]);
export const cctSoftwareMode = computed<boolean>(() => appSettings().cctSoftwareMode);

export const cctDriverAvailable = computed<boolean>(() => {
  if (cctSoftwareMode()) return false;
  const driver = activeCctDriver();
  openVrStatus();
  openVrDevices();
  knownDevices();
  steamFramePairings();
  steamFrameConnections();
  steamFrameSupportedModels();
  return driver ? driver.isAvailable() : false;
});

export const cctEnabled = computed<boolean>(() => cctSoftwareMode() || cctDriverAvailable());
export const cctRgb = computed<[number, number, number]>(() => kelvinToRgb(cctValue()));
export const cctRgbGains = computed<[number, number, number]>(() => kelvinToRgbGains(cctValue()));
export const cctCssColor = computed<string>(() => getCSSColorForCCT(cctValue()));
export const cctSoftwareTint = computed<[number, number, number]>(() =>
  cctSoftwareMode() ? kelvinToRgb(cctValue()) : [255, 255, 255]
);

export const activeCctTransition = transitionTracker.active;
export const cctTransitioning = transitionTracker.transitioning;
export const cctTransitionTarget = transitionTracker.target;

const activeEpoch = signal<number>(0);
let effectRegistered = false;
let lastSoftwareMode: boolean | null = null;
let lastDriverAvailable = false;
let lastUnclaimedHmdKey: string | null = null;

function connectedHmdKey(): string | null {
  if (openVrStatus() !== "INITIALIZED") return null;
  const hmd = findConnectedHmd(openVrDevices());
  if (!hmd) return null;
  return `${hmd.manufacturerName ?? ""}|${hmd.modelNumber ?? ""}|${hmd.serialNumber ?? hmd.index}`;
}

export function syncCctDriverState(): CctControlDriver | null {
  if (cctSoftwareMode()) {
    const prev = activeCctDriver();
    if (prev !== null) {
      activeCctDriver.set(null);
    }
    lastDriverAvailable = false;
    lastUnclaimedHmdKey = null;
    return null;
  }

  const previousDriver = activeCctDriver();
  const nextDriver = ALL_CCT_DRIVERS.find((driver) => driver.matches()) ?? null;
  const nextAvailable = nextDriver ? nextDriver.isAvailable() : false;

  if (nextDriver !== previousDriver) {
    activeCctDriver.set(nextDriver);
  }

  if (nextDriver && !nextDriver.pushesCctChanges && nextAvailable && (!lastDriverAvailable || nextDriver !== previousDriver)) {
    void nextDriver.setCct(cctValue());
  }

  const hmdKey = connectedHmdKey();
  if (!nextDriver && hmdKey !== null) {
    if (lastUnclaimedHmdKey !== hmdKey || previousDriver !== null) {
      lastUnclaimedHmdKey = hmdKey;
      void steamVrCctControlDriver.setCct(NEUTRAL_CCT_KELVIN);
    }
  } else {
    lastUnclaimedHmdKey = null;
  }

  lastDriverAvailable = nextAvailable;
  return nextDriver;
}

function ensureSoftwareModeEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const nextSoftware = cctSoftwareMode();
    untracked(() => {
      if (lastSoftwareMode === null) {
        lastSoftwareMode = nextSoftware;
        return;
      }
      if (nextSoftware === lastSoftwareMode) return;
      const prevDriver = activeCctDriver();
      lastSoftwareMode = nextSoftware;
      if (nextSoftware) {
        if (prevDriver === steamVrCctControlDriver) {
          void steamVrCctControlDriver.setCct(NEUTRAL_CCT_KELVIN);
        }
        syncCctDriverState();
      } else {
        syncCctDriverState();
      }
    });
  });
}

export function cancelCctTransition(): void {
  transitionTracker.cancel();
}

export async function setCct(
  kelvin: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS,
  force = false
): Promise<void> {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const [min, max] = cctBounds();
  const clamped = clamp(Math.round(kelvin), min, max);
  if (opt.cancelActiveTransition) {
    cancelCctTransition();
  }

  if (cctSoftwareMode()) {
    if (!force && clamped === cctValue()) return;
    cctValue.set(clamped);
    return;
  }

  const driver = syncCctDriverState();
  if (driver?.pushesCctChanges) {
    await driver.setCct(clamped);
    return;
  }

  if (!force && clamped === cctValue()) return;
  cctValue.set(clamped);
  if (driver) {
    await driver.setCct(clamped);
  }
}

export function transitionCct(
  kelvin: number,
  durationMs: number,
  options: Partial<SetBrightnessOrCCTOptions> = SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS
): CancellableTask {
  const opt = { ...SET_BRIGHTNESS_OR_CCT_OPTIONS_DEFAULTS, ...options };
  const [min, max] = cctBounds();
  const target = clamp(Math.round(kelvin), min, max);

  if (!cctSoftwareMode()) {
    const driver = syncCctDriverState();
    const fade = driver?.fade?.({ target, durationMs }) ?? null;
    if (fade) {
      return transitionTracker.activate(fade);
    }
  }

  if (cctValue() === target) {
    cancelCctTransition();
    const task = new CancellableTask();
    void task.start();
    return task;
  }

  const task = new CctTransitionTask(
    (val, writeOpt) => setCct(val, writeOpt),
    async () => cctValue(),
    target,
    durationMs,
    { logReason: opt.logReason }
  );
  return transitionTracker.activate(task);
}

export function initCctControlService(): () => void {
  const releaseBridge = acquireDisplayRuntimeBridge();
  ensureSoftwareModeEffect();
  lastSoftwareMode = cctSoftwareMode();
  activeEpoch.update((n) => n + 1);

  const stopFrame = steamFrameCctControlDriver.ensureListening();
  const unsubs = [
    steamFrameCctControlDriver.onCctUpdate((kelvin) => {
      if (cctSoftwareMode()) return;
      if (activeCctDriver() !== steamFrameCctControlDriver) return;
      cctValue.set(clamp(Math.round(kelvin), MIN_CCT_KELVIN, MAX_CCT_KELVIN));
    }),
    onOpenVrStatusChange(() => syncCctDriverState()),
    onOpenVrDevicesChange(() => syncCctDriverState()),
    onKnownDevicesChange(() => syncCctDriverState()),
    onSteamFrameStateChange(() => syncCctDriverState()),
    onCoreEvent<number>("setColorTemperature", (value) => {
      if (typeof value === "number" && Number.isFinite(value)) {
        void setCct(value, { cancelActiveTransition: true });
      }
    }),
  ];

  syncCctDriverState();
  steamFrameCctControlDriver.onStateUpdated();

  return () => {
    for (const unsub of unsubs) unsub();
    stopFrame();
    releaseBridge();
    activeEpoch.set(0);
    lastSoftwareMode = null;
    cancelCctTransition();
  };
}

export function resetCctControlForTest(): void {
  activeEpoch.set(0);
  transitionTracker.reset();
  steamFrameCctControlDriver.resetForTest();
  activeCctDriver.set(null);
  cctValue.set(NEUTRAL_CCT_KELVIN);
  lastSoftwareMode = null;
  lastDriverAvailable = false;
  lastUnclaimedHmdKey = null;
}
