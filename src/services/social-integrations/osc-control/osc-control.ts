import { effect, signal } from "nsh";
import type { OSCMethod } from "../../../models/core-bindings";
import type {
  OSCBoolValue,
  OSCFloatValue,
  OSCIntValue,
  OSCMessage,
  OSCStringValue,
} from "../../../models/osc-message";
import {
  automationConfigs,
  disableSleepMode,
  enableSleepMode,
  sleepMode,
  triggerSleepPreparation,
  updateAutomationConfig,
} from "../../foundation";
import {
  onOscMessage,
  registerOscMethod,
  sendOscBool,
  setOscMethodValue,
} from "../osc";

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
      address: "/Oyasumi/SleepMode",
      adType: "ReadWrite",
      valueType: "Bool",
      value: "false",
      description: "Enable or disable OyasumiVR Sleep Mode",
    },
    aliases: ["/OyasumiVR/SleepMode"],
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

export async function resyncAllVrcOscParameters(): Promise<void> {
  const configs = automationConfigs();
  await Promise.all([
    sendOscBool("/avatar/parameters/Oyasumi/SleepMode", sleepMode()),
    sendOscBool(
      "/avatar/parameters/OyasumiVR/Automation/SleepDetection",
      configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled
    ),
    sendOscBool(
      "/avatar/parameters/OyasumiVR/Automation/AutoAcceptVRCInviteRequests",
      configs.AUTO_ACCEPT_INVITE_REQUESTS.enabled
    ),
    sendOscBool(
      "/avatar/parameters/OyasumiVR/Automation/VRCPlayerCountStatusAutomation",
      configs.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled
    ),
    sendOscBool(
      "/avatar/parameters/OyasumiVR/Automation/VRCSleepingAnimations",
      configs.SLEEPING_ANIMATIONS.enabled
    ),
  ]);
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
      await setOscMethodValue("/Oyasumi/SleepMode", String(enabled));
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
      if (trigger) {
        await handlers.triggerShutdownSequence?.();
      }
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
      const cmdId = readNumber(message);
      if (cmdId === null) return false;
      switch (Math.trunc(cmdId)) {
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
      }
      return true;
    }
    case "/avatar/change": {
      const avatarId = readString(message);
      if (avatarId) {
        await handlers.onAvatarChange?.(avatarId);
      }
      return avatarId !== null;
    }
    default:
      return false;
  }
}

export async function initOscControlService(initialHandlers?: OscControlHandlers): Promise<void> {
  if (initialHandlers) {
    registerOscControlHandlers(initialHandlers);
  }
  controlActive.set(true);

  if (!unsubMessages) {
    unsubMessages = onOscMessage((message) => {
      void handleIncomingOscControlMessage(message);
    });
  }

  const allMethods = [...OYASUMI_OSC_CONTROL_METHODS, ...UPSTREAM_EXTRA_OSC_METHODS];
  for (const def of allMethods) {
    await registerOscMethod(def.method, {
      aliases: def.aliases,
      isVRCAvatarParameter: def.isVRCAvatarParameter,
    });
  }

  if (!syncEffectInstalled) {
    syncEffectInstalled = true;
    effect(() => {
      if (!controlActive()) return;
      const sleeping = sleepMode();
      void setOscMethodValue("/Oyasumi/SleepMode", String(sleeping));
    });
  }
}

export function resetOscControlForTest(): void {
  controlActive.set(false);
  unsubMessages?.();
  unsubMessages = null;
  handlers = {};
}
