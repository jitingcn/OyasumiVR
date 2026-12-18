import { signal } from "nsh";
import {
  checkForUpdate as nshCheckForUpdate,
  downloadUpdate as nshDownloadUpdate,
  installAndRestart as nshInstallAndRestart,
  installOnQuit as nshInstallOnQuit,
  type AppUpdate,
  type DownloadUpdateOptions,
  type UpdateCheckOptions,
  type UpdateProgress,
} from "nsh/updater";
import { runtimeInfo, showToast } from "../foundation";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "upToDate"
  | "downloading"
  | "ready"
  | "installing"
  | "error"
  | "disabled";

export const updateStatus = signal<UpdateStatus>("idle");
export const availableUpdate = signal<AppUpdate | null>(null);
export const updateProgress = signal<UpdateProgress | null>(null);
export const updateError = signal<string | null>(null);

let checkedOnce = false;
let pendingInstall: Promise<void> | null = null;
let retryInterval: ReturnType<typeof setInterval> | null = null;
let weeklyInterval: ReturnType<typeof setInterval> | null = null;
let initialized = false;

export function isUpdaterSupportedFlavour(): boolean {
  const flavour = runtimeInfo().flavour;
  return flavour !== "Steam" && flavour !== "Dev";
}

export async function checkForAppUpdate(options?: {
  checkOptions?: UpdateCheckOptions;
  reportFailure?: boolean;
}): Promise<AppUpdate | null> {
  if (!isUpdaterSupportedFlavour()) {
    updateStatus.set("disabled");
    availableUpdate.set(null);
    checkedOnce = true;
    return null;
  }

  updateStatus.set("checking");
  updateError.set(null);
  try {
    const found = await nshCheckForUpdate(options?.checkOptions ?? null);
    checkedOnce = true;
    availableUpdate.set(found);
    updateStatus.set(found ? "available" : "upToDate");
    return found;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateError.set(message);
    updateStatus.set("error");
    if (options?.reportFailure) {
      showToast("Update check failed", {
        description: message,
        tone: "destructive",
        timeout: 6000,
      });
    }
    return null;
  }
}

export async function downloadAppUpdate(
  options?: DownloadUpdateOptions
): Promise<boolean> {
  if (!isUpdaterSupportedFlavour() || !availableUpdate()) return false;
  updateStatus.set("downloading");
  updateError.set(null);
  updateProgress.set({ received: 0, total: null });
  try {
    await nshDownloadUpdate(
      (progress) => {
        updateProgress.set(progress);
      },
      options ?? null
    );
    updateStatus.set("ready");
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateError.set(message);
    updateStatus.set("error");
    return false;
  }
}

export async function installAppUpdate(options?: { onQuit?: boolean }): Promise<boolean> {
  if (!isUpdaterSupportedFlavour() || !availableUpdate()) return false;
  updateStatus.set("installing");
  updateError.set(null);
  try {
    if (options?.onQuit) {
      await nshInstallOnQuit();
      updateStatus.set("ready");
    } else {
      await nshInstallAndRestart();
    }
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateError.set(message);
    updateStatus.set("error");
    showToast("Update installation failed", {
      description: message,
      tone: "destructive",
      timeout: 6000,
    });
    return false;
  }
}

export function downloadAndInstallAppUpdate(options?: {
  onQuit?: boolean;
  downloadOptions?: DownloadUpdateOptions;
}): Promise<void> {
  if (pendingInstall) return pendingInstall;
  pendingInstall = (async () => {
    const downloaded = await downloadAppUpdate(options?.downloadOptions);
    if (!downloaded) return;
    await installAppUpdate({ onQuit: options?.onQuit });
  })().finally(() => {
    pendingInstall = null;
  });
  return pendingInstall;
}

export async function initUpdaterService(options?: {
  autoCheck?: boolean;
  schedule?: boolean;
}): Promise<void> {
  if (initialized) return;
  initialized = true;

  if (!isUpdaterSupportedFlavour()) {
    updateStatus.set("disabled");
    return;
  }

  if (options?.schedule !== false) {
    weeklyInterval = setInterval(() => {
      void checkForAppUpdate();
    }, 1000 * 3600 * 24 * 7);
    retryInterval = setInterval(() => {
      if (!checkedOnce) {
        void checkForAppUpdate();
      }
    }, 1000 * 60 * 10);
  }

  if (options?.autoCheck !== false) {
    await checkForAppUpdate();
  }
}

export function resetUpdaterForTest(): void {
  initialized = false;
  checkedOnce = false;
  pendingInstall = null;
  if (retryInterval !== null) {
    clearInterval(retryInterval);
    retryInterval = null;
  }
  if (weeklyInterval !== null) {
    clearInterval(weeklyInterval);
    weeklyInterval = null;
  }
  updateStatus.set("idle");
  availableUpdate.set(null);
  updateProgress.set(null);
  updateError.set(null);
}
