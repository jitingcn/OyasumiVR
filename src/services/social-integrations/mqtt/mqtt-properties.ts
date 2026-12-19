import type { LighthouseDevice } from "../../../models/lighthouse-device";
import type { MqttProperty, MqttSensorProperty } from "../../../models/mqtt";
import { disableSleepMode, enableSleepMode, sleepMode, triggerSleepPreparation } from "../../foundation";
import { pulsoidHeartRate } from "../pulsoid";
import { currentSleepingPose } from "../sleeping-animations-automation";
import { vrchatProcessActive, vrchatUser, vrchatWorld } from "../vrchat-api";
import { setVrchatMicMute, vrchatMicMuted } from "../vrchat-mic-mute-automation";
import {
  addStationProperties,
  buildVrDeviceProperties,
  controllableStation,
  setVrDeviceProperty,
  stationId,
} from "./mqtt-devices";

export interface MqttExternalProviders {
  getSimpleBrightness?: () => number;
  setSimpleBrightness?: (value: number) => void | Promise<void>;
  getHardwareBrightness?: () => number;
  setHardwareBrightness?: (value: number) => void | Promise<void>;
  getSoftwareBrightness?: () => number;
  setSoftwareBrightness?: (value: number) => void | Promise<void>;
  getAdvancedMode?: () => boolean;
  setAdvancedMode?: (advanced: boolean) => void | Promise<void>;
  getHardwareBounds?: () => [number, number];
  getHardwareAvailable?: () => boolean;
  getOpenvrActive?: () => boolean;
  getCctAvailable?: () => boolean;
  getCct?: () => number;
  setCct?: (value: number) => void | Promise<void>;
  getSystemMicMuted?: () => boolean;
  setSystemMicMuted?: (muted: boolean) => void | Promise<void>;
  getBatterySummary?: () => string;
  getLighthousesOn?: () => boolean;
  setLighthousesOn?: (on: boolean) => void | Promise<void>;
  getLighthouses?: () => LighthouseDevice[];
  setLighthouseOn?: (device: LighthouseDevice, on: boolean) => void | Promise<void>;
  triggerShutdownSequence?: () => void | Promise<void>;
}

let providers: MqttExternalProviders = {};

export function registerMqttProviders(p: MqttExternalProviders): void {
  providers = { ...providers, ...p };
}

export function clearMqttProviders(): void {
  providers = {};
}

function sensor(id: string, displayName: string, value: string, available?: boolean): MqttSensorProperty {
  return { type: "SENSOR", id, topicPath: id, displayName, value, available };
}

export function buildMqttPropertyList(): MqttProperty[] {
  const p = providers;
  const user = vrchatUser();
  const world = vrchatWorld();
  const vrcActive = vrchatProcessActive();
  const inWorld = world.loaded && vrcActive;
  const mic = vrchatMicMuted();
  const bpm = pulsoidHeartRate();
  const advanced = p.getAdvancedMode?.() ?? false;
  const active = p.getOpenvrActive?.() ?? false;
  const [min, max] = p.getHardwareBounds?.() ?? [100, 100];
  const list: MqttProperty[] = [
    { id: "sleepMode", topicPath: "sleepMode", displayName: "Sleep Mode", type: "TOGGLE", value: sleepMode() },
    { id: "sleepPreparation", topicPath: "sleepPreparation", displayName: "Sleep Preparation", type: "BUTTON" },
    { id: "shutdownSequence", topicPath: "shutdownSequence", displayName: "Shutdown Sequence", type: "BUTTON" },
    {
      id: "simpleBrightness", topicPath: "simpleBrightness", displayName: "Brightness", type: "NUMBER",
      value: Math.round(p.getSimpleBrightness?.() ?? 100), min: 5, max: 100, unitOfMeasurement: "%", available: !advanced,
    },
    {
      id: "hardwareBrightness", topicPath: "hardwareBrightness", displayName: "Hardware Brightness", type: "NUMBER",
      value: Math.round(p.getHardwareBrightness?.() ?? 100), min, max, unitOfMeasurement: "%", available: advanced,
    },
    {
      id: "softwareBrightness", topicPath: "softwareBrightness", displayName: "Software Brightness", type: "NUMBER",
      value: Math.round(p.getSoftwareBrightness?.() ?? 100), min: 5, max: 100, unitOfMeasurement: "%", available: advanced,
    },
    {
      id: "advancedBrightnessMode", topicPath: "advancedBrightnessMode", displayName: "Advanced Brightness Mode",
      type: "TOGGLE", value: advanced,
    },
    {
      id: "colorTemperature", topicPath: "colorTemperature", displayName: "Color Temperature", type: "NUMBER",
      value: Math.round(p.getCct?.() ?? 6600), min: 1000, max: 10000, mode: "slider", unitOfMeasurement: "K",
      available: p.getCctAvailable?.() ?? false,
    },
    sensor("sleepingPosition", "Sleeping Position", currentSleepingPose(), active),
    { ...sensor("heartRate", "Heart Rate", String(bpm), bpm !== null), unitOfMeasurement: "bpm", stateClass: "measurement" },
    sensor("vrchatActive", "VRChat Running", vrcActive ? "on" : "off"),
    sensor("steamvrActive", "SteamVR Running", active ? "on" : "off"),
    sensor("vrcStatus", "VRChat Status", user?.status ?? (vrcActive ? "offline" : "null")),
    sensor("vrcPlayerName", "VRChat Player Name", user?.displayName ?? "null"),
    sensor("vrcWorldInstanceId", "VRChat World Instance ID", world.instanceId ?? "null", inWorld),
    sensor("vrcWorldPlayerCount", "VRChat Players In World", String(world.players.length), inWorld),
    {
      id: "vrcMicMuted", topicPath: "vrcMicMuted", displayName: "VRChat Microphone Muted",
      type: "TOGGLE", value: mic ?? false, available: mic !== null,
    },
    ...buildVrDeviceProperties(active),
    { ...sensor("device_batteries", "VR Device Batteries", p.getBatterySummary?.() ?? "unknown"), topicPath: "devices/batteries" },
    {
      id: "lighthouse_power", topicPath: "lighthouses/power", displayName: "Base Stations Power",
      type: "TOGGLE", value: p.getLighthousesOn?.() ?? false,
    },
    {
      id: "system_mic_mute", topicPath: "audio/micMute", displayName: "System Microphone Mute",
      type: "TOGGLE", value: p.getSystemMicMuted?.() ?? false,
    },
  ];
  addStationProperties(list, p.getLighthouses?.() ?? []);
  return list;
}

export async function applyMqttCommand(property: MqttProperty, action: string, raw: string): Promise<void> {
  if (property.available === false || property.type === "SENSOR") return;
  if (action !== "set" && !(action === "rgbSet" && property.type === "LIGHT")) return;
  const payload = raw.trim().toUpperCase();
  const p = providers;
  if (property.type === "BUTTON") {
    if (payload !== "PRESS") return;
    if (property.id === "sleepPreparation") triggerSleepPreparation();
    else await p.triggerShutdownSequence?.();
    return;
  }
  if (property.type === "NUMBER") {
    const value = Number(payload);
    if (!payload || !Number.isFinite(value)) return;
    switch (property.id) {
      case "simpleBrightness": return p.setSimpleBrightness?.(value);
      case "hardwareBrightness":
        if (p.getHardwareAvailable?.()) await p.setHardwareBrightness?.(value);
        return;
      case "softwareBrightness": return p.setSoftwareBrightness?.(value);
      case "colorTemperature": return p.setCct?.(value);
    }
  }
  if (property.type === "TOGGLE") {
    const on = payload === "ON" || payload === "TRUE" || payload === "1";
    if (!on && payload !== "OFF" && payload !== "FALSE" && payload !== "0") return;
    if (property.value === on) return;
    switch (property.id) {
      case "sleepMode":
        if (on) enableSleepMode({ type: "MQTT" });
        else disableSleepMode({ type: "MQTT" });
        return;
      case "advancedBrightnessMode": return p.setAdvancedMode?.(on);
      case "lighthouse_power": return p.setLighthousesOn?.(on);
      case "system_mic_mute": return p.setSystemMicMuted?.(on);
      case "vrcMicMuted":
        if (vrchatMicMuted() !== null) await setVrchatMicMute(on);
        return;
    }
    if (property.id.startsWith("LH-")) {
      const station = p.getLighthouses?.().find((d) => stationId(d) === property.id && controllableStation(d));
      if (station) await p.setLighthouseOn?.(station, on);
      return;
    }
  }
  await setVrDeviceProperty(property, action, payload);
}
