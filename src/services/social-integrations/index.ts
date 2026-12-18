export * from "./debug-report";
export * from "./discord";
export * from "./fbt-avatar-reload-workaround";
export * from "./invite-automations";
export * from "./join-notifications";
export * from "./message-center";
export * from "./mqtt";
export * from "./nightmare-detection-automation";
export * from "./notifications";
export * from "./osc";
export * from "./osc-control";
export * from "./osc-general-automations";
export * from "./overlay-sync";
export * from "./pulsoid";
export * from "./sleeping-animations-automation";
export * from "./status-automations";
export * from "./telemetry";
export * from "./vrchat-api";
export * from "./vrchat-avatar-automations";
export * from "./vrchat-group-automations";
export * from "./vrchat-log";
export * from "./vrchat-mic-mute-automation";

import { initDiscordService, resetDiscordForTest } from "./discord";
import {
  initFbtAvatarReloadWorkaround,
  resetFbtAvatarReloadWorkaroundForTest,
} from "./fbt-avatar-reload-workaround";
import { initInviteAutomations, resetInviteAutomationsForTest } from "./invite-automations";
import { initJoinNotifications, resetJoinNotificationsForTest } from "./join-notifications";
import { resetMessageCenterForTest } from "./message-center";
import { initMqttService, resetMqttForTest } from "./mqtt";
import {
  initNightmareDetectionAutomation,
  resetNightmareDetectionForTest,
} from "./nightmare-detection-automation";
import { initNotificationsService, resetNotificationsForTest } from "./notifications";
import { initOscService, resetOscServiceForTest } from "./osc";
import { initOscControlService, resetOscControlForTest } from "./osc-control";
import {
  initOscGeneralAutomations,
  resetOscGeneralAutomationsForTest,
} from "./osc-general-automations";
import { initOverlaySyncService, resetOverlaySyncForTest } from "./overlay-sync";
import { initPulsoidService, resetPulsoidForTest } from "./pulsoid";
import {
  initSleepingAnimationsAutomation,
  resetSleepingAnimationsForTest,
} from "./sleeping-animations-automation";
import {
  initStatusChangeForPlayerCountAutomation,
  initStatusChangeGeneralEventsAutomation,
  resetStatusChangeForPlayerCountForTest,
  resetStatusChangeGeneralEventsForTest,
} from "./status-automations";
import { initTelemetryService, resetTelemetryForTest } from "./telemetry";
import {
  initVrchatService,
  resetVrchatAuthForTest,
  resetVrchatServiceForTest,
  resetVrchatSocketForTest,
} from "./vrchat-api";
import {
  initVrchatAvatarAutomations,
  resetVrchatAvatarAutomationsForTest,
} from "./vrchat-avatar-automations";
import {
  initVrchatGroupAutomations,
  resetVrchatGroupAutomationsForTest,
} from "./vrchat-group-automations";
import { initVrchatLogService, resetVrchatLogForTest } from "./vrchat-log";
import {
  initVrchatMicMuteAutomation,
  resetVrchatMicMuteAutomationForTest,
} from "./vrchat-mic-mute-automation";
import { initVrcxService, resetVrcxForTest } from "./vrcx";
import { resetDebugReportForTest } from "./debug-report";

/** Initializes all Social, VRChat, OSC, Pulsoid, MQTT, Discord, VRCX, and Overlay Sync services. */
export async function initSocialIntegrationServices(): Promise<() => void> {
  const cleanups: Array<() => void> = [];
  await initTelemetryService();
  initNotificationsService();
  await initOscService();
  await initOscControlService();
  initOscGeneralAutomations();
  initSleepingAnimationsAutomation();
  initFbtAvatarReloadWorkaround();
  await initVrchatLogService();
  await initVrchatService();
  initVrchatAvatarAutomations();
  initVrchatGroupAutomations();
  initVrchatMicMuteAutomation();
  initStatusChangeForPlayerCountAutomation();
  initStatusChangeGeneralEventsAutomation();
  initInviteAutomations();
  initJoinNotifications();
  await initPulsoidService();
  initNightmareDetectionAutomation();
  cleanups.push(initMqttService());
  cleanups.push(initDiscordService());
  cleanups.push(initVrcxService());
  cleanups.push(initOverlaySyncService());
  return () => {
    for (const stop of cleanups) stop();
  };
}

/** Resets all social-integration services and listeners between headless tests. */
export function resetSocialIntegrationsForTest(): void {
  resetOverlaySyncForTest();
  resetMessageCenterForTest();
  resetMqttForTest();
  resetDiscordForTest();
  resetVrcxForTest();
  resetDebugReportForTest();
  resetNightmareDetectionForTest();
  resetPulsoidForTest();
  resetJoinNotificationsForTest();
  resetInviteAutomationsForTest();
  resetStatusChangeForPlayerCountForTest();
  resetStatusChangeGeneralEventsForTest();
  resetVrchatMicMuteAutomationForTest();
  resetVrchatGroupAutomationsForTest();
  resetVrchatAvatarAutomationsForTest();
  resetVrchatLogForTest();
  resetVrchatServiceForTest();
  resetVrchatSocketForTest();
  resetVrchatAuthForTest();
  resetFbtAvatarReloadWorkaroundForTest();
  resetSleepingAnimationsForTest();
  resetOscGeneralAutomationsForTest();
  resetOscControlForTest();
  resetOscServiceForTest();
  resetNotificationsForTest();
  resetTelemetryForTest();
}
