import { signal } from "nsh";
import { t } from "../../i18n";
import {
  isValidRtssProfileName,
  RtssFrameLimiterPresets,
  type EventLogFailure,
  type EventLogFrameLimitChanged,
  type RtssFrameLimitValue,
  type RtssFrameLimiterPreset,
  type RtssStatus,
  type RtssStatusInfo,
} from "../../models";
import { deepEqual } from "../../utils/object-utils";
import {
  automationConfigs,
  invokeCore,
  lastSleepModeTransition,
  logEvent,
  onSleepModeChange,
  onSleepPreparation,
  sleepMode,
  updateAutomationConfig,
  type SleepModeTransition,
} from "../foundation";
import {
  elevatedSidecarActive,
  ensureGpuSidecar,
  onElevatedSidecarChange,
  retainGpuSidecar,
} from "./elevated-sidecar";

export { isValidRtssProfileName, RtssFrameLimiterPresets };
export type { RtssFrameLimiterPreset };

export const RTSS_ERROR_STATUSES: readonly RtssStatus[] = [
  "NotRunning",
  "NotFound",
  "InvalidExecutable",
  "InvalidSignature",
  "InvalidProfile",
  "SidecarUnavailable",
  "UnknownError",
];

const INITIAL_STATUS: RtssStatusInfo = {
  status: "Unknown",
  resolvedPath: "",
  running: false,
};

interface PendingRtssWakeEntry {
  profile: string;
  appLabel: string;
  value: number;
  transition: SleepModeTransition;
}

export const rtssStatusInfo = signal<RtssStatusInfo>(INITIAL_STATUS);
export const rtssChecking = signal<boolean>(false);
export const rtssStarting = signal<boolean>(false);
export const rtssVerifiedPath = signal<string | null>(null);
export const activeRtssFrameLimits = signal<Record<string, number | null>>({});

let pollingEnabled = true;
let refreshRevision = 0;
let statusGeneration = 0;
let connectionEpoch = 0;
let sleepPrepGeneration = 0;
let writeQueue: Promise<void> = Promise.resolve();
let startPromise: Promise<RtssStatusInfo> | null = null;
let autoStartAttemptedKey: string | null = null;
const profileWriteSeq = new Map<string, number>();
const pendingWakeRecovery = new Map<string, PendingRtssWakeEntry>();
let unsubscribers: Array<() => void> = [];
let initialized = false;

function parseRtssError(err: unknown): RtssStatus {
  const raw = err instanceof Error ? err.message : String(err);
  const code = raw.replace(/^"|"$/g, "");
  switch (code) {
    case "Ready":
    case "NotRunning":
    case "NotFound":
    case "InvalidExecutable":
    case "InvalidSignature":
    case "InvalidProfile":
    case "SidecarUnavailable":
    case "UnknownError":
      return code;
    default:
      return "UnknownError";
  }
}

export function formatRtssLimitForLog(value: number): string {
  if (value <= 0) return "frame-limiter.selector.noLimit";
  return `${Math.floor(value)} FPS`;
}

export function displayRtssProfileLabel(profile: string, appLabel: string): string {
  return profile ? appLabel : t("frame-limiter.rtss.globalProfile");
}

export function disableRtssFrameLimiter(): void {
  pendingWakeRecovery.clear();
  updateAutomationConfig("RTSS_FRAME_LIMITER", { enabled: false });
}

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = writeQueue.then(task, task);
  writeQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function nextProfileSeq(profile: string): number {
  const next = (profileWriteSeq.get(profile) ?? 0) + 1;
  profileWriteSeq.set(profile, next);
  return next;
}

export function resetRtssAutoStartLatch(): void {
  autoStartAttemptedKey = null;
}

function applyStatusSnapshot(info: RtssStatusInfo, installPath: string): void {
  if (!deepEqual(rtssStatusInfo(), info)) {
    rtssStatusInfo.set(info);
  }
  const nextVerified = info.status === "Ready" ? installPath : null;
  if (rtssVerifiedPath() !== nextVerified) {
    rtssVerifiedPath.set(nextVerified);
  }
}

export async function startRtss(installPathOverride?: string): Promise<RtssStatusInfo> {
  if (startPromise) return startPromise;
  const installPath = installPathOverride ?? automationConfigs().RTSS_FRAME_LIMITER.installPath;
  autoStartAttemptedKey = installPath;
  const epoch = connectionEpoch;
  const run = (async (): Promise<RtssStatusInfo> => {
    rtssStarting.set(true);
    const release = retainGpuSidecar();
    try {
      const ready = await ensureGpuSidecar();
      if (epoch !== connectionEpoch) return rtssStatusInfo();
      if (!ready) {
        const next: RtssStatusInfo = {
          status: "SidecarUnavailable",
          resolvedPath: "",
          running: false,
        };
        applyStatusSnapshot(next, installPath);
        return next;
      }
      const result = await invokeCore<RtssStatusInfo>("rtss_start", { installPath });
      if (epoch !== connectionEpoch) return rtssStatusInfo();
      const info: RtssStatusInfo = result?.status
        ? {
            status: result.status,
            resolvedPath: result.resolvedPath ?? "",
            running: Boolean(result.running),
          }
        : { status: "UnknownError", resolvedPath: "", running: false };
      applyStatusSnapshot(info, installPath);
      if (info.status === "Ready") {
        void refreshActiveRtssFrameLimits();
        if (pendingWakeRecovery.size > 0) {
          void enqueueWrite(() => recoverPendingRtssWakeLimits());
        }
      }
      return info;
    } catch (err) {
      const fallback: RtssStatusInfo = {
        status: parseRtssError(err),
        resolvedPath: "",
        running: false,
      };
      if (epoch === connectionEpoch) {
        applyStatusSnapshot(fallback, installPath);
      }
      return fallback;
    } finally {
      rtssStarting.set(false);
      startPromise = null;
      release();
    }
  })();
  startPromise = run;
  return run;
}

export async function refreshRtssStatus(
  installPathOverride?: string,
  options?: { silent?: boolean; autoStart?: boolean }
): Promise<RtssStatusInfo> {
  const generation = ++statusGeneration;
  const epoch = connectionEpoch;
  const installPath = installPathOverride ?? automationConfigs().RTSS_FRAME_LIMITER.installPath;
  const showChecking = !options?.silent || rtssStatusInfo().status === "Unknown";
  if (showChecking && !rtssChecking()) {
    rtssChecking.set(true);
  }
  const release = retainGpuSidecar();
  try {
    const ready = await ensureGpuSidecar();
    if (generation !== statusGeneration || epoch !== connectionEpoch) return rtssStatusInfo();
    if (!ready) {
      const next: RtssStatusInfo = {
        status: "SidecarUnavailable",
        resolvedPath: "",
        running: false,
      };
      applyStatusSnapshot(next, installPath);
      return next;
    }
    const result = await invokeCore<RtssStatusInfo>("rtss_status", { installPath });
    if (generation !== statusGeneration || epoch !== connectionEpoch) return rtssStatusInfo();
    const info: RtssStatusInfo = result?.status
      ? {
          status: result.status,
          resolvedPath: result.resolvedPath ?? "",
          running: Boolean(result.running),
        }
      : { status: "UnknownError", resolvedPath: "", running: false };
    applyStatusSnapshot(info, installPath);
    if (
      info.status === "NotRunning" &&
      options?.autoStart &&
      automationConfigs().RTSS_FRAME_LIMITER.autoStartRtss !== false &&
      autoStartAttemptedKey !== installPath
    ) {
      if (generation === statusGeneration && rtssChecking()) {
        rtssChecking.set(false);
      }
      return await startRtss(installPath);
    }
    if (info.status === "Ready" && pendingWakeRecovery.size > 0) {
      void enqueueWrite(() => recoverPendingRtssWakeLimits());
    }
    return info;
  } catch (err) {
    const fallback: RtssStatusInfo = {
      status: parseRtssError(err),
      resolvedPath: "",
      running: false,
    };
    if (generation === statusGeneration && epoch === connectionEpoch) {
      applyStatusSnapshot(fallback, installPath);
    }
    return fallback;
  } finally {
    if (generation === statusGeneration && rtssChecking()) {
      rtssChecking.set(false);
    }
    release();
  }
}

export async function setRtssInstallPath(path: string, save = true): Promise<RtssStatusInfo> {
  if (save && path !== automationConfigs().RTSS_FRAME_LIMITER.installPath) {
    updateAutomationConfig("RTSS_FRAME_LIMITER", { installPath: path });
  }
  autoStartAttemptedKey = null;
  rtssVerifiedPath.set(null);
  const info = await refreshRtssStatus(path);
  if (info.status === "Ready" || info.status === "NotRunning") {
    void refreshActiveRtssFrameLimits();
  }
  return info;
}

export async function refreshActiveRtssFrameLimits(): Promise<Record<string, number | null>> {
  if (!elevatedSidecarActive()) return activeRtssFrameLimits();
  const status = rtssStatusInfo().status;
  if (status !== "Ready" && status !== "NotRunning") return activeRtssFrameLimits();

  const revision = ++refreshRevision;
  const epoch = connectionEpoch;
  const cfg = automationConfigs().RTSS_FRAME_LIMITER;
  const entries = await Promise.all(
    cfg.configs.map(async ({ profile }) => {
      if (!isValidRtssProfileName(profile)) return [profile, null] as const;
      try {
        const limit = await invokeCore<number>("rtss_get_frame_limit", {
          installPath: cfg.installPath,
          profile,
        });
        return [profile, typeof limit === "number" ? limit : null] as const;
      } catch {
        return [profile, null] as const;
      }
    })
  );
  if (revision !== refreshRevision || epoch !== connectionEpoch || !elevatedSidecarActive()) {
    return activeRtssFrameLimits();
  }

  const next: Record<string, number | null> = {};
  for (const [profile, value] of entries) {
    next[profile] = value;
  }
  if (!deepEqual(activeRtssFrameLimits(), next)) activeRtssFrameLimits.set(next);
  return next;
}

export function watchActiveRtssFrameLimits(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let limitsSynced = false;
  let previousStatus: RtssStatus = rtssStatusInfo().status;

  const poll = async (initial: boolean) => {
    if (stopped) return;
    if (!initial && (rtssChecking() || rtssStarting())) {
      if (pollingEnabled) {
        timer = setTimeout(() => void poll(false), 3000);
      }
      return;
    }
    const info = await refreshRtssStatus(undefined, {
      silent: !initial,
      autoStart: initial,
    });
    if (stopped) return;
    const becameReady = info.status === "Ready" && previousStatus !== "Ready";
    previousStatus = info.status;
    if (
      (initial && (info.status === "Ready" || info.status === "NotRunning")) ||
      becameReady ||
      (!limitsSynced && info.status === "Ready")
    ) {
      await refreshActiveRtssFrameLimits();
      limitsSynced = true;
    }
    if (!stopped && pollingEnabled) {
      timer = setTimeout(() => void poll(false), 3000);
    }
  };
  // Defer initial poll to a microtask so `rtssChecking.set(true)` never runs synchronously inside
  // an NSH `effect()` call stack.
  queueMicrotask(() => {
    if (!stopped) void poll(true);
  });
  return () => {
    stopped = true;
    refreshRevision++;
    if (timer !== undefined) clearTimeout(timer);
  };
}

async function performSetRtssFrameLimit(
  profile: string,
  framerateLimit: number,
  seq: number
): Promise<{ ok: boolean; errorStatus?: RtssStatus }> {
  if (!isValidRtssProfileName(profile)) {
    return { ok: false, errorStatus: "InvalidProfile" };
  }
  const clamped = Math.max(0, Math.min(1000, Math.floor(framerateLimit)));
  const installPath = automationConfigs().RTSS_FRAME_LIMITER.installPath;
  const epoch = connectionEpoch;
  const release = retainGpuSidecar();
  try {
    const ready = await ensureGpuSidecar();
    if (epoch !== connectionEpoch || profileWriteSeq.get(profile) !== seq) {
      return { ok: false };
    }
    if (!ready) {
      rtssStatusInfo.set({ status: "SidecarUnavailable", resolvedPath: "", running: false });
      rtssVerifiedPath.set(null);
      return { ok: false, errorStatus: "SidecarUnavailable" };
    }
    refreshRevision++;
    try {
      await invokeCore("rtss_set_frame_limit", {
        installPath,
        profile,
        framerateLimit: clamped,
      });
    } catch (firstErr) {
      const firstStatus = parseRtssError(firstErr);
      if (
        firstStatus !== "NotRunning" ||
        automationConfigs().RTSS_FRAME_LIMITER.autoStartRtss === false
      ) {
        throw firstErr;
      }
      const started = await startRtss(installPath);
      if (epoch !== connectionEpoch || profileWriteSeq.get(profile) !== seq) {
        return { ok: false };
      }
      if (started.status !== "Ready") {
        return { ok: false, errorStatus: started.status };
      }
      await invokeCore("rtss_set_frame_limit", {
        installPath,
        profile,
        framerateLimit: clamped,
      });
    }
    if (epoch !== connectionEpoch || profileWriteSeq.get(profile) !== seq) {
      return { ok: true };
    }
    refreshRevision++;
    activeRtssFrameLimits.update((prev) => ({ ...prev, [profile]: clamped }));
    rtssVerifiedPath.set(installPath);
    if (rtssStatusInfo().status !== "Ready") {
      rtssStatusInfo.update((prev) => ({ ...prev, status: "Ready", running: true }));
    }
    return { ok: true };
  } catch (err) {
    const status = parseRtssError(err);
    if (epoch === connectionEpoch && profileWriteSeq.get(profile) === seq) {
      if (status !== "InvalidProfile") {
        rtssStatusInfo.update((prev) => ({
          ...prev,
          status,
          running: status === "Ready",
        }));
        if (status !== "Ready") rtssVerifiedPath.set(null);
      }
    }
    return { ok: false, errorStatus: status };
  } finally {
    release();
  }
}

export function setRtssFrameLimitForProfile(
  profile: string,
  framerateLimit: number
): Promise<boolean> {
  pendingWakeRecovery.delete(profile);
  const seq = nextProfileSeq(profile);
  return enqueueWrite(async () => {
    if (profileWriteSeq.get(profile) !== seq) return false;
    const { ok } = await performSetRtssFrameLimit(profile, framerateLimit, seq);
    return ok;
  });
}

async function applyAutomationEntry(
  profile: string,
  appLabel: string,
  value: RtssFrameLimitValue,
  reason: EventLogFrameLimitChanged["reason"],
  guard: {
    sleepTransition?: SleepModeTransition;
    prepGen?: number;
  }
): Promise<boolean> {
  if (value === null) return false;

  const isStale = (): boolean => {
    const cfg = automationConfigs().RTSS_FRAME_LIMITER;
    if (!cfg.enabled) return true;
    const entry = cfg.configs.find((c) => c.profile === profile);
    if (!entry) return true;
    if (guard.sleepTransition) {
      if (
        guard.sleepTransition !== lastSleepModeTransition() ||
        sleepMode() !== guard.sleepTransition.enabled
      ) {
        return true;
      }
      const expected = guard.sleepTransition.enabled ? entry.onSleepEnable : entry.onSleepDisable;
      return expected !== value;
    }
    if (guard.prepGen !== undefined) {
      return guard.prepGen !== sleepPrepGeneration || entry.onSleepPreparation !== value;
    }
    return false;
  };

  if (isStale()) return false;

  const release = retainGpuSidecar();
  let ok = false;
  let errorStatus: RtssStatus | undefined;
  try {
    const ready = await ensureGpuSidecar();
    if (isStale()) return false;
    if (ready) {
      const seq = nextProfileSeq(profile);
      const res = await performSetRtssFrameLimit(profile, value, seq);
      ok = res.ok;
      errorStatus = res.errorStatus;
    } else {
      errorStatus = "SidecarUnavailable";
      rtssStatusInfo.set({ status: "SidecarUnavailable", resolvedPath: "", running: false });
      rtssVerifiedPath.set(null);
    }
  } finally {
    release();
  }

  if (isStale()) return ok;

  if (ok) {
    pendingWakeRecovery.delete(profile);
  } else if (
    reason === "SLEEP_MODE_DISABLED" &&
    guard.sleepTransition &&
    (errorStatus === "SidecarUnavailable" || errorStatus === "NotRunning")
  ) {
    pendingWakeRecovery.set(profile, {
      profile,
      appLabel,
      value,
      transition: guard.sleepTransition,
    });
  }

  const failure: EventLogFailure | undefined = ok
    ? undefined
    : errorStatus === "SidecarUnavailable"
      ? "SEE_MESSAGE_CENTRE"
      : "UNKNOWN";
  logEvent({
    type: "frameLimitChanged",
    appName: displayRtssProfileLabel(profile, appLabel),
    limit: formatRtssLimitForLog(value),
    reason,
    failure,
  });
  return ok;
}

export function applyRtssFrameLimitAutomation(
  profile: string,
  appLabel: string,
  value: RtssFrameLimitValue,
  reason?: EventLogFrameLimitChanged["reason"]
): Promise<boolean> {
  if (value === null) return Promise.resolve(false);
  const sleepTransition =
    reason === "SLEEP_MODE_ENABLED" || reason === "SLEEP_MODE_DISABLED"
      ? (lastSleepModeTransition() ?? undefined)
      : undefined;
  const prepGen = reason === "SLEEP_PREPARATION" ? sleepPrepGeneration : undefined;
  return enqueueWrite(() =>
    applyAutomationEntry(profile, appLabel, value, reason ?? "SLEEP_MODE_ENABLED", {
      sleepTransition,
      prepGen,
    })
  );
}

async function applyForSleepState(transition: SleepModeTransition): Promise<void> {
  if (transition !== lastSleepModeTransition()) return;
  const asleep = transition.enabled;
  if (asleep) pendingWakeRecovery.clear();
  const cfg = automationConfigs().RTSS_FRAME_LIMITER;
  if (!cfg.enabled) return;
  for (const appConfig of cfg.configs) {
    if (transition !== lastSleepModeTransition()) return;
    const value = asleep ? appConfig.onSleepEnable : appConfig.onSleepDisable;
    await applyAutomationEntry(
      appConfig.profile,
      appConfig.appLabel,
      value,
      asleep ? "SLEEP_MODE_ENABLED" : "SLEEP_MODE_DISABLED",
      { sleepTransition: transition }
    );
  }
}

async function applyForSleepPreparation(prepGen: number): Promise<void> {
  if (prepGen !== sleepPrepGeneration) return;
  const cfg = automationConfigs().RTSS_FRAME_LIMITER;
  if (!cfg.enabled) return;
  for (const appConfig of cfg.configs) {
    if (prepGen !== sleepPrepGeneration) return;
    await applyAutomationEntry(
      appConfig.profile,
      appConfig.appLabel,
      appConfig.onSleepPreparation,
      "SLEEP_PREPARATION",
      { prepGen }
    );
  }
}

async function recoverPendingRtssWakeLimits(): Promise<void> {
  if (pendingWakeRecovery.size === 0 || sleepMode() || !elevatedSidecarActive()) return;
  const entries = Array.from(pendingWakeRecovery.values());
  pendingWakeRecovery.clear();
  for (const entry of entries) {
    if (sleepMode() || entry.transition !== lastSleepModeTransition()) return;
    await applyAutomationEntry(
      entry.profile,
      entry.appLabel,
      entry.value,
      "SLEEP_MODE_DISABLED",
      { sleepTransition: entry.transition }
    );
  }
}

export function initRtssFrameLimiterService(options?: { poll?: boolean }): void {
  if (initialized) return;
  initialized = true;

  unsubscribers = [
    onSleepModeChange((transition) => {
      void enqueueWrite(() => applyForSleepState(transition)).catch((err) =>
        console.error("[RTSS] Sleep transition failed:", err)
      );
    }),
    onSleepPreparation(() => {
      const prepGen = ++sleepPrepGeneration;
      void enqueueWrite(() => applyForSleepPreparation(prepGen)).catch((err) =>
        console.error("[RTSS] Sleep preparation failed:", err)
      );
    }),
    onElevatedSidecarChange((active) => {
      if (!active) {
        connectionEpoch++;
        statusGeneration++;
        refreshRevision++;
        rtssChecking.set(false);
        rtssStarting.set(false);
        startPromise = null;
        autoStartAttemptedKey = null;
        rtssVerifiedPath.set(null);
        rtssStatusInfo.set(INITIAL_STATUS);
        activeRtssFrameLimits.set({});
      } else if (pendingWakeRecovery.size > 0) {
        void enqueueWrite(() => recoverPendingRtssWakeLimits()).catch((err) =>
          console.error("[RTSS] Wake recovery failed:", err)
        );
      }
    }),
  ];

  pollingEnabled = options?.poll !== false;
}

export function resetRtssFrameLimiterForTest(): void {
  initialized = false;
  refreshRevision++;
  statusGeneration++;
  connectionEpoch++;
  sleepPrepGeneration++;
  pollingEnabled = true;
  writeQueue = Promise.resolve();
  profileWriteSeq.clear();
  pendingWakeRecovery.clear();
  for (const unsub of unsubscribers) {
    unsub();
  }
  unsubscribers = [];
  rtssChecking.set(false);
  rtssStarting.set(false);
  startPromise = null;
  autoStartAttemptedKey = null;
  rtssVerifiedPath.set(null);
  rtssStatusInfo.set(INITIAL_STATUS);
  activeRtssFrameLimits.set({});
}
