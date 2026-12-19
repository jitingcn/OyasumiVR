import { openUrl, signal } from "nsh";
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
import { t } from "../../i18n";
import { flushPendingStores, runtimeInfo, showToast } from "../foundation";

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

export const updatePromptVersion = signal<string | null>(null);
let pendingInstall: Promise<void> | null = null;
let retryInterval: ReturnType<typeof setInterval> | null = null;
let weeklyInterval: ReturnType<typeof setInterval> | null = null;
let initialized = false;

export function isUpdaterSupportedFlavour(): boolean {
  return runtimeInfo().flavour === "Standalone";
}

export async function checkForAppUpdate(options?: {
  checkOptions?: UpdateCheckOptions;
  reportFailure?: boolean;
}): Promise<AppUpdate | null> {
  if (!isUpdaterSupportedFlavour()) {
    updateStatus.set("disabled");
    availableUpdate.set(null);
    return null;
  }
  if (pendingInstall || ["checking", "downloading", "installing", "ready"].includes(updateStatus())) {
    return availableUpdate();
  }

  updateStatus.set("checking");
  updateError.set(null);
  try {
    const found = await nshCheckForUpdate(options?.checkOptions ?? null);
    if (retryInterval !== null) {
      clearInterval(retryInterval);
      retryInterval = null;
    }
    availableUpdate.set(found);
    if (!options?.reportFailure && found?.version !== updatePromptVersion()) {
      updatePromptVersion.set(found?.version ?? null);
    }
    updateStatus.set(found ? "available" : "upToDate");
    return found;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    updateError.set(message);
    updateStatus.set("error");
    if (options?.reportFailure) {
      showToast(t("toasts.update.checkFailed.title"), {
        description: message,
        tone: "destructive",
        timeout: 6000,
      });
    }
    return null;
  }
}

function installationFailed(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  updateError.set(message);
  updateStatus.set("error");
  showToast(t("toasts.update.installFailed.title"), {
    description: message,
    tone: "destructive",
    timeout: 6000,
  });
}

export async function downloadAppUpdate(
  options?: DownloadUpdateOptions
): Promise<boolean> {
  if (!isUpdaterSupportedFlavour() || !availableUpdate()?.canInstall || updateStatus() !== "available") {
    return false;
  }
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
    installationFailed(err);
    return false;
  }
}

export async function installAppUpdate(options?: { onQuit?: boolean }): Promise<boolean> {
  if (!isUpdaterSupportedFlavour() || !availableUpdate()?.canInstall || updateStatus() !== "ready") {
    return false;
  }
  updateStatus.set("installing");
  updateError.set(null);
  try {
    await flushPendingStores();
    if (options?.onQuit) {
      await nshInstallOnQuit();
      updateStatus.set("ready");
    } else {
      await nshInstallAndRestart();
    }
    return true;
  } catch (err) {
    installationFailed(err);
    return false;
  }
}

export function downloadAndInstallAppUpdate(options?: {
  onQuit?: boolean;
  downloadOptions?: DownloadUpdateOptions;
}): Promise<void> {
  if (pendingInstall) return pendingInstall;
  pendingInstall = (async () => {
    const update = availableUpdate();
    if (!update || !isUpdaterSupportedFlavour()) return;
    if (!update.canInstall) {
      await openUrl(update.url).catch(installationFailed);
      return;
    }
    if (updateStatus() !== "ready" && !(await downloadAppUpdate(options?.downloadOptions))) return;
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
      void checkForAppUpdate();
    }, 1000 * 60 * 10);
  }

  if (options?.autoCheck !== false) {
    await checkForAppUpdate();
  }
}

export function resetUpdaterForTest(): void {
  initialized = false;
  updatePromptVersion.set(null);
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
