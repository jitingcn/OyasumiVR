import { effect, signal } from "nsh";
import type { MqttConfig, MqttProperty, MqttStatus } from "../../../models/mqtt";
import type { AppSettings } from "../../../models/settings";
import { deepEqual } from "../../../utils/object-utils";
import { appSettings, resolveMqttPassword } from "../../foundation";
import { MqttClient, type MqttTransportFactory } from "./mqtt-client";
import { buildHomeAssistantDiscovery, MQTT_AVAILABILITY_TOPIC, MQTT_BASE_TOPIC } from "./mqtt-discovery";
import { applyMqttCommand, buildMqttPropertyList, clearMqttProviders } from "./mqtt-properties";

export { buildMqttPropertyList, registerMqttProviders, type MqttExternalProviders } from "./mqtt-properties";

export const mqttStatus = signal<MqttStatus>("DISABLED");
export const mqttError = signal<string | null>(null);
export const mqttProperties = signal<MqttProperty[]>([]);

const subscriptions = [
  "OyasumiVR/+/set",
  "OyasumiVR/+/rgbSet",
  "OyasumiVR/device/+/set",
  "OyasumiVR/device/+/rgbSet",
  "OyasumiVR/audio/micMute/set",
  "OyasumiVR/lighthouses/power/set",
  "homeassistant/status",
];

let customTransportFactory: MqttTransportFactory | undefined;
let client: MqttClient | null = null;
let retryTimer: number | undefined;
let retryDelay = 1000;
let generation = 0;
let closing: Promise<void> = Promise.resolve();
let installed = false;
const active = signal(false);
let target: AppSettings | undefined;
let publishedBroker: string | undefined;
const online = signal<Publisher | null>(null);

export function setMqttTransportFactory(factory?: MqttTransportFactory): void {
  customTransportFactory = factory;
}

function brokerUrl(host: string, port: number | null, secure: boolean): string {
  return `${secure ? "wss" : "ws"}://${host}:${port ?? (secure ? 8884 : 1884)}`;
}

export async function testMqttConnection(
  config: Pick<MqttConfig, "port" | "username" | "secureSocket"> & { host: string },
  draft?: string
): Promise<void> {
  const password = await resolveMqttPassword(config.host, draft);
  const probe = new MqttClient();
  try {
    await probe.connect(brokerUrl(config.host, config.port, config.secureSocket), {
      clientId: `oyasumivr-test-${Math.random().toString(36).slice(2, 10)}`,
      username: config.username,
      password,
      keepAliveSec: 15,
    }, customTransportFactory);
  } finally {
    probe.disconnect();
  }
}

function state(property: MqttProperty): string | undefined {
  switch (property.type) {
    case "BUTTON": return undefined;
    case "TOGGLE": return property.value ? "ON" : "OFF";
    case "LIGHT": return property.state ? "ON" : "OFF";
    default: return String(property.value);
  }
}

function discoveryChanged(previous: MqttProperty, next: MqttProperty): boolean {
  return (previous.type === "NUMBER" && next.type === "NUMBER" &&
    (previous.min !== next.min || previous.max !== next.max)) || !deepEqual(previous.device, next.device);
}

class Publisher {
  private published = new Map<string, MqttProperty>();
  private pending?: MqttProperty[];
  private replay = false;
  private sending?: Promise<void>;

  private readonly connection: MqttClient;
  private readonly broker: string;

  constructor(connection: MqttClient, broker: string) {
    this.connection = connection;
    this.broker = broker;
  }

  update(list: MqttProperty[], replay = false): Promise<void> {
    this.pending = list;
    this.replay ||= replay;
    this.sending ??= Promise.resolve().then(() => this.drain());
    return this.sending;
  }

  private async drain(): Promise<void> {
    try {
      while (this.pending && client === this.connection) {
        const list = this.pending;
        const replay = this.replay;
        this.pending = undefined;
        this.replay = false;
        const current = new Map<string, MqttProperty>();
        for (const prop of list) current.set(prop.topicPath, prop);
        let changed = this.published.size !== current.size;
        if (publishedBroker === this.broker) {
          for (const previous of mqttProperties()) {
            if (!current.has(previous.topicPath) && previous.available !== undefined) {
              await this.connection.publish(`${MQTT_BASE_TOPIC}/${previous.topicPath}/available`, "offline");
            }
          }
        }
        for (const prop of list) {
          if (client !== this.connection) return;
          const previous = this.published.get(prop.topicPath);
          const config = !previous || discoveryChanged(previous, prop);
          const availability = prop.available !== undefined && (replay || prop.available !== previous?.available);
          const value = state(prop);
          const sendValue = value !== undefined && (replay || !previous || value !== state(previous));
          const rgb = prop.type === "LIGHT" && (replay || previous?.type !== "LIGHT" || !deepEqual(previous.rgbValue, prop.rgbValue));
          if (!config && !availability && !sendValue && !rgb) continue;
          changed = true;
          const topic = `${MQTT_BASE_TOPIC}/${prop.topicPath}`;
          if (config) {
            const discovery = buildHomeAssistantDiscovery(prop);
            await this.connection.publish(discovery.topic, JSON.stringify(discovery.payload));
          }
          if (rgb && prop.type === "LIGHT") await this.connection.publish(`${topic}/rgbState`, prop.rgbValue.join(","));
          if (sendValue) await this.connection.publish(`${topic}/state`, value);
          if (availability) await this.connection.publish(`${topic}/available`, prop.available ? "online" : "offline");
        }
        if (changed && client === this.connection) {
          this.published = current;
          publishedBroker = this.broker;
          mqttProperties.set(list);
        }
      }
    } finally {
      this.sending = undefined;
    }
  }

  receive(topic: string, payload: string): void {
    if (client !== this.connection) return;
    if (topic === "homeassistant/status" && payload === "online") {
      void this.update(buildMqttPropertyList(), true).catch((err) => failed(this.connection, err));
      return;
    }
    if (!topic.startsWith(`${MQTT_BASE_TOPIC}/`)) return;
    const separator = topic.lastIndexOf("/");
    const property = this.published.get(topic.slice(MQTT_BASE_TOPIC.length + 1, separator));
    if (property) {
      void applyMqttCommand(property, topic.slice(separator + 1), payload).catch((err) => {
        if (client === this.connection) mqttError.set(String(err));
      });
    }
  }
}

function closeCurrent(): Promise<void> {
  clearTimeout(retryTimer);
  online.set(null);
  const previous = client;
  client = null;
  if (previous) closing = previous.end(MQTT_AVAILABILITY_TOPIC);
  return closing;
}

function failed(connection: MqttClient, error?: unknown): void {
  if (client !== connection) return;
  void closeCurrent();
  mqttStatus.set(error ? "ERROR" : "DISCONNECTED");
  mqttError.set(error ? String(error) : null);
  if (!appSettings().mqttEnabled) return;
  retryTimer = setTimeout(() => void reconnectMqtt(), retryDelay);
  retryDelay = Math.min(30000, retryDelay * 2);
}

function changed(settings: AppSettings): boolean {
  return !target || target.mqttEnabled !== settings.mqttEnabled || target.mqttHost !== settings.mqttHost ||
    target.mqttPort !== settings.mqttPort || target.mqttSecureSocket !== settings.mqttSecureSocket ||
    target.mqttUsername !== settings.mqttUsername || target.mqttProtectedPassword !== settings.mqttProtectedPassword;
}

export function syncMqttSettings(): void {
  if (changed(appSettings())) void reconnectMqtt();
}

export async function reconnectMqtt(): Promise<boolean> {
  const attempt = ++generation;
  const settings = appSettings();
  target = settings;
  await closeCurrent();
  if (generation !== attempt) return false;
  mqttError.set(null);
  if (!settings.mqttEnabled || !settings.mqttHost) {
    mqttStatus.set("DISABLED");
    return false;
  }
  mqttStatus.set("DISCONNECTED");
  const connection = new MqttClient();
  client = connection;
  const url = brokerUrl(settings.mqttHost, settings.mqttPort, settings.mqttSecureSocket);
  const publisher = new Publisher(connection, url);
  connection.onMessage((topic, payload) => publisher.receive(topic, payload));
  connection.onClose(() => failed(connection));
  try {
    const password = await resolveMqttPassword(settings.mqttHost);
    if (client !== connection) return false;
    await connection.connect(
      url,
      {
        clientId: `oyasumivr-${Math.random().toString(36).slice(2, 10)}`,
        username: settings.mqttUsername,
        password,
        will: { topic: MQTT_AVAILABILITY_TOPIC, payload: "offline", retain: true },
      },
      customTransportFactory
    );
    if (client !== connection) return false;
    await connection.publish(MQTT_AVAILABILITY_TOPIC, "online");
    if (client !== connection) return false;
    await publisher.update(buildMqttPropertyList());
    await connection.subscribe(subscriptions);
    if (client !== connection) return false;
    retryDelay = 1000;
    mqttStatus.set("CONNECTED");
    online.set(publisher);
    return true;
  } catch (err) {
    failed(connection, err);
    return false;
  }
}

export function initMqttService(): () => void {
  if (!installed) {
    installed = true;
    effect(() => {
      if (!active() || !changed(appSettings())) return;
      queueMicrotask(() => {
        if (active()) syncMqttSettings();
      });
    });
    effect(() => {
      const publisher = online();
      if (!publisher) return;
      const list = buildMqttPropertyList();
      queueMicrotask(() => {
        if (publisher !== online() || !client) return;
        const connection = client;
        void publisher.update(list).catch((err) => failed(connection, err));
      });
    });
  }
  active.set(true);
  syncMqttSettings();
  return () => void stopMqttService();
}

export function stopMqttService(): Promise<void> {
  active.set(false);
  target = undefined;
  generation++;
  retryDelay = 1000;
  mqttStatus.set("DISABLED");
  mqttError.set(null);
  return closeCurrent();
}

export function resetMqttForTest(): void {
  void stopMqttService();
  customTransportFactory = undefined;
  publishedBroker = undefined;
  clearMqttProviders();
  mqttProperties.set([]);
}
