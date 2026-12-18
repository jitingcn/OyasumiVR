import { computed } from "nsh";
import { t } from "../../i18n";
import type { JoinNotificationsMode } from "../../models";
import { automationConfigs, updateAutomationConfig } from "../../services";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Divider,
  Field,
  Pane,
  SectionHeader,
  Select,
  SettingRow,
  Switch,
  type SelectItem,
} from "../../ui";
import { PlayerListSection, SoundConfigControl, VrchatLoginGuard } from "./shared";

export function JoinNotificationsPage() {
  const cfg = () => automationConfigs().JOIN_NOTIFICATIONS;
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

  const usesPlayerList = () => {
    const c = cfg();
    return [c.joinNotification, c.leaveNotification, c.joinSoundMode, c.leaveSoundMode].some(
      (mode) => mode === "WHITELIST" || mode === "BLACKLIST"
    );
  };

  return (
    <Pane scrollable testID="join-notifications-page">
      <SectionHeader
        icon="bell-ring"
        title={t("join-notifications.title")}
        description={t("join-notifications.description")}
      />

      <VrchatLoginGuard testID="join-notifications-login-guard" />

      <Card>
        <CardHeader>
          <CardTitle>{t("invite-and-invite-requests.inviteRequestsTab.conditions.title")}</CardTitle>
          <CardDescription>{t("join-notifications.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow title={t("join-notifications.onlyWhenSleepModeActive.title")} icon="moon">
            <Switch
              testID="join-notif-sleep-only"
              accessibilityLabel={t("join-notifications.onlyWhenSleepModeActive.title")}
              checked={cfg().onlyDuringSleepMode}
              onChange={(e) => update({ onlyDuringSleepMode: e.checked })}
            />
          </SettingRow>
          <SettingRow
            title={t("join-notifications.onlyWhenPreviouslyAlone.title")}
            icon="user"
          >
            <Switch
              testID="join-notif-previously-alone"
              accessibilityLabel={t("join-notifications.onlyWhenPreviouslyAlone.title")}
              checked={cfg().onlyWhenPreviouslyAlone}
              onChange={(e) => update({ onlyWhenPreviouslyAlone: e.checked })}
            />
          </SettingRow>
          <SettingRow title={t("join-notifications.onlyWhenLeftAlone.title")} icon="users">
            <Switch
              testID="join-notif-left-alone"
              accessibilityLabel={t("join-notifications.onlyWhenLeftAlone.title")}
              checked={cfg().onlyWhenLeftAlone}
              onChange={(e) => update({ onlyWhenLeftAlone: e.checked })}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("join-notifications.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Field label={t("join-notifications.joinNotifications.title")}>
            <Select
              testID="join-notif-mode-select"
              accessibilityLabel={t("join-notifications.joinNotifications.title")}
              items={joinModeItems()}
              value={cfg().joinNotification}
              onChange={(e) => {
                if (e.value) update({ joinNotification: e.value as JoinNotificationsMode });
              }}
            />
          </Field>
          <Field label={t("join-notifications.leaveNotifications.title")}>
            <Select
              testID="leave-notif-mode-select"
              accessibilityLabel={t("join-notifications.leaveNotifications.title")}
              items={joinModeItems()}
              value={cfg().leaveNotification}
              onChange={(e) => {
                if (e.value) update({ leaveNotification: e.value as JoinNotificationsMode });
              }}
            />
          </Field>

          <Divider />

          <Field label={t("join-notifications.joinSounds.title")}>
            <Select
              testID="join-sound-mode-select"
              accessibilityLabel={t("join-notifications.joinSounds.title")}
              items={joinModeItems()}
              value={cfg().joinSoundMode}
              onChange={(e) => {
                if (e.value) update({ joinSoundMode: e.value as JoinNotificationsMode });
              }}
            />
          </Field>
          <If when={cfg().joinSoundMode !== "DISABLED"}>
            <SoundConfigControl
              title={t("join-notifications.joinSound.title")}
              config={cfg().joinSound}
              testIDPrefix="join-sound"
              onChange={(next) => update({ joinSound: next })}
            />
          </If>

          <Field label={t("join-notifications.leaveSounds.title")}>
            <Select
              testID="leave-sound-mode-select"
              accessibilityLabel={t("join-notifications.leaveSounds.title")}
              items={joinModeItems()}
              value={cfg().leaveSoundMode}
              onChange={(e) => {
                if (e.value) update({ leaveSoundMode: e.value as JoinNotificationsMode });
              }}
            />
          </Field>
          <If when={cfg().leaveSoundMode !== "DISABLED"}>
            <SoundConfigControl
              title={t("join-notifications.leaveSound.title")}
              config={cfg().leaveSound}
              testIDPrefix="leave-sound"
              onChange={(next) => update({ leaveSound: next })}
            />
          </If>
        </CardContent>
      </Card>

      <If when={usesPlayerList()}>
        <Card>
          <CardContent>
            <PlayerListSection
              title={t("comp.player-list.title")}
              playerIds={cfg().playerIds}
              onChange={(playerIds) => update({ playerIds })}
              showPresets
              testIDPrefix="join-notif-player-list"
            />
          </CardContent>
        </Card>
      </If>
    </Pane>
  );
}
