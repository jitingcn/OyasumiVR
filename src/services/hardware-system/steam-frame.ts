import { signal } from "nsh";
import type {
  Access,
  Candidate,
  CleanupRequest,
  DMKnownDevice,
  FadeRequest,
  Identity,
  OtherPcsOutcome,
  OVRDevice,
  Pairing,
  PairingKeys,
  ProbeOutcome,
  RegisterOutcome,
  SetupOutcome,
  SetupRequest,
  SteamFrameConnectionState,
  SteamFrameFadeEnded,
  SteamFramePairing,
  SteamFramePairingData,
  SteamFrameSetupStage,
  SupportedModel,
} from "../../models";
import { deepEqual } from "../../utils/object-utils";
import { protectSecret, unprotectSecret } from "../../utils/secrets";
import {
  getStoreKey,
  invokeCore,
  onCoreEvent,
  setStoreKey,
  showToast,
} from "../foundation";
import {
  onOpenvrDevicesChange,
  openvrDevices,
  setOpenvrDeviceOverrides,
  setOpenvrDeviceTurningOff,
} from "./openvr";

const SETTINGS_KEY_STEAM_FRAME_PAIRING = "STEAM_FRAME_PAIRING";

export const steamFrameSupportedModels = signal<SupportedModel[]>([]);
export const steamFrameHeadsets = signal<Candidate[]>([]);
export const steamFramePairings = signal<SteamFramePairing[]>([]);
export const steamFrameConnectionStates = signal<Record<string, SteamFrameConnectionState>>({});
export const steamFrameReinstalls = signal<Record<string, "running">>({});

const fadeEndedListeners = new Set<(event: SteamFrameFadeEnded) => void>();
const setupStageListeners = new Set<
  (event: { attemptId: string; stage: SteamFrameSetupStage }) => void
>();
const controllerTurnOffs = new Set<string>();
const updatedNotices = new Map<string, "shown" | "hidden">();
const noticeTimers = new Set<ReturnType<typeof setTimeout>>();

let lastAppliedOverrides: Record<string, Partial<OVRDevice>> = {};
let savingQueue: Promise<void> = Promise.resolve();
let unsubscribers: Array<() => void> = [];
let initialized = false;

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `sf-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function streamingHmds(devices: OVRDevice[]): string[] {
  return devices
    .filter((d) => d.class === "HMD" && d.isConnected && Boolean(d.serialNumber))
    .map((d) => d.serialNumber!);
}

export function frameControllerOverrides(
  states: Record<string, SteamFrameConnectionState>,
  pairings: SteamFramePairing[],
  hmds: string[]
): Record<string, Partial<OVRDevice>> {
  const overrides: Record<string, Partial<OVRDevice>> = {};
  for (const state of Object.values(states)) {
    const pairing = pairings.find((p) => p.id === state.pairingId);
    if (state.status !== "connected" || !pairing || !hmds.includes(pairing.identity.serial)) {
      continue;
    }
    for (const controller of state.controllers ?? []) {
      overrides[controller.serial] = {
        powerMethod: "SteamFrame",
        isConnected: controller.connected,
        canPowerOff: controller.connected,
      };
    }
  }
  return overrides;
}

function syncControllerOverrides(): void {
  const next = frameControllerOverrides(
    steamFrameConnectionStates(),
    steamFramePairings(),
    streamingHmds(openvrDevices())
  );
  if (deepEqual(next, lastAppliedOverrides)) return;
  lastAppliedOverrides = next;
  setOpenvrDeviceOverrides(next);
}

export function steamFrameAccessOf(pairing: SteamFramePairing): Access {
  return {
    address: pairing.address,
    user: pairing.user,
    privateKey: pairing.privateKey,
    hostKeyPin: pairing.hostKeyPin ?? null,
  };
}

export function isSteamFrameSupportedModel(manufacturer?: string, model?: string): boolean {
  return steamFrameSupportedModels().some(
    (m) => m.manufacturer === manufacturer && m.model === model
  );
}

export function steamFrameIdentityOf(device: DMKnownDevice): Identity | null {
  if (
    !device.id.startsWith("OVR_HMD_") ||
    !isSteamFrameSupportedModel(device.manufacturer, device.typeName)
  ) {
    return null;
  }
  return {
    serial: device.id.substring("OVR_HMD_".length),
    model: device.typeName,
    manufacturer: device.manufacturer!,
  };
}

export function getSteamFramePairingForDevice(deviceId: string): SteamFramePairing | undefined {
  return steamFramePairings().find((p) => p.deviceId === deviceId);
}

async function persistPairings(pairings: SteamFramePairing[]): Promise<void> {
  const encrypted = await Promise.all(
    pairings.map(async (p) => ({
      ...p,
      privateKey: (await protectSecret(p.privateKey)) ?? p.privateKey,
      token: (await protectSecret(p.token)) ?? p.token,
    }))
  );
  const payload: SteamFramePairingData = {
    version: 1,
    pairings: encrypted,
  };
  setStoreKey("settings", SETTINGS_KEY_STEAM_FRAME_PAIRING, payload, { immediate: true });
}

function mutatePairings(
  apply: (current: SteamFramePairing[]) => SteamFramePairing[]
): Promise<void> {
  const next = savingQueue
    .catch(() => undefined)
    .then(async () => {
      const previous = steamFramePairings();
      const updated = apply(previous);
      steamFramePairings.set(updated);
      try {
        await persistPairings(updated);
      } catch (err) {
        steamFramePairings.set(previous);
        throw err;
      }
      syncControllerOverrides();
    });
  savingQueue = next;
  return next;
}

export async function addSteamFramePairing(pairing: SteamFramePairing): Promise<void> {
  await mutatePairings((current) => [
    ...current.filter((p) => p.deviceId !== pairing.deviceId),
    pairing,
  ]);
}

export async function updateSteamFramePairing(
  deviceId: string,
  patch: Partial<SteamFramePairing>
): Promise<SteamFramePairing | undefined> {
  let updated: SteamFramePairing | undefined;
  await mutatePairings((current) =>
    current.map((p) => (p.deviceId === deviceId ? (updated = { ...p, ...patch }) : p))
  );
  return updated;
}

export async function removeSteamFramePairing(deviceId: string): Promise<void> {
  await mutatePairings((current) => current.filter((p) => p.deviceId !== deviceId));
  await syncSteamFrameConnections();
}

export async function refreshSteamFrameSupportedModels(): Promise<SupportedModel[]> {
  try {
    const models = await invokeCore<SupportedModel[]>("steam_frame_get_supported_models");
    if (Array.isArray(models)) {
      steamFrameSupportedModels.set(models);
    }
  } catch {
    // Keep existing list on error.
  }
  return steamFrameSupportedModels();
}

export async function discoverSteamFrameHeadsets(): Promise<Candidate[]> {
  const candidates = await invokeCore<Candidate[]>("steam_frame_discover_headsets");
  const list = Array.isArray(candidates) ? candidates : [];
  steamFrameHeadsets.set(list);
  return list;
}

export async function getSteamFrameSshUser(address: string): Promise<string | null> {
  const user = await invokeCore<string | null>("steam_frame_get_ssh_user", { address });
  return typeof user === "string" ? user : null;
}

export async function createSteamFramePairingKeys(): Promise<PairingKeys> {
  return await invokeCore<PairingKeys>("steam_frame_create_pairing_keys");
}

export async function requestSteamFrameApproval(
  address: string,
  publicKey: string
): Promise<RegisterOutcome> {
  return await invokeCore<RegisterOutcome>("steam_frame_request_approval", {
    address,
    publicKey,
  });
}

export async function checkSteamFrameSshAccess(access: Access): Promise<ProbeOutcome> {
  return await invokeCore<ProbeOutcome>("steam_frame_check_ssh_access", { access });
}

export async function setUpSteamFrameHelper(request: SetupRequest): Promise<SetupOutcome> {
  return await invokeCore<SetupOutcome>("steam_frame_set_up_helper", { request });
}

export async function removeSteamFrameAccess(request: CleanupRequest): Promise<unknown> {
  return await invokeCore("steam_frame_remove_access", { request });
}

export async function countSteamFrameOtherPcs(
  access: Access,
  pcId: string
): Promise<OtherPcsOutcome> {
  return await invokeCore<OtherPcsOutcome>("steam_frame_count_other_pcs", { access, pcId });
}

export async function syncSteamFrameConnections(pairings?: Pairing[]): Promise<void> {
  const list: Pairing[] =
    pairings ??
    steamFramePairings().flatMap((p): Pairing[] =>
      p.complete && p.hostKeyPin && p.certPin && p.port
        ? [
            {
              id: p.id,
              access: steamFrameAccessOf(p),
              port: p.port,
              certPin: p.certPin,
              token: p.token,
              publicKey: p.publicKey,
              identity: p.identity,
            },
          ]
        : []
    );
  await invokeCore("steam_frame_sync_connections", { pairings: list });
}

export async function refreshSteamFrameConnectionStates(): Promise<
  Record<string, SteamFrameConnectionState>
> {
  try {
    const states = await invokeCore<SteamFrameConnectionState[]>(
      "steam_frame_get_connection_states"
    );
    if (Array.isArray(states)) {
      for (const state of states) {
        applyConnectionState(state);
      }
    }
  } catch {
    // Keep cached states on error.
  }
  return steamFrameConnectionStates();
}

export async function updateSteamFrameHelper(pairingId: string): Promise<unknown> {
  return await invokeCore("steam_frame_update_helper", { pairingId });
}

export async function reinstallSteamFrameHelper(
  pairing: SteamFramePairing,
  repair = false
): Promise<void> {
  if (steamFrameReinstalls()[pairing.id]) return;
  steamFrameReinstalls.update((prev) => ({ ...prev, [pairing.id]: "running" }));
  try {
    const result = await setUpSteamFrameHelper({
      attemptId: generateUuid(),
      access: steamFrameAccessOf(pairing),
      pcId: pairing.id,
      token: pairing.token,
      publicKey: pairing.publicKey,
      identity: pairing.identity,
      repair,
    });
    if (result.status !== "complete") return;
    await updateSteamFramePairing(pairing.deviceId, {
      certPin: result.certPin,
      port: result.port,
      helperVersion: result.helperVersion,
    });
    await syncSteamFrameConnections();
  } finally {
    steamFrameReinstalls.update((prev) => {
      const next = { ...prev };
      delete next[pairing.id];
      return next;
    });
  }
}

export async function setSteamFrameBrightness(
  pairingId: string,
  percentage: number
): Promise<unknown> {
  return await invokeCore("steam_frame_set_brightness", { pairingId, percentage });
}

export async function setSteamFrameCct(pairingId: string, kelvin: number): Promise<unknown> {
  return await invokeCore("steam_frame_set_cct", { pairingId, kelvin });
}

export async function disconnectSteamFrameController(
  pairingId: string,
  serial: string
): Promise<boolean> {
  try {
    await invokeCore("steam_frame_disconnect_controller", { pairingId, serial });
    return true;
  } catch {
    return false;
  }
}

export async function fadeSteamFrame(
  pairingId: string,
  request: FadeRequest
): Promise<void> {
  await invokeCore("steam_frame_fade", { pairingId, request });
}

export async function cancelSteamFrameFade(
  pairingId: string,
  operation: string
): Promise<void> {
  await invokeCore("steam_frame_cancel_fade", { pairingId, operation });
}

function connectedHoldersForSerial(serial: string): SteamFrameConnectionState[] {
  const pairingIds = new Set(steamFramePairings().map((p) => p.id));
  return Object.values(steamFrameConnectionStates()).filter(
    (state) =>
      state.status === "connected" &&
      pairingIds.has(state.pairingId) &&
      Boolean(state.controllers?.some((c) => c.serial === serial && c.connected))
  );
}

async function turnOffSingleFrameController(
  device: OVRDevice
): Promise<"dispatched" | "skipped" | "failed"> {
  const serial = device.serialNumber;
  if (
    device.powerMethod !== "SteamFrame" ||
    !serial ||
    !device.isConnected ||
    !device.canPowerOff ||
    device.isTurningOff ||
    controllerTurnOffs.has(serial)
  ) {
    return "skipped";
  }
  const holders = connectedHoldersForSerial(serial);
  if (holders.length === 0) return "skipped";

  controllerTurnOffs.add(serial);
  try {
    const results = await Promise.all(
      holders.map((state) => disconnectSteamFrameController(state.pairingId, serial))
    );
    if (!results.every(Boolean)) return "failed";
    const current = openvrDevices().find((c) => c.index === device.index);
    if (current?.serialNumber === serial && current.isConnected) {
      setOpenvrDeviceTurningOff(device.index, true);
    }
    return "dispatched";
  } finally {
    controllerTurnOffs.delete(serial);
  }
}

export async function turnOffSteamFrameDevices(ovrDevices: OVRDevice[]): Promise<OVRDevice[]> {
  const serials = new Set(ovrDevices.map((d) => d.serialNumber));
  const controllers = openvrDevices().filter(
    (device) =>
      device.powerMethod === "SteamFrame" &&
      Boolean(device.serialNumber) &&
      serials.has(device.serialNumber)
  );
  const outcomes = await Promise.all(
    controllers.map(async (device) => ({
      device,
      outcome: await turnOffSingleFrameController(device),
    }))
  );
  return outcomes.filter((e) => e.outcome === "dispatched").map((e) => e.device);
}

export async function turnOffSteamFrameDeviceForUser(
  ovrDevice: OVRDevice,
  deviceName: string
): Promise<OVRDevice[]> {
  if (controllerTurnOffs.has(ovrDevice.serialNumber ?? "")) return [];
  const outcome = await turnOffSingleFrameController(ovrDevice);
  if (outcome === "failed") {
    showToast(`Could not turn off ${deviceName}`, {
      description: "Steam Frame helper controller disconnect failed.",
      tone: "destructive",
      timeout: 6000,
    });
  }
  return outcome === "dispatched" ? [ovrDevice] : [];
}

function timeUpdatedNotice(state: SteamFrameConnectionState): SteamFrameConnectionState {
  if (state.maintenance?.kind !== "updated") return state;
  const key = `${state.pairingId}:${state.maintenance.version}`;
  if (updatedNotices.get(key) === "hidden") {
    return { ...state, maintenance: null };
  }
  if (!updatedNotices.has(key)) {
    updatedNotices.set(key, "shown");
    const timer = setTimeout(() => {
      noticeTimers.delete(timer);
      updatedNotices.set(key, "hidden");
      const current = steamFrameConnectionStates()[state.pairingId];
      if (current) applyConnectionState(current);
    }, 60_000);
    noticeTimers.add(timer);
  }
  return state;
}

function applyConnectionState(raw: SteamFrameConnectionState): void {
  const state = timeUpdatedNotice(raw);
  steamFrameConnectionStates.update((prev) => ({
    ...prev,
    [state.pairingId]: state,
  }));
  syncControllerOverrides();

  const pairing = steamFramePairings().find((p) => p.id === state.pairingId);
  if (!pairing) return;
  const patch: Partial<SteamFramePairing> = {};
  if (state.helperVersion && state.helperVersion !== pairing.helperVersion) {
    patch.helperVersion = state.helperVersion;
  }
  if (state.address !== pairing.address) {
    patch.address = state.address;
  }
  if (state.certPin !== pairing.certPin) {
    patch.certPin = state.certPin;
  }
  if (Object.keys(patch).length > 0) {
    void updateSteamFramePairing(pairing.deviceId, patch).catch(() => {});
  }
}

export function onSteamFrameFadeEnded(
  listener: (event: SteamFrameFadeEnded) => void
): () => void {
  fadeEndedListeners.add(listener);
  return () => {
    fadeEndedListeners.delete(listener);
  };
}

export function onSteamFrameSetupStage(
  listener: (event: { attemptId: string; stage: SteamFrameSetupStage }) => void
): () => void {
  setupStageListeners.add(listener);
  return () => {
    setupStageListeners.delete(listener);
  };
}

async function loadSavedPairings(): Promise<void> {
  const stored = getStoreKey<SteamFramePairingData>("settings", SETTINGS_KEY_STEAM_FRAME_PAIRING, {
    version: 1,
    pairings: [],
  });
  const loaded: SteamFramePairing[] = [];
  for (const item of stored.pairings ?? []) {
    const privateKey = await unprotectSecret(item.privateKey);
    const token = await unprotectSecret(item.token);
    if (!privateKey || !token) continue;
    loaded.push({ ...item, privateKey, token });
  }
  steamFramePairings.set(loaded);
}

export async function initSteamFrameService(): Promise<void> {
  if (initialized) return;
  initialized = true;

  await refreshSteamFrameSupportedModels();
  await loadSavedPairings();

  const onConnState = (payload: unknown) => {
    if (payload && typeof payload === "object" && "pairingId" in payload) {
      applyConnectionState(payload as SteamFrameConnectionState);
    }
  };
  const onFadeEnded = (payload: unknown) => {
    if (payload && typeof payload === "object" && "pairingId" in payload) {
      const evt = payload as SteamFrameFadeEnded;
      for (const listener of Array.from(fadeEndedListeners)) {
        try {
          listener(evt);
        } catch (err) {
          console.error("[SteamFrame] fadeEnded listener failed:", err);
        }
      }
    }
  };
  const onSetupStage = (payload: unknown) => {
    if (payload && typeof payload === "object" && "attemptId" in payload && "stage" in payload) {
      const evt = payload as { attemptId: string; stage: SteamFrameSetupStage };
      for (const listener of Array.from(setupStageListeners)) {
        try {
          listener(evt);
        } catch (err) {
          console.error("[SteamFrame] setupStage listener failed:", err);
        }
      }
    }
  };

  unsubscribers = [
    onCoreEvent("steam-frame-connection-state-event", onConnState),
    onCoreEvent("STEAM_FRAME_CONNECTION_STATE", onConnState),
    onCoreEvent("steam-frame-fade-ended-event", onFadeEnded),
    onCoreEvent("STEAM_FRAME_FADE_ENDED", onFadeEnded),
    onCoreEvent("steam-frame-setup-stage-event", onSetupStage),
    onCoreEvent("STEAM_FRAME_SETUP_STAGE", onSetupStage),
    onOpenvrDevicesChange(() => syncControllerOverrides()),
  ];

  await refreshSteamFrameConnectionStates();
  await syncSteamFrameConnections().catch(() => {});
  syncControllerOverrides();
}

export function resetSteamFrameForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  for (const timer of noticeTimers) {
    clearTimeout(timer);
  }
  noticeTimers.clear();
  updatedNotices.clear();
  controllerTurnOffs.clear();
  fadeEndedListeners.clear();
  setupStageListeners.clear();
  lastAppliedOverrides = {};
  savingQueue = Promise.resolve();
  steamFrameSupportedModels.set([]);
  steamFrameHeadsets.set([]);
  steamFramePairings.set([]);
  steamFrameConnectionStates.set({});
  steamFrameReinstalls.set({});
}
