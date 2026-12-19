import { expect, test } from "nsh/test";
import { VRCHAT_API_SETTINGS_DEFAULT } from "../../../models/vrchat-api-settings";
import { setSecretProtector } from "../../../utils/secrets";
import {
  closeAllModals,
  emitTestCoreEvent,
  getStoreKey,
  isModalOpen,
  resetBridgeForTest,
  resetStoreCacheForTest,
  seedStoreForTest,
  setTestCommandHandler,
} from "../../foundation";
import { initVrchatLogService, resetVrchatLogForTest } from "../vrchat-log";
import {
  cancelVrchatLogin,
  deleteNotification,
  deleteProfile,
  getVrchatLoginPrefill,
  initVrchatAuth,
  initVrchatService,
  initVrchatSocket,
  listFriends,
  login,
  logout,
  resetVrchatAuthForTest,
  resetVrchatServiceForTest,
  resetVrchatSocketForTest,
  SETTINGS_KEY_VRCHAT_API,
  setVrchatWebSocketFactory,
  switchProfile,
  verify2FA,
  VRCHAT_API_STALE_REQUEST,
  vrchat2faRequired,
  vrchatActiveProfile,
  vrchatFriends,
  vrchatProfiles,
  vrchatSessionExpired,
  vrchatUser,
  vrchatWorld,
  type NativeHttpRequest,
  type NativeHttpResponse,
} from "./index";

function reset() {
  resetVrchatSocketForTest();
  resetVrchatServiceForTest();
  resetVrchatLogForTest();
  resetVrchatAuthForTest();
  resetBridgeForTest();
  resetStoreCacheForTest();
  closeAllModals();
}

function setup() {
  reset();
  seedStoreForTest("settings", {});
  setSecretProtector({
    async protect(plain) { return btoa(plain); },
    async unprotect(stored) { return atob(stored); },
  });
}

function stored() {
  return getStoreKey("settings", SETTINGS_KEY_VRCHAT_API, VRCHAT_API_SETTINGS_DEFAULT);
}

function response(body: unknown, cookie?: string, status = 200): NativeHttpResponse {
  return { status, body: JSON.stringify(body), headers: cookie ? [["Set-Cookie", cookie]] : [] };
}

function user(name: string) {
  return response({ id: `usr_${name}`, username: name, displayName: name }, `auth=session_${name}`);
}

function header(request: NativeHttpRequest, name: string) {
  return request.headers.find(([key]) => key === name)?.[1];
}

test("A failed, cancelled or unwritable second login keeps the first protected account active", async () => {
  setup();
  let reply = user("alice");
  let rejectWrite = false;
  let writes = 0;
  setTestCommandHandler((command) => {
    if (command === "http_request") return reply;
    if (command === "write_store_json") {
      writes++;
      if (rejectWrite) throw new Error("disk full");
    }
    return null;
  });
  await initVrchatAuth();
  await login("alice", "first-password", true);
  const before = stored();
  expect(before.profiles[0].protectedSecret).not.toBeNull();
  expect(JSON.stringify(before).includes("first-password")).toBe(false);
  expect(JSON.stringify(before).includes("session_alice")).toBe(false);
  expect(vrchatProfiles()[0].rememberedCredentials).toBeNull();
  reply = response({ error: { message: "Invalid Username/Email or Password" } }, undefined, 401);
  expect((await login("alice", "wrong", false)).status).toBe("ERROR");
  reply = response({ requiresTwoFactorAuth: ["emailOtp"] }, "auth=pending");
  await login("bob", "second-password", true);
  expect(vrchat2faRequired()).toBe("emailotp");
  expect(vrchatUser()?.id).toBe("usr_alice");
  expect(writes).toBe(1);
  cancelVrchatLogin();
  expect((await verify2FA("123456")).status).toBe("ERROR");
  reply = user("bob");
  rejectWrite = true;
  const failed = await login("bob", "second-password", true).then(() => false, () => true);
  expect(failed).toBe(true);
  expect(stored()).toEqual(before);
  expect(vrchatUser()?.id).toBe("usr_alice");
  expect(getVrchatLoginPrefill()?.password).toBe("first-password");
  reset();
});

test("Expired cookies use remembered credentials and commit only after the email challenge succeeds", async () => {
  setup();
  const calls: NativeHttpRequest[] = [];
  const replies = [
    user("alice"),
    response({ error: { message: "Missing Credentials" } }, undefined, 401),
    response({ requiresTwoFactorAuth: ["emailOtp"] }, "auth=challenge"),
    response({ verified: false }),
    response({ verified: true }, "twoFactorAuth=verified"),
    user("alice"),
  ];
  setTestCommandHandler((cmd, args) => {
    if (cmd !== "http_request") return null;
    calls.push(args as unknown as NativeHttpRequest);
    return replies.shift();
  });
  await login("alice", "password", true);
  const before = stored();
  resetVrchatAuthForTest();
  await initVrchatAuth();
  expect(header(calls[1], "Cookie")).toBe("auth=session_alice");
  expect(header(calls[2], "Authorization")?.startsWith("Basic ")).toBe(true);
  expect(header(calls[2], "Cookie")).toBe(undefined);
  expect(isModalOpen("vrchatLogin")).toBe(true);
  expect(getVrchatLoginPrefill()?.username).toBe("alice");
  expect(await verify2FA("123456")).toEqual({ status: "ERROR", error: "INVALID_CODE" });
  expect(stored()).toEqual(before);
  expect(vrchatUser()).toBeNull();
  expect((await verify2FA("654321")).status).toBe("LOGGED_IN");
  expect(calls[4].url.endsWith("/emailotp/verify")).toBe(true);
  expect(header(calls[4], "Cookie")).toBe("auth=challenge");
  expect(header(calls[5], "Cookie")).toBe("auth=challenge; twoFactorAuth=verified");
  expect(vrchatActiveProfile()?.id).toBe(before.activeProfileId);
  reset();
});

test("Temporary failures do not submit passwords, and disconnect retains the session until forget", async () => {
  setup();
  let reply = user("alice");
  const requests: string[] = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd !== "http_request") return null;
    requests.push(String(args?.url));
    return reply;
  });
  await login("alice", "password", true);
  const id = vrchatActiveProfile()!.id;
  resetVrchatAuthForTest();
  reply = response({}, undefined, 503);
  await initVrchatAuth();
  expect(requests.length).toBe(2);
  expect(vrchatSessionExpired()).toBe(false);
  expect(isModalOpen("vrchatLogin")).toBe(false);
  reply = user("alice");
  await switchProfile(id);
  await logout();
  expect(stored().activeProfileId).toBeNull();
  expect(stored().profiles[0].id).toBe(id);
  expect(requests.some((url) => url.endsWith("/logout"))).toBe(false);
  reply = user("bob");
  expect(await switchProfile(id)).toEqual({ status: "ERROR", error: "PROFILE_MISMATCH" });
  expect(vrchatUser()).toBeNull();
  await deleteProfile(id);
  expect(requests[requests.length - 1].endsWith("/logout")).toBe(true);
  expect(stored().profiles).toEqual([]);
  reset();
});

test("Switching accounts discards the old socket, pending API work and shared friends result", async () => {
  setup();
  let name = "alice";
  let resolveFriends!: (value: NativeHttpResponse) => void;
  let friendCalls = 0;
  let notificationDeleted = false;
  const pending = new Promise<NativeHttpResponse>((resolve) => { resolveFriends = resolve; });
  const sockets: Array<{ closed: boolean; message?: (data: string) => void }> = [];
  setVrchatWebSocketFactory(() => {
    const socket: { closed: boolean; message?: (data: string) => void } = { closed: false };
    sockets.push(socket);
    return {
      onOpen(handler) { handler(); },
      onMessage(handler) { socket.message = handler; },
      onError() {},
      onClose() {},
      close() { socket.closed = true; },
    };
  });
  setTestCommandHandler((cmd, args) => {
    if (cmd !== "http_request") return null;
    const url = String(args?.url);
    if (url.endsWith("/auth")) return response({ ok: true, token: name });
    if (url.endsWith("/hide")) notificationDeleted = true;
    if (url.includes("/friends?")) {
      friendCalls++;
      if (name === "alice") return pending;
      return response([{ id: "usr_bob_friend", displayName: "Friend" }]);
    }
    return user(name);
  });
  initVrchatSocket();
  await login(name, "password");
  const stale = listFriends().catch((error) => error);
  const queued = deleteNotification("old").catch((error) => error);
  name = "bob";
  await login(name, "password");
  expect(sockets[0].closed).toBe(true);
  sockets[0].message?.(JSON.stringify({ type: "user-update", content: { user: { displayName: "old" } } }));
  expect(vrchatUser()?.displayName).toBe("bob");
  const [first, second] = await Promise.all([listFriends(), listFriends(true)]);
  expect(first[0].id).toBe("usr_bob_friend");
  expect(second).toEqual(first);
  expect(friendCalls).toBe(3);
  resolveFriends(response([{ id: "usr_alice_friend" }]));
  expect(await stale).toBe(VRCHAT_API_STALE_REQUEST);
  expect(await queued).toBe(VRCHAT_API_STALE_REQUEST);
  expect(notificationDeleted).toBe(false);
  expect(vrchatFriends()).toEqual(first);
  reset();
});

test("The log watcher starts once and the world receives the initial events during startup", async () => {
  setup();
  let starts = 0;
  setTestCommandHandler((cmd) => {
    if (cmd === "init_vrc_log_watcher") {
      starts++;
      emitTestCoreEvent("vrc-log-event", {
        time: Date.now(), event: "OnPlayerJoined", data: "Alice", initialLoad: true,
      });
    }
    return null;
  });
  await initVrchatService();
  await initVrchatLogService();
  expect(starts).toBe(1);
  expect(vrchatWorld().players[0].displayName).toBe("Alice");
  reset();
});
