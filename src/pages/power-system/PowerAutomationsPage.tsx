import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type DMDeviceType,
  type DevicePowerAutomationsConfig,
  type DeviceSelection,
} from "../../models";
import {
  activeWindowsPowerPolicy,
  appSettings,
  automationConfigs,
  lighthouseStatus,
  refreshWindowsPowerPolicies,
  updateAutomationConfig,
  windowsPowerPolicies,
} from "../../services";
import {
  Alert,
  Badge,
  Button,
  Divider,
  Icon,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
  Tabs,
  type SelectItem,
} from "../../ui";
import { DeviceSelectionControl } from "./DeviceSelectionControl";
import { EMPTY_DEVICE_SELECTION, hasDeviceSelection, sliderNumber } from "./shared";

type PowerTab = "DEVICES" | "WINDOWS_POWER_POLICY";

const ALL_POWER_TYPES: readonly DMDeviceType[] = ["CONTROLLER", "TRACKER", "LIGHTHOUSE"];
const CHARGING_POWER_TYPES: readonly DMDeviceType[] = ["CONTROLLER", "TRACKER"];
const LIGHTHOUSE_ONLY_TYPES: readonly DMDeviceType[] = ["LIGHTHOUSE"];
const NONE_POLICY_VALUE = "NONE";

type SelectionKey =
  | "turnOffDevicesOnSleepModeEnable"
  | "turnOffDevicesOnSleepModeDisable"
  | "turnOffDevicesOnSleepPreparation"
  | "turnOffDevicesWhenCharging"
  | "turnOffDevicesBelowBatteryLevel"
  | "turnOffDevicesOnSteamVRStop"
  | "turnOnDevicesOnSleepModeDisable"
  | "turnOnDevicesOnOyasumiStart"
  | "turnOnDevicesOnSteamVRStart";

function emptySelection(): DeviceSelection {
  return {
    devices: [...EMPTY_DEVICE_SELECTION.devices],
    types: [...EMPTY_DEVICE_SELECTION.types],
    tagIds: [...EMPTY_DEVICE_SELECTION.tagIds],
  };
}

/** Power Automations view covering VR device power rules and Windows power policy switching. */
export function PowerAutomationsPage() {
  const activeTab = signal<PowerTab>("DEVICES");
  const refreshingPolicies = signal(false);

  const deviceConfig = computed(() => automationConfigs().DEVICE_POWER_AUTOMATIONS);
  const deviceDefaults = AUTOMATION_CONFIGS_DEFAULT.DEVICE_POWER_AUTOMATIONS;
  const enablePolicyConfig = computed(
    () => automationConfigs().WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE
  );
  const disablePolicyConfig = computed(
    () => automationConfigs().WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE
  );

  const hasBatterySelection = computed(() =>
    hasDeviceSelection(deviceConfig().turnOffDevicesBelowBatteryLevel)
  );

  const showBluetoothAlert = computed(() => {
    const status = lighthouseStatus();
    return (
      appSettings().lighthousePowerControl &&
      (status === "noAdapter" || status === "adapterError")
    );
  });

  const policyItems = computed<SelectItem[]>(() => [
    { value: NONE_POLICY_VALUE, title: t("shared.common.none") },
    ...windowsPowerPolicies().map((policy) => ({
      value: policy.guid,
      title: policy.name,
    })),
  ]);

  const updateDevicePower = (patch: Partial<DevicePowerAutomationsConfig>) => {
    updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", {
      enabled: true,
      ...patch,
    });
  };

  const updateSelection = (key: SelectionKey, selection: DeviceSelection) => {
    updateDevicePower({ [key]: selection } as Partial<DevicePowerAutomationsConfig>);
  };

  const setPolicy = (slot: "ON_ENABLE" | "ON_DISABLE", value: string | null) => {
    const selectedGuid = !value || value === NONE_POLICY_VALUE ? undefined : value;
    const key =
      slot === "ON_ENABLE"
        ? "WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE"
        : "WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE";
    updateAutomationConfig(key, {
      enabled: selectedGuid !== undefined,
      powerPolicy: selectedGuid,
    });
  };

  const handleRefreshPolicies = async () => {
    refreshingPolicies.set(true);
    try {
      await refreshWindowsPowerPolicies();
    } finally {
      refreshingPolicies.set(false);
    }
  };

  return (
    <Pane
      scrollable
      testID="power-automations-page"
      title={t("power-automations.title")}
      tabs={
        <Tabs
          testID="power-automations-tabs"
          value={activeTab()}
          onChange={(e) => {
            activeTab.set(e.value);
            if (e.value === "WINDOWS_POWER_POLICY") {
              void refreshWindowsPowerPolicies();
            }
          }}
          options={[
            { value: "DEVICES", label: t("power-automations.tabs.devices") },
            {
              value: "WINDOWS_POWER_POLICY",
              label: t("power-automations.tabs.windowsPowerPolicy"),
            },
          ]}
        />
      }
    >
      <If when={activeTab() === "DEVICES"}>
        <View testID="power-devices-tab" class="gap-5">
          <If when={showBluetoothAlert()}>
            <Alert
              testID="power-lighthouse-bt-alert"
              tone="warning"
              description={t(`power-automations.error.${lighthouseStatus()}`)}
            />
          </If>

          <If when={appSettings().lighthousePowerControl}>
            <Alert
              testID="power-lighthouse-info-alert"
              tone="info"
              description={t("power-automations.powerManagementWarning")}
            />
          </If>

          <SettingCategory
            testID="power-turn-off-card"
            title={t("power-automations.devices.turnOff.title")}
            description={t("power-automations.devices.turnOff.description")}
          >
            <SettingList>
              <SettingRow
                title={t("power-automations.devices.turnOff.triggers.onSleepModeEnable")}
                description={t("power-automations.devices.turnOff.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOffDevicesOnSleepModeEnable)
                    ? () => updateSelection("turnOffDevicesOnSleepModeEnable", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-sleep-enable"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSleepModeEnable}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSleepModeEnable", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("power-automations.devices.turnOff.triggers.onSleepModeDisable")}
                description={t("power-automations.devices.turnOff.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOffDevicesOnSleepModeDisable)
                    ? () => updateSelection("turnOffDevicesOnSleepModeDisable", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-sleep-disable"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSleepModeDisable}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSleepModeDisable", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("power-automations.devices.turnOff.triggers.onSleepPreparation")}
                description={t("power-automations.devices.turnOff.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOffDevicesOnSleepPreparation)
                    ? () => updateSelection("turnOffDevicesOnSleepPreparation", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-sleep-prep"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSleepPreparation}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSleepPreparation", sel)}
                />
              </SettingRow>
            </SettingList>

            <SettingList>
              <SettingRow
                title={t("power-automations.devices.turnOff.triggers.onDeviceCharging")}
                description={t("power-automations.devices.turnOff.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOffDevicesWhenCharging)
                    ? () => updateSelection("turnOffDevicesWhenCharging", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-charging"
                  allowedTypes={CHARGING_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesWhenCharging}
                  onChange={(sel) => updateSelection("turnOffDevicesWhenCharging", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("power-automations.devices.turnOff.triggers.onBatteryLevel")}
                description={t("power-automations.devices.turnOff.subtitle")}
                onResetDefault={
                  hasBatterySelection() ||
                  deviceConfig().turnOffDevicesBelowBatteryLevel_threshold !==
                    deviceDefaults.turnOffDevicesBelowBatteryLevel_threshold
                    ? () =>
                        updateDevicePower({
                          turnOffDevicesBelowBatteryLevel: emptySelection(),
                          turnOffDevicesBelowBatteryLevel_threshold:
                            deviceDefaults.turnOffDevicesBelowBatteryLevel_threshold,
                        })
                    : undefined
                }
                bottom={
                  <View class="flex-row items-center gap-3">
                    <View class="min-w-0 flex-1">
                      <Slider
                        testID="power-battery-threshold-slider"
                        accessibilityLabel={t(
                          "power-automations.devices.turnOff.triggers.onBatteryLevel"
                        )}
                        min={5}
                        max={99}
                        step={1}
                        value={deviceConfig().turnOffDevicesBelowBatteryLevel_threshold}
                        onChange={(e) =>
                          updateDevicePower({
                            turnOffDevicesBelowBatteryLevel_threshold: Math.round(
                              sliderNumber(e.value)
                            ),
                          })
                        }
                      />
                    </View>
                    <Text
                      testID="power-battery-threshold-value"
                      class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                    >
                      {`${deviceConfig().turnOffDevicesBelowBatteryLevel_threshold}%`}
                    </Text>
                  </View>
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-battery"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesBelowBatteryLevel}
                  onChange={(sel) => updateSelection("turnOffDevicesBelowBatteryLevel", sel)}
                />
              </SettingRow>

              <SettingRowGroup>
                <SettingRow
                  compact
                  title={t("power-automations.devices.turnOff.triggers.onlyWhileSleepModeEnabled")}
                  disabled={!hasBatterySelection()}
                  onResetDefault={
                    deviceConfig().turnOffDevicesBelowBatteryLevel_onlyWhileAsleep !==
                    deviceDefaults.turnOffDevicesBelowBatteryLevel_onlyWhileAsleep
                      ? () =>
                          updateDevicePower({
                            turnOffDevicesBelowBatteryLevel_onlyWhileAsleep:
                              deviceDefaults.turnOffDevicesBelowBatteryLevel_onlyWhileAsleep,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="power-battery-only-asleep-switch"
                    accessibilityLabel={t(
                      "power-automations.devices.turnOff.triggers.onlyWhileSleepModeEnabled"
                    )}
                    disabled={!hasBatterySelection()}
                    checked={deviceConfig().turnOffDevicesBelowBatteryLevel_onlyWhileAsleep}
                    onChange={(e) =>
                      updateDevicePower({
                        turnOffDevicesBelowBatteryLevel_onlyWhileAsleep: e.checked,
                      })
                    }
                  />
                </SettingRow>
              </SettingRowGroup>
            </SettingList>

            <SettingList>
              <SettingRow
                title={t("power-automations.devices.turnOff.triggers.onSteamVRStop")}
                description={t("power-automations.devices.turnOff.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOffDevicesOnSteamVRStop)
                    ? () => updateSelection("turnOffDevicesOnSteamVRStop", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-steamvr-stop"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSteamVRStop}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSteamVRStop", sel)}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>

          <SettingCategory
            testID="power-turn-on-card"
            title={t("power-automations.devices.turnOn.title")}
            description={t("power-automations.devices.turnOn.description")}
          >
            <SettingList>
              <SettingRow
                title={t("power-automations.devices.turnOn.triggers.onSleepModeDisable")}
                description={t("power-automations.devices.turnOn.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOnDevicesOnSleepModeDisable)
                    ? () => updateSelection("turnOnDevicesOnSleepModeDisable", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnon-sleep-disable"
                  allowedTypes={LIGHTHOUSE_ONLY_TYPES}
                  selection={deviceConfig().turnOnDevicesOnSleepModeDisable}
                  onChange={(sel) => updateSelection("turnOnDevicesOnSleepModeDisable", sel)}
                />
              </SettingRow>
            </SettingList>

            <SettingList>
              <SettingRow
                title={t("power-automations.devices.turnOn.triggers.onOyasumiStart")}
                description={t("power-automations.devices.turnOn.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOnDevicesOnOyasumiStart)
                    ? () => updateSelection("turnOnDevicesOnOyasumiStart", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnon-oyasumi-start"
                  allowedTypes={LIGHTHOUSE_ONLY_TYPES}
                  selection={deviceConfig().turnOnDevicesOnOyasumiStart}
                  onChange={(sel) => updateSelection("turnOnDevicesOnOyasumiStart", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("power-automations.devices.turnOn.triggers.onSteamVRStart")}
                description={t("power-automations.devices.turnOn.subtitle")}
                onResetDefault={
                  hasDeviceSelection(deviceConfig().turnOnDevicesOnSteamVRStart)
                    ? () => updateSelection("turnOnDevicesOnSteamVRStart", emptySelection())
                    : undefined
                }
              >
                <DeviceSelectionControl
                  testID="power-turnon-steamvr-start"
                  allowedTypes={LIGHTHOUSE_ONLY_TYPES}
                  selection={deviceConfig().turnOnDevicesOnSteamVRStart}
                  onChange={(sel) => updateSelection("turnOnDevicesOnSteamVRStart", sel)}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>
        </View>
      </If>

      <If when={activeTab() === "WINDOWS_POWER_POLICY"}>
        <View testID="windows-power-policy-card" class="gap-5">
          <View class="flex-row items-center justify-between gap-4">
            <Text class="min-w-0 flex-1 text-(length:--type-sm) text-muted-foreground">
              {t("power-automations.windowsPowerPolicy.description")}
            </Text>
            <Icon name="leaf" size={32} tone="primary" />
          </View>

          <SettingCategory
            title={t("power-automations.windowsPowerPolicy.automations")}
            headerEnd={
              <View class="flex-row items-center gap-2">
                <Badge
                  testID="active-power-policy-badge"
                  tone={activeWindowsPowerPolicy() ? "success" : "default"}
                  icon="leaf"
                  label={activeWindowsPowerPolicy()?.name ?? t("shared.common.none")}
                />
                <Button
                  testID="refresh-power-policies-btn"
                  variant="outline"
                  size="sm"
                  icon="refresh"
                  label={t("shared.modals.refresh")}
                  loading={refreshingPolicies()}
                  onPress={() => void handleRefreshPolicies()}
                />
              </View>
            }
          >
            <SettingList>
              <SettingRow
                title={t("power-automations.windowsPowerPolicy.sleepModeEnable.title")}
                description={t("power-automations.windowsPowerPolicy.sleepModeEnable.description")}
                onResetDefault={
                  enablePolicyConfig().enabled
                    ? () => setPolicy("ON_ENABLE", NONE_POLICY_VALUE)
                    : undefined
                }
              >
                <Select
                  testID="power-policy-enable-select"
                  accessibilityLabel={t(
                    "power-automations.windowsPowerPolicy.sleepModeEnable.title"
                  )}
                  size="sm"
                  class="w-56"
                  items={policyItems()}
                  value={
                    enablePolicyConfig().enabled && enablePolicyConfig().powerPolicy
                      ? enablePolicyConfig().powerPolicy!
                      : NONE_POLICY_VALUE
                  }
                  onChange={(e) => setPolicy("ON_ENABLE", e.value)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("power-automations.windowsPowerPolicy.sleepModeDisable.title")}
                description={t(
                  "power-automations.windowsPowerPolicy.sleepModeDisable.description"
                )}
                onResetDefault={
                  disablePolicyConfig().enabled
                    ? () => setPolicy("ON_DISABLE", NONE_POLICY_VALUE)
                    : undefined
                }
              >
                <Select
                  testID="power-policy-disable-select"
                  accessibilityLabel={t(
                    "power-automations.windowsPowerPolicy.sleepModeDisable.title"
                  )}
                  size="sm"
                  class="w-56"
                  items={policyItems()}
                  value={
                    disablePolicyConfig().enabled && disablePolicyConfig().powerPolicy
                      ? disablePolicyConfig().powerPolicy!
                      : NONE_POLICY_VALUE
                  }
                  onChange={(e) => setPolicy("ON_DISABLE", e.value)}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>
        </View>
      </If>
    </Pane>
  );
}
