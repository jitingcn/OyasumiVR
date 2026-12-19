import type { OVRDevice } from "../../models";
import { showToast } from "../foundation";
import {
  openvrDevices,
  powerOffOpenhouseDevice,
  dispatchOpenvrPowerOff,
} from "./openvr";

type TurnOffOutcome = "dispatched" | "skipped" | "failed";

async function turnOffSingleDoormanDevice(device: OVRDevice, signal?: AbortSignal): Promise<TurnOffOutcome> {
  if (!device.isConnected || !device.canPowerOff || device.isTurningOff) return "skipped";
  const dispatched = await dispatchOpenvrPowerOff(device, async () => {
    await powerOffOpenhouseDevice(device.index);
    return true;
  }, signal);
  return dispatched ? "dispatched" : "failed";
}

async function dispatchOpenhouseTurnOffs(
  ovrDevices: OVRDevice[],
  signal?: AbortSignal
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
      outcome: await turnOffSingleDoormanDevice(device, signal),
    }))
  );
}

export async function turnOffOpenhouseDevices(ovrDevices: OVRDevice[], signal?: AbortSignal): Promise<OVRDevice[]> {
  const results = await dispatchOpenhouseTurnOffs(ovrDevices, signal);
  return results
    .filter((entry) => entry.outcome === "dispatched")
    .map((entry) => entry.device);
}

export async function turnOffOpenhouseDeviceForUser(
  ovrDevice: OVRDevice,
  deviceName: string
): Promise<OVRDevice[]> {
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
