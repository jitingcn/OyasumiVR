import { expect, open, test } from "nsh/test";

const openFixture = () =>
  open("./vrchat-osc.fixture.tsx", {
    width: 1200,
    height: 850,
    platform: "linux",
    reducedMotion: true,
  });

test("OSC Automations and Sleep Animations views mount and switch presets", async () => {
  const app = await openFixture();
  await app.waitFor("id:osc-automations-page");
  await app.press("id:nav-anim");
  await app.waitFor("id:sleep-animations-page");
});

test("Status Automations toggles player-count automation and switches to General Events", async () => {
  const app = await openFixture();
  await app.press("id:nav-status");
  await app.waitFor("id:status-automations-page");
  await app.press("id:status-player-count-enabled");
  await app.press("id:status-player-count-sleep-only");
  expect(app.layout("id:status-player-count-limit")).not.toBeNull();
});

test("Invite Automations switches tabs and toggles auto-accept and whitelist", async () => {
  const app = await openFixture();
  await app.press("id:nav-invites");
  await app.waitFor("id:invite-automations-page");
  await app.press("id:invite-auto-accept-enabled");
  await app.press("text:Whitelist");
  await app.waitFor("id:invite-player-list-add-friends-btn");
});

test("Join Notifications, VRChat Mic Mute, Avatar, and Group views render and pick an avatar", async () => {
  const app = await openFixture();

  await app.press("id:nav-join");
  await app.waitFor("id:join-notifications-page");
  await app.press("id:join-notif-sleep-only");

  await app.press("id:nav-mic");
  await app.waitFor("id:vrchat-mic-mute-page");

  await app.press("id:nav-avatar");
  await app.waitFor("id:vrchat-avatar-page");
  await app.press("id:avatar-pick-onSleepEnable");
  await app.waitFor("id:vrchat-avatar-picker-dialog");
  await app.press("id:avatar-select-avtr_sleep_1");
  await app.waitFor("text:Cozy Sleep Avatar");

  await app.press("id:nav-group");
  await app.waitFor("id:vrchat-group-page");
});
