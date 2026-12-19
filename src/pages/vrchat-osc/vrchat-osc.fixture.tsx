import { mount, signal, Text, View } from "nsh";
import { UserStatus } from "../../models";
import {
  automationConfigs,
  currentSleepingPose,
  initAppSettings,
  initAutomationConfigs,
  initEventLog,
  resetAllServicesForTest,
  seedStoreForTest,
  setTestCommandHandler,
  updateOscAvatarContext,
  vrchatProcessActive,
  vrchatAvatars,
  vrchatFriends,
  vrchatGroups,
  vrchatStatus,
  vrchatUser,
} from "../../services";
import { Button, ToastHost } from "../../ui";
import {
  InviteAutomationsPage,
  JoinNotificationsPage,
  OscAutomationsPage,
  SleepAnimationsPage,
  StatusAutomationsPage,
  VrchatAvatarAutomationsPage,
  VrchatGroupAutomationsPage,
  VrchatMicMuteAutomationsPage,
} from "./index";

type TabKey =
  | "osc"
  | "sleepAnimations"
  | "status"
  | "invites"
  | "join"
  | "micMute"
  | "avatar"
  | "group";

function seedVrchatOscHarness(): void {
  resetAllServicesForTest();
  setTestCommandHandler((cmd) => {
    if (cmd === "osc_valid_addr") return true;
    return null;
  });
  seedStoreForTest("settings", {});
  seedStoreForTest("event_log", {});
  initAppSettings();
  initAutomationConfigs();
  initEventLog();
  vrchatProcessActive.set(true);
  vrchatStatus.set("LOGGED_IN");
  vrchatUser.set({
    id: "usr_me",
    displayName: "Sleeper",
    status: UserStatus.Active,
    statusDescription: "",
    currentAvatar: "avtr_1",
  });
  vrchatFriends.set([
    {
      id: "usr_alice",
      displayName: "Alice",
      status: UserStatus.Active,
      statusDescription: "Chilling",
      location: "wrld_1:1",
    },
  ]);
  vrchatAvatars.set([
    {
      id: "avtr_sleep_1",
      name: "Cozy Sleep Avatar",
      imageUrl: "",
      thumbnailImageUrl: "",
      authorId: "usr_me",
      authorName: "Sleeper",
      releaseStatus: "private",
    },
  ]);
  vrchatGroups.set([
    {
      id: "gmem_1",
      groupId: "grp_sleep_club",
      name: "Sleep Club",
      shortCode: "SLP",
      discriminator: "0001",
      isRepresenting: false,
    },
  ]);
}

seedVrchatOscHarness();

function VrchatOscHarness() {
  const page = signal<TabKey>("osc");

  return (
    <View class="flex-1 bg-background" testID="vrchat-osc-harness">
      <View class="flex-row flex-wrap gap-1 border-b border-border bg-card p-2">
        <Button testID="nav-osc" size="sm" variant="ghost" label="OSC" onPress={() => page.set("osc")} />
        <Button testID="nav-anim" size="sm" variant="ghost" label="Animations" onPress={() => page.set("sleepAnimations")} />
        <Button testID="nav-status" size="sm" variant="ghost" label="Status" onPress={() => page.set("status")} />
        <Button testID="nav-invites" size="sm" variant="ghost" label="Invites" onPress={() => page.set("invites")} />
        <Button testID="nav-join" size="sm" variant="ghost" label="Join" onPress={() => page.set("join")} />
        <Button testID="nav-mic" size="sm" variant="ghost" label="Mic" onPress={() => page.set("micMute")} />
        <Button testID="nav-avatar" size="sm" variant="ghost" label="Avatar" onPress={() => page.set("avatar")} />
        <Button testID="nav-group" size="sm" variant="ghost" label="Group" onPress={() => page.set("group")} />
        <Button
          testID="load-osc-avatar"
          size="sm"
          label="Wear avatar"
          onPress={() => updateOscAvatarContext({
            type: "VRCHAT",
            id: "avtr_1",
            parameters: [
              { name: "Pose", address: "/avatar/parameters/Pose", type: "Int" },
              { name: "Blink", address: "/avatar/parameters/Blink", type: "Bool" },
            ],
          })}
        />
        <Button
          testID="stop-vrchat"
          size="sm"
          label="Offline"
          onPress={() => {
            updateOscAvatarContext(null);
            vrchatProcessActive.set(false);
          }}
        />
      </View>

      <View class="flex-row flex-wrap items-center gap-3 border-b border-border bg-surface-0 px-3 py-1">
        <Text testID="diag-osc-enable-count" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`oscEnableCount:${automationConfigs().OSC_GENERAL.onSleepModeEnable?.commands.length ?? 0}`}
        </Text>
        <Text testID="diag-osc-enabled" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`oscGeneralEnabled:${automationConfigs().OSC_GENERAL.enabled}`}
        </Text>
        <Text testID="diag-sleep-preset" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`sleepPreset:${automationConfigs().SLEEPING_ANIMATIONS.preset ?? "null"}`}
        </Text>
        <Text testID="diag-sleep-pose" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`sleepPose:${currentSleepingPose()}`}
        </Text>
        <Text testID="diag-status-limit-enabled" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`statusLimitEnabled:${automationConfigs().CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled}`}
        </Text>
        <Text testID="diag-invite-mode" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`inviteMode:${automationConfigs().AUTO_ACCEPT_INVITE_REQUESTS.listMode}`}
        </Text>
        <Text testID="diag-mic-enable" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`micMuteEnable:${automationConfigs().VRCHAT_MIC_MUTE_AUTOMATIONS.onSleepModeEnable}`}
        </Text>
        <Text testID="diag-group-enable" class="font-mono text-(length:--type-xs) text-muted-foreground">
          {`groupEnable:${automationConfigs().VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepModeEnable}`}
        </Text>
      </View>

      <View class="min-h-0 flex-1">
        <If when={page() === "osc"}>
          <OscAutomationsPage />
        </If>
        <If when={page() === "sleepAnimations"}>
          <SleepAnimationsPage />
        </If>
        <If when={page() === "status"}>
          <StatusAutomationsPage />
        </If>
        <If when={page() === "invites"}>
          <InviteAutomationsPage />
        </If>
        <If when={page() === "join"}>
          <JoinNotificationsPage />
        </If>
        <If when={page() === "micMute"}>
          <VrchatMicMuteAutomationsPage />
        </If>
        <If when={page() === "avatar"}>
          <VrchatAvatarAutomationsPage />
        </If>
        <If when={page() === "group"}>
          <VrchatGroupAutomationsPage />
        </If>
      </View>

      <ToastHost />
    </View>
  );
}

mount(VrchatOscHarness);
