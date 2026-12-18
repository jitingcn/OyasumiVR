import { computed, signal, View } from "nsh";
import { t } from "../../i18n";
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
  RadioGroup,
  SectionHeader,
  Select,
  SettingRow,
  Switch,
  Tabs,
  type SelectItem,
} from "../../ui";
import { PlayerListSection, SoundConfigControl, stripHtmlTags, VrchatLoginGuard } from "./shared";

type InviteTab = "requests" | "invites" | "sounds";

export function InviteAutomationsPage() {
  const activeTab = signal<InviteTab>("requests");

  const cfg = () => automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS;
  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", patch);
  };

  const declineModeItems = computed<SelectItem[]>(() => [
    {
      value: "DISABLED",
      title: t("invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.options.DISABLED"),
    },
    {
      value: "WHEN_SLEEPING",
      title: t(
        "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.options.WHEN_SLEEPING",
      ),
    },
    {
      value: "ALWAYS",
      title: t("invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.options.ALWAYS"),
    },
  ]);

  return (
    <Pane scrollable testID="invite-automations-page">
      <SectionHeader
        icon="mail"
        title={t("invite-and-invite-requests.title")}
        description={t("invite-and-invite-requests.inviteRequestsTab.description")}
      />

      <VrchatLoginGuard testID="invite-automations-login-guard" />

      <Tabs
        testID="invite-automations-tabs"
        value={activeTab()}
        onChange={(e) => activeTab.set(e.value)}
        options={[
          {
            value: "requests",
            label: t("invite-and-invite-requests.tabs.inviteRequests"),
            icon: "mail",
          },
          {
            value: "invites",
            label: t("invite-and-invite-requests.tabs.invites"),
            icon: "bell",
          },
          {
            value: "sounds",
            label: t("invite-and-invite-requests.tabs.sounds"),
            icon: "volume-2",
          },
        ]}
      />

      <If when={activeTab() === "requests"}>
        <View class="gap-4" testID="invite-requests-tab">
          <Card>
            <CardHeader>
              <CardTitle>{t("invite-and-invite-requests.tabs.inviteRequests")}</CardTitle>
              <CardDescription>
                {t("invite-and-invite-requests.inviteRequestsTab.description")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SettingRow
                title={t("invite-and-invite-requests.inviteRequestsTab.options.enable.title")}
                icon="check-circle"
              >
                <Switch
                  testID="invite-auto-accept-enabled"
                  accessibilityLabel="Auto-accept invite requests"
                  checked={cfg().enabled}
                  onChange={(e) => update({ enabled: e.checked })}
                />
              </SettingRow>

              <SettingRow
                title={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.onlyIfSleepModeEnabled.title"
                )}
                icon="moon"
              >
                <Switch
                  testID="invite-only-when-asleep"
                  accessibilityLabel="Only accept when sleep mode enabled"
                  checked={cfg().onlyIfSleepModeEnabled}
                  onChange={(e) => update({ onlyIfSleepModeEnabled: e.checked })}
                />
              </SettingRow>

              <SettingRow
                title={stripHtmlTags(
                  t("invite-and-invite-requests.inviteRequestsTab.options.onlyBelowPlayerCount.title", {
                    count: cfg().onlyBelowPlayerCount,
                  }),
                )}
                icon="users"
              >
                <View class="flex-row items-center gap-2">
                  <Switch
                    testID="invite-below-count-enabled"
                    accessibilityLabel="Limit by player count"
                    checked={cfg().onlyBelowPlayerCountEnabled}
                    onChange={(e) => update({ onlyBelowPlayerCountEnabled: e.checked })}
                  />
                  <If when={cfg().onlyBelowPlayerCountEnabled}>
                    <NumberInput
                      testID="invite-below-count-input"
                      accessibilityLabel="Maximum world player count"
                      value={cfg().onlyBelowPlayerCount}
                      min={1}
                      max={80}
                      step={1}
                      onChange={(e) => {
                        if (e.value !== null) {
                          update({ onlyBelowPlayerCount: Math.max(1, Math.round(e.value)) });
                        }
                      }}
                      class="w-28"
                    />
                  </If>
                </View>
              </SettingRow>

              <Divider />

              <Field
                label={t("invite-and-invite-requests.inviteRequestsTab.options.listMode.title")}
              >
                <RadioGroup
                  testID="invite-list-mode"
                  axis="horizontal"
                  value={cfg().listMode}
                  onChange={(e) => update({ listMode: e.value })}
                  options={[
                    {
                      value: "DISABLED",
                      label: t(
                        "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.DISABLED.label",
                      ),
                    },
                    {
                      value: "WHITELIST",
                      label: t(
                        "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.WHITELIST.label",
                      ),
                    },
                    {
                      value: "BLACKLIST",
                      label: t(
                        "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.BLACKLIST.label",
                      ),
                    },
                  ]}
                />
              </Field>

              <If when={cfg().listMode !== "DISABLED"}>
                <PlayerListSection
                  title={
                    cfg().listMode === "WHITELIST"
                      ? t("invite-and-invite-requests.playerList.whitelist")
                      : t("invite-and-invite-requests.playerList.blacklist")
                  }
                  playerIds={cfg().playerIds}
                  onChange={(playerIds) => update({ playerIds })}
                  showPresets
                  testIDPrefix="invite-player-list"
                />
              </If>

              <Divider />

              <SettingRow
                title={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.title"
                )}
                icon="edit"
              >
                <Switch
                  testID="invite-accept-msg-enabled"
                  accessibilityLabel="Send custom accept message"
                  checked={cfg().acceptMessageEnabled}
                  onChange={(e) => update({ acceptMessageEnabled: e.checked })}
                />
              </SettingRow>
              <If when={cfg().acceptMessageEnabled}>
                <Input
                  testID="invite-accept-msg-input"
                  value={cfg().acceptInviteRequestMessage}
                  placeholder={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.customMessage.placeholder"
                  )}
                  onChange={(e) => update({ acceptInviteRequestMessage: e.value.slice(0, 64) })}
                />
              </If>

              <Field
                label={t("invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.title")}
              >
                <Select
                  testID="invite-decline-mode-select"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.title",
                  )}
                  items={declineModeItems()}
                  value={cfg().declineOnRequest}
                  onChange={(e) => {
                    if (e.value) {
                      update({
                        declineOnRequest: e.value as "DISABLED" | "WHEN_SLEEPING" | "ALWAYS",
                      });
                    }
                  }}
                />
              </Field>
              <If when={cfg().declineOnRequest !== "DISABLED"}>
                <Input
                  testID="invite-decline-req-msg-input"
                  value={cfg().declineInviteRequestMessage}
                  onChange={(e) => update({ declineInviteRequestMessage: e.value.slice(0, 64) })}
                />
              </If>
            </CardContent>
          </Card>
        </View>
      </If>

      <If when={activeTab() === "invites"}>
        <Card testID="invites-tab-card">
          <CardHeader>
            <CardTitle>{t("invite-and-invite-requests.tabs.invites")}</CardTitle>
          </CardHeader>
          <CardContent>
            <SettingRow
              title={t("invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.title")}
              icon="moon"
            >
              <Switch
                testID="decline-invites-while-asleep"
                accessibilityLabel={t(
                  "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.title",
                )}
                checked={cfg().declineInvitesWhileAsleep}
                onChange={(e) => update({ declineInvitesWhileAsleep: e.checked })}
              />
            </SettingRow>
            <If when={cfg().declineInvitesWhileAsleep}>
              <Field
                label={t(
                  "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.customMessage.title",
                )}
              >
                <Input
                  testID="decline-invite-msg-input"
                  value={cfg().declineInviteMessage}
                  onChange={(e) => update({ declineInviteMessage: e.value.slice(0, 64) })}
                />
              </Field>
            </If>
          </CardContent>
        </Card>
      </If>

      <If when={activeTab() === "sounds"}>
        <View class="gap-4" testID="invite-sounds-tab">
          <Card>
            <CardHeader>
              <CardTitle>{t("invite-and-invite-requests.tabs.inviteRequests")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SoundConfigControl
                title={t("invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.title")}
                config={cfg().playSoundOnInviteRequest}
                toggleable
                testIDPrefix="invite-request-sound"
                onChange={(next) => update({ playSoundOnInviteRequest: next })}
              />
              <SettingRow
                title={t(
                  "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenAsleep.title",
                )}
                icon="moon"
              >
                <Switch
                  testID="invite-req-sound-asleep"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenAsleep.title",
                  )}
                  checked={cfg().playSoundOnInviteRequest_onlyWhenAsleep}
                  onChange={(e) =>
                    update({ playSoundOnInviteRequest_onlyWhenAsleep: e.checked })
                  }
                />
              </SettingRow>
              <SettingRow
                title={t(
                  "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenUnhandled.title",
                )}
                icon="filter"
              >
                <Switch
                  testID="invite-req-sound-unhandled"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenUnhandled.title",
                  )}
                  checked={cfg().playSoundOnInviteRequest_onlyWhenUnhandled}
                  onChange={(e) =>
                    update({ playSoundOnInviteRequest_onlyWhenUnhandled: e.checked })
                  }
                />
              </SettingRow>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t("invite-and-invite-requests.tabs.invites")}</CardTitle>
            </CardHeader>
            <CardContent>
              <SoundConfigControl
                title={t("invite-and-invite-requests.soundsTab.options.playSoundOnInvite.title")}
                config={cfg().playSoundOnInvite}
                toggleable
                testIDPrefix="invite-sound"
                onChange={(next) => update({ playSoundOnInvite: next })}
              />
              <SettingRow
                title={t(
                  "invite-and-invite-requests.soundsTab.options.playSoundOnInvite.onlyWhenAsleep.title",
                )}
                icon="moon"
              >
                <Switch
                  testID="invite-sound-asleep"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInvite.onlyWhenAsleep.title",
                  )}
                  checked={cfg().playSoundOnInvite_onlyWhenAsleep}
                  onChange={(e) => update({ playSoundOnInvite_onlyWhenAsleep: e.checked })}
                />
              </SettingRow>
            </CardContent>
          </Card>
        </View>
      </If>
    </Pane>
  );
}
