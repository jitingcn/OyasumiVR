import { cleanup, Clipboard, computed, effect, openUrl, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import { APP_SETTINGS_DEFAULT, type SteamFrameConnectionStatus } from "../../models";
import {
  appSettings,
  closeModal as closeGlobalModal,
  createDebugReport,
  discardDebugReport,
  elevatedFeaturesEnabled,
  elevatedSidecarActive,
  elevatedSidecarFailure,
  elevatedSidecarOperation,
  invokeCore,
  isModalOpen,
  lighthouseStatus,
  mqttStatus,
  openvrDevices,
  openvrStatus,
  oscLastMessageAt,
  oscServerAddress,
  oscServerRunning,
  pulsoidLoggedIn,
  reregisterManifest,
  runtimeInfo,
  saveDebugReport,
  showToast,
  steamFrameConnectionStates,
  steamFramePairings,
  updateAppSettings,
  uploadDebugReport,
  vrchatProcessActive,
  vrchatStatus,
  type ElevatedFeaturesFailure,
} from "../../services";
import {
  Button,
  Dialog,
  Divider,
  Field,
  Icon,
  Input,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  Spinner,
  Switch,
  Tabs,
  type TabOption,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

const SUPPORT_DISCORD_URL = "https://discord.gg/7MqdPJhYxC";
const RECENT_CODE_TTL_MS = 15 * 60 * 1000;

const recentDebugReportCode = signal<string | null>(null);
let recentCodeExpiryTimer: ReturnType<typeof setTimeout> | null = null;

function setRecentDebugReportCode(code: string): void {
  if (recentCodeExpiryTimer !== null) {
    clearTimeout(recentCodeExpiryTimer);
  }
  recentDebugReportCode.set(code);
  recentCodeExpiryTimer = setTimeout(() => {
    recentDebugReportCode.set(null);
    recentCodeExpiryTimer = null;
  }, RECENT_CODE_TTL_MS);
}

type TroubleshootingTab = "status" | "tools" | "tweaks";
type DebugReportStep = "confirm" | "uploading" | "done" | "failed" | "tooLarge" | "saving";

export interface DebugReportModalProps {
  open: boolean;
  onOpenChange?: (event: { open: boolean }) => void;
}

interface StatusTileItem {
  id: string;
  label: string;
  prefix?: string;
  value: string;
  detail?: string;
  wide?: boolean;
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

function isReportTooLargeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return msg.includes("REPORT_TOO_LARGE");
}

function defaultReportFileName(): string {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  return `OyasumiVR-debug-report-${date}.zip`;
}

function buildDebugUiStateSnapshot(): Record<string, unknown> {
  const info = runtimeInfo();
  const settings = appSettings();
  return {
    app: {
      version: info.version,
      flavour: info.flavour,
      buildId: info.buildId,
      os: info.os,
    },
    steamvr: {
      status: openvrStatus(),
      autoLaunch: settings.startWithSteamVR,
    },
    vrchat: {
      processActive: vrchatProcessActive(),
      status: vrchatStatus(),
    },
    osc: {
      serverEnabled: settings.oscServerEnabled,
      serverRunning: oscServerRunning(),
      serverAddress: oscServerAddress(),
      lastMessageAt: oscLastMessageAt(),
    },
    elevatedFeatures: {
      enabled: settings.elevatedFeaturesEnabled,
      operation: elevatedSidecarOperation(),
      sidecarStarted: elevatedSidecarActive(),
      failure: elevatedSidecarFailure(),
    },
    mqttStatus: mqttStatus(),
    pulsoidLoggedIn: pulsoidLoggedIn(),
    lighthouseStatus: lighthouseStatus(),
  };
}

function dashboardRenderModeLabel(mode: string): string {
  switch (mode) {
    case "hardware":
      return t("settings.troubleshooting.status.steamvrDashboard.hardware");
    case "software":
      return t("settings.troubleshooting.status.steamvrDashboard.software");
    case "softwareFallback":
      return t("settings.troubleshooting.status.steamvrDashboard.softwareFallback");
    case "pending":
      return t("settings.troubleshooting.status.steamvrDashboard.pending");
    case "notRendering":
    default:
      return t("settings.troubleshooting.status.steamvrDashboard.notRendering");
  }
}

function steamFrameStatusLabel(status: SteamFrameConnectionStatus): string {
  switch (status) {
    case "connecting":
      return t("steamFrame.status.connecting");
    case "connected":
      return t("steamFrame.status.connected");
    case "offline":
      return t("steamFrame.status.offline");
    case "needsAppUpdate":
      return t("steamFrame.status.updateApp");
    case "helperOutdated":
      return t("steamFrame.status.updateHelper");
    case "hostKeyChanged":
      return t("steamFrame.status.notRecognized");
    case "helperMissing":
      return t("steamFrame.status.helperMissing");
    case "pairingRemoved":
      return t("settings.troubleshooting.status.steamFrame.pairingRemoved");
  }
}

function describeElevatedFailure(failure: ElevatedFeaturesFailure | null): string | undefined {
  if (!failure) return undefined;
  const res = failure.result;
  switch (res.result) {
    case "cleanupFailed":
      return t("settings.troubleshooting.status.adminPrivileges.failure.cleanupFailed", {
        reason: res.reason,
      });
    case "taskFailed":
      return t("settings.troubleshooting.status.adminPrivileges.failure.taskFailed", {
        reason: res.reason,
      });
    case "installFailed":
      return t("settings.troubleshooting.status.adminPrivileges.failure.installFailed");
    case "notSupported":
      return t("settings.troubleshooting.status.adminPrivileges.failure.notSupported");
    case "promptDeclined":
      return t("settings.troubleshooting.status.adminPrivileges.failure.promptDeclined");
  }
}

function manifestErrorToast(rawError: unknown): {
  tone: "info" | "destructive";
  title: string;
  description: string;
} {
  const text = rawError instanceof Error ? rawError.message : String(rawError ?? "");
  if (text.includes("FLAVOUR_NOT_ELIGIBLE")) {
    return {
      tone: "info",
      title: t("toasts.vrManifestReregister.FLAVOUR_NOT_ELIGIBLE.title"),
      description: t("toasts.vrManifestReregister.FLAVOUR_NOT_ELIGIBLE.message"),
    };
  }
  if (text.includes("MANIFEST_ADD_FAILED")) {
    return {
      tone: "destructive",
      title: t("toasts.vrManifestReregister.MANIFEST_ADD_FAILED.title"),
      description: t("toasts.vrManifestReregister.MANIFEST_ADD_FAILED.message"),
    };
  }
  if (text.includes("MANIFEST_REMOVE_FAILED")) {
    return {
      tone: "destructive",
      title: t("toasts.vrManifestReregister.MANIFEST_REMOVE_FAILED.title"),
      description: t("toasts.vrManifestReregister.MANIFEST_REMOVE_FAILED.message"),
    };
  }
  if (text.includes("MANIFEST_CHECK_FAILED")) {
    return {
      tone: "destructive",
      title: t("toasts.vrManifestReregister.MANIFEST_CHECK_FAILED.title"),
      description: t("toasts.vrManifestReregister.MANIFEST_CHECK_FAILED.message"),
    };
  }
  if (text.includes("MANIFEST_NOT_REGISTERED")) {
    return {
      tone: "destructive",
      title: t("toasts.vrManifestReregister.MANIFEST_NOT_REGISTERED.title"),
      description: t("toasts.vrManifestReregister.MANIFEST_NOT_REGISTERED.message"),
    };
  }
  return {
    tone: "destructive",
    title: t("toasts.vrManifestReregister.UNKNOWN.title"),
    description: t("toasts.vrManifestReregister.UNKNOWN.message"),
  };
}

/** One-click debug report creation, upload, local save fallback, and auto-discard modal. */
export function DebugReportModal(props: DebugReportModalProps) {
  const step = signal<DebugReportStep>("confirm");
  const includeSteamvrLogs = signal(true);
  const includeVrchatLogs = signal(false);
  const showVrchatDetail = signal(false);
  const reportCreated = signal(false);
  const reportCode = signal("");
  const codeCopied = signal(false);
  const savePath = signal(defaultReportFileName());

  let saveFallbackStep: DebugReportStep = "failed";
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingDiscard = false;

  const clearCopyTimer = () => {
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
  };

  const discardPendingZip = async () => {
    if (!pendingDiscard && !reportCreated()) return;
    pendingDiscard = false;
    reportCreated.set(false);
    await discardDebugReport().catch(() => undefined);
  };

  const resetModalState = () => {
    clearCopyTimer();
    step.set("confirm");
    includeSteamvrLogs.set(true);
    includeVrchatLogs.set(false);
    showVrchatDetail.set(false);
    reportCreated.set(false);
    reportCode.set("");
    codeCopied.set(false);
    savePath.set(defaultReportFileName());
    saveFallbackStep = "failed";
    pendingDiscard = false;
  };

  effect(() => {
    cleanup(() => {
      clearCopyTimer();
      void discardPendingZip();
    });
  });

  const handleClose = () => {
    const busy = step() === "uploading" || step() === "saving";
    if (busy) return;
    void discardPendingZip();
    props.onOpenChange?.({ open: false });
  };

  const handleToggleVrchatLogs = (checked: boolean) => {
    includeVrchatLogs.set(checked);
    if (checked) {
      showVrchatDetail.set(true);
    }
  };

  const handleUpload = async () => {
    step.set("uploading");
    try {
      if (!reportCreated()) {
        const meta = await createDebugReport(buildDebugUiStateSnapshot(), {
          includeSteamvrLogs: includeSteamvrLogs(),
          includeVrchatLogs: includeVrchatLogs(),
        });
        reportCreated.set(true);
        pendingDiscard = true;
        if (meta.path) {
          savePath.set(meta.path);
        }
      }
      const res = await uploadDebugReport();
      const code = extractUploadResult(res);
      reportCode.set(code);
      setRecentDebugReportCode(code);
      step.set("done");
      await discardPendingZip();
    } catch (err) {
      if (isReportTooLargeError(err)) {
        step.set("tooLarge");
        return;
      }
      step.set("failed");
    }
  };

  const handleSaveToFile = async () => {
    const target = savePath().trim();
    if (!target) {
      showToast(t("settings.troubleshooting.debugReport.saveFailed"), { tone: "destructive" });
      return;
    }
    saveFallbackStep = step();
    step.set("saving");
    try {
      await saveDebugReport(target);
      showToast(t("settings.troubleshooting.debugReport.saved"), {
        description: target,
        tone: "success",
      });
      await discardPendingZip();
      props.onOpenChange?.({ open: false });
    } catch {
      showToast(t("settings.troubleshooting.debugReport.saveFailed"), { tone: "destructive" });
      step.set(saveFallbackStep);
    }
  };

  const handleCopyCode = async () => {
    const code = reportCode();
    if (!code) return;
    const status = await Clipboard.writeText(code);
    if (status === "failed") {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
      return;
    }
    codeCopied.set(true);
    clearCopyTimer();
    copyResetTimer = setTimeout(() => {
      codeCopied.set(false);
      copyResetTimer = null;
    }, 2000);
  };

  const modalTitle = computed(() => {
    switch (step()) {
      case "done":
        return t("settings.troubleshooting.debugReport.done.title");
      case "failed":
        return t("settings.troubleshooting.debugReport.failed.title");
      case "tooLarge":
        return t("settings.troubleshooting.debugReport.tooLarge.title");
      case "confirm":
      case "uploading":
      case "saving":
      default:
        return t("settings.troubleshooting.debugReport.confirm.title");
    }
  });

  const isWorking = computed(() => step() === "uploading" || step() === "saving");

  return (
    <Dialog
      testID="debug-report-modal"
      open={props.open}
      size="md"
      title={modalTitle()}
      closeOnEscape={false}
      closeOnBackdropPress={!isWorking()}
      onOpen={resetModalState}
      onOpenChange={(event) => {
        if (!event.open) {
          handleClose();
        }
      }}
      footer={
        isWorking() ? undefined : (
          <>
            <If when={step() === "confirm"}>
              <Button
                testID="debug-report-cancel-btn"
                variant="secondary"
                label={t("shared.modals.cancel")}
                onPress={handleClose}
              />
              <Button
                testID="debug-report-upload-btn"
                variant="primary"
                icon="upload"
                label={t("settings.troubleshooting.debugReport.upload")}
                onPress={() => {
                  void handleUpload();
                }}
              />
            </If>

            <If when={step() === "done"}>
              <Button
                testID="debug-report-close-btn"
                variant="secondary"
                label={t("shared.modals.close")}
                onPress={handleClose}
              />
              <Button
                testID="debug-report-discord-btn"
                variant="secondary"
                icon="external-link"
                label={t("message-center.actions.supportDiscord")}
                onPress={() => {
                  void openUrl(SUPPORT_DISCORD_URL).catch(() => undefined);
                }}
              />
              <Button
                testID="debug-report-copy-code-btn"
                variant="primary"
                icon={codeCopied() ? "check" : "copy"}
                label={
                  codeCopied()
                    ? t("settings.troubleshooting.debugReport.done.copied")
                    : t("settings.troubleshooting.debugReport.done.copy")
                }
                onPress={() => {
                  void handleCopyCode();
                }}
              />
            </If>

            <If when={step() === "failed"}>
              <Button
                testID="debug-report-close-btn"
                variant="secondary"
                label={t("shared.modals.close")}
                onPress={handleClose}
              />
              <If when={reportCreated()}>
                <Button
                  testID="debug-report-save-btn"
                  variant="secondary"
                  icon="save"
                  label={t("settings.troubleshooting.debugReport.failed.save")}
                  onPress={() => {
                    void handleSaveToFile();
                  }}
                />
              </If>
              <Button
                testID="debug-report-retry-btn"
                variant="primary"
                icon="refresh"
                label={t("shared.modals.retry")}
                onPress={() => {
                  void handleUpload();
                }}
              />
            </If>

            <If when={step() === "tooLarge"}>
              <Button
                testID="debug-report-close-btn"
                variant="secondary"
                label={t("shared.modals.close")}
                onPress={handleClose}
              />
              <Button
                testID="debug-report-save-btn"
                variant="primary"
                icon="save"
                label={t("settings.troubleshooting.debugReport.failed.save")}
                onPress={() => {
                  void handleSaveToFile();
                }}
              />
            </If>
          </>
        )
      }
    >
      <If when={step() === "confirm"}>
        <View class="gap-3">
          <Text class="text-(length:--type-sm) text-foreground">
            {t("settings.troubleshooting.debugReport.confirm.contents")}
          </Text>
          <Text class="text-(length:--type-xs) text-muted-foreground">
            {t("settings.troubleshooting.debugReport.confirm.when")}
          </Text>

          <SettingList>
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
              bottom={
                <View class="gap-1.5">
                  <Button
                    testID="debug-report-vrchat-info-btn"
                    variant="ghost"
                    size="sm"
                    class="self-start px-1.5"
                    trailingIcon={showVrchatDetail() ? "chevron-up" : "chevron-down"}
                    label={t("settings.troubleshooting.debugReport.confirm.vrchatLogsMoreInfo")}
                    onPress={() => showVrchatDetail.update((open) => !open)}
                  />
                  <If when={showVrchatDetail()}>
                    <Text
                      testID="debug-report-vrchat-detail"
                      class="rounded-sm bg-surface-0 px-3 py-2 text-(length:--type-xs) text-muted-foreground"
                    >
                      {t("settings.troubleshooting.debugReport.confirm.vrchatLogsDetail")}
                    </Text>
                  </If>
                </View>
              }
            >
              <Switch
                testID="debug-report-vrchat-switch"
                accessibilityLabel={t("settings.troubleshooting.debugReport.confirm.vrchatLogs")}
                checked={includeVrchatLogs()}
                onChange={(event) => handleToggleVrchatLogs(event.checked)}
              />
            </SettingRow>
          </SettingList>
        </View>
      </If>

      <If when={isWorking()}>
        <View testID="debug-report-working-panel" class="items-center justify-center gap-3 py-6">
          <Spinner
            size="lg"
            label={
              step() === "saving"
                ? t("settings.troubleshooting.debugReport.saving")
                : t("settings.troubleshooting.debugReport.uploading")
            }
          />
        </View>
      </If>

      <If when={step() === "done"}>
        <View testID="debug-report-done-panel" class="gap-3">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("settings.troubleshooting.debugReport.done.message")}
          </Text>
          <View class="items-center justify-center rounded-(--radius) border border-surface-3 bg-surface-0 px-4 py-3">
            <Text
              testID="debug-report-code"
              class="font-mono text-(length:--type-xl) font-semibold text-foreground"
            >
              {reportCode()}
            </Text>
          </View>
        </View>
      </If>

      <If when={step() === "failed"}>
        <View testID="debug-report-failed-panel" class="gap-3">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {reportCreated()
              ? t("settings.troubleshooting.debugReport.failed.message")
              : t("settings.troubleshooting.debugReport.failed.buildMessage")}
          </Text>
          <If when={reportCreated()}>
            <Field label={t("settings.troubleshooting.debugReport.failed.save")}>
              <Input
                testID="debug-report-save-path-input"
                accessibilityLabel={t("settings.troubleshooting.debugReport.failed.save")}
                value={savePath()}
                onChange={(event) => savePath.set(event.value)}
              />
            </Field>
          </If>
        </View>
      </If>

      <If when={step() === "tooLarge"}>
        <View testID="debug-report-too-large-panel" class="gap-3">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("settings.troubleshooting.debugReport.tooLarge.message")}
          </Text>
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
    </Dialog>
  );
}

export function SettingsTroubleshootingPage(_props: SettingsPageProps) {
  const defaults = APP_SETTINGS_DEFAULT;
  const info = runtimeInfo();

  const activeTab = signal<TroubleshootingTab>("status");
  const debugModalOpen = signal(false);
  const reregistering = signal(false);
  const dashboardRenderMode = signal<string>("notRendering");
  const nowTick = signal<number>(Date.now());

  effect(() => {
    let cancelled = false;

    const pollDashboard = async () => {
      try {
        const mode = await invokeCore<string>("openvr_dashboard_render_mode");
        if (!cancelled && typeof mode === "string" && mode.length > 0) {
          dashboardRenderMode.set(mode);
        }
      } catch {
        // Ignore when OpenVR dashboard render mode command is unavailable.
      }
    };

    void pollDashboard();
    const dashboardTimer = setInterval(() => {
      void pollDashboard();
    }, 2000);

    const oscTickTimer = setInterval(() => {
      if (!cancelled) {
        nowTick.set(Date.now());
      }
    }, 1000);

    cleanup(() => {
      cancelled = true;
      clearInterval(dashboardTimer);
      clearInterval(oscTickTimer);
    });
  });

  const tabOptions = computed<TabOption<TroubleshootingTab>[]>(() => [
    { value: "status", label: t("settings.troubleshooting.tabs.status") },
    { value: "tools", label: t("settings.troubleshooting.tabs.tools") },
    { value: "tweaks", label: t("settings.troubleshooting.tabs.tweaks") },
  ]);

  const flavourLabel = computed(() => {
    const f = info.flavour.toUpperCase();
    if (f === "STEAM") return "Steam";
    if (f === "STANDALONE") return "Standalone";
    return "Dev";
  });

  const oscStatusText = computed(() => {
    if (!appSettings().oscServerEnabled) {
      return t("settings.troubleshooting.status.osc.off");
    }
    const lastAt = oscLastMessageAt();
    if (lastAt === null) {
      return t("settings.troubleshooting.status.osc.noMessages");
    }
    const seconds = Math.max(0, Math.floor((nowTick() - lastAt) / 1000));
    if (seconds < 60) {
      return t("settings.troubleshooting.status.osc.seconds", { value: String(seconds) });
    }
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
      return t("settings.troubleshooting.status.osc.minutes", { value: String(minutes) });
    }
    return t("settings.troubleshooting.status.osc.hours", {
      value: String(Math.floor(minutes / 60)),
    });
  });

  const steamFrameStatusText = computed(() => {
    const pairing = steamFramePairings().find((p) => p.complete);
    if (!pairing) return t("settings.troubleshooting.status.steamFrame.notPaired");
    const status = steamFrameConnectionStates()[pairing.id]?.status ?? "connecting";
    return steamFrameStatusLabel(status);
  });

  const statusTiles = computed<StatusTileItem[]>(() => {
    const ovr = openvrStatus();
    const settings = appSettings();
    const hmd = openvrDevices().find(
      (d) => d.class === "HMD" && (Boolean(d.manufacturerName) || Boolean(d.modelNumber))
    );
    const sidecarOp = elevatedSidecarOperation();
    const sidecarActive = elevatedSidecarActive();
    const sidecarEnabled = elevatedFeaturesEnabled();
    const sidecarValue =
      sidecarOp === "enabling"
        ? t("settings.troubleshooting.status.adminPrivileges.enabling")
        : sidecarOp === "disabling"
          ? t("settings.troubleshooting.status.adminPrivileges.disabling")
          : !sidecarEnabled
            ? t("settings.troubleshooting.status.adminPrivileges.off")
            : sidecarActive
              ? t("settings.troubleshooting.status.adminPrivileges.running")
              : t("settings.troubleshooting.status.adminPrivileges.notRunning");

    return [
      {
        id: "openvr",
        label: t("settings.troubleshooting.status.steamvr.label"),
        value: t(`settings.troubleshooting.status.steamvr.${ovr}`),
      },
      {
        id: "hmd",
        label: t("settings.troubleshooting.status.hmd.label"),
        prefix: hmd?.manufacturerName ?? undefined,
        value: hmd
          ? t("settings.troubleshooting.status.hmd.value", { model: hmd.modelNumber ?? "" })
          : t("settings.troubleshooting.status.hmd.notDetected"),
        wide: true,
      },
      {
        id: "steamvr-auto-launch",
        label: t("settings.troubleshooting.status.steamvrAutoLaunch.label"),
        value: settings.startWithSteamVR
          ? t("settings.troubleshooting.status.steamvrAutoLaunch.on")
          : t("settings.troubleshooting.status.steamvrAutoLaunch.off"),
      },
      {
        id: "overlay",
        label: t("settings.troubleshooting.status.overlay.label"),
        value:
          ovr === "INITIALIZED" && settings.overlayMenuEnabled
            ? t("settings.troubleshooting.status.overlay.running")
            : t("settings.troubleshooting.status.overlay.notRunning"),
      },
      {
        id: "steamvr-dashboard",
        label: t("settings.troubleshooting.status.steamvrDashboard.label"),
        value: dashboardRenderModeLabel(dashboardRenderMode()),
      },
      {
        id: "vrchat-process",
        label: t("settings.troubleshooting.status.vrchat.label"),
        value: vrchatProcessActive()
          ? t("settings.troubleshooting.status.vrchat.running")
          : t("settings.troubleshooting.status.vrchat.notRunning"),
      },
      {
        id: "vrchat",
        label: t("settings.troubleshooting.status.vrchatAccount.label"),
        value:
          vrchatStatus() === "LOGGED_IN"
            ? t("settings.troubleshooting.status.vrchatAccount.loggedIn")
            : t("settings.troubleshooting.status.vrchatAccount.loggedOut"),
      },
      {
        id: "osc",
        label: t("settings.troubleshooting.status.osc.label"),
        value: oscStatusText(),
      },
      {
        id: "mqtt",
        label: t("settings.troubleshooting.status.mqtt.label"),
        value: t(`settings.troubleshooting.status.mqtt.${mqttStatus()}`),
      },
      {
        id: "sidecar",
        label: t("settings.troubleshooting.status.adminPrivileges.label"),
        value: sidecarValue,
        detail: describeElevatedFailure(elevatedSidecarFailure()),
        wide: true,
      },
      {
        id: "pulsoid",
        label: t("settings.troubleshooting.status.pulsoid.label"),
        value: pulsoidLoggedIn()
          ? t("settings.troubleshooting.status.pulsoid.loggedIn")
          : t("settings.troubleshooting.status.pulsoid.loggedOut"),
      },
      {
        id: "steam-frame",
        label: t("settings.troubleshooting.status.steamFrame.label"),
        value: steamFrameStatusText(),
      },
      {
        id: "lighthouse",
        label: t("settings.troubleshooting.status.bluetooth.label"),
        value: t(`settings.troubleshooting.status.bluetooth.${lighthouseStatus()}`),
      },
    ];
  });

  const handleCopyRecentCode = async (code: string) => {
    const status = await Clipboard.writeText(code);
    if (status === "failed") {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
      return;
    }
    showToast(t("toasts.clipboard.copied"), { tone: "info" });
  };

  const handleCopyVersion = async () => {
    const text = `v${info.version}-${info.flavour.toUpperCase()} (${info.buildId})`;
    const status = await Clipboard.writeText(text);
    if (status === "failed") {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
      return;
    }
    showToast(t("toasts.clipboard.copied"), {
      description: t("toasts.clipboard.version"),
      tone: "info",
    });
  };

  const handleReregisterManifest = async () => {
    if (openvrStatus() !== "INITIALIZED" || reregistering()) return;
    reregistering.set(true);
    try {
      await reregisterManifest();
      showToast(t("toasts.vrManifestReregister.success.title"), {
        description: t("toasts.vrManifestReregister.success.message"),
        tone: "success",
      });
    } catch (err) {
      const toast = manifestErrorToast(err);
      showToast(toast.title, {
        description: toast.description,
        tone: toast.tone,
        timeout: 8000,
      });
    } finally {
      reregistering.set(false);
    }
  };

  return (
    <Pane
      title={t("settings.troubleshooting.title")}
      tabs={
        <Tabs
          testID="troubleshooting-tabs"
          value={activeTab()}
          options={tabOptions()}
          onChange={(event) => activeTab.set(event.value)}
        />
      }
      scrollable
      testID="settings-troubleshooting-page"
    >
      {/* Tab 1: Status */}
      <If when={activeTab() === "status"}>
        <SettingCategory
          title={t("settings.troubleshooting.support.title")}
          testID="troubleshooting-support-card"
        >
          <SettingList>
            <SettingRow
              title={t("settings.troubleshooting.support.debugReport.title")}
              description={t("settings.troubleshooting.support.debugReport.description")}
            >
              <Button
                testID="troubleshoot-open-debug-report-btn"
                variant="primary"
                size="sm"
                label={t("settings.troubleshooting.support.debugReport.action")}
                onPress={() => debugModalOpen.set(true)}
              />
            </SettingRow>

            <If when={recentDebugReportCode() !== null}>
              <Divider />
              <SettingRow
                testID="troubleshoot-recent-code-row"
                title={recentDebugReportCode() ?? ""}
                description={t("settings.troubleshooting.support.recentCode")}
              >
                <Button
                  testID="troubleshoot-copy-recent-code-btn"
                  variant="secondary"
                  size="sm"
                  icon="copy"
                  label={t("settings.troubleshooting.debugReport.done.copy")}
                  onPress={() => {
                    const code = recentDebugReportCode();
                    if (code) void handleCopyRecentCode(code);
                  }}
                />
              </SettingRow>
            </If>

            <Divider />

            <SettingRow
              testID="troubleshoot-version-row"
              title={`v${info.version}`}
              description={t("settings.troubleshooting.support.version.build", {
                flavour: flavourLabel(),
                buildId: info.buildId,
              })}
            >
              <Button
                testID="troubleshoot-copy-version-btn"
                variant="secondary"
                size="sm"
                icon="copy"
                label={t("settings.troubleshooting.support.version.copy")}
                onPress={() => {
                  void handleCopyVersion();
                }}
              />
            </SettingRow>
          </SettingList>
        </SettingCategory>

        <SettingCategory
          title={t("settings.troubleshooting.status.title")}
          testID="troubleshooting-status-card"
        >
          <View testID="troubleshooting-status-grid" class="flex-row flex-wrap gap-2.5">
            <Each of={statusTiles()} key={(tile) => tile.id}>
              {(tile) => (
                <View
                  testID={`status-tile-${tile().id}`}
                  class={`${
                    tile().wide ? "min-w-[280px] flex-[2]" : "min-w-[190px] flex-1"
                  } gap-1 rounded-(--radius) bg-surface-1 px-3.5 py-2.5`}
                >
                  <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                    {tile().label}
                  </Text>
                  <View class="flex-row flex-wrap items-baseline gap-1.5">
                    <If when={Boolean(tile().prefix)}>
                      <Text class="text-(length:--type-sm) text-muted-foreground">
                        {tile().prefix ?? ""}
                      </Text>
                    </If>
                    <Text
                      testID={`status-value-${tile().id}`}
                      class="text-(length:--type-sm) font-medium text-foreground"
                    >
                      {tile().value}
                    </Text>
                  </View>
                  <If when={tile().detail !== undefined}>
                    <Text
                      testID={`status-detail-${tile().id}`}
                      class="text-(length:--type-xs) text-destructive"
                    >
                      {tile().detail ?? ""}
                    </Text>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </SettingCategory>
      </If>

      {/* Tab 2: Tools */}
      <If when={activeTab() === "tools"}>
        <Text class="text-(length:--type-sm) text-muted-foreground">
          {t("settings.troubleshooting.tools.description")}
        </Text>

        <SettingList testID="troubleshooting-tools-card">
          <SettingRow
            title={t("settings.troubleshooting.tools.vrManifestReregister.title")}
            description={t("settings.troubleshooting.tools.vrManifestReregister.description")}
          >
            <Button
              testID="troubleshoot-reregister-manifest-btn"
              variant="primary"
              size="sm"
              loading={reregistering()}
              disabled={openvrStatus() !== "INITIALIZED" || reregistering()}
              label={t("settings.troubleshooting.tools.vrManifestReregister.action")}
              onPress={() => {
                void handleReregisterManifest();
              }}
            />
          </SettingRow>
        </SettingList>
      </If>

      {/* Tab 3: Tweaks */}
      <If when={activeTab() === "tweaks"}>
        <Text class="text-(length:--type-sm) text-muted-foreground">
          {t("settings.troubleshooting.tweaks.description")}
        </Text>

        <SettingList testID="troubleshooting-tweaks-card">
          <SettingRow
            title={t("settings.troubleshooting.tweaks.overlayGpuAcceleration.title")}
            description={t("settings.troubleshooting.tweaks.overlayGpuAcceleration.description")}
            onResetDefault={
              appSettings().overlayGpuAcceleration !== defaults.overlayGpuAcceleration
                ? () =>
                    updateAppSettings({
                      overlayGpuAcceleration: defaults.overlayGpuAcceleration,
                    })
                : undefined
            }
          >
            <Switch
              testID="troubleshoot-overlay-gpu-switch"
              accessibilityLabel={t("settings.troubleshooting.tweaks.overlayGpuAcceleration.title")}
              checked={appSettings().overlayGpuAcceleration}
              onChange={(event) => updateAppSettings({ overlayGpuAcceleration: event.checked })}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.troubleshooting.tweaks.openVrInitDelayFix.title")}
            description={t("settings.troubleshooting.tweaks.openVrInitDelayFix.description")}
            onResetDefault={
              appSettings().openVrInitDelayFix !== defaults.openVrInitDelayFix
                ? () =>
                    updateAppSettings({
                      openVrInitDelayFix: defaults.openVrInitDelayFix,
                    })
                : undefined
            }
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
            title={t("settings.general.lighthouseConsole.powerOffDelay.title")}
            description={t("settings.general.lighthouseConsole.powerOffDelay.description")}
            onResetDefault={
              appSettings().lighthousePowerOffDelay !== defaults.lighthousePowerOffDelay
                ? () =>
                    updateAppSettings({
                      lighthousePowerOffDelay: defaults.lighthousePowerOffDelay,
                    })
                : undefined
            }
          >
            <Switch
              testID="troubleshoot-lighthouse-delay-switch"
              accessibilityLabel={t("settings.general.lighthouseConsole.powerOffDelay.title")}
              checked={appSettings().lighthousePowerOffDelay}
              onChange={(event) => updateAppSettings({ lighthousePowerOffDelay: event.checked })}
            />
          </SettingRow>
        </SettingList>
      </If>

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
