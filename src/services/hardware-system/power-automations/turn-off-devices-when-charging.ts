import type { OVRDevice } from "../../../models";
import { deepEqual } from "../../../utils/object-utils";
import { sleep } from "../../../utils/promise-utils";
import { automationConfigs } from "../../foundation";
import {
  logTurnedOffOpenVRDevices,
  resolveDeviceSelection,
  turnOffOvrDevices,
} from "../device-manager";
import { onOpenvrDevicesChange, openvrDevices } from "../openvr";

const DEFAULT_RECONNECT_SETTLE_MS = 10_000;

let chargingDevices: OVRDevice[] = [];
const connections = new Map<string, { at: number; charging: boolean }>();
let reconnectSettleMs = DEFAULT_RECONNECT_SETTLE_MS;
let unsubscribers: Array<() => void> = [];
let initialized = false;

function trackConnections(devices: OVRDevice[]): void {
  for (const serial of Array.from(connections.keys())) {
    if (!devices.some((d) => d.serialNumber === serial && d.isConnected)) {
      connections.delete(serial);
    }
  }
  for (const device of devices) {
    if (!device.isConnected || !device.serialNumber) continue;
    const connection = connections.get(device.serialNumber);
    if (!connection) {
      connections.set(device.serialNumber, {
        at: Date.now(),
        charging: Boolean(device.isCharging),
      });
    } else if (!device.isCharging) {
      connection.charging = false;
    }
  }
}

async function processChargingDevice(device: OVRDevice): Promise<void> {
  const serial = device.serialNumber;
  if (!serial) return;

  const connection = connections.get(serial);
  const settleMs = connection?.charging
    ? connection.at + reconnectSettleMs - Date.now()
    : 0;
  if (settleMs > 0) {
    await sleep(settleMs);
  }

  const cfg = automationConfigs().DEVICE_POWER_AUTOMATIONS;
  if (!cfg.enabled) return;
  const selection = cfg.turnOffDevicesWhenCharging;
  const selected = resolveDeviceSelection(selection);

  if (
    !deepEqual(selection, automationConfigs().DEVICE_POWER_AUTOMATIONS.turnOffDevicesWhenCharging) ||
    !chargingDevices.includes(device) ||
    !selected.ovrDevices.some((d) => d.serialNumber === serial)
  ) {
    return;
  }

  const dispatched = await turnOffOvrDevices([device]);
  logTurnedOffOpenVRDevices(dispatched, "CHARGING");
}

function handleDeviceUpdate(devices: OVRDevice[]): void {
  trackConnections(devices);

  chargingDevices = chargingDevices.filter((charging) =>
    devices.some(
      (device) =>
        device.serialNumber === charging.serialNumber &&
        device.isCharging &&
        device.isConnected !== false
    )
  );

  for (const device of devices) {
    if (
      device.isCharging &&
      device.canPowerOff &&
      device.isConnected !== false &&
      device.serialNumber &&
      !chargingDevices.some((c) => c.serialNumber === device.serialNumber)
    ) {
      chargingDevices.push(device);
      void processChargingDevice(device);
    }
  }
}

export function initTurnOffDevicesWhenChargingAutomation(options?: {
  reconnectSettleMs?: number;
}): void {
  if (initialized) return;
  initialized = true;
  reconnectSettleMs = options?.reconnectSettleMs ?? DEFAULT_RECONNECT_SETTLE_MS;

  unsubscribers = [onOpenvrDevicesChange(handleDeviceUpdate)];
  handleDeviceUpdate(openvrDevices());
}

export function resetTurnOffDevicesWhenChargingForTest(): void {
  initialized = false;
  reconnectSettleMs = DEFAULT_RECONNECT_SETTLE_MS;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  chargingDevices = [];
  connections.clear();
}
