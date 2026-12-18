import { computed, effect, signal, untracked } from "nsh";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type AudioDevice,
  type EventLogChangedSystemMicMuteState,
  type EventLogFailure,
  type SystemMicMuteControllerBindingBehavior,
} from "../../models";
import {
  automationConfigs,
  invokeCore,
  logEvent,
  onCoreEvent,
  onSleepModeChange,
  onSleepPreparation,
  updateAutomationConfig,
} from "../foundation";
import {
  getAudioDeviceForPersistentId,
  setAudioDeviceMute,
  setHardwareMicActivationThreshold,
  setHardwareMicActivityEnabled,
  setMicActivityDeviceId,
} from "./audio-device";
import { registerOpenvrActionHandler } from "./openvr-input";

export const systemMicDevice = computed<AudioDevice | null>(() => {
  const persistentId = automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS.audioDevicePersistentId;
  return getAudioDeviceForPersistentId(persistentId);
});

export const systemMicMuted = computed<boolean | null>(() => systemMicDevice()?.mute ?? null);
export const systemMicVoiceActive = signal<boolean>(false);
export const effectiveMicControllerBehavior = signal<SystemMicMuteControllerBindingBehavior>(
  AUTOMATION_CONFIGS_DEFAULT.SYSTEM_MIC_MUTE_AUTOMATIONS.controllerBindingBehavior
);

let lastSyncedOverlayMicActive: boolean | null = null;
let lastSyncedDeviceId: string | null | undefined = undefined;
let lastSyncedVoiceMode: string | null = null;
let lastSyncedThreshold: number | null = null;
let lastConfiguredBehavior: SystemMicMuteControllerBindingBehavior | null = null;
let buttonPressed = false;
let unsubscribers: Array<() => void> = [];
let initialized = false;
let effectRegistered = false;
const activeEpoch = signal(0);

function syncOverlayMicActive(): void {
  const muted = systemMicMuted();
  const voiceActive = systemMicVoiceActive();
  const active = muted === null ? voiceActive : !muted;
  if (lastSyncedOverlayMicActive === active) return;
  lastSyncedOverlayMicActive = active;
  void invokeCore("overlay_set_mic_active", { active }).catch(() => {});
}

export async function setSystemMicMute(
  muted: boolean,
  reason?: EventLogChangedSystemMicMuteState["reason"]
): Promise<{ muted: boolean; device: AudioDevice } | null> {
  const device = systemMicDevice();
  if (!device) return null;

  const applied = await setAudioDeviceMute(device.id, muted);
  const failure: EventLogFailure | undefined = applied ? undefined : "UNKNOWN";

  if (applied) {
    lastSyncedOverlayMicActive = null;
    syncOverlayMicActive();
  }

  if (reason) {
    logEvent({
      type: "changedSystemMicMuteState",
      muted,
      deviceName: device.name,
      reason,
      failure,
    });
  }
  return applied;
}

export async function toggleSystemMicMute(): Promise<boolean | null> {
  const current = systemMicMuted();
  if (current === null) return null;
  const result = await setSystemMicMute(!current);
  return result ? result.muted : null;
}

export function setDefaultMicControllerBehavior(
  behavior: SystemMicMuteControllerBindingBehavior
): void {
  effectiveMicControllerBehavior.set(behavior);
  updateAutomationConfig("SYSTEM_MIC_MUTE_AUTOMATIONS", {
    controllerBindingBehavior: behavior,
  });
}

function applyControllerBehaviorAutomation(
  behavior: SystemMicMuteControllerBindingBehavior | "NONE",
  reason: EventLogChangedSystemMicMuteState["reason"]
): void {
  if (behavior === "NONE" || behavior === effectiveMicControllerBehavior()) return;
  effectiveMicControllerBehavior.set(behavior);
  logEvent({
    type: "changedSystemMicControllerButtonBehavior",
    behavior,
    reason,
  });
  if (
    automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS.controllerBinding &&
    behavior === "PUSH_TO_TALK"
  ) {
    void setSystemMicMute(!buttonPressed);
  }
}

async function applySleepStateAutomation(
  option: "MUTE" | "UNMUTE" | "NONE",
  reason: EventLogChangedSystemMicMuteState["reason"]
): Promise<void> {
  if (option === "NONE") return;
  await setSystemMicMute(option === "MUTE", reason);
}

async function handleControllerMuteButton(pressed: boolean): Promise<void> {
  const cfg = automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS;
  if (!cfg.enabled || !cfg.controllerBinding) return;
  buttonPressed = pressed;
  const behavior = effectiveMicControllerBehavior();
  const volume = cfg.muteSoundVolume / 100;

  if (behavior === "TOGGLE") {
    const current = systemMicMuted();
    if (current === null || !pressed) return;
    if (volume > 0) {
      await invokeCore("play_sound", {
        name: current ? "mic_unmute" : "mic_mute",
        volume,
      }).catch(() => {});
    }
    await setSystemMicMute(!current);
    return;
  }

  if (behavior === "PUSH_TO_TALK") {
    if (volume > 0) {
      await invokeCore("play_sound", {
        name: pressed ? "mic_unmute" : "mic_mute",
        volume,
      }).catch(() => {});
    }
    await setSystemMicMute(!pressed);
  }
}

function ensureSettingsSyncEffect(): void {
  if (effectRegistered) return;
  effectRegistered = true;
  effect(() => {
    if (activeEpoch() === 0) return;
    const cfg = automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS;
    const device = systemMicDevice();
    const muted = systemMicMuted();
    const voiceActive = systemMicVoiceActive();
    void muted;
    void voiceActive;

    untracked(() => {
      if (lastSyncedVoiceMode !== cfg.voiceActivationMode) {
        lastSyncedVoiceMode = cfg.voiceActivationMode;
        void setHardwareMicActivityEnabled(cfg.voiceActivationMode === "HARDWARE").catch(() => {});
      }
      if (lastSyncedThreshold !== cfg.hardwareVoiceActivationThreshold) {
        lastSyncedThreshold = cfg.hardwareVoiceActivationThreshold;
        void setHardwareMicActivationThreshold(cfg.hardwareVoiceActivationThreshold / 100).catch(
          () => {}
        );
      }
      const nextDeviceId = device?.id ?? null;
      if (lastSyncedDeviceId !== nextDeviceId) {
        lastSyncedDeviceId = nextDeviceId;
        void setMicActivityDeviceId(nextDeviceId).catch(() => {});
      }
      if (lastConfiguredBehavior !== cfg.controllerBindingBehavior) {
        lastConfiguredBehavior = cfg.controllerBindingBehavior;
        queueMicrotask(() => {
          effectiveMicControllerBehavior.set(cfg.controllerBindingBehavior);
        });
      }
      syncOverlayMicActive();
    });
  });
}

export function initSystemMicMuteAutomationService(): void {
  if (initialized) return;
  initialized = true;
  ensureSettingsSyncEffect();

  const cfg = automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS;
  effectiveMicControllerBehavior.set(cfg.controllerBindingBehavior);
  lastConfiguredBehavior = cfg.controllerBindingBehavior;

  const handleMicActivity = (payload: unknown) => {
    if (payload && typeof payload === "object" && "active" in payload) {
      const active = Boolean((payload as { active: boolean }).active);
      systemMicVoiceActive.set(active);
      syncOverlayMicActive();
    }
  };

  unsubscribers = [
    onSleepModeChange((transition) => {
      const current = automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS;
      if (!current.enabled) return;
      const reason = transition.enabled ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED";
      const behavior = transition.enabled
        ? current.onSleepModeEnableControllerBindingBehavior
        : current.onSleepModeDisableControllerBindingBehavior;
      applyControllerBehaviorAutomation(behavior, reason);
      const muteOpt = transition.enabled
        ? current.onSleepModeEnableState
        : current.onSleepModeDisableState;
      void applySleepStateAutomation(muteOpt, reason);
    }),
    onSleepPreparation(() => {
      const current = automationConfigs().SYSTEM_MIC_MUTE_AUTOMATIONS;
      if (!current.enabled) return;
      applyControllerBehaviorAutomation(
        current.onSleepPreparationControllerBindingBehavior,
        "SLEEP_PREPARATION"
      );
      void applySleepStateAutomation(current.onSleepPreparationState, "SLEEP_PREPARATION");
    }),
    registerOpenvrActionHandler("TOGGLE_SYSTEM_MIC_MUTE", ({ pressed }) => {
      return handleControllerMuteButton(pressed);
    }),
    onCoreEvent("microphone-activity-event", handleMicActivity),
    onCoreEvent("mic-level-event", handleMicActivity),
  ];

  activeEpoch.update((n) => n + 1);
}

export function resetSystemMicMuteAutomationForTest(): void {
  activeEpoch.set(0);
  initialized = false;
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  lastSyncedOverlayMicActive = null;
  lastSyncedDeviceId = undefined;
  lastSyncedVoiceMode = null;
  lastSyncedThreshold = null;
  lastConfiguredBehavior = null;
  buttonPressed = false;
  systemMicVoiceActive.set(false);
  effectiveMicControllerBehavior.set(
    AUTOMATION_CONFIGS_DEFAULT.SYSTEM_MIC_MUTE_AUTOMATIONS.controllerBindingBehavior
  );
}
