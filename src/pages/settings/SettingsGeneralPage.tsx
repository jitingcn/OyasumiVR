import { computed, View } from "nsh";
import { LOCALE_METADATA, normalizeLocale, SUPPORTED_LOCALES, t } from "../../i18n";
import type { AppSettings } from "../../models";
import {
  appSettings,
  cnComplianceMode,
  navigateTo,
  setStartWithSteamVR,
  telemetrySettings,
  updateAppSettings,
  updateTelemetrySettings,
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
  SegmentedControl,
  Select,
  SettingRow,
  Switch,
  type SegmentedOption,
  type SelectItem,
} from "../../ui";
import type { SettingsPageProps } from "./shared";

type SleepStartupBehaviour = AppSettings["sleepModeStartupBehaviour"];
type LighthouseOffMode = "sleep" | "standby";

const LANGUAGE_ITEMS: SelectItem[] = SUPPORTED_LOCALES.map((code) => ({
  value: code,
  title: `${LOCALE_METADATA[code].nativeName} (${LOCALE_METADATA[code].englishName})`,
}));

export function SettingsGeneralPage(props: SettingsPageProps) {
  const activeLanguage = computed(() => normalizeLocale(appSettings().userLanguage));

  const startupBehaviourItems = computed<SelectItem[]>(() => [
    {
      value: "PERSIST",
      title: t("settings.general.sleepMode.startupBehaviour.option.persist.title"),
    },
    {
      value: "ACTIVE",
      title: t("settings.general.sleepMode.startupBehaviour.option.enabled.title"),
    },
    {
      value: "INACTIVE",
      title: t("settings.general.sleepMode.startupBehaviour.option.disabled.title"),
    },
  ]);

  const lighthouseOffOptions = computed<SegmentedOption<LighthouseOffMode>[]>(() => [
    {
      value: "sleep",
      label: t("settings.general.lighthousePowerControl.powerOffMode.sleep.title"),
    },
    {
      value: "standby",
      label: t("settings.general.lighthousePowerControl.powerOffMode.standby.title"),
    },
  ]);

  const navigate = (route: "translationLoader") => {
    (props.onNavigate ?? navigateTo)(route);
  };

  const setTelemetryEnabled = (enabled: boolean) => {
    void updateTelemetrySettings({ enabled });
  };

  return (
    <Pane scrollable testID="settings-general-page">
      <SectionHeader
        title={t("settings.general.title")}
        icon="settings"
        badge={
          <Badge
            testID="general-active-locale-badge"
            label={LOCALE_METADATA[activeLanguage()].nativeName}
            tone="primary"
            icon="globe"
          />
        }
      />

      <Card testID="general-language-card">
        <CardHeader>
          <CardTitle>{t("settings.general.general.title")}</CardTitle>
          <CardDescription>{t("settings.general.language.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.general.language.title")}
            description={t("settings.general.language.description")}
            icon="globe"
          >
            <View class="flex-row flex-wrap items-center gap-2">
              <Select
                testID="general-language-select"
                accessibilityLabel={t("settings.general.language.title")}
                items={LANGUAGE_ITEMS}
                value={activeLanguage()}
                onChange={(event) => {
                  if (event.value) {
                    updateAppSettings({
                      userLanguage: event.value,
                      userLanguagePicked: true,
                    });
                  }
                }}
                class="w-64"
              />
              <Button
                testID="general-translation-loader-btn"
                variant="outline"
                size="sm"
                icon="file-text"
                label={t("settings.translationAndData.translation.loadFile.action")}
                onPress={() => navigate("translationLoader")}
              />
            </View>
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="general-startup-tray-card">
        <CardHeader>
          <CardTitle>
            {`${t("settings.general.startStop.title")} & ${t("settings.general.systemTray.title")}`}
          </CardTitle>
          <CardDescription>{t("settings.general.sleepMode.startupBehaviour.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.general.startWithSteamVR.label")}
            description={t("settings.general.startWithSteamVR.description")}
            icon="power"
          >
            <Switch
              testID="general-start-steamvr-switch"
              accessibilityLabel={t("settings.general.startWithSteamVR.label")}
              checked={appSettings().startWithSteamVR}
              onChange={(event) => {
                void setStartWithSteamVR(event.checked);
              }}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.stopWithSteamVR.label")}
            description={t("settings.general.stopWithSteamVR.description")}
            icon="power"
          >
            <Switch
              testID="general-quit-steamvr-switch"
              accessibilityLabel={t("settings.general.stopWithSteamVR.label")}
              checked={appSettings().quitWithSteamVR}
              onChange={(event) => updateAppSettings({ quitWithSteamVR: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.systemTray.start.label")}
            description={t("settings.general.systemTray.start.description")}
            icon="layers"
          >
            <Switch
              testID="general-start-tray-switch"
              accessibilityLabel={t("settings.general.systemTray.start.label")}
              checked={appSettings().startInSystemTray}
              onChange={(event) => updateAppSettings({ startInSystemTray: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.systemTray.close.label")}
            description={t("settings.general.systemTray.close.description")}
            icon="layers"
          >
            <Switch
              testID="general-exit-tray-switch"
              accessibilityLabel={t("settings.general.systemTray.close.label")}
              checked={appSettings().exitInSystemTray}
              onChange={(event) => updateAppSettings({ exitInSystemTray: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.sleepMode.startupBehaviour.title")}
            description={t("settings.general.sleepMode.startupBehaviour.description")}
            icon="moon"
          >
            <Select
              testID="general-sleep-startup-select"
              accessibilityLabel={t("settings.general.sleepMode.startupBehaviour.title")}
              items={startupBehaviourItems()}
              value={appSettings().sleepModeStartupBehaviour}
              onChange={(event) => {
                if (
                  event.value === "PERSIST" ||
                  event.value === "ACTIVE" ||
                  event.value === "INACTIVE"
                ) {
                  updateAppSettings({
                    sleepModeStartupBehaviour: event.value as SleepStartupBehaviour,
                  });
                }
              }}
              class="w-48"
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="general-overlay-lighthouse-card">
        <CardHeader>
          <CardTitle>
            {`${t("settings.general.overlay.title")} & ${t("settings.general.lighthousePowerControl.title")}`}
          </CardTitle>
          <CardDescription>{t("settings.general.overlay.overlayMenu.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow
            title={t("settings.general.overlay.overlayMenu.title")}
            description={t("settings.general.overlay.overlayMenu.description")}
            icon="glasses"
          >
            <Switch
              testID="general-overlay-enabled-switch"
              accessibilityLabel={t("settings.general.overlay.overlayMenu.title")}
              checked={appSettings().overlayMenuEnabled}
              onChange={(event) => updateAppSettings({ overlayMenuEnabled: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.overlay.onlyOpenMenuWhenVRChatRunning.title")}
            description={t("settings.general.overlay.onlyOpenMenuWhenVRChatRunning.description")}
            icon="glasses"
            disabled={!appSettings().overlayMenuEnabled}
          >
            <Switch
              testID="general-overlay-vrc-only-switch"
              accessibilityLabel={t("settings.general.overlay.onlyOpenMenuWhenVRChatRunning.title")}
              disabled={!appSettings().overlayMenuEnabled}
              checked={appSettings().overlayMenuOnlyOpenWhenVRChatIsRunning}
              onChange={(event) =>
                updateAppSettings({ overlayMenuOnlyOpenWhenVRChatIsRunning: event.checked })
              }
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.lighthousePowerControl.enable.title")}
            description={t("settings.general.lighthousePowerControl.enable.description")}
            icon="radio"
          >
            <Switch
              testID="general-lighthouse-control-switch"
              accessibilityLabel={t("settings.general.lighthousePowerControl.enable.title")}
              checked={appSettings().lighthousePowerControl}
              onChange={(event) => updateAppSettings({ lighthousePowerControl: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.lighthousePowerControl.powerOffMode.title")}
            description={t("settings.general.lighthousePowerControl.powerOffMode.description")}
            icon="power"
            disabled={!appSettings().lighthousePowerControl}
          >
            <SegmentedControl
              testID="general-lighthouse-off-mode"
              value={appSettings().lighthousePowerOffState === "standby" ? "standby" : "sleep"}
              options={lighthouseOffOptions()}
              onChange={(event) => updateAppSettings({ lighthousePowerOffState: event.value })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title={t("settings.general.lighthouseConsole.powerOffDelay.title")}
            description={t("settings.general.lighthouseConsole.powerOffDelay.description")}
            icon="clock"
          >
            <Switch
              testID="general-lighthouse-delay-switch"
              accessibilityLabel={t("settings.general.lighthouseConsole.powerOffDelay.title")}
              checked={appSettings().lighthousePowerOffDelay}
              onChange={(event) => updateAppSettings({ lighthousePowerOffDelay: event.checked })}
            />
          </SettingRow>
          <Divider />
          <SettingRow
            title="Hide Snowverlay"
            description="Disable seasonal snow overlay visual effects in the application window."
            icon="sparkles"
          >
            <Switch
              testID="general-hide-snowverlay-switch"
              accessibilityLabel="Hide Snowverlay"
              checked={appSettings().hideSnowverlay}
              onChange={(event) => updateAppSettings({ hideSnowverlay: event.checked })}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card testID="general-telemetry-card">
        <CardHeader>
          <CardTitle>{t("settings.general.telemetry.title")}</CardTitle>
          <CardDescription>{t("settings.general.telemetry.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <If when={cnComplianceMode()}>
            <Alert
              tone="info"
              title={t("settings.general.telemetry.title")}
              description="Telemetry is disabled automatically under regional compliance mode."
            />
          </If>
          <SettingRow
            title={t("settings.general.telemetry.label")}
            description={t("settings.general.telemetry.description")}
            icon="activity"
            disabled={cnComplianceMode()}
          >
            <Switch
              testID="general-telemetry-switch"
              accessibilityLabel={t("settings.general.telemetry.label")}
              disabled={cnComplianceMode()}
              checked={telemetrySettings().enabled && !cnComplianceMode()}
              onChange={(event) => setTelemetryEnabled(event.checked)}
            />
          </SettingRow>
        </CardContent>
      </Card>
    </Pane>
  );
}
