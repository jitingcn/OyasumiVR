import type { OVRDevice } from "../../models";
import { onOpenvrDevicesChange, openvrDevices } from "./openvr";

export function onHmdConnect(apply: () => void, debounceMs = 3000): () => void {
  let index: number | undefined;
  let timer: number | undefined;

  function update(devices: OVRDevice[]): void {
    const next = devices.find((device) => device.class === "HMD" && device.isConnected)?.index;
    if (next === index) return;
    index = next;
    clearTimeout(timer);
    timer = next === undefined ? undefined : setTimeout(apply, debounceMs);
  }

  update(openvrDevices());
  const unsubscribe = onOpenvrDevicesChange(update);
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}
