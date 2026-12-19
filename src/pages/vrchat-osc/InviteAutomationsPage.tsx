import { computed, signal, Text, View } from "nsh";
import { t } from "../../i18n";
import { AUTOMATION_CONFIGS_DEFAULT, UserStatus } from "../../models";
import {
  appSettings,
  automationConfigs,
  updateAutomationConfig,
  vrchatCurrentStatus,
  vrchatStatus,
} from "../../services";
import {
  Alert,
  Divider,
  Input,
  Pane,
  RadioGroup,
  Select,
  SettingCategory,
  SettingList,
  SettingRow,
  SettingRowGroup,
  Slider,
  Switch,
  Tabs,
  type SelectItem,
} from "../../ui";
import { deepClone } from "../../utils/object-utils";
import { PlayerListSection, SoundConfigControl, stripHtmlTags, VrchatLoginGuard } from "./shared";

type InviteTab = "requests" | "invites" | "sounds";

const NONE_PRESET_VALUE = "NONE";

/** Invites & Invite Requests view with side-by-side player list, status warnings, conditions, and preset automations. */
export function InviteAutomationsPage() {
  const activeTab = signal<InviteTab>("requests");

  const cfg = computed(() => automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS);
  const defaults = AUTOMATION_CONFIGS_DEFAULT.AUTO_ACCEPT_INVITE_REQUESTS;

  const update = (patch: Partial<ReturnType<typeof cfg>>) => {
    updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", patch);
  };

  const isOnBusyStatus = computed(
    () => vrchatStatus() === "LOGGED_IN" && vrchatCurrentStatus() === UserStatus.Busy
  );
  const isOnJoinMeStatus = computed(
    () => vrchatStatus() === "LOGGED_IN" && vrchatCurrentStatus() === UserStatus.JoinMe
  );

  const showSidePlayerList = computed(
    () => activeTab() === "requests" && cfg().listMode !== "DISABLED"
  );

  const declineModeItems = computed<SelectItem[]>(() => [
    {
      value: "ALWAYS",
      title: t("invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.options.ALWAYS"),
    },
    {
      value: "WHEN_SLEEPING",
      title: t(
        "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.options.WHEN_SLEEPING"
      ),
    },
    {
      value: "DISABLED",
      title: t(
        "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.options.DISABLED"
      ),
    },
  ]);

  const presetSelectItems = computed<SelectItem[]>(() => [
    {
      value: NONE_PRESET_VALUE,
      title: t("invite-and-invite-requests.inviteRequestsTab.options.presetOptions.options.NONE"),
    },
    ...appSettings().playerListPresets.map((preset) => ({
      value: preset.id,
      title: preset.name,
    })),
  ]);

  const resolvedPresetValue = (presetId: string | null) => {
    if (!presetId) return NONE_PRESET_VALUE;
    const exists = appSettings().playerListPresets.some((p) => p.id === presetId);
    return exists ? presetId : NONE_PRESET_VALUE;
  };

  const soundModified = (
    current: ReturnType<typeof cfg>["playSoundOnInviteRequest"],
    def: ReturnType<typeof cfg>["playSoundOnInviteRequest"]
  ) =>
    current.enabled !== def.enabled ||
    current.volume !== def.volume ||
    current.sound.id !== def.sound.id;

  return (
    <Pane
      scrollable
      fullWidth={showSidePlayerList()}
      testID="invite-automations-page"
      title={t("invite-and-invite-requests.title")}
      tabs={
        <Tabs
          testID="invite-automations-tabs"
          value={activeTab()}
          onChange={(e) => activeTab.set(e.value)}
          options={[
            {
              value: "requests",
              label: t("invite-and-invite-requests.tabs.inviteRequests"),
            },
            {
              value: "invites",
              label: t("invite-and-invite-requests.tabs.invites"),
            },
            {
              value: "sounds",
              label: t("invite-and-invite-requests.tabs.sounds"),
            },
          ]}
        />
      }
    >
      <If when={activeTab() === "requests"}>
        <View
          testID="invite-requests-tab"
          class="flex-row flex-wrap items-start gap-5"
        >
          <View class="min-w-[440px] flex-1 gap-5">
            <Text class="text-(length:--type-sm) text-muted-foreground">
              {t("invite-and-invite-requests.inviteRequestsTab.description")}
            </Text>

            <VrchatLoginGuard testID="invite-automations-login-guard" />

            <If when={isOnBusyStatus()}>
              <Alert
                testID="invite-busy-status-alert"
                tone="warning"
                description={t("invite-and-invite-requests.inviteRequestsTab.userOnBusyStatus")}
              />
            </If>

            <If when={isOnJoinMeStatus()}>
              <Alert
                testID="invite-joinme-status-alert"
                tone="warning"
                description={t("invite-and-invite-requests.inviteRequestsTab.userOnJoinMeStatus")}
              />
            </If>

            <SettingList>
              <SettingRow
                title={t("invite-and-invite-requests.inviteRequestsTab.options.enable.title")}
                description={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.enable.description"
                )}
                onResetDefault={
                  cfg().enabled !== defaults.enabled
                    ? () => update({ enabled: defaults.enabled })
                    : undefined
                }
              >
                <Switch
                  testID="invite-auto-accept-enabled"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.enable.title"
                  )}
                  checked={cfg().enabled}
                  onChange={(e) => update({ enabled: e.checked })}
                />
              </SettingRow>
            </SettingList>

            <SettingList>
              <SettingRow
                title={t("invite-and-invite-requests.inviteRequestsTab.options.listMode.title")}
                description={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.listMode.description"
                )}
                onResetDefault={
                  cfg().listMode !== defaults.listMode
                    ? () => update({ listMode: defaults.listMode })
                    : undefined
                }
                bottom={
                  <RadioGroup
                    testID="invite-list-mode"
                    value={cfg().listMode}
                    onChange={(e) => update({ listMode: e.value })}
                    options={[
                      {
                        value: "DISABLED",
                        label: t(
                          "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.DISABLED.label"
                        ),
                        description: t(
                          "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.DISABLED.subLabel"
                        ),
                      },
                      {
                        value: "WHITELIST",
                        label: t(
                          "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.WHITELIST.label"
                        ),
                        description: t(
                          "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.WHITELIST.subLabel"
                        ),
                      },
                      {
                        value: "BLACKLIST",
                        label: t(
                          "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.BLACKLIST.label"
                        ),
                        description: t(
                          "invite-and-invite-requests.inviteRequestsTab.options.listMode.options.BLACKLIST.subLabel"
                        ),
                      },
                    ]}
                  />
                }
              />

              <Divider />

              <SettingRow
                title={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.title"
                )}
                description={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.description"
                )}
                onResetDefault={
                  cfg().acceptMessageEnabled !== defaults.acceptMessageEnabled
                    ? () => update({ acceptMessageEnabled: defaults.acceptMessageEnabled })
                    : undefined
                }
              >
                <Switch
                  testID="invite-accept-msg-enabled"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.title"
                  )}
                  checked={cfg().acceptMessageEnabled}
                  onChange={(e) => update({ acceptMessageEnabled: e.checked })}
                />
              </SettingRow>

              <If when={cfg().acceptMessageEnabled}>
                <SettingRowGroup>
                  <SettingRow
                    compact
                    title={t(
                      "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.customMessage.title"
                    )}
                    onResetDefault={
                      cfg().acceptInviteRequestMessage !== defaults.acceptInviteRequestMessage
                        ? () =>
                            update({
                              acceptInviteRequestMessage: defaults.acceptInviteRequestMessage,
                            })
                        : undefined
                    }
                  >
                    <Input
                      testID="invite-accept-msg-input"
                      accessibilityLabel={t(
                        "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.customMessage.title"
                      )}
                      size="sm"
                      class="w-64"
                      value={cfg().acceptInviteRequestMessage}
                      placeholder={t(
                        "invite-and-invite-requests.inviteRequestsTab.options.acceptMessage.customMessage.placeholder"
                      )}
                      onChange={(e) => update({ acceptInviteRequestMessage: e.value.slice(0, 64) })}
                    />
                  </SettingRow>
                </SettingRowGroup>
              </If>

              <Divider />

              <SettingRow
                title={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.title"
                )}
                description={t(
                  "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.description"
                )}
                onResetDefault={
                  cfg().declineOnRequest !== defaults.declineOnRequest
                    ? () => update({ declineOnRequest: defaults.declineOnRequest })
                    : undefined
                }
              >
                <Select
                  testID="invite-decline-mode-select"
                  accessibilityLabel={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.title"
                  )}
                  size="sm"
                  class="w-48"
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
              </SettingRow>

              <If when={cfg().declineOnRequest !== "DISABLED"}>
                <SettingRowGroup>
                  <SettingRow
                    compact
                    title={t(
                      "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.customMessage.title"
                    )}
                    description={t(
                      "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.customMessage.description"
                    )}
                    onResetDefault={
                      cfg().declineInviteRequestMessage !== defaults.declineInviteRequestMessage
                        ? () =>
                            update({
                              declineInviteRequestMessage: defaults.declineInviteRequestMessage,
                            })
                        : undefined
                    }
                  >
                    <Input
                      testID="invite-decline-req-msg-input"
                      accessibilityLabel={t(
                        "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.customMessage.title"
                      )}
                      size="sm"
                      class="w-64"
                      value={cfg().declineInviteRequestMessage}
                      placeholder={t(
                        "invite-and-invite-requests.inviteRequestsTab.options.declineOnRequest.customMessage.placeholder"
                      )}
                      onChange={(e) =>
                        update({ declineInviteRequestMessage: e.value.slice(0, 64) })
                      }
                    />
                  </SettingRow>
                </SettingRowGroup>
              </If>
            </SettingList>

            <SettingCategory
              testID="invite-conditions-card"
              title={t("invite-and-invite-requests.inviteRequestsTab.conditions.title")}
              description={t("invite-and-invite-requests.inviteRequestsTab.conditions.description")}
            >
              <SettingList>
                <SettingRow
                  title={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.onlyIfSleepModeEnabled.title"
                  )}
                  onResetDefault={
                    cfg().onlyIfSleepModeEnabled !== defaults.onlyIfSleepModeEnabled
                      ? () => update({ onlyIfSleepModeEnabled: defaults.onlyIfSleepModeEnabled })
                      : undefined
                  }
                >
                  <Switch
                    testID="invite-only-when-asleep"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.inviteRequestsTab.options.onlyIfSleepModeEnabled.title"
                    )}
                    checked={cfg().onlyIfSleepModeEnabled}
                    onChange={(e) => update({ onlyIfSleepModeEnabled: e.checked })}
                  />
                </SettingRow>

                <Divider />

                <SettingRow
                  title={stripHtmlTags(
                    t(
                      "invite-and-invite-requests.inviteRequestsTab.options.onlyBelowPlayerCount.title",
                      { count: cfg().onlyBelowPlayerCount }
                    )
                  )}
                  description={t(
                    "invite-and-invite-requests.inviteRequestsTab.options.onlyBelowPlayerCount.description"
                  )}
                  onResetDefault={
                    cfg().onlyBelowPlayerCountEnabled !== defaults.onlyBelowPlayerCountEnabled ||
                    cfg().onlyBelowPlayerCount !== defaults.onlyBelowPlayerCount
                      ? () =>
                          update({
                            onlyBelowPlayerCountEnabled: defaults.onlyBelowPlayerCountEnabled,
                            onlyBelowPlayerCount: defaults.onlyBelowPlayerCount,
                          })
                      : undefined
                  }
                  bottom={
                    <View
                      class={`flex-row items-center gap-3 ${
                        cfg().onlyBelowPlayerCountEnabled ? "" : "opacity-50"
                      }`}
                    >
                      <View class="min-w-0 flex-1">
                        <Slider
                          testID="invite-below-count-slider"
                          accessibilityLabel={stripHtmlTags(
                            t(
                              "invite-and-invite-requests.inviteRequestsTab.options.onlyBelowPlayerCount.title",
                              { count: cfg().onlyBelowPlayerCount }
                            )
                          )}
                          min={2}
                          max={100}
                          step={1}
                          disabled={!cfg().onlyBelowPlayerCountEnabled}
                          value={cfg().onlyBelowPlayerCount}
                          onChange={(e) => {
                            const raw = Array.isArray(e.value) ? e.value[0] : e.value;
                            update({
                              onlyBelowPlayerCount: Math.max(2, Math.min(100, Math.round(raw))),
                            });
                          }}
                        />
                      </View>
                      <Text
                        testID="invite-below-count-value"
                        class="w-10 text-right font-mono text-(length:--type-sm) tabular-nums text-foreground"
                      >
                        {String(cfg().onlyBelowPlayerCount)}
                      </Text>
                    </View>
                  }
                >
                  <Switch
                    testID="invite-below-count-enabled"
                    accessibilityLabel={stripHtmlTags(
                      t(
                        "invite-and-invite-requests.inviteRequestsTab.options.onlyBelowPlayerCount.title",
                        { count: cfg().onlyBelowPlayerCount }
                      )
                    )}
                    checked={cfg().onlyBelowPlayerCountEnabled}
                    onChange={(e) => update({ onlyBelowPlayerCountEnabled: e.checked })}
                  />
                </SettingRow>
              </SettingList>
            </SettingCategory>

            <SettingCategory
              testID="invite-other-automations-card"
              title={t("invite-and-invite-requests.inviteRequestsTab.otherAutomations.title")}
              description={t(
                "invite-and-invite-requests.inviteRequestsTab.otherAutomations.description"
              )}
            >
              <SettingList>
                <SettingRow
                  title={t(
                    "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepEnable.title"
                  )}
                  description={t(
                    "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepEnable.description"
                  )}
                  onResetDefault={
                    cfg().presetOnSleepEnable !== defaults.presetOnSleepEnable
                      ? () => update({ presetOnSleepEnable: defaults.presetOnSleepEnable })
                      : undefined
                  }
                >
                  <Select
                    testID="invite-preset-sleep-enable"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepEnable.title"
                    )}
                    size="sm"
                    class="w-48"
                    items={presetSelectItems()}
                    value={resolvedPresetValue(cfg().presetOnSleepEnable)}
                    onChange={(e) =>
                      update({
                        presetOnSleepEnable:
                          !e.value || e.value === NONE_PRESET_VALUE ? null : e.value,
                      })
                    }
                  />
                </SettingRow>

                <Divider />

                <SettingRow
                  title={t(
                    "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepDisable.title"
                  )}
                  description={t(
                    "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepDisable.description"
                  )}
                  onResetDefault={
                    cfg().presetOnSleepDisable !== defaults.presetOnSleepDisable
                      ? () => update({ presetOnSleepDisable: defaults.presetOnSleepDisable })
                      : undefined
                  }
                >
                  <Select
                    testID="invite-preset-sleep-disable"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepDisable.title"
                    )}
                    size="sm"
                    class="w-48"
                    items={presetSelectItems()}
                    value={resolvedPresetValue(cfg().presetOnSleepDisable)}
                    onChange={(e) =>
                      update({
                        presetOnSleepDisable:
                          !e.value || e.value === NONE_PRESET_VALUE ? null : e.value,
                      })
                    }
                  />
                </SettingRow>

                <Divider />

                <SettingRow
                  title={t(
                    "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepPreparation.title"
                  )}
                  description={t(
                    "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepPreparation.description"
                  )}
                  onResetDefault={
                    cfg().presetOnSleepPreparation !== defaults.presetOnSleepPreparation
                      ? () =>
                          update({ presetOnSleepPreparation: defaults.presetOnSleepPreparation })
                      : undefined
                  }
                >
                  <Select
                    testID="invite-preset-sleep-prep"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.inviteRequestsTab.otherAutomations.changeListPreset.onSleepPreparation.title"
                    )}
                    size="sm"
                    class="w-48"
                    items={presetSelectItems()}
                    value={resolvedPresetValue(cfg().presetOnSleepPreparation)}
                    onChange={(e) =>
                      update({
                        presetOnSleepPreparation:
                          !e.value || e.value === NONE_PRESET_VALUE ? null : e.value,
                      })
                    }
                  />
                </SettingRow>
              </SettingList>
            </SettingCategory>
          </View>

          <If when={cfg().listMode !== "DISABLED"}>
            <View class="w-full max-w-[360px] shrink-0">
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
            </View>
          </If>
        </View>
      </If>

      <If when={activeTab() === "invites"}>
        <View testID="invites-tab-card" class="gap-4">
          <VrchatLoginGuard testID="invites-tab-login-guard" />

          <SettingList>
            <SettingRow
              title={t(
                "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.title"
              )}
              description={t(
                "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.description"
              )}
              onResetDefault={
                cfg().declineInvitesWhileAsleep !== defaults.declineInvitesWhileAsleep
                  ? () =>
                      update({ declineInvitesWhileAsleep: defaults.declineInvitesWhileAsleep })
                  : undefined
              }
            >
              <Switch
                testID="decline-invites-while-asleep"
                accessibilityLabel={t(
                  "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.title"
                )}
                checked={cfg().declineInvitesWhileAsleep}
                onChange={(e) => update({ declineInvitesWhileAsleep: e.checked })}
              />
            </SettingRow>

            <If when={cfg().declineInvitesWhileAsleep}>
              <SettingRowGroup>
                <SettingRow
                  compact
                  title={t(
                    "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.customMessage.title"
                  )}
                  onResetDefault={
                    cfg().declineInviteMessage !== defaults.declineInviteMessage
                      ? () => update({ declineInviteMessage: defaults.declineInviteMessage })
                      : undefined
                  }
                >
                  <Input
                    testID="decline-invite-msg-input"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.customMessage.title"
                    )}
                    size="sm"
                    class="w-72"
                    value={cfg().declineInviteMessage}
                    placeholder={t(
                      "invite-and-invite-requests.invitesTab.options.declineOnInviteWhileAsleep.customMessage.placeholder"
                    )}
                    onChange={(e) => update({ declineInviteMessage: e.value.slice(0, 64) })}
                  />
                </SettingRow>
              </SettingRowGroup>
            </If>
          </SettingList>
        </View>
      </If>

      <If when={activeTab() === "sounds"}>
        <View class="gap-4" testID="invite-sounds-tab">
          <SettingList>
            <SoundConfigControl
              title={t("invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.title")}
              description={t(
                "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.description"
              )}
              config={cfg().playSoundOnInviteRequest}
              toggleable
              onResetDefault={
                soundModified(cfg().playSoundOnInviteRequest, defaults.playSoundOnInviteRequest)
                  ? () =>
                      update({
                        playSoundOnInviteRequest: deepClone(defaults.playSoundOnInviteRequest),
                      })
                  : undefined
              }
              testIDPrefix="invite-request-sound"
              onChange={(next) => update({ playSoundOnInviteRequest: next })}
            />

            <If when={cfg().playSoundOnInviteRequest.enabled}>
              <SettingRowGroup>
                <SettingRow
                  compact
                  title={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenAsleep.title"
                  )}
                  description={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenAsleep.description"
                  )}
                  onResetDefault={
                    cfg().playSoundOnInviteRequest_onlyWhenAsleep !==
                    defaults.playSoundOnInviteRequest_onlyWhenAsleep
                      ? () =>
                          update({
                            playSoundOnInviteRequest_onlyWhenAsleep:
                              defaults.playSoundOnInviteRequest_onlyWhenAsleep,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="invite-req-sound-asleep"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenAsleep.title"
                    )}
                    checked={cfg().playSoundOnInviteRequest_onlyWhenAsleep}
                    onChange={(e) =>
                      update({ playSoundOnInviteRequest_onlyWhenAsleep: e.checked })
                    }
                  />
                </SettingRow>

                <Divider />

                <SettingRow
                  compact
                  title={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenUnhandled.title"
                  )}
                  description={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenUnhandled.description"
                  )}
                  onResetDefault={
                    cfg().playSoundOnInviteRequest_onlyWhenUnhandled !==
                    defaults.playSoundOnInviteRequest_onlyWhenUnhandled
                      ? () =>
                          update({
                            playSoundOnInviteRequest_onlyWhenUnhandled:
                              defaults.playSoundOnInviteRequest_onlyWhenUnhandled,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="invite-req-sound-unhandled"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.soundsTab.options.playSoundOnInviteRequest.onlyWhenUnhandled.title"
                    )}
                    checked={cfg().playSoundOnInviteRequest_onlyWhenUnhandled}
                    onChange={(e) =>
                      update({ playSoundOnInviteRequest_onlyWhenUnhandled: e.checked })
                    }
                  />
                </SettingRow>
              </SettingRowGroup>
            </If>

            <Divider />

            <SoundConfigControl
              title={t("invite-and-invite-requests.soundsTab.options.playSoundOnInvite.title")}
              description={t(
                "invite-and-invite-requests.soundsTab.options.playSoundOnInvite.description"
              )}
              config={cfg().playSoundOnInvite}
              toggleable
              onResetDefault={
                soundModified(cfg().playSoundOnInvite, defaults.playSoundOnInvite)
                  ? () => update({ playSoundOnInvite: deepClone(defaults.playSoundOnInvite) })
                  : undefined
              }
              testIDPrefix="invite-sound"
              onChange={(next) => update({ playSoundOnInvite: next })}
            />

            <If when={cfg().playSoundOnInvite.enabled}>
              <SettingRowGroup>
                <SettingRow
                  compact
                  title={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInvite.onlyWhenAsleep.title"
                  )}
                  description={t(
                    "invite-and-invite-requests.soundsTab.options.playSoundOnInvite.onlyWhenAsleep.description"
                  )}
                  onResetDefault={
                    cfg().playSoundOnInvite_onlyWhenAsleep !==
                    defaults.playSoundOnInvite_onlyWhenAsleep
                      ? () =>
                          update({
                            playSoundOnInvite_onlyWhenAsleep:
                              defaults.playSoundOnInvite_onlyWhenAsleep,
                          })
                      : undefined
                  }
                >
                  <Switch
                    testID="invite-sound-asleep"
                    accessibilityLabel={t(
                      "invite-and-invite-requests.soundsTab.options.playSoundOnInvite.onlyWhenAsleep.title"
                    )}
                    checked={cfg().playSoundOnInvite_onlyWhenAsleep}
                    onChange={(e) => update({ playSoundOnInvite_onlyWhenAsleep: e.checked })}
                  />
                </SettingRow>
              </SettingRowGroup>
            </If>
          </SettingList>
        </View>
      </If>
    </Pane>
  );
}
