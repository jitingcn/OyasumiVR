import {
  automationConfigs,
  onSleepModeChange,
  onSleepPreparation,
} from "../foundation";
import { queueOscScript } from "./osc";

let unsubSleep: (() => void) | null = null;
let unsubPrep: (() => void) | null = null;

export function initOscGeneralAutomations(): void {
  if (!unsubSleep) {
    unsubSleep = onSleepModeChange((transition) => {
      const config = automationConfigs().OSC_GENERAL;
      if (!config.enabled) return;
      if (transition.enabled && config.onSleepModeEnable) {
        void queueOscScript(config.onSleepModeEnable, "OSC_GENERAL_ON_SLEEP_MODE_ENABLE");
      } else if (!transition.enabled && config.onSleepModeDisable) {
        void queueOscScript(config.onSleepModeDisable, "OSC_GENERAL_ON_SLEEP_MODE_DISABLE");
      }
    });
  }

  if (!unsubPrep) {
    unsubPrep = onSleepPreparation(() => {
      const config = automationConfigs().OSC_GENERAL;
      if (!config.enabled || !config.onSleepPreparation) return;
      void queueOscScript(config.onSleepPreparation, "OSC_GENERAL_ON_SLEEP_PREPARATION");
    });
  }
}

export function resetOscGeneralAutomationsForTest(): void {
  unsubSleep?.();
  unsubSleep = null;
  unsubPrep?.();
  unsubPrep = null;
}
