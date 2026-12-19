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
  Button,
  Divider,
  DurationInput,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Switch,
  Tabs,
  TimeInput,
  type SelectItem,
} from "../../ui";
import { DeviceSelectionControl } from "./DeviceSelectionControl";
import { EMPTY_DEVICE_SELECTION, formatHm, hasDeviceSelection, parseHm } from "./shared";

type ShutdownTab = "SEQUENCE" | "TRIGGERS";

const SHUTDOWN_DEVICE_TYPES: readonly DMDeviceType[] = ["CONTROLLER", "TRACKER", "LIGHTHOUSE"];
const POWER_DOWN_MODES: readonly PowerDownWindowsMode[] = [
  "SHUTDOWN",
  "REBOOT",
  "SLEEP",
  "HIBERNATE",
  "LOGOUT",
];

function hmEqual(a: [number, number], b: [number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/** Shutdown Sequence view for ordered sequence settings and automatic shutdown triggers. */
export function ShutdownAutomationsPage() {
  const activeTab = signal<ShutdownTab>("SEQUENCE");
  const confirmRunOpen = signal(false);

  const config = computed(() => automationConfigs().SHUTDOWN_AUTOMATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.SHUTDOWN_AUTOMATIONS;

  const powerDownModeItems = computed<SelectItem[]>(() =>
    POWER_DOWN_MODES.map((mode) => ({
      value: mode,
      title: t(`shutdown-automations.sequence.powerDownWindows.options.${mode}`),
    }))
  );

  const stageLabel = computed(() => {
    const stage = shutdownSequenceStage();
    if (stage === "IDLE") return t("shutdown-automations.overlay.title");
    return t(`shutdown-automations.overlay.stage.${stage}`);
  });

  const handleToggleSleepWindow = (enabled: boolean) => {
    updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
      triggerOnSleepActivationWindow: enabled,
      ...(enabled
        ? {}
        : {
            triggerOnSleepActivationWindowStart: [
              ...defaults.triggerOnSleepActivationWindowStart,
            ] as [number, number],
            triggerOnSleepActivationWindowEnd: [...defaults.triggerOnSleepActivationWindowEnd] as [
              number,
              number,
            ],
          }),
    });
  };

  const handleToggleAloneWindow = (enabled: boolean) => {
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

  const sleepWindowModified = computed(
    () =>
      config().triggerOnSleepActivationWindow !== defaults.triggerOnSleepActivationWindow ||
      !hmEqual(
        config().triggerOnSleepActivationWindowStart,
        defaults.triggerOnSleepActivationWindowStart
      ) ||
      !hmEqual(
        config().triggerOnSleepActivationWindowEnd,
        defaults.triggerOnSleepActivationWindowEnd
      )
  );

  const aloneWindowModified = computed(
    () =>
      config().triggerWhenAloneActivationWindow !== defaults.triggerWhenAloneActivationWindow ||
      !hmEqual(
        config().triggerWhenAloneActivationWindowStart,
        defaults.triggerWhenAloneActivationWindowStart
      ) ||
      !hmEqual(
        config().triggerWhenAloneActivationWindowEnd,
        defaults.triggerWhenAloneActivationWindowEnd
      )
  );

  return (
    <Pane
      scrollable
      testID="shutdown-automations-page"
      title={t("shutdown-automations.title")}
      tabs={
        <Tabs
          testID="shutdown-automations-tabs"
          value={activeTab()}
          onChange={(e) => activeTab.set(e.value)}
          options={[
            { value: "SEQUENCE", label: t("shutdown-automations.tabs.settings") },
            { value: "TRIGGERS", label: t("shutdown-automations.tabs.triggers") },
          ]}
        />
      }
    >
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

      <If when={activeTab() === "SEQUENCE"}>
        <View testID="shutdown-sequence-tab" class="gap-4">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("shutdown-automations.description")}
          </Text>

          <Alert tone="info" description={t("power-automations.powerManagementWarning")} />

          <SettingCategory
            testID="shutdown-sequence-card"
            title={t("shutdown-automations.sequence.title")}
            headerEnd={
              <Button
                testID="shutdown-run-now-btn"
                variant="destructive"
                size="sm"
                icon="power"
                disabled={!canStartShutdownSequence()}
                label={t("shutdown-automations.sequence.run")}
                onPress={() => confirmRunOpen.set(true)}
              />
            }
          >
            <If when={!canStartShutdownSequence() && !shutdownSequenceRunning()}>
              <Alert
                testID="shutdown-no-options-alert"
                tone="warning"
                description={t("shutdown-automations.noOptionsSelected")}
              />
            </If>

            <SettingList>
              <SettingRow
                title={t("shutdown-automations.sequence.turnOffDevices.title")}
                onResetDefault={
                  hasDeviceSelection(config().turnOffDevices)
                    ? () =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          turnOffDevices: {
                            devices: [...EMPTY_DEVICE_SELECTION.devices],
                            types: [...EMPTY_DEVICE_SELECTION.types],
                            tagIds: [...EMPTY_DEVICE_SELECTION.tagIds],
                          },
                        })
                    : undefined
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
                title={t("shutdown-automations.sequence.quitSteamVR.title")}
                description={t("shutdown-automations.sequence.quitSteamVR.description")}
                onResetDefault={
                  config().quitSteamVR !== defaults.quitSteamVR
                    ? () =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          quitSteamVR: defaults.quitSteamVR,
                        })
                    : undefined
                }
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
                title={t("shutdown-automations.sequence.powerDownWindows.title")}
                description={t("shutdown-automations.sequence.powerDownWindows.description")}
                onResetDefault={
                  config().powerDownWindows !== defaults.powerDownWindows ||
                  config().powerDownWindowsMode !== defaults.powerDownWindowsMode
                    ? () =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          powerDownWindows: defaults.powerDownWindows,
                          powerDownWindowsMode: defaults.powerDownWindowsMode,
                        })
                    : undefined
                }
              >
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
              </SettingRow>
            </SettingList>
          </SettingCategory>
        </View>
      </If>

      <If when={activeTab() === "TRIGGERS"}>
        <View testID="shutdown-triggers-tab" class="gap-5">
          <SettingList testID="shutdown-triggers-master-card">
            <SettingRow
              title={t("shutdown-automations.triggers.enabled.title")}
              description={t("shutdown-automations.triggers.enabled.description")}
              onResetDefault={
                config().triggersEnabled !== defaults.triggersEnabled
                  ? () =>
                      updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                        triggersEnabled: defaults.triggersEnabled,
                      })
                  : undefined
              }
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
          </SettingList>

          <SettingCategory
            testID="shutdown-triggers-list-card"
            title={t("shutdown-automations.triggers.triggers")}
            disabled={!config().triggersEnabled}
          >
            <SettingList disabled={!config().triggersEnabled}>
              <SettingRow
                title={t("shutdown-automations.triggers.whenAsleep.title")}
                description={t("shutdown-automations.triggers.whenAsleep.description")}
                disabled={!config().triggersEnabled}
                onResetDefault={
                  config().triggerOnSleep !== defaults.triggerOnSleep
                    ? () =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          triggerOnSleep: defaults.triggerOnSleep,
                        })
                    : undefined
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

              <If when={config().triggerOnSleep}>
                <SettingRowGroup>
                  <SettingRow
                    compact
                    title={t("shutdown-automations.triggers.whenAsleepDuration.title")}
                    description={t("shutdown-automations.triggers.whenAsleepDuration.description")}
                    disabled={!config().triggersEnabled}
                    onResetDefault={
                      config().triggerOnSleepDuration !== defaults.triggerOnSleepDuration
                        ? () =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              triggerOnSleepDuration: defaults.triggerOnSleepDuration,
                            })
                        : undefined
                    }
                  >
                    <DurationInput
                      testID="shutdown-sleep-duration-input"
                      valueMs={config().triggerOnSleepDuration}
                      minMs={1000}
                      disabled={!config().triggersEnabled}
                      onChange={(valueMs) =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          triggerOnSleepDuration: valueMs,
                        })
                      }
                    />
                  </SettingRow>

                  <Divider />

                  <SettingRow
                    compact
                    title={t("shutdown-automations.triggers.whenAsleepTimeWindow.title")}
                    description={t(
                      "shutdown-automations.triggers.whenAsleepTimeWindow.description"
                    )}
                    disabled={!config().triggersEnabled}
                    onResetDefault={
                      sleepWindowModified()
                        ? () =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              triggerOnSleepActivationWindow:
                                defaults.triggerOnSleepActivationWindow,
                              triggerOnSleepActivationWindowStart: [
                                ...defaults.triggerOnSleepActivationWindowStart,
                              ] as [number, number],
                              triggerOnSleepActivationWindowEnd: [
                                ...defaults.triggerOnSleepActivationWindowEnd,
                              ] as [number, number],
                            })
                        : undefined
                    }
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
                      accessibilityLabel={t(
                        "shutdown-automations.triggers.whenAsleepTimeWindow.title"
                      )}
                      disabled={!config().triggersEnabled}
                      checked={config().triggerOnSleepActivationWindow}
                      onChange={(e) => handleToggleSleepWindow(e.checked)}
                    />
                  </SettingRow>
                </SettingRowGroup>
              </If>

              <Divider />

              <SettingRow
                title={t("shutdown-automations.triggers.whenAlone.title")}
                description={t("shutdown-automations.triggers.whenAlone.description")}
                disabled={!config().triggersEnabled}
                onResetDefault={
                  config().triggerWhenAlone !== defaults.triggerWhenAlone
                    ? () =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          triggerWhenAlone: defaults.triggerWhenAlone,
                        })
                    : undefined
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

              <If when={config().triggerWhenAlone}>
                <SettingRowGroup>
                  <SettingRow
                    compact
                    title={t("shutdown-automations.triggers.whenAloneDuration.title")}
                    description={t("shutdown-automations.triggers.whenAloneDuration.description")}
                    disabled={!config().triggersEnabled}
                    onResetDefault={
                      config().triggerWhenAloneDuration !== defaults.triggerWhenAloneDuration
                        ? () =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              triggerWhenAloneDuration: defaults.triggerWhenAloneDuration,
                            })
                        : undefined
                    }
                  >
                    <DurationInput
                      testID="shutdown-alone-duration-input"
                      valueMs={config().triggerWhenAloneDuration}
                      minMs={1000}
                      disabled={!config().triggersEnabled}
                      onChange={(valueMs) =>
                        updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                          triggerWhenAloneDuration: valueMs,
                        })
                      }
                    />
                  </SettingRow>

                  <Divider />

                  <SettingRow
                    compact
                    title={t("shutdown-automations.triggers.whenAloneTimeWindow.title")}
                    description={t(
                      "shutdown-automations.triggers.whenAloneTimeWindow.description"
                    )}
                    disabled={!config().triggersEnabled}
                    onResetDefault={
                      aloneWindowModified()
                        ? () =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              triggerWhenAloneActivationWindow:
                                defaults.triggerWhenAloneActivationWindow,
                              triggerWhenAloneActivationWindowStart: [
                                ...defaults.triggerWhenAloneActivationWindowStart,
                              ] as [number, number],
                              triggerWhenAloneActivationWindowEnd: [
                                ...defaults.triggerWhenAloneActivationWindowEnd,
                              ] as [number, number],
                            })
                        : undefined
                    }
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
                      accessibilityLabel={t(
                        "shutdown-automations.triggers.whenAloneTimeWindow.title"
                      )}
                      disabled={!config().triggersEnabled}
                      checked={config().triggerWhenAloneActivationWindow}
                      onChange={(e) => handleToggleAloneWindow(e.checked)}
                    />
                  </SettingRow>

                  <Divider />

                  <SettingRow
                    compact
                    title={t(
                      "shutdown-automations.triggers.whenAloneOnlyWhenSleepModeEnabled.title"
                    )}
                    description={t(
                      "shutdown-automations.triggers.whenAloneOnlyWhenSleepModeEnabled.description"
                    )}
                    disabled={!config().triggersEnabled}
                    onResetDefault={
                      config().triggerWhenAloneOnlyWhenSleepModeActive !==
                      defaults.triggerWhenAloneOnlyWhenSleepModeActive
                        ? () =>
                            updateAutomationConfig("SHUTDOWN_AUTOMATIONS", {
                              triggerWhenAloneOnlyWhenSleepModeActive:
                                defaults.triggerWhenAloneOnlyWhenSleepModeActive,
                            })
                        : undefined
                    }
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
                </SettingRowGroup>
              </If>
            </SettingList>
          </SettingCategory>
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
