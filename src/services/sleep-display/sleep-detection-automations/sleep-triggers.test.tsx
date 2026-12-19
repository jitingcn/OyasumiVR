import { afterEach, beforeEach, expect, test } from "nsh/test";
import { sleep } from "../../../utils/promise-utils";
import {
  emitTestCoreEvent,
  enableSleepMode,
  initCore,
  lastSleepModeTransition,
  resetAutomationConfigs,
  resetBridgeForTest,
  resetEventLogForTest,
  resetSleepModeForTest,
  resetStoreCacheForTest,
  setTestCommandHandler,
  sleepMode,
  sleepModeEnabledAt,
  sleepPreparationAvailable,
  sleepPreparationCount,
  triggerSleepPreparation,
  updateAutomationConfig,
} from "../../foundation";
import { injectHeartRateSampleForTest, resetPulsoidForTest } from "../../social-integrations/pulsoid";
import {
  initVrchatAuth,
  initVrchatService,
  login,
  resetVrchatAuthForTest,
  resetVrchatServiceForTest,
  resetVrchatSocketForTest,
  vrchatFriends,
  vrchatProcessActive,
  vrchatUser,
  vrchatWorld,
} from "../../social-integrations/vrchat-api";
import { initVrchatLogService, resetVrchatLogForTest } from "../../social-integrations/vrchat-log";
import { evaluatePlayerCountStatusNow } from "../../social-integrations/status-automations/status-change-for-player-count";
import { initSleepPreparationService } from "../sleep-preparation";
import { initSleepModeDisableAfterTimeAutomation } from "./sleep-mode-disable-after-time";
import { initSleepModeDisableOnPlayerJoinOrLeaveAutomation } from "./sleep-mode-disable-on-player-join-or-leave";
import { initSleepModeEnableOnHeartRateCalmPeriodAutomation } from "./sleep-mode-enable-on-heart-rate-calm-period";

let stop: (() => void) | undefined;

beforeEach(() => {
  setTestCommandHandler(() => null);
});

afterEach(() => {
  stop?.();
  stop = undefined;
  resetPulsoidForTest();
  resetVrchatServiceForTest();
  resetVrchatLogForTest();
  resetVrchatSocketForTest();
  resetVrchatAuthForTest();
  resetSleepModeForTest();
  resetAutomationConfigs();
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

test("repeated Pulsoid readings at the same BPM count toward a calm period", () => {
  updateAutomationConfig("SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD", {
    enabled: true,
    heartRateThreshold: 60,
    periodDuration: 30_000,
  });
  stop = initSleepModeEnableOnHeartRateCalmPeriodAutomation();
  const start = Date.now() - 30_000;
  injectHeartRateSampleForTest(55, start);
  injectHeartRateSampleForTest(55, start + 15_000);
  expect(sleepMode()).toBe(false);
  injectHeartRateSampleForTest(55, start + 30_000);
  expect(sleepMode()).toBe(true);
});

function log(event: string, data = "", initialLoad = false): void {
  emitTestCoreEvent("vrc-log-event", { time: Date.now(), event, data, initialLoad });
}

async function startPlayers(): Promise<void> {
  stop = initSleepModeDisableOnPlayerJoinOrLeaveAutomation(0);
  await initVrchatService();
  vrchatUser.set({ id: "usr_me", displayName: "Me", status: "active", statusDescription: "" });
  emitTestCoreEvent("vrchat-process-active-event", true);
  enableSleepMode();
}

test("only live friend joins in the loaded VRChat world can wake the user", async () => {
  await startPlayers();
  updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
    enabled: true,
    joinMode: "EVERYONE",
  });
  log("OnPlayerJoined", "Me (usr_me)", true);
  log("OnPlayerJoined", "Already Here (usr_old)", true);
  expect(sleepMode()).toBe(true);
  log("InitialLoadComplete");
  log("OnLocationChange", "wrld_sleep:1");
  log("OnPlayerJoined", "Early (usr_early)");
  log("OnPlayerJoined", "Me (usr_me)");
  log("OnPlayerJoined", "Renamed (usr_me)");
  emitTestCoreEvent("vrchat-process-active-event", false);
  log("OnPlayerJoined", "Offline (usr_offline)");
  emitTestCoreEvent("vrchat-process-active-event", true);
  updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", { joinMode: "FRIEND" });
  vrchatFriends.set([{ id: "usr_alice", displayName: "Alice VR", status: "active" }]);
  log("OnPlayerJoined", "Bob (usr_bob)");
  expect(sleepMode()).toBe(true);
  log("OnPlayerJoined", "Alice VR (usr_alice)");
  expect(sleepMode()).toBe(false);
  expect(lastSleepModeTransition()?.reason).toMatchObject({ event: "join", displayName: "Alice VR" });
});

test("whitelist joins and last-player departures use the world before and after each event", async () => {
  await startPlayers();
  updateAutomationConfig("SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE", {
    enabled: true,
    joinMode: "WHITELIST",
    leaveMode: "EVERYONE",
    playerIds: ["usr_alice"],
    onlyWhenPreviouslyAlone: true,
    onlyWhenLeftAlone: true,
  });
  log("OnPlayerJoined", "Me (usr_me)", true);
  log("OnPlayerJoined", "Bob (usr_bob)", true);
  log("InitialLoadComplete");
  log("OnPlayerJoined", "Alice (usr_alice)");
  await sleep(10);
  expect(sleepMode()).toBe(true);
  log("OnPlayerLeft", "Alice (usr_alice)");
  await sleep(10);
  expect(sleepMode()).toBe(true);
  log("OnPlayerLeft", "Bob (usr_bob)");
  await sleep(10);
  expect(sleepMode()).toBe(false);
  expect(lastSleepModeTransition()?.reason).toMatchObject({ event: "leave", displayName: "Bob" });
  enableSleepMode();
  log("OnPlayerJoined", "Stranger (usr_stranger)");
  await sleep(10);
  expect(sleepMode()).toBe(true);
  log("OnPlayerJoined", "Alice (usr_alice)");
  await sleep(10);
  expect(sleepMode()).toBe(false);
});

test("player count status waits for a loaded world and the end of log replay", async () => {
  setTestCommandHandler((command, args) => {
    if (command === "protect_secret") return "protected";
    if (command !== "http_request") return null;
    if (args?.method === "PUT") return { status: 200, headers: [], body: "{}" };
    return {
      status: 200,
      headers: [["set-cookie", "auth=authcookie_test_123; Path=/"]],
      body: JSON.stringify({
        id: "usr_me",
        username: "sleeper",
        displayName: "Me",
        status: "active",
        statusDescription: "",
      }),
    };
  });
  await initCore();
  await initVrchatAuth();
  await login("sleeper", "test", false);
  await initVrchatLogService();
  vrchatProcessActive.set(true);
  updateAutomationConfig("CHANGE_STATUS_BASED_ON_PLAYER_COUNT", { enabled: true });
  log("OnPlayerJoined", "Me (usr_me)", true);
  vrchatWorld.set({ loaded: true, players: [{ displayName: "Me", userId: "usr_me" }] });
  expect(await evaluatePlayerCountStatusNow()).toBe(false);
  log("InitialLoadComplete");
  vrchatWorld.set({ loaded: false, players: [] });
  expect(await evaluatePlayerCountStatusNow()).toBe(false);
  vrchatWorld.set({ loaded: true, players: [{ displayName: "Me", userId: "usr_me" }] });
  expect(await evaluatePlayerCountStatusNow()).toBe(true);
  expect(vrchatUser()?.status).toBe("join me");
});

test("changing duration while asleep uses the original sleep start", async () => {
  stop = initSleepModeDisableAfterTimeAutomation();
  updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", { enabled: true });
  enableSleepMode();
  sleepModeEnabledAt.set(Date.now() - 90_000);
  await sleep(10);
  expect(sleepMode()).toBe(true);
  updateAutomationConfig("SLEEP_MODE_DISABLE_AFTER_TIME", { duration: "00:01" });
  await sleep(10);
  expect(sleepMode()).toBe(false);
  expect(lastSleepModeTransition()?.reason).toMatchObject({ automation: "SLEEP_MODE_DISABLE_AFTER_TIME" });
});

test("foundation and core preparation requests share availability and cooldown", () => {
  stop = initSleepPreparationService();
  expect(triggerSleepPreparation()).toBe(false);
  updateAutomationConfig("RUN_AUTOMATIONS", {
    enabled: true,
    onSleepPreparation: true,
    onSleepPreparationCommands: "echo ready",
  });
  expect(sleepPreparationAvailable()).toBe(true);
  emitTestCoreEvent("prepareForSleep", {});
  expect(triggerSleepPreparation()).toBe(false);
  expect(sleepPreparationCount()).toBe(1);
  updateAutomationConfig("RUN_AUTOMATIONS", { enabled: false });
  expect(sleepPreparationAvailable()).toBe(false);
});
