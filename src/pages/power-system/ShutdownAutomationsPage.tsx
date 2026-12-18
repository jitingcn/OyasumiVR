import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type DMDeviceType,
  type PowerDownWindowsMode,
} from "../../models";
import {
  automationConfigs,
  cancelShutdownSequence,
  canStartShutdownSequence,
  runShutdownSequence,
  shutdownSequenceCountdown,
  shutdownSequenceRunning,
  shutdownSequenceStage,
  updateAutomationConfig,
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
  Checkbox,
  Divider,
  NumberInput,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Switch,
  Tabs,
  TimeInput,
  type SelectItem,
} from "../../ui";
import { DeviceSelectionControl } from "./DeviceSelectionControl";
import { formatHm, parseHm, toggleSelectionType } from "./shared";

type ShutdownTab = "TRIGGERS" | "SEQUENCE";

const SHUTDOWN_DEVICE_TYPES: readonly DMDeviceType[] = ["CONTROLLER", "TRACKER", "LIGHTHOUSE"];
const POWER_DOWN_MODES: readonly PowerDownWindowsMode[] = [
  "SHUTDOWN",
  "REBOOT",
  "SLEEP",
  "HIBERNATE",
  "LOGOUT",
];

/** Shutdown Sequence view for automatic shutdown triggers and ordered sequence actions. */
export function ShutdownAutomationsPage() {
  const activeTab = signal<ShutdownTab>("TRIGGERS");
  const confirmRunOpen = signal(false);

  const config = computed(() => automationConfigs().SHUTDOWN_AUTOMATIONS);

  const powerDownModeItems = computed<SelectItem[]>(() =>
    POWER_DOWN_MODES.map((mode) => ({
      value: mode,
      title: t(`shutdown-automations.sequence.powerDownWindows.options.${mode}`),
    }))
  );

  const sleepDurationMinutes = computed(() =>
    Math.max(1, Math.round(config().triggerOnSleepDuration / 60_000))
  );

  const aloneDurationMinutes = computed(() =>
    Math.max(1, Math.round(config().triggerWhenAloneDuration / 60_000))
  );

  const stageLabel = computed(() => {
    const stage = shutdownSequenceStage();
    if (stage === "IDLE") return t("shutdown-automations.overlay.title");
    return t(`shutdown-automations.overlay.stage.${stage}`);
  });

  const handleToggleSleepWindow = (enabled: boolean) => {
    const defaults = AUTOMATION_CONFIGS_DEFAULT.SHUTDOWN_AUTOMATIONS;
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      triggerOnSleepActivationWindow: enabled,
      ...(enabled
        ? {}
        : {
            triggerOnSleepActivationWindowStart: [...defaults.triggerOnSleepActivationWindowStart] as [
              number,
              number,
            ],
            triggerOnSleepActivationWindowEnd: [...defaults.triggerOnSleepActivationWindowEnd] as [
              number,
              number,
            ],
          }),
    });
  };

  const handleToggleAloneWindow = (enabled: boolean) => {
    const defaults = AUTOMATION_CONFIGS_DEFAULT.SHUTDOWN_AUTOMATIONS;
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      triggerWhenAloneActivationWindow: enabled,
      ...(enabled
        ? {}
        : {
            triggerWhenAloneActivationWindowStart: [
              ...defaults.triggerWhenAloneActivationWindowStart,
            ] as [number, number],
            triggerWhenAloneActivationWindowEnd: [
              ...defaults.triggerWhenAloneActivationWindowEnd,
            ] as [number, number],
          }),
    });
  };

  return (
    <Pane scrollable testID="shutdown-automations-page">
      <SectionHeader
        icon="power"
        title={t("shutdown-automations.title")}
        description={t("shutdown-automations.description")}
      />

      <If when={shutdownSequenceRunning()}>
        <Alert
          testID="shutdown-running-alert"
          tone="warning"
          icon="alert-triangle"
          title={t("shutdown-automations.overlay.title")}
          description={
            shutdownSequenceCountdown() !== null
              ? `${stageLabel()} (${shutdownSequenceCountdown()}s)`
              : stageLabel()
          }
          action={
            <Button
              testID="shutdown-cancel-running-btn"
              variant="destructive"
              size="sm"
              label={t("shutdown-automations.overlay.cancel")}
              onPress={() => void cancelShutdownSequence("MANUAL")}
            />
          }
        />
      </If>

      <Tabs
        testID="shutdown-automations-tabs"
        value={activeTab()}
        onChange={(e) => activeTab.set(e.value)}
        options={[
          { value: "TRIGGERS", label: t("shutdown-automations.tabs.triggers"), icon: "clock" },
          { value: "SEQUENCE", label: t("shutdown-automations.tabs.settings"), icon: "settings" },
        ]}
      />

      <If when={activeTab() === "TRIGGERS"}>
        <View class="gap-4">
          <Card testID="shutdown-triggers-master-card">
            <CardContent class="gap-0">
              <SettingRow
                icon="power"
                title={t("shutdown-automations.triggers.enabled.title")}
                description={t("shutdown-automations.triggers.enabled.description")}
              >
                <Switch
                  testID="shutdown-triggers-enabled-switch"
                  accessibilityLabel={t("shutdown-automations.triggers.enabled.title")}
                  checked={config().triggersEnabled}
                  onChange={(e) =>
                    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                      triggersEnabled: e.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          <Card testID="shutdown-triggers-list-card">
            <CardHeader>
              <CardTitle>{t("shutdown-automations.triggers.triggers")}</CardTitle>
            </CardHeader>
            <CardContent class="gap-0">
              <SettingRow
                icon="moon"
                title={t("shutdown-automations.triggers.whenAsleep.title")}
                description={t("shutdown-automations.triggers.whenAsleep.description")}
                disabled={!config().triggersEnabled}
                bottom={
                  <If when={config().triggerOnSleep}>
                    <View class="gap-2 border-l-2 border-border pl-4">
                      <SettingRow
                        compact
                        title={t("shutdown-automations.triggers.whenAsleepDuration.title")}
                        description={t("shutdown-automations.triggers.whenAsleepDuration.description")}
                        disabled={!config().triggersEnabled}
                      >
                        <View class="flex-row items-center gap-2">
                          <NumberInput
                            testID="shutdown-sleep-duration-input"
                            accessibilityLabel={t("shutdown-automations.triggers.whenAsleepDuration.title")}
                            size="sm"
                            class="w-32"
                            min={1}
                            max={1440}
                            step={1}
                            disabled={!config().triggersEnabled}
                            value={sleepDurationMinutes()}
                            onChange={(e) => {
                              if (e.value !== null && Number.isFinite(e.value)) {
                                updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                                  triggerOnSleepDuration: Math.max(1, Math.round(e.value)) * 60_000,
                                });
                              }
                            }}
                          />
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {t("shared.time.minutes")}
                          </Text>
                        </View>
                      </SettingRow>

                      <SettingRow
                        compact
                        title={t("shutdown-automations.triggers.whenAsleepTimeWindow.title")}
                        description={t("shutdown-automations.triggers.whenAsleepTimeWindow.description")}
                        disabled={!config().triggersEnabled}
                        bottom={
                          <If when={config().triggerOnSleepActivationWindow}>
                            <View class="flex-row flex-wrap items-center gap-2">
                              <TimeInput
                                testID="shutdown-sleep-window-start"
                                accessibilityLabel={`${t("shutdown-automations.triggers.whenAsleepTimeWindow.title")} start`}
                                size="sm"
                                disabled={!config().triggersEnabled}
                                value={formatHm(config().triggerOnSleepActivationWindowStart)}
                                onChange={(e) =>
                                  updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                                    triggerOnSleepActivationWindowStart: parseHm(
                                      e.value,
                                      config().triggerOnSleepActivationWindowStart
                                    ),
                                  })
                                }
                              />
                              <Text class="text-(length:--type-xs) text-muted-foreground">-</Text>
                              <TimeInput
                                testID="shutdown-sleep-window-end"
                                accessibilityLabel={`${t("shutdown-automations.triggers.whenAsleepTimeWindow.title")} end`}
                                size="sm"
                                disabled={!config().triggersEnabled}
                                value={formatHm(config().triggerOnSleepActivationWindowEnd)}
                                onChange={(e) =>
                                  updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                                    triggerOnSleepActivationWindowEnd: parseHm(
                                      e.value,
                                      config().triggerOnSleepActivationWindowEnd
                                    ),
                                  })
                                }
                              />
                            </View>
                          </If>
                        }
                      >
                        <Switch
                          testID="shutdown-sleep-window-switch"
                          accessibilityLabel={t("shutdown-automations.triggers.whenAsleepTimeWindow.title")}
                          disabled={!config().triggersEnabled}
                          checked={config().triggerOnSleepActivationWindow}
                          onChange={(e) => handleToggleSleepWindow(e.checked)}
                        />
                      </SettingRow>
                    </View>
                  </If>
                }
              >
                <Switch
                  testID="shutdown-trigger-sleep-switch"
                  accessibilityLabel={t("shutdown-automations.triggers.whenAsleep.title")}
                  disabled={!config().triggersEnabled}
                  checked={config().triggerOnSleep}
                  onChange={(e) =>
                    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                      triggerOnSleep: e.checked,
                    })
                  }
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="users"
                title={t("shutdown-automations.triggers.whenAlone.title")}
                description={t("shutdown-automations.triggers.whenAlone.description")}
                disabled={!config().triggersEnabled}
                bottom={
                  <If when={config().triggerWhenAlone}>
                    <View class="gap-2 border-l-2 border-border pl-4">
                      <SettingRow
                        compact
                        title={t("shutdown-automations.triggers.whenAloneDuration.title")}
                        description={t("shutdown-automations.triggers.whenAloneDuration.description")}
                        disabled={!config().triggersEnabled}
                      >
                        <View class="flex-row items-center gap-2">
                          <NumberInput
                            testID="shutdown-alone-duration-input"
                            accessibilityLabel={t("shutdown-automations.triggers.whenAloneDuration.title")}
                            size="sm"
                            class="w-32"
                            min={1}
                            max={1440}
                            step={1}
                            disabled={!config().triggersEnabled}
                            value={aloneDurationMinutes()}
                            onChange={(e) => {
                              if (e.value !== null && Number.isFinite(e.value)) {
                                updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                                  triggerWhenAloneDuration: Math.max(1, Math.round(e.value)) * 60_000,
                                });
                              }
                            }}
                          />
                          <Text class="text-(length:--type-xs) text-muted-foreground">
                            {t("shared.time.minutes")}
                          </Text>
                        </View>
                      </SettingRow>

                      <SettingRow
                        compact
                        title={t("shutdown-automations.triggers.whenAloneTimeWindow.title")}
                        description={t("shutdown-automations.triggers.whenAloneTimeWindow.description")}
                        disabled={!config().triggersEnabled}
                        bottom={
                          <If when={config().triggerWhenAloneActivationWindow}>
                            <View class="flex-row flex-wrap items-center gap-2">
                              <TimeInput
                                testID="shutdown-alone-window-start"
                                accessibilityLabel={`${t("shutdown-automations.triggers.whenAloneTimeWindow.title")} start`}
                                size="sm"
                                disabled={!config().triggersEnabled}
                                value={formatHm(config().triggerWhenAloneActivationWindowStart)}
                                onChange={(e) =>
                                  updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                                    triggerWhenAloneActivationWindowStart: parseHm(
                                      e.value,
                                      config().triggerWhenAloneActivationWindowStart
                                    ),
                                  })
                                }
                              />
                              <Text class="text-(length:--type-xs) text-muted-foreground">-</Text>
                              <TimeInput
                                testID="shutdown-alone-window-end"
                                accessibilityLabel={`${t("shutdown-automations.triggers.whenAloneTimeWindow.title")} end`}
                                size="sm"
                                disabled={!config().triggersEnabled}
                                value={formatHm(config().triggerWhenAloneActivationWindowEnd)}
                                onChange={(e) =>
                                  updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                                    triggerWhenAloneActivationWindowEnd: parseHm(
                                      e.value,
                                      config().triggerWhenAloneActivationWindowEnd
                                    ),
                                  })
                                }
                              />
                            </View>
                          </If>
                        }
                      >
                        <Switch
                          testID="shutdown-alone-window-switch"
                          accessibilityLabel={t("shutdown-automations.triggers.whenAloneTimeWindow.title")}
                          disabled={!config().triggersEnabled}
                          checked={config().triggerWhenAloneActivationWindow}
                          onChange={(e) => handleToggleAloneWindow(e.checked)}
                        />
                      </SettingRow>

                      <SettingRow
                        compact
                        title={t("shutdown-automations.triggers.whenAloneOnlyWhenSleepModeEnabled.title")}
                        description={t(
                          "shutdown-automations.triggers.whenAloneOnlyWhenSleepModeEnabled.description"
                        )}
                        disabled={!config().triggersEnabled}
                      >
                        <Switch
                          testID="shutdown-alone-only-asleep-switch"
                          accessibilityLabel={t(
                            "shutdown-automations.triggers.whenAloneOnlyWhenSleepModeEnabled.title"
                          )}
                          disabled={!config().triggersEnabled}
                          checked={config().triggerWhenAloneOnlyWhenSleepModeActive}
                          onChange={(e) =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              triggerWhenAloneOnlyWhenSleepModeActive: e.checked,
                            })
                          }
                        />
                      </SettingRow>
                    </View>
                  </If>
                }
              >
                <Switch
                  testID="shutdown-trigger-alone-switch"
                  accessibilityLabel={t("shutdown-automations.triggers.whenAlone.title")}
                  disabled={!config().triggersEnabled}
                  checked={config().triggerWhenAlone}
                  onChange={(e) =>
                    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                      triggerWhenAlone: e.checked,
                    })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>
        </View>
      </If>

      <If when={activeTab() === "SEQUENCE"}>
        <View class="gap-4">
          <Alert tone="info" description={t("power-automations.powerManagementWarning")} />

          <If when={!canStartShutdownSequence() && !shutdownSequenceRunning()}>
            <Alert
              testID="shutdown-no-options-alert"
              tone="warning"
              description={t("shutdown-automations.noOptionsSelected")}
            />
          </If>

          <Card testID="shutdown-sequence-card">
            <CardHeader>
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="min-w-0 flex-1 gap-1">
                  <CardTitle>{t("shutdown-automations.sequence.title")}</CardTitle>
                  <CardDescription>
                    {t("shutdown-automations.sequence.powerDownWindows.description")}
                  </CardDescription>
                </View>
                <Button
                  testID="shutdown-run-now-btn"
                  variant="destructive"
                  size="sm"
                  icon="power"
                  disabled={!canStartShutdownSequence()}
                  label={t("shutdown-automations.sequence.run")}
                  onPress={() => confirmRunOpen.set(true)}
                />
              </View>
            </CardHeader>

            <CardContent class="gap-0">
              <SettingRow
                icon="layers"
                title={t("shutdown-automations.sequence.turnOffDevices.title")}
                bottom={
                  <View class="flex-row flex-wrap items-center gap-3 pl-7">
                    <Each of={SHUTDOWN_DEVICE_TYPES} key={(deviceType) => deviceType}>
                      {(deviceType) => (
                        <Checkbox
                          testID={`shutdown-turnoff-${deviceType()}`}
                          label={t(`device-manager.deviceSelector.deviceTypes.${deviceType()}`)}
                          checked={config().turnOffDevices.types.includes(deviceType())}
                          onChange={() =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              turnOffDevices: toggleSelectionType(
                                config().turnOffDevices,
                                deviceType()
                              ),
                            })
                          }
                        />
                      )}
                    </Each>
                  </View>
                }
              >
                <DeviceSelectionControl
                  testID="shutdown-turnoff-devices-btn"
                  allowedTypes={SHUTDOWN_DEVICE_TYPES}
                  selection={config().turnOffDevices}
                  onChange={(selection) =>
                    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                      turnOffDevices: selection,
                    })
                  }
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="power"
                title={t("shutdown-automations.sequence.quitSteamVR.title")}
                description={t("shutdown-automations.sequence.quitSteamVR.description")}
              >
                <Switch
                  testID="shutdown-quit-steamvr-switch"
                  accessibilityLabel={t("shutdown-automations.sequence.quitSteamVR.title")}
                  checked={config().quitSteamVR}
                  onChange={(e) =>
                    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                      quitSteamVR: e.checked,
                    })
                  }
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="monitor"
                title={t("shutdown-automations.sequence.powerDownWindows.title")}
                description={t("shutdown-automations.sequence.powerDownWindows.description")}
              >
                <View class="flex-row items-center gap-2">
                  <If when={config().powerDownWindows}>
                    <Select
                      testID="shutdown-power-down-mode-select"
                      accessibilityLabel={t("shutdown-automations.sequence.powerDownWindows.title")}
                      size="sm"
                      class="w-40"
                      items={powerDownModeItems()}
                      value={config().powerDownWindowsMode}
                      onChange={(e) => {
                        if (e.value) {
                          updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                            powerDownWindowsMode: e.value as PowerDownWindowsMode,
                          });
                        }
                      }}
                    />
                  </If>
                  <Switch
                    testID="shutdown-power-down-switch"
                    accessibilityLabel={t("shutdown-automations.sequence.powerDownWindows.title")}
                    checked={config().powerDownWindows}
                    onChange={(e) =>
                      updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                        powerDownWindows: e.checked,
                      })
                    }
                  />
                </View>
              </SettingRow>
            </CardContent>
          </Card>

          <If when={config().powerDownWindows}>
            <View class="flex-row items-center gap-2">
              <Badge
                testID="shutdown-selected-mode-badge"
                tone="warning"
                icon="power"
                label={t(
                  `shutdown-automations.sequence.powerDownWindows.options.${config().powerDownWindowsMode}`
                )}
              />
            </View>
          </If>
        </View>
      </If>

      <AlertDialog
        testID="shutdown-confirm-dialog"
        open={confirmRunOpen()}
        onOpenChange={(e) => confirmRunOpen.set(e.open)}
        destructive
        title={t("shutdown-automations.confirm-modal.title")}
        description={t("shutdown-automations.confirm-modal.message")}
        confirmLabel={t("shared.modals.confirm")}
        cancelLabel={t("shared.modals.cancel")}
        onConfirm={() => void runShutdownSequence("MANUAL")}
      />
    </Pane>
  );
}
