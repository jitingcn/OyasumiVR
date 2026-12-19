import { cleanup, computed, effect, platform, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  APP_SETTINGS_DEFAULT,
  getBuiltInNotificationSound,
  NotificationTypes,
  type NotificationProvider,
  type NotificationType,
} from "../../models";
import {
  appSettings,
  isNotificationTypeEnabled,
  playSound,
  setNotificationProvider,
  updateAppSettings,
} from "../../services";
import {
  Button,
  Checkbox,
  Divider,
  Icon,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  type SelectItem,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

function isNotificationProvider(value: string): value is NotificationProvider {
  return (
    value === "OYASUMIVR" ||
    value === "XSOVERLAY" ||
    value === "OVRTOOLKIT" ||
    value === "DESKTOP"
  );
}

export function SettingsNotificationsPage(_props: SettingsPageProps) {
  const defaults = APP_SETTINGS_DEFAULT;
  const playingTestSound = signal(false);
  let playingTestTimer: ReturnType<typeof setTimeout> | null = null;

  effect(() => {
    cleanup(() => {
      if (playingTestTimer !== null) {
        clearTimeout(playingTestTimer);
        playingTestTimer = null;
      }
    });
  });

  const providerItems = computed<SelectItem[]>(() => [
    { value: "OYASUMIVR", title: "OyasumiVR" },
    { value: "XSOVERLAY", title: "XSOverlay" },
    { value: "OVRTOOLKIT", title: "OVRToolkit" },
    { value: "DESKTOP", title: platform.os === "windows" ? "Windows" : "Desktop" },
  ]);

  const setNotificationType = (type: NotificationType, enabled: boolean) => {
    const current = appSettings().notificationsEnabled.types;
    const next = enabled
      ? Array.from(new Set([...current, type]))
      : current.filter((item) => item !== type);
    updateAppSettings({ notificationsEnabled: { types: next } });
  };

  const handleTestSound = async () => {
    const sound = getBuiltInNotificationSound("pebbles");
    playingTestSound.set(true);
    if (playingTestTimer !== null) {
      clearTimeout(playingTestTimer);
    }
    playingTestTimer = setTimeout(() => {
      playingTestSound.set(false);
      playingTestTimer = null;
    }, sound.duration);
    await playSound(sound);
  };

  return (
    <Pane title={t("settings.notifications.title")} scrollable testID="settings-notifications-page">
      <SettingCategory testID="notifications-delivery-card">
        <SettingList>
          <SettingRow
            title={t("settings.notifications.provider.title")}
            description={t("settings.notifications.provider.description")}
            onResetDefault={
              appSettings().notificationProvider !== defaults.notificationProvider
                ? () => void setNotificationProvider(defaults.notificationProvider)
                : undefined
            }
          >
            <Select
              testID="notif-provider-select"
              accessibilityLabel={t("settings.notifications.provider.title")}
              items={providerItems()}
              value={appSettings().notificationProvider}
              onChange={(event) => {
                if (event.value && isNotificationProvider(event.value)) {
                  void setNotificationProvider(event.value);
                }
              }}
              class="w-48"
            />
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.notifications.volume.title")}
            description={t("settings.notifications.volume.description")}
            onResetDefault={
              appSettings().generalNotificationVolume !== defaults.generalNotificationVolume
                ? () =>
                    updateAppSettings({
                      generalNotificationVolume: defaults.generalNotificationVolume,
                    })
                : undefined
            }
          >
            <View class="flex-row items-center gap-3">
              <Button
                testID="notif-test-btn"
                variant="secondary"
                size="sm"
                accessibilityLabel={t("settings.notifications.volume.test")}
                class="min-w-[68px]"
                onPress={() => {
                  void handleTestSound();
                }}
              >
                <If
                  when={playingTestSound()}
                  else={
                    <Text class="text-(length:--type-sm) font-medium text-secondary-foreground">
                      {t("settings.notifications.volume.test")}
                    </Text>
                  }
                >
                  <Icon name="volume" size={15} mono tone="secondary-foreground" />
                </If>
              </Button>
              <Slider
                testID="notif-volume-slider"
                accessibilityLabel={t("settings.notifications.volume.title")}
                class="w-44"
                value={appSettings().generalNotificationVolume}
                min={0}
                max={200}
                step={5}
                onChange={(event) => {
                  const next = Array.isArray(event.value) ? event.value[0] : event.value;
                  updateAppSettings({ generalNotificationVolume: Math.round(next) });
                }}
              />
              <Text
                testID="notif-volume-value"
                class="w-11 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
              >
                {`${Math.round(appSettings().generalNotificationVolume)}%`}
              </Text>
            </View>
          </SettingRow>

          <Divider />

          <SettingRow
            title={t("settings.notifications.notifications.title")}
            description={t("settings.notifications.notifications.description")}
          />

          <SettingRowGroup testID="notifications-types-card" class="mb-2">
            <Each of={NotificationTypes} key={(type) => type}>
              {(type, index) => {
                const defaultEnabled = () =>
                  defaults.notificationsEnabled.types.includes(type());
                return (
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
                      onResetDefault={
                        isNotificationTypeEnabled(type()) !== defaultEnabled()
                          ? () => setNotificationType(type(), defaultEnabled())
                          : undefined
                      }
                    >
                      <Checkbox
                        testID={`notif-type-${type()}`}
                        accessibilityLabel={t(
                          `settings.notifications.notifications.category.${type()}.title`
                        )}
                        checked={isNotificationTypeEnabled(type())}
                        onChange={(event) => setNotificationType(type(), event.checked)}
                      />
                    </SettingRow>
                  </View>
                );
              }}
            </Each>
          </SettingRowGroup>
        </SettingList>
      </SettingCategory>
    </Pane>
  );
}
