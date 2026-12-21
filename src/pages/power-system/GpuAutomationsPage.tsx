import { cleanup, computed, effect, Image, signal, Text, View } from "nsh";
import afterburnerIcon from "../../../assets/images/afterburner_icon.png";
import { t } from "../../i18n";
import { surfaceUi } from "../../services/surface-ui";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type ExecutableReferenceStatus,
  type NvmlStatus,
} from "../../models";
import {
  automationConfigs,
  defaultSleepClockMhz,
  disableGpuAutomations,
  elevatedSidecarActive,
  elevatedSidecarOperation,
  enableElevatedFeatures,
  enableGpuAutomations,
  ensureGpuSidecar,
  gpuAutomationsEnabled,
  gpuAutomationsSidecarRequired,
  gpuDevices,
  gpuPowerLimitsRequired,
  mainWindowOpen,
  msiAfterburnerStatus,
  nvmlStatus,
  refreshNvml,
  retainGpuSidecar,
  selectPowerLimitingDevice,
  setMsiAfterburnerPath,
  setSleepDisableClockLimit,
  setSleepDisablePowerLimit,
  setSleepEnableClockLimit,
  setSleepEnablePowerLimit,
  showToast,
  updateAutomationConfig,
} from "../../services";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Divider,
  Icon,
  Input,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Spinner,
  Switch,
  Tabs,
  type AlertTone,
  type SelectItem,
} from "../../ui";
import { sliderNumber, stripHtml } from "./shared";

type GpuAutomationsTab = "POWER_LIMITS" | "MSI_AFTERBURNER";
type GpuGatePanel = "DISABLED" | "NO_SIDECAR" | "ENABLED";

const ALL_NVML_ERROR_STATUSES: readonly NvmlStatus[] = [
  "DriverNotLoaded",
  "LibLoadingError",
  "SidecarUnavailable",
  "NoPermission",
  "NvmlUnknownError",
  "UnknownError",
];

const ALL_AFTERBURNER_ERROR_STATUSES: readonly ExecutableReferenceStatus[] = [
  "NOT_FOUND",
  "INVALID_EXECUTABLE",
  "PERMISSION_DENIED",
  "INVALID_FILENAME",
  "INVALID_SIGNATURE",
  "UNKNOWN_ERROR",
];

function nvmlErrorDescription(status: NvmlStatus): string {
  switch (status) {
    case "DriverNotLoaded":
      return stripHtml(
        t("gpu-automations.powerLimiting.disabled.noNvidia", { code: "DRIVER_NOT_LOADED" })
      );
    case "LibLoadingError":
      return stripHtml(
        t("gpu-automations.powerLimiting.disabled.noNvidia", { code: "LIB_LOADING_ERROR" })
      );
    case "NoPermission":
      return stripHtml(t("gpu-automations.powerLimiting.disabled.noPermission"));
    case "SidecarUnavailable":
      return stripHtml(t("gpu-automations.powerLimiting.disabled.noSidecar"));
    default:
      return stripHtml(t("gpu-automations.powerLimiting.disabled.unknown"));
  }
}

function afterburnerStatusText(status: ExecutableReferenceStatus): string {
  switch (status) {
    case "CHECKING":
      return stripHtml(t("gpu-automations.msiAfterburner.executable.status.CHECKING"));
    case "INVALID_EXECUTABLE":
      return stripHtml(t("gpu-automations.msiAfterburner.executable.status.INVALID_EXECUTABLE"));
    case "INVALID_SIGNATURE":
      return stripHtml(t("gpu-automations.msiAfterburner.executable.status.INVALID_SIGNATURE"));
    case "NOT_FOUND":
      return stripHtml(t("gpu-automations.msiAfterburner.executable.status.NOT_FOUND"));
    case "SUCCESS":
      return stripHtml(t("gpu-automations.msiAfterburner.executable.status.SUCCESS"));
    case "PERMISSION_DENIED":
      return stripHtml(t("gpu-automations.powerLimiting.disabled.noPermission"));
    case "INVALID_FILENAME":
      return stripHtml(t("settings.general.lighthouseConsole.status.INVALID_FILENAME"));
    case "UNKNOWN_ERROR":
    default:
      return stripHtml(t("gpu-automations.msiAfterburner.executable.status.UNKNOWN_ERROR"));
  }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

/** GPU Automations view with 3-state gate, NVML power limits tab, and MSI Afterburner tab. */
export function GpuAutomationsPage() {
  const ui = surfaceUi();
  const visible = () => ui.vr || mainWindowOpen();
  const activeTab = signal<GpuAutomationsTab>(
    gpuAutomationsSidecarRequired() && !gpuPowerLimitsRequired()
      ? "MSI_AFTERBURNER"
      : "POWER_LIMITS"
  );
  let pathDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  cleanup(() => {
    if (pathDebounceTimer !== null) {
      clearTimeout(pathDebounceTimer);
      pathDebounceTimer = null;
    }
  });

  const powerLimitsConfig = computed(() => automationConfigs().GPU_POWER_LIMITS);
  const clockLimitsConfig = computed(() => automationConfigs().GPU_CLOCK_LIMITS);
  const afterburnerConfig = computed(() => automationConfigs().MSI_AFTERBURNER);
  const devices = computed(() => gpuDevices());

  const panel = computed<GpuGatePanel>(() => {
    if (!gpuAutomationsEnabled()) return "DISABLED";
    if (!elevatedSidecarActive()) return "NO_SIDECAR";
    return "ENABLED";
  });

  effect(() => {
    if (!visible() || !gpuAutomationsEnabled()) return;
    cleanup(retainGpuSidecar());
    void ensureGpuSidecar();
  });

  const powerTabVisible = computed(
    () => visible() && panel() === "ENABLED" && activeTab() === "POWER_LIMITS"
  );
  effect(() => {
    if (powerTabVisible()) void refreshNvml();
  });

  const requestAdministrator = async () => {
    const result = await enableElevatedFeatures();
    if (result.result !== "ok") {
      showToast(t("settings.general.adminPrivileges.dialogs.enableFailed.title"), {
        description: t(`settings.general.adminPrivileges.errors.${result.result}`),
        tone: "destructive",
        timeout: 6000,
      });
    }
  };

  const nvmlHasError = computed(() => {
    if (!gpuAutomationsEnabled()) return false;
    return ALL_NVML_ERROR_STATUSES.includes(nvmlStatus());
  });

  const afterburnerHasError = computed(() => {
    if (!gpuAutomationsEnabled()) return false;
    if (!elevatedSidecarActive()) return true;
    const cfg = afterburnerConfig();
    if (cfg.onSleepEnableProfile <= 0 && cfg.onSleepDisableProfile <= 0) return false;
    return ALL_AFTERBURNER_ERROR_STATUSES.includes(msiAfterburnerStatus());
  });

  const selectedGpu = computed(() => devices().find((d) => d.selected) ?? null);
  const gpuSupported = computed(() => Boolean(selectedGpu()?.supportsPowerLimiting));
  const clockLockSupported = computed(() => Boolean(selectedGpu()?.supportsClockLocking));

  const minClockMhz = computed(() => Math.floor(selectedGpu()?.minGraphicsClockMhz ?? 210));
  const maxClockMhz = computed(() => Math.floor(selectedGpu()?.maxGraphicsClockMhz ?? 2500));
  const defaultSleepClock = computed(
    () => defaultSleepClockMhz(selectedGpu()) ?? minClockMhz()
  );

  const sleepEnableClockMhz = computed(() => {
    const step = clockLimitsConfig().onSleepEnable;
    return Math.max(
      minClockMhz(),
      Math.min(maxClockMhz(), Math.floor(step.maxClockMhz ?? defaultSleepClock()))
    );
  });

  const sleepDisableClockMhz = computed(() => {
    const step = clockLimitsConfig().onSleepDisable;
    return Math.max(
      minClockMhz(),
      Math.min(maxClockMhz(), Math.floor(step.maxClockMhz ?? maxClockMhz()))
    );
  });

  const minPowerW = computed(() => Math.floor(selectedGpu()?.minPowerLimit ?? 50));
  const maxPowerW = computed(() => Math.floor(selectedGpu()?.maxPowerLimit ?? 500));
  const defaultPowerW = computed(() =>
    Math.floor(selectedGpu()?.defaultPowerLimit ?? maxPowerW())
  );

  const currentPowerPct = computed(() => {
    const gpu = selectedGpu();
    if (!gpu || !gpu.supportsPowerLimiting || !gpu.maxPowerLimit) return 100;
    return Math.floor(clampPercent(((gpu.powerLimit ?? 0) / gpu.maxPowerLimit) * 100));
  });

  const defaultMarkerPct = computed(() => {
    const gpu = selectedGpu();
    if (!gpu || !gpu.supportsPowerLimiting || !gpu.maxPowerLimit || !gpu.defaultPowerLimit) {
      return null;
    }
    return clampPercent((gpu.defaultPowerLimit / gpu.maxPowerLimit) * 100);
  });

  const sleepEnableLimitW = computed(() => {
    const gpu = selectedGpu();
    const step = powerLimitsConfig().onSleepEnable;
    return Math.floor(step.powerLimit ?? gpu?.defaultPowerLimit ?? gpu?.minPowerLimit ?? 150);
  });

  const sleepDisableLimitW = computed(() => {
    const gpu = selectedGpu();
    const step = powerLimitsConfig().onSleepDisable;
    return Math.floor(step.powerLimit ?? gpu?.defaultPowerLimit ?? gpu?.maxPowerLimit ?? 250);
  });

  const sleepEnablePct = computed(() => {
    const maxW = selectedGpu()?.maxPowerLimit;
    if (!maxW) return 0;
    return Math.floor(clampPercent((sleepEnableLimitW() / maxW) * 100));
  });

  const sleepDisablePct = computed(() => {
    const maxW = selectedGpu()?.maxPowerLimit;
    if (!maxW) return 0;
    return Math.floor(clampPercent((sleepDisableLimitW() / maxW) * 100));
  });

  const defaultPowerPct = computed(() => {
    const maxW = selectedGpu()?.maxPowerLimit;
    if (!maxW) return 0;
    return Math.floor(clampPercent((defaultPowerW() / maxW) * 100));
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

  const isSleepEnableModified = computed(() => {
    const step = powerLimitsConfig().onSleepEnable;
    const def = AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS.onSleepEnable;
    const defLimit = selectedGpu()?.defaultPowerLimit;
    return (
      step.enabled !== def.enabled ||
      step.resetToDefault !== def.resetToDefault ||
      (defLimit !== undefined && step.powerLimit !== undefined && step.powerLimit !== defLimit)
    );
  });

  const isSleepDisableModified = computed(() => {
    const step = powerLimitsConfig().onSleepDisable;
    const def = AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS.onSleepDisable;
    const defLimit = selectedGpu()?.defaultPowerLimit;
    return (
      step.enabled !== def.enabled ||
      step.resetToDefault !== def.resetToDefault ||
      (defLimit !== undefined && step.powerLimit !== undefined && step.powerLimit !== defLimit)
    );
  });

  const isClockSleepEnableModified = computed(() => {
    const step = clockLimitsConfig().onSleepEnable;
    const def = AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS.onSleepEnable;
    return (
      step.enabled !== def.enabled ||
      step.resetToDefault !== def.resetToDefault ||
      (step.maxClockMhz !== undefined && step.maxClockMhz !== defaultSleepClock())
    );
  });

  const isClockSleepDisableModified = computed(() => {
    const step = clockLimitsConfig().onSleepDisable;
    const def = AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS.onSleepDisable;
    return (
      step.enabled !== def.enabled ||
      step.resetToDefault !== def.resetToDefault ||
      (step.maxClockMhz !== undefined && step.maxClockMhz !== maxClockMhz())
    );
  });

  const resetClockLimitSlot = (slot: "onSleepEnable" | "onSleepDisable") => {
    const def = AUTOMATION_CONFIGS_DEFAULT.GPU_CLOCK_LIMITS[slot];
    updateAutomationConfig("GPU_CLOCK_LIMITS", {
      [slot]: {
        enabled: def.enabled,
        resetToDefault: def.resetToDefault,
        maxClockMhz: slot === "onSleepEnable" ? defaultSleepClock() : maxClockMhz(),
      },
    });
  };

  const scheduleAfterburnerPathValidation = (nextPath: string) => {
    updateAutomationConfig("MSI_AFTERBURNER", { msiAfterburnerPath: nextPath });
    if (pathDebounceTimer !== null) {
      clearTimeout(pathDebounceTimer);
    }
    pathDebounceTimer = setTimeout(() => {
      pathDebounceTimer = null;
      if (panel() === "ENABLED" && afterburnerConfig().msiAfterburnerPath === nextPath) {
        void setMsiAfterburnerPath(nextPath, false);
      }
    }, 500);
  };

  const validateAfterburnerPathNow = (path: string) => {
    if (pathDebounceTimer !== null) {
      clearTimeout(pathDebounceTimer);
      pathDebounceTimer = null;
    }
    void setMsiAfterburnerPath(path, true);
  };

  const resetPowerLimitSlot = (slot: "onSleepEnable" | "onSleepDisable") => {
    const def = AUTOMATION_CONFIGS_DEFAULT.GPU_POWER_LIMITS[slot];
    updateAutomationConfig("GPU_POWER_LIMITS", {
      [slot]: {
        enabled: def.enabled,
        resetToDefault: def.resetToDefault,
        powerLimit: selectedGpu()?.defaultPowerLimit,
      },
    });
  };

  return (
    <Pane
      scrollable
      testID="gpu-automations-page"
      title={t("gpu-automations.title")}
      headerEnd={
        <If when={panel() !== "DISABLED"}>
          <View class="flex-row items-center gap-2">
            <If when={powerTabVisible()}>
              <Button
                testID="gpu-nvml-refresh-btn"
                variant="outline"
                size="sm"
                icon="refresh"
                label={t("shared.modals.refresh")}
                onPress={() => void refreshNvml()}
              />
            </If>
            <Button
              testID="gpu-disable-btn"
              variant="secondary"
              size="sm"
              label={t("gpu-automations.disable")}
              onPress={() => disableGpuAutomations()}
            />
          </View>
        </If>
      }
      tabs={
        <If when={panel() === "ENABLED"}>
          <Tabs
            testID="gpu-automations-tabs"
            showIcons
            value={activeTab()}
            onChange={(e) => activeTab.set(e.value)}
            options={[
              {
                value: "POWER_LIMITS",
                label: t("gpu-automations.tabs.powerLimiting"),
                icon: nvmlHasError() ? "exclamation-circle" : undefined,
              },
              {
                value: "MSI_AFTERBURNER",
                label: t("gpu-automations.tabs.msiAfterburner"),
                icon: afterburnerHasError() ? "exclamation-circle" : undefined,
              },
            ]}
          />
        </If>
      }
    >
      <If when={panel() !== "ENABLED"}>
        <View
          testID={panel() === "DISABLED" ? "gpu-gate-disabled" : "gpu-gate-no-sidecar"}
          class="items-center justify-center gap-5 py-10"
        >
          <View class="size-14 items-center justify-center rounded-full bg-surface-1">
            <Icon
              name={panel() === "DISABLED" ? "info" : "warning"}
              size={28}
              tone={panel() === "DISABLED" ? "primary" : "warning"}
            />
          </View>

          <Text class="max-w-xl text-center text-(length:--type-sm) leading-relaxed text-muted-foreground">
            {panel() === "DISABLED"
              ? stripHtml(t("gpu-automations.disabled.disabled"))
              : stripHtml(t("gpu-automations.disabled.noSidecar"))}
          </Text>

          <If when={panel() === "DISABLED"}>
            <Alert
              testID="gpu-enable-warning-alert"
              tone="info"
              icon="warning"
              class="w-full max-w-2xl"
              description={stripHtml(t("gpu-automations.enableWarning"))}
              action={
                <Button
                  testID="gpu-enable-btn"
                  variant="primary"
                  size="sm"
                  label={t("gpu-automations.enable")}
                  onPress={() => enableGpuAutomations()}
                />
              }
            />
          </If>

          <If when={panel() === "NO_SIDECAR"}>
            <View
              testID="gpu-elevated-sidecar-banner"
              class="flex-row flex-wrap items-center justify-center gap-3"
            >
              <Button
                testID="gpu-enable-elevated-btn"
                variant="primary"
                size="md"
                icon="shield"
                loading={elevatedSidecarOperation() === "enabling"}
                disabled={elevatedSidecarOperation() !== "idle"}
                label={t("gpu-automations.requestAdministrator")}
                onPress={() => void requestAdministrator()}
              />
              <Button
                testID="gpu-disable-nosidecar-btn"
                variant="secondary"
                size="md"
                label={t("gpu-automations.disable")}
                onPress={() => disableGpuAutomations()}
              />
            </View>
          </If>
        </View>
      </If>

      <If when={powerTabVisible()}>
        <View testID="gpu-power-limits-tab" class="gap-5">
          <If when={nvmlStatus() === "Initializing"}>
            <Card testID="gpu-nvml-initializing-card" class="items-center justify-center py-10">
              <Spinner
                size="lg"
                label={t("gpu-automations.powerLimiting.disabled.initializing")}
              />
            </Card>
          </If>

          <If when={ALL_NVML_ERROR_STATUSES.includes(nvmlStatus())}>
            <Alert
              testID="gpu-nvml-error-alert"
              tone="warning"
              icon="warning"
              description={nvmlErrorDescription(nvmlStatus())}
            />
          </If>

          <If when={nvmlStatus() === "InitComplete"}>
            <View class="gap-5">
              <View class="flex-row flex-wrap items-start gap-4">
                <View class="min-w-[300px] flex-1 gap-3">
                  <Text class="text-(length:--type-sm) text-muted-foreground">
                    {t("gpu-automations.powerLimiting.description")}
                  </Text>

                  <If
                    when={devices().length > 0}
                    else={
                      <Alert
                        testID="gpu-no-devices-alert"
                        tone="warning"
                        description={t("gpu-automations.powerLimiting.noGPUs")}
                      />
                    }
                  >
                    <View class="gap-2">
                      <Text class="text-(length:--type-sm) font-medium text-foreground">
                        {t("gpu-automations.powerLimiting.selectGPU")}
                      </Text>
                      <SettingList>
                        <Each of={devices()} key={(gpu) => gpu.id}>
                          {(gpu, index) => (
                            <View>
                              <If when={index() > 0}>
                                <Divider />
                              </If>
                              <SettingRow
                                testID={`gpu-device-row-${gpu().id}`}
                                title={gpu().name}
                                description={
                                  gpu().supportsPowerLimiting && gpu().supportsClockLocking
                                    ? `${Math.floor(gpu().minPowerLimit ?? 0)}W – ${Math.floor(gpu().maxPowerLimit ?? 0)}W · ${Math.floor(gpu().minGraphicsClockMhz ?? 0)} – ${Math.floor(gpu().maxGraphicsClockMhz ?? 0)} MHz`
                                    : gpu().supportsPowerLimiting
                                      ? `${Math.floor(gpu().minPowerLimit ?? 0)}W – ${Math.floor(gpu().maxPowerLimit ?? 0)}W`
                                      : gpu().supportsClockLocking
                                        ? `${Math.floor(gpu().minGraphicsClockMhz ?? 0)} – ${Math.floor(gpu().maxGraphicsClockMhz ?? 0)} MHz`
                                        : t("gpu-automations.powerLimiting.gpuUnsupported")
                                }
                                leading={
                                  <View
                                    class={`size-4 items-center justify-center rounded-full border ${
                                      gpu().selected
                                        ? "border-primary bg-surface-0"
                                        : "border-surface-4 bg-surface-0"
                                    }`}
                                  >
                                    <If when={gpu().selected}>
                                      <View class="size-2 rounded-full bg-primary" />
                                    </If>
                                  </View>
                                }
                              >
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
                              </SettingRow>
                            </View>
                          )}
                        </Each>
                      </SettingList>
                    </View>
                  </If>

                  <If when={selectedGpu()?.supportsPowerLimiting === false}>
                    <Alert
                      testID="gpu-unsupported-alert"
                      tone="destructive"
                      description={t("gpu-automations.powerLimiting.gpuPowerLimitsUnsupported")}
                    />
                  </If>
                </View>

                <Card
                  testID="gpu-current-power-limit-card"
                  variant="default"
                  class={`w-full max-w-[320px] shrink-0 gap-3 ${!gpuSupported() ? "opacity-60" : ""}`}
                >
                  <Text role="header" class="text-(length:--type-base) font-medium text-foreground">
                    {t("gpu-automations.powerLimiting.currentPowerLimit")}
                  </Text>

                  <View
                    testID="gpu-current-power-limit-bar"
                    class="relative h-9 w-full overflow-hidden rounded-(--radius) border border-surface-3 bg-surface-0 justify-center"
                  >
                    <If when={gpuSupported()}>
                      <View
                        class={`absolute inset-y-0 left-0 ${
                          selectedGpu()?.powerLimit === selectedGpu()?.defaultPowerLimit
                            ? "bg-info/70"
                            : "bg-primary/80"
                        }`}
                        style={{ width: `${currentPowerPct()}%` }}
                      />
                    </If>
                    <If when={defaultMarkerPct() !== null}>
                      <View
                        testID="gpu-default-limit-marker"
                        class="absolute inset-y-0 w-0.5 bg-foreground/80"
                        style={{ left: `${defaultMarkerPct()!}%` }}
                      />
                    </If>
                    <View class="px-3 flex-row items-center justify-center">
                      <Text
                        testID="gpu-current-power-limit-text"
                        class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                      >
                        {!selectedGpu()
                          ? t("gpu-automations.powerLimiting.noGPUSelected")
                          : !selectedGpu()!.supportsPowerLimiting
                            ? t("gpu-automations.powerLimiting.gpuUnsupported")
                            : `${Math.floor(selectedGpu()!.powerLimit ?? 0)}W · ${currentPowerPct()}%`}
                      </Text>
                    </View>
                  </View>

                  <If when={selectedGpu() !== null}>
                    <View class="flex-row items-center justify-between gap-2">
                      <Text
                        testID="gpu-current-min-watts"
                        class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground"
                      >
                        {selectedGpu()?.minPowerLimit !== undefined
                          ? `${Math.floor(selectedGpu()!.minPowerLimit!)}W`
                          : "-W"}
                      </Text>
                      <If when={selectedGpu()?.defaultPowerLimit !== undefined}>
                        <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                          {`${Math.floor(selectedGpu()!.defaultPowerLimit!)}W`}
                        </Text>
                      </If>
                      <Text
                        testID="gpu-current-max-watts"
                        class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground"
                      >
                        {selectedGpu()?.maxPowerLimit !== undefined
                          ? `${Math.floor(selectedGpu()!.maxPowerLimit!)}W`
                          : "-W"}
                      </Text>
                    </View>
                  </If>

                  <If when={clockLockSupported()}>
                    <Divider />
                    <View class="flex-row items-center justify-between gap-2">
                      <Text class="text-(length:--type-xs) text-muted-foreground">
                        {t("gpu-automations.clockLocking.currentClock")}
                      </Text>
                      <Text
                        testID="gpu-current-clock-text"
                        class="font-mono text-(length:--type-xs) font-medium tabular-nums text-foreground"
                      >
                        {selectedGpu()?.currentGraphicsClockMhz !== undefined
                          ? `${Math.floor(selectedGpu()!.currentGraphicsClockMhz!)} MHz`
                          : `${minClockMhz()} – ${maxClockMhz()} MHz`}
                      </Text>
                    </View>
                  </If>
                </Card>
              </View>

              <SettingCategory
                title={t("gpu-automations.automations")}
                disabled={!gpuSupported()}
              >
                <SettingList disabled={!gpuSupported()}>
                  <SettingRow
                    title={t("gpu-automations.powerLimiting.activatingSleepMode.title")}
                    description={t("gpu-automations.powerLimiting.activatingSleepMode.description")}
                    disabled={!gpuSupported()}
                    onResetDefault={
                      isSleepEnableModified()
                        ? () => resetPowerLimitSlot("onSleepEnable")
                        : undefined
                    }
                  >
                    <Switch
                      testID="gpu-sleep-enable-switch"
                      accessibilityLabel={t(
                        "gpu-automations.powerLimiting.activatingSleepMode.title"
                      )}
                      disabled={!gpuSupported()}
                      checked={powerLimitsConfig().onSleepEnable.enabled}
                      onChange={(e) =>
                        updateAutomationConfig("GPU_POWER_LIMITS", {
                          onSleepEnable: {
                            ...powerLimitsConfig().onSleepEnable,
                            enabled: e.checked,
                            powerLimit:
                              powerLimitsConfig().onSleepEnable.powerLimit ??
                              selectedGpu()?.defaultPowerLimit,
                          },
                        })
                      }
                    />
                  </SettingRow>

                  <If when={powerLimitsConfig().onSleepEnable.enabled}>
                    <SettingRowGroup>
                      <View class="gap-3 p-4">
                        <Checkbox
                          testID="gpu-sleep-enable-default-switch"
                          label={t("gpu-automations.powerLimiting.inputDefault")}
                          description={`(${defaultPowerW()}W / ${defaultPowerPct()}%)`}
                          disabled={!gpuSupported()}
                          checked={powerLimitsConfig().onSleepEnable.resetToDefault}
                          onChange={(e) =>
                            setSleepEnablePowerLimit({
                              limit: sleepEnableLimitW(),
                              default: e.checked,
                            })
                          }
                        />
                        <View
                          class={`gap-1.5 ${
                            powerLimitsConfig().onSleepEnable.resetToDefault ? "opacity-50" : ""
                          }`}
                        >
                          <View class="flex-row items-center justify-between gap-2">
                            <Text
                              testID="gpu-sleep-enable-watts"
                              class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                            >
                              {`${sleepEnableLimitW()}W`}
                            </Text>
                            <Text
                              testID="gpu-sleep-enable-pct"
                              class="font-mono text-(length:--type-sm) tabular-nums text-muted-foreground"
                            >
                              {`${sleepEnablePct()}%`}
                            </Text>
                          </View>
                          <Slider
                            testID="gpu-sleep-enable-slider"
                            accessibilityLabel={t(
                              "gpu-automations.powerLimiting.activatingSleepMode.title"
                            )}
                            min={minPowerW()}
                            max={maxPowerW()}
                            step={1}
                            disabled={
                              powerLimitsConfig().onSleepEnable.resetToDefault || !gpuSupported()
                            }
                            value={sleepEnableLimitW()}
                            onChange={(e) =>
                              setSleepEnablePowerLimit({
                                limit: Math.round(sliderNumber(e.value)),
                                default: false,
                              })
                            }
                          />
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${minPowerW()}W`}
                            </Text>
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${maxPowerW()}W`}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </SettingRowGroup>
                  </If>

                  <Divider />

                  <SettingRow
                    title={t("gpu-automations.powerLimiting.deactivatingSleepMode.title")}
                    description={t(
                      "gpu-automations.powerLimiting.deactivatingSleepMode.description"
                    )}
                    disabled={!gpuSupported()}
                    onResetDefault={
                      isSleepDisableModified()
                        ? () => resetPowerLimitSlot("onSleepDisable")
                        : undefined
                    }
                  >
                    <Switch
                      testID="gpu-sleep-disable-switch"
                      accessibilityLabel={t(
                        "gpu-automations.powerLimiting.deactivatingSleepMode.title"
                      )}
                      disabled={!gpuSupported()}
                      checked={powerLimitsConfig().onSleepDisable.enabled}
                      onChange={(e) =>
                        updateAutomationConfig("GPU_POWER_LIMITS", {
                          onSleepDisable: {
                            ...powerLimitsConfig().onSleepDisable,
                            enabled: e.checked,
                            powerLimit:
                              powerLimitsConfig().onSleepDisable.powerLimit ??
                              selectedGpu()?.defaultPowerLimit,
                          },
                        })
                      }
                    />
                  </SettingRow>

                  <If when={powerLimitsConfig().onSleepDisable.enabled}>
                    <SettingRowGroup>
                      <View class="gap-3 p-4">
                        <Checkbox
                          testID="gpu-sleep-disable-default-switch"
                          label={t("gpu-automations.powerLimiting.inputDefault")}
                          description={`(${defaultPowerW()}W / ${defaultPowerPct()}%)`}
                          disabled={!gpuSupported()}
                          checked={powerLimitsConfig().onSleepDisable.resetToDefault}
                          onChange={(e) =>
                            setSleepDisablePowerLimit({
                              limit: sleepDisableLimitW(),
                              default: e.checked,
                            })
                          }
                        />
                        <View
                          class={`gap-1.5 ${
                            powerLimitsConfig().onSleepDisable.resetToDefault ? "opacity-50" : ""
                          }`}
                        >
                          <View class="flex-row items-center justify-between gap-2">
                            <Text
                              testID="gpu-sleep-disable-watts"
                              class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                            >
                              {`${sleepDisableLimitW()}W`}
                            </Text>
                            <Text
                              testID="gpu-sleep-disable-pct"
                              class="font-mono text-(length:--type-sm) tabular-nums text-muted-foreground"
                            >
                              {`${sleepDisablePct()}%`}
                            </Text>
                          </View>
                          <Slider
                            testID="gpu-sleep-disable-slider"
                            accessibilityLabel={t(
                              "gpu-automations.powerLimiting.deactivatingSleepMode.title"
                            )}
                            min={minPowerW()}
                            max={maxPowerW()}
                            step={1}
                            disabled={
                              powerLimitsConfig().onSleepDisable.resetToDefault || !gpuSupported()
                            }
                            value={sleepDisableLimitW()}
                            onChange={(e) =>
                              setSleepDisablePowerLimit({
                                limit: Math.round(sliderNumber(e.value)),
                                default: false,
                              })
                            }
                          />
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${minPowerW()}W`}
                            </Text>
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${maxPowerW()}W`}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </SettingRowGroup>
                  </If>
                </SettingList>
              </SettingCategory>

              <SettingCategory
                title={t("gpu-automations.clockLocking.title")}
                description={t("gpu-automations.clockLocking.description")}
                disabled={!clockLockSupported()}
              >
                <If when={selectedGpu() !== null && !clockLockSupported()}>
                  <Alert
                    testID="gpu-clock-unsupported-alert"
                    tone="info"
                    description={t("gpu-automations.clockLocking.unsupported")}
                  />
                </If>
                <SettingList testID="gpu-clock-locking-list" disabled={!clockLockSupported()}>
                  <SettingRow
                    title={t("gpu-automations.clockLocking.activatingSleepMode.title")}
                    description={t("gpu-automations.clockLocking.activatingSleepMode.description")}
                    disabled={!clockLockSupported()}
                    onResetDefault={
                      isClockSleepEnableModified()
                        ? () => resetClockLimitSlot("onSleepEnable")
                        : undefined
                    }
                  >
                    <Switch
                      testID="gpu-clock-sleep-enable-switch"
                      accessibilityLabel={t(
                        "gpu-automations.clockLocking.activatingSleepMode.title"
                      )}
                      disabled={!clockLockSupported()}
                      checked={clockLimitsConfig().onSleepEnable.enabled}
                      onChange={(e) =>
                        updateAutomationConfig("GPU_CLOCK_LIMITS", {
                          enabled: true,
                          onSleepEnable: {
                            ...clockLimitsConfig().onSleepEnable,
                            enabled: e.checked,
                            maxClockMhz:
                              clockLimitsConfig().onSleepEnable.maxClockMhz ?? defaultSleepClock(),
                          },
                        })
                      }
                    />
                  </SettingRow>

                  <If when={clockLimitsConfig().onSleepEnable.enabled}>
                    <SettingRowGroup>
                      <View class="gap-3 p-4">
                        <Checkbox
                          testID="gpu-clock-sleep-enable-default-switch"
                          label={t("gpu-automations.clockLocking.inputDefault")}
                          disabled={!clockLockSupported()}
                          checked={clockLimitsConfig().onSleepEnable.resetToDefault}
                          onChange={(e) =>
                            setSleepEnableClockLimit({
                              maxClockMhz: sleepEnableClockMhz(),
                              resetToDefault: e.checked,
                            })
                          }
                        />
                        <View
                          class={`gap-1.5 ${
                            clockLimitsConfig().onSleepEnable.resetToDefault ? "opacity-50" : ""
                          }`}
                        >
                          <View class="flex-row items-center justify-between gap-2">
                            <Text
                              testID="gpu-clock-sleep-enable-mhz"
                              class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                            >
                              {`${minClockMhz()} – ${sleepEnableClockMhz()} MHz`}
                            </Text>
                            <Text class="text-(length:--type-xs) text-muted-foreground">
                              {t("gpu-automations.clockLocking.maxClockLabel")}
                            </Text>
                          </View>
                          <Slider
                            testID="gpu-clock-sleep-enable-slider"
                            accessibilityLabel={t(
                              "gpu-automations.clockLocking.activatingSleepMode.title"
                            )}
                            min={minClockMhz()}
                            max={maxClockMhz()}
                            step={15}
                            disabled={
                              clockLimitsConfig().onSleepEnable.resetToDefault ||
                              !clockLockSupported()
                            }
                            value={sleepEnableClockMhz()}
                            onChange={(e) =>
                              setSleepEnableClockLimit({
                                maxClockMhz: Math.round(sliderNumber(e.value)),
                                resetToDefault: false,
                              })
                            }
                          />
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${minClockMhz()} MHz`}
                            </Text>
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${maxClockMhz()} MHz`}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </SettingRowGroup>
                  </If>

                  <Divider />

                  <SettingRow
                    title={t("gpu-automations.clockLocking.deactivatingSleepMode.title")}
                    description={t(
                      "gpu-automations.clockLocking.deactivatingSleepMode.description"
                    )}
                    disabled={!clockLockSupported()}
                    onResetDefault={
                      isClockSleepDisableModified()
                        ? () => resetClockLimitSlot("onSleepDisable")
                        : undefined
                    }
                  >
                    <Switch
                      testID="gpu-clock-sleep-disable-switch"
                      accessibilityLabel={t(
                        "gpu-automations.clockLocking.deactivatingSleepMode.title"
                      )}
                      disabled={!clockLockSupported()}
                      checked={clockLimitsConfig().onSleepDisable.enabled}
                      onChange={(e) =>
                        updateAutomationConfig("GPU_CLOCK_LIMITS", {
                          enabled: true,
                          onSleepDisable: {
                            ...clockLimitsConfig().onSleepDisable,
                            enabled: e.checked,
                            maxClockMhz:
                              clockLimitsConfig().onSleepDisable.maxClockMhz ?? maxClockMhz(),
                          },
                        })
                      }
                    />
                  </SettingRow>

                  <If when={clockLimitsConfig().onSleepDisable.enabled}>
                    <SettingRowGroup>
                      <View class="gap-3 p-4">
                        <Checkbox
                          testID="gpu-clock-sleep-disable-default-switch"
                          label={t("gpu-automations.clockLocking.inputDefault")}
                          disabled={!clockLockSupported()}
                          checked={clockLimitsConfig().onSleepDisable.resetToDefault}
                          onChange={(e) =>
                            setSleepDisableClockLimit({
                              maxClockMhz: sleepDisableClockMhz(),
                              resetToDefault: e.checked,
                            })
                          }
                        />
                        <View
                          class={`gap-1.5 ${
                            clockLimitsConfig().onSleepDisable.resetToDefault ? "opacity-50" : ""
                          }`}
                        >
                          <View class="flex-row items-center justify-between gap-2">
                            <Text
                              testID="gpu-clock-sleep-disable-mhz"
                              class="font-mono text-(length:--type-sm) font-medium tabular-nums text-foreground"
                            >
                              {`${minClockMhz()} – ${sleepDisableClockMhz()} MHz`}
                            </Text>
                            <Text class="text-(length:--type-xs) text-muted-foreground">
                              {t("gpu-automations.clockLocking.maxClockLabel")}
                            </Text>
                          </View>
                          <Slider
                            testID="gpu-clock-sleep-disable-slider"
                            accessibilityLabel={t(
                              "gpu-automations.clockLocking.deactivatingSleepMode.title"
                            )}
                            min={minClockMhz()}
                            max={maxClockMhz()}
                            step={15}
                            disabled={
                              clockLimitsConfig().onSleepDisable.resetToDefault ||
                              !clockLockSupported()
                            }
                            value={sleepDisableClockMhz()}
                            onChange={(e) =>
                              setSleepDisableClockLimit({
                                maxClockMhz: Math.round(sliderNumber(e.value)),
                                resetToDefault: false,
                              })
                            }
                          />
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${minClockMhz()} MHz`}
                            </Text>
                            <Text class="font-mono text-(length:--type-xs) tabular-nums text-muted-foreground">
                              {`${maxClockMhz()} MHz`}
                            </Text>
                          </View>
                        </View>
                      </View>
                    </SettingRowGroup>
                  </If>
                </SettingList>
              </SettingCategory>

              <Alert
                testID="gpu-power-limits-warning-alert"
                tone="info"
                icon="warning"
                description={t("gpu-automations.powerLimiting.enabledWarning")}
                action={
                  <Button
                    testID="gpu-power-limits-disable-btn"
                    variant="secondary"
                    size="sm"
                    label={t("gpu-automations.disable")}
                    onPress={() => disableGpuAutomations()}
                  />
                }
              />
            </View>
          </If>
        </View>
      </If>

      <If when={panel() === "ENABLED" && activeTab() === "MSI_AFTERBURNER"}>
        <View testID="gpu-afterburner-tab" class="gap-5">
          <View class="flex-row items-center justify-between gap-4">
            <Text class="min-w-0 flex-1 text-(length:--type-sm) text-muted-foreground">
              {stripHtml(t("gpu-automations.msiAfterburner.description"))}
            </Text>
            <Image
              testID="gpu-afterburner-icon"
              src={afterburnerIcon}
              class="size-16 shrink-0"
              style={{ objectFit: "contain" }}
            />
          </View>

          <SettingCategory
            title={t("gpu-automations.msiAfterburner.executable.title")}
            description={stripHtml(t("gpu-automations.msiAfterburner.executable.description"))}
          >
            <SettingList>
              <SettingRow
                title={t("gpu-automations.msiAfterburner.executable.title")}
                onResetDefault={
                  afterburnerConfig().msiAfterburnerPath !==
                  AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER.msiAfterburnerPath
                    ? () =>
                        validateAfterburnerPathNow(
                          AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER.msiAfterburnerPath
                        )
                    : undefined
                }
                bottom={
                  <View class="gap-3">
                    <View class="flex-row items-center gap-2">
                      <View class="min-w-0 flex-1">
                        <Input
                          testID="gpu-afterburner-path-input"
                          accessibilityLabel={t(
                            "gpu-automations.msiAfterburner.executable.title"
                          )}
                          leadingIcon="folder"
                          value={afterburnerConfig().msiAfterburnerPath}
                          onChange={(e) => scheduleAfterburnerPathValidation(e.value)}
                          onSubmit={() =>
                            validateAfterburnerPathNow(afterburnerConfig().msiAfterburnerPath)
                          }
                        />
                      </View>
                      <Button
                        testID="gpu-afterburner-verify-btn"
                        variant="outline"
                        size="md"
                        icon="refresh"
                        loading={msiAfterburnerStatus() === "CHECKING"}
                        label={t("shared.modals.refresh")}
                        onPress={() =>
                          validateAfterburnerPathNow(afterburnerConfig().msiAfterburnerPath)
                        }
                      />
                    </View>

                    <If when={msiAfterburnerStatus() !== "UNKNOWN"}>
                      <Alert
                        testID="gpu-afterburner-status-alert"
                        tone={afterburnerAlertTone()}
                        description={afterburnerStatusText(msiAfterburnerStatus())}
                        action={
                          <If when={msiAfterburnerStatus() === "CHECKING"}>
                            <Spinner size="sm" />
                          </If>
                        }
                      />
                    </If>
                  </View>
                }
              />
            </SettingList>
          </SettingCategory>

          <SettingCategory title={t("gpu-automations.automations")}>
            <SettingList>
              <SettingRow
                title={t("gpu-automations.msiAfterburner.sleepModeEnable.title")}
                description={t("gpu-automations.msiAfterburner.sleepModeEnable.description")}
                onResetDefault={
                  afterburnerConfig().onSleepEnableProfile !==
                  AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER.onSleepEnableProfile
                    ? () =>
                        updateAutomationConfig("MSI_AFTERBURNER", {
                          onSleepEnableProfile:
                            AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER.onSleepEnableProfile,
                        })
                    : undefined
                }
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
                title={t("gpu-automations.msiAfterburner.sleepModeDisable.title")}
                description={t("gpu-automations.msiAfterburner.sleepModeDisable.description")}
                onResetDefault={
                  afterburnerConfig().onSleepDisableProfile !==
                  AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER.onSleepDisableProfile
                    ? () =>
                        updateAutomationConfig("MSI_AFTERBURNER", {
                          onSleepDisableProfile:
                            AUTOMATION_CONFIGS_DEFAULT.MSI_AFTERBURNER.onSleepDisableProfile,
                        })
                    : undefined
                }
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
            </SettingList>
          </SettingCategory>

          <Alert
            testID="gpu-afterburner-warning-alert"
            tone="info"
            icon="warning"
            description={stripHtml(t("gpu-automations.msiAfterburner.enabledWarning"))}
            action={
              <Button
                testID="gpu-afterburner-disable-btn"
                variant="secondary"
                size="sm"
                label={t("gpu-automations.disable")}
                onPress={() => disableGpuAutomations()}
              />
            }
          />
        </View>
      </If>
    </Pane>
  );
}
