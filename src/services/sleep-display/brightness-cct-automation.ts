import { computed, effect, signal, untracked } from "nsh";
import type {
  BrightnessAutomationsConfig,
  BrightnessEvent,
  BrightnessEventAutomationConfig,
  EventLogBrightnessOrCCTReason,
  SetBrightnessOrCCTReason,
} from "../../models";
import type { CancellableTask } from "../../utils/cancellable-task";
import { clamp } from "../../utils/number-utils";
import {
  automationConfigs,
  invokeCore,
  logEvent,
  onCoreEvent,
  updateAutomationConfig,
} from "../foundation";
import {
  activeCctTransition,
  cancelCctTransition,
  setCct,
  transitionCct,
} from "./cct-control";
import {
  activeHardwareBrightnessDriver,
  activeHardwareBrightnessTransition,
  bigscreenBeyondHardwareBrightnessDriver,
  cancelHardwareBrightnessTransition,
  hardwareBrightness,
  hardwareBrightnessBounds,
  setHardwareBrightness,
  transitionHardwareBrightness,
} from "./hardware-brightness";
import {
  acquireDisplayRuntimeBridge,
  onOpenVrDevicesChange,
  openVrDevices,
} from "./runtime-state";
import {
  activeSimpleBrightnessTransition,
  cancelSimpleBrightnessTransition,
  setSimpleBrightness,
  simpleBrightness,
  splitSimpleBrightness,
  transitionSimpleBrightness,
} from "./simple-brightness";
import { onSleepModeChange, sleepMode } from "./sleep";
import { onSleepPreparation } from "./sleep-preparation";
import {
  activeSoftwareBrightnessTransition,
  cancelSoftwareBrightnessTransition,
  setSoftwareBrightness,
  transitionSoftwareBrightness,
} from "./software-brightness";

export interface ActivatedAutomationTransition {
  tasks: CancellableTask[];
  automation: BrightnessEvent;
}

export interface HmdConnectAutomationSelection {
  brightnessAutomation?: BrightnessEvent;
  cctAutomation?: BrightnessEvent;
  potentialBrightnessAutomations: BrightnessEvent[];
  potentialCctAutomations: BrightnessEvent[];
}

export interface BrightnessCctAutomationInitOptions {
  hmdConnectDebounceMs?: number;
  refreshIntervalMs?: number;
  missingCheckIntervalMs?: number;
  missingCheckDelayMs?: number;
  fetchOnInit?: boolean;
}

const DEFAULT_HMD_CONNECT_DEBOUNCE_MS = 3_000;
const DEFAULT_SUN_REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const DEFAULT_MISSING_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_MISSING_CHECK_DELAY_MS = 2_000;

export const lastActivatedBrightnessTransition = signal<ActivatedAutomationTransition | null>(null);
export const lastActivatedCctTransition = signal<ActivatedAutomationTransition | null>(null);
export const autoSunriseTime = signal<string | null>(null);
export const autoSunsetTime = signal<string | null>(null);

export const anyBrightnessTransitionActive = computed<boolean>(() => {
  const last = lastActivatedBrightnessTransition();
  if (!last) return false;
  const active = [
    activeHardwareBrightnessTransition(),
    activeSoftwareBrightnessTransition(),
    activeSimpleBrightnessTransition(),
  ];
  return active.some((task) => task !== null && last.tasks.includes(task));
});

export const anyCctTransitionActive = computed<boolean>(() => {
  const last = lastActivatedCctTransition();
  if (!last) return false;
  const active = activeCctTransition();
  return active !== null && last.tasks.includes(active);
});

export function isBrightnessTransitionActive(automation: BrightnessEvent): boolean {
  const last = lastActivatedBrightnessTransition();
  if (!last || last.automation !== automation) return false;
  const active = [
    activeHardwareBrightnessTransition(),
    activeSoftwareBrightnessTransition(),
    activeSimpleBrightnessTransition(),
  ];
  return active.some((task) => task !== null && last.tasks.includes(task));
}

export function isCctTransitionActive(automation: BrightnessEvent): boolean {
  const last = lastActivatedCctTransition();
  if (!last || last.automation !== automation) return false;
  const active = activeCctTransition();
  return active !== null && last.tasks.includes(active);
}

let sunriseSunsetLookup: Promise<[string, string]> | null = null;
let hmdConnectTimer: ReturnType<typeof setTimeout> | null = null;
const sunOptions = signal<BrightnessCctAutomationInitOptions | null>(null);
let observingSun = false;
const needsDaylight = computed(() => {
  const { AT_SUNRISE: sunrise, AT_SUNSET: sunset } = automationConfigs().BRIGHTNESS_AUTOMATIONS;
  if (!sunrise.enabled && !sunset.enabled) return false;
  // HMD connect uses the other end of the day even when only one rule is enabled.
  return !sunrise.enabled || !sunset.enabled || sunrise.autoUpdateTime || sunset.autoUpdateTime ||
    sunrise.activationTime === null || sunset.activationTime === null;
});

function clearAutomationTimers(): void {
  if (hmdConnectTimer !== null) {
    clearTimeout(hmdConnectTimer);
    hmdConnectTimer = null;
  }
  sunOptions.set(null);
}

function timeToSeconds(timeStr: string): number | null {
  const parts = timeStr.split(":").map((part) => parseInt(part, 10));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return null;
  return parts[0] * 3600 + parts[1] * 60;
}

function formatHourMinute(date: Date): string {
  const hours = date.getHours().toString(10).padStart(2, "0");
  const minutes = date.getMinutes().toString(10).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function resolveCronDate(payload: unknown): Date {
  if (payload instanceof Date) return payload;
  if (typeof payload === "number" && Number.isFinite(payload)) return new Date(payload);
  if (payload && typeof payload === "object" && "now" in payload) {
    const raw = (payload as { now: unknown }).now;
    if (raw instanceof Date) return raw;
    if (typeof raw === "number" && Number.isFinite(raw)) return new Date(raw);
    if (typeof raw === "string") {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
  }
  return new Date();
}

function determineHmdConnectInternal(options: {
  determinePotentialAutomations: boolean;
  isSleepMode: boolean;
  currentTimeSeconds: number;
}): HmdConnectAutomationSelection {
  const config = automationConfigs().BRIGHTNESS_AUTOMATIONS;
  let brightnessAutomation: BrightnessEvent | undefined;
  let cctAutomation: BrightnessEvent | undefined;

  const sunriseEnabled = config.AT_SUNRISE.enabled;
  const sunsetEnabled = config.AT_SUNSET.enabled;
  const sunriseTimeStr = sunriseEnabled
    ? (config.AT_SUNRISE.activationTime ?? autoSunriseTime() ?? "07:00")
    : (autoSunriseTime() ?? "07:00");
  const sunsetTimeStr = sunsetEnabled
    ? (config.AT_SUNSET.activationTime ?? autoSunsetTime() ?? "19:00")
    : (autoSunsetTime() ?? "19:00");
  const sunriseTime = timeToSeconds(sunriseTimeStr);
  const sunsetTime = timeToSeconds(sunsetTimeStr);

  if (config.HMD_CONNECT.enabled) {
    if (config.HMD_CONNECT.changeBrightness) brightnessAutomation = "HMD_CONNECT";
    if (config.HMD_CONNECT.changeColorTemperature) cctAutomation = "HMD_CONNECT";
  }

  if (sunriseEnabled || sunsetEnabled) {
    let activeSolar: "AT_SUNRISE" | "AT_SUNSET" | null = null;
    if (sunriseTime !== null && sunsetTime !== null) {
      const timesInverted = sunriseTime >= sunsetTime;
      const firstTime = timesInverted ? sunsetTime : sunriseTime;
      const secondTime = timesInverted ? sunriseTime : sunsetTime;
      if (options.currentTimeSeconds < firstTime || options.currentTimeSeconds >= secondTime) {
        activeSolar =
          timesInverted && sunriseEnabled
            ? "AT_SUNRISE"
            : !timesInverted && sunsetEnabled
              ? "AT_SUNSET"
              : null;
      } else {
        activeSolar =
          timesInverted && sunsetEnabled
            ? "AT_SUNSET"
            : !timesInverted && sunriseEnabled
              ? "AT_SUNRISE"
              : null;
      }
    } else if (sunriseTime !== null) {
      activeSolar = sunriseEnabled && options.currentTimeSeconds >= sunriseTime ? "AT_SUNRISE" : null;
    } else if (sunsetTime !== null) {
      activeSolar = sunsetEnabled && options.currentTimeSeconds >= sunsetTime ? "AT_SUNSET" : null;
    }

    if (activeSolar && options.isSleepMode && config[activeSolar].onlyWhenSleepDisabled) {
      activeSolar = null;
    }

    if (activeSolar) {
      if (!brightnessAutomation && config[activeSolar].changeBrightness) {
        brightnessAutomation = activeSolar;
      }
      if (!cctAutomation && config[activeSolar].changeColorTemperature) {
        cctAutomation = activeSolar;
      }
    }
  }

  if (
    !brightnessAutomation &&
    options.isSleepMode &&
    config.SLEEP_MODE_ENABLE.enabled &&
    config.SLEEP_MODE_ENABLE.changeBrightness
  ) {
    brightnessAutomation = "SLEEP_MODE_ENABLE";
  } else if (
    !brightnessAutomation &&
    !options.isSleepMode &&
    config.SLEEP_MODE_DISABLE.enabled &&
    config.SLEEP_MODE_DISABLE.changeBrightness
  ) {
    brightnessAutomation = "SLEEP_MODE_DISABLE";
  }

  if (
    !cctAutomation &&
    options.isSleepMode &&
    config.SLEEP_MODE_ENABLE.enabled &&
    config.SLEEP_MODE_ENABLE.changeColorTemperature
  ) {
    cctAutomation = "SLEEP_MODE_ENABLE";
  } else if (
    !cctAutomation &&
    !options.isSleepMode &&
    config.SLEEP_MODE_DISABLE.enabled &&
    config.SLEEP_MODE_DISABLE.changeColorTemperature
  ) {
    cctAutomation = "SLEEP_MODE_DISABLE";
  }

  const potentialBrightnessAutomations: BrightnessEvent[] = [];
  const potentialCctAutomations: BrightnessEvent[] = [];

  if (options.determinePotentialAutomations && sunriseTime !== null && sunsetTime !== null) {
    for (const isSleepMode of [true, false]) {
      for (const probeTime of [sunriseTime + 1, sunsetTime + 1]) {
        const probe = determineHmdConnectInternal({
          determinePotentialAutomations: false,
          isSleepMode,
          currentTimeSeconds: probeTime,
        });
        if (
          probe.brightnessAutomation &&
          probe.brightnessAutomation !== brightnessAutomation &&
          !potentialBrightnessAutomations.includes(probe.brightnessAutomation)
        ) {
          potentialBrightnessAutomations.push(probe.brightnessAutomation);
        }
        if (
          probe.cctAutomation &&
          probe.cctAutomation !== cctAutomation &&
          !potentialCctAutomations.includes(probe.cctAutomation)
        ) {
          potentialCctAutomations.push(probe.cctAutomation);
        }
      }
    }
  }

  return {
    brightnessAutomation,
    cctAutomation,
    potentialBrightnessAutomations,
    potentialCctAutomations,
  };
}

export function determineHmdConnectAutomations(options?: {
  now?: Date;
  sleepMode?: boolean;
}): HmdConnectAutomationSelection {
  const date = options?.now ?? new Date();
  const currentTimeSeconds = date.getHours() * 3600 + date.getMinutes() * 60;
  return determineHmdConnectInternal({
    determinePotentialAutomations: true,
    isSleepMode: options?.sleepMode ?? sleepMode(),
    currentTimeSeconds,
  });
}

export async function triggerBrightnessCctAutomation(
  automationType: BrightnessEvent,
  config: BrightnessEventAutomationConfig = automationConfigs().BRIGHTNESS_AUTOMATIONS[
    automationType
  ],
  options?: {
    forceInstant?: boolean;
    logging?: boolean;
    runBrightness?: boolean;
    runCct?: boolean;
  }
): Promise<void> {
  const forceInstant = options?.forceInstant ?? false;
  const logging = options?.logging ?? true;
  const runBrightness = options?.runBrightness ?? true;
  const runCct = options?.runCct ?? true;

  if (!config.enabled || (!config.changeBrightness && !config.changeColorTemperature)) {
    return;
  }

  const logReason: SetBrightnessOrCCTReason = automationType;
  const eventLogReason: EventLogBrightnessOrCCTReason | null =
    automationType === "HMD_CONNECT" ? null : automationType;

  if (config.changeColorTemperature && runCct) {
    cancelCctTransition();
    if (!forceInstant && config.transition) {
      const task = transitionCct(config.colorTemperature, config.transitionTime, { logReason });
      lastActivatedCctTransition.set({ tasks: [task], automation: automationType });
    } else {
      await setCct(config.colorTemperature, { logReason });
    }
    if (logging && eventLogReason) {
      logEvent({
        type: "cctChanged",
        reason: eventLogReason,
        value: config.colorTemperature,
        transition: config.transition,
        transitionTime: config.transitionTime,
      });
    }
  }

  if (config.changeBrightness && runBrightness) {
    cancelSimpleBrightnessTransition();
    cancelHardwareBrightnessTransition();
    cancelSoftwareBrightnessTransition();

    const advancedMode = automationConfigs().BRIGHTNESS_AUTOMATIONS.advancedMode;
    const driver = activeHardwareBrightnessDriver();
    const usesHardwareBrightness = advancedMode && driver !== null;
    let brightnessTask: CancellableTask | undefined;

    if (!forceInstant && config.transition) {
      const tasks: CancellableTask[] = advancedMode
        ? [
            transitionSoftwareBrightness(config.softwareBrightness, config.transitionTime, {
              logReason,
            }),
            ...(usesHardwareBrightness
              ? [
                  transitionHardwareBrightness(config.hardwareBrightness, config.transitionTime, {
                    logReason,
                  }),
                ]
              : []),
          ]
        : [
            transitionSimpleBrightness(config.brightness, config.transitionTime, {
              logReason,
            }),
          ];
      brightnessTask = tasks[tasks.length - 1];
      lastActivatedBrightnessTransition.set({ tasks, automation: automationType });
    } else if (advancedMode) {
      await setSoftwareBrightness(config.softwareBrightness, { logReason });
      if (usesHardwareBrightness) {
        await setHardwareBrightness(config.hardwareBrightness, { logReason });
      }
    } else {
      await setSimpleBrightness(config.brightness, { logReason });
    }

    if (logging && eventLogReason) {
      if (advancedMode) {
        logEvent({
          type: "softwareBrightnessChanged",
          reason: eventLogReason,
          value: config.softwareBrightness,
          transition: config.transition,
          transitionTime: config.transitionTime,
        });
        if (!usesHardwareBrightness) return;
      }
      const beyond = driver === bigscreenBeyondHardwareBrightnessDriver;
      const logBrightness = () => {
        let value = advancedMode ? config.hardwareBrightness : config.brightness;
        if (beyond) {
          if (activeHardwareBrightnessDriver() !== driver) return;
          const bounds = hardwareBrightnessBounds();
          if (advancedMode) value = clamp(value, bounds[0], bounds[1]);
          else if (simpleBrightness() !== value) return;
          const expected = advancedMode ? value : splitSimpleBrightness(value, bounds).hardware;
          if (hardwareBrightness() !== expected) return;
        }
        logEvent({
          type: advancedMode ? "hardwareBrightnessChanged" : "simpleBrightnessChanged",
          reason: eventLogReason,
          value,
          transition: config.transition,
          transitionTime: config.transitionTime,
        });
      };
      if (beyond && brightnessTask) {
        const task = brightnessTask;
        task.onComplete.subscribe(() => {
          if (task.isComplete()) logBrightness();
        });
      } else {
        logBrightness();
      }
    }
  }
}

export async function applyHmdConnectAutomations(now?: Date): Promise<void> {
  const { brightnessAutomation, cctAutomation } = determineHmdConnectAutomations({ now });
  const config = automationConfigs().BRIGHTNESS_AUTOMATIONS;
  if (brightnessAutomation) {
    await triggerBrightnessCctAutomation(brightnessAutomation, config[brightnessAutomation], {
      forceInstant: true,
      logging: false,
      runBrightness: true,
      runCct: false,
    });
  }
  if (cctAutomation) {
    await triggerBrightnessCctAutomation(cctAutomation, config[cctAutomation], {
      forceInstant: true,
      logging: false,
      runBrightness: false,
      runCct: true,
    });
  }
}

export async function evaluateSunriseSunsetTick(now: Date = new Date()): Promise<{
  sunsetTriggered: boolean;
  sunriseTriggered: boolean;
}> {
  const config = automationConfigs().BRIGHTNESS_AUTOMATIONS;
  if (!config.AT_SUNSET.enabled && !config.AT_SUNRISE.enabled) {
    return { sunsetTriggered: false, sunriseTriggered: false };
  }
  const currentTime = formatHourMinute(now);
  const sunriseTime = config.AT_SUNRISE.activationTime ?? autoSunriseTime();
  const sunsetTime = config.AT_SUNSET.activationTime ?? autoSunsetTime();
  const isAsleep = sleepMode();
  let sunsetTriggered = false;
  let sunriseTriggered = false;

  if (
    config.AT_SUNSET.enabled &&
    sunsetTime === currentTime &&
    (!config.AT_SUNSET.onlyWhenSleepDisabled || !isAsleep)
  ) {
    await triggerBrightnessCctAutomation("AT_SUNSET", config.AT_SUNSET);
    sunsetTriggered = true;
  }

  if (
    config.AT_SUNRISE.enabled &&
    sunriseTime === currentTime &&
    (!config.AT_SUNRISE.onlyWhenSleepDisabled || !isAsleep)
  ) {
    await triggerBrightnessCctAutomation("AT_SUNRISE", config.AT_SUNRISE);
    sunriseTriggered = true;
  }

  return { sunsetTriggered, sunriseTriggered };
}

export function fetchSunriseSunsetTimes(): Promise<[string, string]> {
  if (sunriseSunsetLookup) return sunriseSunsetLookup;
  sunriseSunsetLookup = invokeCore<unknown>("get_sunrise_sunset_time")
    .then((result) => {
      if (
        !Array.isArray(result) ||
        result.length < 2 ||
        typeof result[0] !== "string" ||
        typeof result[1] !== "string"
      ) {
        throw new Error("INVALID_SUNRISE_SUNSET_RESPONSE");
      }
      const pair: [string, string] = [result[0], result[1]];
      autoSunriseTime.set(pair[0]);
      autoSunsetTime.set(pair[1]);
      return pair;
    })
    .finally(() => {
      sunriseSunsetLookup = null;
    });
  return sunriseSunsetLookup;
}

export async function updateSunriseSunsetTimes(): Promise<[string, string] | null> {
  try {
    const [sunrise, sunset] = await fetchSunriseSunsetTimes();
    const config = automationConfigs().BRIGHTNESS_AUTOMATIONS;
    const patch: Partial<BrightnessAutomationsConfig> = {};
    if ((config.AT_SUNRISE.autoUpdateTime || config.AT_SUNRISE.activationTime === null) &&
        config.AT_SUNRISE.activationTime !== sunrise) {
      patch.AT_SUNRISE = { ...config.AT_SUNRISE, activationTime: sunrise };
    }
    if ((config.AT_SUNSET.autoUpdateTime || config.AT_SUNSET.activationTime === null) &&
        config.AT_SUNSET.activationTime !== sunset) {
      patch.AT_SUNSET = { ...config.AT_SUNSET, activationTime: sunset };
    }
    if (patch.AT_SUNRISE || patch.AT_SUNSET) {
      updateAutomationConfig("BRIGHTNESS_AUTOMATIONS", patch);
    }
    return [sunrise, sunset];
  } catch {
    return null;
  }
}

function observeDaylight(): void {
  if (observingSun) return;
  observingSun = true;
  effect(() => {
    const options = sunOptions();
    if (!options || !needsDaylight()) return;
    let stopped = false;
    let timer: number | undefined;
    const refreshMs = options.refreshIntervalMs ?? DEFAULT_SUN_REFRESH_INTERVAL_MS;
    const retryMs = options.missingCheckIntervalMs ?? DEFAULT_MISSING_CHECK_INTERVAL_MS;
    const delayMs = options.missingCheckDelayMs ?? DEFAULT_MISSING_CHECK_DELAY_MS;
    const refresh = async () => {
      const times = await updateSunriseSunsetTimes();
      if (stopped) return;
      const nextMs = times ? refreshMs : retryMs || refreshMs;
      if (nextMs > 0) timer = setTimeout(refresh, nextMs);
    };
    if (options.fetchOnInit !== false) untracked(() => void refresh());
    else if (delayMs || retryMs || refreshMs) timer = setTimeout(refresh, delayMs || retryMs || refreshMs);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });
}

export function initBrightnessCctAutomationService(
  options?: BrightnessCctAutomationInitOptions
): () => void {
  clearAutomationTimers();
  const releaseBridge = acquireDisplayRuntimeBridge();
  const hmdConnectDebounceMs =
    options?.hmdConnectDebounceMs ?? DEFAULT_HMD_CONNECT_DEBOUNCE_MS;
  observeDaylight();
  sunOptions.set(options ?? {});

  let lastHmdIndex: number | null =
    openVrDevices().find((d) => d.class === "HMD" && d.isConnected)?.index ?? null;

  const unsubs = [
    onOpenVrDevicesChange((devices) => {
      const currentHmdIndex =
        devices.find((d) => d.class === "HMD" && d.isConnected)?.index ?? null;
      const connectedNow = lastHmdIndex === null && currentHmdIndex !== null;
      lastHmdIndex = currentHmdIndex;
      if (!connectedNow) {
        if (currentHmdIndex === null && hmdConnectTimer !== null) {
          clearTimeout(hmdConnectTimer);
          hmdConnectTimer = null;
        }
        return;
      }
      if (hmdConnectTimer !== null) {
        clearTimeout(hmdConnectTimer);
        hmdConnectTimer = null;
      }
      if (hmdConnectDebounceMs <= 0) {
        void applyHmdConnectAutomations();
      } else {
        hmdConnectTimer = setTimeout(() => {
          hmdConnectTimer = null;
          void applyHmdConnectAutomations();
        }, hmdConnectDebounceMs);
      }
    }),
    onSleepModeChange((transition) => {
      const event: BrightnessEvent = transition.enabled
        ? "SLEEP_MODE_ENABLE"
        : "SLEEP_MODE_DISABLE";
      const config = automationConfigs().BRIGHTNESS_AUTOMATIONS[event];
      void triggerBrightnessCctAutomation(event, config);
    }),
    onSleepPreparation(() => {
      const config = automationConfigs().BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION;
      void triggerBrightnessCctAutomation("SLEEP_PREPARATION", config);
    }),
    onCoreEvent("CronMinuteStartEvent", (payload) => {
      void evaluateSunriseSunsetTick(resolveCronDate(payload));
    }),
  ];

  return () => {
    clearAutomationTimers();
    for (const unsub of unsubs) unsub();
    releaseBridge();
  };
}

export function resetBrightnessCctAutomationForTest(): void {
  clearAutomationTimers();
  sunriseSunsetLookup = null;
  lastActivatedBrightnessTransition.set(null);
  lastActivatedCctTransition.set(null);
  autoSunriseTime.set(null);
  autoSunsetTime.set(null);
}
