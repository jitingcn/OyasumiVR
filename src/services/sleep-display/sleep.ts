import { signal } from "nsh";
import type { SleepModeStatusChangeReason, SleepingPose } from "../../models";
import {
  disableSleepMode,
  enableSleepMode,
  initSleepModeState,
  invokeCore,
  lastSleepModeTransition,
  onCoreEvent,
  onSleepModeChange,
  resetSleepModeForTest,
  sleepMode,
  sleepModeEnabledAt,
  toggleSleepMode,
  type SleepModeTransition,
} from "../foundation";

export {
  disableSleepMode,
  enableSleepMode,
  initSleepModeState,
  lastSleepModeTransition,
  onSleepModeChange,
  resetSleepModeForTest,
  sleepMode,
  sleepModeEnabledAt,
  toggleSleepMode,
  type SleepModeTransition,
};

export const sleepingPose = signal<SleepingPose>("UNKNOWN");

const poseListeners = new Set<(pose: SleepingPose) => void>();

export function normalizeSleepingPose(raw: unknown): SleepingPose | null {
  if (typeof raw === "string") {
    switch (raw) {
      case "UNKNOWN":
      case "SIDE_FRONT":
      case "SIDE_BACK":
      case "SIDE_LEFT":
      case "SIDE_RIGHT":
        return raw;
      case "UPRIGHT":
      case "FRONT":
        return "SIDE_FRONT";
      case "BACK":
        return "SIDE_BACK";
      case "LEFT":
        return "SIDE_LEFT";
      case "RIGHT":
        return "SIDE_RIGHT";
      default:
        return null;
    }
  }
  if (raw && typeof raw === "object" && "pose" in raw) {
    return normalizeSleepingPose((raw as { pose: unknown }).pose);
  }
  return null;
}

export function setSleepMode(
  enabled: boolean,
  reason: SleepModeStatusChangeReason = { type: "MANUAL" }
): boolean {
  return enabled ? enableSleepMode(reason) : disableSleepMode(reason);
}

export function onSleepingPoseChange(listener: (pose: SleepingPose) => void): () => void {
  poseListeners.add(listener);
  return () => {
    poseListeners.delete(listener);
  };
}

export function updateSleepingPose(rawPose: SleepingPose | string): boolean {
  const normalized = normalizeSleepingPose(rawPose);
  if (!normalized) return false;
  if (sleepingPose() === normalized) return false;
  sleepingPose.set(normalized);
  for (const listener of Array.from(poseListeners)) {
    try {
      listener(normalized);
    } catch (err) {
      console.error("[Sleep] pose listener failed:", err);
    }
  }
  return true;
}

export async function forceSleepingPose(pose: SleepingPose): Promise<void> {
  await invokeCore("sleeping_pose_force", { pose });
  updateSleepingPose(pose);
}

export function initSleepService(): () => void {
  initSleepModeState();
  let updated = false;
  let disposed = false;

  const onPoseEvent = (payload: unknown) => {
    const normalized = normalizeSleepingPose(payload);
    if (!normalized) return;
    updated = true;
    updateSleepingPose(normalized);
  };

  const unsubs = [
    onCoreEvent("sleeping-pose-update-event", onPoseEvent),
    onCoreEvent("sleeping_pose_changed", onPoseEvent),
    onCoreEvent("SLEEPING_POSE_CHANGED", onPoseEvent),
    onCoreEvent<boolean>("setSleepMode", (enabled) => {
      if (typeof enabled === "boolean") {
        setSleepMode(enabled, { type: "MANUAL" });
      }
    }),
  ];

  void (async () => {
    try {
      const pose = await invokeCore<SleepingPose>("sleeping_pose_get");
      if (!disposed && !updated) {
        const normalized = normalizeSleepingPose(pose);
        if (normalized) updateSleepingPose(normalized);
      }
    } catch {
      // Headless tests may omit sleeping_pose_get mock.
    }
  })();

  return () => {
    disposed = true;
    for (const unsub of unsubs) unsub();
  };
}

export function resetSleepServiceForTest(): void {
  resetSleepModeForTest();
  sleepingPose.set("UNKNOWN");
  poseListeners.clear();
}
