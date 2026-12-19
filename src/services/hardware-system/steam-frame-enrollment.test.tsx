import { afterEach, expect, test } from "nsh/test";
import type { DMKnownDevice, SetupRequest } from "../../models";
import { emitTestCoreEvent, resetBridgeForTest, resetStoreCacheForTest, setTestCommandHandler } from "../foundation";
import { observedDeviceIds } from "./device-manager";
import { getSteamFramePairingForDevice, initSteamFrameService, resetSteamFrameForTest } from "./steam-frame";
import { steamFrameEnrollment as wizard } from "./steam-frame-enrollment";

const frame: DMKnownDevice = {
  id: "OVR_HMD_Original",
  typeName: "Steam Frame",
  manufacturer: "Valve",
  defaultName: "Frame",
  deviceType: "HMD",
  lastSeen: 0,
  tagIds: [],
  disabled: false,
};
const other = { ...frame, id: "OVR_HMD_Other" };

afterEach(() => {
  wizard.close();
  observedDeviceIds.set([]);
  resetSteamFrameForTest();
  resetStoreCacheForTest();
  resetBridgeForTest();
});

async function enroll(onCommand: (command: string, request: unknown) => void) {
  let approved = false;
  setTestCommandHandler((command, args) => {
    onCommand(command, args?.request);
    switch (command) {
      case "steam_frame_get_supported_models":
        return [{ manufacturer: "Valve", model: "Steam Frame" }];
      case "steam_frame_discover_headsets":
        return [{ name: "Frame", address: "192.168.1.77" }];
      case "steam_frame_get_ssh_user":
        return "deck";
      case "steam_frame_create_pairing_keys":
        return { token: "token", privateKey: "private", publicKey: "public" };
      case "steam_frame_check_ssh_access":
        return approved ? { status: "ok", hostKeyPin: "pin" } : { status: "rejected" };
      case "steam_frame_request_approval":
        approved = true;
        return "registered";
      case "steam_frame_set_up_helper":
        return { status: "complete", certPin: "cert", port: 38440, helperVersion: "1" };
      case "steam_frame_remove_access":
        return { status: "done" };
      default:
        return null;
    }
  });
  await initSteamFrameService();
  observedDeviceIds.set([frame.id, other.id]);
  wizard.open(frame);
  await wizard.discover();
  await wizard.pair("pair");
}

test("closing during approval keeps probing and installing on the original Frame", async () => {
  const steps: unknown[] = [];
  await enroll((command, request) => {
    if (command === "steam_frame_request_approval") {
      steps.push(wizard.flow()?.page);
      wizard.close();
    } else if (command === "steam_frame_check_ssh_access" && !wizard.visible()) {
      wizard.open(other);
      steps.push([wizard.flow()?.page, wizard.flow()?.deviceId]);
      wizard.close();
    } else if (command === "steam_frame_set_up_helper") {
      const setup = request as SetupRequest;
      steps.push([wizard.visible(), setup.identity.serial, setup.access.hostKeyPin]);
      emitTestCoreEvent("steam-frame-setup-stage-event", { attemptId: setup.attemptId, stage: "install" });
      emitTestCoreEvent("steam-frame-setup-stage-event", { attemptId: "another", stage: "connection" });
      wizard.open(frame);
      steps.push([wizard.flow()?.page, wizard.flow()?.stage]);
      wizard.close();
    }
  });
  expect(steps).toEqual(["awaiting", ["request", frame.id], [false, "Original", "pin"], ["setup", "install"]]);
  expect(wizard.visible()).toBe(false);
  expect(getSteamFramePairingForDevice(frame.id)?.certPin).toBe("cert");
  expect(getSteamFramePairingForDevice(frame.id)?.complete).toBe(true);
  expect(getSteamFramePairingForDevice(other.id)).toBe(undefined);
});

test("explicit cancel after reopening waits for setup and removes the original access", async () => {
  let pcId: string | undefined;
  const cleanup: unknown[] = [];
  await enroll((command, request) => {
    if (command === "steam_frame_set_up_helper") {
      pcId = (request as SetupRequest).pcId;
      wizard.close();
      wizard.open(frame);
      void wizard.cancel();
    } else if (command === "steam_frame_remove_access") {
      cleanup.push(request);
    }
  });
  expect(cleanup).toEqual([{
    access: { address: "192.168.1.77", user: "deck", privateKey: "private", hostKeyPin: "pin" },
    pcId,
    publicKey: "public",
    mode: "unused",
  }]);
  expect(getSteamFramePairingForDevice(frame.id)).toBe(undefined);
  expect(wizard.visible()).toBe(false);
  expect(wizard.flow()).toBe(null);
});
