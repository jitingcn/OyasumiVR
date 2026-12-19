import { expect, test } from "nsh/test";
import { parseOSCMessage } from "../../../models/osc-message";
import type { OVRDevice } from "../../../models/ovr-device";
import { sleep } from "../../../utils/promise-utils";
import {
  disableSleepMode, emitTestCoreEvent, enableSleepMode, eventLog, resetAppSettings,
  resetAutomationConfigs, resetBridgeForTest, resetEventLogForTest, resetSleepModeForTest,
  resetStoreCacheForTest, seedStoreForTest, setTestCommandHandler, sleepMode,
  updateAppSettings, updateAutomationConfig,
} from "../../foundation";
import { lighthouseDevices, resetLighthouseForTest } from "../../hardware-system/lighthouse";
import { applyOpenvrDeviceUpdate, resetOpenvrForTest } from "../../hardware-system/openvr";
import { initFbtAvatarReloadWorkaround, resetFbtAvatarReloadWorkaroundForTest } from "../fbt-avatar-reload-workaround";
import { initOscService, resetOscServiceForTest } from "../osc";
import {
  currentSleepingPose, resetSleepingAnimationsForTest, retriggerSleepingAnimations,
} from "../sleeping-animations-automation";
import { vrchatProcessActive } from "../vrchat-api";
import { handleIncomingOscControlMessage, initOscControlService, resetOscControlForTest } from "./osc-control";

function reset(): void {
  resetOscControlForTest();
  resetOscServiceForTest();
  resetFbtAvatarReloadWorkaroundForTest();
  resetSleepingAnimationsForTest();
  resetOpenvrForTest();
  resetLighthouseForTest();
  resetAppSettings();
  resetAutomationConfigs();
  resetSleepModeForTest();
  resetEventLogForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
  vrchatProcessActive.set(false);
}

function prepare(): void {
  reset();
  seedStoreForTest("settings", {});
  seedStoreForTest("event_log", {});
}

function tracker(index: number): OVRDevice {
  return {
    index, class: "GenericTracker", serialNumber: `tracker-${index}`, isConnected: true,
    canPowerOff: true, powerMethod: "Doorman", isTurningOff: false, role: "Invalid", battery: 90,
  };
}

test("OSC device commands select trackers and skip already powered lighthouses on wake", async () => {
  prepare();
  const requests: string[] = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "openvr_power_off_openhouse_device") requests.push(`off:${args?.deviceIndex}`);
    if (cmd === "lighthouse_set_device_power_state") {
      requests.push(`${args?.deviceId}:${args?.powerState}`);
      lighthouseDevices.set(lighthouseDevices().map((d) => d.id === args?.deviceId
        ? { ...d, powerState: args?.powerState as "on" | "standby" } : d));
    }
    return null;
  });
  const command = (value: string) => handleIncomingOscControlMessage(parseOSCMessage({
    address: "/avatar/parameters/OyasumiVR/Command", values: [{ kind: "int", value }],
  }));
  try {
    await initOscControlService();
    applyOpenvrDeviceUpdate(tracker(1));
    applyOpenvrDeviceUpdate({ ...tracker(2), class: "Controller" });
    applyOpenvrDeviceUpdate({ ...tracker(3), canPowerOff: false });
    await command("2");
    expect(requests.join(",")).toBe("off:1");
    expect(eventLog().logs.some((entry) => entry.type === "turnedOffOpenVRDevices" && entry.reason === "OSC_CONTROL")).toBe(true);
    lighthouseDevices.set([
      { id: "a", deviceName: "a", deviceType: "lighthouseV2", powerState: "on", v1Timeout: null },
      { id: "b", deviceName: "b", deviceType: "lighthouseV2", powerState: "sleep", v1Timeout: null },
    ]);
    updateAppSettings({ lighthousePowerOffState: "standby" });
    await command("6");
    await command("5");
    expect(requests.join(",")).toBe("off:1,b:on,a:standby,b:standby");
  } finally {
    reset();
  }
});

test("OSC resolves avatar aliases on discovery and switch without restarting on unrelated settings", async () => {
  prepare();
  let starts = 0;
  const whitelists: string[][] = [];
  const registered: string[] = [];
  const updates: string[] = [];
  const sent: string[] = [];
  let id = "avtr_a";
  setTestCommandHandler((cmd, args) => {
    if (cmd === "start_osc_server") {
      starts++;
      return ["127.0.0.1:9001", "127.0.0.1:9002"];
    }
    if (cmd === "get_vrchat_osc_address") return "127.0.0.1:9000";
    if (cmd === "set_osc_receive_address_whitelist") whitelists.push(args?.whitelist as string[]);
    if (cmd === "add_osc_method") {
      const method = args?.method;
      if (method && typeof method === "object" && "address" in method) {
        registered.push(String(method.address));
      }
    }
    if (cmd === "set_osc_method_value") updates.push(`${args?.address}:${args?.value}`);
    if (cmd === "osc_send_command") sent.push(`${args?.oscAddr}:${args?.values}`);
    if (cmd === "http_request") {
      const name = id === "avtr_a" ? "VF42_OyasumiVR/SleepMode" : "Pose$$Internal_7";
      const parameter = { FULL_PATH: `/avatar/parameters/${name}`, TYPE: "i", VALUE: [0] };
      const avatar = { CONTENTS: {
        change: { VALUE: [id] }, parameters: { CONTENTS: { group: { CONTENTS: { parameter } } } },
      } };
      return { status: 200, headers: [], body: JSON.stringify({ CONTENTS: { avatar } }) };
    }
    return null;
  });
  try {
    await initOscService();
    await initOscControlService();
    updateAppSettings({ lighthousePowerOffState: "standby" });
    await sleep(0);
    expect(starts).toBe(1);
    expect(whitelists.length).toBe(1);
    expect(registered).toContain("/OyasumiVR/SleepMode");
    expect(whitelists[0]).toContain("/Oyasumi/SleepMode");
    expect(whitelists[0]).toContain("/OyasumiVR/SleepMode");
    expect(whitelists[0].includes("/Oyasumi/ShutdownSequence")).toBe(false);
    emitTestCoreEvent("vrc-osc-query-address-changed-event", "127.0.0.1:9003");
    await sleep(0);
    const alias = "/avatar/parameters/VF42_OyasumiVR/SleepMode";
    expect(whitelists[whitelists.length - 1]).toContain(alias);
    emitTestCoreEvent("osc-message-received-event", { address: alias, values: [{ kind: "bool", value: "true" }] });
    await sleep(0);
    expect(sleepMode()).toBe(true);
    expect(updates).toContain("/OyasumiVR/SleepMode:true");
    expect(sent).toContain(`${alias}:true`);
    expect(sent).toContain("/avatar/parameters/Oyasumi/SleepMode:true");
    id = "avtr_b";
    sent.length = 0;
    await handleIncomingOscControlMessage(parseOSCMessage({ address: "/avatar/change", values: [{ kind: "string", value: id }] }));
    expect(sent).toContain("/avatar/parameters/OyasumiVR/SleepMode:true");
    expect(whitelists[whitelists.length - 1].includes(alias)).toBe(false);
    updateAutomationConfig("SLEEPING_ANIMATIONS", {
      enabled: true,
      oscScripts: {
        SIDE_LEFT: {
          version: 3,
          commands: [{
            type: "COMMAND", address: "/avatar/parameters/Pose",
            parameters: [{ type: "Int", value: "2" }],
          }],
        },
      },
    });
    currentSleepingPose.set("SIDE_LEFT");
    await retriggerSleepingAnimations();
    expect(sent).toContain("/avatar/parameters/Pose$$Internal_7:2");
  } finally {
    reset();
  }
});

test("FBT reload waits for the last tracked power-capable device to disconnect, not wake", async () => {
  prepare();
  const pulses: string[] = [];
  setTestCommandHandler((cmd, args) => {
    if (cmd === "osc_send_command" && args?.oscAddr === "/input/QuickMenuToggleLeft") {
      pulses.push(String(args.values));
    }
    return null;
  });
  try {
    updateAppSettings({ oscTargets: ["CUSTOM"] });
    updateAutomationConfig("SLEEPING_ANIMATIONS", { enableAvatarReloadOnFBTDisableWorkaround: true });
    vrchatProcessActive.set(true);
    applyOpenvrDeviceUpdate(tracker(1));
    applyOpenvrDeviceUpdate(tracker(2));
    initFbtAvatarReloadWorkaround({ initialDelayMs: 0, pulseDelayMs: 0, betweenMenusDelayMs: 0, retriggerDelayMs: 0 });
    enableSleepMode();
    disableSleepMode();
    applyOpenvrDeviceUpdate({ ...tracker(1), isConnected: false });
    applyOpenvrDeviceUpdate({ ...tracker(2), canPowerOff: false });
    await sleep(0);
    expect(pulses.length).toBe(0);
    applyOpenvrDeviceUpdate({ ...tracker(2), isConnected: false });
    await sleep(0);
    expect(pulses.join(",")).toBe("0,1,0,0,1,0");
  } finally {
    reset();
  }
});
