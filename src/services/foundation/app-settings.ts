import { signal } from "nsh";
import { setAppLocale } from "../../i18n";
import {
  APP_SETTINGS_DEFAULT,
  type AppSettings,
  type OneTimeFlag,
} from "../../models";
import { deepClone } from "../../utils/object-utils";
import { getStoreKey, setStoreKey } from "./store";

/** Reactive `AppSettings` signal synchronized with `settings.dat`. */
export const appSettings = signal<AppSettings>(deepClone(APP_SETTINGS_DEFAULT));

/** Loads `APP_SETTINGS` from the persistent store and syncs the active UI locale. */
export function initAppSettings(): AppSettings {
  const loaded = getStoreKey<AppSettings>("settings", "APP_SETTINGS", APP_SETTINGS_DEFAULT);
  const merged: AppSettings = { ...deepClone(APP_SETTINGS_DEFAULT), ...loaded };
  appSettings.set(merged);
  setAppLocale(merged.userLanguage);
  return merged;
}

/** Applies a partial patch to `appSettings` and persists it to `settings.dat`. */
export function updateAppSettings(patch: Partial<AppSettings>): AppSettings {
  const next: AppSettings = { ...appSettings(), ...patch };
  appSettings.set(next);
  if (patch.userLanguage !== undefined) {
    setAppLocale(patch.userLanguage);
  }
  setStoreKey("settings", "APP_SETTINGS", next);
  return next;
}

/** Marks a one-time onboarding/warning flag as seen and persists it. */
export function setOneTimeFlag(flag: OneTimeFlag): void {
  const current = appSettings().oneTimeFlags;
  if (current.includes(flag)) return;
  updateAppSettings({ oneTimeFlags: [...current, flag] });
}

/** Checks whether a one-time flag has already been recorded. */
export function hasOneTimeFlag(flag: OneTimeFlag): boolean {
  return appSettings().oneTimeFlags.includes(flag);
}

/** Replaces the full `AppSettings` snapshot (used after checkpoint restore or reset). */
export function resetAppSettings(next?: AppSettings): void {
  const value = deepClone(next ?? APP_SETTINGS_DEFAULT);
  appSettings.set(value);
  setAppLocale(value.userLanguage);
}
