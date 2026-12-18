/**
 * Shared route identifiers for the OyasumiVR NSH 0.10.1 desktop shell.
 * Mirrors upstream Angular AppRoutingModule paths 1:1.
 */
export type RouteId =
  | "overview"
  | "sleepDetection"
  | "deviceManager"
  | "deviceDetail"
  | "oscAutomations"
  | "sleepAnimations"
  | "powerAutomations"
  | "gpuAutomations"
  | "systemMicMuteAutomations"
  | "audioVolumeAutomations"
  | "statusAutomations"
  | "vrchatMicMuteAutomations"
  | "vrchatAvatarAutomations"
  | "vrchatGroupAutomations"
  | "runAutomations"
  | "brightnessAutomations"
  | "frameLimitAutomations"
  | "resolutionAutomations"
  | "chaperoneAutomations"
  | "autoInviteRequestAccept"
  | "shutdownAutomations"
  | "nightmareDetection"
  | "hmdAutomations"
  | "joinNotifications"
  | "settingsGeneral"
  | "settingsNotifications"
  | "settingsHotkeys"
  | "settingsOsc"
  | "settingsUpdates"
  | "settingsIntegrations"
  | "settingsTranslationAndData"
  | "settingsTroubleshooting"
  | "about"
  | "translationLoader"
  | "translationEditor";

export interface RouteState {
  id: RouteId;
  deviceId?: string;
}
