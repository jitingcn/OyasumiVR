import { cleanup, Clipboard, computed, effect, Image, openUrl, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import hassLogo from "../../../assets/images/hass_logo.png";
import pulsoidLogo from "../../../assets/images/pulsoid-logo.png";
import vrcIcon from "../../../assets/images/vrc_icon.png";
import { t } from "../../i18n";
import {
  APP_SETTINGS_DEFAULT,
  type DiscordActivityMode,
  type VRCXEventLogType,
} from "../../models";
import {
  appSettings,
  connectPulsoid,
  disconnectPulsoid,
  getPulsoidLoginUrl,
  loginPulsoid,
  mqttStatus,
  pulsoidHeartRate,
  pulsoidLoggedIn,
  pulsoidUsername,
  showToast,
  updateAppSettings,
  vrchatProfiles,
  vrchatUser,
} from "../../services";
import { surfaceUi } from "../../services/surface-ui";
import {
  Badge,
  Button,
  Dialog,
  Divider,
  Field,
  Icon,
  IconButton,
  Input,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Switch,
  Tabs,
  Tooltip,
  type SelectItem,
  type TabOption,
} from "../../ui";
import { MqttConfigModal } from "./MqttConfigModal";
import { stripHtml, type SettingsPageProps } from "./shared";

type IntegrationTab = "providers" | "vrcx" | "discord";

const VRCHAT_WEBSITE_URL = "https://vrchat.com/";
const PULSOID_REFERRAL_ID = "86680152-707d-4771-8a12-740bad1b4545";
const PULSOID_WEBSITE_URL = `https://pulsoid.net/pricing?promo_campaign_id=${PULSOID_REFERRAL_ID}`;
const HOME_ASSISTANT_WEBSITE_URL = "https://www.home-assistant.io/";

const VRCX_LOG_ITEMS: readonly { type: VRCXEventLogType; key: string }[] = [
  { type: "SleepMode", key: "settings.integrations.vrcx.sleepModeChanges" },
  { type: "Invites", key: "settings.integrations.vrcx.invites" },
  { type: "StatusChanges", key: "settings.integrations.vrcx.statusChanges" },
  { type: "GroupChanges", key: "settings.integrations.vrcx.groupChanges" },
];

function isDiscordActivityMode(value: string): value is DiscordActivityMode {
  return value === "ENABLED" || value === "ONLY_ASLEEP" || value === "DISABLED";
}

function obfuscateName(value: string): string {
  const len = Math.max(6, Math.min(16, value.length));
  return "*".repeat(len);
}

export function SettingsIntegrationsPage(_props: SettingsPageProps) {
  const { openModal } = surfaceUi().modals;
  const defaults = APP_SETTINGS_DEFAULT;

  const activeTab = signal<IntegrationTab>("providers");
  const mqttModalOpen = signal(false);
  const pulsoidModalOpen = signal(false);
  const pulsoidTokenDraft = signal("");
  const pulsoidBusy = signal(false);
  const pulsoidError = signal<string | null>(null);
  const pulsoidRevealed = signal(false);

  let revealTimer: ReturnType<typeof setTimeout> | null = null;

  effect(() => {
    cleanup(() => {
      if (revealTimer !== null) {
        clearTimeout(revealTimer);
        revealTimer = null;
      }
    });
  });

  const tabOptions = computed<TabOption<IntegrationTab>[]>(() => [
    { value: "providers", label: t("settings.integrations.tabs.providers") },
    { value: "vrcx", label: t("settings.integrations.tabs.vrcx") },
    { value: "discord", label: t("settings.integrations.tabs.discord") },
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

  const pulsoidDisplayName = computed(() => {
    const raw = pulsoidUsername() ?? t("settings.troubleshooting.status.pulsoid.loggedIn");
    if (pulsoidRevealed()) return raw.slice(0, 32);
    return obfuscateName(raw);
  });

  const handleRevealPulsoid = () => {
    pulsoidRevealed.set(true);
    if (revealTimer !== null) clearTimeout(revealTimer);
    revealTimer = setTimeout(() => {
      pulsoidRevealed.set(false);
      revealTimer = null;
    }, 5000);
  };

  const closePulsoidModal = () => {
    pulsoidModalOpen.set(false);
    pulsoidError.set(null);
    pulsoidTokenDraft.set("");
  };

  const handlePulsoidLink = async (action: "copy" | "open") => {
    if (pulsoidBusy()) return;
    pulsoidBusy.set(true);
    try {
      if (action === "copy") {
        const url = await getPulsoidLoginUrl();
        const status = await Clipboard.writeText(url).catch(() => "failed");
        if (status === "failed") throw new Error(t("toasts.clipboard.failed"));
        showToast(t("toasts.clipboard.copied"), {
          description: t("toasts.clipboard.pulsoidLink"),
          tone: "info",
        });
      } else {
        await loginPulsoid();
      }
      closePulsoidModal();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("toasts.pulsoid.loginFailed.title"), {
        tone: "destructive",
      });
    } finally {
      pulsoidBusy.set(false);
    }
  };

  const handleManualPulsoidConnect = async () => {
    if (pulsoidBusy()) return;
    pulsoidBusy.set(true);
    pulsoidError.set(null);
    try {
      await connectPulsoid(pulsoidTokenDraft());
      closePulsoidModal();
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
      pulsoidRevealed.set(false);
    } catch {
      showToast(t("settings.integrations.pulsoid.saveFailed"), { tone: "destructive" });
    } finally {
      pulsoidBusy.set(false);
    }
  };

  const setVrcxLog = (logType: VRCXEventLogType, enabled: boolean) => {
    const current = appSettings().vrcxLogsEnabled;
    const next = enabled
      ? Array.from(new Set([...current, logType]))
      : current.filter((item) => item !== logType);
    updateAppSettings({ vrcxLogsEnabled: next });
  };

  return (
    <Pane
      title={t("settings.integrations.title")}
      tabs={
        <Tabs
          testID="integrations-tabs"
          value={activeTab()}
          options={tabOptions()}
          onChange={(event) => activeTab.set(event.value)}
        />
      }
      scrollable
      testID="settings-integrations-page"
    >
      {/* Tab 1: Providers */}
      <If when={activeTab() === "providers"}>
        <Text class="text-(length:--type-sm) text-muted-foreground">
          {t("settings.integrations.description")}
        </Text>

        <SettingList testID="integration-providers-list">
          {/* VRChat */}
          <View
            testID="integration-vrchat-row"
            class="flex-row items-center justify-between gap-4 px-4 py-3.5"
          >
            <View class="min-w-0 flex-1 flex-row items-start gap-3.5">
              <BaseButton
                accessibilityLabel={t("settings.integrations.vrchat.title")}
                onPress={() => {
                  void openUrl(VRCHAT_WEBSITE_URL).catch(() => undefined);
                }}
                class="mt-0.5 shrink-0 rounded-(--radius) hover:opacity-85 active:opacity-75"
              >
                <Image
                  src={vrcIcon}
                  style={{ width: 40, height: 40 }}
                  class="rounded-(--radius)"
                  accessibilityLabel={t("settings.integrations.vrchat.title")}
                />
              </BaseButton>
              <View class="min-w-0 flex-1 gap-1">
                <Text class="text-(length:--type-sm) font-medium text-foreground">
                  {t("settings.integrations.vrchat.title")}
                </Text>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("settings.integrations.vrchat.description")}
                </Text>
                <BaseButton
                  testID="vrc-provider-link"
                  accessibilityLabel={`${t("settings.integrations.vrchat.title")} - ${t("settings.integrations.providerLink")}`}
                  onPress={() => {
                    void openUrl(VRCHAT_WEBSITE_URL).catch(() => undefined);
                  }}
                  class="self-start flex-row items-center gap-1 pt-0.5 hover:opacity-80"
                >
                  <Text class="text-(length:--type-xs) font-medium text-primary">
                    {t("settings.integrations.providerLink")}
                  </Text>
                  <Icon name="external-link" size={11} mono tone="primary" />
                </BaseButton>
              </View>
            </View>

            <View class="shrink-0 flex-col items-end gap-1.5">
              <If
                when={vrchatUser() !== null}
                else={
                  <Button
                    testID="vrc-login-btn"
                    variant="primary"
                    size="sm"
                    label={
                      vrchatProfiles().length > 0
                        ? t("settings.integrations.vrchat.chooseAccount")
                        : t("settings.integrations.connect")
                    }
                    onPress={() => openModal("vrchatLogin")}
                  />
                }
              >
                <View class="flex-row items-center gap-1.5">
                  <Icon name="check-circle" size={14} tone="success" />
                  <Text
                    testID="vrc-profile-display-name"
                    class="max-w-40 truncate text-(length:--type-xs) font-medium text-foreground"
                  >
                    {vrchatUser()?.displayName ?? ""}
                  </Text>
                </View>
                <Button
                  testID="vrc-accounts-btn"
                  variant="secondary"
                  size="sm"
                  label={t("settings.integrations.vrchat.accounts")}
                  onPress={() => openModal("vrchatLogin")}
                />
              </If>
            </View>
          </View>

          <Divider />

          {/* Pulsoid */}
          <View
            testID="integration-pulsoid-row"
            class="flex-row items-center justify-between gap-4 px-4 py-3.5"
          >
            <View class="min-w-0 flex-1 flex-row items-start gap-3.5">
              <BaseButton
                accessibilityLabel={t("settings.integrations.pulsoid.title")}
                onPress={() => {
                  void openUrl(PULSOID_WEBSITE_URL).catch(() => undefined);
                }}
                class="mt-0.5 shrink-0 rounded-(--radius) hover:opacity-85 active:opacity-75"
              >
                <Image
                  src={pulsoidLogo}
                  style={{ width: 40, height: 40 }}
                  class="rounded-(--radius)"
                  accessibilityLabel={t("settings.integrations.pulsoid.title")}
                />
              </BaseButton>
              <View class="min-w-0 flex-1 gap-1">
                <Text class="text-(length:--type-sm) font-medium text-foreground">
                  {t("settings.integrations.pulsoid.title")}
                </Text>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {stripHtml(t("settings.integrations.pulsoid.description"))}
                </Text>
                <BaseButton
                  testID="pulsoid-provider-link"
                  accessibilityLabel={`${t("settings.integrations.pulsoid.title")} - ${t("settings.integrations.providerLink")}`}
                  onPress={() => {
                    void openUrl(PULSOID_WEBSITE_URL).catch(() => undefined);
                  }}
                  class="self-start flex-row items-center gap-1 pt-0.5 hover:opacity-80"
                >
                  <Text class="text-(length:--type-xs) font-medium text-primary">
                    {t("settings.integrations.providerLink")}
                  </Text>
                  <Icon name="external-link" size={11} mono tone="primary" />
                </BaseButton>
              </View>
            </View>

            <View class="shrink-0 flex-col items-end gap-1.5">
              <If
                when={pulsoidLoggedIn()}
                else={
                  <View class="flex-row items-center gap-1.5">
                    <IconButton
                      testID="pulsoid-copy-url-btn"
                      icon="copy"
                      size="sm"
                      variant="secondary"
                      accessibilityLabel={t("settings.integrations.copy")}
                      tooltip={<Tooltip placement="left" label={t("settings.integrations.copy")} />}
                      onPress={() => {
                        void handlePulsoidLink("copy");
                      }}
                    />
                    <Button
                      testID="pulsoid-connect-btn"
                      variant="primary"
                      size="sm"
                      label={t("settings.integrations.connect")}
                      onPress={() => {
                        pulsoidError.set(null);
                        pulsoidModalOpen.set(true);
                      }}
                    />
                  </View>
                }
              >
                <View class="flex-row items-center gap-2">
                  <If when={pulsoidHeartRate() !== null}>
                    <Badge
                      testID="pulsoid-bpm-badge"
                      size="sm"
                      tone="primary"
                      icon="heart-pulse"
                      label={`${pulsoidHeartRate()} BPM`}
                    />
                  </If>
                  <BaseButton
                    testID="pulsoid-username-reveal"
                    accessibilityLabel={t("settings.integrations.reveal")}
                    tooltip={<Tooltip placement="top" label={t("settings.integrations.reveal")} />}
                    onPress={handleRevealPulsoid}
                    class="flex-row items-center gap-1.5 rounded-sm px-1.5 py-0.5 hover:bg-surface-2"
                  >
                    <Icon name="check-circle" size={14} tone="success" />
                    <Text class="max-w-36 truncate font-mono text-(length:--type-xs) text-foreground">
                      {pulsoidDisplayName()}
                    </Text>
                  </BaseButton>
                </View>
                <Button
                  testID="pulsoid-disconnect-btn"
                  variant="secondary"
                  size="sm"
                  loading={pulsoidBusy()}
                  label={t("settings.integrations.disconnect")}
                  onPress={() => {
                    void handlePulsoidDisconnect();
                  }}
                />
              </If>
            </View>
          </View>

          <Divider />

          {/* Home Assistant (over MQTT) */}
          <View
            testID="integration-mqtt-row"
            class="flex-row items-center justify-between gap-4 px-4 py-3.5"
          >
            <View class="min-w-0 flex-1 flex-row items-start gap-3.5">
              <BaseButton
                accessibilityLabel={t("settings.integrations.homeAssistant.title")}
                onPress={() => {
                  void openUrl(HOME_ASSISTANT_WEBSITE_URL).catch(() => undefined);
                }}
                class="mt-0.5 shrink-0 rounded-(--radius) hover:opacity-85 active:opacity-75"
              >
                <Image
                  src={hassLogo}
                  style={{ width: 40, height: 40 }}
                  class="rounded-(--radius)"
                  accessibilityLabel={t("settings.integrations.homeAssistant.title")}
                />
              </BaseButton>
              <View class="min-w-0 flex-1 gap-1">
                <Text class="text-(length:--type-sm) font-medium text-foreground">
                  {t("settings.integrations.homeAssistant.title")}
                </Text>
                <Text class="text-(length:--type-xs) text-muted-foreground">
                  {t("settings.integrations.homeAssistant.description")}
                </Text>
                <BaseButton
                  testID="mqtt-provider-link"
                  accessibilityLabel={`${t("settings.integrations.homeAssistant.title")} - ${t("settings.integrations.providerLink")}`}
                  onPress={() => {
                    void openUrl(HOME_ASSISTANT_WEBSITE_URL).catch(() => undefined);
                  }}
                  class="self-start flex-row items-center gap-1 pt-0.5 hover:opacity-80"
                >
                  <Text class="text-(length:--type-xs) font-medium text-primary">
                    {t("settings.integrations.providerLink")}
                  </Text>
                  <Icon name="external-link" size={11} mono tone="primary" />
                </BaseButton>
              </View>
            </View>

            <View class="shrink-0 flex-col items-end gap-1.5">
              <If when={mqttStatus() === "CONNECTED"}>
                <View testID="mqtt-connected-info" class="flex-row items-center gap-1.5">
                  <Icon name="check-circle" size={14} tone="success" />
                  <Text class="max-w-40 truncate text-(length:--type-xs) font-medium text-foreground">
                    {appSettings().mqttHost ?? t("settings.troubleshooting.status.mqtt.CONNECTED")}
                  </Text>
                </View>
              </If>
              <If when={mqttStatus() === "ERROR"}>
                <Badge
                  testID="mqtt-status-badge"
                  size="sm"
                  tone="destructive"
                  icon="alert-circle"
                  label={t("settings.troubleshooting.status.mqtt.ERROR")}
                />
              </If>
              <If when={mqttStatus() === "DISCONNECTED"}>
                <Badge
                  testID="mqtt-status-badge"
                  size="sm"
                  tone="warning"
                  icon="wifi-off"
                  label={t("settings.troubleshooting.status.mqtt.DISCONNECTED")}
                />
              </If>
              <Button
                testID="mqtt-configure-btn"
                variant={mqttStatus() === "CONNECTED" ? "secondary" : "primary"}
                size="sm"
                label={t("settings.integrations.configure")}
                onPress={() => mqttModalOpen.set(true)}
              />
            </View>
          </View>
        </SettingList>
      </If>

      {/* Tab 2: VRCX */}
      <If when={activeTab() === "vrcx"}>
        <SettingCategory title={t("settings.integrations.vrcx.logs")} testID="integration-vrcx-card">
          <SettingList>
            <Each of={VRCX_LOG_ITEMS} key={(item) => item.type}>
              {(item, index) => {
                const defaultEnabled = () => defaults.vrcxLogsEnabled.includes(item().type);
                const enabled = () => appSettings().vrcxLogsEnabled.includes(item().type);
                return (
                  <View>
                    <If when={index() > 0}>
                      <Divider />
                    </If>
                    <SettingRow
                      title={t(`${item().key}.title`)}
                      description={t(`${item().key}.description`)}
                      onResetDefault={
                        enabled() !== defaultEnabled()
                          ? () => setVrcxLog(item().type, defaultEnabled())
                          : undefined
                      }
                    >
                      <Switch
                        testID={`vrcx-log-${item().type}`}
                        accessibilityLabel={t(`${item().key}.title`)}
                        checked={enabled()}
                        onChange={(event) => setVrcxLog(item().type, event.checked)}
                      />
                    </SettingRow>
                  </View>
                );
              }}
            </Each>
          </SettingList>
        </SettingCategory>
      </If>

      {/* Tab 3: Discord */}
      <If when={activeTab() === "discord"}>
        <SettingCategory testID="integration-discord-card">
          <SettingList>
            <SettingRow
              title={t("settings.integrations.discord.activityMode.title")}
              description={t("settings.integrations.discord.activityMode.description")}
              onResetDefault={
                appSettings().discordActivityMode !== defaults.discordActivityMode
                  ? () => updateAppSettings({ discordActivityMode: defaults.discordActivityMode })
                  : undefined
              }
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

            <SettingRowGroup class="mb-2">
              <SettingRow
                title={t("settings.integrations.discord.activityModeVRCCondition.title")}
                disabled={appSettings().discordActivityMode === "DISABLED"}
                onResetDefault={
                  appSettings().discordActivityOnlyWhileVRChatIsRunning !==
                  defaults.discordActivityOnlyWhileVRChatIsRunning
                    ? () =>
                        updateAppSettings({
                          discordActivityOnlyWhileVRChatIsRunning:
                            defaults.discordActivityOnlyWhileVRChatIsRunning,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="discord-vrc-only-switch"
                  accessibilityLabel={t(
                    "settings.integrations.discord.activityModeVRCCondition.title"
                  )}
                  disabled={appSettings().discordActivityMode === "DISABLED"}
                  checked={appSettings().discordActivityOnlyWhileVRChatIsRunning}
                  onChange={(event) =>
                    updateAppSettings({ discordActivityOnlyWhileVRChatIsRunning: event.checked })
                  }
                />
              </SettingRow>
            </SettingRowGroup>
          </SettingList>
        </SettingCategory>
      </If>

      {/* Pulsoid Connection Modal */}
      <Dialog
        testID="pulsoid-connect-modal"
        open={pulsoidModalOpen() && !pulsoidLoggedIn()}
        size="md"
        title={t("settings.integrations.pulsoid.title")}
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(event) => {
          if (!event.open) closePulsoidModal();
        }}
        footer={
          <Button
            testID="pulsoid-modal-close-btn"
            variant="secondary"
            label={t("shared.modals.close")}
            onPress={closePulsoidModal}
          />
        }
      >
        <View class="gap-4">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {stripHtml(t("settings.integrations.pulsoid.description"))}
          </Text>

          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              testID="pulsoid-oauth-btn"
              variant="primary"
              icon="external-link"
              label={t("settings.integrations.connect")}
              onPress={() => {
                void handlePulsoidLink("open");
              }}
            />
            <Button
              testID="pulsoid-modal-copy-btn"
              variant="secondary"
              icon="copy"
              label={t("settings.integrations.copy")}
              onPress={() => {
                void handlePulsoidLink("copy");
              }}
            />
          </View>

          <Divider />

          <Field
            label={t("settings.integrations.pulsoid.tokenLabel")}
            description={t("settings.integrations.pulsoid.tokenDescription")}
            error={pulsoidError() ?? undefined}
          >
            <View class="flex-row items-center gap-2">
              <Input
                testID="pulsoid-token-input"
                accessibilityLabel={t("settings.integrations.pulsoid.tokenLabel")}
                masked
                placeholder={t("settings.integrations.pulsoid.tokenLabel")}
                value={pulsoidTokenDraft()}
                invalid={pulsoidError() !== null}
                onChange={(event) => {
                  pulsoidTokenDraft.set(event.value);
                  if (pulsoidError()) pulsoidError.set(null);
                }}
                onSubmit={() => {
                  void handleManualPulsoidConnect();
                }}
                class="min-w-0 flex-1"
              />
              <Button
                testID="pulsoid-token-connect-btn"
                variant="primary"
                size="sm"
                loading={pulsoidBusy()}
                label={t("settings.integrations.connect")}
                onPress={() => {
                  void handleManualPulsoidConnect();
                }}
              />
            </View>
          </Field>
        </View>
      </Dialog>

      {/* Home Assistant MQTT Configuration Modal */}
      <MqttConfigModal
        open={mqttModalOpen()}
        onClose={() => mqttModalOpen.set(false)}
      />
    </Pane>
  );
}
