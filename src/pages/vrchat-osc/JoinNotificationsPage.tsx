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

const JOIN_MODE_ITEMS: SelectItem[] = [
  { value: "DISABLED", title: "Disabled" },
  { value: "EVERYONE", title: "Everyone" },
  { value: "FRIEND", title: "Friends Only" },
  { value: "WHITELIST", title: "Whitelist" },
  { value: "BLACKLIST", title: "Blacklist" },
];

export function JoinNotificationsPage() {
  const cfg = () => automationConfigs().JOIN_NOTIFICATIONS;
  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("JOIN_NOTIFICATIONS", patch);
  };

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
          <CardTitle>{t("join-notifications.conditions.title")}</CardTitle>
          <CardDescription>{t("join-notifications.conditions.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <SettingRow title={t("join-notifications.conditions.onlyDuringSleepMode")} icon="moon">
            <Switch
              testID="join-notif-sleep-only"
              accessibilityLabel="Only notify during sleep mode"
              checked={cfg().onlyDuringSleepMode}
              onChange={(e) => update({ onlyDuringSleepMode: e.checked })}
            />
          </SettingRow>
          <SettingRow
            title={t("join-notifications.conditions.onlyWhenPreviouslyAlone")}
            icon="user"
          >
            <Switch
              testID="join-notif-previously-alone"
              accessibilityLabel="Only notify when previously alone"
              checked={cfg().onlyWhenPreviouslyAlone}
              onChange={(e) => update({ onlyWhenPreviouslyAlone: e.checked })}
            />
          </SettingRow>
          <SettingRow title={t("join-notifications.conditions.onlyWhenLeftAlone")} icon="users">
            <Switch
              testID="join-notif-left-alone"
              accessibilityLabel="Only notify when left alone"
              checked={cfg().onlyWhenLeftAlone}
              onChange={(e) => update({ onlyWhenLeftAlone: e.checked })}
            />
          </SettingRow>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("join-notifications.notifications.title")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Field label={t("join-notifications.notifications.onJoin")}>
            <Select
              testID="join-notif-mode-select"
              accessibilityLabel="Join notification mode"
              items={JOIN_MODE_ITEMS}
              value={cfg().joinNotification}
              onChange={(e) => {
                if (e.value) update({ joinNotification: e.value as JoinNotificationsMode });
              }}
            />
          </Field>
          <Field label={t("join-notifications.notifications.onLeave")}>
            <Select
              testID="leave-notif-mode-select"
              accessibilityLabel="Leave notification mode"
              items={JOIN_MODE_ITEMS}
              value={cfg().leaveNotification}
              onChange={(e) => {
                if (e.value) update({ leaveNotification: e.value as JoinNotificationsMode });
              }}
            />
          </Field>

          <Divider />

          <Field label={t("join-notifications.sounds.onJoin")}>
            <Select
              testID="join-sound-mode-select"
              accessibilityLabel="Join sound mode"
              items={JOIN_MODE_ITEMS}
              value={cfg().joinSoundMode}
              onChange={(e) => {
                if (e.value) update({ joinSoundMode: e.value as JoinNotificationsMode });
              }}
            />
          </Field>
          <If when={cfg().joinSoundMode !== "DISABLED"}>
            <SoundConfigControl
              title={t("join-notifications.sounds.onJoin")}
              config={cfg().joinSound}
              testIDPrefix="join-sound"
              onChange={(next) => update({ joinSound: next })}
            />
          </If>

          <Field label={t("join-notifications.sounds.onLeave")}>
            <Select
              testID="leave-sound-mode-select"
              accessibilityLabel="Leave sound mode"
              items={JOIN_MODE_ITEMS}
              value={cfg().leaveSoundMode}
              onChange={(e) => {
                if (e.value) update({ leaveSoundMode: e.value as JoinNotificationsMode });
              }}
            />
          </Field>
          <If when={cfg().leaveSoundMode !== "DISABLED"}>
            <SoundConfigControl
              title={t("join-notifications.sounds.onLeave")}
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
              title={t("join-notifications.playerList.title")}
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
