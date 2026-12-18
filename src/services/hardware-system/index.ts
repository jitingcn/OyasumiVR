import {
  initAudioDeviceService,
  resetAudioDeviceForTest,
} from "./audio-device";
import {
  initAudioDeviceAutomationsService,
  resetAudioDeviceAutomationsForTest,
} from "./audio-device-automations";
import {
  initBigscreenBeyondService,
  resetBigscreenBeyondForTest,
} from "./bigscreen-beyond-automations";
import {
  initDeviceManagerService,
  resetDeviceManagerForTest,
} from "./device-manager";
import {
  initElevatedSidecarService,
  resetElevatedSidecarForTest,
} from "./elevated-sidecar";
import {
  initFadeDistanceAutomationService,
  resetFadeDistanceAutomationForTest,
} from "./fade-distance-automation";
import {
  initFrameLimiterService,
  resetFrameLimiterForTest,
} from "./frame-limiter";
import {
  initGpuAutomationsService,
  resetGpuAutomationsForTest,
} from "./gpu-automations";
import {
  initHotkeysService,
  resetHotkeysForTest,
} from "./hotkeys";
import {
  initLighthouseService,
  resetLighthouseForTest,
} from "./lighthouse";
import {
  initLighthouseConsoleService,
  resetLighthouseConsoleForTest,
} from "./lighthouse-console";
import {
  initNvmlService,
  resetNvmlForTest,
} from "./nvml";
import { resetOpenhouseForTest } from "./openhouse";
import {
  initOpenvrService,
  resetOpenvrForTest,
} from "./openvr";
import {
  initOpenvrInputService,
  resetOpenvrInputForTest,
} from "./openvr-input";
import {
  initPowerAutomations,
  resetPowerAutomationsForTest,
} from "./power-automations";
import {
  initQuitWithSteamvrService,
  resetQuitWithSteamvrForTest,
} from "./quit-with-steamvr";
import {
  initRenderResolutionAutomationService,
  resetRenderResolutionAutomationForTest,
} from "./render-resolution-automation";
import {
  initRunAutomationsService,
  resetRunAutomationsForTest,
} from "./run-automations";
import {
  initShutdownAutomationsService,
  resetShutdownAutomationsForTest,
} from "./shutdown-automations";
import {
  initSteamService,
  resetSteamForTest,
} from "./steam";
import {
  initSteamFrameService,
  resetSteamFrameForTest,
} from "./steam-frame";
import {
  initSystemMicMuteAutomationService,
  resetSystemMicMuteAutomationForTest,
} from "./system-mic-mute-automation";
import {
  initSystemTrayService,
  resetSystemTrayForTest,
} from "./system-tray";
import {
  initUpdaterService,
  resetUpdaterForTest,
} from "./updater";

export * from "./audio-device";
export * from "./audio-device-automations";
export * from "./bigscreen-beyond-automations";
export * from "./device-manager";
export * from "./elevated-sidecar";
export * from "./fade-distance-automation";
export * from "./frame-limiter";
export * from "./gpu-automations";
export * from "./hotkeys";
export * from "./lighthouse";
export * from "./lighthouse-console";
export * from "./nvml";
export * from "./openhouse";
export * from "./openvr";
export * from "./openvr-input";
export * from "./power-automations";
export * from "./quit-with-steamvr";
export * from "./render-resolution-automation";
export * from "./run-automations";
export * from "./shutdown-automations";
export * from "./steam";
export * from "./steam-frame";
export * from "./system-mic-mute-automation";
export * from "./system-tray";
export * from "./updater";

export async function initHardwareSystemServices(): Promise<void> {
  await Promise.all([
    initOpenvrService(),
    initLighthouseService(),
    initElevatedSidecarService(),
    initAudioDeviceService(),
    initSteamService(),
  ]);

  initOpenvrInputService();
  await Promise.all([
    initLighthouseConsoleService(),
    initSteamFrameService(),
    initNvmlService(),
    initBigscreenBeyondService(),
  ]);

  initDeviceManagerService();
  initGpuAutomationsService();
  await initPowerAutomations();
  initShutdownAutomationsService();
  initAudioDeviceAutomationsService();
  initSystemMicMuteAutomationService();
  initFrameLimiterService();
  initRenderResolutionAutomationService();
  initFadeDistanceAutomationService();
  initRunAutomationsService();
  initSystemTrayService();
  initQuitWithSteamvrService();
  await Promise.all([initHotkeysService(), initUpdaterService()]);
}

export function resetHardwareSystemForTest(): void {
  resetHotkeysForTest();
  resetQuitWithSteamvrForTest();
  resetSystemTrayForTest();
  resetUpdaterForTest();
  resetSteamForTest();
  resetRunAutomationsForTest();
  resetFadeDistanceAutomationForTest();
  resetRenderResolutionAutomationForTest();
  resetFrameLimiterForTest();
  resetSystemMicMuteAutomationForTest();
  resetAudioDeviceAutomationsForTest();
  resetAudioDeviceForTest();
  resetShutdownAutomationsForTest();
  resetPowerAutomationsForTest();
  resetGpuAutomationsForTest();
  resetNvmlForTest();
  resetElevatedSidecarForTest();
  resetBigscreenBeyondForTest();
  resetDeviceManagerForTest();
  resetSteamFrameForTest();
  resetOpenhouseForTest();
  resetLighthouseConsoleForTest();
  resetLighthouseForTest();
  resetOpenvrInputForTest();
  resetOpenvrForTest();
}
