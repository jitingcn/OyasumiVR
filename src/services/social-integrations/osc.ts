import { effect, signal } from "nsh";
import type { AvatarContext } from "../../models/avatar-context";
import type { CoreOSCMessage, OSCMethod } from "../../models/core-bindings";
import { parseOSCMessage, type OSCMessage } from "../../models/osc-message";
import type { OscParameter, OscScript } from "../../models/osc-script";
import { deepClone } from "../../utils/object-utils";
import { parseOscScriptFromCode } from "../../utils/osc-script-utils";
import { TaskQueue } from "../../utils/task-queue";
import { appSettings, invokeCore, onCoreEvent, showToast } from "../foundation";

export interface RegisteredOscMethod {
  method: OSCMethod;
  aliases: string[];
  isVRCAvatarParameter: boolean;
}

const MAX_OSC_MESSAGE_HISTORY = 200;

export const oscServerRunning = signal<boolean>(false);
export const oscServerAddress = signal<string | null>(null);
export const oscQueryServerAddress = signal<string | null>(null);
export const oscVrchatAddress = signal<string | null>(null);
export const oscVrchatOscQueryAddress = signal<string | null>(null);
export const oscMessages = signal<OSCMessage[]>([]);
export const oscLastMessageAt = signal<number | null>(null);

const oscMessageListeners = new Set<(message: OSCMessage) => void>();
const registeredMethods = new Map<string, RegisteredOscMethod>();

let avatarContext: AvatarContext | null = null;
let scriptQueue = new TaskQueue({ runUniqueTasksConcurrently: true });
let initialized = false;
const oscServiceActive = signal(false);
let serverEffectInstalled = false;
const unsubscribers: Array<() => void> = [];

function normalizeOscParameters(
  values: OscParameter[] | Array<number | boolean | string>
): OscParameter[] {
  return values.map((item) => {
    if (typeof item === "object" && item !== null && "type" in item && "value" in item) {
      return { type: item.type, value: String(item.value) };
    }
    if (typeof item === "boolean") {
      return { type: "Boolean", value: item ? "true" : "false" };
    }
    if (typeof item === "number") {
      return {
        type: Number.isInteger(item) ? "Int" : "Float",
        value: String(item),
      };
    }
    return { type: "String", value: String(item) };
  });
}

function getAddressAliasesForAvatarContext(address: string): string[] {
  if (!avatarContext || avatarContext.type !== "VRCHAT") return [];
  if (!address.startsWith("/avatar/parameters")) return [];
  return avatarContext.parameters.find((p) => p.address === address)?.modularAliases ?? [];
}

export function getOscTargetAddresses(): string[] {
  const settings = appSettings();
  const targets: string[] = [];
  if (settings.oscTargets.includes("VRCHAT_OSCQUERY")) {
    const vrcAddr = oscVrchatAddress();
    if (vrcAddr) targets.push(vrcAddr);
  }
  if (settings.oscTargets.includes("CUSTOM")) {
    if (settings.oscCustomTargetHost && settings.oscCustomTargetPort) {
      targets.push(`${settings.oscCustomTargetHost}:${settings.oscCustomTargetPort}`);
    }
  }
  return targets;
}

export function updateOscAvatarContext(context: AvatarContext | null): void {
  avatarContext = context;
}

export function onOscMessage(listener: (message: OSCMessage) => void): () => void {
  oscMessageListeners.add(listener);
  return () => {
    oscMessageListeners.delete(listener);
  };
}

function emitParsedOscMessage(message: OSCMessage): void {
  oscLastMessageAt.set(Date.now());
  oscMessages.update((prev) => [message, ...prev].slice(0, MAX_OSC_MESSAGE_HISTORY));
  for (const listener of Array.from(oscMessageListeners)) {
    try {
      listener(message);
    } catch (err) {
      console.error("[OSC] Message listener failed:", err);
    }
  }
}

async function syncReceiveWhitelist(): Promise<void> {
  const addresses: string[] = [];
  for (const entry of registeredMethods.values()) {
    const base = [entry.method.address, ...entry.aliases];
    addresses.push(...base);
    if (entry.isVRCAvatarParameter) {
      for (const addr of base) {
        addresses.push(`/avatar/parameters${addr}`);
      }
    }
  }
  const unique = Array.from(new Set(addresses));
  await invokeCore("set_osc_receive_address_whitelist", { whitelist: unique }).catch(
    () => undefined
  );
}

export async function registerOscMethod(
  method: OSCMethod,
  options: { aliases?: string[]; isVRCAvatarParameter?: boolean } = {}
): Promise<void> {
  const entry: RegisteredOscMethod = {
    method: deepClone(method),
    aliases: options.aliases ?? [],
    isVRCAvatarParameter: options.isVRCAvatarParameter ?? false,
  };
  registeredMethods.set(method.address, entry);
  await syncReceiveWhitelist();
  if (oscServerRunning()) {
    await invokeCore("add_osc_method", { method: entry.method }).catch(() => undefined);
  }
}

export async function setOscMethodValue(address: string, value: string): Promise<void> {
  const existing = registeredMethods.get(address);
  if (existing) {
    existing.method.value = value;
  }
  await invokeCore("set_osc_method_value", { address, value }).catch(() => undefined);
}

export async function validateOscAddress(addr: string): Promise<boolean> {
  try {
    const ok = await invokeCore<boolean>("osc_valid_addr", { addr });
    return Boolean(ok);
  } catch {
    return false;
  }
}

export async function fetchVrchatOscAddresses(): Promise<void> {
  try {
    const oscAddr = await invokeCore<string | null>("get_vrchat_osc_address");
    if (typeof oscAddr === "string" || oscAddr === null) {
      oscVrchatAddress.set(oscAddr);
    }
  } catch {
    // Ignore when backend command handler is absent.
  }
  try {
    const oscqAddr = await invokeCore<string | null>("get_vrchat_oscquery_address");
    if (typeof oscqAddr === "string" || oscqAddr === null) {
      oscVrchatOscQueryAddress.set(oscqAddr);
    }
  } catch {
    // Ignore when backend command handler is absent.
  }
}

export async function startOscServer(): Promise<{
  oscAddress: string;
  oscQueryAddress: string;
} | null> {
  const result = await invokeCore<[string, string] | null>("start_osc_server").catch(() => null);
  if (!Array.isArray(result) || result.length < 2) {
    oscServerRunning.set(false);
    oscServerAddress.set(null);
    oscQueryServerAddress.set(null);
    return null;
  }
  const oscAddr = result[0].replace("0.0.0.0", "127.0.0.1");
  const oscQueryAddr = result[1].replace("0.0.0.0", "127.0.0.1");
  oscServerAddress.set(oscAddr);
  oscQueryServerAddress.set(oscQueryAddr);
  oscServerRunning.set(true);

  for (const entry of registeredMethods.values()) {
    await invokeCore("add_osc_method", { method: entry.method }).catch(() => undefined);
  }
  await syncReceiveWhitelist();
  await fetchVrchatOscAddresses();

  return { oscAddress: oscAddr, oscQueryAddress: oscQueryAddr };
}

export async function stopOscServer(): Promise<void> {
  oscServerRunning.set(false);
  oscServerAddress.set(null);
  oscQueryServerAddress.set(null);
  await invokeCore("stop_osc_server").catch(() => undefined);
}

export async function sendOsc(
  address: string,
  values: OscParameter[] | Array<number | boolean | string>
): Promise<void> {
  const targets = getOscTargetAddresses();
  if (targets.length === 0) return;

  const cleanAddress = address.trim().replace(/\s+/g, "_");
  const params = normalizeOscParameters(values).map((param) =>
    param.type === "String" ? { ...param, value: param.value.replace(/\\n/g, "\n") } : param
  );
  const aliases = getAddressAliasesForAvatarContext(cleanAddress);
  const resolvedAddresses = aliases.length > 0 ? aliases : [cleanAddress];

  for (const targetAddr of targets) {
    for (const oscAddr of resolvedAddresses) {
      await invokeCore<boolean>("osc_send_command", {
        addr: targetAddr,
        oscAddr,
        types: params.map((p) => p.type),
        values: params.map((p) => p.value),
      });
    }
  }
}

export function sendOscInt(address: string, value: number): Promise<void> {
  return sendOsc(address, [{ type: "Int", value: String(Math.trunc(value)) }]);
}

export function sendOscFloat(address: string, value: number): Promise<void> {
  return sendOsc(address, [{ type: "Float", value: String(value) }]);
}

export function sendOscBool(address: string, value: boolean): Promise<void> {
  return sendOsc(address, [{ type: "Boolean", value: value ? "true" : "false" }]);
}

export function sendOscString(address: string, value: string): Promise<void> {
  return sendOsc(address, [{ type: "String", value }]);
}

export async function sendOscScript(scriptOrCode: OscScript | string): Promise<void> {
  let script: OscScript;
  if (typeof scriptOrCode === "string") {
    const parsed = parseOscScriptFromCode(scriptOrCode);
    if (parsed.errors.length > 0) {
      throw new Error(`Invalid OSC script (${parsed.errors.length} errors)`);
    }
    script = parsed.script;
  } else {
    script = scriptOrCode;
  }

  for (const command of script.commands) {
    if (command.type === "SLEEP") {
      if (command.duration > 0) {
        await new Promise((resolve) => setTimeout(resolve, command.duration));
      }
    } else if (command.type === "COMMAND") {
      await sendOsc(command.address, command.parameters);
    }
  }
}

export function queueOscScript(script: OscScript, replaceId?: string): Promise<void> {
  const cloned = deepClone(script);
  return scriptQueue
    .queueTask(
      {
        typeId: replaceId,
        runnable: () => sendOscScript(cloned),
      },
      Boolean(replaceId)
    )
    .then(() => undefined);
}

export async function testOscScript(script: OscScript | string): Promise<void> {
  if (getOscTargetAddresses().length === 0) {
    showToast("No OSC target configured", {
      description: "Enable VRChat OSCQuery or configure a custom OSC target first.",
      tone: "warning",
      timeout: 6000,
    });
    return;
  }
  await sendOscScript(script);
}

export function getRegisteredOscMethods(): RegisteredOscMethod[] {
  return Array.from(registeredMethods.values());
}

export async function initOscService(): Promise<void> {
  oscServiceActive.set(true);
  if (!initialized) {
    initialized = true;
    unsubscribers.push(
      onCoreEvent<CoreOSCMessage>("osc-message-received-event", (raw) => {
        if (!raw || typeof raw.address !== "string" || !Array.isArray(raw.values)) return;
        emitParsedOscMessage(parseOSCMessage(raw));
      }),
      onCoreEvent<string | null>("vrc-osc-address-changed-event", (addr) => {
        oscVrchatAddress.set(typeof addr === "string" ? addr : null);
      }),
      onCoreEvent<string | null>("vrc-osc-query-address-changed-event", (addr) => {
        oscVrchatOscQueryAddress.set(typeof addr === "string" ? addr : null);
      })
    );
  }

  if (!serverEffectInstalled) {
    serverEffectInstalled = true;
    effect(() => {
      if (!oscServiceActive()) return;
      const enabled = appSettings().oscServerEnabled;
      if (enabled) {
        void startOscServer();
      } else {
        void stopOscServer();
      }
    });
  }
}

export function resetOscServiceForTest(): void {
  oscServiceActive.set(false);
  initialized = false;
  while (unsubscribers.length > 0) {
    unsubscribers.pop()?.();
  }
  registeredMethods.clear();
  oscMessageListeners.clear();
  avatarContext = null;
  scriptQueue.cancelPending("RESET");
  scriptQueue = new TaskQueue({ runUniqueTasksConcurrently: true });
  oscServerRunning.set(false);
  oscServerAddress.set(null);
  oscQueryServerAddress.set(null);
  oscVrchatAddress.set(null);
  oscVrchatOscQueryAddress.set(null);
  oscMessages.set([]);
  oscLastMessageAt.set(null);
}
