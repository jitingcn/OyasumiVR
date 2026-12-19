import { effect, signal } from "nsh";
import type { AvatarContext } from "../../models/avatar-context";
import type { CoreOSCMessage, OSCMethod } from "../../models/core-bindings";
import { parseOSCMessage, type OSCMessage } from "../../models/osc-message";
import type { OscParameter, OscScript } from "../../models/osc-script";
import { deepClone } from "../../utils/object-utils";
import { parseOscScriptFromCode } from "../../utils/osc-script-utils";
import { TaskQueue } from "../../utils/task-queue";
import { appSettings, invokeCore, onCoreEvent, showToast } from "../foundation";
import { currentAvatarContext } from "./avatar-context";

export interface RegisteredOscMethod {
  method: OSCMethod;
  aliases: string[];
  isVRCAvatarParameter: boolean;
}

export const oscServerRunning = signal<boolean>(false);
export const oscServerAddress = signal<string | null>(null);
export const oscQueryServerAddress = signal<string | null>(null);
export const oscVrchatAddress = signal<string | null>(null);
export const oscVrchatOscQueryAddress = signal<string | null>(null);
export const oscLastMessageAt = signal<number | null>(null);

const oscMessageListeners = new Set<(message: OSCMessage) => void>();
const registeredMethods = new Map<string, RegisteredOscMethod>();

const avatarAliases = new Map<string, string[]>();
const incomingAliases = new Map<string, string>();
let receiveWhitelist = new Set<string>();
let whitelistUpdate: Promise<void> | undefined;
let serverEnabled: boolean | undefined;
let serverChange = Promise.resolve();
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
  const hadAliases = avatarAliases.size > 0;
  avatarAliases.clear();
  incomingAliases.clear();
  if (context) {
    for (const parameter of context.parameters) {
      if (!parameter.modularAliases?.length) continue;
      avatarAliases.set(parameter.address, parameter.modularAliases);
      for (const alias of parameter.modularAliases) incomingAliases.set(alias, parameter.address);
    }
  }
  currentAvatarContext.set(context);
  if (hadAliases || avatarAliases.size) void syncReceiveWhitelist();
}

export function onOscMessage(listener: (message: OSCMessage) => void): () => void {
  oscMessageListeners.add(listener);
  return () => {
    oscMessageListeners.delete(listener);
  };
}

function emitParsedOscMessage(message: OSCMessage): void {
  oscLastMessageAt.set(Date.now());
  message.address = incomingAliases.get(message.address) ?? message.address;
  for (const listener of oscMessageListeners) {
    try {
      listener(message);
    } catch (err) {
      console.error("[OSC] Message listener failed:", err);
    }
  }
}

async function syncReceiveWhitelist(): Promise<void> {
  const addresses = new Set<string>();
  for (const entry of registeredMethods.values()) {
    for (const address of [entry.method.address, ...entry.aliases]) {
      addresses.add(address);
      if (!entry.isVRCAvatarParameter) continue;
      const parameter = `/avatar/parameters${address}`;
      addresses.add(parameter);
      const aliases = avatarAliases.get(parameter);
      if (aliases) for (const alias of aliases) addresses.add(alias);
    }
  }
  if (addresses.size === receiveWhitelist.size && [...addresses].every((a) => receiveWhitelist.has(a))) {
    return;
  }
  receiveWhitelist = addresses;
  await invokeCore("set_osc_receive_address_whitelist", { whitelist: [...addresses] }).catch(() => {
    if (receiveWhitelist === addresses) receiveWhitelist.clear();
  });
}

export async function registerOscMethod(
  method: OSCMethod,
  options: { aliases?: string[]; isVRCAvatarParameter?: boolean } = {}
): Promise<void> {
  const entry: RegisteredOscMethod = {
    method: { ...method },
    aliases: options.aliases ?? [],
    isVRCAvatarParameter: options.isVRCAvatarParameter ?? false,
  };
  registeredMethods.set(method.address, entry);
  whitelistUpdate ??= Promise.resolve().then(() => {
    whitelistUpdate = undefined;
    return syncReceiveWhitelist();
  });
  const update = whitelistUpdate;
  if (oscServerRunning()) {
    await invokeCore("add_osc_method", { method: entry.method }).catch(() => undefined);
  }
  await update;
}

export async function setOscMethodValue(address: string, value: string): Promise<void> {
  const existing = registeredMethods.get(address);
  if (!existing || existing.method.value === value) return;
  existing.method.value = value;
  if (oscServerRunning()) {
    await invokeCore("set_osc_method_value", { address, value }).catch(() => undefined);
  }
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
  await fetchVrchatOscAddresses();

  return { oscAddress: oscAddr, oscQueryAddress: oscQueryAddr };
}

export async function stopOscServer(): Promise<void> {
  oscServerRunning.set(false);
  oscServerAddress.set(null);
  oscQueryServerAddress.set(null);
  oscVrchatAddress.set(null);
  oscVrchatOscQueryAddress.set(null);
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
  const resolvedAddresses = avatarAliases.get(cleanAddress) ?? [cleanAddress];
  const types = params.map((p) => p.type);
  const valuesToSend = params.map((p) => p.value);

  for (const targetAddr of targets) {
    for (const oscAddr of resolvedAddresses) {
      await invokeCore<boolean>("osc_send_command", {
        addr: targetAddr,
        oscAddr,
        types,
        values: valuesToSend,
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
      if (serverEnabled === enabled) return;
      serverEnabled = enabled;
      serverChange = serverChange.then(async () => {
        if (!initialized || serverEnabled !== enabled) return;
        if (enabled) await startOscServer();
        else await stopOscServer();
      });
    });
  }
  await serverChange;
}

export function resetOscServiceForTest(): void {
  oscServiceActive.set(false);
  initialized = false;
  while (unsubscribers.length > 0) {
    unsubscribers.pop()?.();
  }
  registeredMethods.clear();
  oscMessageListeners.clear();
  avatarAliases.clear();
  incomingAliases.clear();
  currentAvatarContext.set(null);
  receiveWhitelist.clear();
  serverEnabled = undefined;
  scriptQueue.cancelPending("RESET");
  scriptQueue = new TaskQueue({ runUniqueTasksConcurrently: true });
  oscServerRunning.set(false);
  oscServerAddress.set(null);
  oscQueryServerAddress.set(null);
  oscVrchatAddress.set(null);
  oscVrchatOscQueryAddress.set(null);
  oscLastMessageAt.set(null);
}
