import { Clipboard, computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  appSettings,
  closeModal as closeGlobalModal,
  createDebugReport,
  debugReportPending,
  discardDebugReport,
  dismissToast,
  elevatedFeaturesEnabled,
  elevatedSidecarActive,
  elevatedSidecarOperation,
  invokeCore,
  isModalOpen,
  lastDebugReport,
  lighthouseStatus,
  openvrStatus,
  oscServerAddress,
  oscServerRunning,
  reregisterManifest,
  resetLighthouse,
  runtimeInfo,
  saveDebugReport,
  showToast,
  storeRecoveryFallbacks,
  storesLoaded,
  updateAppSettings,
  uploadDebugReport,
  vrchatStatus,
  vrchatUser,
} from "../../services";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  Divider,
  Field,
  Icon,
  Input,
  Pane,
  SectionHeader,
  SettingRow,
  Spinner,
  Switch,
  type BadgeTone,
  type IconName,
} from "../../ui";
import { formatBytes, type SettingsPageProps } from "./shared";

export interface DebugReportModalProps {
  open: boolean;
  onOpenChange?: (event: { open: boolean }) => void;
}

interface StatusTileItem {
  id: string;
  label: string;
  value: string;
  detail?: string;
  tone: BadgeTone;
  icon: IconName;
}

function extractUploadResult(result: unknown): string {
  if (typeof result === "string" && result.trim().length > 0) return result.trim();
  if (result && typeof result === "object") {
    const rec = result as Record<string, unknown>;
    if (typeof rec.code === "string" && rec.code.length > 0) return rec.code;
    if (typeof rec.uploadUrl === "string" && rec.uploadUrl.length > 0) return rec.uploadUrl;
  }
  return "UPLOADED";
}

function buildDebugUiStateSnapshot(): Record<string, unknown> {
  const info = runtimeInfo();
  return {
    version: info.version,
    flavour: info.flavour,
    os: info.os,
    openvrStatus: openvrStatus(),
    oscServerRunning: oscServerRunning(),
    oscServerAddress: oscServerAddress(),
    elevatedSidecarActive: elevatedSidecarActive(),
    vrchatStatus: vrchatStatus(),
    lighthouseStatus: lighthouseStatus(),
    storeRecoveryFallbacks: storeRecoveryFallbacks(),
  };
}

/** Modal workflow for generating, saving, uploading, or discarding a redacted debug report. */
export function DebugReportModal(props: DebugReportModalProps) {
  const includeSteamvrLogs = signal(false);
  const includeVrchatLogs = signal(false);
  const showVrchatDetail = signal(false);
  const savePath = signal("oyasumivr-debug-report.zip");
  const uploadedCode = signal<string | null>(null);
  const savedMessage = signal<string | null>(null);
  const errorMessage = signal<string | null>(null);

  const handleGenerate = async () => {
    errorMessage.set(null);
    savedMessage.set(null);
    uploadedCode.set(null);
    try {
      const meta = await createDebugReport(buildDebugUiStateSnapshot(), {
        includeSteamvrLogs: includeSteamvrLogs(),
        includeVrchatLogs: includeVrchatLogs(),
      });
      if (meta.path) {
        savePath.set(meta.path);
      }
    } catch (err) {
      errorMessage.set(
        err instanceof Error
          ? err.message
          : t("settings.troubleshooting.debugReport.failed.buildMessage")
      );
    }
  };

  const handleUpload = async () => {
    errorMessage.set(null);
    try {
      const res = await uploadDebugReport();
      const code = extractUploadResult(res);
      uploadedCode.set(code);
      showToast(t("settings.troubleshooting.debugReport.done.title"), {
        description: code,
        tone: "success",
      });
    } catch (err) {
      errorMessage.set(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSave = async () => {
    const target = savePath().trim();
    if (!target) {
      errorMessage.set(t("settings.troubleshooting.debugReport.saveFailed"));
      return;
    }
    errorMessage.set(null);
    try {
      await saveDebugReport(target);
      savedMessage.set(t("settings.troubleshooting.debugReport.saved"));
      showToast(t("settings.troubleshooting.debugReport.saved"), {
        description: target,
        tone: "success",
      });
    } catch (err) {
      errorMessage.set(
        err instanceof Error ? err.message : t("settings.troubleshooting.debugReport.saveFailed")
      );
    }
  };

  const handleDiscard = async () => {
    errorMessage.set(null);
    savedMessage.set(null);
    uploadedCode.set(null);
    try {
      await discardDebugReport();
    } catch (err) {
      errorMessage.set(err instanceof Error ? err.message : String(err));
    }
  };

  const closeModal = () => {
    props.onOpenChange?.({ open: false });
  };

  return (
    <Dialog
      testID="debug-report-modal"
      open={props.open}
      size="lg"
      title={t("settings.troubleshooting.debugReport.confirm.title")}
      description={t("settings.troubleshooting.debugReport.confirm.contents")}
      showCloseButton
      closeLabel={t("shared.modals.close")}
      onOpenChange={(event) => props.onOpenChange?.({ open: event.open })}
      footer={
        <>
          <Button
            testID="debug-report-close-btn"
            variant="secondary"
            label={t("shared.modals.close")}
            onPress={closeModal}
          />
          <If
            when={lastDebugReport() !== null}
            else={
              <Button
                testID="debug-report-generate-btn"
                variant="primary"
                icon="bug"
                loading={debugReportPending()}
                label={t("settings.troubleshooting.support.debugReport.action")}
                onPress={() => {
                  void handleGenerate();
                }}
              />
            }
          >
            <Button
              testID="debug-report-discard-btn"
              variant="outline"
              icon="trash"
              disabled={debugReportPending()}
              label={t("comp.event-log.clearLog")}
              onPress={() => {
                void handleDiscard();
              }}
            />
            <Button
              testID="debug-report-save-btn"
              variant="secondary"
              icon="save"
              disabled={debugReportPending()}
              label={t("settings.troubleshooting.debugReport.failed.save")}
              onPress={() => {
                void handleSave();
              }}
            />
            <Button
              testID="debug-report-upload-btn"
              variant="primary"
              icon="upload"
              loading={debugReportPending()}
              label={t("settings.troubleshooting.debugReport.upload")}
              onPress={() => {
                void handleUpload();
              }}
            />
          </If>
        </>
      }
    >
      <View class="gap-3">
        <Text class="text-(length:--type-xs) text-muted-foreground">
          {t("settings.troubleshooting.debugReport.confirm.when")}
        </Text>

        <If when={errorMessage() !== null}>
          <Alert
            testID="debug-report-error-alert"
            tone="destructive"
            title={t("settings.troubleshooting.debugReport.failed.title")}
            description={errorMessage() ?? ""}
          />
        </If>

        <If when={savedMessage() !== null}>
          <Alert
            testID="debug-report-saved-alert"
            tone="success"
            title={savedMessage() ?? ""}
            description={savePath()}
          />
        </If>

        <If when={uploadedCode() !== null}>
          <Alert
            testID="debug-report-uploaded-alert"
            tone="success"
            title={t("settings.troubleshooting.debugReport.done.title")}
            description={t("settings.troubleshooting.debugReport.done.message")}
            action={
              <Button
                testID="debug-report-copy-code-btn"
                variant="outline"
                size="sm"
                icon="copy"
                label={t("settings.troubleshooting.debugReport.done.copy")}
                onPress={() => {
                  const code = uploadedCode();
                  if (code) void Clipboard.writeText(code);
                }}
              />
            }
          >
            <Text
              testID="debug-report-code"
              class="font-mono text-(length:--type-base) font-semibold text-foreground"
            >
              {uploadedCode() ?? ""}
            </Text>
          </Alert>
        </If>

        <If when={debugReportPending()}>
          <Spinner label={t("settings.troubleshooting.debugReport.uploading")} />
        </If>

        <If when={lastDebugReport() === null}>
          <View class="gap-2 rounded-(--radius) border border-border bg-surface-1 px-3 py-1">
            <SettingRow
              compact
              title={t("settings.troubleshooting.debugReport.confirm.steamvrLogs")}
            >
              <Switch
                testID="debug-report-steamvr-switch"
                accessibilityLabel={t("settings.troubleshooting.debugReport.confirm.steamvrLogs")}
                checked={includeSteamvrLogs()}
                onChange={(event) => includeSteamvrLogs.set(event.checked)}
              />
            </SettingRow>
            <Divider />
            <SettingRow
              compact
              title={t("settings.troubleshooting.debugReport.confirm.vrchatLogs")}
            >
              <Switch
                testID="debug-report-vrchat-switch"
                accessibilityLabel={t("settings.troubleshooting.debugReport.confirm.vrchatLogs")}
                checked={includeVrchatLogs()}
                onChange={(event) => includeVrchatLogs.set(event.checked)}
              />
            </SettingRow>
            <View class="gap-1.5 pb-2">
              <Button
                testID="debug-report-vrchat-info-btn"
                variant="ghost"
                size="sm"
                icon={showVrchatDetail() ? "chevron-up" : "chevron-down"}
                label={t("settings.troubleshooting.debugReport.confirm.vrchatLogsMoreInfo")}
                onPress={() => showVrchatDetail.update((open) => !open)}
              />
              <If when={showVrchatDetail()}>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("settings.troubleshooting.debugReport.confirm.vrchatLogsDetail")}
                </Text>
              </If>
            </View>
          </View>
        </If>

        <If when={lastDebugReport() !== null}>
          <View
            testID="debug-report-ready-panel"
            class="gap-3 rounded-(--radius) border border-border bg-surface-1 p-3"
          >
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-(length:--type-sm) font-medium text-foreground">
                {t("settings.troubleshooting.support.debugReport.title")}
              </Text>
              <If when={lastDebugReport()?.sizeBytes !== undefined}>
                <Badge
                  testID="debug-report-size-badge"
                  label={formatBytes(lastDebugReport()?.sizeBytes)}
                  tone="info"
                />
              </If>
            </View>
            <Field label={t("settings.troubleshooting.debugReport.failed.save")}>
              <Input
                testID="debug-report-save-path-input"
                accessibilityLabel={t("settings.troubleshooting.debugReport.failed.save")}
                value={savePath()}
                onChange={(event) => savePath.set(event.value)}
              />
            </Field>
          </View>
        </If>
      </View>
    </Dialog>
  );
}

export function SettingsTroubleshootingPage(_props: SettingsPageProps) {
  const debugModalOpen = signal(false);
  const busyTool = signal<string | null>(null);
  let lastMaintenanceToastId: string | null = null;
  const info = runtimeInfo();

  const statusTiles = computed<StatusTileItem[]>(() => {
    const ovr = openvrStatus();
    const oscRunning = oscServerRunning();
    const oscAddr = oscServerAddress();
    const sidecarOp = elevatedSidecarOperation();
    const sidecarActive = elevatedSidecarActive();
    const sidecarEnabled = elevatedFeaturesEnabled();
    const vrcState = vrchatStatus();
    const vrcProfile = vrchatUser();
    const lhState = lighthouseStatus();
    const fallbacks = storeRecoveryFallbacks();

    const sidecarValue =
      sidecarOp === "enabling"
        ? t("settings.troubleshooting.status.adminPrivileges.enabling")
        : sidecarOp === "disabling"
          ? t("settings.troubleshooting.status.adminPrivileges.disabling")
          : sidecarActive
            ? t("settings.troubleshooting.status.adminPrivileges.running")
            : sidecarEnabled
              ? t("settings.troubleshooting.status.adminPrivileges.notRunning")
              : t("settings.troubleshooting.status.adminPrivileges.off");

    return [
      {
        id: "openvr",
        label: t("settings.troubleshooting.status.steamvr.label"),
        value: t(`settings.troubleshooting.status.steamvr.${ovr}`),
        tone: ovr === "INITIALIZED" ? "success" : ovr === "INITIALIZING" ? "warning" : "secondary",
        icon: "glasses",
      },
      {
        id: "osc",
        label: t("settings.troubleshooting.status.osc.label"),
        value: oscRunning
          ? t("settings.troubleshooting.status.steamvr.INITIALIZED")
          : t("settings.troubleshooting.status.osc.off"),
        detail: oscAddr ?? undefined,
        tone: oscRunning ? "success" : "secondary",
        icon: "radio",
      },
      {
        id: "sidecar",
        label: t("settings.troubleshooting.status.adminPrivileges.label"),
        value: sidecarValue,
        tone: sidecarActive ? "success" : sidecarEnabled ? "warning" : "secondary",
        icon: "shield",
      },
      {
        id: "vrchat",
        label: t("settings.troubleshooting.status.vrchatAccount.label"),
        value:
          vrcState === "LOGGED_IN"
            ? t("settings.troubleshooting.status.vrchatAccount.loggedIn")
            : t("settings.troubleshooting.status.vrchatAccount.loggedOut"),
        detail: vrcProfile?.displayName,
        tone: vrcState === "LOGGED_IN" ? "vrc-green" : "secondary",
        icon: "user",
      },
      {
        id: "lighthouse",
        label: t("settings.troubleshooting.status.bluetooth.label"),
        value: t(`settings.troubleshooting.status.bluetooth.${lhState}`),
        tone:
          lhState === "ready"
            ? "success"
            : lhState === "adapterError"
              ? "destructive"
              : "secondary",
        icon: "bluetooth",
      },
      {
        id: "store",
        label: t("settings.translationAndData.persistentData.title"),
        value:
          fallbacks.length > 0
            ? fallbacks.join(", ")
            : storesLoaded()
              ? t("comp.main-status-bar.active")
              : t("comp.main-status-bar.inactive"),
        tone: fallbacks.length > 0 ? "warning" : storesLoaded() ? "success" : "secondary",
        icon: "database",
      },
    ];
  });

  const runMaintenanceAction = async (
    id: string,
    action: () => Promise<unknown>,
    successTitle: string
  ) => {
    if (busyTool() !== null) return;
    busyTool.set(id);
    try {
      await action();
      if (lastMaintenanceToastId !== null) {
        dismissToast(lastMaintenanceToastId);
      }
      lastMaintenanceToastId = showToast(successTitle, { tone: "success" });
    } catch (err) {
      if (lastMaintenanceToastId !== null) {
        dismissToast(lastMaintenanceToastId);
      }
      lastMaintenanceToastId = showToast(t("toasts.persistentData.failed.title"), {
        description: err instanceof Error ? err.message : String(err),
        tone: "destructive",
      });
    } finally {
      busyTool.set(null);
    }
  };

  return (
    <Pane scrollable contentClass="pb-28" testID="settings-troubleshooting-page">
      <SectionHeader
        title={t("settings.troubleshooting.title")}
        description={t("settings.troubleshooting.tools.description")}
        icon="wrench"
        badge={<Badge label={`v${info.version} (${info.flavour})`} tone="secondary" />}
      />

      <Card testID="troubleshooting-debug-report-card">
        <CardHeader>
          <CardTitle>{t("settings.troubleshooting.support.title")}</CardTitle>
          <CardDescription>
            {t("settings.troubleshooting.support.debugReport.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.troubleshooting.support.debugReport.title")}
            description={t("settings.troubleshooting.support.debugReport.description")}
            icon="bug"
          >
            <Button
              testID="troubleshoot-open-debug-report-btn"
              variant="primary"
              size="sm"
              icon="bug"
              label={t("settings.troubleshooting.support.debugReport.action")}
              onPress={() => debugModalOpen.set(true)}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="troubleshooting-status-card">
        <CardHeader>
          <CardTitle>{t("settings.troubleshooting.status.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <View testID="troubleshooting-status-grid" class="flex-row flex-wrap gap-3">
            <Each of={statusTiles()} key={(tile) => tile.id}>
              {(tile) => (
                <View
                  testID={`status-tile-${tile().id}`}
                  class="min-w-44 flex-1 gap-1.5 rounded-(--radius) border border-border bg-surface-1 p-3"
                >
                  <View class="flex-row items-center justify-between gap-2">
                    <View class="flex-row items-center gap-1.5 min-w-0">
                      <Icon name={tile().icon} size={14} tone="muted-foreground" />
                      <Text class="truncate text-(length:--type-xs) font-medium text-muted-foreground">
                        {tile().label}
                      </Text>
                    </View>
                  </View>
                  <Badge
                    testID={`status-badge-${tile().id}`}
                    label={tile().value}
                    tone={tile().tone}
                  />
                  <If when={tile().detail !== undefined}>
                    <Text class="truncate font-mono text-(length:--type-xs) text-muted-foreground">
                      {tile().detail ?? ""}
                    </Text>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </CardContent>
      </Card>

      <Card testID="troubleshooting-maintenance-card">
        <CardHeader>
          <CardTitle>{t("settings.troubleshooting.tabs.tools")}</CardTitle>
          <CardDescription>{t("settings.troubleshooting.tools.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.translationAndData.persistentData.dataType.imageCache.title")}
            description={t("settings.translationAndData.persistentData.dataType.imageCache.description")}
            icon="trash"
          >
            <Button
              testID="troubleshoot-clear-image-cache-btn"
              variant="secondary"
              size="sm"
              icon="trash"
              loading={busyTool() === "image-cache"}
              disabled={busyTool() !== null}
              label={t("settings.translationAndData.persistentData.clearData")}
              onPress={() => {
                void runMaintenanceAction(
                  "image-cache",
                  () => invokeCore("clean_image_cache", { onlyExpired: false }),
                  t("toasts.persistentData.cleared")
                );
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.translationAndData.persistentData.dataType.logs.title")}
            description={t("settings.translationAndData.persistentData.dataType.logs.description")}
            icon="file-text"
          >
            <Button
              testID="troubleshoot-clear-logs-btn"
              variant="secondary"
              size="sm"
              icon="trash"
              loading={busyTool() === "clear-logs"}
              disabled={busyTool() !== null}
              label={t("settings.translationAndData.persistentData.clearData")}
              onPress={() => {
                void runMaintenanceAction(
                  "clear-logs",
                  () => invokeCore("clear_log_files"),
                  t("toasts.persistentData.cleared")
                );
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.troubleshooting.tools.vrManifestReregister.title")}
            description={t("settings.troubleshooting.tools.vrManifestReregister.description")}
            icon="refresh"
          >
            <Button
              testID="troubleshoot-reregister-manifest-btn"
              variant="secondary"
              size="sm"
              icon="refresh"
              loading={busyTool() === "reregister-manifest"}
              disabled={busyTool() !== null}
              label={t("settings.troubleshooting.tools.vrManifestReregister.action")}
              onPress={() => {
                void runMaintenanceAction(
                  "reregister-manifest",
                  () => reregisterManifest(),
                  t("toasts.vrManifestReregister.success.title")
                );
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.troubleshooting.tweaks.openVrInitDelayFix.title")}
            description={t("settings.troubleshooting.tweaks.openVrInitDelayFix.description")}
            icon="clock"
          >
            <Switch
              testID="troubleshoot-init-delay-fix-switch"
              accessibilityLabel={t("settings.troubleshooting.tweaks.openVrInitDelayFix.title")}
              checked={appSettings().openVrInitDelayFix}
              onChange={(event) => updateAppSettings({ openVrInitDelayFix: event.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("message-center.messages.lighthouseConnectsFailing.actions.restartBluetooth")}
            description={t("message-center.messages.lighthouseConnectsFailing.message")}
            icon="bluetooth"
          >
            <Button
              testID="troubleshoot-reset-lighthouse-btn"
              variant="outline"
              size="sm"
              icon="rotate-ccw"
              loading={busyTool() === "reset-lighthouse"}
              disabled={busyTool() !== null}
              label={t("message-center.messages.lighthouseConnectsFailing.actions.restartBluetooth")}
              onPress={() => {
                void runMaintenanceAction(
                  "reset-lighthouse",
                  () => resetLighthouse(),
                  t("message-center.messages.lighthouseConnectsFailing.actions.restartBluetooth")
                );
              }}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <DebugReportModal
        open={debugModalOpen() || isModalOpen("debugReport")}
        onOpenChange={(event) => {
          debugModalOpen.set(event.open);
          if (!event.open) {
            closeGlobalModal("debugReport");
          }
        }}
      />
    </Pane>
  );
}
