import { effect, signal } from "nsh";
import type { MqttProperty, MqttStatus } from "../../../models/mqtt";
import { unprotectSecret } from "../../../utils/secrets";
import {
  appSettings,
  disableSleepMode,
  enableSleepMode,
  sleepMode,
  triggerSleepPreparation,
} from "../../foundation";
import { pulsoidHeartRate } from "../pulsoid";
import { currentSleepingPose } from "../sleeping-animations-automation";
import { vrchatUser, vrchatWorld } from "../vrchat-api";
import {
  MqttClient,
  type MqttTransportFactory,
} from "./mqtt-client";
import {
  buildHomeAssistantDiscovery,
  MQTT_AVAILABILITY_TOPIC,
  MQTT_BASE_TOPIC,
} from "./mqtt-discovery";

export interface MqttExternalProviders {
  getSimpleBrightness?: () => number;
  setSimpleBrightness?: (value: number) => void | Promise<void>;
  getHardwareBrightness?: () => number;
  setHardwareBrightness?: (value: number) => void | Promise<void>;
  getSoftwareBrightness?: () => number;
  setSoftwareBrightness?: (value: number) => void | Promise<void>;
  getCct?: () => number;
  setCct?: (value: number) => void | Promise<void>;
  getSystemMicMuted?: () => boolean;
  setSystemMicMuted?: (muted: boolean) => void | Promise<void>;
  getBatterySummary?: () => string;
  getLighthousesOn?: () => boolean;
  setLighthousesOn?: (on: boolean) => void | Promise<void>;
  triggerShutdownSequence?: () => void | Promise<void>;
}

/** Reactive MQTT broker connection status. */
export const mqttStatus = signal<MqttStatus>("DISABLED");

/** Last MQTT connection error message, if any. */
export const mqttError = signal<string | null>(null);

/** Snapshot of all 12 OyasumiVR MQTT entities published for Home Assistant discovery. */
export const mqttProperties = signal<MqttProperty[]>([]);

let externalProviders: MqttExternalProviders = {};
let customTransportFactory: MqttTransportFactory | undefined;
let client: MqttClient | null = null;
const mqttServiceActive = signal(false);
let mqttEffectInstalled = false;

/** Injects a custom transport factory for headless tests. */
export function setMqttTransportFactory(factory?: MqttTransportFactory): void {
  customTransportFactory = factory;
}

/** Registers getters and command callbacks from sibling service groups (`sleep-display`, `hardware-system`). */
export function registerMqttProviders(providers: MqttExternalProviders): void {
  externalProviders = { ...externalProviders, ...providers };
}

/** Builds all 12 upstream OyasumiVR MQTT property definitions from current reactive state. */
export function buildMqttPropertyList(): MqttProperty[] {
  const p = externalProviders;
  const user = vrchatUser();
  const world = vrchatWorld();
  const bpm = pulsoidHeartRate();

  return [
    {
      id: "sleep_mode",
      type: "TOGGLE",
      displayName: "Sleep Mode",
      topicPath: "sleepMode",
      value: sleepMode(),
    },
    {
      id: "sleep_preparation",
      type: "BUTTON",
      displayName: "Prepare for Sleep",
      topicPath: "sleepPreparation",
    },
    {
      id: "simple_brightness",
      type: "NUMBER",
      displayName: "Brightness",
      topicPath: "brightness/simple",
      value: Math.round(p.getSimpleBrightness?.() ?? 100),
      min: 0,
      max: 100,
      mode: "slider",
      unitOfMeasurement: "%",
    },
    {
      id: "hardware_brightness",
      type: "NUMBER",
      displayName: "Hardware Brightness",
      topicPath: "brightness/hardware",
      value: Math.round(p.getHardwareBrightness?.() ?? 100),
      min: 20,
      max: 160,
      mode: "slider",
      unitOfMeasurement: "%",
    },
    {
      id: "software_brightness",
      type: "NUMBER",
      displayName: "Software Brightness",
      topicPath: "brightness/software",
      value: Math.round(p.getSoftwareBrightness?.() ?? 100),
      min: 0,
      max: 100,
      mode: "slider",
      unitOfMeasurement: "%",
    },
    {
      id: "color_temperature",
      type: "NUMBER",
      displayName: "Colour Temperature",
      topicPath: "cct",
      value: Math.round(p.getCct?.() ?? 6600),
      min: 1000,
      max: 10000,
      mode: "slider",
      unitOfMeasurement: "K",
    },
    {
      id: "sleeping_pose",
      type: "SENSOR",
      displayName: "Sleeping Pose",
      topicPath: "sleepingPose",
      value: currentSleepingPose(),
    },
    {
      id: "heart_rate",
      type: "SENSOR",
      displayName: "Heart Rate",
      topicPath: "heartRate",
      value: bpm !== null ? String(bpm) : "unknown",
      unitOfMeasurement: "bpm",
      stateClass: "measurement",
    },
    {
      id: "vrchat_status",
      type: "SENSOR",
      displayName: "VRChat Status",
      topicPath: "vrchat/status",
      value: user?.status ?? "offline",
    },
    {
      id: "vrchat_player_count",
      type: "SENSOR",
      displayName: "VRChat World Player Count",
      topicPath: "vrchat/playerCount",
      value: String(world.players.length),
      stateClass: "measurement",
    },
    {
      id: "device_batteries",
      type: "SENSOR",
      displayName: "VR Device Batteries",
      topicPath: "devices/batteries",
      value: p.getBatterySummary?.() ?? "unknown",
    },
    {
      id: "lighthouse_power",
      type: "TOGGLE",
      displayName: "Base Stations Power",
      topicPath: "lighthouses/power",
      value: p.getLighthousesOn?.() ?? false,
    },
    {
      id: "system_mic_mute",
      type: "TOGGLE",
      displayName: "System Microphone Mute",
      topicPath: "audio/micMute",
      value: p.getSystemMicMuted?.() ?? false,
    },
    {
      id: "shutdown_sequence",
      type: "BUTTON",
      displayName: "Shutdown Sequence",
      topicPath: "shutdownSequence",
    },
  ];
}

function handleIncomingCommand(topic: string, payload: string): void {
  const normalized = payload.trim().toUpperCase();
  const numeric = Number.parseFloat(payload);
  switch (topic) {
    case `${MQTT_BASE_TOPIC}/sleepMode/set`:
      if (normalized === "ON" || normalized === "TRUE" || normalized === "1") {
        enableSleepMode({ type: "MQTT" });
      } else if (normalized === "OFF" || normalized === "FALSE" || normalized === "0") {
        disableSleepMode({ type: "MQTT" });
      }
      break;
    case `${MQTT_BASE_TOPIC}/sleepPreparation/set`:
      triggerSleepPreparation();
      break;
    case `${MQTT_BASE_TOPIC}/brightness/simple/set`:
      if (Number.isFinite(numeric)) void externalProviders.setSimpleBrightness?.(numeric);
      break;
    case `${MQTT_BASE_TOPIC}/brightness/hardware/set`:
      if (Number.isFinite(numeric)) void externalProviders.setHardwareBrightness?.(numeric);
      break;
    case `${MQTT_BASE_TOPIC}/brightness/software/set`:
      if (Number.isFinite(numeric)) void externalProviders.setSoftwareBrightness?.(numeric);
      break;
    case `${MQTT_BASE_TOPIC}/cct/set`:
      if (Number.isFinite(numeric)) void externalProviders.setCct?.(numeric);
      break;
    case `${MQTT_BASE_TOPIC}/lighthouses/power/set`:
      if (normalized === "ON" || normalized === "OFF") {
        void externalProviders.setLighthousesOn?.(normalized === "ON");
      }
      break;
    case `${MQTT_BASE_TOPIC}/audio/micMute/set`:
      if (normalized === "ON" || normalized === "OFF") {
        void externalProviders.setSystemMicMuted?.(normalized === "ON");
      }
      break;
    case `${MQTT_BASE_TOPIC}/shutdownSequence/set`:
      void externalProviders.triggerShutdownSequence?.();
      break;
    default:
      break;
  }
}

async function publishAllEntities(activeClient: MqttClient): Promise<void> {
  const list = buildMqttPropertyList();
  mqttProperties.set(list);
  for (const prop of list) {
    const discovery = buildHomeAssistantDiscovery(prop);
    await activeClient.publish(discovery.topic, JSON.stringify(discovery.payload), true);
    if (prop.type === "TOGGLE") {
      await activeClient.publish(
        `${MQTT_BASE_TOPIC}/${prop.topicPath}`,
        prop.value ? "ON" : "OFF",
        true
      );
    } else if (prop.type === "NUMBER") {
      await activeClient.publish(
        `${MQTT_BASE_TOPIC}/${prop.topicPath}`,
        String(prop.value),
        true
      );
    } else if (prop.type === "SENSOR") {
      await activeClient.publish(`${MQTT_BASE_TOPIC}/${prop.topicPath}`, prop.value, true);
    }
  }
}

/** Connects or reconnects the MQTT broker using current `AppSettings`. */
export async function reconnectMqtt(): Promise<boolean> {
  client?.disconnect();
  client = null;
  const settings = appSettings();
  if (!settings.mqttEnabled || !settings.mqttHost) {
    mqttStatus.set("DISABLED");
    mqttError.set(null);
    return false;
  }

  const scheme = settings.mqttSecureSocket ? "wss" : "ws";
  const port = settings.mqttPort ?? (settings.mqttSecureSocket ? 8883 : 1883);
  const url = `${scheme}://${settings.mqttHost}:${port}`;
  let password = settings.mqttPassword;
  if (!password && settings.mqttProtectedPassword) {
    password = await unprotectSecret(settings.mqttProtectedPassword);
  }

  const nextClient = new MqttClient();
  nextClient.onMessage(handleIncomingCommand);
  nextClient.onClose(() => {
    if (client === nextClient && appSettings().mqttEnabled) {
      mqttStatus.set("DISCONNECTED");
    }
  });

  try {
    await nextClient.connect(
      url,
      {
        clientId: `oyasumivr-${Math.random().toString(36).slice(2, 10)}`,
        username: settings.mqttUsername,
        password,
        will: {
          topic: MQTT_AVAILABILITY_TOPIC,
          payload: "offline",
          retain: true,
        },
      },
      customTransportFactory
    );
    client = nextClient;
    mqttStatus.set("CONNECTED");
    mqttError.set(null);
    await nextClient.publish(MQTT_AVAILABILITY_TOPIC, "online", true);
    await nextClient.subscribe([
      `${MQTT_BASE_TOPIC}/sleepMode/set`,
      `${MQTT_BASE_TOPIC}/sleepPreparation/set`,
      `${MQTT_BASE_TOPIC}/brightness/simple/set`,
      `${MQTT_BASE_TOPIC}/brightness/hardware/set`,
      `${MQTT_BASE_TOPIC}/brightness/software/set`,
      `${MQTT_BASE_TOPIC}/cct/set`,
      `${MQTT_BASE_TOPIC}/lighthouses/power/set`,
      `${MQTT_BASE_TOPIC}/audio/micMute/set`,
      `${MQTT_BASE_TOPIC}/shutdownSequence/set`,
    ]);
    await publishAllEntities(nextClient);
    return true;
  } catch (err) {
    mqttStatus.set("ERROR");
    mqttError.set(err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Starts reactive MQTT entity publishing when enabled. */
export function initMqttService(): () => void {
  mqttServiceActive.set(true);
  if (!mqttEffectInstalled) {
    mqttEffectInstalled = true;
    effect(() => {
      if (!mqttServiceActive()) return;
      const list = buildMqttPropertyList();
      mqttProperties.set(list);
      if (client && mqttStatus() === "CONNECTED") {
        void publishAllEntities(client).catch(() => undefined);
      }
    });
  }
  if (appSettings().mqttEnabled && appSettings().mqttHost) {
    void reconnectMqtt();
  }
  return () => {
    mqttServiceActive.set(false);
    client?.disconnect();
    client = null;
  };
}

/** Resets MQTT client, providers, and signals between tests. */
export function resetMqttForTest(): void {
  mqttServiceActive.set(false);
  client?.disconnect();
  client = null;
  customTransportFactory = undefined;
  externalProviders = {};
  mqttStatus.set("DISABLED");
  mqttError.set(null);
  mqttProperties.set([]);
}
