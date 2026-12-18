import { effect, signal, untracked } from "nsh";
import { Application, Tray, Window, type MenuItem, type TrayOptions } from "nsh/desktop";
import { currentLocale, t } from "../../i18n";
import {
  appSettings,
  runtimeInfo,
  sleepMode,
  sleepPreparationAvailable,
  sleepPreparationTimedOut,
  toggleSleepMode,
  triggerSleepPreparation,
} from "../foundation";

export const mainWindowOpen = signal<boolean>(true);
export const lastTrayOptions = signal<TrayOptions | null>(null);

const quitListeners = new Set<() => void>();
let initialized = false;
let effectRegistered = false;
let lastQuitMode: "explicit" | "lastWindowClosed" | null = null;
const activeEpoch = signal(0);

export function onQuitRequested(listener: () => void): () => void {
  quitListeners.add(listener);
  return () => {
    quitListeners.delete(listener);
  };
}

export function showMainWindow(): void {
  mainWindowOpen.set(true);
  try {
    const win = Window.get("main");
    if (win) {
      win.show();
      win.focus();
    }
  } catch {
    // Headless or off-desktop runtime.
  }
}

export function hideMainWindow(): void {
  mainWindowOpen.set(false);
  try {
    Window.get("main")?.hide();
  } catch {
    // Headless or off-desktop runtime.
  }
}

export function requestQuit(): void {
  for (const listener of Array.from(quitListeners)) {
    try {
      listener();
    } catch (err) {
      console.error("[SystemTray] quit listener failed:", err);
    }
  }
  try {
    Application.quit();
  } catch {
    // Headless test runtime does not have a desktop application loop.
  }
}

function safeTranslate(key: string, fallback: string): string {
  const translated = t(key);
  return translated && translated !== key ? translated : fallback;
}

export function buildTrayOptions(): TrayOptions {
  const info = runtimeInfo();
  const asleep = sleepMode();
  const prepEnabled = sleepPreparationAvailable() && !sleepPreparationTimedOut();
  const windowVisible = mainWindowOpen();

  const menu: MenuItem[] = [
    {
      label: `OyasumiVR v${info.version}`,
      disabled: true,
    },
    { type: "separator" },
    {
      label: safeTranslate("systemTray.sleepMode", "Sleep Mode"),
      checked: asleep,
      onSelect: () => {
        toggleSleepMode({ type: "MANUAL" });
      },
    },
    {
      label: safeTranslate("systemTray.prepareForSleep", "Prepare for Sleep"),
      disabled: !prepEnabled,
      onSelect: () => {
        triggerSleepPreparation();
      },
    },
    { type: "separator" },
    {
      label: windowVisible
        ? safeTranslate("systemTray.hideWindow", "Hide Window")
        : safeTranslate("systemTray.showWindow", "Show Window"),
      onSelect: () => {
        if (mainWindowOpen()) hideMainWindow();
        else showMainWindow();
      },
    },
    {
      label: safeTranslate("systemTray.quit", "Quit"),
      onSelect: () => {
        requestQuit();
      },
    },
  ];

  return {
    tooltip: asleep ? "OyasumiVR (Sleep Mode Active)" : "OyasumiVR",
    menu,
    onClick: () => {
      showMainWindow();
    },
  };
}

function applyTrayOptions(options: TrayOptions | null): void {
  lastTrayOptions.set(options);
  try {
    Tray.set(options);
  } catch {
    // Gracefully degrade when running headless or off desktop.
  }
}

function syncQuitMode(exitInSystemTray: boolean): void {
  const mode = exitInSystemTray ? "explicit" : "lastWindowClosed";
  if (lastQuitMode === mode) return;
  lastQuitMode = mode;
  try {
    Application.setQuitMode(mode);
  } catch {
    // Ignore outside standalone desktop runtime.
  }
}

function ensureTrayEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    // Track reactive inputs that determine tray menu labels, checked state, and quit mode.
    void sleepMode();
    void sleepPreparationAvailable();
    void sleepPreparationTimedOut();
    void mainWindowOpen();
    void currentLocale();
    const exitToTray = appSettings().exitInSystemTray;

    untracked(() => {
      syncQuitMode(exitToTray);
      const options = buildTrayOptions();
      queueMicrotask(() => {
        if (activeEpoch() === 0) return;
        applyTrayOptions(options);
      });
    });
  });
}

export function initSystemTrayService(): void {
  if (initialized) return;
  initialized = true;
  ensureTrayEffect();

  if (appSettings().startInSystemTray) {
    hideMainWindow();
  } else {
    mainWindowOpen.set(true);
  }

  syncQuitMode(appSettings().exitInSystemTray);
  applyTrayOptions(buildTrayOptions());
  activeEpoch.update((n) => n + 1);
}

export function resetSystemTrayForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  lastQuitMode = null;
  quitListeners.clear();
  mainWindowOpen.set(true);
  applyTrayOptions(null);
}
