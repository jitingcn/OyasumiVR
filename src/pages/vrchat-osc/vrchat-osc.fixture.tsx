import { mount, signal, View } from "nsh";
import { UserStatus } from "../../models";
import {
  initAppSettings,
  initAutomationConfigs,
  initEventLog,
  resetAllServicesForTest,
  seedStoreForTest,
  setTestCommandHandler,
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

function VrchatOscHarness() {
  seedVrchatOscHarness();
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
