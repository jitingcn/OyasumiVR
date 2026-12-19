import { effect, signal, untracked } from "nsh";
import { Application, Tray, Window, type MenuItem, type TrayOptions } from "nsh/desktop";
import { currentLocale, t } from "../../i18n";
import {
  appSettings,
  flushPendingStores,
  runtimeInfo,
  showToast,
  sleepMode,
  sleepPreparationAvailable,
  sleepPreparationTimedOut,
  toggleSleepMode,
  triggerSleepPreparation,
} from "../foundation";

export const mainWindowOpen = signal(false);
export const lastTrayOptions = signal<TrayOptions | null>(null);

const quitListeners = new Set<() => void | Promise<void>>();
let quitInFlight: Promise<void> | null = null;
let initialized = false;
let effectRegistered = false;
const activeEpoch = signal(0);

export function onQuitRequested(listener: () => void | Promise<void>): () => void {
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

async function finishSession(restart: boolean): Promise<void> {
  try {
    await flushPendingStores();
    await Promise.all(Array.from(quitListeners, (listener) => listener()));
    await flushPendingStores();
    if (restart) Application.restart();
    else Application.quit();
  } catch (error) {
    Application.cancelQuitRequest();
    showMainWindow();
    showToast(t("toasts.exitFailed"), { tone: "destructive", timeout: 8000 });
    console.error("[SystemTray] Could not finish session:", error);
    throw error;
  } finally {
    quitInFlight = null;
  }
}

export function requestQuit(): void {
  quitInFlight ??= finishSession(false).catch(() => {});
}

export function requestRestart(): Promise<void> {
  return (quitInFlight ??= finishSession(true));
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

function ensureTrayEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    void sleepMode();
    void sleepPreparationAvailable();
    void sleepPreparationTimedOut();
    void mainWindowOpen();
    void currentLocale();

    untracked(() => {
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

  if (!appSettings().startInSystemTray) mainWindowOpen.set(true);

  applyTrayOptions(buildTrayOptions());
  activeEpoch.update((n) => n + 1);
}

export function resetSystemTrayForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  quitListeners.clear();
  quitInFlight = null;
  mainWindowOpen.set(false);
  applyTrayOptions(null);
}
