import { signal } from "nsh";
import {
  AUTOMATION_CONFIGS_DEFAULT,
  type AutomationConfigs,
  type AutomationType,
} from "../../models";
import { deepClone } from "../../utils/object-utils";
import { getStoreKey, setStoreKey } from "./store";

/** Reactive `AutomationConfigs` signal synchronized with `settings.dat`. */
export const automationConfigs = signal<AutomationConfigs>(deepClone(AUTOMATION_CONFIGS_DEFAULT));

/** Hydrates `AUTOMATION_CONFIGS` from the migrated persistent store. */
export function initAutomationConfigs(): AutomationConfigs {
  const loaded = getStoreKey<AutomationConfigs>(
    "settings",
    "AUTOMATION_CONFIGS",
    AUTOMATION_CONFIGS_DEFAULT
  );
  const merged: AutomationConfigs = {
    ...deepClone(AUTOMATION_CONFIGS_DEFAULT),
    ...loaded,
  };
  automationConfigs.set(merged);
  return merged;
}

/** Updates a single automation section by key and persists `AUTOMATION_CONFIGS`. */
export function updateAutomationConfig<K extends AutomationType>(
  automationId: K,
  patch: Partial<AutomationConfigs[K]>
): AutomationConfigs[K] {
  const current = automationConfigs();
  const updatedSection = {
    ...current[automationId],
    ...patch,
  } as AutomationConfigs[K];
  const next: AutomationConfigs = {
    ...current,
    [automationId]: updatedSection,
  };
  automationConfigs.set(next);
  setStoreKey("settings", "AUTOMATION_CONFIGS", next);
  return updatedSection;
}

/** Replaces the complete `AutomationConfigs` object (used on reset/restore/tests). */
export function resetAutomationConfigs(next?: AutomationConfigs): void {
  automationConfigs.set(deepClone(next ?? AUTOMATION_CONFIGS_DEFAULT));
}
