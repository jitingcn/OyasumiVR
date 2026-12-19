import { expect, open, test } from "nsh/test";

const openFixture = () =>
  open("./vrchat-osc.fixture.tsx", {
    width: 1200,
    height: 850,
    platform: "linux",
    reducedMotion: true,
  });

test("OscAutomationsPage supports Simple/Script editor modes, visual command editing, removal, and clearing", async () => {
  const app = await openFixture();
  await app.waitFor("id:osc-automations-page");
  expect(app.layout("id:osc-general-enabled-switch")).toBeNull();
  await app.waitFor("text:oscEnableCount:0");

  // Add an OSC command in Simple mode.
  await app.clear("id:osc-sleep-enable-quick-address");
  await app.type("id:osc-sleep-enable-quick-address", "/avatar/parameters/Sleeping");
  await app.press("id:osc-sleep-enable-quick-add-btn");
  await app.waitFor("text:oscEnableCount:1");
  await app.waitFor("text:oscGeneralEnabled:true");
  await app.waitFor("id:osc-sleep-enable-cmd-0");

  // Add a Sleep command.
  await app.press("id:osc-sleep-enable-quick-sleep-btn");
  await app.waitFor("text:oscEnableCount:2");
  await app.waitFor("id:osc-sleep-enable-cmd-1");

  // Edit command 0 address visually in Simple mode.
  await app.clear("id:osc-sleep-enable-cmd-0-address");
  await app.type("id:osc-sleep-enable-cmd-0-address", "/avatar/parameters/Asleep");

  // Toggle to Script (Code) mode and verify serialized code reflects visual edits.
  await app.press("id:osc-sleep-enable-mode-toggle >> text:Script");
  await app.waitFor("id:osc-sleep-enable-editor");
  expect(app.value("id:osc-sleep-enable-editor")).toContain("/avatar/parameters/Asleep");
  expect(app.value("id:osc-sleep-enable-editor")).toContain("sleep 500ms");

  // Switch back to Simple mode, remove action 1, then Clear all.
  await app.press("id:osc-sleep-enable-mode-toggle >> text:Simple");
  await app.waitFor("id:osc-sleep-enable-remove-cmd-1");
  await app.press("id:osc-sleep-enable-remove-cmd-1");
  await app.waitFor("text:oscEnableCount:1");

  await app.press("id:osc-sleep-enable-clear-btn");
  await app.waitFor("text:oscEnableCount:0");
});

test("SleepAnimationsPage selects presets, opens multi-link info dialog, and enables manual pose controls", async () => {
  const app = await openFixture();
  await app.press("id:nav-anim");
  await app.waitFor("id:sleep-animations-page");
  await app.waitFor("text:Preset");
  await app.waitFor("id:sleep-anim-positions-scripts-section");
  await app.waitFor("id:sleep-anim-footlock-scripts-section");

  // Manual pose buttons are disabled until a script exists for that pose.
  await expect(app.press("id:sleep-anim-pose-btn-BACK")).rejects.toMatchObject({
    code: "ERR_NSH_TEST_DISABLED",
  });

  // Select single-link GoGo Loco preset -> enables manual pose buttons and single-link openUrl button.
  await app.press("id:sleep-anim-preset-select");
  await app.waitFor("text:GoGo Loco (1.8.0+) — by franada");
  await app.press("text:GoGo Loco (1.8.0+) — by franada");
  await app.waitFor("text:sleepPreset:GOGO_LOCO_1_8_0");
  await app.waitFor("id:sleep-anim-preset-info-btn");
  await app.press("id:sleep-anim-preset-info-btn");
  expect(app.layout("id:sleep-anim-preset-links-dialog")).toBeNull();

  // Trigger manual pose now that preset scripts are populated.
  await app.press("id:sleep-anim-pose-btn-BACK");
  await app.waitFor("text:sleepPose:SIDE_BACK");

  // Expand Back Side script slot and verify preset commands render in Simple mode.
  await app.press("id:sleep-anim-positions-accordion >> text:Back Side");
  await app.waitFor("id:sleep-anim-script-SIDE_BACK-cmd-0");

  // Switch to multi-link preset -> info button opens links dialog.
  await app.press("id:sleep-anim-preset-select");
  await app.waitFor("text:ごろ寝システム(EX) (2.2 - 3.0.2) — by みんみんみーん");
  await app.press("text:ごろ寝システム(EX) (2.2 - 3.0.2) — by みんみんみーん");
  await app.waitFor("text:sleepPreset:MMM_SLEEP_SYSTEM_2_2");
  await app.waitFor("id:sleep-anim-preset-notes");

  await app.press("id:sleep-anim-preset-info-btn");
  await app.waitFor("id:sleep-anim-preset-links-dialog");
  await app.waitFor("id:sleep-anim-preset-link-0");
  await app.waitFor("id:sleep-anim-preset-link-1");
  await app.press("id:sleep-anim-preset-links-close-btn");
  await app.waitFor("id:sleep-anim-preset-links-dialog", { state: "gone" });
});

test("StatusAutomationsPage toggles General Events, opens FAQ dialog, and configures Player Limit tab", async () => {
  const app = await openFixture();
  await app.press("id:nav-status");
  await app.waitFor("id:status-automations-page");
  await app.waitFor("id:status-general-events-section");

  await app.press("id:status-sleep-enable-switch");
  await app.press("id:status-general-behaviour-warning-more-info");
  await app.waitFor("id:status-faq-dialog");
  await app.press("id:status-faq-ok-btn");
  await app.waitFor("id:status-faq-dialog", { state: "gone" });

  await app.press("id:status-automations-tabs >> text:Player Limit");
  await app.waitFor("id:status-player-count-card");
  await app.press("id:status-player-count-sleep-only");
  await app.press("id:status-player-count-enabled");
  await app.waitFor("text:statusLimitEnabled:true");
  await app.waitFor("id:status-player-limit-disable-to-edit");
  expect(app.layout("id:status-player-count-limit")).not.toBeNull();
});

test("InviteAutomationsPage switches tabs and toggles auto-accept, whitelist, and decline invites", async () => {
  const app = await openFixture();
  await app.press("id:nav-invites");
  await app.waitFor("id:invite-automations-page");
  await app.press("id:invite-auto-accept-enabled");
  await app.press("text:Whitelist");
  await app.waitFor("text:inviteMode:WHITELIST");
  await app.waitFor("id:invite-player-list-add-friends-btn");

  await app.press("id:invite-automations-tabs >> text:Invites");
  await app.waitFor("id:invites-tab-card");
  await app.press("id:decline-invites-while-asleep");
  await app.waitFor("id:decline-invite-msg-input");

  await app.press("id:invite-automations-tabs >> text:Sounds");
  await app.waitFor("id:invite-sounds-tab");
});

test("Join Notifications, VRChat Mic Mute, Avatar, and Group views render and update settings", async () => {
  const app = await openFixture();

  await app.press("id:nav-join");
  await app.waitFor("id:join-notifications-page");
  await app.press("id:join-notif-sleep-only");

  await app.press("id:nav-mic");
  await app.waitFor("id:vrchat-mic-mute-page");
  await app.press("id:vrc-mic-sleep-enable");
  await app.waitFor("text:Mute");
  await app.press("text:Mute");
  await app.waitFor("text:micMuteEnable:MUTE");

  await app.press("id:nav-avatar");
  await app.waitFor("id:vrchat-avatar-page");
  await app.press("id:avatar-pick-onSleepEnable");
  await app.waitFor("id:vrchat-avatar-picker-dialog");
  await app.press("id:avatar-select-avtr_sleep_1");
  await app.waitFor("text:Cozy Sleep Avatar");

  await app.press("id:nav-group");
  await app.waitFor("id:vrchat-group-page");
  await app.press("id:vrc-group-sleep-enable");
  await app.waitFor("text:Sleep Club");
  await app.press("text:Sleep Club");
  await app.waitFor("text:groupEnable:grp_sleep_club");
});
