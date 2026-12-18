import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import type { OSCTarget } from "../../models";
import {
  appSettings,
  invokeCore,
  oscQueryServerAddress,
  oscServerAddress,
  oscServerRunning,
  oscVrchatAddress,
  updateAppSettings,
} from "../../services";
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Divider,
  Field,
  Input,
  NumberInput,
  Pane,
  SectionHeader,
  SettingRow,
  Spinner,
  Switch,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

type ValidationState = "valid" | "invalid" | "validating";

export function SettingsOscPage(_props: SettingsPageProps) {
  const hostDraft = signal(appSettings().oscCustomTargetHost);
  const portDraft = signal<number | null>(appSettings().oscCustomTargetPort);
  const validationState = signal<ValidationState>("valid");
  const validationError = signal<string | null>(null);
  let validationSeq = 0;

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
    if (!settings.oscTargets.includes("VRCHAT_OSCQUERY") || !settings.oscTargets.includes("CUSTOM")) {
      return false;
    }
    const host = settings.oscCustomTargetHost.trim().toLowerCase();
    return (host === "127.0.0.1" || host === "localhost") && settings.oscCustomTargetPort === 9000;
  });

  const validateAndPersistCustomTarget = async (host: string, port: number | null) => {
    const seq = ++validationSeq;
    const trimmedHost = host.trim();
    if (!trimmedHost) {
      validationState.set("invalid");
      validationError.set(t("settings.osc.targets.custom.host.validation.invalid"));
      return;
    }
    if (port === null || !Number.isInteger(port) || port < 1 || port > 65535) {
      validationState.set("invalid");
      validationError.set(t("settings.osc.targets.custom.port.validation.invalid"));
      return;
    }

    validationState.set("validating");
    validationError.set(null);
    const addr = `${trimmedHost}:${port}`;
    try {
      const ok = Boolean(await invokeCore<boolean>("osc_valid_addr", { addr }));
      if (seq !== validationSeq) return;
      if (ok) {
        validationState.set("valid");
        validationError.set(null);
        updateAppSettings({
          oscCustomTargetHost: trimmedHost,
          oscCustomTargetPort: port,
        });
      } else {
        validationState.set("invalid");
        validationError.set(t("settings.osc.targets.custom.host.validation.invalid"));
      }
    } catch {
      if (seq !== validationSeq) return;
      validationState.set("invalid");
      validationError.set(t("settings.osc.targets.custom.host.validation.invalid"));
    }
  };

  return (
    <Pane scrollable testID="settings-osc-page">
      <SectionHeader
        title={t("settings.osc.title")}
        description={t("settings.osc.description")}
        icon="radio"
        badge={
          <Badge
            testID="osc-server-status-badge"
            label={
              oscServerRunning()
                ? t("settings.troubleshooting.status.steamvr.INITIALIZED")
                : t("settings.troubleshooting.status.osc.off")
            }
            tone={oscServerRunning() ? "success" : "secondary"}
            icon={oscServerRunning() ? "wifi" : "wifi-off"}
          />
        }
      />

      <Card testID="osc-server-card">
        <CardHeader>
          <CardTitle>{t("settings.osc.advanced.title")}</CardTitle>
          <CardDescription>{t("settings.osc.advanced.oscServerEnabled.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.osc.advanced.oscServerEnabled.title")}
            description={t("settings.osc.advanced.oscServerEnabled.description")}
            icon="radio"
          >
            <Switch
              testID="osc-server-enabled-switch"
              accessibilityLabel={t("settings.osc.advanced.oscServerEnabled.title")}
              checked={appSettings().oscServerEnabled}
              onChange={(event) => updateAppSettings({ oscServerEnabled: event.checked })}
            />
          </SettingRow>

          <Divider />

          <View class="flex-row flex-wrap items-center gap-3">
            <View class="gap-1">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("settings.troubleshooting.status.osc.label")}
              </Text>
              <Badge
                testID="osc-server-address-badge"
                label={oscServerAddress() ?? t("shared.common.none")}
                tone={oscServerAddress() ? "info" : "secondary"}
              />
            </View>
            <View class="gap-1">
              <Text class="text-(length:--type-xs) text-muted-foreground">OSCQuery</Text>
              <Badge
                testID="osc-oscquery-address-badge"
                label={oscQueryServerAddress() ?? t("shared.common.none")}
                tone={oscQueryServerAddress() ? "info" : "secondary"}
              />
            </View>
            <View class="gap-1">
              <Text class="text-(length:--type-xs) text-muted-foreground">
                {t("settings.osc.targets.vrchat.title")}
              </Text>
              <Badge
                testID="osc-vrchat-address-badge"
                label={oscVrchatAddress() ?? t("shared.common.none")}
                tone={oscVrchatAddress() ? "success" : "secondary"}
              />
            </View>
          </View>
        </CardContent>
      </Card>

      <Card testID="osc-targets-card">
        <CardHeader>
          <CardTitle>{t("settings.osc.targets.title")}</CardTitle>
          <CardDescription>{t("settings.osc.targets.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <If when={showVrcDuplicateWarning()}>
            <Alert
              testID="osc-duplicate-warning"
              tone="warning"
              description={t("settings.osc.targets.vrchatTargetWarning")}
            />
          </If>

          <SettingRow
            title={t("settings.osc.targets.vrchat.title")}
            description={t("settings.osc.targets.vrchat.description")}
            icon="link"
          >
            <Checkbox
              testID="osc-target-vrchat-checkbox"
              accessibilityLabel={t("settings.osc.targets.vrchat.title")}
              checked={isTargetEnabled("VRCHAT_OSCQUERY")}
              onChange={(event) => setTargetEnabled("VRCHAT_OSCQUERY", event.checked)}
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.osc.targets.custom.title")}
            description={t("settings.osc.targets.custom.description")}
            icon="sliders"
          >
            <Checkbox
              testID="osc-target-custom-checkbox"
              accessibilityLabel={t("settings.osc.targets.custom.title")}
              checked={isTargetEnabled("CUSTOM")}
              onChange={(event) => setTargetEnabled("CUSTOM", event.checked)}
            />
          </SettingRow>

          <View class="gap-3 rounded-(--radius) border border-border bg-surface-1 p-3">
            <View class="flex-row flex-wrap items-start gap-3">
              <Field
                label={t("settings.osc.targets.custom.host.title")}
                description={t("settings.osc.targets.custom.host.description")}
                error={validationState() === "invalid" ? (validationError() ?? undefined) : undefined}
                class="min-w-48 flex-1"
              >
                <Input
                  testID="osc-custom-host-input"
                  accessibilityLabel={t("settings.osc.targets.custom.host.title")}
                  placeholder="127.0.0.1"
                  value={hostDraft()}
                  invalid={validationState() === "invalid"}
                  onChange={(event) => {
                    hostDraft.set(event.value);
                    void validateAndPersistCustomTarget(event.value, portDraft());
                  }}
                />
              </Field>

              <Field
                label={t("settings.osc.targets.custom.port.title")}
                description={t("settings.osc.targets.custom.port.description")}
                class="w-40"
              >
                <NumberInput
                  testID="osc-custom-port-input"
                  accessibilityLabel={t("settings.osc.targets.custom.port.title")}
                  min={1}
                  max={65535}
                  step={1}
                  value={portDraft()}
                  invalid={validationState() === "invalid"}
                  onChange={(event) => {
                    portDraft.set(event.value);
                    void validateAndPersistCustomTarget(hostDraft(), event.value);
                  }}
                />
              </Field>
            </View>

            <View class="flex-row items-center gap-2">
              <If
                when={validationState() === "validating"}
                else={
                  <Badge
                    testID="osc-addr-validation-badge"
                    label={
                      validationState() === "valid"
                        ? `${hostDraft().trim()}:${portDraft() ?? ""}`
                        : t("settings.osc.targets.custom.host.validation.invalid")
                    }
                    tone={validationState() === "valid" ? "success" : "destructive"}
                    icon={validationState() === "valid" ? "check-circle" : "alert-circle"}
                  />
                }
              >
                <Spinner
                  size="sm"
                  label={t("settings.osc.targets.custom.host.validation.validating")}
                />
              </If>
            </View>
          </View>
        </CardContent>
      </Card>
    </Pane>
  );
}
