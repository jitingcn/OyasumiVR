import { signal } from "nsh";
import { setAppLocale } from "../../i18n";
import {
  APP_SETTINGS_DEFAULT,
  type AppSettings,
  type OneTimeFlag,
} from "../../models";
import { deepClone } from "../../utils/object-utils";
import { protectMqttPassword, unprotectSecret } from "../../utils/secrets";
import { getStoreKey, setStoreKey } from "./store";

/** Reactive `AppSettings` signal synchronized with `settings.dat`. */
export const appSettings = signal<AppSettings>(deepClone(APP_SETTINGS_DEFAULT));

const mqttDefaults = Object.fromEntries(
  Object.entries(APP_SETTINGS_DEFAULT).filter(([key]) => key.startsWith("mqtt"))
);
export const MQTT_SETTINGS_KEYS = Object.keys(mqttDefaults).map((key) => `APP_SETTINGS.${key}`);
let mqttResetPending = false;

function requireMqttAvailable(): void {
  if (mqttResetPending) throw new Error("Restart required before changing this setting");
}

export function clearMqttSettingsUntilRestart(): void {
  mqttResetPending = true;
  appSettings.update((settings) => ({ ...settings, ...mqttDefaults }));
}

export async function resolveMqttPassword(host: string, draft?: string): Promise<string | null> {
  requireMqttAvailable();
  if (draft !== undefined) return draft || null;
  const saved = appSettings();
  if (host !== saved.mqttHost || !saved.mqttProtectedPassword) return null;
  const password = await unprotectSecret(saved.mqttProtectedPassword);
  if (!password) throw new Error("Could not unlock MQTT password");
  return password;
}

type BrokerSettings = Pick<AppSettings,
  "mqttHost" | "mqttPort" | "mqttEnabled" | "mqttSecureSocket" | "mqttUsername"
>;

export async function saveMqttSettings(config: BrokerSettings, draft?: string): Promise<void> {
  const encrypted = draft ? await protectMqttPassword(draft) : null;
  requireMqttAvailable();
  const previous = appSettings();
  const mqttProtectedPassword =
    draft === undefined && config.mqttHost === previous.mqttHost
      ? previous.mqttProtectedPassword
      : encrypted;
  const broker = { ...config, mqttPassword: null, mqttProtectedPassword };
  const next = { ...previous, ...broker };
  await setStoreKey("settings", "APP_SETTINGS", next, { immediate: true });
  requireMqttAvailable();
  const current = appSettings();
  if (current === previous) {
    appSettings.set(next);
  } else if (current.mqttHost === previous.mqttHost && current.mqttProtectedPassword === previous.mqttProtectedPassword) {
    const merged = { ...current, ...broker };
    appSettings.set(merged);
    setStoreKey("settings", "APP_SETTINGS", merged);
  }
}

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
  if (patch.mqttPassword) throw new Error("Use saveMqttSettings to change the MQTT password");
  const current = appSettings();
  const next: AppSettings = { ...current, ...patch, mqttPassword: null };
  if (mqttResetPending) Object.assign(next, mqttDefaults);
  if (next.mqttHost !== current.mqttHost || patch.mqttPassword === null) {
    next.mqttProtectedPassword = null;
  }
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
  mqttResetPending = false;
  const value = deepClone(next ?? APP_SETTINGS_DEFAULT);
  appSettings.set(value);
  setAppLocale(value.userLanguage);
}
