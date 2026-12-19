import { effect, signal } from "nsh";
import type { SleepingAnimationsAutomationConfig } from "../../models/automations";
import { OSC_SCRIPT_VERSION, type OscScript } from "../../models/osc-script";
import { SLEEPING_ANIMATION_PRESETS } from "../../models/sleeping-animation-presets";
import type { SleepingPose } from "../../models/sleeping-pose";
import { getOscScriptDuration } from "../../utils/osc-script-utils";
import {
  automationConfigs,
  invokeCore,
  onCoreEvent,
  onSleepModeChange,
  sleepMode,
} from "../foundation";
import { queueOscScript } from "./osc";

export const currentSleepingPose = signal<SleepingPose>("UNKNOWN");

const activeSignal = signal(false);
let poseEffectInstalled = false;
let initialized = false;
let lastEnabled = false;
let lastPoseApplied: SleepingPose | null = null;
const unsubscribers: Array<() => void> = [];

function resolvePoseScripts(
  config: SleepingAnimationsAutomationConfig
): SleepingAnimationsAutomationConfig["oscScripts"] {
  const preset =
    config.preset && config.preset !== "CUSTOM"
      ? SLEEPING_ANIMATION_PRESETS.find((p) => p.id === config.preset)
      : undefined;
  return {
    ...(preset?.oscScripts ?? {}),
    ...config.oscScripts,
  };
}

export function buildSleepingPoseOscScript(
  pose: SleepingPose,
  config: SleepingAnimationsAutomationConfig
): OscScript {
  const scripts = resolvePoseScripts(config);
  const combined: OscScript = {
    version: OSC_SCRIPT_VERSION,
    commands: [],
  };

  const enableFootUnlock = Boolean(config.releaseFootLockOnPoseChange && scripts.FOOT_UNLOCK);
  const enableFootLock = Boolean(config.releaseFootLockOnPoseChange && scripts.FOOT_LOCK);

  if (enableFootUnlock && scripts.FOOT_UNLOCK) {
    combined.commands.push(...scripts.FOOT_UNLOCK.commands);
  }

  let poseDuration = 0;
  const poseScript = scripts[pose];
  if (poseScript) {
    poseDuration = getOscScriptDuration(poseScript);
    combined.commands.push(...poseScript.commands);
  }

  if (enableFootLock && scripts.FOOT_LOCK) {
    const remainder = config.footLockReleaseWindow - poseDuration;
    if (remainder > 0) {
      combined.commands.push({ type: "SLEEP", duration: remainder });
    }
    combined.commands.push(...scripts.FOOT_LOCK.commands);
  }

  return combined;
}

export async function applySleepingPoseAnimation(pose: SleepingPose): Promise<boolean> {
  const config = automationConfigs().SLEEPING_ANIMATIONS;
  if (!config.enabled) return false;
  if (config.onlyIfSleepModeEnabled && !sleepMode()) return false;

  const script = buildSleepingPoseOscScript(pose, config);
  if (script.commands.length === 0) return false;

  lastPoseApplied = pose;
  await queueOscScript(script, "SLEEPING_ANIMATION_AUTOMATION_POSE_CHANGE");
  return true;
}

export async function forceSleepingPose(pose: SleepingPose): Promise<void> {
  await invokeCore("sleeping_pose_force", { pose }).catch(() => undefined);
  currentSleepingPose.set(pose);
}

export async function retriggerSleepingAnimations(): Promise<boolean> {
  return applySleepingPoseAnimation(currentSleepingPose());
}

function handlePoseUpdate(rawPose: unknown): void {
  const pose =
    typeof rawPose === "string"
      ? (rawPose as SleepingPose)
      : rawPose && typeof rawPose === "object" && "pose" in rawPose
        ? ((rawPose as { pose: SleepingPose }).pose)
        : null;
  if (!pose) return;
  currentSleepingPose.set(pose);
}

export async function initSleepingAnimationsAutomation(): Promise<void> {
  activeSignal.set(true);
  lastEnabled = automationConfigs().SLEEPING_ANIMATIONS.enabled;

  if (!initialized) {
    initialized = true;
    unsubscribers.push(
      onCoreEvent<SleepingPose>("sleeping-pose-update-event", handlePoseUpdate),
      onCoreEvent<SleepingPose | { pose: SleepingPose }>("sleeping_pose_changed", handlePoseUpdate),
      onCoreEvent<SleepingPose | { pose: SleepingPose }>("SLEEPING_POSE_CHANGED", handlePoseUpdate),
      onSleepModeChange((transition) => {
        const config = automationConfigs().SLEEPING_ANIMATIONS;
        const scripts = resolvePoseScripts(config);
        if (transition.enabled) {
          if (config.lockFeetOnSleepModeEnable && scripts.FOOT_LOCK) {
            void queueOscScript(scripts.FOOT_LOCK, "SLEEPING_ANIMATION_FOOT_LOCK");
          }
          if (config.enabled) {
            void applySleepingPoseAnimation(currentSleepingPose());
          }
        } else {
          if (config.unlockFeetOnSleepModeDisable && scripts.FOOT_UNLOCK) {
            void queueOscScript(scripts.FOOT_UNLOCK, "SLEEPING_ANIMATION_FOOT_UNLOCK");
          }
        }
      })
    );
  }

  if (!poseEffectInstalled) {
    poseEffectInstalled = true;
    effect(() => {
      if (!activeSignal()) return;
      const pose = currentSleepingPose();
      const config = automationConfigs().SLEEPING_ANIMATIONS;

      if (lastEnabled && !config.enabled && config.unlockFeetOnAutomationDisable) {
        const scripts = resolvePoseScripts(config);
        if (scripts.FOOT_UNLOCK) {
          void queueOscScript(scripts.FOOT_UNLOCK, "SLEEPING_ANIMATION_FOOT_UNLOCK");
        }
      }
      const newlyEnabled = !lastEnabled && config.enabled;
      lastEnabled = config.enabled;

      if (!config.enabled) return;
      if (config.onlyIfSleepModeEnabled && !sleepMode()) return;
      if (pose !== lastPoseApplied || newlyEnabled) {
        void applySleepingPoseAnimation(pose);
      }
    });
  }

  try {
    const pose = await invokeCore<SleepingPose>("sleeping_pose_get");
    if (typeof pose === "string") {
      currentSleepingPose.set(pose);
    }
  } catch {
    // Ignore when backend command handler is absent.
  }
}

export function resetSleepingAnimationsForTest(): void {
  activeSignal.set(false);
  initialized = false;
  while (unsubscribers.length > 0) {
    unsubscribers.pop()?.();
  }
  currentSleepingPose.set("UNKNOWN");
  lastEnabled = false;
  lastPoseApplied = null;
}
