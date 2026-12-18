import { signal, Text, View } from "nsh";
import { t } from "../../i18n";
import { UserStatus } from "../../models";
import { automationConfigs, updateAutomationConfig } from "../../services";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Field,
  Input,
  NumberInput,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Switch,
  Tabs,
} from "../../ui";
import { VRC_STATUS_SELECT_ITEMS, VrchatLoginGuard } from "./shared";

type StatusTab = "playerCount" | "generalEvents";

export function StatusAutomationsPage() {
  const activeTab = signal<StatusTab>("playerCount");

  const playerCfg = () => automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT;
  const generalCfg = () => automationConfigs().CHANGE_STATUS_GENERAL_EVENTS;

  const updatePlayer = (patch: Partial<ReturnType<typeof playerCfg>>) => {
    updateAutomationConfig("CHANGE_STATUS_BASED_ON_PLAYER_COUNT", patch);
  };

  const updateGeneral = (patch: Partial<ReturnType<typeof generalCfg>>) => {
    updateAutomationConfig("CHANGE_STATUS_GENERAL_EVENTS", patch);
  };

  return (
    <Pane scrollable testID="status-automations-page">
      <SectionHeader
        icon="user"
        title={t("status-automations.title")}
        description={t("status-automations.general.description")}
      />

      <VrchatLoginGuard testID="status-automations-login-guard" />

      <Tabs
        testID="status-automations-tabs"
        value={activeTab()}
        onChange={(e) => activeTab.set(e.value)}
        options={[
          {
            value: "playerCount",
            label: t("status-automations.tabs.playerLimit"),
            icon: "users",
          },
          {
            value: "generalEvents",
            label: t("status-automations.tabs.general"),
            icon: "moon",
          },
        ]}
      />

      <If when={activeTab() === "playerCount"}>
        <Card testID="status-player-count-card">
          <CardHeader>
            <CardTitle>{t("status-automations.tabs.playerLimit")}</CardTitle>
            <CardDescription>{t("status-automations.playerLimit.description")}</CardDescription>
          </CardHeader>
          <CardContent>
            <SettingRow
              title={t("status-automations.playerLimit.enable.title")}
              description={t("status-automations.playerLimit.enable.description")}
              icon="users"
            >
              <Switch
                testID="status-player-count-enabled"
                accessibilityLabel={t("status-automations.playerLimit.enable.title")}
                checked={playerCfg().enabled}
                onChange={(e) => updatePlayer({ enabled: e.checked })}
              />
            </SettingRow>

            <SettingRow
              title={t("status-automations.playerLimit.onlyIfSleepModeEnabled")}
              icon="moon"
            >
              <Switch
                testID="status-player-count-sleep-only"
                accessibilityLabel={t("status-automations.playerLimit.onlyIfSleepModeEnabled")}
                checked={playerCfg().onlyIfSleepModeEnabled}
                onChange={(e) => updatePlayer({ onlyIfSleepModeEnabled: e.checked })}
              />
            </SettingRow>

            <SettingRow
              title={t("status-automations.playerLimit.playerLimit")}
              icon="sliders"
            >
              <NumberInput
                testID="status-player-count-limit"
                accessibilityLabel={t("status-automations.playerLimit.playerLimit")}
                value={playerCfg().limit}
                min={1}
                max={80}
                step={1}
                onChange={(e) => {
                  if (e.value !== null) {
                    updatePlayer({ limit: Math.max(1, Math.min(80, Math.round(e.value))) });
                  }
                }}
                class="w-32"
              />
            </SettingRow>

            <Divider />

            <View class="gap-3">
              <Text class="text-(length:--type-sm) font-semibold text-foreground">
                {t("status-automations.playerLimit.belowLimit.title")}
              </Text>
              <SettingRow
                title={t("status-automations.playerLimit.belowLimit.description.status")}
                icon="activity"
              >
                <Switch
                  testID="status-below-limit-enabled"
                  accessibilityLabel={t("status-automations.playerLimit.belowLimit.description.status")}
                  checked={playerCfg().statusBelowLimitEnabled}
                  onChange={(e) => updatePlayer({ statusBelowLimitEnabled: e.checked })}
                />
              </SettingRow>
              <If when={playerCfg().statusBelowLimitEnabled}>
                <Field label={t("status-automations.playerLimit.belowLimit.description.status")}>
                  <Select
                    testID="status-below-limit-select"
                    accessibilityLabel={t("status-automations.playerLimit.belowLimit.description.status")}
                    items={VRC_STATUS_SELECT_ITEMS}
                    value={playerCfg().statusBelowLimit}
                    onChange={(e) => {
                      if (e.value) updatePlayer({ statusBelowLimit: e.value as UserStatus });
                    }}
                  />
                </Field>
              </If>
              <SettingRow
                title={t("status-automations.playerLimit.belowLimit.description.statusMessage")}
                icon="edit"
              >
                <Switch
                  testID="status-msg-below-limit-enabled"
                  accessibilityLabel={t("status-automations.playerLimit.belowLimit.description.statusMessage")}
                  checked={playerCfg().statusMessageBelowLimitEnabled}
                  onChange={(e) => updatePlayer({ statusMessageBelowLimitEnabled: e.checked })}
                />
              </SettingRow>
              <If when={playerCfg().statusMessageBelowLimitEnabled}>
                <Input
                  testID="status-msg-below-limit-input"
                  value={playerCfg().statusMessageBelowLimit}
                  placeholder={t("status-automations.playerLimit.belowLimit.description.statusMessage")}
                  onChange={(e) => updatePlayer({ statusMessageBelowLimit: e.value.slice(0, 32) })}
                />
              </If>
            </View>

            <Divider />

            <View class="gap-3">
              <Text class="text-(length:--type-sm) font-semibold text-foreground">
                {t("status-automations.playerLimit.atLimitOrAbove.title")}
              </Text>
              <SettingRow
                title={t("status-automations.playerLimit.atLimitOrAbove.description.status")}
                icon="activity"
              >
                <Switch
                  testID="status-above-limit-enabled"
                  accessibilityLabel={t("status-automations.playerLimit.atLimitOrAbove.description.status")}
                  checked={playerCfg().statusAtLimitOrAboveEnabled}
                  onChange={(e) => updatePlayer({ statusAtLimitOrAboveEnabled: e.checked })}
                />
              </SettingRow>
              <If when={playerCfg().statusAtLimitOrAboveEnabled}>
                <Field label={t("status-automations.playerLimit.atLimitOrAbove.description.status")}>
                  <Select
                    testID="status-above-limit-select"
                    accessibilityLabel={t("status-automations.playerLimit.atLimitOrAbove.description.status")}
                    items={VRC_STATUS_SELECT_ITEMS}
                    value={playerCfg().statusAtLimitOrAbove}
                    onChange={(e) => {
                      if (e.value) updatePlayer({ statusAtLimitOrAbove: e.value as UserStatus });
                    }}
                  />
                </Field>
              </If>
              <SettingRow
                title={t("status-automations.playerLimit.atLimitOrAbove.description.statusMessage")}
                icon="edit"
              >
                <Switch
                  testID="status-msg-above-limit-enabled"
                  accessibilityLabel={t("status-automations.playerLimit.atLimitOrAbove.description.statusMessage")}
                  checked={playerCfg().statusMessageAtLimitOrAboveEnabled}
                  onChange={(e) => updatePlayer({ statusMessageAtLimitOrAboveEnabled: e.checked })}
                />
              </SettingRow>
              <If when={playerCfg().statusMessageAtLimitOrAboveEnabled}>
                <Input
                  testID="status-msg-above-limit-input"
                  value={playerCfg().statusMessageAtLimitOrAbove}
                  placeholder={t("status-automations.playerLimit.atLimitOrAbove.description.statusMessage")}
                  onChange={(e) =>
                    updatePlayer({ statusMessageAtLimitOrAbove: e.value.slice(0, 32) })
                  }
                />
              </If>
            </View>
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "generalEvents"}>
        <View class="gap-4" testID="status-general-events-section">
          <Card>
            <CardHeader>
              <CardTitle>{t("status-automations.general.onSleepEnable.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SettingRow
                title={t("status-automations.general.onSleepEnable.description.status")}
                icon="moon"
              >
                <Switch
                  testID="status-sleep-enable-switch"
                  accessibilityLabel={t("status-automations.general.onSleepEnable.description.status")}
                  checked={generalCfg().changeStatusOnSleepModeEnable}
                  onChange={(e) => updateGeneral({ changeStatusOnSleepModeEnable: e.checked })}
                />
              </SettingRow>
              <If when={generalCfg().changeStatusOnSleepModeEnable}>
                <Select
                  testID="status-sleep-enable-select"
                  accessibilityLabel={t("status-automations.general.onSleepEnable.description.status")}
                  items={VRC_STATUS_SELECT_ITEMS}
                  value={generalCfg().statusOnSleepModeEnable}
                  onChange={(e) => {
                    if (e.value) updateGeneral({ statusOnSleepModeEnable: e.value as UserStatus });
                  }}
                />
              </If>
              <SettingRow
                title={t("status-automations.general.onSleepEnable.description.statusMessage")}
                icon="edit"
              >
                <Switch
                  testID="status-msg-sleep-enable-switch"
                  accessibilityLabel={t("status-automations.general.onSleepEnable.description.statusMessage")}
                  checked={generalCfg().changeStatusMessageOnSleepModeEnable}
                  onChange={(e) =>
                    updateGeneral({ changeStatusMessageOnSleepModeEnable: e.checked })
                  }
                />
              </SettingRow>
              <If when={generalCfg().changeStatusMessageOnSleepModeEnable}>
                <Input
                  testID="status-msg-sleep-enable-input"
                  value={generalCfg().statusMessageOnSleepModeEnable}
                  onChange={(e) =>
                    updateGeneral({ statusMessageOnSleepModeEnable: e.value.slice(0, 32) })
                  }
                />
              </If>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("status-automations.general.onSleepDisable.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SettingRow
                title={t("status-automations.general.onSleepDisable.description.status")}
                icon="sun"
              >
                <Switch
                  testID="status-sleep-disable-switch"
                  accessibilityLabel={t("status-automations.general.onSleepDisable.description.status")}
                  checked={generalCfg().changeStatusOnSleepModeDisable}
                  onChange={(e) => updateGeneral({ changeStatusOnSleepModeDisable: e.checked })}
                />
              </SettingRow>
              <If when={generalCfg().changeStatusOnSleepModeDisable}>
                <Select
                  testID="status-sleep-disable-select"
                  accessibilityLabel={t("status-automations.general.onSleepDisable.description.status")}
                  items={VRC_STATUS_SELECT_ITEMS}
                  value={generalCfg().statusOnSleepModeDisable}
                  onChange={(e) => {
                    if (e.value) updateGeneral({ statusOnSleepModeDisable: e.value as UserStatus });
                  }}
                />
              </If>
              <SettingRow
                title={t("status-automations.general.onSleepDisable.description.statusMessage")}
                icon="edit"
              >
                <Switch
                  testID="status-msg-sleep-disable-switch"
                  accessibilityLabel={t("status-automations.general.onSleepDisable.description.statusMessage")}
                  checked={generalCfg().changeStatusMessageOnSleepModeDisable}
                  onChange={(e) =>
                    updateGeneral({ changeStatusMessageOnSleepModeDisable: e.checked })
                  }
                />
              </SettingRow>
              <If when={generalCfg().changeStatusMessageOnSleepModeDisable}>
                <Input
                  testID="status-msg-sleep-disable-input"
                  value={generalCfg().statusMessageOnSleepModeDisable}
                  onChange={(e) =>
                    updateGeneral({ statusMessageOnSleepModeDisable: e.value.slice(0, 32) })
                  }
                />
              </If>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("status-automations.general.onSleepPreparation.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SettingRow
                title={t("status-automations.general.onSleepPreparation.description.status")}
                icon="bed"
              >
                <Switch
                  testID="status-sleep-prep-switch"
                  accessibilityLabel={t("status-automations.general.onSleepPreparation.description.status")}
                  checked={generalCfg().changeStatusOnSleepPreparation}
                  onChange={(e) => updateGeneral({ changeStatusOnSleepPreparation: e.checked })}
                />
              </SettingRow>
              <If when={generalCfg().changeStatusOnSleepPreparation}>
                <Select
                  testID="status-sleep-prep-select"
                  accessibilityLabel={t("status-automations.general.onSleepPreparation.description.status")}
                  items={VRC_STATUS_SELECT_ITEMS}
                  value={generalCfg().statusOnSleepPreparation}
                  onChange={(e) => {
                    if (e.value) updateGeneral({ statusOnSleepPreparation: e.value as UserStatus });
                  }}
                />
              </If>
              <SettingRow
                title={t("status-automations.general.onSleepPreparation.description.statusMessage")}
                icon="edit"
              >
                <Switch
                  testID="status-msg-sleep-prep-switch"
                  accessibilityLabel={t("status-automations.general.onSleepPreparation.description.statusMessage")}
                  checked={generalCfg().changeStatusMessageOnSleepPreparation}
                  onChange={(e) =>
                    updateGeneral({ changeStatusMessageOnSleepPreparation: e.checked })
                  }
                />
              </SettingRow>
              <If when={generalCfg().changeStatusMessageOnSleepPreparation}>
                <Input
                  testID="status-msg-sleep-prep-input"
                  value={generalCfg().statusMessageOnSleepPreparation}
                  onChange={(e) =>
                    updateGeneral({ statusMessageOnSleepPreparation: e.value.slice(0, 32) })
                  }
                />
              </If>
            </CardContent>
          </Card>
        </View>
      </If>
    </Pane>
  );
}
