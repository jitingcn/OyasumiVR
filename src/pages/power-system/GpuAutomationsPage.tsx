import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import type { ExecutableReferenceStatus, NvmlStatus } from "../../models";
import {
  NVML_ERROR_STATUSES,
  automationConfigs,
  disableGpuAutomations,
  elevatedFeaturesEnabled,
  elevatedSidecarActive,
  elevatedSidecarOperation,
  enableElevatedFeatures,
  enableGpuAutomations,
  gpuAutomationsEnabled,
  gpuDevices,
  msiAfterburnerStatus,
  nvmlDevices,
  nvmlStatus,
  selectPowerLimitingDevice,
  setMsiAfterburnerPath,
  setSleepDisablePowerLimit,
  setSleepEnablePowerLimit,
  updateAutomationConfig,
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
  EmptyState,
  Field,
  Icon,
  Input,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Slider,
  StatusDot,
  Switch,
  type AlertTone,
  type SelectItem,
} from "../../ui";
import { sliderNumber, stripHtml } from "./shared";

function nvmlErrorDescription(status: NvmlStatus): string {
  switch (status) {
    case "DriverNotLoaded":
    case "LibLoadingError":
      return t("gpu-automations.powerLimiting.disabled.noNvidia", { code: status });
    case "NoPermission":
      return t("gpu-automations.powerLimiting.disabled.noPermission");
    case "SidecarUnavailable":
      return t("gpu-automations.powerLimiting.disabled.noSidecar");
    default:
      return t("gpu-automations.powerLimiting.disabled.unknown");
  }
}

function afterburnerStatusKey(status: ExecutableReferenceStatus): string {
  switch (status) {
    case "CHECKING":
    case "INVALID_EXECUTABLE":
    case "INVALID_SIGNATURE":
    case "NOT_FOUND":
    case "SUCCESS":
    case "UNKNOWN_ERROR":
      return `gpu-automations.msiAfterburner.executable.status.${status}`;
    default:
      return "gpu-automations.msiAfterburner.executable.status.UNKNOWN_ERROR";
  }
}

/** GPU Automations view for Elevated Sidecar control, NVML power limits, and MSI Afterburner profiles. */
export function GpuAutomationsPage() {
  const powerLimitsConfig = computed(() => automationConfigs().GPU_POWER_LIMITS);
  const afterburnerConfig = computed(() => automationConfigs().MSI_AFTERBURNER);
  const devices = computed(() => gpuDevices());

  const selectedGpu = computed(() => {
    const list = devices();
    return list.find((d) => d.selected) ?? list.find((d) => d.supportsPowerLimiting) ?? list[0] ?? null;
  });

  const profileOptions = computed<SelectItem[]>(() => [
    { value: "0", title: t("gpu-automations.msiAfterburner.none") },
    { value: "1", title: t("gpu-automations.msiAfterburner.profile", { index: 1 }) },
    { value: "2", title: t("gpu-automations.msiAfterburner.profile", { index: 2 }) },
    { value: "3", title: t("gpu-automations.msiAfterburner.profile", { index: 3 }) },
    { value: "4", title: t("gpu-automations.msiAfterburner.profile", { index: 4 }) },
    { value: "5", title: t("gpu-automations.msiAfterburner.profile", { index: 5 }) },
  ]);

  const afterburnerAlertTone = computed<AlertTone>(() => {
    const status = msiAfterburnerStatus();
    if (status === "SUCCESS") return "success";
    if (status === "CHECKING") return "info";
    return "destructive";
  });

  const sleepEnableLimitW = computed(() => {
    const gpu = selectedGpu();
    const step = powerLimitsConfig().onSleepEnable;
    return Math.round(step.powerLimit ?? gpu?.defaultPowerLimit ?? gpu?.minPowerLimit ?? 150);
  });

  const sleepDisableLimitW = computed(() => {
    const gpu = selectedGpu();
    const step = powerLimitsConfig().onSleepDisable;
    return Math.round(step.powerLimit ?? gpu?.defaultPowerLimit ?? gpu?.maxPowerLimit ?? 250);
  });

  const minPowerW = computed(() => Math.round(selectedGpu()?.minPowerLimit ?? 50));
  const maxPowerW = computed(() => Math.round(selectedGpu()?.maxPowerLimit ?? 500));

  return (
    <Pane scrollable testID="gpu-automations-page">
      <SectionHeader
        icon="cpu"
        title={t("gpu-automations.title")}
        actions={
          <Button
            testID="gpu-toggle-all-btn"
            variant={gpuAutomationsEnabled() ? "secondary" : "primary"}
            size="sm"
            icon="zap"
            label={
              gpuAutomationsEnabled()
                ? t("gpu-automations.disable")
                : t("gpu-automations.enable")
            }
            onPress={() => {
              if (gpuAutomationsEnabled()) {
                disableGpuAutomations();
              } else {
                enableGpuAutomations();
              }
            }}
          />
        }
      />

      <If
        when={elevatedSidecarActive()}
        else={
          <Alert
            testID="gpu-elevated-sidecar-banner"
            tone="warning"
            icon="shield"
            title={t("settings.general.adminPrivileges.title")}
            description={t("gpu-automations.disabled.noSidecar")}
            action={
              <Button
                testID="gpu-enable-elevated-btn"
                variant="primary"
                size="sm"
                icon="shield"
                loading={elevatedSidecarOperation() === "enabling"}
                disabled={elevatedSidecarOperation() !== "idle"}
                label={t("gpu-automations.requestAdministrator")}
                onPress={() => void enableElevatedFeatures()}
              />
            }
          >
            <View class="flex-row items-center gap-2 pt-1">
              <StatusDot status="warning" size="sm" />
              <Badge
                testID="gpu-elevated-enabled-badge"
                size="sm"
                tone={elevatedFeaturesEnabled() ? "info" : "default"}
                label={
                  elevatedFeaturesEnabled()
                    ? t("gpu-automations.enable")
                    : t("gpu-automations.disable")
                }
              />
            </View>
          </Alert>
        }
      >
        <Alert
          testID="gpu-elevated-sidecar-banner"
          tone="success"
          icon="shield"
          title={t("settings.general.adminPrivileges.title")}
          description={t("gpu-automations.powerLimiting.enabledWarning")}
          action={
            <Badge
              testID="gpu-elevated-active-badge"
              tone="success"
              icon="check-circle"
              label={
                elevatedFeaturesEnabled()
                  ? t("comp.main-status-bar.active")
                  : t("settings.troubleshooting.status.steamvr.INITIALIZED")
              }
            />
          }
        />
      </If>

      <Card testID="gpu-power-limits-card">
        <CardHeader>
          <View class="flex-row items-center justify-between gap-3">
            <View class="min-w-0 flex-1 gap-1">
              <CardTitle>{t("gpu-automations.tabs.powerLimiting")}</CardTitle>
              <CardDescription>{t("gpu-automations.powerLimiting.description")}</CardDescription>
            </View>
            <Switch
              testID="gpu-power-limits-enabled-switch"
              accessibilityLabel={t("gpu-automations.tabs.powerLimiting")}
              checked={powerLimitsConfig().enabled}
              onChange={(e) =>
                updateAutomationConfig("GPU_POWER_LIMITS", { enabled: e.checked })
              }
            />
          </View>
        </CardHeader>

        <CardContent>
          <If when={NVML_ERROR_STATUSES.includes(nvmlStatus())}>
            <Alert
              testID="gpu-nvml-error-alert"
              tone="warning"
              description={nvmlErrorDescription(nvmlStatus())}
            />
          </If>

          <If
            when={nvmlDevices().length > 0}
            else={
              <EmptyState
                testID="gpu-no-devices-empty"
                icon="cpu"
                title={t("gpu-automations.powerLimiting.noGPUs")}
                description={t("gpu-automations.powerLimiting.selectGPU")}
              />
            }
          >
            <View class="gap-2">
              <Text class="text-(length:--type-sm) font-medium text-foreground">
                {t("gpu-automations.powerLimiting.selectGPU")}
              </Text>
              <Each of={devices()} key={(gpu) => gpu.id}>
                {(gpu) => (
                  <Card
                    testID={`gpu-device-card-${gpu().id}`}
                    variant={gpu().selected ? "elevated" : "inset"}
                    padding="sm"
                  >
                    <View class="flex-row items-center justify-between gap-3">
                      <View class="min-w-0 flex-1 gap-1">
                        <View class="flex-row items-center gap-2">
                          <Icon name="cpu" size={16} tone={gpu().selected ? "primary" : "muted-foreground"} />
                          <Text class="truncate text-(length:--type-sm) font-semibold text-foreground">
                            {gpu().name}
                          </Text>
                          <If when={gpu().selected}>
                            <Badge label={t("comp.main-status-bar.active")} tone="primary" size="sm" />
                          </If>
                        </View>
                        <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                          {gpu().supportsPowerLimiting
                            ? `${t("gpu-automations.powerLimiting.currentPowerLimit")}: ${Math.round(gpu().powerLimit ?? 0)}W (${Math.round(gpu().minPowerLimit ?? 0)}W - ${Math.round(gpu().maxPowerLimit ?? 0)}W)`
                            : t("gpu-automations.powerLimiting.gpuUnsupported")}
                        </Text>
                      </View>
                      <Button
                        testID={`gpu-select-btn-${gpu().id}`}
                        size="sm"
                        variant={gpu().selected ? "primary" : "outline"}
                        disabled={gpu().selected}
                        label={
                          gpu().selected
                            ? t("comp.main-status-bar.active")
                            : t("comp.vrc-avatar-select-button.select")
                        }
                        onPress={() => selectPowerLimitingDevice(gpu())}
                      />
                    </View>
                  </Card>
                )}
              </Each>
            </View>
          </If>

          <If when={selectedGpu()?.supportsPowerLimiting === false}>
            <Alert
              tone="destructive"
              description={t("gpu-automations.powerLimiting.gpuPowerLimitsUnsupported")}
            />
          </If>

          <Divider />

          <SettingRow
            icon="moon"
            title={t("gpu-automations.powerLimiting.activatingSleepMode.title")}
            description={t("gpu-automations.powerLimiting.activatingSleepMode.description")}
            disabled={!selectedGpu()?.supportsPowerLimiting}
            bottom={
              <If when={powerLimitsConfig().onSleepEnable.enabled}>
                <View class="gap-2 pl-7">
                  <SettingRow
                    compact
                    title={t("gpu-automations.powerLimiting.inputDefault")}
                    description={
                      selectedGpu()?.defaultPowerLimit !== undefined
                        ? `${Math.round(selectedGpu()!.defaultPowerLimit!)}W`
                        : undefined
                    }
                  >
                    <Switch
                      testID="gpu-sleep-enable-default-switch"
                      accessibilityLabel={t("gpu-automations.powerLimiting.inputDefault")}
                      checked={powerLimitsConfig().onSleepEnable.resetToDefault}
                      onChange={(e) =>
                        setSleepEnablePowerLimit({
                          limit: sleepEnableLimitW(),
                          default: e.checked,
                        })
                      }
                    />
                  </SettingRow>
                  <View class="flex-row items-center gap-3">
                    <View class="min-w-0 flex-1">
                      <Slider
                        testID="gpu-sleep-enable-slider"
                        accessibilityLabel={t("gpu-automations.powerLimiting.activatingSleepMode.title")}
                        min={minPowerW()}
                        max={maxPowerW()}
                        step={1}
                        disabled={
                          powerLimitsConfig().onSleepEnable.resetToDefault ||
                          !selectedGpu()?.supportsPowerLimiting
                        }
                        value={sleepEnableLimitW()}
                        onChange={(e) =>
                          setSleepEnablePowerLimit({
                            limit: Math.round(sliderNumber(e.value)),
                            default: false,
                          })
                        }
                      />
                    </View>
                    <Text
                      testID="gpu-sleep-enable-watts"
                      class="w-16 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                    >
                      {`${sleepEnableLimitW()}W`}
                    </Text>
                  </View>
                </View>
              </If>
            }
          >
            <Switch
              testID="gpu-sleep-enable-switch"
              accessibilityLabel={t("gpu-automations.powerLimiting.activatingSleepMode.title")}
              disabled={!selectedGpu()?.supportsPowerLimiting}
              checked={powerLimitsConfig().onSleepEnable.enabled}
              onChange={(e) =>
                updateAutomationConfig("GPU_POWER_LIMITS", {
                  onSleepEnable: {
                    ...powerLimitsConfig().onSleepEnable,
                    enabled: e.checked,
                    powerLimit: powerLimitsConfig().onSleepEnable.powerLimit ?? selectedGpu()?.defaultPowerLimit,
                  },
                })
              }
            />
          </SettingRow>

          <Divider />

          <SettingRow
            icon="sun"
            title={t("gpu-automations.powerLimiting.deactivatingSleepMode.title")}
            description={t("gpu-automations.powerLimiting.deactivatingSleepMode.description")}
            disabled={!selectedGpu()?.supportsPowerLimiting}
            bottom={
              <If when={powerLimitsConfig().onSleepDisable.enabled}>
                <View class="gap-2 pl-7">
                  <SettingRow
                    compact
                    title={t("gpu-automations.powerLimiting.inputDefault")}
                    description={
                      selectedGpu()?.defaultPowerLimit !== undefined
                        ? `${Math.round(selectedGpu()!.defaultPowerLimit!)}W`
                        : undefined
                    }
                  >
                    <Switch
                      testID="gpu-sleep-disable-default-switch"
                      accessibilityLabel={t("gpu-automations.powerLimiting.inputDefault")}
                      checked={powerLimitsConfig().onSleepDisable.resetToDefault}
                      onChange={(e) =>
                        setSleepDisablePowerLimit({
                          limit: sleepDisableLimitW(),
                          default: e.checked,
                        })
                      }
                    />
                  </SettingRow>
                  <View class="flex-row items-center gap-3">
                    <View class="min-w-0 flex-1">
                      <Slider
                        testID="gpu-sleep-disable-slider"
                        accessibilityLabel={t("gpu-automations.powerLimiting.deactivatingSleepMode.title")}
                        min={minPowerW()}
                        max={maxPowerW()}
                        step={1}
                        disabled={
                          powerLimitsConfig().onSleepDisable.resetToDefault ||
                          !selectedGpu()?.supportsPowerLimiting
                        }
                        value={sleepDisableLimitW()}
                        onChange={(e) =>
                          setSleepDisablePowerLimit({
                            limit: Math.round(sliderNumber(e.value)),
                            default: false,
                          })
                        }
                      />
                    </View>
                    <Text
                      testID="gpu-sleep-disable-watts"
                      class="w-16 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                    >
                      {`${sleepDisableLimitW()}W`}
                    </Text>
                  </View>
                </View>
              </If>
            }
          >
            <Switch
              testID="gpu-sleep-disable-switch"
              accessibilityLabel={t("gpu-automations.powerLimiting.deactivatingSleepMode.title")}
              disabled={!selectedGpu()?.supportsPowerLimiting}
              checked={powerLimitsConfig().onSleepDisable.enabled}
              onChange={(e) =>
                updateAutomationConfig("GPU_POWER_LIMITS", {
                  onSleepDisable: {
                    ...powerLimitsConfig().onSleepDisable,
                    enabled: e.checked,
                    powerLimit: powerLimitsConfig().onSleepDisable.powerLimit ?? selectedGpu()?.defaultPowerLimit,
                  },
                })
              }
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="gpu-afterburner-card">
        <CardHeader>
          <View class="flex-row items-center justify-between gap-3">
            <View class="min-w-0 flex-1 gap-1">
              <CardTitle>{t("gpu-automations.tabs.msiAfterburner")}</CardTitle>
              <CardDescription>{stripHtml(t("gpu-automations.msiAfterburner.description"))}</CardDescription>
            </View>
            <Switch
              testID="gpu-afterburner-enabled-switch"
              accessibilityLabel={t("gpu-automations.tabs.msiAfterburner")}
              checked={afterburnerConfig().enabled}
              onChange={(e) =>
                updateAutomationConfig("MSI_AFTERBURNER", { enabled: e.checked })
              }
            />
          </View>
        </CardHeader>

        <CardContent>
          <Field
            label={t("gpu-automations.msiAfterburner.executable.title")}
            description={stripHtml(t("gpu-automations.msiAfterburner.executable.description"))}
          >
            <View class="flex-row items-center gap-2">
              <View class="min-w-0 flex-1">
                <Input
                  testID="gpu-afterburner-path-input"
                  accessibilityLabel={t("gpu-automations.msiAfterburner.executable.title")}
                  leadingIcon="folder"
                  value={afterburnerConfig().msiAfterburnerPath}
                  onChange={(e) =>
                    updateAutomationConfig("MSI_AFTERBURNER", {
                      msiAfterburnerPath: e.value,
                    })
                  }
                />
              </View>
              <Button
                testID="gpu-afterburner-verify-btn"
                variant="outline"
                size="md"
                icon="check-circle"
                label={t("runAutomations.testCommands")}
                onPress={() => void setMsiAfterburnerPath(afterburnerConfig().msiAfterburnerPath)}
              />
            </View>
          </Field>

          <If when={msiAfterburnerStatus() !== "UNKNOWN"}>
            <Alert
              testID="gpu-afterburner-status-alert"
              tone={afterburnerAlertTone()}
              description={stripHtml(t(afterburnerStatusKey(msiAfterburnerStatus())))}
            />
          </If>

          <Divider />

          <SettingRow
            icon="moon"
            title={t("gpu-automations.msiAfterburner.sleepModeEnable.title")}
            description={t("gpu-automations.msiAfterburner.sleepModeEnable.description")}
          >
            <Select
              testID="gpu-afterburner-enable-select"
              accessibilityLabel={t("gpu-automations.msiAfterburner.sleepModeEnable.title")}
              size="sm"
              class="w-44"
              items={profileOptions()}
              value={String(afterburnerConfig().onSleepEnableProfile)}
              onChange={(e) => {
                const parsed = Number.parseInt(e.value ?? "0", 10);
                updateAutomationConfig("MSI_AFTERBURNER", {
                  onSleepEnableProfile: Number.isFinite(parsed) ? parsed : 0,
                });
              }}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            icon="sun"
            title={t("gpu-automations.msiAfterburner.sleepModeDisable.title")}
            description={t("gpu-automations.msiAfterburner.sleepModeDisable.description")}
          >
            <Select
              testID="gpu-afterburner-disable-select"
              accessibilityLabel={t("gpu-automations.msiAfterburner.sleepModeDisable.title")}
              size="sm"
              class="w-44"
              items={profileOptions()}
              value={String(afterburnerConfig().onSleepDisableProfile)}
              onChange={(e) => {
                const parsed = Number.parseInt(e.value ?? "0", 10);
                updateAutomationConfig("MSI_AFTERBURNER", {
                  onSleepDisableProfile: Number.isFinite(parsed) ? parsed : 0,
                });
              }}
            />
          </SettingRow>
        </CardContent>
      </Card>
    </Pane>
  );
}
