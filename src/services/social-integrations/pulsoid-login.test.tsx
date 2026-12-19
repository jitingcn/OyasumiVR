import { afterEach, expect, test } from "nsh/test";
import { protectSecret, setSecretProtector } from "../../utils/secrets";
import {
  dismissAllToasts,
  dispatchDeepLink,
  getStoreKey,
  resetBridgeForTest,
  resetDeepLinkForTest,
  resetStoreCacheForTest,
  seedStoreForTest,
  setTestCommandHandler,
} from "../foundation";
import {
  connectPulsoid,
  disconnectPulsoid,
  getPulsoidLoginUrl,
  handlePulsoidDeepLink,
  initPulsoidService,
  PULSOID_REDIRECT_URI,
  pulsoidConnected,
  pulsoidLoggedIn,
  pulsoidUsername,
  resetPulsoidForTest,
  setPulsoidWebSocketFactory,
  SETTINGS_KEY_PULSOID_API,
} from "./pulsoid";

const profile = { status: 200, body: JSON.stringify({ username: "sleeper" }) };
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function trackSockets() {
  const sockets: { drop: () => void; closed: boolean }[] = [];
  setPulsoidWebSocketFactory(() => {
    const socket = { drop: () => {}, closed: false };
    sockets.push(socket);
    return {
      onOpen(handler) { handler(); },
      onMessage() {},
      onError() {},
      onClose(handler) { socket.drop = () => handler(1006, ""); },
      close() { socket.closed = true; },
    };
  });
  return sockets;
}

async function redirect() {
  const url = new URL(await getPulsoidLoginUrl());
  return `${PULSOID_REDIRECT_URI}#state=${url.searchParams.get("state")}&access_token=token&expires_in=3600`;
}

afterEach(() => {
  resetPulsoidForTest();
  resetDeepLinkForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
  dismissAllToasts();
});

test("a browser callback queued before startup restores the pending sign-in once", async () => {
  setTestCommandHandler((cmd) => cmd === "http_request" ? profile : null);
  const callback = await redirect();
  resetPulsoidForTest();
  const sockets = trackSockets();
  dispatchDeepLink(callback);
  await initPulsoidService();
  await delay(0);
  expect(pulsoidUsername()).toBe("sleeper");
  expect(sockets.length).toBe(1);
  await disconnectPulsoid();
  expect(await handlePulsoidDeepLink(callback)).toBe(false);
  expect(pulsoidLoggedIn()).toBe(false);
});

test("unknown, missing and malformed OAuth state or lifetime cannot authorize a connection", async () => {
  let requests = 0;
  setTestCommandHandler((cmd) => {
    if (cmd === "http_request") requests++;
    return profile;
  });
  const sockets = trackSockets();
  const unsolicited = `${PULSOID_REDIRECT_URI}#access_token=token&expires_in=60`;
  expect(await handlePulsoidDeepLink(unsolicited)).toBe(false);
  const callback = await redirect();
  expect(await handlePulsoidDeepLink(unsolicited + "&state=other")).toBe(false);
  expect(await handlePulsoidDeepLink(callback + "&state=other")).toBe(false);
  expect(await handlePulsoidDeepLink(callback + "junk")).toBe(false);
  expect(await handlePulsoidDeepLink(callback)).toBe(false);
  expect(await handlePulsoidDeepLink((await redirect()).replace("&expires_in=3600", ""))).toBe(false);
  expect(requests).toBe(0);
  expect(sockets.length).toBe(0);
});

test("a delayed browser response cannot replace an existing account at startup", async () => {
  setTestCommandHandler((cmd) => cmd === "http_request" ? profile : null);
  const callback = await redirect();
  resetPulsoidForTest();
  trackSockets();
  const existing = { version: 2, username: "existing", accessToken: await protectSecret("active") };
  seedStoreForTest("settings", { [SETTINGS_KEY_PULSOID_API]: existing });
  dispatchDeepLink(callback);
  await initPulsoidService();
  await delay(0);
  expect(pulsoidUsername()).toBe("existing");
  expect(getStoreKey("settings", SETTINGS_KEY_PULSOID_API, null)).toEqual(existing);
});

test("invalid profiles and protection or disk errors leave the saved token and sockets untouched", async () => {
  const existing = { version: 2, accessToken: "previous" };
  seedStoreForTest("settings", { [SETTINGS_KEY_PULSOID_API]: existing });
  const sockets = trackSockets();
  let response = { status: 401, body: "{}" };
  let writes = 0;
  setTestCommandHandler((cmd) => {
    if (cmd === "http_request") return response;
    if (cmd === "write_store_json") {
      writes++;
      throw new Error("disk full");
    }
    return null;
  });
  await expect(connectPulsoid("invalid")).rejects.toThrow();
  response = { status: 200, body: "{}" };
  await expect(connectPulsoid("missing-profile")).rejects.toThrow();
  response = profile;
  setSecretProtector({
    async protect() { throw new Error("locked"); },
    async unprotect() { return null; },
  });
  await expect(connectPulsoid("valid")).rejects.toThrow();
  expect(writes).toBe(0);
  setSecretProtector(null);
  await expect(connectPulsoid("valid")).rejects.toThrow();
  expect(writes).toBe(1);
  expect(getStoreKey("settings", SETTINGS_KEY_PULSOID_API, null)).toEqual(existing);
  expect(pulsoidLoggedIn()).toBe(false);
  expect(sockets.length).toBe(0);
});

test("login waits for persistence and logout wins over an in-flight save", async () => {
  let release!: () => void;
  let writing!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { writing = resolve; });
  setTestCommandHandler(async (cmd) => {
    if (cmd === "http_request") return profile;
    if (cmd === "write_store_json") {
      writing();
      await blocked;
    }
    return null;
  });
  const sockets = trackSockets();
  const login = connectPulsoid("token");
  await started;
  expect(pulsoidLoggedIn()).toBe(false);
  const logout = disconnectPulsoid();
  release();
  await expect(login).rejects.toThrow();
  await logout;
  expect(getStoreKey("settings", SETTINGS_KEY_PULSOID_API, null)).toEqual({ version: 2 });
  expect(sockets.length).toBe(0);
});

test("one reconnect follows a dropped socket and logout cancels the next retry", async () => {
  setTestCommandHandler((cmd) => cmd === "http_request" ? profile : null);
  const sockets = trackSockets();
  await initPulsoidService({ reconnectIntervalMs: 5 });
  await connectPulsoid("token");
  expect(sockets.length).toBe(1);
  sockets[0].drop();
  await delay(20);
  expect(sockets.length).toBe(2);
  expect(pulsoidConnected()).toBe(true);
  sockets[1].drop();
  await disconnectPulsoid();
  await delay(20);
  expect(sockets.length).toBe(2);
  expect(pulsoidConnected()).toBe(false);
});

test("a live token expires without another incoming event and the socket stays closed", async () => {
  setTestCommandHandler(() => null);
  const sockets = trackSockets();
  const accessToken = await protectSecret("short-lived");
  seedStoreForTest("settings", {
    [SETTINGS_KEY_PULSOID_API]: { version: 2, accessToken, expiresAt: (Date.now() + 100) / 1000 },
  });
  await initPulsoidService({ reconnectIntervalMs: 5 });
  expect(pulsoidConnected()).toBe(true);
  await delay(130);
  expect(pulsoidLoggedIn()).toBe(false);
  expect(sockets[0].closed).toBe(true);
  expect(sockets.length).toBe(1);
  expect(getStoreKey("settings", SETTINGS_KEY_PULSOID_API, null)).toEqual({ version: 2 });
});
