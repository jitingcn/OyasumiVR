import type { LighthouseDevice, OVRDevice } from "../../../models";
import type { MqttDiscoveryConfigDevice, MqttProperty } from "../../../models/mqtt";
import { knownDeviceIdForOpenVR } from "../../../utils/device-manager-utils";
import { appSettings } from "../../foundation";
import {
  bsbConnected,
  bsbFanSafetyActive,
  bsbFanSpeed,
  bsbLedColor,
  setBsbFanSpeed,
  setBsbLedColor,
} from "../../hardware-system/bigscreen-beyond-automations";
import { turnOffDevices } from "../../hardware-system/device-manager";
import { openvrDevices } from "../../hardware-system/openvr";

function deviceId(prefix: string, serial: string): string {
  return `${prefix}-${serial.replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

function ovrId(device: OVRDevice): string {
  const prefix = device.class === "Controller" ? "C" : device.class === "GenericTracker" ? "T" : "U";
  return deviceId(prefix, device.serialNumber ?? "");
}

function deviceProperty(id: string, device: MqttDiscoveryConfigDevice, displayName: string) {
  return { id, topicPath: `device/${id}`, device, displayName };
}

export function stationId(station: LighthouseDevice): string {
  return deviceId("LH", station.id);
}

export function controllableStation(station: LighthouseDevice): boolean {
  return station.deviceType !== "lighthouseV1" || Boolean(appSettings().v1LighthouseIdentifiers[station.id]);
}

export function addStationProperties(list: MqttProperty[], stations: LighthouseDevice[]): void {
  for (const station of stations) {
    if (!controllableStation(station)) continue;
    const id = stationId(station);
    const device = {
      identifiers: [id],
      name: `Base Station (${station.deviceName})`,
      model: station.deviceType,
    };
    list.push({
      ...deviceProperty(`${id}-power_state`, device, "Power State"),
      type: "SENSOR", value: station.powerState, available: true,
    }, {
      ...deviceProperty(id, device, "Power"),
      type: "TOGGLE", value: station.powerState === "on" || station.powerState === "booting", available: true,
    });
  }
}

export function buildVrDeviceProperties(active: boolean): MqttProperty[] {
  const devices = openvrDevices();
  const hmd = devices.find((d) => d.class === "HMD");
  const list: MqttProperty[] = [
    {
      id: "hmdModel", topicPath: "hmdModel", displayName: "VR Headset Model", type: "SENSOR",
      value: [hmd?.manufacturerName, hmd?.modelNumber].filter(Boolean).join(" ") || "null", available: active,
    },
    {
      id: "hmdOnHead", topicPath: "hmdOnHead", displayName: "VR HMD On Head", type: "SENSOR",
      value: hmd?.hmdOnHead ? "on" : "off", available: active,
    },
  ];
  for (const d of devices) {
    if (!d.serialNumber || (d.class !== "Controller" && d.class !== "GenericTracker" && d.class !== "HMD")) continue;
    const id = ovrId(d);
    const hand = d.role === "LeftHand" ? "Left " : d.role === "RightHand" ? "Right " : "";
    const name = d.class === "Controller" ? `${hand}Controller` : d.class === "HMD" ? "Headset" : "Tracker";
    const device = {
      identifiers: [d.serialNumber], manufacturer: d.manufacturerName, model: d.modelNumber,
      name: `${name} (${d.serialNumber})`,
    };
    if (d.class !== "HMD") {
      list.push({
        ...deviceProperty(`${id}-role`, device, "Role"), type: "SENSOR",
        value: d.handleType ?? "null", available: Boolean(d.handleType),
      });
    }
    list.push({
      ...deviceProperty(`${id}-charging`, device, "Charging"), type: "SENSOR",
      value: d.isCharging ? "on" : "off", available: Boolean(d.providesBatteryStatus),
    }, {
      ...deviceProperty(`${id}-battery`, device, "Battery Level"), type: "SENSOR",
      value: d.providesBatteryStatus ? String(d.battery * 100) : "null", available: Boolean(d.providesBatteryStatus),
      unitOfMeasurement: "%", stateClass: "measurement",
    }, {
      ...deviceProperty(id, device, "Power"), type: "TOGGLE",
      value: d.isConnected && !d.isTurningOff, available: Boolean(d.canPowerOff && !d.isTurningOff),
    });
  }
  if (bsbConnected()) {
    const device = { identifiers: ["bigscreen-beyond"], name: "Bigscreen Beyond" };
    const rgbValue = bsbLedColor();
    list.push({
      id: "bsbFanSpeed", topicPath: "bsbFanSpeed", displayName: "Fan Speed", type: "NUMBER", device,
      min: appSettings().bigscreenBeyondAllowUnsafeFanSpeed ? 0 : 40, max: 100,
      value: bsbFanSafetyActive() ? 100 : bsbFanSpeed(), available: !bsbFanSafetyActive(),
    }, {
      id: "bsbRgbLed", topicPath: "bsbRgbLed", displayName: "RGB LED", type: "LIGHT", device,
      rgbMode: true, rgbValue, state: rgbValue.some((v) => v !== 0), available: true,
    });
  }
  return list;
}

export async function setVrDeviceProperty(property: MqttProperty, action: string, payload: string): Promise<void> {
  if (property.type === "TOGGLE" && action === "set" && payload === "OFF") {
    const device = openvrDevices().find((d) => d.serialNumber && ovrId(d) === property.id);
    if (device?.canPowerOff && !device.isTurningOff) {
      await turnOffDevices({ devices: [knownDeviceIdForOpenVR(device)], types: [], tagIds: [] });
    }
  } else if (property.id === "bsbFanSpeed" && action === "set" && !bsbFanSafetyActive()) {
    if (payload && Number.isFinite(Number(payload))) await setBsbFanSpeed(Number(payload));
  } else if (property.type === "LIGHT") {
    if (action === "rgbSet") {
      const rgb = payload.split(",");
      if (rgb.length !== 3 || !rgb.every((v) => v.trim() && Number.isInteger(Number(v)))) return;
      await setBsbLedColor([Number(rgb[0]), Number(rgb[1]), Number(rgb[2])]);
    } else if (payload === "OFF") {
      await setBsbLedColor([0, 0, 0]);
    } else if (payload === "ON" && !property.state) {
      await setBsbLedColor([255, 255, 255]);
    }
  }
}
