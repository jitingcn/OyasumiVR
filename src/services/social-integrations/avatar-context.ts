import { signal } from "nsh";
import type { AvatarContext, VRChatAvatarParameter } from "../../models/avatar-context";
import type { OSCQSerializedNode } from "../../models/osc-query-serialized-node";
import { invokeCore } from "../foundation";
import type { NativeHttpResponse } from "./vrchat-api";

export const currentAvatarContext = signal<AvatarContext | null>(null);

const PREFIX = "/avatar/parameters/";
const types: Record<string, VRChatAvatarParameter["type"]> = {
  f: "Float", i: "Int", s: "String", T: "Bool", F: "Bool",
};

export async function fetchAvatarContext(queryAddress: string): Promise<AvatarContext | null> {
  try {
    const response = await invokeCore<NativeHttpResponse>("http_request", {
      url: `http://${queryAddress}/`, method: "GET", headers: [], body: null,
    });
    if (response.status !== 200) return null;
    const root = JSON.parse(response.body) as OSCQSerializedNode;
    const avatar = root.CONTENTS?.avatar?.CONTENTS;
    const id = avatar?.change?.VALUE?.[0];
    if (typeof id !== "string" || !id || !avatar?.parameters) return null;

    const parameters = new Map<string, VRChatAvatarParameter>();
    function visit(node: OSCQSerializedNode): void {
      if (node.CONTENTS) {
        for (const child of Object.values(node.CONTENTS)) visit(child);
        return;
      }
      const type = node.TYPE && types[node.TYPE];
      const raw = node.FULL_PATH;
      if (!type || !raw?.startsWith(PREFIX)) return;
      const name = raw.slice(PREFIX.length).replace(/^VF\d+_/, "").replace(/\$\$Internal_\d+$/, "");
      const address = PREFIX + name;
      const existing = parameters.get(address);
      if (existing) {
        (existing.modularAliases ??= [address]).push(raw);
      } else {
        parameters.set(address, { name, address, type, modularAliases: raw === address ? undefined : [raw] });
      }
    }
    visit(avatar.parameters);
    return { type: "VRCHAT", id, parameters: Array.from(parameters.values()) };
  } catch (error) {
    console.warn("[OSC] Could not load VRChat avatar parameters:", error);
    return null;
  }
}
