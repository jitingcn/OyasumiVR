import { expect, test } from "nsh/test";
import { MqttClient } from "./mqtt-client";

class BrokerSocket {
  static OPEN = 1;
  static CLOSING = 2;
  static current: BrokerSocket;
  readyState = 0;
  binaryType = "blob";
  protocol = "mqtt";
  bufferedAmount = 0;
  sent: number[][] = [];
  onopen?: () => void;
  onmessage?: (event: { data: ArrayBuffer }) => void;
  onerror?: (event: { message: string }) => void;
  onclose?: (event: { reason: string }) => void;

  readonly url: string;
  readonly requestedProtocol: string;

  constructor(url: string, requestedProtocol: string) {
    this.url = url;
    this.requestedProtocol = requestedProtocol;
    BrokerSocket.current = this;
  }

  open() {
    this.readyState = BrokerSocket.OPEN;
    this.onopen?.();
  }

  send(bytes: Uint8Array) {
    this.sent.push(Array.from(bytes));
  }

  close() {
    this.readyState = 3;
    this.onclose?.({ reason: "closed" });
  }
}

async function withBroker(run: (client: MqttClient) => Promise<void>) {
  const original = WebSocket;
  const client = new MqttClient();
  Object.assign(globalThis, { WebSocket: BrokerSocket });
  try {
    await run(client);
  } finally {
    client.disconnect();
    Object.assign(globalThis, { WebSocket: original });
  }
}

for (const url of ["ws://broker.local:1884", "wss://broker.local:8884/mqtt"]) {
  test(`MQTT negotiates binary frames and waits for CONNACK over ${url}`, () => withBroker(async (client) => {
    const closed: (string | undefined)[] = [];
    client.onClose((reason) => closed.push(reason));
    const connected = client.connect(url, { clientId: "x" });
    const socket = BrokerSocket.current;
    expect([socket.url, socket.requestedProtocol, socket.binaryType]).toEqual([url, "mqtt", "arraybuffer"]);
    expect(socket.sent).toEqual([]);
    socket.open();
    await Promise.resolve();
    await client.publish("a", "b");
    expect(socket.sent).toEqual([[0x10, 13, 0, 4, 77, 81, 84, 84, 4, 2, 0, 60, 0, 1, 120]]);
    socket.onmessage?.({ data: new Uint8Array([0x20, 2, 0, 0]).buffer });
    await connected;
    await client.publish("a", "b");
    expect(socket.sent[1]).toEqual([0x31, 4, 0, 1, 97, 98]);
    socket.bufferedAmount = 1024 * 1024;
    const pending = client.publish("a", "c");
    socket.onerror?.({ message: "connection lost" });
    socket.close();
    await expect(pending).rejects.toThrow("closed");
    expect(closed).toEqual(["connection lost"]);
  }));
}

test("MQTT rejects failed or cancelled upgrades before sending credentials", () => withBroker(async (client) => {
  const start = () => client.connect("wss://broker.local:8884", { clientId: "x", username: "user" });
  const failed = start();
  BrokerSocket.current.onerror?.({ message: "TLS failure" });
  await expect(failed).rejects.toThrow("TLS failure");

  const closed = start();
  BrokerSocket.current.close();
  await expect(closed).rejects.toThrow("closed");

  const unnegotiated = start();
  BrokerSocket.current.protocol = "";
  BrokerSocket.current.open();
  await expect(unnegotiated).rejects.toThrow("protocol");
  expect(BrokerSocket.current.sent).toEqual([]);

  const cancelled = start();
  client.disconnect();
  await expect(cancelled).rejects.toThrow("cancelled");
  expect(BrokerSocket.current.readyState).toBe(3);
  expect(BrokerSocket.current.sent).toEqual([]);
}));
