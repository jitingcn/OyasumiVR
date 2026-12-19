import { onCoreEvent, triggerSleepPreparation } from "../foundation";

export {
  computeSleepPreparationAvailable,
  onSleepPreparation,
  SLEEP_PREPARATION_TIMEOUT_MS,
  sleepPreparationAvailable,
  sleepPreparationCount,
  sleepPreparationTimedOut,
  triggerSleepPreparation,
  triggerSleepPreparation as prepareForSleep,
} from "../foundation";

export function initSleepPreparationService(): () => void {
  return onCoreEvent("prepareForSleep", () => {
    triggerSleepPreparation();
  });
}
