import { batch, computed, openUrl, Scroll, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import { APP_SETTINGS_DEFAULT } from "../../models";
import {
  appSettings,
  MqttClient,
  reconnectMqtt,
  updateAppSettings,
} from "../../services";
import { unprotectSecret } from "../../utils/secrets";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Divider,
  Input,
  NumberInput,
  SettingList,
  SettingRow,
  Switch,
} from "../../ui";
import { stripHtml } from "./shared";

export interface MqttConfigModalProps {
  open: boolean;
  onClose: () => void;
}

type TestResultState = "idle" | "testing" | "success" | "error";

const HOME_ASSISTANT_MQTT_DOCS_URL = "https://www.home-assistant.io/integrations/mqtt/";
const TEST_CONNECTION_TIMEOUT_MS = 5000;

/** Dedicated Home Assistant / MQTT WebSocket broker configuration modal with connection testing. */
export function MqttConfigModal(props: MqttConfigModalProps) {
  const defaults = APP_SETTINGS_DEFAULT;

  const enabled = signal<boolean>(appSettings().mqttEnabled);
  const host = signal<string>(appSettings().mqttHost ?? "");
  const port = signal<number | null>(appSettings().mqttPort);
  const username = signal<string>(appSettings().mqttUsername ?? "");
  const password = signal<string>(appSettings().mqttPassword ?? "");
  const secureSocket = signal<boolean>(appSettings().mqttSecureSocket);
  const testResult = signal<TestResultState>("idle");
  const testError = signal<string>("");

  const syncFromSettings = () => {
    const current = appSettings();
    batch(() => {
      enabled.set(current.mqttEnabled);
      host.set(current.mqttHost ?? "");
      port.set(current.mqttPort);
      username.set(current.mqttUsername ?? "");
      password.set(current.mqttPassword ?? "");
      secureSocket.set(current.mqttSecureSocket);
      testResult.set("idle");
      testError.set("");
    });
  };

  const validConfig = computed(() => {
    if (!enabled()) return true;
    if (!host().trim()) return false;
    const p = port();
    if (p === null || !Number.isInteger(p) || p < 1 || p > 65535) return false;
    return true;
  });

  const handleTestConnection = async () => {
    if (!validConfig() || testResult() === "testing") return;
    testResult.set("testing");
    testError.set("");

    const trimmedHost = host().trim();
    const targetPort = port() ?? (secureSocket() ? 8884 : 1884);
    const scheme = secureSocket() ? "wss" : "ws";
    const url = `${scheme}://${trimmedHost}:${targetPort}`;

    let resolvedPassword: string | null = password().trim() || null;
    if (!resolvedPassword) {
      const saved = appSettings();
      if (saved.mqttProtectedPassword && saved.mqttHost === trimmedHost) {
        resolvedPassword = await unprotectSecret(saved.mqttProtectedPassword).catch(() => null);
      }
    }

    const probe = new MqttClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        probe.connect(url, {
          clientId: `oyasumivr-test-${Math.random().toString(36).slice(2, 10)}`,
          username: username().trim() || null,
          password: resolvedPassword,
          keepAliveSec: 15,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error("Connection timed out"));
          }, TEST_CONNECTION_TIMEOUT_MS);
        }),
      ]);
      testResult.set("success");
      testError.set("");
    } catch (err) {
      testResult.set("error");
      testError.set(err instanceof Error ? err.message : String(err));
    } finally {
      if (timer !== null) clearTimeout(timer);
      probe.disconnect();
    }
  };

  const handleSave = () => {
    if (!validConfig()) return;
    const trimmedHost = host().trim();
    const trimmedUser = username().trim();
    const trimmedPass = password().trim();
    updateAppSettings({
      mqttEnabled: enabled(),
      mqttHost: trimmedHost.length > 0 ? trimmedHost : null,
      mqttPort: port(),
      mqttUsername: trimmedUser.length > 0 ? trimmedUser : null,
      mqttPassword: trimmedPass.length > 0 ? trimmedPass : null,
      mqttSecureSocket: secureSocket(),
    });
    void reconnectMqtt();
    props.onClose();
  };

  return (
    <Dialog
      testID="mqtt-config-modal"
      open={props.open}
      size="lg"
      title={t("comp.mqtt-config-modal.title")}
      showCloseButton
      closeLabel={t("shared.modals.close")}
      onOpen={syncFromSettings}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      footer={
        <>
          <Button
            testID="mqtt-cancel-btn"
            variant="secondary"
            label={t("shared.modals.cancel")}
            onPress={props.onClose}
          />
          <Button
            testID="mqtt-save-btn"
            variant="primary"
            disabled={!validConfig()}
            label={t("shared.modals.save")}
            onPress={handleSave}
          />
        </>
      }
    >
      <Scroll class="max-h-[540px]" contentClass="gap-3 pr-1">
        <Text class="text-(length:--type-sm) text-muted-foreground">
          {t("comp.mqtt-config-modal.description")}
        </Text>

        <Alert
          tone="info"
          description={stripHtml(t("comp.mqtt-config-modal.brokerSetupNote"))}
          action={
            <Button
              testID="mqtt-broker-docs-btn"
              variant="outline"
              size="sm"
              icon="external-link"
              label={t("settings.integrations.providerLink")}
              onPress={() => {
                void openUrl(HOME_ASSISTANT_MQTT_DOCS_URL).catch(() => undefined);
              }}
            />
          }
        />

        <Alert
          tone="warning"
          description={stripHtml(t("comp.mqtt-config-modal.websocketNote"))}
        />

        <If when={enabled()}>
          <SettingList testID="mqtt-test-section">
            <SettingRow
              title={t("comp.mqtt-config-modal.testConnection.title")}
              description={t("comp.mqtt-config-modal.testConnection.description")}
            >
              <Button
                testID="mqtt-test-connection-btn"
                variant="secondary"
                size="sm"
                loading={testResult() === "testing"}
                disabled={!validConfig() || testResult() === "testing"}
                label={t("comp.mqtt-config-modal.testConnection.test")}
                onPress={() => {
                  void handleTestConnection();
                }}
              />
            </SettingRow>

            <If when={testResult() === "success" || testResult() === "error"}>
              <Divider />
              <SettingRow
                testID="mqtt-test-result-row"
                title={t("comp.mqtt-config-modal.testConnectionResult.title")}
                description={
                  testResult() === "error" && testError().trim().length > 0
                    ? t("comp.mqtt-config-modal.testConnectionResult.errorMessage", {
                        error: testError().trim(),
                      })
                    : undefined
                }
              >
                <Badge
                  testID="mqtt-test-result-badge"
                  tone={testResult() === "success" ? "success" : "destructive"}
                  icon={testResult() === "success" ? "check-circle" : "alert-circle"}
                  label={
                    testResult() === "success"
                      ? t("comp.mqtt-config-modal.testConnectionResult.success")
                      : t("comp.mqtt-config-modal.testConnectionResult.error")
                  }
                />
              </SettingRow>
            </If>
          </SettingList>
        </If>

        <SettingList testID="mqtt-fields-section">
          <SettingRow
            title={t("comp.mqtt-config-modal.mqttEnabled.title")}
            description={t("comp.mqtt-config-modal.mqttEnabled.description")}
            onResetDefault={
              enabled() !== defaults.mqttEnabled
                ? () => enabled.set(defaults.mqttEnabled)
                : undefined
            }
          >
            <Switch
              testID="mqtt-enabled-switch"
              accessibilityLabel={t("comp.mqtt-config-modal.mqttEnabled.title")}
              checked={enabled()}
              onChange={(event) => enabled.set(event.checked)}
            />
          </SettingRow>

          <If when={enabled()}>
            <Divider />
            <SettingRow
              title={t("comp.mqtt-config-modal.brokerHost.title")}
              description={t("comp.mqtt-config-modal.brokerHost.description")}
            >
              <Input
                testID="mqtt-host-input"
                accessibilityLabel={t("comp.mqtt-config-modal.brokerHost.title")}
                placeholder="homeassistant.local"
                class="w-56"
                value={host()}
                onChange={(event) => host.set(event.value)}
              />
            </SettingRow>

            <Divider />
            <SettingRow
              title={t("comp.mqtt-config-modal.brokerPort.title")}
              description={t("comp.mqtt-config-modal.brokerPort.description")}
            >
              <NumberInput
                testID="mqtt-port-input"
                accessibilityLabel={t("comp.mqtt-config-modal.brokerPort.title")}
                class="w-36"
                min={1}
                max={65535}
                step={1}
                placeholder={secureSocket() ? "8884" : "1884"}
                value={port()}
                onChange={(event) => port.set(event.value)}
              />
            </SettingRow>

            <Divider />
            <SettingRow
              title={t("comp.mqtt-config-modal.username.title")}
              description={t("comp.mqtt-config-modal.username.description")}
            >
              <Input
                testID="mqtt-username-input"
                accessibilityLabel={t("comp.mqtt-config-modal.username.title")}
                placeholder={t("shared.common.none")}
                class="w-56"
                value={username()}
                onChange={(event) => username.set(event.value)}
              />
            </SettingRow>

            <Divider />
            <SettingRow
              title={t("comp.mqtt-config-modal.password.title")}
              description={t("comp.mqtt-config-modal.password.description")}
            >
              <Input
                testID="mqtt-password-input"
                accessibilityLabel={t("comp.mqtt-config-modal.password.title")}
                masked
                placeholder={t("shared.common.none")}
                class="w-56"
                value={password()}
                onChange={(event) => password.set(event.value)}
              />
            </SettingRow>

            <Divider />
            <SettingRow
              title={t("comp.mqtt-config-modal.ssl.title")}
              description={t("comp.mqtt-config-modal.ssl.description")}
              onResetDefault={
                secureSocket() !== defaults.mqttSecureSocket
                  ? () => secureSocket.set(defaults.mqttSecureSocket)
                  : undefined
              }
            >
              <Switch
                testID="mqtt-tls-switch"
                accessibilityLabel={t("comp.mqtt-config-modal.ssl.title")}
                checked={secureSocket()}
                onChange={(event) => secureSocket.set(event.checked)}
              />
            </SettingRow>
          </If>
        </SettingList>
      </Scroll>
    </Dialog>
  );
}
