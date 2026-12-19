import { computed, openUrl, resource, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  clearEventLog,
  clearMqttSettingsUntilRestart,
  clearStoreData,
  createStoreCheckpoint,
  disconnectPulsoid,
  forgetAllVrchatProfiles,
  invokeCore,
  listStoreCheckpoints,
  MQTT_SETTINGS_KEYS,
  navigateTo,
  requestRestart,
  restoreStoreCheckpoint,
  SETTINGS_KEY_PULSOID_API,
  SETTINGS_KEY_TELEMETRY_SETTINGS,
  SETTINGS_KEY_VRCHAT_API,
  showToast,
  stopMqttService,
  storeRecoveryFallbacks,
  type StoreCheckpointMetadata,
} from "../../services";
import {
  Alert,
  AlertDialog,
  Badge,
  Button,
  Checkbox,
  Dialog,
  Divider,
  EmptyState,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Spinner,
} from "../../ui";
import { formatBytes, type SettingsPageProps } from "./shared";

const TRANSLATION_WIKI_URL = "https://github.com/Raphiiko/OyasumiVR/wiki/Adding-Translations";

type PersistentDataCategory =
  | "appSettings"
  | "automationSettings"
  | "vrcData"
  | "integrations"
  | "appCache"
  | "imageCache"
  | "eventLog"
  | "logs"
  | "miscData";

const PERSISTENT_DATA_CATEGORIES: readonly PersistentDataCategory[] = [
  "appSettings",
  "automationSettings",
  "vrcData",
  "integrations",
  "appCache",
  "imageCache",
  "eventLog",
  "logs",
  "miscData",
];

const SETTINGS_KEYS: Partial<Record<PersistentDataCategory, string[]>> = {
  appSettings: ["APP_SETTINGS"],
  automationSettings: ["AUTOMATION_CONFIGS", "SLEEP_MODE"],
  vrcData: [SETTINGS_KEY_VRCHAT_API],
  integrations: [SETTINGS_KEY_PULSOID_API],
  miscData: ["THEMING_SETTINGS", SETTINGS_KEY_TELEMETRY_SETTINGS, "DEVICE_MANAGER", "STEAM_FRAME_PAIRING"],
};

function categoryTitle(category: PersistentDataCategory): string {
  switch (category) {
    case "appSettings":
      return t("settings.translationAndData.persistentData.dataType.appSettings.title");
    case "automationSettings":
      return t("settings.translationAndData.persistentData.dataType.automationSettings.title");
    case "vrcData":
      return t("settings.translationAndData.persistentData.dataType.vrcData.title");
    case "integrations":
      return t("settings.translationAndData.persistentData.dataType.integrations.title");
    case "appCache":
      return t("settings.translationAndData.persistentData.dataType.appCache.title");
    case "imageCache":
      return t("settings.translationAndData.persistentData.dataType.imageCache.title");
    case "eventLog":
      return t("settings.translationAndData.persistentData.dataType.eventLog.title");
    case "logs":
      return t("settings.translationAndData.persistentData.dataType.logs.title");
    case "miscData":
      return t("settings.translationAndData.persistentData.dataType.miscData.title");
  }
}

function categoryDescription(category: PersistentDataCategory): string {
  switch (category) {
    case "appSettings":
      return t("settings.translationAndData.persistentData.dataType.appSettings.description");
    case "automationSettings":
      return t("settings.translationAndData.persistentData.dataType.automationSettings.description");
    case "vrcData":
      return t("settings.translationAndData.persistentData.dataType.vrcData.description");
    case "integrations":
      return t("settings.translationAndData.persistentData.dataType.integrations.description");
    case "appCache":
      return t("settings.translationAndData.persistentData.dataType.appCache.description");
    case "imageCache":
      return t("settings.translationAndData.persistentData.dataType.imageCache.description");
    case "eventLog":
      return t("settings.translationAndData.persistentData.dataType.eventLog.description");
    case "logs":
      return t("settings.translationAndData.persistentData.dataType.logs.description");
    case "miscData":
      return t("settings.translationAndData.persistentData.dataType.miscData.description");
  }
}

export async function clearSelectedSettings(targets: PersistentDataCategory[]): Promise<void> {
  const keys = PERSISTENT_DATA_CATEGORIES.every((category) => targets.includes(category))
    ? undefined
    : targets.flatMap((category) => SETTINGS_KEYS[category] ?? []);
  const disconnects: Promise<void>[] = [];
  if (targets.includes("vrcData")) disconnects.push(forgetAllVrchatProfiles());
  if (targets.includes("integrations")) {
    keys?.push(...MQTT_SETTINGS_KEYS);
    disconnects.push(stopMqttService(), disconnectPulsoid());
    clearMqttSettingsUntilRestart();
  }
  const results = await Promise.allSettled(disconnects);
  await clearStoreData("settings", keys);
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

export function SettingsTranslationAndDataPage(props: SettingsPageProps) {
  const checkpointNonce = signal(0);
  const creatingCheckpoint = signal(false);
  const restoringId = signal<string | null>(null);
  const selectedCategories = signal<PersistentDataCategory[]>([]);
  const clearingData = signal(false);
  const clearDialogOpen = signal(false);
  const relaunchDialogOpen = signal(false);
  const relaunchHadPartialFailure = signal(false);

  const checkpoints = resource<number, StoreCheckpointMetadata[]>(
    checkpointNonce,
    async () => {
      try {
        return await listStoreCheckpoints("settings");
      } catch (error) {
        showToast(t("toasts.persistentData.failed.title"), {
          description: error instanceof Error ? error.message : String(error),
          tone: "destructive",
        });
        return [];
      }
    },
    { initialValue: [] }
  );

  const allSelected = computed(() =>
    PERSISTENT_DATA_CATEGORIES.every((cat) => selectedCategories().includes(cat))
  );
  const someSelected = computed(
    () => selectedCategories().length > 0 && !allSelected()
  );

  const selectedItemsSummary = computed(() =>
    selectedCategories()
      .map((category) => `- ${categoryTitle(category)}`)
      .join("\n")
  );

  const navigate = (route: "translationLoader" | "translationEditor") => {
    (props.onNavigate ?? navigateTo)(route);
  };

  const toggleAllCategories = () => {
    if (allSelected()) {
      selectedCategories.set([]);
    } else {
      selectedCategories.set([...PERSISTENT_DATA_CATEGORIES]);
    }
  };

  const toggleCategory = (category: PersistentDataCategory, checked: boolean) => {
    selectedCategories.update((prev) => {
      if (checked) {
        return prev.includes(category) ? prev : [...prev, category];
      }
      return prev.filter((item) => item !== category);
    });
  };

  const handleConfirmClearSelected = async () => {
    const targets = [...selectedCategories()];
    if (targets.length === 0 || clearingData()) return;
    clearingData.set(true);

    const clearSettings = targets.some((category) => SETTINGS_KEYS[category]);
    const needsRelaunch = clearSettings || targets.includes("appCache");

    try {
      const tasks: Promise<unknown>[] = [];
      if (targets.includes("imageCache")) tasks.push(invokeCore("clean_image_cache", { onlyExpired: false }));
      if (targets.includes("logs")) tasks.push(invokeCore("clear_log_files"));
      if (targets.includes("appCache")) tasks.push(clearStoreData("cache"));
      if (targets.includes("eventLog")) tasks.push(clearEventLog());
      if (clearSettings) tasks.push(clearSelectedSettings(targets));

      const settled = await Promise.allSettled(tasks);
      const hadFailures = settled.some((result) => result.status === "rejected");
      selectedCategories.set([]);
      checkpointNonce.update((n) => n + 1);

      if (!needsRelaunch) {
        if (hadFailures) {
          showToast(t("toasts.persistentData.failed.title"), {
            description: t("toasts.persistentData.failed.message"),
            tone: "destructive",
          });
        } else {
          showToast(t("toasts.persistentData.cleared"), { tone: "success" });
        }
      } else {
        relaunchHadPartialFailure.set(hadFailures);
        relaunchDialogOpen.set(true);
      }
    } finally {
      clearingData.set(false);
    }
  };

  const handleRelaunchAcknowledge = async () => {
    try {
      await requestRestart();
      relaunchDialogOpen.set(false);
    } catch {
      relaunchHadPartialFailure.set(true);
    }
  };

  const handleCreateCheckpoint = async () => {
    if (creatingCheckpoint()) return;
    creatingCheckpoint.set(true);
    try {
      const created = await createStoreCheckpoint("settings", "manual");
      if (created) {
        showToast("Checkpoint created", {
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
        await requestRestart();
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

  return (
    <Pane
      title={t("settings.translationAndData.title")}
      scrollable
      testID="settings-translation-data-page"
    >
      {/* 1. Language & Translation */}
      <SettingCategory
        title={t("settings.translationAndData.translation.title")}
        testID="translation-tools-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.translationAndData.translation.loadFile.title")}
            description={t("settings.translationAndData.translation.loadFile.description")}
          >
            <Button
              testID="nav-translation-loader-btn"
              variant="primary"
              size="sm"
              icon="file-open"
              label={t("settings.translationAndData.translation.loadFile.action")}
              onPress={() => navigate("translationLoader")}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.translationAndData.translation.contribute.title")}
            description={t("settings.translationAndData.translation.contribute.description")}
          >
            <Button
              testID="translation-contribute-btn"
              variant="primary"
              size="sm"
              icon="external-link"
              label={t("settings.translationAndData.translation.contribute.docs")}
              onPress={() => {
                void openUrl(TRANSLATION_WIKI_URL).catch(() => undefined);
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.translationAndData.translation.editor.title")}
            description={t("settings.translationAndData.translation.editor.description")}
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
        </SettingList>
      </SettingCategory>

      {/* 2. Persistent Data */}
      <SettingCategory
        title={t("settings.translationAndData.persistentData.title")}
        description={t("settings.translationAndData.persistentData.description")}
        testID="persistent-data-card"
        headerEnd={
          <Button
            testID="data-clear-btn"
            variant="secondary"
            size="sm"
            icon="delete"
            loading={clearingData()}
            disabled={selectedCategories().length === 0 || clearingData() || creatingCheckpoint() || restoringId() !== null}
            label={t("settings.translationAndData.persistentData.clearData")}
            onPress={() => clearDialogOpen.set(true)}
          />
        }
      >
        <SettingList>
          <SettingRow
            title={t("settings.translationAndData.persistentData.dataType.all.title")}
            description={t("settings.translationAndData.persistentData.dataType.all.description")}
          >
            <Checkbox
              testID="data-category-all"
              accessibilityLabel={t(
                "settings.translationAndData.persistentData.dataType.all.title"
              )}
              checked={allSelected()}
              indeterminate={someSelected()}
              onChange={toggleAllCategories}
            />
          </SettingRow>

          <SettingRowGroup class="mb-2">
            <Each of={PERSISTENT_DATA_CATEGORIES} key={(cat) => cat}>
              {(category, index) => (
                <View>
                  <If when={index() > 0}>
                    <Divider />
                  </If>
                  <SettingRow
                    compact
                    title={categoryTitle(category())}
                    description={categoryDescription(category())}
                  >
                    <Checkbox
                      testID={`data-category-${category()}`}
                      accessibilityLabel={categoryTitle(category())}
                      checked={selectedCategories().includes(category())}
                      onChange={(event) => toggleCategory(category(), event.checked)}
                    />
                  </SettingRow>
                </View>
              )}
            </Each>
          </SettingRowGroup>
        </SettingList>
      </SettingCategory>

      {/* 3. Store Checkpoints */}
      <SettingCategory
        title="Store Checkpoints"
        testID="data-checkpoints-card"
        headerEnd={
          <View class="flex-row items-center gap-2">
            <Badge
              testID="checkpoints-count-badge"
              size="sm"
              label={String(checkpoints().length)}
              tone="secondary"
            />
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
              disabled={clearingData() || restoringId() !== null}
              label="Create Checkpoint"
              onPress={() => {
                void handleCreateCheckpoint();
              }}
            />
          </View>
        }
      >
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
              />
            </If>
          }
        >
          <SettingList testID="checkpoints-list">
            <Each of={checkpoints()} key={(cp) => cp.id}>
              {(cp, index) => (
                <View>
                  <If when={index() > 0}>
                    <Divider />
                  </If>
                  <View
                    testID={`checkpoint-row-${cp().id}`}
                    class="flex-row flex-wrap items-center justify-between gap-3 px-4 py-3"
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
                        {cp().contentSizeBytes !== undefined
                          ? `${cp().createdAt} - ${formatBytes(cp().contentSizeBytes!)}`
                          : cp().createdAt}
                      </Text>
                    </View>
                    <Button
                      testID={`checkpoint-restore-${cp().id}`}
                      variant="outline"
                      size="sm"
                      icon="rotate-ccw"
                      loading={restoringId() === cp().id}
                      disabled={restoringId() !== null || clearingData() || creatingCheckpoint() || cp().contentFileExists === false}
                      label="Restore"
                      onPress={() => {
                        void handleRestoreCheckpoint(cp().id);
                      }}
                    />
                  </View>
                </View>
              )}
            </Each>
          </SettingList>
        </If>
      </SettingCategory>

      <AlertDialog
        testID="data-clear-confirm-dialog"
        open={clearDialogOpen()}
        title={t("settings.translationAndData.persistentData.clearModal.title")}
        description={t("settings.translationAndData.persistentData.clearModal.message", {
          items: selectedItemsSummary(),
        })}
        destructive
        confirmLabel={t("settings.translationAndData.persistentData.clearData")}
        cancelLabel={t("shared.modals.cancel")}
        onConfirm={() => {
          void handleConfirmClearSelected();
        }}
        onOpenChange={(event) => clearDialogOpen.set(event.open)}
      />

      <Dialog
        testID="data-relaunch-dialog"
        open={relaunchDialogOpen()}
        size="sm"
        title={t("settings.translationAndData.persistentData.relaunchModal.title")}
        closeOnEscape={false}
        closeOnBackdropPress={false}
        onOpenChange={(event) => {
          if (!event.open) handleRelaunchAcknowledge();
        }}
        footer={
          <Button
            testID="data-relaunch-confirm-btn"
            variant="primary"
            label={t("settings.translationAndData.persistentData.relaunchModal.relaunch")}
            onPress={handleRelaunchAcknowledge}
          />
        }
      >
        <Text class="text-(length:--type-sm) text-muted-foreground">
          {relaunchHadPartialFailure()
            ? t(
                "settings.translationAndData.persistentData.relaunchModal.partialFailureMessage"
              )
            : t("settings.translationAndData.persistentData.relaunchModal.message")}
        </Text>
      </Dialog>
    </Pane>
  );
}
