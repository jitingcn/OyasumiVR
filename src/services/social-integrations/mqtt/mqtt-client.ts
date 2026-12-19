import { sleep } from "../../../utils/promise-utils";

export interface MqttConnectOptions {
  clientId: string;
  username?: string | null;
  password?: string | null;
  keepAliveSec?: number;
  will?: {
    topic: string;
    payload: string;
    retain?: boolean;
  };
}

export type MqttPacket =
  | { type: "CONNACK"; sessionPresent: boolean; returnCode: number }
  | { type: "PUBLISH"; topic: string; payload: string; retain: boolean; qos: 0 | 1 | 2; packetId?: number }
  | { type: "PUBACK"; packetId: number }
  | { type: "SUBACK"; packetId: number; returnCodes: number[] }
  | { type: "PINGRESP" };

export interface MqttTransport {
  send(bytes: Uint8Array): Promise<void>;
  onData(handler: (bytes: Uint8Array) => void): void;
  onClose(handler: (reason?: string) => void): void;
  close(): void;
}

export type MqttTransportFactory = (url: string, signal?: AbortSignal) => Promise<MqttTransport>;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeUtf8String(value: string): Uint8Array {
  const bytes = encoder.encode(value);
  const out = new Uint8Array(2 + bytes.length);
  out[0] = (bytes.length >> 8) & 0xff;
  out[1] = bytes.length & 0xff;
  out.set(bytes, 2);
  return out;
}

function encodeRemainingLength(length: number): Uint8Array {
  const bytes: number[] = [];
  let remaining = length;
  do {
    let digit = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) digit |= 0x80;
    bytes.push(digit);
  } while (remaining > 0);
  return Uint8Array.from(bytes);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Encodes an MQTT 3.1.1 CONNECT packet. */
export function encodeConnectPacket(options: MqttConnectOptions): Uint8Array {
  const keepAlive = options.keepAliveSec ?? 60;
  let flags = 0x02; // Clean session
  const payloadParts: Uint8Array[] = [encodeUtf8String(options.clientId)];

  if (options.will) {
    flags |= 0x04;
    if (options.will.retain) flags |= 0x20;
    payloadParts.push(encodeUtf8String(options.will.topic));
    payloadParts.push(encodeUtf8String(options.will.payload));
  }
  if (options.username) {
    flags |= 0x80;
    payloadParts.push(encodeUtf8String(options.username));
    if (options.password) {
      flags |= 0x40;
      payloadParts.push(encodeUtf8String(options.password));
    }
  }

  const variableHeader = concatBytes([
    encodeUtf8String("MQTT"),
    Uint8Array.from([4, flags, (keepAlive >> 8) & 0xff, keepAlive & 0xff]),
  ]);
  const body = concatBytes([variableHeader, ...payloadParts]);
  return concatBytes([Uint8Array.from([0x10]), encodeRemainingLength(body.length), body]);
}

/** Encodes an MQTT 3.1.1 PUBLISH packet (QoS 0 or 1). */
export function encodePublishPacket(
  topic: string,
  payload: string,
  options?: { retain?: boolean; qos?: 0 | 1; packetId?: number }
): Uint8Array {
  const retain = options?.retain ? 1 : 0;
  const qos = options?.qos ?? 0;
  const fixedByte = 0x30 | (qos << 1) | retain;
  const topicBytes = encodeUtf8String(topic);
  const payloadBytes = encoder.encode(payload);
  const parts: Uint8Array[] = [topicBytes];
  if (qos > 0) {
    const id = options?.packetId ?? 1;
    parts.push(Uint8Array.from([(id >> 8) & 0xff, id & 0xff]));
  }
  parts.push(payloadBytes);
  const body = concatBytes(parts);
  return concatBytes([Uint8Array.from([fixedByte]), encodeRemainingLength(body.length), body]);
}

/** Encodes an MQTT 3.1.1 SUBSCRIBE packet for one or more topic filters (QoS 0). */
export function encodeSubscribePacket(packetId: number, topics: string[]): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.from([(packetId >> 8) & 0xff, packetId & 0xff])];
  for (const topic of topics) {
    parts.push(encodeUtf8String(topic));
    parts.push(Uint8Array.from([0]));
  }
  const body = concatBytes(parts);
  return concatBytes([Uint8Array.from([0x82]), encodeRemainingLength(body.length), body]);
}

/** Encodes an MQTT 3.1.1 PINGREQ packet. */
export function encodePingReqPacket(): Uint8Array {
  return Uint8Array.from([0xc0, 0x00]);
}

/** Encodes an MQTT 3.1.1 DISCONNECT packet. */
export function encodeDisconnectPacket(): Uint8Array {
  return Uint8Array.from([0xe0, 0x00]);
}

/** Decodes complete MQTT 3.1.1 packets from a byte buffer, returning parsed packets and leftover bytes. */
export function decodeMqttPackets(buffer: Uint8Array): {
  packets: MqttPacket[];
  remaining: Uint8Array;
} {
  const packets: MqttPacket[] = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const header = buffer[offset];
    const packetType = (header >> 4) & 0x0f;

    let multiplier = 1;
    let remainingLength = 0;
    let lengthBytes = 0;
    let completeLength = false;
    while (offset + 1 + lengthBytes < buffer.length && lengthBytes < 4) {
      const encoded = buffer[offset + 1 + lengthBytes];
      remainingLength += (encoded & 0x7f) * multiplier;
      lengthBytes += 1;
      if ((encoded & 0x80) === 0) {
        completeLength = true;
        break;
      }
      multiplier *= 128;
    }

    if (!completeLength) break;
    const totalPacketSize = 1 + lengthBytes + remainingLength;
    if (offset + totalPacketSize > buffer.length) break;

    const bodyStart = offset + 1 + lengthBytes;
    const bodyEnd = offset + totalPacketSize;

    if (packetType === 2 && remainingLength >= 2) {
      packets.push({
        type: "CONNACK",
        sessionPresent: (buffer[bodyStart] & 0x01) !== 0,
        returnCode: buffer[bodyStart + 1],
      });
    } else if (packetType === 3 && remainingLength >= 2) {
      const qos = ((header >> 1) & 0x03) as 0 | 1 | 2;
      const retain = (header & 0x01) !== 0;
      const topicLen = (buffer[bodyStart] << 8) | buffer[bodyStart + 1];
      const topicStart = bodyStart + 2;
      const topicEnd = Math.min(topicStart + topicLen, bodyEnd);
      const topic = decoder.decode(buffer.subarray(topicStart, topicEnd));
      let payloadStart = topicEnd;
      let packetId: number | undefined;
      if (qos > 0 && payloadStart + 2 <= bodyEnd) {
        packetId = (buffer[payloadStart] << 8) | buffer[payloadStart + 1];
        payloadStart += 2;
      }
      const payload = decoder.decode(buffer.subarray(payloadStart, bodyEnd));
      packets.push({ type: "PUBLISH", topic, payload, retain, qos, packetId });
    } else if (packetType === 4 && remainingLength >= 2) {
      packets.push({
        type: "PUBACK",
        packetId: (buffer[bodyStart] << 8) | buffer[bodyStart + 1],
      });
    } else if (packetType === 9 && remainingLength >= 2) {
      const packetId = (buffer[bodyStart] << 8) | buffer[bodyStart + 1];
      const returnCodes = Array.from(buffer.subarray(bodyStart + 2, bodyEnd));
      packets.push({ type: "SUBACK", packetId, returnCodes });
    } else if (packetType === 13) {
      packets.push({ type: "PINGRESP" });
    }

    offset = bodyEnd;
  }

  return { packets, remaining: buffer.slice(offset) };
}

/** Creates a WebSocket binary transport for MQTT over WS/WSS. */
export function createWebSocketMqttTransport(url: string, signal?: AbortSignal): Promise<MqttTransport> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const socket = new WebSocket(url, "mqtt");
    socket.binaryType = "arraybuffer";
    let onData: ((bytes: Uint8Array) => void) | undefined;
    let onClose: ((reason?: string) => void) | undefined;

    const cancel = () => close("MQTT connection cancelled");
    function close(reason?: string) {
      signal?.removeEventListener("abort", cancel);
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      if (socket.readyState < WebSocket.CLOSING) socket.close(1000, "disconnect");
      if (reason) {
        if (onClose) onClose(reason);
        else reject(new Error(reason));
      }
    }

    signal?.addEventListener("abort", cancel);
    socket.onerror = (event) => close(event.message || "MQTT WebSocket error");
    socket.onclose = (event) => close(event.reason || "MQTT WebSocket closed");
    socket.onmessage = (event) => {
      if (event.data instanceof ArrayBuffer) onData?.(new Uint8Array(event.data));
      else close("Expected a binary MQTT frame");
    };
    socket.onopen = () => {
      if (socket.protocol !== "mqtt") {
        close("Broker did not negotiate the MQTT WebSocket protocol");
        return;
      }
      signal?.removeEventListener("abort", cancel);
      socket.onopen = null;
      resolve({
        async send(bytes) {
          if (socket.readyState !== WebSocket.OPEN) throw new Error("MQTT transport closed");
          socket.send(bytes);
          while (socket.bufferedAmount >= 4096) {
            await sleep(10);
            if (socket.readyState !== WebSocket.OPEN) throw new Error("MQTT transport closed");
          }
        },
        onData(handler) {
          onData = handler;
        },
        onClose(handler) {
          onClose = handler;
        },
        close,
      });
    };
  });
}

export class MqttClient {
  private transport: MqttTransport | null = null;
  private rxBuffer: Uint8Array = new Uint8Array(0);
  private nextPacketId = 1;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private messageListeners = new Set<(topic: string, payload: string) => void>();
  private closeListeners = new Set<(reason?: string) => void>();
  private connected = false;
  private generation = 0;
  private cancelHandshake?: () => void;

  async connect(
    url: string,
    options: MqttConnectOptions,
    factory: MqttTransportFactory = createWebSocketMqttTransport
  ): Promise<void> {
    this.disconnect();
    const generation = this.generation;
    let timeout: number | undefined;
    try {
      await Promise.race([
        this.open(url, options, factory, generation),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("MQTT connection timed out")), 5000);
        }),
      ]);
    } catch (error) {
      if (this.generation === generation) this.disconnect();
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async open(
    url: string,
    options: MqttConnectOptions,
    factory: MqttTransportFactory,
    generation: number
  ): Promise<void> {
    const controller = new AbortController();
    this.cancelHandshake = () => controller.abort();
    const transport = await factory(url, controller.signal);
    if (this.generation !== generation) {
      transport.close();
      throw new Error("MQTT connection cancelled");
    }
    this.transport = transport;
    this.rxBuffer = new Uint8Array(0);
    let awaitingPing = false;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        this.cancelHandshake = undefined;
        if (err) reject(err);
        else resolve();
      };

      this.cancelHandshake = () => finish(new Error("MQTT connection cancelled"));
      transport.onData((chunk) => {
        if (this.transport !== transport) return;
        const { packets, remaining } = decodeMqttPackets(
          this.rxBuffer.length ? concatBytes([this.rxBuffer, chunk]) : chunk
        );
        this.rxBuffer = remaining;
        for (const packet of packets) {
          if (packet.type === "CONNACK") {
            if (packet.returnCode === 0) {
              this.connected = true;
              finish();
            } else {
              finish(new Error(`MQTT CONNACK rejected (${packet.returnCode})`));
            }
          } else if (packet.type === "PINGRESP") {
            awaitingPing = false;
          } else if (packet.type === "SUBACK" && packet.returnCodes.includes(0x80)) {
            this.fail(transport, "MQTT subscription rejected");
          } else if (packet.type === "PUBLISH" && this.connected) {
            for (const listener of Array.from(this.messageListeners)) {
              listener(packet.topic, packet.payload);
            }
          }
        }
      });

      transport.onClose((reason) => {
        if (this.transport !== transport) return;
        finish(new Error(reason || "MQTT disconnected before CONNACK"));
        this.fail(transport, reason);
      });

      void transport.send(encodeConnectPacket(options)).catch((err) => {
        finish(err instanceof Error ? err : new Error(String(err)));
      });
    });

    if (this.transport !== transport) throw new Error("MQTT disconnected");
    const keepAliveMs = Math.max(1000, (options.keepAliveSec ?? 60) * 500);
    this.pingTimer = setInterval(() => {
      if (awaitingPing) {
        this.fail(transport, "MQTT ping timed out");
        return;
      }
      awaitingPing = true;
      void transport.send(encodePingReqPacket()).catch(() => this.fail(transport, "MQTT ping failed"));
    }, keepAliveMs);
  }

  private fail(transport: MqttTransport, reason?: string): void {
    if (this.transport !== transport) return;
    this.connected = false;
    this.disconnect();
    for (const listener of this.closeListeners) listener(reason);
  }

  async publish(topic: string, payload: string, retain = true): Promise<void> {
    if (!this.transport || !this.connected) return;
    await this.transport.send(encodePublishPacket(topic, payload, { retain }));
  }

  async subscribe(topics: string[]): Promise<void> {
    if (!this.transport || !this.connected || topics.length === 0) return;
    const id = this.nextPacketId;
    this.nextPacketId = (this.nextPacketId % 65535) + 1;
    await this.transport.send(encodeSubscribePacket(id, topics));
  }

  onMessage(listener: (topic: string, payload: string) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onClose(listener: (reason?: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => {
      this.closeListeners.delete(listener);
    };
  }

  disconnect(): void {
    this.generation++;
    this.cancelHandshake?.();
    this.stopPing();
    const transport = this.transport;
    this.transport = null;
    if (transport) {
      if (this.connected) {
        void transport.send(encodeDisconnectPacket()).catch(() => undefined);
      }
      transport.close();
    }
    this.connected = false;
  }

  async end(availabilityTopic: string): Promise<void> {
    const transport = this.transport;
    if (!transport || !this.connected) {
      this.disconnect();
      return;
    }
    this.connected = false;
    this.stopPing();
    let timeout: number | undefined;
    try {
      await Promise.race([
        transport.send(encodePublishPacket(availabilityTopic, "offline", { retain: true }))
          .then(() => transport.send(encodeDisconnectPacket())),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 1000);
        }),
      ]);
    } catch {
      // Closing without DISCONNECT leaves the retained offline will in effect.
    } finally {
      clearTimeout(timeout);
      if (this.transport === transport) this.disconnect();
    }
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
