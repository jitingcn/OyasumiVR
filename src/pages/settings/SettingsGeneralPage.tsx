import { cleanup, computed, effect, signal, Text, untracked, View } from "nsh";
import { LOCALE_METADATA, normalizeLocale, t, type LocaleCode } from "../../i18n";
import {
  APP_SETTINGS_DEFAULT,
  OVRInputEventAction,
  OVRInputEventActionSet,
  TELEMETRY_SETTINGS_DEFAULT,
  type AppSettings,
  type ExecutableReferenceStatus,
} from "../../models";
import {
  appSettings,
  cnComplianceMode,
  disableElevatedFeatures,
  elevatedSidecarActive,
  elevatedSidecarOperation,
  enableElevatedFeatures,
  getOpenvrActionBindings,
  lighthouseConsoleStatus,
  onQuitRequested,
  openSteamVRBindingConfiguration,
  openvrDashboardVisible,
  openvrDevices,
  openvrStatus,
  setLighthouseConsolePath,
  setStartWithSteamVR,
  showToast,
  telemetrySettings,
  updateAppSettings,
  updateTelemetrySettings,
} from "../../services";
import {
  Alert,
  Button,
  ControllerBindingControl,
  Divider,
  FlagIcon,
  Icon,
  IconButton,
  Input,
  LanguagePickerModal,
  Pane,
  SegmentedControl,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  Spinner,
  Switch,
  type AlertTone,
  type ControllerBindingError,
  type ControllerBindingInfo,
  type SegmentedOption,
  type SelectItem,
} from "../../ui";
import { stripHtml, type SettingsPageProps } from "./shared";

type SleepStartupBehaviour = AppSettings["sleepModeStartupBehaviour"];
type LighthouseOffMode = "sleep" | "standby";

function startupBehaviourDescription(value: string): string {
  switch (value) {
    case "ACTIVE":
      return t("settings.general.sleepMode.startupBehaviour.option.enabled.description");
    case "INACTIVE":
      return t("settings.general.sleepMode.startupBehaviour.option.disabled.description");
    case "PERSIST":
    default:
      return t("settings.general.sleepMode.startupBehaviour.option.persist.description");
  }
}

function lighthouseConsoleAlertMeta(
  status: ExecutableReferenceStatus
): { tone: AlertTone; message: string; checking: boolean } | null {
  switch (status) {
    case "CHECKING":
      return {
        tone: "info",
        message: stripHtml(t("settings.general.lighthouseConsole.status.CHECKING")),
        checking: true,
      };
    case "SUCCESS":
      return {
        tone: "success",
        message: stripHtml(t("settings.general.lighthouseConsole.status.SUCCESS")),
        checking: false,
      };
    case "NOT_FOUND":
      return {
        tone: "destructive",
        message: stripHtml(t("settings.general.lighthouseConsole.status.NOT_FOUND")),
        checking: false,
      };
    case "INVALID_EXECUTABLE":
      return {
        tone: "destructive",
        message: stripHtml(t("settings.general.lighthouseConsole.status.INVALID_EXECUTABLE")),
        checking: false,
      };
    case "PERMISSION_DENIED":
      return {
        tone: "destructive",
        message: stripHtml(t("settings.general.lighthouseConsole.status.PERMISSION_DENIED")),
        checking: false,
      };
    case "INVALID_FILENAME":
      return {
        tone: "destructive",
        message: stripHtml(t("settings.general.lighthouseConsole.status.INVALID_FILENAME")),
        checking: false,
      };
    case "UNKNOWN_ERROR":
      return {
        tone: "destructive",
        message: stripHtml(t("settings.general.lighthouseConsole.status.UNKNOWN_ERROR")),
        checking: false,
      };
    default:
      return null;
  }
}

function elevatedEnableErrorMessage(result: string): string {
  switch (result) {
    case "notSupported":
      return t("settings.general.adminPrivileges.errors.notSupported");
    case "promptDeclined":
      return t("settings.general.adminPrivileges.errors.promptDeclined");
    case "taskFailed":
      return t("settings.general.adminPrivileges.errors.taskFailed");
    case "installFailed":
    default:
      return t("settings.general.adminPrivileges.errors.installFailed");
  }
}

export function SettingsGeneralPage(_props: SettingsPageProps) {
  const defaults = APP_SETTINGS_DEFAULT;
  const telemetryDefaults = TELEMETRY_SETTINGS_DEFAULT;

  const languagePickerOpen = signal(false);
  const pathDraft = signal<string | null>(null);
  const polledBinding = signal<ControllerBindingInfo | null>(null);
  const polledError = signal<ControllerBindingError | null>(null);

  let consoleDebounceTimer: number | undefined;

  const activeLanguage = computed(() => normalizeLocale(appSettings().userLanguage));
  const consolePathValue = computed(() => pathDraft() ?? appSettings().lighthouseConsolePath);
  const consoleAlert = computed(() =>
    lighthouseConsoleAlertMeta(pathDraft() === null ? lighthouseConsoleStatus() : "CHECKING")
  );

  const hasLeftHand = computed(() =>
    openvrDevices().some((d) => d.class === "Controller" && d.role === "LeftHand")
  );
  const hasRightHand = computed(() =>
    openvrDevices().some((d) => d.class === "Controller" && d.role === "RightHand")
  );
  const activeBinding = computed<ControllerBindingInfo | null>(() =>
    openvrStatus() === "INITIALIZED" ? polledBinding() : null
  );
  const bindingError = computed<ControllerBindingError | null>(() =>
    openvrStatus() !== "INITIALIZED" ? "STEAMVR_INACTIVE" : polledError()
  );

  const elevatedChecked = computed(() => {
    const op = elevatedSidecarOperation();
    if (op === "disabling") return false;
    if (op === "enabling") return true;
    return appSettings().elevatedFeaturesEnabled || elevatedSidecarActive();
  });

  const startupBehaviourItems = computed<SelectItem[]>(() => [
    {
      value: "PERSIST",
      title: t("settings.general.sleepMode.startupBehaviour.option.persist.title"),
    },
    {
      value: "ACTIVE",
      title: t("settings.general.sleepMode.startupBehaviour.option.enabled.title"),
    },
    {
      value: "INACTIVE",
      title: t("settings.general.sleepMode.startupBehaviour.option.disabled.title"),
    },
  ]);

  const lighthouseOffOptions = computed<SegmentedOption<LighthouseOffMode>[]>(() => [
    {
      value: "sleep",
      label: t("settings.general.lighthousePowerControl.powerOffMode.sleep.title"),
    },
    {
      value: "standby",
      label: t("settings.general.lighthousePowerControl.powerOffMode.standby.title"),
    },
  ]);

  effect(() => {
    const status = openvrStatus();
    if (status !== "INITIALIZED") return;

    let cancelled = false;
    let generation = 0;

    const refreshBindings = async () => {
      const currentGen = ++generation;
      try {
        const bindings = await getOpenvrActionBindings(
          OVRInputEventActionSet.Main,
          OVRInputEventAction.OpenOverlay
        );
        if (cancelled || currentGen !== generation) return;
        if (bindings.length > 0) {
          const first = bindings[0];
          polledBinding.set({
            localizedControllerType: first.localizedControllerType,
            localizedHand: first.localizedHand,
            localizedInputSource: first.localizedInputSource,
            slotName: first.slotName,
          });
          polledError.set(null);
          return;
        }

        polledBinding.set(null);
        const controllers = untracked(() =>
          openvrDevices().filter((d) => d.class === "Controller")
        );
        const left = controllers.some((d) => d.role === "LeftHand");
        const right = controllers.some((d) => d.role === "RightHand");
        if (controllers.length === 0) {
          polledError.set("NO_CONTROLLERS");
        } else if (!left || !right) {
          polledError.set("MISSING_CONTROLLER");
        } else if (untracked(() => openvrDashboardVisible())) {
          polledError.set("DASHBOARD_OPEN");
        } else {
          polledError.set("UNKNOWN");
        }
      } catch {
        if (!cancelled && currentGen === generation) {
          polledBinding.set(null);
          polledError.set("LOOKUP_FAILED");
        }
      }
    };

    void refreshBindings();
    const timer = setInterval(() => {
      void refreshBindings();
    }, 1000);

    cleanup(() => {
      cancelled = true;
      clearInterval(timer);
    });
  });

  const handleLanguageSelect = (code: LocaleCode) => {
    updateAppSettings({
      userLanguage: code,
      userLanguagePicked: true,
    });
  };

  const commitConsolePath = (path: string) => {
    clearTimeout(consoleDebounceTimer);
    consoleDebounceTimer = undefined;
    if (path !== appSettings().lighthouseConsolePath) {
      updateAppSettings({ lighthouseConsolePath: path });
    }
    pathDraft.set(null);
  };

  const flushConsolePath = () => {
    const path = pathDraft();
    if (path !== null) commitConsolePath(path);
  };

  const handleConsolePathInput = (value: string) => {
    pathDraft.set(value);
    clearTimeout(consoleDebounceTimer);
    consoleDebounceTimer = setTimeout(flushConsolePath, 500);
  };

  const unsubscribe = onQuitRequested(flushConsolePath);
  cleanup(() => {
    unsubscribe();
    flushConsolePath();
  });

  const handleElevatedToggle = async (enable: boolean) => {
    if (elevatedSidecarOperation() !== "idle") return;
    if (enable) {
      const result = await enableElevatedFeatures(true);
      if (result.result !== "ok") {
        showToast(t("settings.general.adminPrivileges.dialogs.enableFailed.title"), {
          description: elevatedEnableErrorMessage(result.result),
          tone: "destructive",
          timeout: 6000,
        });
      }
    } else {
      const result = await disableElevatedFeatures();
      if (result.result !== "ok") {
        showToast(t("settings.general.adminPrivileges.dialogs.disableFailed.title"), {
          description: t("settings.general.adminPrivileges.errors.cleanupFailed"),
          tone: "destructive",
          timeout: 6000,
        });
      }
    }
  };

  return (
    <Pane title={t("settings.general.title")} scrollable testID="settings-general-page">
      {/* 1. General */}
      <SettingCategory title={t("settings.general.general.title")} testID="general-language-card">
        <SettingList>
          <SettingRow
            title={t("settings.general.language.title")}
            description={t("settings.general.language.description")}
          >
            <Button
              testID="general-language-select"
              variant="outline"
              accessibilityLabel={t("settings.general.language.title")}
              class="min-w-[220px] justify-between px-3"
              onPress={() => languagePickerOpen.set(true)}
            >
              <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                <FlagIcon
                  code={activeLanguage()}
                  cnCompliance={cnComplianceMode()}
                  width={20}
                  height={15}
                />
                <Text class="truncate text-(length:--type-sm) font-normal text-foreground">
                  {LOCALE_METADATA[activeLanguage()].nativeName}
                </Text>
              </View>
              <Icon name="chevron-down" size={14} mono tone="muted-foreground" />
            </Button>
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 2. Sleep Mode */}
      <SettingCategory
        title={t("settings.general.sleepMode.title")}
        testID="general-sleep-mode-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.general.sleepMode.startupBehaviour.title")}
            description={t("settings.general.sleepMode.startupBehaviour.description")}
            stackedAction
            onResetDefault={
              appSettings().sleepModeStartupBehaviour !== defaults.sleepModeStartupBehaviour
                ? () =>
                    updateAppSettings({
                      sleepModeStartupBehaviour: defaults.sleepModeStartupBehaviour,
                    })
                : undefined
            }
          >
            <Select
              testID="general-sleep-startup-select"
              accessibilityLabel={t("settings.general.sleepMode.startupBehaviour.title")}
              items={startupBehaviourItems()}
              value={appSettings().sleepModeStartupBehaviour}
              renderItem={(entry) => (
                <View class="gap-0.5">
                  <Text class="text-(length:--type-sm) font-medium text-popover-foreground">
                    {entry.title}
                  </Text>
                  <Text class="text-(length:--type-xs) text-muted-foreground">
                    {startupBehaviourDescription(entry.value)}
                  </Text>
                </View>
              )}
              onChange={(event) => {
                if (
                  event.value === "PERSIST" ||
                  event.value === "ACTIVE" ||
                  event.value === "INACTIVE"
                ) {
                  updateAppSettings({
                    sleepModeStartupBehaviour: event.value as SleepStartupBehaviour,
                  });
                }
              }}
              class="w-56"
            />
            <Text
              testID="general-sleep-startup-description"
              class="text-(length:--type-xs) text-muted-foreground"
            >
              {startupBehaviourDescription(appSettings().sleepModeStartupBehaviour)}
            </Text>
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 3. System Tray */}
      <SettingCategory
        title={t("settings.general.systemTray.title")}
        testID="general-system-tray-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.general.systemTray.close.label")}
            description={t("settings.general.systemTray.close.description")}
            onResetDefault={
              appSettings().exitInSystemTray !== defaults.exitInSystemTray
                ? () => updateAppSettings({ exitInSystemTray: defaults.exitInSystemTray })
                : undefined
            }
          >
            <Switch
              testID="general-exit-tray-switch"
              accessibilityLabel={t("settings.general.systemTray.close.label")}
              checked={appSettings().exitInSystemTray}
              onChange={(event) => updateAppSettings({ exitInSystemTray: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.systemTray.start.label")}
            description={t("settings.general.systemTray.start.description")}
            onResetDefault={
              appSettings().startInSystemTray !== defaults.startInSystemTray
                ? () => updateAppSettings({ startInSystemTray: defaults.startInSystemTray })
                : undefined
            }
          >
            <Switch
              testID="general-start-tray-switch"
              accessibilityLabel={t("settings.general.systemTray.start.label")}
              checked={appSettings().startInSystemTray}
              onChange={(event) => updateAppSettings({ startInSystemTray: event.checked })}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 4. Overlay */}
      <SettingCategory title={t("settings.general.overlay.title")} testID="general-overlay-card">
        <SettingList>
          <SettingRow
            title={t("settings.general.overlay.overlayMenu.title")}
            description={t("settings.general.overlay.overlayMenu.description")}
            onResetDefault={
              appSettings().overlayMenuEnabled !== defaults.overlayMenuEnabled
                ? () => updateAppSettings({ overlayMenuEnabled: defaults.overlayMenuEnabled })
                : undefined
            }
          >
            <Switch
              testID="general-overlay-enabled-switch"
              accessibilityLabel={t("settings.general.overlay.overlayMenu.title")}
              checked={appSettings().overlayMenuEnabled}
              onChange={(event) => updateAppSettings({ overlayMenuEnabled: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.overlay.binding.title")}
            description={t("settings.general.overlay.binding.description")}
          >
            <ControllerBindingControl
              testID="general-overlay-binding-control"
              binding={activeBinding()}
              error={bindingError()}
              hasLeftHand={hasLeftHand()}
              hasRightHand={hasRightHand()}
              disabled={openvrStatus() !== "INITIALIZED"}
              onOpenDesktop={() => {
                void openSteamVRBindingConfiguration(true);
              }}
              onOpenVr={() => {
                void openSteamVRBindingConfiguration(false);
              }}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.overlay.onlyOpenMenuWhenVRChatRunning.title")}
            description={t("settings.general.overlay.onlyOpenMenuWhenVRChatRunning.description")}
            onResetDefault={
              appSettings().overlayMenuOnlyOpenWhenVRChatIsRunning !==
              defaults.overlayMenuOnlyOpenWhenVRChatIsRunning
                ? () =>
                    updateAppSettings({
                      overlayMenuOnlyOpenWhenVRChatIsRunning:
                        defaults.overlayMenuOnlyOpenWhenVRChatIsRunning,
                    })
                : undefined
            }
          >
            <Switch
              testID="general-overlay-vrc-only-switch"
              accessibilityLabel={t("settings.general.overlay.onlyOpenMenuWhenVRChatRunning.title")}
              checked={appSettings().overlayMenuOnlyOpenWhenVRChatIsRunning}
              onChange={(event) =>
                updateAppSettings({ overlayMenuOnlyOpenWhenVRChatIsRunning: event.checked })
              }
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 5. Lighthouse Power Control */}
      <SettingCategory
        title={t("settings.general.lighthousePowerControl.title")}
        testID="general-lighthouse-power-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.general.lighthousePowerControl.enable.title")}
            description={t("settings.general.lighthousePowerControl.enable.description")}
            onResetDefault={
              appSettings().lighthousePowerControl !== defaults.lighthousePowerControl
                ? () =>
                    updateAppSettings({
                      lighthousePowerControl: defaults.lighthousePowerControl,
                    })
                : undefined
            }
          >
            <Switch
              testID="general-lighthouse-control-switch"
              accessibilityLabel={t("settings.general.lighthousePowerControl.enable.title")}
              checked={appSettings().lighthousePowerControl}
              onChange={(event) => updateAppSettings({ lighthousePowerControl: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.lighthousePowerControl.powerOffMode.title")}
            description={t("settings.general.lighthousePowerControl.powerOffMode.description")}
            onResetDefault={
              appSettings().lighthousePowerOffState !== defaults.lighthousePowerOffState
                ? () =>
                    updateAppSettings({
                      lighthousePowerOffState: defaults.lighthousePowerOffState,
                    })
                : undefined
            }
          >
            <SegmentedControl
              testID="general-lighthouse-off-mode"
              value={appSettings().lighthousePowerOffState === "standby" ? "standby" : "sleep"}
              options={lighthouseOffOptions()}
              onChange={(event) => updateAppSettings({ lighthousePowerOffState: event.value })}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 6. Start & Stop */}
      <SettingCategory
        title={t("settings.general.startStop.title")}
        testID="general-start-stop-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.general.startWithSteamVR.label")}
            description={t("settings.general.startWithSteamVR.description")}
            onResetDefault={
              appSettings().startWithSteamVR !== defaults.startWithSteamVR
                ? () => {
                    void setStartWithSteamVR(defaults.startWithSteamVR);
                  }
                : undefined
            }
          >
            <Switch
              testID="general-start-steamvr-switch"
              accessibilityLabel={t("settings.general.startWithSteamVR.label")}
              checked={appSettings().startWithSteamVR}
              onChange={(event) => {
                void setStartWithSteamVR(event.checked);
              }}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.stopWithSteamVR.label")}
            description={t("settings.general.stopWithSteamVR.description")}
            onResetDefault={
              appSettings().quitWithSteamVR !== defaults.quitWithSteamVR
                ? () => updateAppSettings({ quitWithSteamVR: defaults.quitWithSteamVR })
                : undefined
            }
          >
            <Switch
              testID="general-quit-steamvr-switch"
              accessibilityLabel={t("settings.general.stopWithSteamVR.label")}
              checked={appSettings().quitWithSteamVR}
              onChange={(event) => updateAppSettings({ quitWithSteamVR: event.checked })}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 7. Lighthouse Console */}
      <SettingCategory
        title={t("settings.general.lighthouseConsole.title")}
        description={stripHtml(t("settings.general.lighthouseConsole.description"))}
        testID="general-lighthouse-console-card"
        headerEnd={
          <If when={consolePathValue() !== defaults.lighthouseConsolePath}>
            <IconButton
              testID="general-lighthouse-console-reset-btn"
              icon="undo"
              size="sm"
              variant="ghost"
              accessibilityLabel={t("shared.common.resetToDefault")}
              onPress={() => {
                commitConsolePath(defaults.lighthouseConsolePath);
              }}
            />
          </If>
        }
      >
        <View class="gap-2">
          <View class="flex-row items-center gap-2">
            <Input
              testID="general-lighthouse-console-path-input"
              accessibilityLabel={t("settings.general.lighthouseConsole.title")}
              class="min-w-0 flex-1 font-mono"
              value={consolePathValue()}
              onChange={(event) => handleConsolePathInput(event.value)}
              onSubmit={flushConsolePath}
              onBlur={flushConsolePath}
            />
            <IconButton
              testID="general-lighthouse-console-validate-btn"
              icon="folder"
              variant="secondary"
              accessibilityLabel={t("settings.general.lighthouseConsole.title")}
              onPress={() => {
                if (pathDraft() !== null) flushConsolePath();
                else if (lighthouseConsoleStatus() !== "CHECKING") {
                  void setLighthouseConsolePath(consolePathValue(), false);
                }
              }}
            />
          </View>
          <If when={consoleAlert() !== null}>
            <Alert
              testID="general-lighthouse-console-status-alert"
              tone={consoleAlert()!.tone}
              description={consoleAlert()!.message}
              action={consoleAlert()!.checking ? <Spinner size="sm" /> : undefined}
            />
          </If>
        </View>
        <SettingList>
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
              testID="general-lighthouse-delay-switch"
              accessibilityLabel={t("settings.general.lighthouseConsole.powerOffDelay.title")}
              checked={appSettings().lighthousePowerOffDelay}
              onChange={(event) => updateAppSettings({ lighthousePowerOffDelay: event.checked })}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 8. Administrative Permissions */}
      <SettingCategory
        title={t("settings.general.adminPrivileges.title")}
        testID="general-admin-privileges-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.general.adminPrivileges.label")}
            description={t("settings.general.adminPrivileges.description")}
          >
            <If when={elevatedSidecarOperation() !== "idle"}>
              <Spinner testID="general-admin-privileges-spinner" size="sm" />
            </If>
            <Switch
              testID="general-admin-privileges-switch"
              accessibilityLabel={t("settings.general.adminPrivileges.label")}
              disabled={elevatedSidecarOperation() !== "idle"}
              checked={elevatedChecked()}
              onChange={(event) => {
                void handleElevatedToggle(event.checked);
              }}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      {/* 9. Telemetry */}
      <SettingCategory
        title={t("settings.general.telemetry.title")}
        testID="general-telemetry-card"
      >
        <SettingList>
          <SettingRow
            title={t("settings.general.telemetry.label")}
            description={stripHtml(t("settings.general.telemetry.description"))}
            onResetDefault={
              telemetrySettings().enabled !== telemetryDefaults.enabled
                ? () => {
                    void updateTelemetrySettings({ enabled: telemetryDefaults.enabled });
                  }
                : undefined
            }
          >
            <Switch
              testID="general-telemetry-switch"
              accessibilityLabel={t("settings.general.telemetry.label")}
              checked={telemetrySettings().enabled}
              onChange={(event) => {
                void updateTelemetrySettings({ enabled: event.checked });
              }}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>

      <LanguagePickerModal
        testID="general-language-picker-modal"
        open={languagePickerOpen()}
        currentLocale={activeLanguage()}
        cnCompliance={cnComplianceMode()}
        onSelect={handleLanguageSelect}
        onOpenChange={(event) => languagePickerOpen.set(event.open)}
      />
    </Pane>
  );
}
