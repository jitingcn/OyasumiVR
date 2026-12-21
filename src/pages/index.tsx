import type { RouteId, RouteState } from "../contracts/routes";
import { OverviewPage, SleepDetectionPage } from "./core";
import {
  BrightnessAutomationsPage,
  ChaperoneAutomationsPage,
  DeviceDetailPage,
  DeviceManagerPage,
  FrameLimiterPage,
  HmdAutomationsPage,
  ResolutionAutomationsPage,
} from "./devices-display";
import {
  AudioVolumeAutomationsPage,
  GpuAutomationsPage,
  NightmareDetectionPage,
  PowerAutomationsPage,
  RunAutomationsPage,
  ShutdownAutomationsPage,
  SystemMicMuteAutomationsPage,
} from "./power-system";
import {
  SettingsGeneralPage,
  SettingsHotkeysPage,
  SettingsIntegrationsPage,
  SettingsNotificationsPage,
  SettingsOscPage,
  SettingsTranslationAndDataPage,
  SettingsTroubleshootingPage,
  SettingsUpdatesPage,
} from "./settings";
import { AboutPage, TranslationEditorPage, TranslationLoaderPage } from "./tools";
import {
  InviteAutomationsPage,
  JoinNotificationsPage,
  OscAutomationsPage,
  SleepAnimationsPage,
  StatusAutomationsPage,
  VrchatAvatarAutomationsPage,
  VrchatGroupAutomationsPage,
  VrchatMicMuteAutomationsPage,
} from "./vrchat-osc";

export * from "./core";
export * from "./devices-display";
export * from "./power-system";
export * from "./settings";
export * from "./tools";
export * from "./vrchat-osc";

export interface RouteViewProps {
  route: RouteState;
  onNavigate: (id: RouteId, deviceId?: string) => void;
}

/** Exhaustive router component mapping all 35 `RouteId` views to their NSH 0.10.1 pages. */
export function RouteView(props: RouteViewProps) {
  const renderRoute = () => {
    const route = props.route;
    switch (route.id) {
      case "overview":
        return <OverviewPage onNavigate={props.onNavigate} />;
      case "sleepDetection":
        return <SleepDetectionPage onNavigate={props.onNavigate} />;
      case "deviceManager":
        return <DeviceManagerPage onOpenDevice={(deviceId) => props.onNavigate("deviceDetail", deviceId)} />;
      case "deviceDetail":
        return (
          <DeviceDetailPage
            deviceId={route.deviceId}
            onBack={() => props.onNavigate("deviceManager")}
          />
        );
      case "brightnessAutomations":
        return <BrightnessAutomationsPage />;
      case "hmdAutomations":
        return (
          <HmdAutomationsPage
            onOpenDevice={(deviceId) => props.onNavigate("deviceDetail", deviceId)}
          />
        );
      case "resolutionAutomations":
        return <ResolutionAutomationsPage />;
      case "chaperoneAutomations":
        return <ChaperoneAutomationsPage />;
      case "frameLimitAutomations":
        return <FrameLimiterPage />;
      case "powerAutomations":
        return <PowerAutomationsPage />;
      case "gpuAutomations":
        return <GpuAutomationsPage />;
      case "shutdownAutomations":
        return <ShutdownAutomationsPage />;
      case "systemMicMuteAutomations":
        return <SystemMicMuteAutomationsPage />;
      case "audioVolumeAutomations":
        return <AudioVolumeAutomationsPage />;
      case "nightmareDetection":
        return <NightmareDetectionPage onNavigate={props.onNavigate} />;
      case "runAutomations":
        return <RunAutomationsPage />;
      case "oscAutomations":
        return <OscAutomationsPage />;
      case "sleepAnimations":
        return <SleepAnimationsPage />;
      case "statusAutomations":
        return <StatusAutomationsPage />;
      case "autoInviteRequestAccept":
        return <InviteAutomationsPage />;
      case "joinNotifications":
        return <JoinNotificationsPage />;
      case "vrchatMicMuteAutomations":
        return <VrchatMicMuteAutomationsPage />;
      case "vrchatAvatarAutomations":
        return <VrchatAvatarAutomationsPage />;
      case "vrchatGroupAutomations":
        return <VrchatGroupAutomationsPage />;
      case "settingsGeneral":
        return <SettingsGeneralPage onNavigate={props.onNavigate} />;
      case "settingsNotifications":
        return <SettingsNotificationsPage onNavigate={props.onNavigate} />;
      case "settingsHotkeys":
        return <SettingsHotkeysPage onNavigate={props.onNavigate} />;
      case "settingsOsc":
        return <SettingsOscPage onNavigate={props.onNavigate} />;
      case "settingsUpdates":
        return <SettingsUpdatesPage onNavigate={props.onNavigate} />;
      case "settingsIntegrations":
        return <SettingsIntegrationsPage onNavigate={props.onNavigate} />;
      case "settingsTranslationAndData":
        return <SettingsTranslationAndDataPage onNavigate={props.onNavigate} />;
      case "settingsTroubleshooting":
        return <SettingsTroubleshootingPage onNavigate={props.onNavigate} />;
      case "about":
        return <AboutPage />;
      case "translationLoader":
        return <TranslationLoaderPage />;
      case "translationEditor":
        return <TranslationEditorPage />;
      default: {
        const exhaustive: never = route.id;
        return exhaustive;
      }
    }
  };

  return <>{renderRoute()}</>;
}
