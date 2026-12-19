import { computed, Text, View } from "nsh";
import { t } from "../../i18n";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type JoinNotificationsMode,
} from "../../models";
import { automationConfigs, updateAutomationConfig } from "../../services";
import {
  Divider,
  Pane,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Switch,
  type SelectItem,
} from "../../ui";
import { deepClone } from "../../utils/object-utils";
import { PlayerListSection, SoundConfigControl, VrchatLoginGuard } from "./shared";

/** Join Notifications view organized into Join, Leave, and Sleep Mode categories with side-by-side player list. */
export function JoinNotificationsPage() {
  const cfg = computed(() => automationConfigs().JOIN_NOTIFICATIONS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.JOIN_NOTIFICATIONS;

  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("JOIN_NOTIFICATIONS", patch);
  };

  const joinModeItems = computed<SelectItem[]>(() => [
    { value: "DISABLED", title: t("join-notifications.modeOptions.DISABLED") },
    { value: "EVERYONE", title: t("join-notifications.modeOptions.EVERYONE") },
    { value: "FRIEND", title: t("join-notifications.modeOptions.FRIEND") },
    { value: "WHITELIST", title: t("join-notifications.modeOptions.WHITELIST") },
    { value: "BLACKLIST", title: t("join-notifications.modeOptions.BLACKLIST") },
  ]);

  const usesPlayerList = computed(() => {
    const c = cfg();
    return [c.joinNotification, c.leaveNotification, c.joinSoundMode, c.leaveSoundMode].some(
      (mode) => mode === "WHITELIST" || mode === "BLACKLIST"
    );
  });

  const isSoundModified = (
    cur: ReturnType<typeof cfg>["joinSound"],
    def: ReturnType<typeof cfg>["joinSound"]
  ) => cur.volume !== def.volume || cur.sound.id !== def.sound.id;

  return (
    <Pane
      scrollable
      fullWidth={usesPlayerList()}
      testID="join-notifications-page"
      title={t("join-notifications.title")}
    >
      <View class="flex-row flex-wrap items-start gap-5">
        <View class="min-w-[440px] flex-1 gap-5">
          <Text class="text-(length:--type-sm) text-muted-foreground">
            {t("join-notifications.description")}
          </Text>

          <VrchatLoginGuard testID="join-notifications-login-guard" />

          {/* Join category */}
          <SettingCategory
            testID="join-notifications-join-section"
            title={t("join-notifications.joinNotifications.title")}
          >
            <SettingList>
              <SettingRow
                title={t("join-notifications.joinNotifications.title")}
                description={t("join-notifications.joinNotifications.description")}
                onResetDefault={
                  cfg().joinNotification !== defaults.joinNotification
                    ? () => update({ joinNotification: defaults.joinNotification })
                    : undefined
                }
              >
                <Select
                  testID="join-notif-mode-select"
                  accessibilityLabel={t("join-notifications.joinNotifications.title")}
                  size="sm"
                  class="w-48"
                  items={joinModeItems()}
                  value={cfg().joinNotification}
                  onChange={(e) => {
                    if (e.value) update({ joinNotification: e.value as JoinNotificationsMode });
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("join-notifications.joinSounds.title")}
                description={t("join-notifications.joinSounds.description")}
                onResetDefault={
                  cfg().joinSoundMode !== defaults.joinSoundMode
                    ? () => update({ joinSoundMode: defaults.joinSoundMode })
                    : undefined
                }
              >
                <Select
                  testID="join-sound-mode-select"
                  accessibilityLabel={t("join-notifications.joinSounds.title")}
                  size="sm"
                  class="w-48"
                  items={joinModeItems()}
                  value={cfg().joinSoundMode}
                  onChange={(e) => {
                    if (e.value) update({ joinSoundMode: e.value as JoinNotificationsMode });
                  }}
                />
              </SettingRow>

              <If when={cfg().joinSoundMode !== "DISABLED"}>
                <SettingRowGroup>
                  <SoundConfigControl
                    title={t("join-notifications.joinSound.title")}
                    description={t("join-notifications.joinSound.description")}
                    config={cfg().joinSound}
                    onResetDefault={
                      isSoundModified(cfg().joinSound, defaults.joinSound)
                        ? () => update({ joinSound: deepClone(defaults.joinSound) })
                        : undefined
                    }
                    testIDPrefix="join-sound"
                    onChange={(next) => update({ joinSound: next })}
                  />
                </SettingRowGroup>
              </If>

              <Divider />

              <SettingRow
                title={t("join-notifications.onlyWhenPreviouslyAlone.title")}
                description={t("join-notifications.onlyWhenPreviouslyAlone.description")}
                onResetDefault={
                  cfg().onlyWhenPreviouslyAlone !== defaults.onlyWhenPreviouslyAlone
                    ? () => update({ onlyWhenPreviouslyAlone: defaults.onlyWhenPreviouslyAlone })
                    : undefined
                }
              >
                <Switch
                  testID="join-notif-previously-alone"
                  accessibilityLabel={t("join-notifications.onlyWhenPreviouslyAlone.title")}
                  checked={cfg().onlyWhenPreviouslyAlone}
                  onChange={(e) => update({ onlyWhenPreviouslyAlone: e.checked })}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>

          {/* Leave category */}
          <SettingCategory
            testID="join-notifications-leave-section"
            title={t("join-notifications.leaveNotifications.title")}
          >
            <SettingList>
              <SettingRow
                title={t("join-notifications.leaveNotifications.title")}
                description={t("join-notifications.leaveNotifications.description")}
                onResetDefault={
                  cfg().leaveNotification !== defaults.leaveNotification
                    ? () => update({ leaveNotification: defaults.leaveNotification })
                    : undefined
                }
              >
                <Select
                  testID="leave-notif-mode-select"
                  accessibilityLabel={t("join-notifications.leaveNotifications.title")}
                  size="sm"
                  class="w-48"
                  items={joinModeItems()}
                  value={cfg().leaveNotification}
                  onChange={(e) => {
                    if (e.value) update({ leaveNotification: e.value as JoinNotificationsMode });
                  }}
                />
              </SettingRow>

              <Divider />

              <SettingRow
                title={t("join-notifications.leaveSounds.title")}
                description={t("join-notifications.leaveSounds.description")}
                onResetDefault={
                  cfg().leaveSoundMode !== defaults.leaveSoundMode
                    ? () => update({ leaveSoundMode: defaults.leaveSoundMode })
                    : undefined
                }
              >
                <Select
                  testID="leave-sound-mode-select"
                  accessibilityLabel={t("join-notifications.leaveSounds.title")}
                  size="sm"
                  class="w-48"
                  items={joinModeItems()}
                  value={cfg().leaveSoundMode}
                  onChange={(e) => {
                    if (e.value) update({ leaveSoundMode: e.value as JoinNotificationsMode });
                  }}
                />
              </SettingRow>

              <If when={cfg().leaveSoundMode !== "DISABLED"}>
                <SettingRowGroup>
                  <SoundConfigControl
                    title={t("join-notifications.leaveSound.title")}
                    description={t("join-notifications.leaveSound.description")}
                    config={cfg().leaveSound}
                    onResetDefault={
                      isSoundModified(cfg().leaveSound, defaults.leaveSound)
                        ? () => update({ leaveSound: deepClone(defaults.leaveSound) })
                        : undefined
                    }
                    testIDPrefix="leave-sound"
                    onChange={(next) => update({ leaveSound: next })}
                  />
                </SettingRowGroup>
              </If>

              <Divider />

              <SettingRow
                title={t("join-notifications.onlyWhenLeftAlone.title")}
                description={t("join-notifications.onlyWhenLeftAlone.description")}
                onResetDefault={
                  cfg().onlyWhenLeftAlone !== defaults.onlyWhenLeftAlone
                    ? () => update({ onlyWhenLeftAlone: defaults.onlyWhenLeftAlone })
                    : undefined
                }
              >
                <Switch
                  testID="join-notif-left-alone"
                  accessibilityLabel={t("join-notifications.onlyWhenLeftAlone.title")}
                  checked={cfg().onlyWhenLeftAlone}
                  onChange={(e) => update({ onlyWhenLeftAlone: e.checked })}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>

          {/* Only when sleep mode active category */}
          <SettingCategory testID="join-notifications-sleep-section">
            <SettingList>
              <SettingRow
                title={t("join-notifications.onlyWhenSleepModeActive.title")}
                onResetDefault={
                  cfg().onlyDuringSleepMode !== defaults.onlyDuringSleepMode
                    ? () => update({ onlyDuringSleepMode: defaults.onlyDuringSleepMode })
                    : undefined
                }
              >
                <Switch
                  testID="join-notif-sleep-only"
                  accessibilityLabel={t("join-notifications.onlyWhenSleepModeActive.title")}
                  checked={cfg().onlyDuringSleepMode}
                  onChange={(e) => update({ onlyDuringSleepMode: e.checked })}
                />
              </SettingRow>
            </SettingList>
          </SettingCategory>
        </View>

        <If when={usesPlayerList()}>
          <View class="w-full max-w-[360px] shrink-0">
            <PlayerListSection
              title={t("comp.player-list.title")}
              playerIds={cfg().playerIds}
              onChange={(playerIds) => update({ playerIds })}
              showPresets
              testIDPrefix="join-notif-player-list"
            />
          </View>
        </If>
      </View>
    </Pane>
  );
}
