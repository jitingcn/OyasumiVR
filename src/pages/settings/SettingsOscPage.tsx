import { cleanup, computed, effect, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import { APP_SETTINGS_DEFAULT, type OSCTarget } from "../../models";
import {
  appSettings,
  invokeCore,
  oscVrchatAddress,
  updateAppSettings,
} from "../../services";
import {
  Alert,
  Divider,
  Icon,
  Input,
  NumberInput,
  Pane,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Spinner,
  Switch,
  Tooltip,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

type FieldValidationState = "valid" | "invalid" | "validating";

function parsePortFromAddress(address: string | null | undefined): number | null {
  if (!address) return null;
  const trimmed = address.trim();
  const colonIdx = trimmed.lastIndexOf(":");
  if (colonIdx === -1) return null;
  const parsed = Number.parseInt(trimmed.slice(colonIdx + 1), 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : null;
}

function isValidPort(port: number | null): port is number {
  return port !== null && Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function SettingsOscPage(_props: SettingsPageProps) {
  const defaults = APP_SETTINGS_DEFAULT;

  const hostDraft = signal<string | null>(null);
  const portDraft = signal<number | null | undefined>(undefined);
  const hostValidation = signal<FieldValidationState>("valid");
  const portValidation = signal<FieldValidationState>("valid");

  let disposed = false;
  let hostValidationGen = 0;
  let hostDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let portDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  const hostValue = computed(() => hostDraft() ?? appSettings().oscCustomTargetHost);
  const portValue = computed<number | null>(() =>
    portDraft() !== undefined ? portDraft()! : appSettings().oscCustomTargetPort
  );

  effect(() => {
    cleanup(() => {
      disposed = true;
      if (hostDebounceTimer !== null) {
        clearTimeout(hostDebounceTimer);
        hostDebounceTimer = null;
      }
      if (portDebounceTimer !== null) {
        clearTimeout(portDebounceTimer);
        portDebounceTimer = null;
      }
    });
  });

  const isTargetEnabled = (target: OSCTarget): boolean =>
    appSettings().oscTargets.includes(target);

  const setTargetEnabled = (target: OSCTarget, enabled: boolean) => {
    const current = appSettings().oscTargets;
    const next = enabled
      ? Array.from(new Set([...current, target]))
      : current.filter((item) => item !== target);
    updateAppSettings({ oscTargets: next });
  };

  const showVrcDuplicateWarning = computed(() => {
    const settings = appSettings();
    if (
      !settings.oscTargets.includes("VRCHAT_OSCQUERY") ||
      !settings.oscTargets.includes("CUSTOM")
    ) {
      return false;
    }
    const host = settings.oscCustomTargetHost.trim().toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost") {
      return false;
    }
    const vrcPort = parsePortFromAddress(oscVrchatAddress());
    if (vrcPort === null) return false;
    return vrcPort === settings.oscCustomTargetPort;
  });

  const validateHost = async (rawHost: string) => {
    const gen = ++hostValidationGen;
    const trimmed = rawHost.trim();
    const valid =
      trimmed.length > 0 &&
      (await invokeCore<boolean>("osc_valid_addr", { addr: `${trimmed}:1` }).catch(() => false));
    if (disposed || gen !== hostValidationGen) return;

    if (valid) {
      hostValidation.set("valid");
      updateAppSettings({ oscCustomTargetHost: trimmed });
      if (hostDraft() === rawHost) {
        hostDraft.set(null);
      }
    } else {
      setTargetEnabled("CUSTOM", false);
      hostValidation.set("invalid");
    }
  };

  const handleHostChange = (value: string) => {
    hostDraft.set(value);
    hostValidationGen += 1;
    hostValidation.set("validating");
    if (hostDebounceTimer !== null) clearTimeout(hostDebounceTimer);
    hostDebounceTimer = setTimeout(() => {
      hostDebounceTimer = null;
      void validateHost(value);
    }, 500);
  };

  const handleHostReset = () => {
    if (hostDebounceTimer !== null) {
      clearTimeout(hostDebounceTimer);
      hostDebounceTimer = null;
    }
    hostValidationGen += 1;
    hostDraft.set(null);
    hostValidation.set("valid");
    updateAppSettings({ oscCustomTargetHost: defaults.oscCustomTargetHost });
  };

  const validatePort = (port: number | null) => {
    if (disposed) return;
    if (isValidPort(port)) {
      portValidation.set("valid");
      updateAppSettings({ oscCustomTargetPort: port });
      if (portDraft() === port) {
        portDraft.set(undefined);
      }
    } else {
      setTargetEnabled("CUSTOM", false);
      portValidation.set("invalid");
    }
  };

  const handlePortChange = (port: number | null) => {
    portDraft.set(port);
    portValidation.set("validating");
    if (portDebounceTimer !== null) clearTimeout(portDebounceTimer);
    portDebounceTimer = setTimeout(() => {
      portDebounceTimer = null;
      validatePort(port);
    }, 500);
  };

  const handlePortReset = () => {
    if (portDebounceTimer !== null) {
      clearTimeout(portDebounceTimer);
      portDebounceTimer = null;
    }
    portDraft.set(undefined);
    portValidation.set("valid");
    updateAppSettings({ oscCustomTargetPort: defaults.oscCustomTargetPort });
  };

  return (
    <Pane title={t("settings.osc.title")} scrollable testID="settings-osc-page">
      <Text class="text-(length:--type-sm) text-muted-foreground">
        {t("settings.osc.description")}
      </Text>

      {/* 1. OSC Targets */}
      <SettingCategory
        title={t("settings.osc.targets.title")}
        description={t("settings.osc.targets.description")}
        testID="osc-targets-card"
      >
        <If when={showVrcDuplicateWarning()}>
          <Alert
            testID="osc-duplicate-warning"
            tone="warning"
            description={t("settings.osc.targets.vrchatTargetWarning")}
          />
        </If>

        <SettingList>
          <SettingRow
            title={t("settings.osc.targets.vrchat.title")}
            description={t("settings.osc.targets.vrchat.description")}
            onResetDefault={
              isTargetEnabled("VRCHAT_OSCQUERY") !==
              defaults.oscTargets.includes("VRCHAT_OSCQUERY")
                ? () =>
                    setTargetEnabled(
                      "VRCHAT_OSCQUERY",
                      defaults.oscTargets.includes("VRCHAT_OSCQUERY")
                    )
                : undefined
            }
          >
            <Switch
              testID="osc-target-vrchat-switch"
              accessibilityLabel={t("settings.osc.targets.vrchat.title")}
              checked={isTargetEnabled("VRCHAT_OSCQUERY")}
              onChange={(event) => setTargetEnabled("VRCHAT_OSCQUERY", event.checked)}
            />
          </SettingRow>
        </SettingList>

        <SettingList>
          <SettingRow
            title={t("settings.osc.targets.custom.title")}
            description={t("settings.osc.targets.custom.description")}
            onResetDefault={
              isTargetEnabled("CUSTOM") !== defaults.oscTargets.includes("CUSTOM")
                ? () => setTargetEnabled("CUSTOM", defaults.oscTargets.includes("CUSTOM"))
                : undefined
            }
          >
            <Switch
              testID="osc-target-custom-switch"
              accessibilityLabel={t("settings.osc.targets.custom.title")}
              checked={isTargetEnabled("CUSTOM")}
              onChange={(event) => setTargetEnabled("CUSTOM", event.checked)}
            />
          </SettingRow>

          <SettingRowGroup class="mb-2">
            <SettingRow
              title={t("settings.osc.targets.custom.host.title")}
              description={t("settings.osc.targets.custom.host.description")}
              stackedAction
              onResetDefault={
                hostValue() !== defaults.oscCustomTargetHost ? handleHostReset : undefined
              }
            >
              <View class="flex-row items-center gap-2">
                <If when={hostValidation() === "validating"}>
                  <View
                    tooltip={
                      <Tooltip
                        placement="left"
                        label={t("settings.osc.targets.custom.host.validation.validating")}
                      />
                    }
                  >
                    <Spinner testID="osc-host-validating-spinner" size="sm" />
                  </View>
                </If>
                <If when={hostValidation() === "invalid"}>
                  <View
                    tooltip={
                      <Tooltip
                        placement="left"
                        label={t("settings.osc.targets.custom.host.validation.invalid")}
                      />
                    }
                  >
                    <Icon name="exclamation-circle" size={16} tone="destructive" />
                  </View>
                </If>
                <Input
                  testID="osc-custom-host-input"
                  accessibilityLabel={t("settings.osc.targets.custom.host.title")}
                  placeholder="127.0.0.1"
                  class="w-48"
                  value={hostValue()}
                  invalid={hostValidation() === "invalid"}
                  onChange={(event) => handleHostChange(event.value)}
                  onSubmit={() => {
                    if (hostDebounceTimer !== null) {
                      clearTimeout(hostDebounceTimer);
                      hostDebounceTimer = null;
                    }
                    void validateHost(hostValue());
                  }}
                />
              </View>
              <If when={hostValidation() === "invalid"}>
                <Text
                  testID="osc-host-validation-error"
                  role="alert"
                  class="text-(length:--type-xs) text-destructive"
                >
                  {t("settings.osc.targets.custom.host.validation.invalid")}
                </Text>
              </If>
            </SettingRow>

            <Divider />

            <SettingRow
              title={t("settings.osc.targets.custom.port.title")}
              description={t("settings.osc.targets.custom.port.description")}
              stackedAction
              onResetDefault={
                portValue() !== defaults.oscCustomTargetPort ? handlePortReset : undefined
              }
            >
              <View class="flex-row items-center gap-2">
                <If when={portValidation() === "validating"}>
                  <View
                    tooltip={
                      <Tooltip
                        placement="left"
                        label={t("settings.osc.targets.custom.port.validation.validating")}
                      />
                    }
                  >
                    <Spinner testID="osc-port-validating-spinner" size="sm" />
                  </View>
                </If>
                <If when={portValidation() === "invalid"}>
                  <View
                    tooltip={
                      <Tooltip
                        placement="left"
                        label={t("settings.osc.targets.custom.port.validation.invalid")}
                      />
                    }
                  >
                    <Icon name="exclamation-circle" size={16} tone="destructive" />
                  </View>
                </If>
                <NumberInput
                  testID="osc-custom-port-input"
                  accessibilityLabel={t("settings.osc.targets.custom.port.title")}
                  placeholder="9000"
                  class="w-36"
                  min={1}
                  max={65535}
                  step={1}
                  value={portValue()}
                  invalid={portValidation() === "invalid"}
                  onChange={(event) => handlePortChange(event.value)}
                />
              </View>
              <If when={portValidation() === "invalid"}>
                <Text
                  testID="osc-port-validation-error"
                  role="alert"
                  class="text-(length:--type-xs) text-destructive"
                >
                  {t("settings.osc.targets.custom.port.validation.invalid")}
                </Text>
              </If>
            </SettingRow>
          </SettingRowGroup>
        </SettingList>
      </SettingCategory>

      {/* 2. Advanced Options */}
      <SettingCategory title={t("settings.osc.advanced.title")} testID="osc-server-card">
        <SettingList>
          <SettingRow
            title={t("settings.osc.advanced.oscServerEnabled.title")}
            description={t("settings.osc.advanced.oscServerEnabled.description")}
            onResetDefault={
              appSettings().oscServerEnabled !== defaults.oscServerEnabled
                ? () => updateAppSettings({ oscServerEnabled: defaults.oscServerEnabled })
                : undefined
            }
          >
            <Switch
              testID="osc-server-enabled-switch"
              accessibilityLabel={t("settings.osc.advanced.oscServerEnabled.title")}
              checked={appSettings().oscServerEnabled}
              onChange={(event) => updateAppSettings({ oscServerEnabled: event.checked })}
            />
          </SettingRow>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
