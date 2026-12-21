import { computed, effect, signal } from "nsh";
import { t } from "../i18n";
import {
  appSettings,
  availableUpdate,
  downloadAndInstallAppUpdate,
  initUpdaterService,
  runtimeInfo,
  servicesReady,
  updatePromptVersion,
  updateStatus,
} from "../services";
import { surfaceUi } from "../services/surface-ui";
import { AlertDialog } from "../ui";

export function UpdateAvailableModal() {
  const ui = surfaceUi();
  const dismissed = signal<string | null>(null);
  const ready = computed(() => servicesReady() && appSettings().userLanguagePicked && !ui.modals.modalStack().length);
  effect(() => {
    if (ready()) queueMicrotask(() => {
      if (ready()) void initUpdaterService();
    });
  });

  return (
    <If when={ready() && updateStatus() === "available" && updatePromptVersion() !== dismissed() &&
      updatePromptVersion() === availableUpdate()?.version}>
      <AlertDialog
        testID="update-available-modal"
        open
        title={t("comp.update-modal.title")}
        description={t("comp.update-modal.message", {
          currentVersion: runtimeInfo().version,
          newVersion: availableUpdate()?.version ?? "",
        })}
        cancelLabel={t("comp.update-modal.updateLater")}
        confirmLabel={availableUpdate()?.canInstall
          ? t("comp.update-modal.updateNow", { version: availableUpdate()?.version ?? "" })
          : t("shared.modals.open")}
        onCancel={() => dismissed.set(updatePromptVersion())}
        onConfirm={() => {
          dismissed.set(updatePromptVersion());
          if (availableUpdate()?.canInstall) ui.navigate("settingsUpdates");
          void downloadAndInstallAppUpdate();
        }}
      />
    </If>
  );
}
