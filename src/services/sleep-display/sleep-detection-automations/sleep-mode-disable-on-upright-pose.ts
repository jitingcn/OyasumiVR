import type { SleepingPose } from "../../../models";
import { automationConfigs, onCoreEvent } from "../../foundation";
import {
  disableSleepMode,
  normalizeSleepingPose,
  onSleepingPoseChange,
  sleepingPose,
  updateSleepingPose,
} from "../sleep";

const LAYING_DOWN_POSES: ReadonlySet<SleepingPose> = new Set([
  "SIDE_BACK",
  "SIDE_LEFT",
  "SIDE_RIGHT",
]);

let lastPose: { pose: SleepingPose; time: number } | null = null;
let lastDebouncedPose: SleepingPose | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let disableTimer: ReturnType<typeof setTimeout> | null = null;

let poseDebounceMs = 1000;
let minLayingDurationMs = 30_000;

export function setUprightPoseTimingsForTest(options: {
  debounceMs?: number;
  minLayingDurationMs?: number;
}): void {
  if (options.debounceMs !== undefined) poseDebounceMs = options.debounceMs;
  if (options.minLayingDurationMs !== undefined) {
    minLayingDurationMs = options.minLayingDurationMs;
  }
}

export function processUprightPoseChange(
  pose: SleepingPose,
  nowMs: number = Date.now()
): void {
  if (disableTimer !== null) {
    clearTimeout(disableTimer);
    disableTimer = null;
  }
  if (!lastPose) {
    lastPose = { pose, time: nowMs };
    return;
  }
  const config = automationConfigs().SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE;
  if (!config.enabled) {
    lastPose = { pose, time: nowMs };
    return;
  }

  const lastPoseDuration = nowMs - lastPose.time;
  const wasLayingDown = LAYING_DOWN_POSES.has(lastPose.pose);
  const isNowUpright = pose === "SIDE_FRONT";
  lastPose = { pose, time: nowMs };

  if (!wasLayingDown || !isNowUpright) return;
  if (lastPoseDuration < minLayingDurationMs) return;

  const fireDisable = () => {
    disableTimer = null;
    if (!automationConfigs().SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE.enabled) return;
    if (lastPose?.pose !== "SIDE_FRONT") return;
    disableSleepMode({
      type: "AUTOMATION",
      automation: "SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE",
    });
  };

  if (config.duration <= 0) {
    fireDisable();
    return;
  }
  disableTimer = setTimeout(fireDisable, config.duration);
}

function scheduleDebouncedPose(pose: SleepingPose): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const commit = () => {
    debounceTimer = null;
    if (pose === lastDebouncedPose) return;
    lastDebouncedPose = pose;
    processUprightPoseChange(pose);
  };
  if (poseDebounceMs <= 0) {
    commit();
    return;
  }
  debounceTimer = setTimeout(commit, poseDebounceMs);
}

export function initSleepModeDisableOnUprightPoseAutomation(): () => void {
  lastDebouncedPose = null;
  if (sleepingPose() !== "UNKNOWN") {
    lastPose = { pose: sleepingPose(), time: Date.now() };
  }

  const onCorePose = (payload: unknown) => {
    const normalized = normalizeSleepingPose(payload);
    if (!normalized) return;
    updateSleepingPose(normalized);
  };

  const unsubs = [
    onCoreEvent("sleeping-pose-update-event", onCorePose),
    onCoreEvent("sleeping_pose_changed", onCorePose),
    onCoreEvent("SLEEPING_POSE_CHANGED", onCorePose),
    onSleepingPoseChange((pose) => scheduleDebouncedPose(pose)),
  ];

  return () => {
    for (const unsub of unsubs) unsub();
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (disableTimer !== null) {
      clearTimeout(disableTimer);
      disableTimer = null;
    }
  };
}

export function resetSleepModeDisableOnUprightPoseAutomationForTest(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (disableTimer !== null) {
    clearTimeout(disableTimer);
    disableTimer = null;
  }
  lastPose = null;
  lastDebouncedPose = null;
  poseDebounceMs = 1000;
  minLayingDurationMs = 30_000;
}
