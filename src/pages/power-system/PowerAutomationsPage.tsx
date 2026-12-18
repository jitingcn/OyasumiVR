import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import type { DMDeviceType, DevicePowerAutomationsConfig, DeviceSelection } from "../../models";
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
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Slider,
  Switch,
  Tabs,
  type SelectItem,
} from "../../ui";
import { DeviceSelectionControl } from "./DeviceSelectionControl";
import { sliderNumber } from "./shared";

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

/** Power Automations view covering VR device power rules and Windows power policy switching. */
export function PowerAutomationsPage() {
  const activeTab = signal<PowerTab>("DEVICES");
  const refreshingPolicies = signal(false);

  const deviceConfig = computed(() => automationConfigs().DEVICE_POWER_AUTOMATIONS);
  const enablePolicyConfig = computed(() => automationConfigs().WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE);
  const disablePolicyConfig = computed(() => automationConfigs().WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE);

  const showBluetoothAlert = computed(() => {
    const status = lighthouseStatus();
    return appSettings().lighthousePowerControl && (status === "noAdapter" || status === "adapterError");
  });

  const policyItems = computed<SelectItem[]>(() => [
    { value: NONE_POLICY_VALUE, title: t("shared.common.none") },
    ...windowsPowerPolicies().map((policy) => ({
      value: policy.guid,
      title: policy.name,
    })),
  ]);

  const updateSelection = (key: SelectionKey, selection: DeviceSelection) => {
    updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", {
      [key]: selection,
    } as Partial<DevicePowerAutomationsConfig>);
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
    <Pane scrollable testID="power-automations-page">
      <SectionHeader
        icon="power"
        title={t("power-automations.title")}
        actions={
          <Switch
            testID="power-automations-master-switch"
            accessibilityLabel={t("power-automations.title")}
            checked={deviceConfig().enabled}
            onChange={(e) =>
              updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", { enabled: e.checked })
            }
          />
        }
      />

      <Tabs
        testID="power-automations-tabs"
        value={activeTab()}
        onChange={(e) => activeTab.set(e.value)}
        options={[
          { value: "DEVICES", label: t("power-automations.tabs.devices"), icon: "battery" },
          {
            value: "WINDOWS_POWER_POLICY",
            label: t("power-automations.tabs.windowsPowerPolicy"),
            icon: "zap",
          },
        ]}
      />

      <If when={activeTab() === "DEVICES"}>
        <View class="gap-4">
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

          <Card testID="power-turn-off-card">
            <CardHeader>
              <CardTitle>{t("power-automations.devices.turnOff.title")}</CardTitle>
              <CardDescription>{t("power-automations.devices.turnOff.description")}</CardDescription>
            </CardHeader>
            <CardContent class="gap-0">
              <SettingRow
                icon="moon"
                title={t("power-automations.devices.turnOff.triggers.onSleepModeEnable")}
                description={t("power-automations.devices.turnOff.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnoff-sleep-enable"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSleepModeEnable}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSleepModeEnable", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="sun"
                title={t("power-automations.devices.turnOff.triggers.onSleepModeDisable")}
                description={t("power-automations.devices.turnOff.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnoff-sleep-disable"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSleepModeDisable}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSleepModeDisable", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="sunset"
                title={t("power-automations.devices.turnOff.triggers.onSleepPreparation")}
                description={t("power-automations.devices.turnOff.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnoff-sleep-prep"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSleepPreparation}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSleepPreparation", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="battery-charging"
                title={t("power-automations.devices.turnOff.triggers.onDeviceCharging")}
                description={t("power-automations.devices.turnOff.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnoff-charging"
                  allowedTypes={CHARGING_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesWhenCharging}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOffDevicesWhenCharging", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="battery"
                title={t("power-automations.devices.turnOff.triggers.onBatteryLevel")}
                description={t("power-automations.devices.turnOff.subtitle")}
                disabled={!deviceConfig().enabled}
                bottom={
                  <View class="gap-2 pl-7">
                    <View class="flex-row items-center gap-3">
                      <View class="min-w-0 flex-1">
                        <Slider
                          testID="power-battery-threshold-slider"
                          accessibilityLabel={t("power-automations.devices.turnOff.triggers.onBatteryLevel")}
                          min={5}
                          max={99}
                          step={1}
                          disabled={!deviceConfig().enabled}
                          value={deviceConfig().turnOffDevicesBelowBatteryLevel_threshold}
                          onChange={(e) =>
                            updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", {
                              turnOffDevicesBelowBatteryLevel_threshold: Math.round(sliderNumber(e.value)),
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
                    <SettingRow
                      compact
                      title={t("power-automations.devices.turnOff.triggers.onlyWhileSleepModeEnabled")}
                      disabled={!deviceConfig().enabled}
                    >
                      <Switch
                        testID="power-battery-only-asleep-switch"
                        accessibilityLabel={t("power-automations.devices.turnOff.triggers.onlyWhileSleepModeEnabled")}
                        disabled={!deviceConfig().enabled}
                        checked={deviceConfig().turnOffDevicesBelowBatteryLevel_onlyWhileAsleep}
                        onChange={(e) =>
                          updateAutomationConfig("DEVICE_POWER_AUTOMATIONS", {
                            turnOffDevicesBelowBatteryLevel_onlyWhileAsleep: e.checked,
                          })
                        }
                      />
                    </SettingRow>
                  </View>
                }
              >
                <DeviceSelectionControl
                  testID="power-turnoff-battery"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesBelowBatteryLevel}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOffDevicesBelowBatteryLevel", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="power"
                title={t("power-automations.devices.turnOff.triggers.onSteamVRStop")}
                description={t("power-automations.devices.turnOff.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnoff-steamvr-stop"
                  allowedTypes={ALL_POWER_TYPES}
                  selection={deviceConfig().turnOffDevicesOnSteamVRStop}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOffDevicesOnSteamVRStop", sel)}
                />
              </SettingRow>
            </CardContent>
          </Card>

          <Card testID="power-turn-on-card">
            <CardHeader>
              <CardTitle>{t("power-automations.devices.turnOn.title")}</CardTitle>
              <CardDescription>{t("power-automations.devices.turnOn.description")}</CardDescription>
            </CardHeader>
            <CardContent class="gap-0">
              <SettingRow
                icon="radio"
                title={t("power-automations.devices.turnOn.triggers.onSteamVRStart")}
                description={t("power-automations.devices.turnOn.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnon-steamvr-start"
                  allowedTypes={LIGHTHOUSE_ONLY_TYPES}
                  selection={deviceConfig().turnOnDevicesOnSteamVRStart}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOnDevicesOnSteamVRStart", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="sun"
                title={t("power-automations.devices.turnOn.triggers.onSleepModeDisable")}
                description={t("power-automations.devices.turnOn.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnon-sleep-disable"
                  allowedTypes={LIGHTHOUSE_ONLY_TYPES}
                  selection={deviceConfig().turnOnDevicesOnSleepModeDisable}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOnDevicesOnSleepModeDisable", sel)}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                icon="power"
                title={t("power-automations.devices.turnOn.triggers.onOyasumiStart")}
                description={t("power-automations.devices.turnOn.subtitle")}
                disabled={!deviceConfig().enabled}
              >
                <DeviceSelectionControl
                  testID="power-turnon-oyasumi-start"
                  allowedTypes={LIGHTHOUSE_ONLY_TYPES}
                  selection={deviceConfig().turnOnDevicesOnOyasumiStart}
                  disabled={!deviceConfig().enabled}
                  onChange={(sel) => updateSelection("turnOnDevicesOnOyasumiStart", sel)}
                />
              </SettingRow>
            </CardContent>
          </Card>
        </View>
      </If>

      <If when={activeTab() === "WINDOWS_POWER_POLICY"}>
        <View class="gap-4">
          <Card testID="windows-power-policy-card">
            <CardHeader>
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle>{t("power-automations.tabs.windowsPowerPolicy")}</CardTitle>
                <View class="flex-row items-center gap-2">
                  <Badge
                    testID="active-power-policy-badge"
                    tone={activeWindowsPowerPolicy() ? "success" : "default"}
                    icon="zap"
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
              </View>
              <CardDescription>{t("power-automations.windowsPowerPolicy.description")}</CardDescription>
            </CardHeader>
            <CardContent class="gap-0">
              <SettingRow
                icon="moon"
                title={t("power-automations.windowsPowerPolicy.sleepModeEnable.title")}
                description={t("power-automations.windowsPowerPolicy.sleepModeEnable.description")}
              >
                <Select
                  testID="power-policy-enable-select"
                  accessibilityLabel={t("power-automations.windowsPowerPolicy.sleepModeEnable.title")}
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
                icon="sun"
                title={t("power-automations.windowsPowerPolicy.sleepModeDisable.title")}
                description={t("power-automations.windowsPowerPolicy.sleepModeDisable.description")}
              >
                <Select
                  testID="power-policy-disable-select"
                  accessibilityLabel={t("power-automations.windowsPowerPolicy.sleepModeDisable.title")}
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
            </CardContent>
          </Card>
        </View>
      </If>
    </Pane>
  );
}
