import { Clipboard, computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  UserStatus,
  type DiscordActivityMode,
  type MqttStatus,
  type VRCXEventLogType,
} from "../../models";
import {
  appSettings,
  connectPulsoid,
  disconnectPulsoid,
  getPulsoidLoginUrl,
  loginPulsoid,
  logout,
  mqttError,
  mqttProperties,
  mqttStatus,
  openModal,
  pulsoidConnected,
  pulsoidHeartRate,
  pulsoidLoggedIn,
  pulsoidUsername,
  reconnectMqtt,
  showToast,
  switchProfile,
  updateAppSettings,
  vrchatActiveProfile,
  vrchatProfiles,
  vrchatSessionExpired,
  vrchatStatus,
  vrchatUser,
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
  Checkbox,
  Divider,
  Field,
  Input,
  NumberInput,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  StatusDot,
  Switch,
  Tabs,
  type BadgeTone,
  type SelectItem,
  type StatusDotKind,
  type TabOption,
} from "../../ui";
import { stripHtml, type SettingsPageProps } from "./shared";

type IntegrationTab = "vrchat" | "pulsoid" | "mqtt" | "discord_vrcx";

const VRCX_LOG_ITEMS: readonly { type: VRCXEventLogType; key: string }[] = [
  { type: "SleepMode", key: "settings.integrations.vrcx.sleepModeChanges" },
  { type: "Invites", key: "settings.integrations.vrcx.invites" },
  { type: "StatusChanges", key: "settings.integrations.vrcx.statusChanges" },
  { type: "GroupChanges", key: "settings.integrations.vrcx.groupChanges" },
];

function vrcStatusDot(status: UserStatus | undefined): StatusDotKind {
  switch (status) {
    case UserStatus.Active:
      return "online";
    case UserStatus.JoinMe:
      return "join-me";
    case UserStatus.AskMe:
      return "ask-me";
    case UserStatus.Busy:
      return "busy";
    default:
      return "offline";
  }
}

function mqttStatusTone(status: MqttStatus): BadgeTone {
  switch (status) {
    case "CONNECTED":
      return "success";
    case "ERROR":
      return "destructive";
    case "DISCONNECTED":
      return "warning";
    default:
      return "secondary";
  }
}

function isDiscordActivityMode(value: string): value is DiscordActivityMode {
  return value === "ENABLED" || value === "ONLY_ASLEEP" || value === "DISABLED";
}

export function SettingsIntegrationsPage(_props: SettingsPageProps) {
  const activeTab = signal<IntegrationTab>("vrchat");
  const pulsoidTokenDraft = signal("");
  const pulsoidBusy = signal(false);
  const pulsoidError = signal<string | null>(null);
  const mqttReconnecting = signal(false);
  const vrcBusy = signal(false);

  const tabOptions = computed<TabOption<IntegrationTab>[]>(() => [
    { value: "vrchat", label: t("settings.integrations.vrchat.title"), icon: "user" },
    { value: "pulsoid", label: t("settings.integrations.pulsoid.title"), icon: "heart" },
    {
      value: "mqtt",
      label: t("settings.integrations.homeAssistant.title"),
      icon: "home",
      badge: mqttProperties().length,
    },
    {
      value: "discord_vrcx",
      label: `${t("settings.integrations.tabs.discord")} & ${t("settings.integrations.tabs.vrcx")}`,
      icon: "link",
    },
  ]);

  const discordModeItems = computed<SelectItem[]>(() => [
    {
      value: "ENABLED",
      title: t("settings.integrations.discord.activityMode.options.ENABLED"),
    },
    {
      value: "ONLY_ASLEEP",
      title: t("settings.integrations.discord.activityMode.options.ONLY_ASLEEP"),
    },
    {
      value: "DISABLED",
      title: t("settings.integrations.discord.activityMode.options.DISABLED"),
    },
  ]);

  const toggleVrcxLog = (logType: VRCXEventLogType, enabled: boolean) => {
    const current = appSettings().vrcxLogsEnabled;
    const next = enabled
      ? Array.from(new Set([...current, logType]))
      : current.filter((item) => item !== logType);
    updateAppSettings({ vrcxLogsEnabled: next });
  };

  const handleManualPulsoidConnect = async () => {
    const token = pulsoidTokenDraft().trim();
    if (!token) {
      pulsoidError.set(t("comp.vrchat-login-modal.errors.INVALID_CREDENTIALS"));
      return;
    }
    pulsoidBusy.set(true);
    pulsoidError.set(null);
    try {
      await connectPulsoid(token);
      pulsoidTokenDraft.set("");
      showToast(t("settings.integrations.pulsoid.title"), {
        description: t("settings.troubleshooting.status.pulsoid.loggedIn"),
        tone: "success",
      });
    } catch (err) {
      pulsoidError.set(err instanceof Error ? err.message : String(err));
    } finally {
      pulsoidBusy.set(false);
    }
  };

  const handlePulsoidDisconnect = async () => {
    pulsoidBusy.set(true);
    pulsoidError.set(null);
    try {
      await disconnectPulsoid();
    } finally {
      pulsoidBusy.set(false);
    }
  };

  const handleMqttReconnect = async () => {
    mqttReconnecting.set(true);
    try {
      await reconnectMqtt();
    } finally {
      mqttReconnecting.set(false);
    }
  };

  const handleVrcLogout = async () => {
    vrcBusy.set(true);
    try {
      await logout();
    } finally {
      vrcBusy.set(false);
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    vrcBusy.set(true);
    try {
      await switchProfile(profileId);
    } finally {
      vrcBusy.set(false);
    }
  };

  return (
    <Pane scrollable testID="settings-integrations-page">
      <SectionHeader
        title={t("settings.integrations.title")}
        description={t("settings.integrations.description")}
        icon="link"
      />

      <Tabs
        testID="integrations-tabs"
        value={activeTab()}
        options={tabOptions()}
        onChange={(event) => activeTab.set(event.value)}
      />

      <If when={activeTab() === "vrchat"}>
        <Card testID="integration-vrchat-card">
          <CardHeader>
            <View class="flex-row items-center justify-between gap-2">
              <CardTitle>{t("settings.integrations.vrchat.title")}</CardTitle>
              <Badge
                testID="vrc-status-badge"
                label={
                  vrchatStatus() === "LOGGED_IN"
                    ? t("settings.troubleshooting.status.vrchatAccount.loggedIn")
                    : t("settings.troubleshooting.status.vrchatAccount.loggedOut")
                }
                tone={vrchatStatus() === "LOGGED_IN" ? "vrc-green" : "secondary"}
                icon={vrchatStatus() === "LOGGED_IN" ? "check-circle" : "user"}
              />
            </View>
            <CardDescription>{t("settings.integrations.vrchat.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <If when={vrchatSessionExpired()}>
              <Alert
                testID="vrc-session-expired-alert"
                tone="warning"
                title={t("comp.vrchat-login-modal.title")}
                description={t("comp.vrchat-login-modal.errors.LOGIN_SESSION_EXPIRED")}
              />
            </If>

            <If
              when={vrchatUser() !== null}
              else={
                <SettingRow
                  title={t("settings.troubleshooting.status.vrchatAccount.loggedOut")}
                  description={t("shared.common.vrcLoginRequired")}
                  icon="user"
                >
                  <Button
                    testID="vrc-login-btn"
                    variant="primary"
                    icon="log-in"
                    label={t("shared.modals.login")}
                    onPress={() => openModal("vrchatLogin")}
                  />
                </SettingRow>
              }
            >
              <View class="gap-3">
                <View class="flex-row items-center justify-between gap-4 rounded-(--radius) border border-border bg-surface-1 p-3">
                  <View class="min-w-0 flex-1 flex-row items-center gap-3">
                    <StatusDot
                      status={vrcStatusDot(vrchatUser()?.status)}
                      size="lg"
                      accessibilityLabel={`VRChat status ${vrchatUser()?.status ?? "offline"}`}
                    />
                    <View class="min-w-0 flex-1 gap-0.5">
                      <Text
                        testID="vrc-profile-display-name"
                        class="truncate text-(length:--type-base) font-semibold text-foreground"
                      >
                        {vrchatUser()?.displayName ?? ""}
                      </Text>
                      <If when={Boolean(vrchatUser()?.username)}>
                        <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                          {`@${vrchatUser()?.username ?? ""}`}
                        </Text>
                      </If>
                      <If when={Boolean(vrchatUser()?.statusDescription)}>
                        <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                          {vrchatUser()?.statusDescription ?? ""}
                        </Text>
                      </If>
                    </View>
                  </View>
                  <View class="flex-row items-center gap-2 shrink-0">
                    <Button
                      testID="vrc-switch-account-btn"
                      variant="outline"
                      size="sm"
                      icon="users"
                      label={t("settings.integrations.vrchat.chooseAccount")}
                      onPress={() => openModal("vrchatLogin")}
                    />
                    <Button
                      testID="vrc-logout-btn"
                      variant="destructive"
                      size="sm"
                      icon="log-out"
                      loading={vrcBusy()}
                      label={t("settings.integrations.disconnect")}
                      onPress={() => {
                        void handleVrcLogout();
                      }}
                    />
                  </View>
                </View>
              </View>
            </If>

            <If when={vrchatProfiles().length > 0}>
              <Divider label={t("settings.integrations.vrchat.accounts")} />
              <View class="gap-2">
                <Each of={vrchatProfiles()} key={(profile) => profile.id}>
                  {(profile) => {
                    const isActive = () => vrchatActiveProfile()?.id === profile().id;
                    return (
                      <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-surface-1 px-3 py-2">
                        <View class="min-w-0 flex-1 gap-0.5">
                          <Text class="truncate text-(length:--type-sm) font-medium text-foreground">
                            {profile().displayName ??
                              profile().username ??
                              t("comp.vrchat-accounts-modal.unknownAccount")}
                          </Text>
                          <If when={Boolean(profile().username)}>
                            <Text class="truncate text-(length:--type-xs) text-muted-foreground">
                              {profile().username ?? ""}
                            </Text>
                          </If>
                        </View>
                        <View class="flex-row items-center gap-2 shrink-0">
                          <If
                            when={isActive()}
                            else={
                              <Button
                                testID={`vrc-switch-profile-${profile().id}`}
                                variant="secondary"
                                size="sm"
                                loading={vrcBusy()}
                                label={t("settings.integrations.vrchat.chooseAccount")}
                                onPress={() => {
                                  void handleSwitchProfile(profile().id);
                                }}
                              />
                            }
                          >
                            <Badge label={t("comp.language-picker-modal.current")} tone="primary" />
                          </If>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "pulsoid"}>
        <Card testID="integration-pulsoid-card">
          <CardHeader>
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle>{t("settings.integrations.pulsoid.title")}</CardTitle>
              <View class="flex-row items-center gap-2">
                <Badge
                  testID="pulsoid-status-badge"
                  label={
                    pulsoidConnected()
                      ? t("settings.troubleshooting.status.mqtt.CONNECTED")
                      : pulsoidLoggedIn()
                        ? t("settings.troubleshooting.status.pulsoid.loggedIn")
                        : t("settings.troubleshooting.status.pulsoid.loggedOut")
                  }
                  tone={
                    pulsoidConnected()
                      ? "success"
                      : pulsoidLoggedIn()
                        ? "info"
                        : "secondary"
                  }
                  icon={pulsoidConnected() ? "check-circle" : "heart"}
                />
                <Badge
                  testID="pulsoid-bpm-badge"
                  label={
                    pulsoidHeartRate() !== null ? `${pulsoidHeartRate()} BPM` : "-- BPM"
                  }
                  tone={pulsoidHeartRate() !== null ? "primary" : "secondary"}
                  icon="activity"
                />
              </View>
            </View>
            <CardDescription>{stripHtml(t("settings.integrations.pulsoid.description"))}</CardDescription>
          </CardHeader>
          <CardContent>
            <If when={pulsoidLoggedIn()}>
              <SettingRow
                title={pulsoidUsername() ?? t("settings.troubleshooting.status.pulsoid.loggedIn")}
                description={
                  pulsoidConnected()
                    ? t("settings.troubleshooting.status.mqtt.CONNECTED")
                    : t("settings.troubleshooting.status.pulsoid.loggedIn")
                }
                icon="heart"
                iconTone="primary"
              >
                <Button
                  testID="pulsoid-disconnect-btn"
                  variant="destructive"
                  size="sm"
                  icon="unlink"
                  loading={pulsoidBusy()}
                  label={t("settings.integrations.disconnect")}
                  onPress={() => {
                    void handlePulsoidDisconnect();
                  }}
                />
              </SettingRow>
            </If>

            <If when={!pulsoidLoggedIn()}>
              <SettingRow
                title={t("settings.integrations.pulsoid.title")}
                description={t("toasts.clipboard.pulsoidLink")}
                icon="external-link"
              >
                <View class="flex-row items-center gap-2">
                  <Button
                    testID="pulsoid-copy-url-btn"
                    variant="outline"
                    size="sm"
                    icon="copy"
                    label={t("settings.integrations.copy")}
                    onPress={() => {
                      void Clipboard.writeText(getPulsoidLoginUrl());
                    }}
                  />
                  <Button
                    testID="pulsoid-oauth-btn"
                    variant="primary"
                    size="sm"
                    icon="log-in"
                    label={t("settings.integrations.connect")}
                    onPress={() => {
                      void loginPulsoid();
                    }}
                  />
                </View>
              </SettingRow>

              <Divider />

              <Field
                label={t("settings.integrations.connect")}
                error={pulsoidError() ?? undefined}
              >
                <View class="flex-row items-center gap-2">
                  <Input
                    testID="pulsoid-token-input"
                    accessibilityLabel={t("settings.integrations.pulsoid.title")}
                    masked
                    placeholder={t("settings.integrations.pulsoid.title")}
                    value={pulsoidTokenDraft()}
                    invalid={pulsoidError() !== null}
                    onChange={(event) => {
                      pulsoidTokenDraft.set(event.value);
                      if (pulsoidError()) pulsoidError.set(null);
                    }}
                    class="min-w-0 flex-1"
                  />
                  <Button
                    testID="pulsoid-token-connect-btn"
                    variant="primary"
                    size="sm"
                    icon="link"
                    loading={pulsoidBusy()}
                    label={t("settings.integrations.connect")}
                    onPress={() => {
                      void handleManualPulsoidConnect();
                    }}
                  />
                </View>
              </Field>
            </If>
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "mqtt"}>
        <Card testID="integration-mqtt-card">
          <CardHeader>
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle>{t("settings.integrations.homeAssistant.title")}</CardTitle>
              <View class="flex-row items-center gap-2">
                <Badge
                  testID="mqtt-status-badge"
                  label={t(`settings.troubleshooting.status.mqtt.${mqttStatus()}`)}
                  tone={mqttStatusTone(mqttStatus())}
                  icon={mqttStatus() === "CONNECTED" ? "wifi" : "wifi-off"}
                />
                <Badge
                  testID="mqtt-entities-badge"
                  label={`${t("settings.troubleshooting.status.mqtt.label")}: ${mqttProperties().length}`}
                  tone="info"
                  icon="home"
                />
              </View>
            </View>
            <CardDescription>{t("settings.integrations.homeAssistant.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <If when={mqttError() !== null}>
              <Alert
                testID="mqtt-error-alert"
                tone="destructive"
                title={t("comp.mqtt-config-modal.testConnectionResult.error")}
                description={mqttError() ?? ""}
              />
            </If>

            <Alert
              tone="info"
              description={stripHtml(t("comp.mqtt-config-modal.websocketNote"))}
            />

            <SettingRow
              title={t("comp.mqtt-config-modal.mqttEnabled.title")}
              description={t("comp.mqtt-config-modal.mqttEnabled.description")}
              icon="power"
            >
              <Switch
                testID="mqtt-enabled-switch"
                accessibilityLabel={t("comp.mqtt-config-modal.mqttEnabled.title")}
                checked={appSettings().mqttEnabled}
                onChange={(event) => {
                  updateAppSettings({ mqttEnabled: event.checked });
                  if (!event.checked) {
                    void reconnectMqtt();
                  }
                }}
              />
            </SettingRow>

            <Divider />

            <View class="flex-row flex-wrap items-start gap-3">
              <Field
                label={t("comp.mqtt-config-modal.brokerHost.title")}
                description={t("comp.mqtt-config-modal.brokerHost.description")}
                class="min-w-48 flex-1"
              >
                <Input
                  testID="mqtt-host-input"
                  accessibilityLabel={t("comp.mqtt-config-modal.brokerHost.title")}
                  placeholder="homeassistant.local"
                  value={appSettings().mqttHost ?? ""}
                  onChange={(event) => {
                    const trimmed = event.value.trim();
                    updateAppSettings({ mqttHost: trimmed.length > 0 ? trimmed : null });
                  }}
                />
              </Field>

              <Field
                label={t("comp.mqtt-config-modal.brokerPort.title")}
                description={t("comp.mqtt-config-modal.brokerPort.description")}
                class="w-40"
              >
                <NumberInput
                  testID="mqtt-port-input"
                  accessibilityLabel={t("comp.mqtt-config-modal.brokerPort.title")}
                  min={1}
                  max={65535}
                  step={1}
                  value={appSettings().mqttPort}
                  onChange={(event) => updateAppSettings({ mqttPort: event.value })}
                />
              </Field>
            </View>

            <View class="flex-row flex-wrap items-start gap-3">
              <Field
                label={t("comp.mqtt-config-modal.username.title")}
                description={t("comp.mqtt-config-modal.username.description")}
                class="min-w-44 flex-1"
              >
                <Input
                  testID="mqtt-username-input"
                  accessibilityLabel={t("comp.mqtt-config-modal.username.title")}
                  placeholder="mqtt"
                  value={appSettings().mqttUsername ?? ""}
                  onChange={(event) =>
                    updateAppSettings({ mqttUsername: event.value.length > 0 ? event.value : null })
                  }
                />
              </Field>

              <Field
                label={t("comp.mqtt-config-modal.password.title")}
                description={t("comp.mqtt-config-modal.password.description")}
                class="min-w-44 flex-1"
              >
                <Input
                  testID="mqtt-password-input"
                  accessibilityLabel={t("comp.mqtt-config-modal.password.title")}
                  masked
                  placeholder={t("comp.mqtt-config-modal.password.title")}
                  value={appSettings().mqttPassword ?? ""}
                  onChange={(event) =>
                    updateAppSettings({ mqttPassword: event.value.length > 0 ? event.value : null })
                  }
                />
              </Field>
            </View>

            <SettingRow
              title={t("comp.mqtt-config-modal.ssl.title")}
              description={t("comp.mqtt-config-modal.ssl.description")}
              icon={appSettings().mqttSecureSocket ? "lock" : "unlock"}
            >
              <Switch
                testID="mqtt-tls-switch"
                accessibilityLabel={t("comp.mqtt-config-modal.ssl.title")}
                checked={appSettings().mqttSecureSocket}
                onChange={(event) => updateAppSettings({ mqttSecureSocket: event.checked })}
              />
            </SettingRow>

            <Divider />

            <View class="flex-row items-center justify-end gap-2">
              <Button
                testID="mqtt-reconnect-btn"
                variant="primary"
                icon="refresh"
                loading={mqttReconnecting()}
                label={t("settings.integrations.connect")}
                onPress={() => {
                  void handleMqttReconnect();
                }}
              />
            </View>
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "discord_vrcx"}>
        <Card testID="integration-discord-card">
          <CardHeader>
            <CardTitle>{t("settings.integrations.tabs.discord")}</CardTitle>
            <CardDescription>{t("settings.integrations.discord.activityMode.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <SettingRow
              title={t("settings.integrations.discord.activityMode.title")}
              description={t("settings.integrations.discord.activityMode.description")}
              icon="activity"
            >
              <Select
                testID="discord-mode-select"
                accessibilityLabel={t("settings.integrations.discord.activityMode.title")}
                items={discordModeItems()}
                value={appSettings().discordActivityMode}
                onChange={(event) => {
                  if (event.value && isDiscordActivityMode(event.value)) {
                    updateAppSettings({ discordActivityMode: event.value });
                  }
                }}
                class="w-48"
              />
            </SettingRow>
            <Divider />
            <SettingRow
              title={t("settings.integrations.discord.activityModeVRCCondition.title")}
              icon="glasses"
              disabled={appSettings().discordActivityMode === "DISABLED"}
            >
              <Switch
                testID="discord-vrc-only-switch"
                accessibilityLabel={t("settings.integrations.discord.activityModeVRCCondition.title")}
                disabled={appSettings().discordActivityMode === "DISABLED"}
                checked={appSettings().discordActivityOnlyWhileVRChatIsRunning}
                onChange={(event) =>
                  updateAppSettings({ discordActivityOnlyWhileVRChatIsRunning: event.checked })
                }
              />
            </SettingRow>
          </CardContent>
        </Card>

        <Card testID="integration-vrcx-card">
          <CardHeader>
            <CardTitle>{`${t("settings.integrations.tabs.vrcx")} ${t("settings.integrations.vrcx.logs")}`}</CardTitle>
            <CardDescription>{t("settings.integrations.vrcx.sleepModeChanges.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Each of={VRCX_LOG_ITEMS} key={(item) => item.type}>
              {(item, index) => (
                <View>
                  <If when={index() > 0}>
                    <Divider />
                  </If>
                  <SettingRow
                    compact
                    title={t(`${item().key}.title`)}
                    description={t(`${item().key}.description`)}
                  >
                    <Checkbox
                      testID={`vrcx-log-${item().type}`}
                      accessibilityLabel={t(`${item().key}.title`)}
                      checked={appSettings().vrcxLogsEnabled.includes(item().type)}
                      onChange={(event) => toggleVrcxLog(item().type, event.checked)}
                    />
                  </SettingRow>
                </View>
              )}
            </Each>
          </CardContent>
        </Card>
      </If>
    </Pane>
  );
}
