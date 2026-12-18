import type { OVRDevice } from "../../models";
import { showToast } from "../foundation";
import {
  openvrDevices,
  powerOffOpenhouseDevice,
  setOpenvrDeviceTurningOff,
} from "./openvr";

type TurnOffOutcome = "dispatched" | "skipped" | "failed";

const turnOffsInFlight = new Set<string>();

async function turnOffSingleDoormanDevice(device: OVRDevice): Promise<TurnOffOutcome> {
  const serial = device.serialNumber;
  if (
    device.powerMethod !== "Doorman" ||
    !serial ||
    !device.isConnected ||
    !device.canPowerOff ||
    device.isTurningOff ||
    turnOffsInFlight.has(serial)
  ) {
    return "skipped";
  }

  turnOffsInFlight.add(serial);
  try {
    await powerOffOpenhouseDevice(device.index);
  } catch {
    return "failed";
  } finally {
    turnOffsInFlight.delete(serial);
  }

  const current = openvrDevices().find((candidate) => candidate.index === device.index);
  if (current?.serialNumber === serial && current.isConnected) {
    setOpenvrDeviceTurningOff(device.index, true);
  }
  return "dispatched";
}

async function dispatchOpenhouseTurnOffs(
  ovrDevices: OVRDevice[]
): Promise<Array<{ device: OVRDevice; outcome: TurnOffOutcome }>> {
  const serials = new Set(ovrDevices.map((d) => d.serialNumber));
  const candidates = openvrDevices().filter(
    (device) =>
      device.powerMethod === "Doorman" &&
      Boolean(device.serialNumber) &&
      serials.has(device.serialNumber)
  );
  return Promise.all(
    candidates.map(async (device) => ({
      device,
      outcome: await turnOffSingleDoormanDevice(device),
    }))
  );
}

export async function turnOffOpenhouseDevices(ovrDevices: OVRDevice[]): Promise<OVRDevice[]> {
  const results = await dispatchOpenhouseTurnOffs(ovrDevices);
  return results
    .filter((entry) => entry.outcome === "dispatched")
    .map((entry) => entry.device);
}

export async function turnOffOpenhouseDeviceForUser(
  ovrDevice: OVRDevice,
  deviceName: string
): Promise<OVRDevice[]> {
  const serial = ovrDevice.serialNumber ?? "";
  if (turnOffsInFlight.has(serial)) return [];
  const results = await dispatchOpenhouseTurnOffs([ovrDevice]);
  if (results.some((entry) => entry.outcome === "failed")) {
    showToast(`Could not turn off ${deviceName}`, {
      description: "OpenHouse driver power-off request failed.",
      tone: "destructive",
      timeout: 6000,
    });
  }
  return results
    .filter((entry) => entry.outcome === "dispatched")
    .map((entry) => entry.device);
}

export function resetOpenhouseForTest(): void {
  turnOffsInFlight.clear();
}
