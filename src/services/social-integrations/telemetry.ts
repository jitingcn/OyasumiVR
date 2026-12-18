import { signal } from "nsh";
import {
  TELEMETRY_SETTINGS_DEFAULT,
  type TelemetrySettings,
} from "../../models/telemetry-settings";
import { deepClone } from "../../utils/object-utils";
import { getStoreKey, invokeCore, setStoreKey } from "../foundation";

export const SETTINGS_KEY_TELEMETRY_SETTINGS = "TELEMETRY_SETTINGS";
const THROTTLED_RETRY_DELAY_MS = 10 * 60_000;

export const telemetrySettings = signal<TelemetrySettings>(deepClone(TELEMETRY_SETTINGS_DEFAULT));
export const cnComplianceMode = signal<boolean>(false);

const sendAttempts = new Map<string, number>();

export async function initTelemetryService(): Promise<void> {
  const loaded = getStoreKey<TelemetrySettings>(
    "settings",
    SETTINGS_KEY_TELEMETRY_SETTINGS,
    TELEMETRY_SETTINGS_DEFAULT
  );
  const now = Date.now();
  const prunedCache = Array.isArray(loaded.reportingCache)
    ? loaded.reportingCache.filter((entry) => now - entry.timestamp < entry.timeout)
    : [];
  const normalized: TelemetrySettings = {
    version: 2,
    enabled: typeof loaded.enabled === "boolean" ? loaded.enabled : true,
    reportingCache: prunedCache,
  };
  telemetrySettings.set(normalized);

  try {
    const cnMode = await invokeCore<boolean>("cn_compliance_mode");
    cnComplianceMode.set(Boolean(cnMode));
  } catch {
    cnComplianceMode.set(false);
  }

  const effectiveEnabled = normalized.enabled && !cnComplianceMode();
  await invokeCore("set_telemetry_enabled", { enable: effectiveEnabled }).catch(() => undefined);
}

export async function updateTelemetrySettings(
  patch: Partial<TelemetrySettings>
): Promise<TelemetrySettings> {
  const next: TelemetrySettings = {
    ...telemetrySettings(),
    ...patch,
    version: 2,
  };
  telemetrySettings.set(next);
  setStoreKey("settings", SETTINGS_KEY_TELEMETRY_SETTINGS, next);
  if (patch.enabled !== undefined) {
    const effectiveEnabled = next.enabled && !cnComplianceMode();
    await invokeCore("set_telemetry_enabled", { enable: effectiveEnabled }).catch(() => undefined);
  }
  return next;
}

export async function trackEvent(
  name: string,
  props?: Record<string, string | number | boolean>
): Promise<boolean> {
  if (!telemetrySettings().enabled || cnComplianceMode()) return false;
  try {
    await invokeCore("track_event", {
      name,
      props: props ?? null,
    });
    return true;
  } catch {
    return false;
  }
}

export async function trackThrottledEvent(
  event: string,
  props: Record<string, string | number>,
  timeoutMs: number,
  allowValueOverride = false
): Promise<boolean> {
  if (!telemetrySettings().enabled || cnComplianceMode()) return false;
  const now = Date.now();
  const serialized = JSON.stringify(props);
  const existing = telemetrySettings().reportingCache.find((entry) => entry.event === event);
  if (existing && now - existing.timestamp < existing.timeout) {
    if (!allowValueOverride || existing.lastValue === serialized) return false;
  }

  const attempt = (sendAttempts.get(event) ?? 0) + 1;
  sendAttempts.set(event, attempt);

  const upsertCache = (timeout: number, persist: boolean) => {
    const filtered = telemetrySettings().reportingCache.filter((entry) => entry.event !== event);
    filtered.push({
      event,
      timestamp: now,
      lastValue: serialized,
      timeout,
    });
    const next: TelemetrySettings = { ...telemetrySettings(), reportingCache: filtered };
    telemetrySettings.set(next);
    if (persist) {
      setStoreKey("settings", SETTINGS_KEY_TELEMETRY_SETTINGS, next);
    }
  };

  upsertCache(THROTTLED_RETRY_DELAY_MS, false);
  const sent = await trackEvent(event, props);
  if (!sent) return false;
  if (sendAttempts.get(event) !== attempt) return true;
  upsertCache(timeoutMs, true);
  return true;
}

export function resetTelemetryForTest(): void {
  telemetrySettings.set(deepClone(TELEMETRY_SETTINGS_DEFAULT));
  cnComplianceMode.set(false);
  sendAttempts.clear();
}
