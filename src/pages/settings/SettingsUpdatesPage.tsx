import { computed, openUrl, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  availableUpdate,
  checkForAppUpdate,
  downloadAndInstallAppUpdate,
  isUpdaterSupportedFlavour,
  runtimeInfo,
  updateError,
  updateProgress,
  updateStatus,
  type UpdateStatus,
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
  Divider,
  Pane,
  SectionHeader,
  Spinner,
  type BadgeTone,
} from "../../ui";
import { formatBytes, stripHtml, type SettingsPageProps } from "./shared";

function statusTone(status: UpdateStatus): BadgeTone {
  switch (status) {
    case "available":
    case "ready":
      return "primary";
    case "upToDate":
      return "success";
    case "checking":
    case "downloading":
    case "installing":
      return "info";
    case "error":
      return "destructive";
    default:
      return "secondary";
  }
}

export function SettingsUpdatesPage(_props: SettingsPageProps) {
  const info = runtimeInfo();
  const normalizedFlavour = info.flavour.toUpperCase();
  const updaterSupported = isUpdaterSupportedFlavour();
  const isSteamBuild = normalizedFlavour === "STEAM";

  const channelLabel = computed(() => {
    if (normalizedFlavour === "STEAM") return t("settings.updates.channel.STEAM");
    if (normalizedFlavour === "STANDALONE") return t("settings.updates.channel.STANDALONE");
    return t("settings.updates.channel.DEV");
  });

  const isBusy = computed(() => {
    const status = updateStatus();
    return status === "checking" || status === "downloading" || status === "installing";
  });

  const progressPercent = computed(() => {
    const progress = updateProgress();
    if (!progress || !progress.total || progress.total <= 0) return 0;
    return Math.min(100, Math.max(0, Math.round((progress.received / progress.total) * 100)));
  });

  const statusMessage = computed(() => {
    const status = updateStatus();
    const update = availableUpdate();
    switch (status) {
      case "disabled":
        return isSteamBuild
          ? t("settings.updates.status.STEAM")
          : t("settings.updates.status.DEV");
      case "checking":
        return t("settings.updates.status.checking");
      case "upToDate":
        return t("settings.updates.status.upToDate");
      case "available":
        return update
          ? stripHtml(t("settings.updates.status.available", { version: update.version }))
          : t("settings.updates.status.notChecked");
      case "downloading":
        return update
          ? stripHtml(t("settings.updates.status.installing", { version: update.version }))
          : t("settings.updates.status.checking");
      case "ready":
        return update
          ? stripHtml(t("settings.updates.status.available", { version: update.version }))
          : t("settings.updates.status.upToDate");
      case "installing":
        return update
          ? stripHtml(t("settings.updates.status.installing", { version: update.version }))
          : t("settings.updates.status.checking");
      case "error":
        return updateError() ?? t("toasts.update.checkFailed.title");
      default:
        return t("settings.updates.status.notChecked");
    }
  });

  const statusBadgeLabel = computed(() => {
    switch (updateStatus()) {
      case "upToDate":
        return t("steamFrame.details.upToDate");
      case "checking":
        return t("settings.updates.status.checking");
      case "available":
      case "ready":
        return t("comp.update-modal.title");
      case "downloading":
      case "installing":
        return t("steamFrame.details.updating");
      case "error":
        return t("toasts.update.installFailed.title");
      case "disabled":
        return channelLabel();
      default:
        return t("settings.updates.title");
    }
  });

  return (
    <Pane scrollable testID="settings-updates-page">
      <SectionHeader
        title={t("settings.updates.title")}
        icon="download"
        badge={<Badge testID="updates-version-badge" label={`v${info.version}`} tone="primary" />}
      />

      <If when={!updaterSupported || updateStatus() === "disabled"}>
        <Alert
          testID="updates-disabled-alert"
          tone="info"
          title={channelLabel()}
          description={
            isSteamBuild
              ? t("settings.updates.status.STEAM")
              : t("settings.updates.status.DEV")
          }
        />
      </If>

      <If when={updateError() !== null}>
        <Alert
          testID="updates-error-alert"
          tone="destructive"
          title={t("toasts.update.installFailed.title")}
          description={updateError() ?? ""}
        />
      </If>

      <Card testID="updates-status-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row flex-wrap items-center gap-2">
              <CardTitle>{`OyasumiVR v${info.version}`}</CardTitle>
              <Badge testID="updates-flavour-badge" label={channelLabel()} tone="secondary" />
              <Badge label={info.os} tone="default" />
            </View>
            <Badge
              testID="updates-status-badge"
              label={statusBadgeLabel()}
              tone={statusTone(updateStatus())}
            />
          </View>
          <CardDescription testID="updates-status-message">{statusMessage()}</CardDescription>
        </CardHeader>
        <CardContent>
          <If when={updateStatus() === "checking" || updateStatus() === "installing"}>
            <Spinner label={statusMessage()} />
          </If>

          <If when={updateStatus() === "downloading" && updateProgress() !== null}>
            <View testID="updates-progress-box" class="gap-1.5">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {updateProgress()?.total
                    ? `${formatBytes(updateProgress()?.received)} / ${formatBytes(updateProgress()?.total)}`
                    : formatBytes(updateProgress()?.received)}
                </Text>
                <If when={Boolean(updateProgress()?.total)}>
                  <Text class="font-mono text-(length:--type-xs) tabular-nums text-foreground">
                    {`${progressPercent()}%`}
                  </Text>
                </If>
              </View>
              <View class="h-2 w-full flex-row overflow-hidden rounded-full bg-surface-3">
                <View class="h-full bg-primary" style={{ flex: progressPercent() }} />
                <View style={{ flex: Math.max(0, 100 - progressPercent()) }} />
              </View>
            </View>
          </If>

          <Divider />

          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="updates-check-btn"
              variant="secondary"
              icon="refresh"
              loading={updateStatus() === "checking"}
              disabled={!updaterSupported || isBusy()}
              label={
                updateStatus() === "upToDate"
                  ? t("settings.updates.checkAgain")
                  : t("settings.updates.checkForUpdates")
              }
              onPress={() => {
                void checkForAppUpdate({ reportFailure: true });
              }}
            />

            <If when={availableUpdate() !== null}>
              <If
                when={availableUpdate()?.canInstall !== false}
                else={
                  <Button
                    testID="updates-open-url-btn"
                    variant="primary"
                    icon="external-link"
                    label={t("settings.updates.install", {
                      version: availableUpdate()?.version ?? "",
                    })}
                    onPress={() => {
                      const url = availableUpdate()?.url;
                      if (url) void openUrl(url);
                    }}
                  />
                }
              >
                <Button
                  testID="updates-install-btn"
                  variant="primary"
                  icon="download"
                  loading={updateStatus() === "downloading" || updateStatus() === "installing"}
                  disabled={!updaterSupported || isBusy()}
                  label={t("settings.updates.install", {
                    version: availableUpdate()?.version ?? "",
                  })}
                  onPress={() => {
                    void downloadAndInstallAppUpdate();
                  }}
                />
              </If>
            </If>
          </View>
        </CardContent>
      </Card>

      <If when={Boolean(availableUpdate()?.notes)}>
        <Card testID="updates-notes-card">
          <CardHeader>
            <CardTitle>
              {`${t("settings.updates.changelog")} — v${availableUpdate()?.version ?? ""}`}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Text class="text-(length:--type-sm) text-foreground">
              {availableUpdate()?.notes ?? ""}
            </Text>
          </CardContent>
        </Card>
      </If>
    </Pane>
  );
}
