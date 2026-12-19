import { computed, Image, signal, Text, View } from "nsh";
import sleepingPersonImg from "../../../assets/images/sleeping-person.png";
import { t } from "../../i18n";
import { AUTOMATION_CONFIGS_DEFAULT, UserStatus } from "../../models";
import { automationConfigs, updateAutomationConfig } from "../../services";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Divider,
  IconButton,
  Input,
  NumberInput,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  Slider,
  StatusDot,
  Switch,
  Tabs,
} from "../../ui";
import {
  stripHtmlTags,
  VRC_STATUS_SELECT_ITEMS,
  vrcStatusDotKind,
  VrchatLoginGuard,
} from "./shared";

type StatusTab = "GENERAL" | "PLAYER_LIMIT";

interface PlayerCountSleepVisualizationProps {
  count: number;
  visualMax?: number;
}

function PlayerCountSleepVisualization(props: PlayerCountSleepVisualizationProps) {
  const visualMax = () => props.visualMax ?? 10;
  const shownIndices = computed(() => {
    const count = Math.max(0, Math.min(props.count, visualMax()));
    return Array.from({ length: count }, (_, idx) => idx);
  });
  const overflowCount = computed(() => Math.max(0, props.count - visualMax()));

  return (
    <View
      testID="player-count-sleep-visualization"
      class="w-full items-center rounded-(--radius) border border-surface-3 bg-surface-0 px-4 py-4"
    >
      <View class="w-full max-w-2xl gap-2">
        <View class="h-1.5 w-full rounded-full bg-surface-3/70" />
        <View class="flex-row flex-wrap items-center justify-center gap-2 py-1">
          <Each of={shownIndices()} key={(idx) => String(idx)}>
            {(idx) => (
              <View
                testID={`sleep-viz-person-${idx()}`}
                class={`size-12 items-center justify-center rounded-(--radius) border p-1 ${
                  idx() === 0
                    ? "border-primary bg-primary/20"
                    : "border-surface-3 bg-surface-1"
                }`}
              >
                <Image
                  src={sleepingPersonImg}
                  class="size-9"
                  style={{ objectFit: "contain" }}
                />
              </View>
            )}
          </Each>
          <If when={overflowCount() > 0}>
            <View
              testID="sleep-viz-overflow"
              class="h-12 min-w-12 items-center justify-center rounded-(--radius) border border-surface-3 bg-surface-2 px-2.5"
            >
              <Badge tone="primary" size="sm" label={`+${overflowCount()}`} />
            </View>
          </If>
        </View>
        <View class="h-2 w-full rounded-full bg-primary/25" />
      </View>
    </View>
  );
}

/** VRChat Status Automations view with General Events and Player Limit tabs. */
export function StatusAutomationsPage() {
  const activeTab = signal<StatusTab>("GENERAL");
  const faqOpen = signal(false);

  const playerCfg = computed(() => automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT);
  const generalCfg = computed(() => automationConfigs().CHANGE_STATUS_GENERAL_EVENTS);
  const playerDefaults = AUTOMATION_CONFIGS_DEFAULT.CHANGE_STATUS_BASED_ON_PLAYER_COUNT;
  const generalDefaults = AUTOMATION_CONFIGS_DEFAULT.CHANGE_STATUS_GENERAL_EVENTS;

  const updatePlayer = (patch: Partial<ReturnType<typeof playerCfg>>) => {
    updateAutomationConfig("CHANGE_STATUS_BASED_ON_PLAYER_COUNT", patch);
  };

  const updateGeneral = (patch: Partial<ReturnType<typeof generalCfg>>) => {
    updateAutomationConfig("CHANGE_STATUS_GENERAL_EVENTS", patch);
  };

  const setPlayerLimit = (raw: number) => {
    const clamped = Math.max(1, Math.min(40, Math.round(raw)));
    updatePlayer({ limit: clamped });
  };

  const renderBehaviourWarning = (testID: string) => (
    <Alert
      testID={testID}
      tone="warning"
      description={t("status-automations.behaviourWarning")}
      action={
        <Button
          testID={`${testID}-more-info`}
          variant="secondary"
          size="sm"
          label={t("status-automations.moreInfo")}
          onPress={() => faqOpen.set(true)}
        />
      }
    />
  );

  return (
    <Pane
      scrollable
      testID="status-automations-page"
      title={t("status-automations.title")}
      tabs={
        <Tabs
          testID="status-automations-tabs"
          value={activeTab()}
          onChange={(e) => activeTab.set(e.value)}
          options={[
            {
              value: "GENERAL",
              label: t("status-automations.tabs.general"),
            },
            {
              value: "PLAYER_LIMIT",
              label: t("status-automations.tabs.playerLimit"),
            },
          ]}
        />
      }
    >
      <If when={activeTab() === "GENERAL"}>
        <View class="gap-4" testID="status-general-events-section">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("status-automations.general.description")}
          </Text>

          <VrchatLoginGuard testID="status-automations-login-guard" />

          <SettingCategory>
            <SettingList>
              {/* On Sleep Enable */}
              <SettingRow
                title={t("status-automations.general.onSleepEnable.title")}
                description={t("status-automations.general.onSleepEnable.description.status")}
                onResetDefault={
                  generalCfg().changeStatusOnSleepModeEnable !==
                    generalDefaults.changeStatusOnSleepModeEnable ||
                  generalCfg().statusOnSleepModeEnable !== generalDefaults.statusOnSleepModeEnable
                    ? () =>
                        updateGeneral({
                          changeStatusOnSleepModeEnable:
                            generalDefaults.changeStatusOnSleepModeEnable,
                          statusOnSleepModeEnable: generalDefaults.statusOnSleepModeEnable,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="status-sleep-enable-switch"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepEnable.description.status"
                  )}
                  checked={generalCfg().changeStatusOnSleepModeEnable}
                  onChange={(e) => updateGeneral({ changeStatusOnSleepModeEnable: e.checked })}
                />
                <View class="flex-row items-center gap-2">
                  <StatusDot
                    status={vrcStatusDotKind(generalCfg().statusOnSleepModeEnable)}
                    size="sm"
                  />
                  <Select
                    testID="status-sleep-enable-select"
                    accessibilityLabel={t(
                      "status-automations.general.onSleepEnable.description.status"
                    )}
                    size="sm"
                    class="w-40"
                    disabled={!generalCfg().changeStatusOnSleepModeEnable}
                    items={VRC_STATUS_SELECT_ITEMS}
                    value={generalCfg().statusOnSleepModeEnable}
                    onChange={(e) => {
                      if (e.value) updateGeneral({ statusOnSleepModeEnable: e.value as UserStatus });
                    }}
                  />
                </View>
              </SettingRow>

              <SettingRow
                compact
                title={t("status-automations.general.onSleepEnable.description.statusMessage")}
                onResetDefault={
                  generalCfg().changeStatusMessageOnSleepModeEnable !==
                    generalDefaults.changeStatusMessageOnSleepModeEnable ||
                  generalCfg().statusMessageOnSleepModeEnable !==
                    generalDefaults.statusMessageOnSleepModeEnable
                    ? () =>
                        updateGeneral({
                          changeStatusMessageOnSleepModeEnable:
                            generalDefaults.changeStatusMessageOnSleepModeEnable,
                          statusMessageOnSleepModeEnable:
                            generalDefaults.statusMessageOnSleepModeEnable,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="status-msg-sleep-enable-switch"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepEnable.description.statusMessage"
                  )}
                  checked={generalCfg().changeStatusMessageOnSleepModeEnable}
                  onChange={(e) =>
                    updateGeneral({ changeStatusMessageOnSleepModeEnable: e.checked })
                  }
                />
                <Input
                  testID="status-msg-sleep-enable-input"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepEnable.description.statusMessage"
                  )}
                  size="sm"
                  class="w-56"
                  disabled={!generalCfg().changeStatusMessageOnSleepModeEnable}
                  value={generalCfg().statusMessageOnSleepModeEnable}
                  onChange={(e) =>
                    updateGeneral({ statusMessageOnSleepModeEnable: e.value.slice(0, 32) })
                  }
                />
              </SettingRow>

              <Divider />

              {/* On Sleep Disable */}
              <SettingRow
                title={t("status-automations.general.onSleepDisable.title")}
                description={t("status-automations.general.onSleepDisable.description.status")}
                onResetDefault={
                  generalCfg().changeStatusOnSleepModeDisable !==
                    generalDefaults.changeStatusOnSleepModeDisable ||
                  generalCfg().statusOnSleepModeDisable !==
                    generalDefaults.statusOnSleepModeDisable
                    ? () =>
                        updateGeneral({
                          changeStatusOnSleepModeDisable:
                            generalDefaults.changeStatusOnSleepModeDisable,
                          statusOnSleepModeDisable: generalDefaults.statusOnSleepModeDisable,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="status-sleep-disable-switch"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepDisable.description.status"
                  )}
                  checked={generalCfg().changeStatusOnSleepModeDisable}
                  onChange={(e) => updateGeneral({ changeStatusOnSleepModeDisable: e.checked })}
                />
                <View class="flex-row items-center gap-2">
                  <StatusDot
                    status={vrcStatusDotKind(generalCfg().statusOnSleepModeDisable)}
                    size="sm"
                  />
                  <Select
                    testID="status-sleep-disable-select"
                    accessibilityLabel={t(
                      "status-automations.general.onSleepDisable.description.status"
                    )}
                    size="sm"
                    class="w-40"
                    disabled={!generalCfg().changeStatusOnSleepModeDisable}
                    items={VRC_STATUS_SELECT_ITEMS}
                    value={generalCfg().statusOnSleepModeDisable}
                    onChange={(e) => {
                      if (e.value) {
                        updateGeneral({ statusOnSleepModeDisable: e.value as UserStatus });
                      }
                    }}
                  />
                </View>
              </SettingRow>

              <SettingRow
                compact
                title={t("status-automations.general.onSleepDisable.description.statusMessage")}
                onResetDefault={
                  generalCfg().changeStatusMessageOnSleepModeDisable !==
                    generalDefaults.changeStatusMessageOnSleepModeDisable ||
                  generalCfg().statusMessageOnSleepModeDisable !==
                    generalDefaults.statusMessageOnSleepModeDisable
                    ? () =>
                        updateGeneral({
                          changeStatusMessageOnSleepModeDisable:
                            generalDefaults.changeStatusMessageOnSleepModeDisable,
                          statusMessageOnSleepModeDisable:
                            generalDefaults.statusMessageOnSleepModeDisable,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="status-msg-sleep-disable-switch"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepDisable.description.statusMessage"
                  )}
                  checked={generalCfg().changeStatusMessageOnSleepModeDisable}
                  onChange={(e) =>
                    updateGeneral({ changeStatusMessageOnSleepModeDisable: e.checked })
                  }
                />
                <Input
                  testID="status-msg-sleep-disable-input"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepDisable.description.statusMessage"
                  )}
                  size="sm"
                  class="w-56"
                  disabled={!generalCfg().changeStatusMessageOnSleepModeDisable}
                  value={generalCfg().statusMessageOnSleepModeDisable}
                  onChange={(e) =>
                    updateGeneral({ statusMessageOnSleepModeDisable: e.value.slice(0, 32) })
                  }
                />
              </SettingRow>

              <Divider />

              {/* On Sleep Preparation */}
              <SettingRow
                title={t("status-automations.general.onSleepPreparation.title")}
                description={t("status-automations.general.onSleepPreparation.description.status")}
                onResetDefault={
                  generalCfg().changeStatusOnSleepPreparation !==
                    generalDefaults.changeStatusOnSleepPreparation ||
                  generalCfg().statusOnSleepPreparation !==
                    generalDefaults.statusOnSleepPreparation
                    ? () =>
                        updateGeneral({
                          changeStatusOnSleepPreparation:
                            generalDefaults.changeStatusOnSleepPreparation,
                          statusOnSleepPreparation: generalDefaults.statusOnSleepPreparation,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="status-sleep-prep-switch"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepPreparation.description.status"
                  )}
                  checked={generalCfg().changeStatusOnSleepPreparation}
                  onChange={(e) => updateGeneral({ changeStatusOnSleepPreparation: e.checked })}
                />
                <View class="flex-row items-center gap-2">
                  <StatusDot
                    status={vrcStatusDotKind(generalCfg().statusOnSleepPreparation)}
                    size="sm"
                  />
                  <Select
                    testID="status-sleep-prep-select"
                    accessibilityLabel={t(
                      "status-automations.general.onSleepPreparation.description.status"
                    )}
                    size="sm"
                    class="w-40"
                    disabled={!generalCfg().changeStatusOnSleepPreparation}
                    items={VRC_STATUS_SELECT_ITEMS}
                    value={generalCfg().statusOnSleepPreparation}
                    onChange={(e) => {
                      if (e.value) {
                        updateGeneral({ statusOnSleepPreparation: e.value as UserStatus });
                      }
                    }}
                  />
                </View>
              </SettingRow>

              <SettingRow
                compact
                title={t(
                  "status-automations.general.onSleepPreparation.description.statusMessage"
                )}
                onResetDefault={
                  generalCfg().changeStatusMessageOnSleepPreparation !==
                    generalDefaults.changeStatusMessageOnSleepPreparation ||
                  generalCfg().statusMessageOnSleepPreparation !==
                    generalDefaults.statusMessageOnSleepPreparation
                    ? () =>
                        updateGeneral({
                          changeStatusMessageOnSleepPreparation:
                            generalDefaults.changeStatusMessageOnSleepPreparation,
                          statusMessageOnSleepPreparation:
                            generalDefaults.statusMessageOnSleepPreparation,
                        })
                    : undefined
                }
              >
                <Switch
                  testID="status-msg-sleep-prep-switch"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepPreparation.description.statusMessage"
                  )}
                  checked={generalCfg().changeStatusMessageOnSleepPreparation}
                  onChange={(e) =>
                    updateGeneral({ changeStatusMessageOnSleepPreparation: e.checked })
                  }
                />
                <Input
                  testID="status-msg-sleep-prep-input"
                  accessibilityLabel={t(
                    "status-automations.general.onSleepPreparation.description.statusMessage"
                  )}
                  size="sm"
                  class="w-56"
                  disabled={!generalCfg().changeStatusMessageOnSleepPreparation}
                  value={generalCfg().statusMessageOnSleepPreparation}
                  onChange={(e) =>
                    updateGeneral({ statusMessageOnSleepPreparation: e.value.slice(0, 32) })
                  }
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>

          {renderBehaviourWarning("status-general-behaviour-warning")}
        </View>
      </If>

      <If when={activeTab() === "PLAYER_LIMIT"}>
        <View class="gap-4" testID="status-player-count-card">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("status-automations.playerLimit.description")}
          </Text>

          <VrchatLoginGuard testID="status-player-limit-login-guard" />

          <SettingList>
            <SettingRow
              title={t("status-automations.playerLimit.enable.title")}
              description={t("status-automations.playerLimit.enable.description")}
              onResetDefault={
                playerCfg().enabled !== playerDefaults.enabled
                  ? () => updatePlayer({ enabled: playerDefaults.enabled })
                  : undefined
              }
            >
              <Switch
                testID="status-player-count-enabled"
                accessibilityLabel={t("status-automations.playerLimit.enable.title")}
                checked={playerCfg().enabled}
                onChange={(e) => updatePlayer({ enabled: e.checked })}
              />
            </SettingRow>
          </SettingList>

          <If when={playerCfg().enabled}>
            <Alert
              testID="status-player-limit-disable-to-edit"
              tone="info"
              description={t("status-automations.playerLimit.disableToEdit")}
            />
          </If>

          <SettingList disabled={playerCfg().enabled}>
            <View class="gap-3 p-4">
              <View class="flex-row items-center gap-1.5">
                <Text role="header" class="text-(length:--type-base) font-medium text-foreground">
                  {t("status-automations.playerLimit.playerLimit")}
                </Text>
                <If when={playerCfg().limit !== playerDefaults.limit && !playerCfg().enabled}>
                  <IconButton
                    testID="status-player-limit-reset-btn"
                    icon="undo"
                    size="sm"
                    variant="ghost"
                    accessibilityLabel={t("shared.common.resetToDefault")}
                    onPress={() => setPlayerLimit(playerDefaults.limit)}
                  />
                </If>
              </View>

              <PlayerCountSleepVisualization count={playerCfg().limit} />

              <View class="flex-row items-center gap-3">
                <View class="min-w-0 flex-1">
                  <Slider
                    testID="status-player-count-slider"
                    accessibilityLabel={t("status-automations.playerLimit.playerLimit")}
                    min={1}
                    max={40}
                    step={1}
                    disabled={playerCfg().enabled}
                    value={playerCfg().limit}
                    onChange={(e) => {
                      const val = Array.isArray(e.value) ? e.value[0] : e.value;
                      setPlayerLimit(val);
                    }}
                  />
                </View>
                <NumberInput
                  testID="status-player-count-limit"
                  accessibilityLabel={t("status-automations.playerLimit.playerLimit")}
                  size="sm"
                  class="w-28"
                  value={playerCfg().limit}
                  min={1}
                  max={40}
                  step={1}
                  disabled={playerCfg().enabled}
                  onChange={(e) => {
                    if (e.value !== null) {
                      setPlayerLimit(e.value);
                    }
                  }}
                />
              </View>

              <Text
                testID="status-player-limit-caption"
                class="text-center text-(length:--type-sm) text-muted-foreground"
              >
                {t("status-automations.playerLimit.playerLimitLabel", {
                  count: playerCfg().limit,
                })}
              </Text>
            </View>

            <Divider />

            {/* Below limit */}
            <SettingRow
              title={t("status-automations.playerLimit.belowLimit.title")}
              description={t("status-automations.playerLimit.belowLimit.description.status")}
              disabled={playerCfg().enabled}
              onResetDefault={
                !playerCfg().enabled &&
                (playerCfg().statusBelowLimitEnabled !== playerDefaults.statusBelowLimitEnabled ||
                  playerCfg().statusBelowLimit !== playerDefaults.statusBelowLimit)
                  ? () =>
                      updatePlayer({
                        statusBelowLimitEnabled: playerDefaults.statusBelowLimitEnabled,
                        statusBelowLimit: playerDefaults.statusBelowLimit,
                      })
                  : undefined
              }
            >
              <Switch
                testID="status-below-limit-enabled"
                accessibilityLabel={t(
                  "status-automations.playerLimit.belowLimit.description.status"
                )}
                disabled={playerCfg().enabled}
                checked={playerCfg().statusBelowLimitEnabled}
                onChange={(e) => updatePlayer({ statusBelowLimitEnabled: e.checked })}
              />
              <View class="flex-row items-center gap-2">
                <StatusDot
                  status={vrcStatusDotKind(playerCfg().statusBelowLimit)}
                  size="sm"
                />
                <Select
                  testID="status-below-limit-select"
                  accessibilityLabel={t(
                    "status-automations.playerLimit.belowLimit.description.status"
                  )}
                  size="sm"
                  class="w-40"
                  disabled={playerCfg().enabled || !playerCfg().statusBelowLimitEnabled}
                  items={VRC_STATUS_SELECT_ITEMS}
                  value={playerCfg().statusBelowLimit}
                  onChange={(e) => {
                    if (e.value) updatePlayer({ statusBelowLimit: e.value as UserStatus });
                  }}
                />
              </View>
            </SettingRow>

            <SettingRow
              compact
              title={t("status-automations.playerLimit.belowLimit.description.statusMessage")}
              disabled={playerCfg().enabled}
              onResetDefault={
                !playerCfg().enabled &&
                (playerCfg().statusMessageBelowLimitEnabled !==
                  playerDefaults.statusMessageBelowLimitEnabled ||
                  playerCfg().statusMessageBelowLimit !== playerDefaults.statusMessageBelowLimit)
                  ? () =>
                      updatePlayer({
                        statusMessageBelowLimitEnabled:
                          playerDefaults.statusMessageBelowLimitEnabled,
                        statusMessageBelowLimit: playerDefaults.statusMessageBelowLimit,
                      })
                  : undefined
              }
            >
              <Switch
                testID="status-msg-below-limit-enabled"
                accessibilityLabel={t(
                  "status-automations.playerLimit.belowLimit.description.statusMessage"
                )}
                disabled={playerCfg().enabled}
                checked={playerCfg().statusMessageBelowLimitEnabled}
                onChange={(e) => updatePlayer({ statusMessageBelowLimitEnabled: e.checked })}
              />
              <Input
                testID="status-msg-below-limit-input"
                accessibilityLabel={t(
                  "status-automations.playerLimit.belowLimit.description.statusMessage"
                )}
                size="sm"
                class="w-56"
                disabled={playerCfg().enabled || !playerCfg().statusMessageBelowLimitEnabled}
                value={playerCfg().statusMessageBelowLimit}
                onChange={(e) => updatePlayer({ statusMessageBelowLimit: e.value.slice(0, 32) })}
              />
            </SettingRow>

            <Divider />

            {/* At limit or above */}
            <SettingRow
              title={t("status-automations.playerLimit.atLimitOrAbove.title")}
              description={t("status-automations.playerLimit.atLimitOrAbove.description.status")}
              disabled={playerCfg().enabled}
              onResetDefault={
                !playerCfg().enabled &&
                (playerCfg().statusAtLimitOrAboveEnabled !==
                  playerDefaults.statusAtLimitOrAboveEnabled ||
                  playerCfg().statusAtLimitOrAbove !== playerDefaults.statusAtLimitOrAbove)
                  ? () =>
                      updatePlayer({
                        statusAtLimitOrAboveEnabled: playerDefaults.statusAtLimitOrAboveEnabled,
                        statusAtLimitOrAbove: playerDefaults.statusAtLimitOrAbove,
                      })
                  : undefined
              }
            >
              <Switch
                testID="status-above-limit-enabled"
                accessibilityLabel={t(
                  "status-automations.playerLimit.atLimitOrAbove.description.status"
                )}
                disabled={playerCfg().enabled}
                checked={playerCfg().statusAtLimitOrAboveEnabled}
                onChange={(e) => updatePlayer({ statusAtLimitOrAboveEnabled: e.checked })}
              />
              <View class="flex-row items-center gap-2">
                <StatusDot
                  status={vrcStatusDotKind(playerCfg().statusAtLimitOrAbove)}
                  size="sm"
                />
                <Select
                  testID="status-above-limit-select"
                  accessibilityLabel={t(
                    "status-automations.playerLimit.atLimitOrAbove.description.status"
                  )}
                  size="sm"
                  class="w-40"
                  disabled={playerCfg().enabled || !playerCfg().statusAtLimitOrAboveEnabled}
                  items={VRC_STATUS_SELECT_ITEMS}
                  value={playerCfg().statusAtLimitOrAbove}
                  onChange={(e) => {
                    if (e.value) updatePlayer({ statusAtLimitOrAbove: e.value as UserStatus });
                  }}
                />
              </View>
            </SettingRow>

            <SettingRow
              compact
              title={t("status-automations.playerLimit.atLimitOrAbove.description.statusMessage")}
              disabled={playerCfg().enabled}
              onResetDefault={
                !playerCfg().enabled &&
                (playerCfg().statusMessageAtLimitOrAboveEnabled !==
                  playerDefaults.statusMessageAtLimitOrAboveEnabled ||
                  playerCfg().statusMessageAtLimitOrAbove !==
                    playerDefaults.statusMessageAtLimitOrAbove)
                  ? () =>
                      updatePlayer({
                        statusMessageAtLimitOrAboveEnabled:
                          playerDefaults.statusMessageAtLimitOrAboveEnabled,
                        statusMessageAtLimitOrAbove: playerDefaults.statusMessageAtLimitOrAbove,
                      })
                  : undefined
              }
            >
              <Switch
                testID="status-msg-above-limit-enabled"
                accessibilityLabel={t(
                  "status-automations.playerLimit.atLimitOrAbove.description.statusMessage"
                )}
                disabled={playerCfg().enabled}
                checked={playerCfg().statusMessageAtLimitOrAboveEnabled}
                onChange={(e) => updatePlayer({ statusMessageAtLimitOrAboveEnabled: e.checked })}
              />
              <Input
                testID="status-msg-above-limit-input"
                accessibilityLabel={t(
                  "status-automations.playerLimit.atLimitOrAbove.description.statusMessage"
                )}
                size="sm"
                class="w-56"
                disabled={playerCfg().enabled || !playerCfg().statusMessageAtLimitOrAboveEnabled}
                value={playerCfg().statusMessageAtLimitOrAbove}
                onChange={(e) =>
                  updatePlayer({ statusMessageAtLimitOrAbove: e.value.slice(0, 32) })
                }
              />
            </SettingRow>

            <Divider />

            <SettingRow
              title={t("status-automations.playerLimit.onlyIfSleepModeEnabled")}
              disabled={playerCfg().enabled}
              onResetDefault={
                !playerCfg().enabled &&
                playerCfg().onlyIfSleepModeEnabled !== playerDefaults.onlyIfSleepModeEnabled
                  ? () =>
                      updatePlayer({
                        onlyIfSleepModeEnabled: playerDefaults.onlyIfSleepModeEnabled,
                      })
                  : undefined
              }
            >
              <Switch
                testID="status-player-count-sleep-only"
                accessibilityLabel={t("status-automations.playerLimit.onlyIfSleepModeEnabled")}
                disabled={playerCfg().enabled}
                checked={playerCfg().onlyIfSleepModeEnabled}
                onChange={(e) => updatePlayer({ onlyIfSleepModeEnabled: e.checked })}
              />
            </SettingRow>
          </SettingList>

          {renderBehaviourWarning("status-player-limit-behaviour-warning")}
        </View>
      </If>

      <Dialog
        testID="status-faq-dialog"
        open={faqOpen()}
        size="lg"
        title={t("status-automations.behaviourWarningFAQ.title")}
        showCloseButton
        closeLabel={t("shared.modals.close")}
        onOpenChange={(e) => faqOpen.set(e.open)}
        footer={
          <Button
            testID="status-faq-ok-btn"
            variant="primary"
            label={t("shared.modals.ok")}
            onPress={() => faqOpen.set(false)}
          />
        }
      >
        <Text class="text-(length:--type-sm) leading-relaxed text-foreground">
          {stripHtmlTags(t("status-automations.behaviourWarningFAQ.message"))}
        </Text>
      </Dialog>
    </Pane>
  );
}
