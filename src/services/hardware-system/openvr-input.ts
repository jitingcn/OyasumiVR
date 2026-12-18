import { signal } from "nsh";
import {
  fromCoreDevice,
  OVRInputEventAction,
  OVRInputEventActionSet,
  type BindingOriginData,
  type CoreOVRDevice,
  type OVRDevice,
  type OVRInputEvent,
} from "../../models";
import type { OverlayControllerRole } from "../../contracts/overlay-state";
import {
  appSettings,
  disableSleepMode,
  enableSleepMode,
  invokeCore,
  onCoreEvent,
  toggleSleepMode,
  triggerSleepPreparation,
} from "../foundation";
import { vrchatProcessActive } from "../social-integrations/vrchat-api/vrchat";
import {
  getBindingOrigins,
  launchBindingConfiguration,
  onOpenvrStatusChange,
  openvrStatus,
} from "./openvr";

export type OpenvrBoundCommand =
  | "TOGGLE_SLEEP_MODE"
  | "ENABLE_SLEEP_MODE"
  | "DISABLE_SLEEP_MODE"
  | "RUN_SLEEP_PREPARATION"
  | "OPEN_OVERLAY"
  | "TOGGLE_SYSTEM_MIC_MUTE";

export interface ControllerChordEvent {
  actions: string[];
  command?: OpenvrBoundCommand;
  device: OVRDevice | null;
  timestamp: number;
}

export type OpenvrInputState = Record<OVRInputEventAction, OVRDevice[]>;

function emptyInputState(): OpenvrInputState {
  return {
    [OVRInputEventAction.OpenOverlay]: [],
    [OVRInputEventAction.MuteMicrophone]: [],
    [OVRInputEventAction.IndicatePresence]: [],
    [OVRInputEventAction.OverlayInteract]: [],
  };
}

const DEFAULT_ACTION_BINDINGS: Record<string, OpenvrBoundCommand> = {
  [OVRInputEventAction.OpenOverlay]: "OPEN_OVERLAY",
  [OVRInputEventAction.MuteMicrophone]: "TOGGLE_SYSTEM_MIC_MUTE",
  TOGGLE_SLEEP_MODE: "TOGGLE_SLEEP_MODE",
  ENABLE_SLEEP_MODE: "ENABLE_SLEEP_MODE",
  DISABLE_SLEEP_MODE: "DISABLE_SLEEP_MODE",
  RUN_SLEEP_PREPARATION: "RUN_SLEEP_PREPARATION",
  OPEN_OVERLAY: "OPEN_OVERLAY",
  TOGGLE_SYSTEM_MIC_MUTE: "TOGGLE_SYSTEM_MIC_MUTE",
};

export const openvrInputState = signal<OpenvrInputState>(emptyInputState());
export const openvrActionBindings = signal<Record<string, OpenvrBoundCommand>>({
  ...DEFAULT_ACTION_BINDINGS,
});

type ActionHandler = (event: {
  action: string;
  pressed: boolean;
  device: OVRDevice | null;
}) => void | Promise<void>;

const actionHandlers = new Map<OpenvrBoundCommand, Set<ActionHandler>>();
const inputEventListeners = new Set<(event: OVRInputEvent) => void>();
const inputStateListeners = new Set<(next: OpenvrInputState, prev: OpenvrInputState) => void>();
const chordListeners = new Set<(chord: ControllerChordEvent) => void>();

const activeActions = new Set<string>();
let unsubscribers: Array<() => void> = [];
let initialized = false;

function isKnownInputAction(action: string): action is OVRInputEventAction {
  return (
    action === OVRInputEventAction.OpenOverlay ||
    action === OVRInputEventAction.MuteMicrophone ||
    action === OVRInputEventAction.IndicatePresence ||
    action === OVRInputEventAction.OverlayInteract
  );
}

function controllerRoleForDevice(device: OVRDevice | null): OverlayControllerRole {
  return device?.role === "LeftHand" ? "left" : "right";
}

async function dispatchBoundCommand(
  command: OpenvrBoundCommand,
  action: string,
  pressed: boolean,
  device: OVRDevice | null
): Promise<void> {
  const custom = actionHandlers.get(command);
  if (custom && custom.size > 0) {
    for (const handler of Array.from(custom)) {
      try {
        await handler({ action, pressed, device });
      } catch (err) {
        console.error(`[OpenVRInput] handler for ${command} failed:`, err);
      }
    }
    if (command === "TOGGLE_SYSTEM_MIC_MUTE") {
      return;
    }
  }

  if (!pressed) return;

  switch (command) {
    case "TOGGLE_SLEEP_MODE":
      toggleSleepMode({ type: "HOTKEY" });
      break;
    case "ENABLE_SLEEP_MODE":
      enableSleepMode({ type: "HOTKEY" });
      break;
    case "DISABLE_SLEEP_MODE":
      disableSleepMode({ type: "HOTKEY" });
      break;
    case "RUN_SLEEP_PREPARATION":
      triggerSleepPreparation();
      break;
    case "OPEN_OVERLAY": {
      const settings = appSettings();
      if (!settings.overlayMenuEnabled) break;
      if (settings.overlayMenuOnlyOpenWhenVRChatIsRunning && !vrchatProcessActive()) break;
      await invokeCore("overlay_toggle_menu", {
        controllerRole: controllerRoleForDevice(device),
      }).catch((err) => {
        console.warn("[OpenVRInput] overlay_toggle_menu failed:", err);
      });
      break;
    }
    case "TOGGLE_SYSTEM_MIC_MUTE":
      // Handled by registered system-mic-mute listener when active.
      break;
  }
}

function emitChordIfMatched(device: OVRDevice | null, command?: OpenvrBoundCommand): void {
  if (activeActions.size < 2 && !command) return;
  const chord: ControllerChordEvent = {
    actions: Array.from(activeActions).sort(),
    command,
    device,
    timestamp: Date.now(),
  };
  for (const listener of Array.from(chordListeners)) {
    try {
      listener(chord);
    } catch (err) {
      console.error("[OpenVRInput] chord listener failed:", err);
    }
  }
}

function normalizeInputPayload(raw: unknown): {
  action: string;
  pressed: boolean;
  timeAgo: number;
  device: OVRDevice | null;
} | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as {
    action?: unknown;
    pressed?: unknown;
    timeAgo?: unknown;
    device?: CoreOVRDevice | null;
  };
  if (typeof obj.action !== "string" || typeof obj.pressed !== "boolean") return null;
  return {
    action: obj.action,
    pressed: obj.pressed,
    timeAgo: typeof obj.timeAgo === "number" ? obj.timeAgo : 0,
    device: obj.device ? fromCoreDevice(obj.device) : null,
  };
}

function handleRawInputEvent(raw: unknown): void {
  const parsed = normalizeInputPayload(raw);
  if (!parsed) return;
  if (openvrStatus() !== "INITIALIZED") return;

  const { action, pressed, timeAgo, device } = parsed;

  if (pressed) {
    activeActions.add(action);
  } else {
    activeActions.delete(action);
  }

  if (isKnownInputAction(action)) {
    if (device) {
      const prev = openvrInputState();
      const prevDevices = prev[action];
      let nextDevices = prevDevices;
      const existsIndex = prevDevices.findIndex((d) => d.index === device.index);
      if (pressed && existsIndex === -1) {
        nextDevices = [...prevDevices, device];
      } else if (!pressed && existsIndex !== -1) {
        nextDevices = prevDevices.filter((d) => d.index !== device.index);
      }
      if (nextDevices !== prevDevices) {
        const next: OpenvrInputState = { ...prev, [action]: nextDevices };
        openvrInputState.set(next);
        for (const listener of Array.from(inputStateListeners)) {
          try {
            listener(next, prev);
          } catch (err) {
            console.error("[OpenVRInput] state listener failed:", err);
          }
        }
      }
    }

    const typedEvent: OVRInputEvent = { action, pressed, timeAgo, device };
    for (const listener of Array.from(inputEventListeners)) {
      try {
        listener(typedEvent);
      } catch (err) {
        console.error("[OpenVRInput] input event listener failed:", err);
      }
    }
  }

  const boundCommand = openvrActionBindings()[action];
  if (pressed && (activeActions.size >= 2 || boundCommand)) {
    emitChordIfMatched(device, boundCommand);
  }
  if (boundCommand) {
    void dispatchBoundCommand(boundCommand, action, pressed, device);
  }
}

export function setOpenvrActionBindings(
  bindings: Record<string, OpenvrBoundCommand>
): void {
  openvrActionBindings.set({ ...DEFAULT_ACTION_BINDINGS, ...bindings });
}

export function registerOpenvrActionHandler(
  command: OpenvrBoundCommand,
  handler: ActionHandler
): () => void {
  let set = actionHandlers.get(command);
  if (!set) {
    set = new Set();
    actionHandlers.set(command, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}

export function onOpenvrInputEvent(listener: (event: OVRInputEvent) => void): () => void {
  inputEventListeners.add(listener);
  return () => {
    inputEventListeners.delete(listener);
  };
}

export function onOpenvrInputStateChange(
  listener: (next: OpenvrInputState, prev: OpenvrInputState) => void
): () => void {
  inputStateListeners.add(listener);
  return () => {
    inputStateListeners.delete(listener);
  };
}

export function onControllerChord(listener: (chord: ControllerChordEvent) => void): () => void {
  chordListeners.add(listener);
  return () => {
    chordListeners.delete(listener);
  };
}

export async function openSteamVRBindingConfiguration(showOnDesktop = true): Promise<void> {
  await launchBindingConfiguration(showOnDesktop);
}

export async function getOpenvrActionBindings(
  actionSet: OVRInputEventActionSet,
  action: OVRInputEventAction
): Promise<BindingOriginData[]> {
  if (openvrStatus() !== "INITIALIZED") return [];
  const origins = await getBindingOrigins(actionSet, action);
  return origins.filter((b) => Boolean(b.slotName && b.slotName.trim() && b.slotName !== "null"));
}

export function initOpenvrInputService(): void {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onOpenvrStatusChange((status) => {
      if (status === "INITIALIZED") return;
      activeActions.clear();
      const prev = openvrInputState();
      if (Object.values(prev).some((list) => list.length > 0)) {
        const cleared = emptyInputState();
        openvrInputState.set(cleared);
        for (const listener of Array.from(inputStateListeners)) {
          try {
            listener(cleared, prev);
          } catch (err) {
            console.error("[OpenVRInput] state reset listener failed:", err);
          }
        }
      }
    }),
    onCoreEvent("open-vr-input-event", handleRawInputEvent),
    onCoreEvent("openvr_input_event", handleRawInputEvent),
    onCoreEvent("OPENVR_INPUT_EVENT", handleRawInputEvent),
  ];
}

export function resetOpenvrInputForTest(): void {
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  activeActions.clear();
  actionHandlers.clear();
  inputEventListeners.clear();
  inputStateListeners.clear();
  chordListeners.clear();
  openvrInputState.set(emptyInputState());
  openvrActionBindings.set({ ...DEFAULT_ACTION_BINDINGS });
}
