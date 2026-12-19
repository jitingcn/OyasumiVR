import { effect, signal, untracked } from "nsh";
import { GlobalShortcut } from "nsh/desktop";
import type { HotkeyId } from "../../models";
import { deepClone, deepEqual } from "../../utils/object-utils";
import {
  appSettings,
  disableSleepMode,
  enableSleepMode,
  logEvent,
  toggleSleepMode,
  triggerSleepPreparation,
  updateAppSettings,
} from "../foundation";
import { logTurnedOffOpenVRDevices, turnOffOvrDevices } from "./device-manager";
import { lighthouseDevices, setLighthousePowerState } from "./lighthouse";
import { openvrDevices } from "./openvr";
import { runShutdownSequence } from "./shutdown-automations";

const VALID_HOTKEY_KEYS = new Set([
  "BACKQUOTE", "`", "BACKSLASH", "\\", "BRACKETLEFT", "[", "BRACKETRIGHT", "]",
  "COMMA", ",", "DIGIT0", "0", "DIGIT1", "1", "DIGIT2", "2", "DIGIT3", "3",
  "DIGIT4", "4", "DIGIT5", "5", "DIGIT6", "6", "DIGIT7", "7", "DIGIT8", "8",
  "DIGIT9", "9", "EQUAL", "=",
  "KEYA", "A", "KEYB", "B", "KEYC", "C", "KEYD", "D", "KEYE", "E", "KEYF", "F",
  "KEYG", "G", "KEYH", "H", "KEYI", "I", "KEYJ", "J", "KEYK", "K", "KEYL", "L",
  "KEYM", "M", "KEYN", "N", "KEYO", "O", "KEYP", "P", "KEYQ", "Q", "KEYR", "R",
  "KEYS", "S", "KEYT", "T", "KEYU", "U", "KEYV", "V", "KEYW", "W", "KEYX", "X",
  "KEYY", "Y", "KEYZ", "Z",
  "MINUS", "-", "PERIOD", ".", "QUOTE", "'", "SEMICOLON", ";", "SLASH", "/",
  "BACKSPACE", "CAPSLOCK", "ENTER", "SPACE", "TAB", "DELETE", "END", "HOME",
  "INSERT", "PAGEDOWN", "PAGEUP", "PRINTSCREEN", "SCROLLLOCK",
  "ARROWDOWN", "DOWN", "ARROWLEFT", "LEFT", "ARROWRIGHT", "RIGHT", "ARROWUP", "UP",
  "NUMLOCK", "NUMPAD0", "NUM0", "NUMPAD1", "NUM1", "NUMPAD2", "NUM2", "NUMPAD3", "NUM3",
  "NUMPAD4", "NUM4", "NUMPAD5", "NUM5", "NUMPAD6", "NUM6", "NUMPAD7", "NUM7",
  "NUMPAD8", "NUM8", "NUMPAD9", "NUM9", "NUMPADADD", "NUMADD", "NUMPADPLUS", "NUMPLUS",
  "NUMPADDECIMAL", "NUMDECIMAL", "NUMPADDIVIDE", "NUMDIVIDE", "NUMPADENTER", "NUMENTER",
  "NUMPADEQUAL", "NUMEQUAL", "NUMPADMULTIPLY", "NUMMULTIPLY", "NUMPADSUBTRACT", "NUMSUBTRACT",
  "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
  "F13", "F14", "F15", "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23", "F24",
  "AUDIOVOLUMEDOWN", "VOLUMEDOWN", "AUDIOVOLUMEUP", "VOLUMEUP", "AUDIOVOLUMEMUTE", "VOLUMEMUTE",
]);

export const registeredHotkeys = signal<Record<string, string[]>>({});
export const hotkeysPaused = signal<boolean>(false);

const hotkeyListeners = new Set<(id: HotkeyId) => void>();
const activeShortcuts = new Map<string, string>();
let lastSyncedSettingsHotkeys: Record<string, string[]> = {};
let operationQueue: Promise<unknown> = Promise.resolve();
let initialized = false;
let effectRegistered = false;
const activeEpoch = signal(0);

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = operationQueue.then(work, work);
  operationQueue = result.catch(() => undefined);
  return result;
}

export function isValidHotkeyKey(key: string): boolean {
  return VALID_HOTKEY_KEYS.has(key.toUpperCase());
}

export function normalizeShortcutForNsh(hotkeyString: string): string {
  return hotkeyString
    .split("+")
    .map((part) => {
      const trimmed = part.trim();
      const upper = trimmed.toUpperCase();
      if (upper === "CONTROL" || upper === "CTRL") return "ctrl";
      if (upper === "COMMANDORCONTROL" || upper === "CMDORCTRL") return "mod";
      if (upper === "SUPER" || upper === "META" || upper === "CMD" || upper === "COMMAND") return "meta";
      if (upper === "ALT" || upper === "OPTION") return "alt";
      if (upper === "SHIFT") return "shift";
      if (upper.startsWith("KEY") && upper.length === 4) return upper.slice(3).toLowerCase();
      if (upper.startsWith("DIGIT") && upper.length === 6) return upper.slice(5);
      if (upper === "ARROWUP") return "up";
      if (upper === "ARROWDOWN") return "down";
      if (upper === "ARROWLEFT") return "left";
      if (upper === "ARROWRIGHT") return "right";
      if (upper === "EQUAL") return "plus";
      if (upper === "MINUS") return "minus";
      return trimmed.toLowerCase();
    })
    .filter(Boolean)
    .join("+");
}

async function safeRegisterShortcut(hotkeyString: string): Promise<boolean> {
  const normalized = normalizeShortcutForNsh(hotkeyString);
  if (!normalized) return false;
  try {
    const ok = await GlobalShortcut.register(normalized, () => {
      void handleHotkeyStringPressed(hotkeyString);
    });
    if (ok) activeShortcuts.set(hotkeyString, normalized);
    return ok;
  } catch {
    return false;
  }
}

function safeUnregisterShortcut(hotkeyString: string): void {
  const normalized = activeShortcuts.get(hotkeyString) ?? normalizeShortcutForNsh(hotkeyString);
  activeShortcuts.delete(hotkeyString);
  if (!normalized) return;
  try {
    GlobalShortcut.unregister(normalized);
  } catch {
    // Headless or unsupported desktop environment.
  }
}

function safeUnregisterAllShortcuts(): void {
  activeShortcuts.clear();
  try {
    GlobalShortcut.unregisterAll();
  } catch {
    // Headless or unsupported desktop environment.
  }
}

async function turnOffControllersByHotkey(): Promise<void> {
  const controllers = openvrDevices().filter((d) => d.class === "Controller");
  if (controllers.length === 0) return;
  const dispatched = await turnOffOvrDevices(controllers);
  logTurnedOffOpenVRDevices(dispatched, "HOTKEY");
}

async function turnOffTrackersByHotkey(): Promise<void> {
  const trackers = openvrDevices().filter((d) => d.class === "GenericTracker");
  if (trackers.length === 0) return;
  const dispatched = await turnOffOvrDevices(trackers);
  logTurnedOffOpenVRDevices(dispatched, "HOTKEY");
}

async function toggleLighthousesByHotkey(): Promise<void> {
  const offState = appSettings().lighthousePowerOffState;
  const devices = lighthouseDevices();
  if (devices.some((d) => d.powerState === "standby" || d.powerState === "sleep")) {
    const toPowerOn = devices.filter((d) => d.powerState !== "on" && d.powerState !== "booting");
    if (toPowerOn.length === 0) return;
    await Promise.all(toPowerOn.map((d) => setLighthousePowerState(d, "on")));
    logEvent({
      type: "lighthouseSetPowerState",
      reason: "HOTKEY",
      state: "on",
      devices: "ALL",
    });
  } else if (
    devices.length > 0 &&
    devices.every((d) => d.powerState === "on" || d.powerState === "unknown")
  ) {
    const toPowerOff = devices.filter((d) => d.powerState !== "standby" && d.powerState !== "sleep");
    if (toPowerOff.length === 0) return;
    await Promise.all(toPowerOff.map((d) => setLighthousePowerState(d, offState)));
    logEvent({
      type: "lighthouseSetPowerState",
      reason: "HOTKEY",
      state: offState,
      devices: "ALL",
    });
  }
}

async function turnOnLighthousesByHotkey(): Promise<void> {
  const targets = lighthouseDevices().filter(
    (d) => d.powerState !== "on" && d.powerState !== "booting"
  );
  if (targets.length === 0) return;
  await Promise.all(targets.map((d) => setLighthousePowerState(d, "on")));
  logEvent({
    type: "lighthouseSetPowerState",
    reason: "HOTKEY",
    state: "on",
    devices: "ALL",
  });
}

async function turnOffLighthousesByHotkey(): Promise<void> {
  const offState = appSettings().lighthousePowerOffState;
  const targets = lighthouseDevices().filter(
    (d) => d.powerState !== "sleep" && d.powerState !== "standby"
  );
  if (targets.length === 0) return;
  await Promise.all(targets.map((d) => setLighthousePowerState(d, offState)));
  logEvent({
    type: "lighthouseSetPowerState",
    reason: "HOTKEY",
    state: offState,
    devices: "ALL",
  });
}

export async function triggerHotkeyAction(hotkeyId: HotkeyId): Promise<void> {
  for (const listener of Array.from(hotkeyListeners)) {
    try {
      listener(hotkeyId);
    } catch (err) {
      console.error(`[Hotkeys] listener for ${hotkeyId} failed:`, err);
    }
  }

  switch (hotkeyId) {
    case "HOTKEY_TOGGLE_SLEEP_MODE":
      toggleSleepMode({ type: "HOTKEY" });
      break;
    case "HOTKEY_ENABLE_SLEEP_MODE":
      enableSleepMode({ type: "HOTKEY" });
      break;
    case "HOTKEY_DISABLE_SLEEP_MODE":
      disableSleepMode({ type: "HOTKEY" });
      break;
    case "HOTKEY_RUN_SLEEP_PREPARATION":
      triggerSleepPreparation();
      break;
    case "HOTKEY_RUN_SHUTDOWN_SEQUENCE":
      await runShutdownSequence("HOTKEY");
      break;
    case "HOTKEY_TURN_OFF_CONTROLLER_DEVICES":
      await turnOffControllersByHotkey();
      break;
    case "HOTKEY_TURN_OFF_TRACKER_DEVICES":
      await turnOffTrackersByHotkey();
      break;
    case "HOTKEY_TOGGLE_LIGHTHOUSE_DEVICES":
      await toggleLighthousesByHotkey();
      break;
    case "HOTKEY_TURN_ON_LIGHTHOUSE_DEVICES":
      await turnOnLighthousesByHotkey();
      break;
    case "HOTKEY_TURN_OFF_LIGHTHOUSE_DEVICES":
      await turnOffLighthousesByHotkey();
      break;
  }
}

async function handleHotkeyStringPressed(hotkeyString: string): Promise<void> {
  if (hotkeysPaused()) return;
  const ids = registeredHotkeys()[hotkeyString] ?? [];
  for (const id of ids) {
    await triggerHotkeyAction(id as HotkeyId);
  }
}

export function onHotkeyPressed(listener: (id: HotkeyId) => void): () => void {
  hotkeyListeners.add(listener);
  return () => {
    hotkeyListeners.delete(listener);
  };
}

export function getHotkeyStringForId(hotkeyId: HotkeyId): string | undefined {
  for (const [hotkeyString, ids] of Object.entries(appSettings().hotkeys)) {
    if (ids.includes(hotkeyId)) return hotkeyString;
  }
  return undefined;
}

export function syncRegisteredHotkeys(source?: Record<string, string[]>): Promise<void> {
  return enqueue(async () => {
    const nextMap = deepClone(source ?? appSettings().hotkeys);
    lastSyncedSettingsHotkeys = deepClone(nextMap);
    safeUnregisterAllShortcuts();
    registeredHotkeys.set(nextMap);
    if (hotkeysPaused()) return;
    for (const hotkeyString of Object.keys(nextMap)) {
      await safeRegisterShortcut(hotkeyString);
    }
  });
}

export function registerHotkey(
  hotkeyId: HotkeyId,
  hotkeyString: string,
  save = true
): Promise<boolean> {
  return enqueue(async () => {
    const normalized = normalizeShortcutForNsh(hotkeyString);
    if (!normalized) return false;
    const current = deepClone(registeredHotkeys());
    const binding = Object.keys(current).find((key) => normalizeShortcutForNsh(key) === normalized) ?? hotkeyString;
    if (!activeShortcuts.has(binding) && !(await safeRegisterShortcut(binding))) return false;
    for (const [existingShortcut, ids] of Object.entries(current)) {
      if (existingShortcut === binding || !ids.includes(hotkeyId)) continue;
      const filtered = ids.filter((id) => id !== hotkeyId);
      if (filtered.length === 0) {
        delete current[existingShortcut];
        if (activeShortcuts.has(existingShortcut)) safeUnregisterShortcut(existingShortcut);
      } else {
        current[existingShortcut] = filtered;
      }
    }

    current[binding] = Array.from(new Set([...(current[binding] ?? []), hotkeyId]));
    registeredHotkeys.set(current);

    if (save) {
      lastSyncedSettingsHotkeys = deepClone(current);
      updateAppSettings({ hotkeys: current });
    }
    return true;
  });
}

export function unregisterHotkey(hotkeyId: HotkeyId, save = true): Promise<void> {
  return enqueue(async () => {
    const current = deepClone(registeredHotkeys());
    let modified = false;
    for (const [shortcut, ids] of Object.entries(current)) {
      if (!ids.includes(hotkeyId)) continue;
      modified = true;
      const filtered = ids.filter((id) => id !== hotkeyId);
      if (filtered.length === 0) {
        delete current[shortcut];
        if (activeShortcuts.has(shortcut)) safeUnregisterShortcut(shortcut);
      } else {
        current[shortcut] = filtered;
      }
    }
    if (!modified) return;
    registeredHotkeys.set(current);
    if (save) {
      lastSyncedSettingsHotkeys = deepClone(current);
      updateAppSettings({ hotkeys: current });
    }
  });
}

export function pauseHotkeys(): Promise<void> {
  return enqueue(async () => {
    if (hotkeysPaused()) return;
    hotkeysPaused.set(true);
    safeUnregisterAllShortcuts();
  });
}

export function resumeHotkeys(): Promise<void> {
  return enqueue(async () => {
    if (!hotkeysPaused()) return;
    hotkeysPaused.set(false);
    for (const hotkeyString of Object.keys(registeredHotkeys())) {
      if (!activeShortcuts.has(hotkeyString)) await safeRegisterShortcut(hotkeyString);
    }
  });
}

function ensureSettingsSyncEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const settingsHotkeys = appSettings().hotkeys;
    if (!deepEqual(settingsHotkeys, lastSyncedSettingsHotkeys)) {
      untracked(() => {
        void syncRegisteredHotkeys(settingsHotkeys);
      });
    }
  });
}

export async function initHotkeysService(): Promise<void> {
  if (initialized) return;
  initialized = true;
  ensureSettingsSyncEffect();
  await syncRegisteredHotkeys(appSettings().hotkeys);
  activeEpoch.update((n) => n + 1);
}

export function resetHotkeysForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  safeUnregisterAllShortcuts();
  hotkeyListeners.clear();
  lastSyncedSettingsHotkeys = {};
  operationQueue = Promise.resolve();
  hotkeysPaused.set(false);
  registeredHotkeys.set({});
}
