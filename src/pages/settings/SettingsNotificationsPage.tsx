import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  NotificationTypes,
  type NotificationProvider,
  type NotificationType,
} from "../../models";
import {
  appSettings,
  isNotificationTypeEnabled,
  sendNotification,
  setNotificationProvider,
  updateAppSettings,
} from "../../services";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Divider,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Slider,
  type SelectItem,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

function isNotificationProvider(value: string): value is NotificationProvider {
  return (
    value === "OYASUMIVR" ||
    value === "DESKTOP" ||
    value === "XSOVERLAY" ||
    value === "OVRTOOLKIT"
  );
}

export function SettingsNotificationsPage(_props: SettingsPageProps) {
  const sendingTest = signal(false);
  const lastTestSentCount = signal(0);

  const providerItems = computed<SelectItem[]>(() => [
    { value: "OYASUMIVR", title: "OyasumiVR" },
    { value: "DESKTOP", title: t("comp.controller-binding.dropdown.desktop") },
    { value: "XSOVERLAY", title: "XSOverlay" },
    { value: "OVRTOOLKIT", title: "OVR Toolkit" },
  ]);

  const toggleNotificationType = (type: NotificationType, enabled: boolean) => {
    const current = appSettings().notificationsEnabled.types;
    const next = enabled
      ? Array.from(new Set([...current, type]))
      : current.filter((item) => item !== type);
    updateAppSettings({ notificationsEnabled: { types: next } });
  };

  const handleTestNotification = async () => {
    if (sendingTest()) return;
    sendingTest.set(true);
    try {
      await sendNotification(
        "OyasumiVR",
        `${t("settings.notifications.title")} (${appSettings().notificationProvider})`,
        { sound: true, tone: "info" }
      );
      lastTestSentCount.update((count) => count + 1);
    } finally {
      sendingTest.set(false);
    }
  };

  return (
    <Pane scrollable testID="settings-notifications-page">
      <SectionHeader
        title={t("settings.notifications.title")}
        description={t("settings.notifications.provider.description")}
        icon="bell"
        actions={
          <Button
            testID="notif-test-btn"
            variant="primary"
            size="sm"
            icon="bell-ring"
            loading={sendingTest()}
            label={t("settings.notifications.volume.test")}
            onPress={() => {
              void handleTestNotification();
            }}
          />
        }
      />

      <Card testID="notifications-delivery-card">
        <CardHeader>
          <View class="flex-row items-center justify-between gap-2">
            <CardTitle>{t("settings.notifications.provider.title")}</CardTitle>
            <If when={lastTestSentCount() > 0}>
              <Badge
                testID="notif-test-sent-badge"
                label={`${t("settings.notifications.volume.test")} #${lastTestSentCount()}`}
                tone="success"
                icon="check"
              />
            </If>
          </View>
          <CardDescription>{t("settings.notifications.provider.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.notifications.provider.title")}
            description={t("settings.notifications.provider.description")}
            icon="bell"
          >
            <Select
              testID="notif-provider-select"
              accessibilityLabel={t("settings.notifications.provider.title")}
              items={providerItems()}
              value={appSettings().notificationProvider}
              onChange={(event) => {
                if (event.value && isNotificationProvider(event.value)) {
                  setNotificationProvider(event.value);
                }
              }}
              class="w-48"
            />
          </SettingRow>

          <Divider />

          <View class="gap-2 py-2">
            <SettingRow
              compact
              title={t("settings.notifications.volume.title")}
              description={t("settings.notifications.volume.description")}
              icon="volume-2"
            >
              <Text
                testID="notif-volume-value"
                class="w-12 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
              >
                {`${Math.round(appSettings().generalNotificationVolume)}%`}
              </Text>
            </SettingRow>
            <Slider
              testID="notif-volume-slider"
              accessibilityLabel={t("settings.notifications.volume.title")}
              value={appSettings().generalNotificationVolume}
              min={0}
              max={200}
              step={5}
              onChange={(event) => {
                const next = Array.isArray(event.value) ? event.value[0] : event.value;
                updateAppSettings({ generalNotificationVolume: Math.round(next) });
              }}
            />
          </View>
        </CardContent>
      </Card>

      <Card testID="notifications-types-card">
        <CardHeader>
          <CardTitle>{t("settings.notifications.notifications.title")}</CardTitle>
          <CardDescription>{t("settings.notifications.notifications.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Each of={NotificationTypes} key={(type) => type}>
            {(type, index) => (
              <View>
                <If when={index() > 0}>
                  <Divider />
                </If>
                <SettingRow
                  compact
                  title={t(`settings.notifications.notifications.category.${type()}.title`)}
                  description={t(
                    `settings.notifications.notifications.category.${type()}.description`
                  )}
                >
                  <Checkbox
                    testID={`notif-type-${type()}`}
                    accessibilityLabel={t(
                      `settings.notifications.notifications.category.${type()}.title`
                    )}
                    checked={isNotificationTypeEnabled(type())}
                    onChange={(event) => toggleNotificationType(type(), event.checked)}
                  />
                </SettingRow>
              </View>
            )}
          </Each>
        </CardContent>
      </Card>
    </Pane>
  );
}
