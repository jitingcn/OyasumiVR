import type {
  MqttDiscoveryConfigBase,
  MqttDiscoveryConfigDevice,
  MqttProperty,
} from "../../../models/mqtt";
import { runtimeInfo } from "../../foundation";

export const MQTT_BASE_TOPIC = "oyasumivr";
export const MQTT_AVAILABILITY_TOPIC = `${MQTT_BASE_TOPIC}/availability`;
export const HA_DISCOVERY_PREFIX = "homeassistant";

export interface MqttDiscoveryMessage {
  topic: string;
  payload: Record<string, unknown>;
}

/** Builds the default Home Assistant device descriptor for OyasumiVR. */
export function createOyasumiDeviceDescriptor(): MqttDiscoveryConfigDevice {
  return {
    identifiers: ["oyasumivr"],
    name: "OyasumiVR",
    manufacturer: "Raphiiko",
    model: "OyasumiVR Desktop",
  };
}

/** Builds the shared Home Assistant discovery envelope for an entity. */
export function buildBaseDiscoveryConfig(
  property: MqttProperty
): MqttDiscoveryConfigBase {
  return {
    device: property.device ?? createOyasumiDeviceDescriptor(),
    origin: {
      name: "OyasumiVR",
      sw_version: runtimeInfo().version,
      support_url: "https://oyasumivr.raphii.co",
    },
    availability: [{ topic: MQTT_AVAILABILITY_TOPIC }],
    availability_mode: "all",
    ...(property.deviceClass ? { device_class: property.deviceClass } : {}),
  };
}

function haComponentForProperty(property: MqttProperty): string {
  switch (property.type) {
    case "TOGGLE":
      return "switch";
    case "BUTTON":
      return "button";
    case "NUMBER":
      return "number";
    case "LIGHT":
      return "light";
    case "SENSOR":
      return "sensor";
  }
}

/** Generates a Home Assistant MQTT Discovery topic + JSON payload for any `MqttProperty`. */
export function buildHomeAssistantDiscovery(property: MqttProperty): MqttDiscoveryMessage {
  const component = haComponentForProperty(property);
  const uniqueId = `oyasumivr_${property.id}`;
  const stateTopic = `${MQTT_BASE_TOPIC}/${property.topicPath}`;
  const commandTopic = `${stateTopic}/set`;
  const base = buildBaseDiscoveryConfig(property);

  const payload: Record<string, unknown> = {
    ...base,
    unique_id: uniqueId,
    name: property.displayName,
    state_topic: stateTopic,
  };

  if (property.type === "TOGGLE") {
    payload["command_topic"] = commandTopic;
    payload["payload_on"] = "ON";
    payload["payload_off"] = "OFF";
  } else if (property.type === "BUTTON") {
    delete payload["state_topic"];
    payload["command_topic"] = commandTopic;
    payload["payload_press"] = "PRESS";
  } else if (property.type === "NUMBER") {
    payload["command_topic"] = commandTopic;
    if (property.min !== undefined) payload["min"] = property.min;
    if (property.max !== undefined) payload["max"] = property.max;
    if (property.mode !== undefined) payload["mode"] = property.mode;
    if (property.unitOfMeasurement !== undefined) {
      payload["unit_of_measurement"] = property.unitOfMeasurement;
    }
  } else if (property.type === "SENSOR") {
    if (property.unitOfMeasurement !== undefined) {
      payload["unit_of_measurement"] = property.unitOfMeasurement;
    }
    if (property.stateClass !== undefined) {
      payload["state_class"] = property.stateClass;
    }
  } else if (property.type === "LIGHT") {
    payload["command_topic"] = commandTopic;
    payload["rgb_state_topic"] = `${stateTopic}/rgb`;
    payload["rgb_command_topic"] = `${stateTopic}/rgb/set`;
  }

  return {
    topic: `${HA_DISCOVERY_PREFIX}/${component}/oyasumivr/${uniqueId}/config`,
    payload,
  };
}
