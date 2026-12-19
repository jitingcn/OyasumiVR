import { expect, test } from "nsh/test";
import { UserStatus, type VRChatNotification } from "../../models/vrchat";
import {
  eventLog,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  seedStoreForTest,
  setTestCommandHandler,
  sleepMode,
  updateAutomationConfig,
} from "../foundation";
import {
  clearVrchatCaches,
  handleVrchatInviteNotification,
  initVrchatAuth,
  inviteUser,
  login,
  resetSocialIntegrationsForTest,
  vrcLogInitialLoadComplete,
  vrchatProcessActive,
  vrchatWorld,
} from "./index";

const request: VRChatNotification = {
  id: "not_request",
  type: "requestInvite",
  senderUserId: "usr_friend",
  receiverUserId: "usr_me",
  message: "",
  created_at: "2026-01-01T00:00:00Z",
};
const room = {
  instanceId: "wrld_home:1",
  loaded: true,
  joinedAt: 10,
  players: [{ userId: "usr_me", displayName: "Me" }],
};

function reset(): void {
  resetSocialIntegrationsForTest();
  resetSleepModeForTest();
  resetAutomationConfigs();
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
}

async function setup(status: UserStatus, onRequest?: (url: string) => number) {
  reset();
  seedStoreForTest("settings", {});
  seedStoreForTest("event_log", {});
  const calls: string[] = [];
  setTestCommandHandler((command, args) => {
    if (command === "protect_secret" || command === "unprotect_secret") return args?.["secret"];
    if (command !== "http_request") return null;
    const url = String(args?.["url"]);
    if (url.endsWith("/auth/user")) {
      return {
        status: 200,
        headers: [["set-cookie", "auth=test_session; Path=/"]],
        body: JSON.stringify({ id: "usr_me", username: "me", displayName: "Me", status }),
      };
    }
    calls.push(url);
    return { status: onRequest?.(url) ?? 200, headers: [], body: "[]" };
  });
  await initVrchatAuth();
  expect((await login("me", "password", false)).status).toBe("LOGGED_IN");
  updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", {
    enabled: true,
    playerIds: [request.senderUserId],
    acceptInviteRequestMessage: "Welcome",
  });
  vrchatProcessActive.set(true);
  vrcLogInitialLoadComplete.set(true);
  vrchatWorld.set(room);
  return calls;
}

test("Join Me requires a fully loaded room containing the signed-in account", async () => {
  const calls = await setup(UserStatus.JoinMe);
  try {
    await handleVrchatInviteNotification({ ...request, receiverUserId: "usr_other" });
    vrcLogInitialLoadComplete.set(false);
    await handleVrchatInviteNotification(request);
    vrcLogInitialLoadComplete.set(true);
    vrchatWorld.set({ ...room, loaded: false });
    await handleVrchatInviteNotification(request);
    vrchatWorld.set({ ...room, players: [{ userId: "usr_other", displayName: "Me" }] });
    await handleVrchatInviteNotification(request);
    expect(calls.length).toBe(0);
    await inviteUser("usr_manual", { instanceId: "wrld_explicit:2" });
    expect(calls[0].endsWith("/invite/usr_manual")).toBe(true);
    vrchatWorld.set(room);
    await handleVrchatInviteNotification(request);
    expect(calls[1].endsWith("/invite/usr_friend")).toBe(true);
    expect(calls[2].endsWith("/notifications/not_request/hide")).toBe(true);
  } finally {
    reset();
  }
});

test("a room change during message lookup leaves the request unanswered", async () => {
  const calls = await setup(UserStatus.AskMe, (url) => {
    if (url.includes("/message/")) vrchatWorld.set({ ...room, instanceId: "wrld_new:2" });
    return 200;
  });
  try {
    await handleVrchatInviteNotification(request);
    expect(calls.length).toBe(1);
    expect(calls[0].endsWith("/message/usr_me/message")).toBe(true);
    expect(eventLog().logs.some((entry) => entry.type === "acceptedInviteRequest")).toBe(false);
  } finally {
    reset();
  }
});

test("queued Join Me requests expire when the user leaves and rejoins the same room", async () => {
  const calls = await setup(UserStatus.JoinMe);
  try {
    const first = inviteUser("usr_manual", { instanceId: "wrld_explicit:2" });
    const pending = handleVrchatInviteNotification(request);
    vrchatWorld.set({ ...room, joinedAt: 20 });
    await Promise.all([first, pending]);
    expect(calls.length).toBe(1);
    expect(calls[0].endsWith("/invite/usr_manual")).toBe(true);
  } finally {
    reset();
  }
});

test("cancelled auto-declines stay silent while failures and completed declines are logged", async () => {
  let cancel = true;
  let status = 200;
  const calls = await setup(UserStatus.AskMe, (url) => {
    if (!url.endsWith("/invite/not_request/response")) return 200;
    if (cancel) clearVrchatCaches();
    return status;
  });
  try {
    sleepMode.set(true);
    updateAutomationConfig("AUTO_ACCEPT_INVITE_REQUESTS", {
      declineInvitesWhileAsleep: true,
      declineInviteMessage: "Sleeping",
    });
    const invite = { ...request, type: "invite" };
    await handleVrchatInviteNotification(invite);
    expect(calls.some((url) => url.endsWith("/response"))).toBe(true);
    expect(eventLog().logs.some((entry) => entry.type === "declinedInvite")).toBe(false);
    cancel = false;
    status = 429;
    await handleVrchatInviteNotification(invite);
    expect(eventLog().logs[0]).toMatchObject({ type: "declinedInvite", failure: "VRCHAT_RATE_LIMITED" });
    status = 200;
    await handleVrchatInviteNotification(invite);
    const latest = eventLog().logs[0];
    expect(latest.type === "declinedInvite" && !latest.failure).toBe(true);
    expect(calls[calls.length - 1].endsWith("/notifications/not_request/hide")).toBe(true);
  } finally {
    reset();
  }
});
