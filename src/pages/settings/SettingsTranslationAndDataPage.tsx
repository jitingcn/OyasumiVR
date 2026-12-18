import { openUrl, resource, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  createStoreCheckpoint,
  initAppSettings,
  initAutomationConfigs,
  initEventLog,
  initSleepModeState,
  listStoreCheckpoints,
  navigateTo,
  resetAllStores,
  resetAppSettings,
  resetAutomationConfigs,
  restoreStoreCheckpoint,
  showToast,
  storeRecoveryFallbacks,
  type StoreCheckpointMetadata,
} from "../../services";
import {
  Alert,
  AlertDialog,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  EmptyState,
  Pane,
  SectionHeader,
  SettingRow,
  Spinner,
} from "../../ui";
import { formatBytes, type SettingsPageProps } from "./shared";

const TRANSLATION_WIKI_URL = "https://github.com/Raphiiko/OyasumiVR/wiki/Adding-Translations";

export function SettingsTranslationAndDataPage(props: SettingsPageProps) {
  const checkpointNonce = signal(0);
  const creatingCheckpoint = signal(false);
  const restoringId = signal<string | null>(null);
  const resettingAll = signal(false);
  const resetDialogOpen = signal(false);

  const checkpoints = resource<number, StoreCheckpointMetadata[]>(
    checkpointNonce,
    () => listStoreCheckpoints("settings"),
    { initialValue: [] }
  );

  const navigate = (route: "translationLoader" | "translationEditor") => {
    (props.onNavigate ?? navigateTo)(route);
  };

  const handleCreateCheckpoint = async () => {
    if (creatingCheckpoint()) return;
    creatingCheckpoint.set(true);
    try {
      const created = await createStoreCheckpoint("settings", "manual");
      if (created) {
        showToast(t("shared.modals.save"), {
          description: created.id,
          tone: "success",
        });
      } else {
        showToast(t("toasts.persistentData.failed.title"), {
          tone: "destructive",
        });
      }
      checkpointNonce.update((n) => n + 1);
    } finally {
      creatingCheckpoint.set(false);
    }
  };

  const handleRestoreCheckpoint = async (checkpointId: string) => {
    if (restoringId() !== null) return;
    restoringId.set(checkpointId);
    try {
      const ok = await restoreStoreCheckpoint("settings", checkpointId);
      if (ok) {
        initAppSettings();
        initAutomationConfigs();
        initEventLog();
        initSleepModeState();
        showToast(t("shared.common.resetToDefault"), {
          description: checkpointId,
          tone: "success",
        });
      } else {
        showToast(t("toasts.persistentData.failed.title"), {
          description: checkpointId,
          tone: "destructive",
        });
      }
    } catch (err) {
      showToast(t("toasts.persistentData.failed.title"), {
        description: err instanceof Error ? err.message : String(err),
        tone: "destructive",
      });
    } finally {
      restoringId.set(null);
    }
  };

  const handleConfirmResetAll = async () => {
    if (resettingAll()) return;
    resettingAll.set(true);
    try {
      await resetAllStores();
      resetAppSettings();
      resetAutomationConfigs();
      showToast(t("toasts.persistentData.cleared"), {
        tone: "success",
      });
      checkpointNonce.update((n) => n + 1);
    } finally {
      resettingAll.set(false);
    }
  };

  return (
    <Pane scrollable testID="settings-translation-data-page">
      <SectionHeader
        title={t("settings.translationAndData.title")}
        description={t("settings.translationAndData.persistentData.description")}
        icon="database"
      />

      <Card testID="data-checkpoints-card">
        <CardHeader>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row items-center gap-2">
              <CardTitle>{t("settings.translationAndData.persistentData.title")}</CardTitle>
              <Badge
                testID="checkpoints-count-badge"
                label={`${checkpoints().length}`}
                tone="secondary"
              />
            </View>
            <View class="flex-row items-center gap-2">
              <Button
                testID="data-refresh-checkpoints-btn"
                variant="outline"
                size="sm"
                icon="refresh"
                label={t("shared.modals.refresh")}
                onPress={() => checkpointNonce.update((n) => n + 1)}
              />
              <Button
                testID="data-create-checkpoint-btn"
                variant="primary"
                size="sm"
                icon="save"
                loading={creatingCheckpoint()}
                label={t("shared.modals.save")}
                onPress={() => {
                  void handleCreateCheckpoint();
                }}
              />
            </View>
          </View>
          <CardDescription>
            {t("settings.translationAndData.persistentData.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <If when={storeRecoveryFallbacks().length > 0}>
            <Alert
              testID="store-recovery-fallback-alert"
              tone="warning"
              title={t("migration-recovery.title", {
                store: storeRecoveryFallbacks().join(", "),
              })}
              description={t("migration-recovery.message", {
                store: storeRecoveryFallbacks().join(", "),
              })}
            />
          </If>

          <If when={checkpoints.loading() && checkpoints().length === 0}>
            <Spinner />
          </If>

          <If
            when={checkpoints().length > 0}
            else={
              <If when={!checkpoints.loading()}>
                <EmptyState
                  testID="checkpoints-empty-state"
                  icon="database"
                  title={t("shared.common.none")}
                  description={t("settings.translationAndData.persistentData.description")}
                />
              </If>
            }
          >
            <View testID="checkpoints-list" class="gap-2">
              <Each of={checkpoints()} key={(cp) => cp.id}>
                {(cp) => (
                  <View
                    testID={`checkpoint-row-${cp().id}`}
                    class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2.5"
                  >
                    <View class="min-w-0 flex-1 gap-1">
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Text class="font-mono text-(length:--type-sm) font-medium text-foreground">
                          {cp().id}
                        </Text>
                        <Badge label={cp().reason} tone="info" size="sm" />
                        <Badge label={`v${cp().appVersion}`} tone="secondary" size="sm" />
                      </View>
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {cp().sizeBytes !== undefined
                          ? `${cp().createdAt} - ${formatBytes(cp().sizeBytes)}`
                          : cp().createdAt}
                      </Text>
                    </View>
                    <Button
                      testID={`checkpoint-restore-${cp().id}`}
                      variant="outline"
                      size="sm"
                      icon="rotate-ccw"
                      loading={restoringId() === cp().id}
                      disabled={restoringId() !== null}
                      label={t("shared.common.resetToDefault")}
                      onPress={() => {
                        void handleRestoreCheckpoint(cp().id);
                      }}
                    />
                  </View>
                )}
              </Each>
            </View>
          </If>

          <Divider />

          <SettingRow
            title={t("settings.translationAndData.persistentData.dataType.all.title")}
            description={t("settings.translationAndData.persistentData.dataType.all.description")}
            icon="trash"
            iconTone="destructive"
          >
            <Button
              testID="data-reset-all-btn"
              variant="destructive"
              size="sm"
              icon="trash"
              loading={resettingAll()}
              label={t("settings.translationAndData.persistentData.clearData")}
              onPress={() => resetDialogOpen.set(true)}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="translation-tools-card">
        <CardHeader>
          <CardTitle>{t("settings.translationAndData.translation.title")}</CardTitle>
          <CardDescription>
            {t("settings.translationAndData.translation.contribute.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.translationAndData.translation.loadFile.title")}
            description={t("settings.translationAndData.translation.loadFile.description")}
            icon="file-text"
          >
            <Button
              testID="nav-translation-loader-btn"
              variant="secondary"
              size="sm"
              icon="file-text"
              label={t("settings.translationAndData.translation.loadFile.action")}
              onPress={() => navigate("translationLoader")}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.translationAndData.translation.editor.title")}
            description={t("settings.translationAndData.translation.editor.description")}
            icon="edit"
          >
            <Button
              testID="nav-translation-editor-btn"
              variant="primary"
              size="sm"
              icon="edit"
              label={t("settings.translationAndData.translation.editor.action")}
              onPress={() => navigate("translationEditor")}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.translationAndData.translation.contribute.title")}
            description={t("settings.translationAndData.translation.contribute.description")}
            icon="globe"
          >
            <Button
              testID="translation-contribute-btn"
              variant="outline"
              size="sm"
              icon="external-link"
              label={t("settings.translationAndData.translation.contribute.docs")}
              onPress={() => {
                void openUrl(TRANSLATION_WIKI_URL);
              }}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <AlertDialog
        testID="data-reset-confirm-dialog"
        open={resetDialogOpen()}
        title={t("settings.translationAndData.persistentData.clearModal.title")}
        description={t("settings.translationAndData.persistentData.clearModal.message", {
          items: t("settings.translationAndData.persistentData.dataType.all.title"),
        })}
        destructive
        confirmLabel={t("settings.translationAndData.persistentData.clearData")}
        cancelLabel={t("shared.modals.cancel")}
        onConfirm={() => {
          void handleConfirmResetAll();
        }}
        onOpenChange={(event) => resetDialogOpen.set(event.open)}
      />
    </Pane>
  );
}
