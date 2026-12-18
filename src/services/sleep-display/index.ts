import {
  initBrightnessCctAutomationService,
  resetBrightnessCctAutomationForTest,
  type BrightnessCctAutomationInitOptions,
} from "./brightness-cct-automation";
import { resetTransitionStepMs } from "./brightness-transition";
import { initCctControlService, resetCctControlForTest } from "./cct-control";
import {
  initHardwareBrightnessControl,
  resetHardwareBrightnessControlForTest,
} from "./hardware-brightness";
import {
  acquireDisplayRuntimeBridge,
  resetDisplayRuntimeStateForTest,
} from "./runtime-state";
import {
  initSimpleBrightnessService,
  resetSimpleBrightnessForTest,
} from "./simple-brightness";
import { initSleepService, resetSleepServiceForTest } from "./sleep";
import {
  initSleepDetectionAutomations,
  resetSleepDetectionAutomationsForTest,
} from "./sleep-detection-automations";
import { initSleepPreparationService } from "./sleep-preparation";
import {
  initSoftwareBrightnessService,
  resetSoftwareBrightnessForTest,
} from "./software-brightness";

export * from "./brightness-cct-automation";
export * from "./brightness-transition";
export * from "./cct-control";
export * from "./hardware-brightness";
export * from "./runtime-state";
export * from "./simple-brightness";
export * from "./sleep";
export * from "./sleep-detection-automations";
export * from "./sleep-preparation";
export * from "./software-brightness";

export interface SleepDisplayInitOptions {
  hardwareBrightness?: { bsbPollIntervalMs?: number };
  brightnessCctAutomation?: BrightnessCctAutomationInitOptions;
}

export function initSleepDisplayServices(options?: SleepDisplayInitOptions): () => void {
  const cleanups: Array<() => void> = [
    acquireDisplayRuntimeBridge(),
    initSleepService(),
    initSleepPreparationService(),
    initSleepDetectionAutomations(),
    initSoftwareBrightnessService(),
    initHardwareBrightnessControl(options?.hardwareBrightness),
    initSimpleBrightnessService(),
    initCctControlService(),
    initBrightnessCctAutomationService(options?.brightnessCctAutomation),
  ];

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i--) {
      cleanups[i]();
    }
  };
}

export function resetSleepDisplayForTest(): void {
  resetBrightnessCctAutomationForTest();
  resetCctControlForTest();
  resetSimpleBrightnessForTest();
  resetHardwareBrightnessControlForTest();
  resetSoftwareBrightnessForTest();
  resetSleepDetectionAutomationsForTest();
  resetSleepServiceForTest();
  resetDisplayRuntimeStateForTest();
  resetTransitionStepMs();
}
