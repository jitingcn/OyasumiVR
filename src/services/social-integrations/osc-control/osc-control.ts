import { effect, signal } from "nsh";
import type { AutomationConfigs } from "../../../models/automations";
import type { OSCMethod } from "../../../models/core-bindings";
import type {
  OSCBoolValue,
  OSCFloatValue,
  OSCIntValue,
  OSCMessage,
  OSCStringValue,
} from "../../../models/osc-message";
import { sleep } from "../../../utils/promise-utils";
import {
  appSettings,
  automationConfigs,
  disableSleepMode,
  enableSleepMode,
  sleepMode,
  triggerSleepPreparation,
  updateAutomationConfig,
} from "../../foundation";
import { logTurnedOffOpenVRDevices, turnOffOvrDevices } from "../../hardware-system/device-manager";
import { lighthouseDevices, setLighthousePowerState } from "../../hardware-system/lighthouse";
import { openvrDevices } from "../../hardware-system/openvr";
import { setSystemMicMute } from "../../hardware-system/system-mic-mute-automation";
import { setCct } from "../../sleep-display/cct-control";
import { setHardwareBrightness } from "../../sleep-display/hardware-brightness/hardware-brightness-control";
import { setSimpleBrightness } from "../../sleep-display/simple-brightness";
import { setSoftwareBrightness } from "../../sleep-display/software-brightness";
import { currentAvatarContext, fetchAvatarContext } from "../avatar-context";
import {
  onOscMessage,
  oscVrchatAddress,
  oscVrchatOscQueryAddress,
  registerOscMethod,
  sendOscBool,
  sendOscInt,
  setOscMethodValue,
  updateOscAvatarContext,
} from "../osc";
import { retriggerSleepingAnimations } from "../sleeping-animations-automation";

export interface OscControlHandlers {
  setBrightness?: (value: number) => void | Promise<void>;
  setHardwareBrightness?: (value: number) => void | Promise<void>;
  setSoftwareBrightness?: (value: number) => void | Promise<void>;
  setColorTemperature?: (kelvin: number) => void | Promise<void>;
  setSystemMicMute?: (muted: boolean) => void | Promise<void>;
  triggerShutdownSequence?: () => void | Promise<void>;
  turnOffAllTrackers?: () => void | Promise<void>;
  turnOffAllControllers?: () => void | Promise<void>;
  turnOffAllDevices?: () => void | Promise<void>;
  turnOffAllLighthouses?: () => void | Promise<void>;
  turnOnAllLighthouses?: () => void | Promise<void>;
  onAvatarChange?: (avatarId: string) => void | Promise<void>;
}

export interface OscControlMethodDefinition {
  method: OSCMethod;
  aliases?: string[];
  isVRCAvatarParameter?: boolean;
}

export const OYASUMI_OSC_CONTROL_METHODS: readonly OscControlMethodDefinition[] = [
  {
    method: {
      address: "/OyasumiVR/SleepMode",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Enable or disable OyasumiVR Sleep Mode",
    },
    aliases: ["/Oyasumi/SleepMode"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/Oyasumi/SleepPreparation",
      adType: "Write",
      valueType: "Bool",
      value: null,
      description: "Trigger OyasumiVR Sleep Preparation",
    },
    aliases: ["/OyasumiVR/SleepPreparation"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/Oyasumi/Brightness",
      adType: "ReadWrite",
      valueType: "Float",
      value: "100",
      description: "Set simple display brightness",
    },
    aliases: ["/OyasumiVR/Brightness"],
    isVRCAvatarParameter: false,
  },
  {
    method: {
      address: "/Oyasumi/HardwareBrightness",
      adType: "ReadWrite",
      valueType: "Float",
      value: "100",
      description: "Set hardware display brightness",
    },
    aliases: ["/OyasumiVR/HardwareBrightness"],
    isVRCAvatarParameter: false,
  },
  {
    method: {
      address: "/Oyasumi/SoftwareBrightness",
      adType: "ReadWrite",
      valueType: "Float",
      value: "100",
      description: "Set software overlay brightness",
    },
    aliases: ["/OyasumiVR/SoftwareBrightness"],
    isVRCAvatarParameter: false,
  },
  {
    method: {
      address: "/Oyasumi/ColorTemperature",
      adType: "ReadWrite",
      valueType: "Int",
      value: "6600",
      description: "Set display color temperature in Kelvin",
    },
    aliases: ["/OyasumiVR/ColorTemperature"],
    isVRCAvatarParameter: false,
  },
  {
    method: {
      address: "/Oyasumi/SystemMicMute",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Mute or unmute the system microphone",
    },
    aliases: ["/OyasumiVR/SystemMicMute"],
    isVRCAvatarParameter: false,
  },
  {
    method: {
      address: "/Oyasumi/ShutdownSequence",
      adType: "Write",
      valueType: "Bool",
      value: null,
      description: "Trigger the OyasumiVR shutdown sequence",
    },
    aliases: ["/OyasumiVR/ShutdownSequence"],
    isVRCAvatarParameter: false,
  },
];

const UPSTREAM_EXTRA_OSC_METHODS: readonly OscControlMethodDefinition[] = [
  {
    method: {
      address: "/OyasumiVR/Automation/SleepDetection",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Enable or disable automatic sleep detection",
    },
    aliases: ["/Oyasumi/Automation/SleepDetection"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/OyasumiVR/Automation/AutoAcceptVRCInviteRequests",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Enable or disable auto-accepting VRChat invite requests",
    },
    aliases: ["/Oyasumi/Automation/AutoAcceptVRCInviteRequests"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/OyasumiVR/Automation/VRCPlayerCountStatusAutomation",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Enable or disable player-count VRChat status automation",
    },
    aliases: ["/Oyasumi/Automation/VRCPlayerCountStatusAutomation"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/OyasumiVR/Automation/VRCSleepingAnimations",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Enable or disable VRChat sleeping animations",
    },
    aliases: ["/Oyasumi/Automation/VRCSleepingAnimations"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/OyasumiVR/Command",
      adType: "ReadWrite",
      valueType: "Int",
      value: "0",
      description: "Trigger OyasumiVR actions from a single integer command",
    },
    aliases: ["/Oyasumi/Cmd"],
    isVRCAvatarParameter: true,
  },
  {
    method: {
      address: "/avatar/change",
      adType: "Write",
      valueType: "String",
      value: null,
      description: "VRChat avatar change notification",
    },
    aliases: [],
    isVRCAvatarParameter: false,
  },
  {
    method: {
      address: "/MuteSelf",
      adType: "Write",
      valueType: "Bool",
      value: null,
      description: "VRChat MuteSelf avatar parameter",
    },
    aliases: [],
    isVRCAvatarParameter: true,
  },
];

async function turnOffDevices(deviceClass?: "GenericTracker" | "Controller"): Promise<void> {
  if (deviceClass !== "GenericTracker") await sleep(2000);
  if (!controlActive()) return;
  const devices = openvrDevices().filter((d) =>
    deviceClass ? d.class === deviceClass : d.canPowerOff
  );
  const dispatched = await turnOffOvrDevices(devices);
  logTurnedOffOpenVRDevices(
    dispatched, "OSC_CONTROL", deviceClass ? undefined : { allDevices: devices }
  );
}

async function setLighthouses(on: boolean): Promise<void> {
  const state = on ? "on" : appSettings().lighthousePowerOffState;
  for (const device of lighthouseDevices()) {
    if (on && device.powerState === "on") continue;
    await setLighthousePowerState(device, state);
  }
}

const defaultHandlers = {
  setBrightness: setSimpleBrightness,
  setHardwareBrightness,
  setSoftwareBrightness,
  setColorTemperature: setCct,
  setSystemMicMute: async (muted: boolean) => {
    await setSystemMicMute(muted);
  },
  turnOffAllTrackers: () => turnOffDevices("GenericTracker"),
  turnOffAllControllers: () => turnOffDevices("Controller"),
  turnOffAllDevices: () => turnOffDevices(),
  turnOffAllLighthouses: () => setLighthouses(false),
  turnOnAllLighthouses: () => setLighthouses(true),
};

let handlers: OscControlHandlers = {};
let unsubMessages: (() => void) | null = null;
const controlActive = signal(false);
let syncEffectInstalled = false;

export function registerOscControlHandlers(next: OscControlHandlers): void {
  handlers = { ...handlers, ...next };
}

function readBool(message: OSCMessage): boolean | null {
  const first = message.values[0];
  if (!first) return null;
  if (first.kind === "bool") return (first as OSCBoolValue).value;
  if (first.kind === "int") return (first as OSCIntValue).value !== 0;
  return null;
}

function readNumber(message: OSCMessage): number | null {
  const first = message.values[0];
  if (!first) return null;
  if (first.kind === "float") return (first as OSCFloatValue).value;
  if (first.kind === "int") return (first as OSCIntValue).value;
  return null;
}

function readString(message: OSCMessage): string | null {
  const first = message.values[0];
  if (!first || first.kind !== "string") return null;
  return (first as OSCStringValue).value;
}

const automationParameters = Object.entries({
  SleepDetection: "SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR",
  AutoAcceptVRCInviteRequests: "AUTO_ACCEPT_INVITE_REQUESTS",
  VRCPlayerCountStatusAutomation: "CHANGE_STATUS_BASED_ON_PLAYER_COUNT",
  VRCSleepingAnimations: "SLEEPING_ANIMATIONS",
} as const);

async function syncBoolean(name: string, enabled: boolean): Promise<void> {
  const address = `/OyasumiVR/${name}`;
  await Promise.all([
    setOscMethodValue(address, String(enabled)),
    sendOscBool(address, enabled),
    sendOscBool(`/avatar/parameters${address}`, enabled),
    sendOscBool(`/avatar/parameters/Oyasumi/${name}`, enabled),
  ]);
}

export async function resyncAllVrcOscParameters(): Promise<void> {
  const configs = automationConfigs();
  await Promise.all([
    syncBoolean("SleepMode", sleepMode()),
    ...automationParameters.map(([name, key]) =>
      syncBoolean(`Automation/${name}`, configs[key].enabled)
    ),
    sendOscInt("/OyasumiVR/Command", 0),
    sendOscInt("/avatar/parameters/OyasumiVR/Command", 0),
    sendOscInt("/avatar/parameters/Oyasumi/Cmd", 0),
  ]);
}

let avatarRequest = 0;
let loadingAvatar = false;
let replayTimer: ReturnType<typeof setTimeout> | undefined;
let queryAddress: string | null = null;
let targetAddress: string | null = null;

async function refreshAvatar(avatarId?: string): Promise<void> {
  const request = ++avatarRequest;
  clearTimeout(replayTimer);
  const query = oscVrchatOscQueryAddress();
  loadingAvatar = Boolean(query);
  if (query) currentAvatarContext.set(null);
  const context = query ? await fetchAvatarContext(query) : null;
  if (request !== avatarRequest) return;
  loadingAvatar = false;
  const current = avatarId && context?.id !== avatarId ? null : context;
  updateOscAvatarContext(current);
  if (!query && !avatarId) return;
  await resyncAllVrcOscParameters();
  if (request !== avatarRequest || (current && !automationConfigs().SLEEPING_ANIMATIONS.enabled)) return;
  replayTimer = setTimeout(async () => {
    replayTimer = undefined;
    if (query && !current) {
      const retry = await fetchAvatarContext(query);
      if (request !== avatarRequest) return;
      if (retry && (!avatarId || retry.id === avatarId)) {
        updateOscAvatarContext(retry);
        await resyncAllVrcOscParameters();
      } else if (!avatarId) {
        return;
      }
    }
    if (request === avatarRequest) await retriggerSleepingAnimations();
  }, 3000);
}

export async function handleIncomingOscControlMessage(message: OSCMessage): Promise<boolean> {
  const rawAddress = message.address;
  const normalized = rawAddress.startsWith("/avatar/parameters")
    ? rawAddress.slice("/avatar/parameters".length)
    : rawAddress;

  switch (normalized) {
    case "/Oyasumi/SleepMode":
    case "/OyasumiVR/SleepMode": {
      const enabled = readBool(message);
      if (enabled === null) return false;
      if (enabled === sleepMode()) return true;
      if (enabled) {
        enableSleepMode({ type: "OSC_CONTROL" });
      } else {
        disableSleepMode({ type: "OSC_CONTROL" });
      }
      return true;
    }
    case "/Oyasumi/SleepPreparation":
    case "/OyasumiVR/SleepPreparation": {
      const trigger = readBool(message);
      if (trigger) {
        triggerSleepPreparation();
      }
      return trigger !== null;
    }
    case "/Oyasumi/Brightness":
    case "/OyasumiVR/Brightness": {
      const val = readNumber(message);
      if (val === null) return false;
      await setOscMethodValue("/Oyasumi/Brightness", String(val));
      await handlers.setBrightness?.(val);
      return true;
    }
    case "/Oyasumi/HardwareBrightness":
    case "/OyasumiVR/HardwareBrightness": {
      const val = readNumber(message);
      if (val === null) return false;
      await setOscMethodValue("/Oyasumi/HardwareBrightness", String(val));
      await handlers.setHardwareBrightness?.(val);
      return true;
    }
    case "/Oyasumi/SoftwareBrightness":
    case "/OyasumiVR/SoftwareBrightness": {
      const val = readNumber(message);
      if (val === null) return false;
      await setOscMethodValue("/Oyasumi/SoftwareBrightness", String(val));
      await handlers.setSoftwareBrightness?.(val);
      return true;
    }
    case "/Oyasumi/ColorTemperature":
    case "/OyasumiVR/ColorTemperature": {
      const val = readNumber(message);
      if (val === null) return false;
      await setOscMethodValue("/Oyasumi/ColorTemperature", String(Math.round(val)));
      await handlers.setColorTemperature?.(Math.round(val));
      return true;
    }
    case "/Oyasumi/SystemMicMute":
    case "/OyasumiVR/SystemMicMute": {
      const muted = readBool(message);
      if (muted === null) return false;
      await setOscMethodValue("/Oyasumi/SystemMicMute", String(muted));
      await handlers.setSystemMicMute?.(muted);
      return true;
    }
    case "/Oyasumi/ShutdownSequence":
    case "/OyasumiVR/ShutdownSequence": {
      const trigger = readBool(message);
      if (!handlers.triggerShutdownSequence) return false;
      if (trigger) await handlers.triggerShutdownSequence();
      return trigger !== null;
    }
    case "/OyasumiVR/Automation/SleepDetection":
    case "/Oyasumi/Automation/SleepDetection": {
      const enabled = readBool(message);
      if (enabled === null) return false;
      updateAutomationConfig("SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR", { enabled });
      return true;
    }
    case "/OyasumiVR/Automation/AutoAcceptVRCInviteRequests":
    case "/Oyasumi/Automation/AutoAcceptVRCInviteRequests": {
      const enabled = readBool(message);
      if (enabled === null) return false;
      updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", { enabled });
      return true;
    }
    case "/OyasumiVR/Automation/VRCPlayerCountStatusAutomation":
    case "/Oyasumi/Automation/VRCPlayerCountStatusAutomation": {
      const enabled = readBool(message);
      if (enabled === null) return false;
      updateAutomationConfig("CHANGE_STATUS_BASED_ON_PLAYER_COUNT", { enabled });
      return true;
    }
    case "/OyasumiVR/Automation/VRCSleepingAnimations":
    case "/Oyasumi/Automation/VRCSleepingAnimations": {
      const enabled = readBool(message);
      if (enabled === null) return false;
      updateAutomationConfig("SLEEPING_ANIMATIONS", { enabled });
      return true;
    }
    case "/OyasumiVR/Command":
    case "/Oyasumi/Cmd": {
      if (message.values[0]?.kind !== "int") return false;
      const cmdId = readNumber(message);
      switch (cmdId) {
        case 0:
          return true;
        case 1:
          await setOscMethodValue("/OyasumiVR/Command", "0");
          await resyncAllVrcOscParameters();
          break;
        case 2:
          await handlers.turnOffAllTrackers?.();
          break;
        case 3:
          await handlers.turnOffAllControllers?.();
          break;
        case 4:
          await handlers.turnOffAllDevices?.();
          break;
        case 5:
          await handlers.turnOffAllLighthouses?.();
          break;
        case 6:
          await handlers.turnOnAllLighthouses?.();
          break;
        default:
          return false;
      }
      return true;
    }
    case "/avatar/change": {
      const avatarId = readString(message);
      if (!avatarId) return false;
      await Promise.all([setOscMethodValue("/avatar/change", avatarId), refreshAvatar(avatarId)]);
      await handlers.onAvatarChange?.(avatarId);
      return true;
    }
    default:
      return false;
  }
}

export async function initOscControlService(initialHandlers?: OscControlHandlers): Promise<void> {
  handlers = { ...defaultHandlers, ...handlers, ...initialHandlers };
  if (unsubMessages) return;
  unsubMessages = onOscMessage((message) => {
    void handleIncomingOscControlMessage(message).catch((error) => {
      console.error("[OSC] Control failed:", error);
    });
  });
  const allMethods = [...OYASUMI_OSC_CONTROL_METHODS, ...UPSTREAM_EXTRA_OSC_METHODS];
  await Promise.all(allMethods.map((def) => {
    if (def.method.address === "/Oyasumi/ShutdownSequence" && !handlers.triggerShutdownSequence) {
      return;
    }
    return registerOscMethod(def.method, def);
  }));
  controlActive.set(true);

  if (!syncEffectInstalled) {
    syncEffectInstalled = true;
    effect(() => {
      if (!controlActive()) return;
      const query = oscVrchatOscQueryAddress();
      const target = oscVrchatAddress();
      const queryChanged = query !== queryAddress;
      const targetChanged = target !== targetAddress;
      queryAddress = query;
      targetAddress = target;
      if (queryChanged) void refreshAvatar();
      else if (targetChanged && target && !loadingAvatar) void resyncAllVrcOscParameters();
    });
    let previousSleep: boolean | undefined;
    let previousConfigs: AutomationConfigs | undefined;
    effect(() => {
      if (!controlActive()) {
        previousSleep = undefined;
        previousConfigs = undefined;
        return;
      }
      const sleeping = sleepMode();
      const configs = automationConfigs();
      if (previousConfigs || (!oscVrchatAddress() && !oscVrchatOscQueryAddress())) {
        if (previousSleep !== sleeping) void syncBoolean("SleepMode", sleeping);
        for (const [name, key] of automationParameters) {
          if (previousConfigs?.[key].enabled !== configs[key].enabled) {
            void syncBoolean(`Automation/${name}`, configs[key].enabled);
          }
        }
      }
      previousSleep = sleeping;
      previousConfigs = configs;
    });
  }
}

export function resetOscControlForTest(): void {
  controlActive.set(false);
  ++avatarRequest;
  loadingAvatar = false;
  clearTimeout(replayTimer);
  replayTimer = undefined;
  queryAddress = null;
  targetAddress = null;
  updateOscAvatarContext(null);
  unsubMessages?.();
  unsubMessages = null;
  handlers = {};
}
