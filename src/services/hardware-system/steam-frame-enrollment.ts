import { signal } from "nsh";
import type { DMKnownDevice, ProbeOutcome, SteamFrameFlow, SteamFramePage, SteamFramePairing } from "../../models";
import { sleep } from "../../utils/promise-utils";
import { isDeviceObserved } from "./device-manager";
import {
  addSteamFramePairing,
  checkSteamFrameSshAccess,
  createSteamFramePairingKeys,
  discoverSteamFrameHeadsets,
  getSteamFramePairingForDevice,
  getSteamFrameSshUser,
  onSteamFrameSetupStage,
  removeSteamFrameAccess,
  removeSteamFramePairing,
  requestSteamFrameApproval,
  setUpSteamFrameHelper,
  steamFrameAccessOf,
  steamFrameIdentityOf,
  syncSteamFrameConnections,
  updateSteamFramePairing,
} from "./steam-frame";

const flow = signal<SteamFrameFlow | null>(null);
const visible = signal(false);
let search = 0;

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function patch(changes: Partial<SteamFrameFlow>) {
  flow.update((current) => current && { ...current, ...changes });
}

function currentPairing() {
  const current = flow();
  return current ? getSteamFramePairingForDevice(current.deviceId) : undefined;
}

function open(device: DMKnownDevice) {
  const identity = steamFrameIdentityOf(device);
  if (!identity || !isDeviceObserved(device.id)) return;
  const current = flow();
  if (!current || (!current.busy && (current.deviceId !== device.id || current.page === "success"))) {
    flow.set({
      deviceId: device.id,
      identity,
      page: "intro",
      candidates: [],
      selected: 0,
      stage: "verify",
      busy: false,
    });
  }
  visible.set(true);
}

function close() {
  visible.set(false);
  if (!flow()?.busy) flow.set(null);
}

function go(page: SteamFramePage) {
  search++;
  patch({ page, error: undefined, busy: false });
}

const cancelling = () => flow()?.page === "cancelling";

async function discover(address?: string) {
  const seq = ++search;
  patch({ page: "search", manualAddress: address, error: undefined, busy: true });
  try {
    const candidates = address
      ? (await getSteamFrameSshUser(address)) ? [{ name: address, address }] : []
      : await discoverSteamFrameHeadsets();
    if (seq !== search || cancelling()) return;
    patch({ candidates, selected: 0, page: candidates.length ? "found" : "notfound", busy: false });
  } catch {
    if (seq === search && !cancelling()) patch({ page: "notfound", busy: false });
  } finally {
    if (seq === search && cancelling()) await finishCancel();
  }
}

async function probe(pairing: SteamFramePairing, attempts = 1): Promise<ProbeOutcome> {
  const access = steamFrameAccessOf(pairing);
  let result = await checkSteamFrameSshAccess(access);
  for (let i = 1; i < attempts && result.status !== "ok" && result.status !== "hostKeyChanged"; i++) {
    await sleep(1500);
    result = await checkSteamFrameSshAccess(access);
  }
  return result;
}

async function cleanupRemote(pairing: SteamFramePairing) {
  const outcome = await removeSteamFrameAccess({
    access: steamFrameAccessOf(pairing),
    pcId: pairing.id,
    publicKey: pairing.publicKey,
    mode: "unused",
  });
  return (
    outcome !== null && typeof outcome === "object" && "status" in outcome &&
    (outcome.status === "done" || outcome.status === "rejected")
  );
}

async function removeAttempt(pairing: SteamFramePairing) {
  if (!pairing.hostKeyPin && pairing.mayBeApproved) {
    const result = await probe(pairing, 6);
    if (result.status === "ok") {
      const pinned = await updateSteamFramePairing(pairing.deviceId, { hostKeyPin: result.hostKeyPin });
      if (!pinned) return false;
      pairing = pinned;
    } else if (result.status !== "rejected") return false;
  }
  if (pairing.hostKeyPin && !(await cleanupRemote(pairing))) return false;
  await removeSteamFramePairing(pairing.deviceId);
  return true;
}

async function finishCancel() {
  const pairing = currentPairing();
  if (pairing && !pairing.complete && !(await removeAttempt(pairing).catch(() => false))) {
    patch({ page: "cleanupFailed", busy: false });
    return;
  }
  visible.set(false);
  flow.set(null);
}

async function cancel() {
  const running = flow()?.busy;
  patch({ page: "cancelling", error: undefined, busy: true });
  if (!running) await finishCancel();
}

async function leaveCleanup() {
  const pairing = currentPairing();
  if (pairing && !pairing.complete) {
    await removeSteamFramePairing(pairing.deviceId).catch(() => {});
  }
  close();
}

async function prepare(current: SteamFrameFlow) {
  const candidate = current.candidates[current.selected];
  const user = await getSteamFrameSshUser(candidate.address);
  if (cancelling()) return;
  if (!user) return patch({ page: "notfound", busy: false });
  const existing = currentPairing();
  if (existing && !existing.complete) {
    await updateSteamFramePairing(current.deviceId, { address: candidate.address, user });
  } else {
    const keys = await createSteamFramePairingKeys().catch(() => null);
    if (cancelling()) return;
    if (!keys) return patch({ error: "keys", page: "found", busy: false });
    await addSteamFramePairing({
      id: existing?.id ?? makeId("pc"),
      deviceId: current.deviceId,
      identity: current.identity,
      address: candidate.address,
      user,
      ...keys,
      complete: false,
    });
    await syncSteamFrameConnections().catch(() => {});
  }
}

async function register(pairing: SteamFramePairing) {
  let result = await probe(pairing);
  if (cancelling()) return;
  if (result.status !== "ok" && result.status !== "hostKeyChanged") {
    patch({ page: "awaiting" });
    const mayBeApproved = Boolean(pairing.mayBeApproved);
    await updateSteamFramePairing(pairing.deviceId, { mayBeApproved: true });
    if (cancelling()) return;
    const outcome = await requestSteamFrameApproval(pairing.address, pairing.publicKey);
    if (outcome !== "registered" && outcome !== "lost" && outcome !== "failed") {
      await updateSteamFramePairing(pairing.deviceId, { mayBeApproved });
      if (cancelling()) return;
      const pages = { declined: "declined", timeout: "timeout", notReady: "notready", unreachable: "notfound" } as const;
      return patch({ page: pages[outcome], busy: false });
    }
    if (cancelling()) return;
    patch({ page: "request" });
    result = await probe(pairing, 6);
  }
  if (result.status === "ok") {
    return updateSteamFramePairing(pairing.deviceId, { hostKeyPin: result.hostKeyPin });
  } else if (!cancelling()) {
    patch(result.status === "hostKeyChanged"
      ? { page: "setupFailed", error: "setupFailed", busy: false }
      : { page: "uncertain", busy: false });
  }
}

async function setup(current: SteamFrameFlow, pairing: SteamFramePairing) {
  const attemptId = makeId("setup");
  patch({ page: "setup", stage: "verify" });
  const unsubscribe = onSteamFrameSetupStage((event) => {
    if (event.attemptId === attemptId) patch({ stage: event.stage });
  });
  const result = await setUpSteamFrameHelper({
    attemptId,
    access: steamFrameAccessOf(pairing),
    pcId: pairing.id,
    token: pairing.token,
    publicKey: pairing.publicKey,
    identity: current.identity,
  }).finally(unsubscribe);
  if (cancelling()) return;
  switch (result.status) {
    case "complete":
      await updateSteamFramePairing(pairing.deviceId, {
        complete: true,
        certPin: result.certPin,
        port: result.port,
        helperVersion: result.helperVersion,
      });
      await syncSteamFrameConnections().catch(() => {});
      patch({ page: "success", busy: false });
      return;
    case "wrongDevice": {
      patch({ page: "wrongDevice" });
      const removed = await cleanupRemote(pairing).catch(() => false);
      await removeSteamFramePairing(pairing.deviceId);
      if (!cancelling()) patch({ busy: false, error: removed ? undefined : "wrongDeviceAccessLeft" });
      return;
    }
    case "needsAppUpdate":
      patch({ page: "needsUpdate", busy: false });
      return;
    default:
      patch({
        page: "setupFailed",
        busy: false,
        error: result.status === "identityMissing" ? "identityMissing" :
          result.status === "unreachable" ? "offline" : "setupFailed",
      });
  }
}

async function pair(action: "pair" | "register" | "retry") {
  const current = flow();
  if (!current || current.busy) return;
  patch({ page: "request", error: undefined, busy: true });
  try {
    if (action === "pair") await prepare(current);
    if (cancelling() || !flow()?.busy) return;
    const pairing = currentPairing();
    if (!pairing) return go("notfound");
    const pinned = action === "retry" && pairing.hostKeyPin ? pairing : await register(pairing);
    if (cancelling() || !flow()?.busy) return;
    if (!pinned) return go("notfound");
    await setup(current, pinned);
  } catch {
    if (cancelling()) return;
    if (flow()?.page === "setup") patch({ page: "setupFailed", error: "setupFailed", busy: false });
    else patch({ page: "found", error: "persistence", busy: false });
  } finally {
    if (cancelling()) await finishCancel();
  }
}

export const steamFrameEnrollment = {
  flow: () => flow(),
  visible: () => visible(),
  currentPairing,
  open,
  close,
  go,
  select: (selected: number) => patch({ selected }),
  setAddress: (manualAddress: string) => patch({ manualAddress }),
  discover,
  pair,
  cancel,
  leaveCleanup,
};
