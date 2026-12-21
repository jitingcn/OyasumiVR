import { computed, effect, openUrl, signal, untracked } from "nsh";
import type { RouteId } from "../../../contracts/routes";
import { t } from "../../../i18n";
import type {
  DisableResult,
  EnableResult,
  ExecutableReferenceStatus,
  NvmlStatus,
} from "../../../models";
import { AUTOMATION_CONFIGS_DEFAULT } from "../../../models/automations";
import type { TString } from "../../../models/translatable-string";
import {
  appSettings,
  automationConfigs,
  invokeCore,
  onCoreEvent,
  storeRecoveryFallbacks,
  updateAppSettings,
  updateAutomationConfig,
} from "../../foundation";
import type { SurfaceUi } from "../../surface-ui";
import { oscVrchatAddress, oscVrchatOscQueryAddress } from "../osc";
import { vrchatProcessActive, vrchatSocketStatus, vrchatStatus } from "../vrchat-api";
import { vrcLogCurrentFile } from "../vrchat-log";

export type MessageCenterSeverity = "info" | "warning" | "error";

export interface MessageCenterAction {
  label: TString;
  action: (ui?: SurfaceUi) => void | Promise<void>;
}

export interface MessageCenterItem {
  id: string;
  title: TString;
  message: TString;
  closeable?: boolean;
  hideable?: boolean;
  type?: MessageCenterSeverity;
  actions?: MessageCenterAction[];
}

export type ElevatedFeaturesMonitorFailure =
  | { operation: "enable"; result: Exclude<EnableResult, { result: "ok" }> }
  | { operation: "disable"; result: Exclude<DisableResult, { result: "ok" }> };

export interface MessageCenterMonitorProviders {
  isGpuAutomationsEnabled?: () => boolean;
  isRtssFrameLimiterEnabled?: () => boolean;
  isElevatedSidecarActive?: () => boolean;
  getElevatedSidecarOperation?: () => "idle" | "enabling" | "disabling";
  getElevatedSidecarFailure?: () => ElevatedFeaturesMonitorFailure | null;
  getMsiAfterburnerStatus?: () => ExecutableReferenceStatus;
  getNvmlStatus?: () => NvmlStatus;
  getEnabledLighthouseCount?: () => number;
  hasLighthouseConsoleError?: () => boolean;
  isPsvr2ToolkitMissing?: () => boolean;
  getPairableSteamFrameDeviceIds?: () => string[];
  isVrchatProcessSustained?: () => boolean;
  isVrchatWebsocketDisconnected?: () => boolean;
  gpuSidecarGraceDelayMs?: number;
  sustainedWarningDelayMs?: number;
  wsStableConnectionDurationMs?: number;
  onEnableElevatedFeatures?: () => void | Promise<void>;
  onDisableElevatedFeatures?: () => void | Promise<void>;
  onDisableGpuAutomations?: () => void | Promise<void>;
  onDisableRtssFrameLimiter?: () => void | Promise<void>;
  onCalibrateSleepDetector?: (ui?: SurfaceUi) => void;
  onPairSteamFrame?: (deviceId: string, ui?: SurfaceUi) => void;
  onOpenDebugReport?: (ui?: SurfaceUi) => void;
  onOpenSettingsRoute?: (route: RouteId, ui?: SurfaceUi) => void;
}

interface LighthouseConnectsState {
  failing: boolean;
  restarting: boolean;
  restarted: boolean;
  restartFailed: boolean;
}

const SUPPORT_DISCORD_URL = "https://discord.gg/7MqdPJhYxC";
const PSVR2_TOOLKIT_URL = "https://github.com/BnuuySolutions/PSVR2Toolkit";
const LIGHTHOUSE_CONSOLE_HELP_URL =
  "https://raphii.co/oyasumivr/hidden/troubleshooting/lighthouse-console-unavailable/";
const VRC_LOG_HELP_URL =
  "https://raphii.co/oyasumivr/hidden/troubleshooting/vrchat-logs-required/";
const VRC_OSC_HELP_URL =
  "https://raphii.co/oyasumivr/hidden/troubleshooting/vrchat-osc-unavailable/";
const DEFAULT_SUSTAINED_WARNING_DELAY_MS = 60_000;
const DEFAULT_WS_STABLE_CONNECTION_DURATION_MS = 5_000;
const DEFAULT_GPU_SIDECAR_GRACE_DELAY_MS = 5_000;

const INITIAL_LIGHTHOUSE_CONNECTS_STATE: LighthouseConnectsState = {
  failing: false,
  restarting: false,
  restarted: false,
  restartFailed: false,
};

function openExternal(url: string): void {
  void openUrl(url).catch(() => undefined);
}

/** Resolves a plain translation key or parameterized `TString` into localized text. */
export function resolveTranslatableString(value: TString): string {
  if (typeof value === "string") {
    return t(value);
  }
  return t(value.string, value.values);
}

/** Manually added message center items (e.g. runtime alerts from automations). */
const manualMessages = signal<MessageCenterItem[]>([]);
const dismissedMonitorIds = signal<ReadonlySet<string>>(new Set());

const monitorProvidersSignal = signal<MessageCenterMonitorProviders>({});
const monitorsActive = signal(false);
const vrcRunningElapsed = signal(false);
const vrcWsStableElapsed = signal(false);
const vrcWsWarnElapsed = signal(false);
const gpuSidecarGraceElapsed = signal(false);
const lighthouseConnectsState = signal<LighthouseConnectsState>({
  ...INITIAL_LIGHTHOUSE_CONNECTS_STATE,
});

const vrcWebsocketStablyConnected = computed(
  () => vrchatSocketStatus() === "OPEN" && vrcWsStableElapsed()
);

let monitorsEffectInstalled = false;
let monitorSessionGeneration = 0;
let vrcRunningTimer: ReturnType<typeof setTimeout> | null = null;
let vrcWsStableTimer: ReturnType<typeof setTimeout> | null = null;
let vrcWsWarnTimer: ReturnType<typeof setTimeout> | null = null;
let gpuSidecarGraceTimer: ReturnType<typeof setTimeout> | null = null;
let stopCoreListeners: Array<() => void> = [];

function clearMonitorTimers(): void {
  if (vrcRunningTimer !== null) {
    clearTimeout(vrcRunningTimer);
    vrcRunningTimer = null;
  }
  if (vrcWsStableTimer !== null) {
    clearTimeout(vrcWsStableTimer);
    vrcWsStableTimer = null;
  }
  if (vrcWsWarnTimer !== null) {
    clearTimeout(vrcWsWarnTimer);
    vrcWsWarnTimer = null;
  }
  if (gpuSidecarGraceTimer !== null) {
    clearTimeout(gpuSidecarGraceTimer);
    gpuSidecarGraceTimer = null;
  }
}

function clearCoreListeners(): void {
  for (const stop of stopCoreListeners) {
    try {
      stop();
    } catch {
      // Ignore listener teardown errors.
    }
  }
  stopCoreListeners = [];
}

function resetTransientMonitorState(): void {
  vrcRunningElapsed.set(false);
  vrcWsStableElapsed.set(false);
  vrcWsWarnElapsed.set(false);
  gpuSidecarGraceElapsed.set(false);
  lighthouseConnectsState.set({ ...INITIAL_LIGHTHOUSE_CONNECTS_STATE });
  dismissedMonitorIds.set(new Set());
}

async function restartLighthouseBluetooth(): Promise<void> {
  const current = lighthouseConnectsState();
  if (current.restarting) return;
  const gen = monitorSessionGeneration;
  lighthouseConnectsState.set({ ...current, restarting: true, restartFailed: false });
  try {
    await invokeCore("lighthouse_restart_bluetooth_radio");
    if (gen !== monitorSessionGeneration) return;
    lighthouseConnectsState.set({
      failing: false,
      restarting: false,
      restarted: true,
      restartFailed: false,
    });
  } catch (err) {
    if (gen !== monitorSessionGeneration) return;
    console.error("[LighthouseConnectsFailing] Could not restart Bluetooth radio:", err);
    lighthouseConnectsState.update((prev) => ({
      ...prev,
      restarting: false,
      restartFailed: prev.failing,
    }));
  }
}

function afterburnerErrorMessageKey(status: ExecutableReferenceStatus): TString | null {
  switch (status) {
    case "NOT_FOUND":
      return "message-center.messages.gpuAutomationsAfterburnerError.message.NOT_FOUND";
    case "INVALID_EXECUTABLE":
      return "message-center.messages.gpuAutomationsAfterburnerError.message.INVALID_EXECUTABLE";
    case "INVALID_SIGNATURE":
      return "message-center.messages.gpuAutomationsAfterburnerError.message.INVALID_SIGNATURE";
    case "UNKNOWN_ERROR":
      return "message-center.messages.gpuAutomationsAfterburnerError.message.UNKNOWN_ERROR";
    default:
      return null;
  }
}

function nvmlErrorMessage(status: NvmlStatus): TString | null {
  switch (status) {
    case "NoPermission":
      return "gpu-automations.powerLimiting.disabled.noPermission";
    case "DriverNotLoaded":
      return {
        string: "gpu-automations.powerLimiting.disabled.noNvidia",
        values: { code: "DRIVER_NOT_LOADED" },
      };
    case "LibLoadingError":
      return {
        string: "gpu-automations.powerLimiting.disabled.noNvidia",
        values: { code: "LIB_LOADING_ERROR" },
      };
    case "NvmlUnknownError":
    case "UnknownError":
      return "gpu-automations.powerLimiting.disabled.unknown";
    default:
      return null;
  }
}

function isRtssSidecarMissingCondition(p: MessageCenterMonitorProviders): boolean {
  const configs = automationConfigs();
  const rtssEnabled =
    p.isRtssFrameLimiterEnabled?.() ??
    (configs.RTSS_FRAME_LIMITER.enabled &&
      configs.RTSS_FRAME_LIMITER.configs.some(
        (c) =>
          c.onSleepEnable !== null ||
          c.onSleepDisable !== null ||
          c.onSleepPreparation !== null
      ));
  const sidecarActive = p.isElevatedSidecarActive?.() ?? false;
  const elevatedFailure = p.getElevatedSidecarFailure?.() ?? null;
  return rtssEnabled && !sidecarActive && !elevatedFailure;
}

function isGpuSidecarMissingCondition(p: MessageCenterMonitorProviders): boolean {
  const configs = automationConfigs();
  const gpuEnabled =
    p.isGpuAutomationsEnabled?.() ??
    (configs.GPU_POWER_LIMITS.enabled && configs.MSI_AFTERBURNER.enabled);
  const sidecarActive = p.isElevatedSidecarActive?.() ?? false;
  const elevatedFailure = p.getElevatedSidecarFailure?.() ?? null;
  return (gpuEnabled && !sidecarActive && !elevatedFailure) || isRtssSidecarMissingCondition(p);
}

const monitorMessages = computed<MessageCenterItem[]>(() => {
  if (!monitorsActive()) return [];
  return buildMonitorMessages(monitorProvidersSignal());
});

/** All currently active message center items (manual + active health monitors). */
export const messages = computed<MessageCenterItem[]>(() => {
  const dismissed = dismissedMonitorIds();
  const map = new Map<string, MessageCenterItem>();
  for (const item of monitorMessages()) {
    if (item.closeable && dismissed.has(item.id)) continue;
    map.set(item.id, item);
  }
  for (const item of manualMessages()) {
    map.set(item.id, item);
  }
  return Array.from(map.values());
});

/** Reactive list of message IDs hidden by the user in `AppSettings.hiddenMessageIds`. */
export const hiddenMessageIds = computed<string[]>(() => appSettings().hiddenMessageIds);

/** Visible (non-hidden) message center items. */
export const visibleMessages = computed<MessageCenterItem[]>(() => {
  const hidden = new Set(hiddenMessageIds());
  return messages().filter((item) => !hidden.has(item.id));
});

/** Count of visible messages for the titlebar badge. */
export const unreadMessageCount = computed<number>(() => visibleMessages().length);

/** Adds or updates a message center item by `id`. */
export function addMessage(item: MessageCenterItem): void {
  manualMessages.update((prev) => {
    const idx = prev.findIndex((existing) => existing.id === item.id);
    if (idx === -1) return [...prev, item];
    const next = [...prev];
    next[idx] = item;
    return next;
  });
}

/** Removes a manual message or dismisses a closeable monitor message by `id`. */
export function removeMessage(id: string): void {
  manualMessages.update((prev) => prev.filter((item) => item.id !== id));
  if (monitorMessages().some((item) => item.id === id && item.closeable)) {
    dismissedMonitorIds.update((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }
}

/** Hides a message by `id` and persists the change to `AppSettings`. */
export function hideMessage(id: string): void {
  const current = appSettings().hiddenMessageIds;
  if (current.includes(id)) return;
  updateAppSettings({ hiddenMessageIds: [...current, id] });
}

/** Unhides a previously hidden message `id`. */
export function unhideMessage(id: string): void {
  const current = appSettings().hiddenMessageIds;
  if (!current.includes(id)) return;
  updateAppSettings({ hiddenMessageIds: current.filter((item) => item !== id) });
}

/** Toggles whether `id` is hidden in `AppSettings.hiddenMessageIds`. */
export function toggleMessageIdHidden(id: string): void {
  if (appSettings().hiddenMessageIds.includes(id)) {
    unhideMessage(id);
  } else {
    hideMessage(id);
  }
}

/** Restores visibility for all hidden message IDs. */
export function unhideAllMessages(): void {
  if (appSettings().hiddenMessageIds.length === 0) return;
  updateAppSettings({ hiddenMessageIds: [] });
}

function buildMonitorMessages(p: MessageCenterMonitorProviders): MessageCenterItem[] {
  const configs = automationConfigs();
  const out: MessageCenterItem[] = [];
  const pushIf = (active: boolean, item: MessageCenterItem) => {
    if (active) out.push(item);
  };

  // 1. Sleep detector calibration pending
  const sleepCfg = configs.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR;
  const calibrationRequired =
    sleepCfg.enabled &&
    sleepCfg.calibrationValue ===
      AUTOMATION_CONFIGS_DEFAULT.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.calibrationValue;
  pushIf(calibrationRequired, {
    id: "sleepCalibrationRequired",
    title: "message-center.messages.sleepCalibrationRequired.title",
    message: "message-center.messages.sleepCalibrationRequired.message",
    hideable: true,
    type: "info",
    actions: p.onCalibrateSleepDetector
      ? [
          {
            label: "message-center.messages.sleepCalibrationRequired.calibrate",
            action: (ui) => p.onCalibrateSleepDetector?.(ui),
          },
        ]
      : undefined,
  });

  // 2. Elevated features enable/disable failure
  const elevatedFailure = p.getElevatedSidecarFailure?.() ?? null;
  if (elevatedFailure) {
    if (
      elevatedFailure.operation === "enable" &&
      elevatedFailure.result.result === "promptDeclined"
    ) {
      out.push({
        id: "elevatedFeaturesFailure",
        title: "message-center.messages.elevatedFeaturesFailure.startupPromptNotApproved.title",
        message: "message-center.messages.elevatedFeaturesFailure.startupPromptNotApproved.message",
        type: "warning",
        actions: p.onEnableElevatedFeatures
          ? [
              {
                label:
                  "message-center.messages.elevatedFeaturesFailure.startupPromptNotApproved.actions.enable",
                action: () => p.onEnableElevatedFeatures?.(),
              },
            ]
          : undefined,
      });
    } else {
      const actions: MessageCenterAction[] = [];
      if (elevatedFailure.operation === "enable" && p.onEnableElevatedFeatures) {
        actions.push({
          label: "message-center.messages.elevatedFeaturesFailure.actions.retry",
          action: () => p.onEnableElevatedFeatures?.(),
        });
      } else if (elevatedFailure.operation === "disable" && p.onDisableElevatedFeatures) {
        actions.push({
          label: "message-center.messages.elevatedFeaturesFailure.actions.retry",
          action: () => p.onDisableElevatedFeatures?.(),
        });
      }
      if (p.onOpenDebugReport) {
        actions.push({
          label: "message-center.actions.uploadDebugReport",
          action: (ui) => p.onOpenDebugReport?.(ui),
        });
      } else if (p.onOpenSettingsRoute) {
        actions.push({
          label: "message-center.actions.uploadDebugReport",
          action: (ui) => p.onOpenSettingsRoute?.("settingsTroubleshooting", ui),
        });
      }
      actions.push({
        label: "message-center.actions.supportDiscord",
        action: () => openExternal(SUPPORT_DISCORD_URL),
      });
      out.push({
        id: "elevatedFeaturesFailure",
        title:
          elevatedFailure.operation === "enable"
            ? "message-center.messages.elevatedFeaturesFailure.enable.title"
            : "message-center.messages.elevatedFeaturesFailure.disable.title",
        message:
          elevatedFailure.result.result === "notSupported"
            ? "settings.general.adminPrivileges.errors.notSupported"
            : elevatedFailure.operation === "enable"
              ? "message-center.messages.elevatedFeaturesFailure.enable.message"
              : "message-center.messages.elevatedFeaturesFailure.disable.message",
        type: "error",
        actions,
      });
    }
  }

  // 3. GPU automations: elevated sidecar not running (after 5s startup grace; kept visible during enable)
  const gpuEnabled =
    p.isGpuAutomationsEnabled?.() ??
    (configs.GPU_POWER_LIMITS.enabled && configs.MSI_AFTERBURNER.enabled);
  const sidecarActive = p.isElevatedSidecarActive?.() ?? false;
  const gpuSidecarMissing = gpuEnabled && !sidecarActive && !elevatedFailure;
  if (gpuSidecarMissing && gpuSidecarGraceElapsed()) {
    const actions: MessageCenterAction[] = [];
    if (p.onDisableGpuAutomations) {
      actions.push({
        label: "message-center.messages.gpuAutomationsSidecarNotRunning.actions.disable",
        action: () => p.onDisableGpuAutomations?.(),
      });
    }
    if (p.onEnableElevatedFeatures) {
      actions.push({
        label: "message-center.messages.gpuAutomationsSidecarNotRunning.actions.elevate",
        action: () => p.onEnableElevatedFeatures?.(),
      });
    }
    out.push({
      id: "gpuAutomationsSidecarNotRunning",
      title: "message-center.messages.gpuAutomationsSidecarNotRunning.title",
      message: "message-center.messages.gpuAutomationsSidecarNotRunning.message",
      hideable: false,
      type: "warning",
      actions,
    });
  }

  // 3b. RTSS software frame limiter: elevated sidecar not running
  if (isRtssSidecarMissingCondition(p) && gpuSidecarGraceElapsed()) {
    const actions: MessageCenterAction[] = [
      {
        label: "message-center.messages.rtssSidecarNotRunning.actions.disable",
        action: () => {
          if (p.onDisableRtssFrameLimiter) {
            void p.onDisableRtssFrameLimiter();
          } else {
            updateAutomationConfig("RTSS_FRAME_LIMITER", { enabled: false });
          }
        },
      },
    ];
    if (p.onEnableElevatedFeatures) {
      actions.push({
        label: "message-center.messages.rtssSidecarNotRunning.actions.elevate",
        action: () => p.onEnableElevatedFeatures?.(),
      });
    }
    out.push({
      id: "rtssSidecarNotRunning",
      title: "message-center.messages.rtssSidecarNotRunning.title",
      message: "message-center.messages.rtssSidecarNotRunning.message",
      hideable: false,
      type: "warning",
      actions,
    });
  }

  // 4. GPU automations: MSI Afterburner executable verification failure
  const afterburnerActive =
    configs.MSI_AFTERBURNER.onSleepEnableProfile > 0 ||
    configs.MSI_AFTERBURNER.onSleepDisableProfile > 0;
  const afterburnerMsg = afterburnerErrorMessageKey(p.getMsiAfterburnerStatus?.() ?? "UNKNOWN");
  if (gpuEnabled && sidecarActive && afterburnerActive && afterburnerMsg !== null) {
    const actions: MessageCenterAction[] = [
      {
        label: "message-center.messages.gpuAutomationsAfterburnerError.actions.disable",
        action: () => {
          updateAutomationConfig("MSI_AFTERBURNER", {
            onSleepEnableProfile: 0,
            onSleepDisableProfile: 0,
          });
        },
      },
    ];
    if (p.onOpenSettingsRoute) {
      actions.push({
        label: "message-center.actions.configure",
        action: (ui) => p.onOpenSettingsRoute?.("gpuAutomations", ui),
      });
    }
    out.push({
      id: "gpuAutomationsAfterburnerError",
      title: "message-center.messages.gpuAutomationsAfterburnerError.title",
      message: afterburnerMsg,
      hideable: false,
      type: "warning",
      actions,
    });
  }

  // 5. GPU automations: NVML driver/permission failure (power limits or clock locking)
  const powerLimitsActive =
    configs.GPU_POWER_LIMITS.enabled &&
    (configs.GPU_POWER_LIMITS.onSleepEnable.enabled ||
      configs.GPU_POWER_LIMITS.onSleepDisable.enabled);
  const clockLimitsActive =
    configs.GPU_CLOCK_LIMITS.enabled &&
    (configs.GPU_CLOCK_LIMITS.onSleepEnable.enabled ||
      configs.GPU_CLOCK_LIMITS.onSleepDisable.enabled);
  const nvmlAutomationActive = powerLimitsActive || clockLimitsActive;
  const nvmlMsg = nvmlErrorMessage(p.getNvmlStatus?.() ?? "InitComplete");
  if (gpuEnabled && sidecarActive && nvmlAutomationActive && nvmlMsg !== null) {
    out.push({
      id: "gpuAutomationsNvmlError",
      title: "message-center.messages.gpuAutomationsNvmlError.title",
      message: nvmlMsg,
      hideable: false,
      type: "warning",
      actions: [
        {
          label: "message-center.messages.gpuAutomationsNvmlError.actions.disable",
          action: () => {
            updateAutomationConfig("GPU_POWER_LIMITS", {
              onSleepEnable: { ...configs.GPU_POWER_LIMITS.onSleepEnable, enabled: false },
              onSleepDisable: { ...configs.GPU_POWER_LIMITS.onSleepDisable, enabled: false },
            });
            updateAutomationConfig("GPU_CLOCK_LIMITS", {
              onSleepEnable: { ...configs.GPU_CLOCK_LIMITS.onSleepEnable, enabled: false },
              onSleepDisable: { ...configs.GPU_CLOCK_LIMITS.onSleepDisable, enabled: false },
            });
          },
        },
      ],
    });
  }

  // 6. Many base stations detected (> 4 enabled lighthouses)
  pushIf((p.getEnabledLighthouseCount?.() ?? 0) > 4, {
    id: "manyLighthousesDetected",
    title: "message-center.messages.manyLighthousesDetected.title",
    message: "message-center.messages.manyLighthousesDetected.message",
    hideable: true,
    type: "info",
    actions: [],
  });

  // 7. Lighthouse console unavailable while controllable Lighthouse devices exist
  if (p.hasLighthouseConsoleError?.() === true) {
    const actions: MessageCenterAction[] = [
      {
        label: "message-center.actions.moreInfo",
        action: () => openExternal(LIGHTHOUSE_CONSOLE_HELP_URL),
      },
    ];
    if (p.onOpenSettingsRoute) {
      actions.push({
        label: "message-center.actions.configure",
        action: (ui) => p.onOpenSettingsRoute?.("settingsGeneral", ui),
      });
    }
    out.push({
      id: "lighthouseConsoleError",
      title: "message-center.messages.lighthouseConsoleError.title",
      message: "message-center.messages.lighthouseConsoleError.message",
      hideable: true,
      type: "warning",
      actions,
    });
  }

  // 8. Lighthouse Bluetooth connections failing streak
  const lhConn = lighthouseConnectsState();
  pushIf(lhConn.failing && !lhConn.restarting && !lhConn.restarted, {
    id: "lighthouseConnectsFailing",
    title: "message-center.messages.lighthouseConnectsFailing.title",
    message: lhConn.restartFailed
      ? "message-center.messages.lighthouseConnectsFailing.restartFailed"
      : "message-center.messages.lighthouseConnectsFailing.message",
    hideable: true,
    type: "warning",
    actions: [
      {
        label: "message-center.messages.lighthouseConnectsFailing.actions.restartBluetooth",
        action: () => restartLighthouseBluetooth(),
      },
    ],
  });

  // 9. PSVR2Toolkit not installed when Sony PS VR2 HMD lacks analog gain support
  pushIf(p.isPsvr2ToolkitMissing?.() === true, {
    id: "psvr2ToolkitMissing",
    title: "message-center.messages.psvr2ToolkitMissing.title",
    message: "message-center.messages.psvr2ToolkitMissing.message",
    hideable: true,
    type: "info",
    actions: [
      {
        label: "message-center.actions.moreInfo",
        action: () => openExternal(PSVR2_TOOLKIT_URL),
      },
    ],
  });

  // 10. VRChat log files missing while VRChat has been running continuously
  const vrcRunningSustained =
    p.isVrchatProcessSustained?.() ?? (vrchatProcessActive() && vrcRunningElapsed());
  pushIf(vrcRunningSustained && !vrcLogCurrentFile(), {
    id: "vrcLogMissing",
    title: "message-center.messages.vrcLogMissing.title",
    message: "message-center.messages.vrcLogMissing.message",
    hideable: true,
    type: "warning",
    actions: [
      {
        label: "message-center.actions.moreInfo",
        action: () => openExternal(VRC_LOG_HELP_URL),
      },
    ],
  });

  // 11. VRChat OSC/OSCQuery unavailable while VRChat has been running continuously
  pushIf(vrcRunningSustained && (!oscVrchatAddress() || !oscVrchatOscQueryAddress()), {
    id: "vrcOscMissing",
    title: "message-center.messages.vrcOscMissing.title",
    message: "message-center.messages.vrcOscMissing.message",
    hideable: true,
    type: "warning",
    actions: [
      {
        label: "message-center.actions.moreInfo",
        action: () => openExternal(VRC_OSC_HELP_URL),
      },
    ],
  });

  // 12. VRChat websocket disconnected (only while logged in, after sustained disconnect without 5s stable OPEN)
  const wsDisconnected =
    p.isVrchatWebsocketDisconnected?.() ??
    (vrchatStatus() === "LOGGED_IN" && !vrcWebsocketStablyConnected() && vrcWsWarnElapsed());
  pushIf(wsDisconnected, {
    id: "vrcWebsocketDisconnected",
    title: "message-center.messages.vrcWebsocketDisconnected.title",
    message: "message-center.messages.vrcWebsocketDisconnected.message",
    hideable: true,
    type: "warning",
    actions: [],
  });

  // 13. Unpaired Steam Frame headset invitations
  for (const deviceId of p.getPairableSteamFrameDeviceIds?.() ?? []) {
    out.push({
      id: `framePairable-${deviceId}`,
      title: "steamFrame.invitation.title",
      message: "steamFrame.invitation.body",
      hideable: true,
      type: "info",
      actions: p.onPairSteamFrame
        ? [
            {
              label: "steamFrame.actions.pair",
              action: (ui) => p.onPairSteamFrame?.(deviceId, ui),
            },
          ]
        : undefined,
    });
  }

  // 14. Store migration recovery fallback notices
  for (const store of storeRecoveryFallbacks()) {
    out.push({
      id: `migrationRecovery:${store}`,
      title: { string: "migration-recovery.title", values: { store } },
      message: { string: "migration-recovery.message", values: { store } },
      closeable: true,
      type: "error",
      actions: [
        {
          label: "message-center.actions.supportDiscord",
          action: () => openExternal(SUPPORT_DISCORD_URL),
        },
      ],
    });
  }

  return out;
}

/** Installs reactive evaluation for authentic OyasumiVR Message Center health monitors. */
export function initMessageCenterMonitors(providers: MessageCenterMonitorProviders = {}): () => void {
  monitorSessionGeneration += 1;
  const sessionGen = monitorSessionGeneration;
  clearCoreListeners();
  clearMonitorTimers();
  resetTransientMonitorState();
  monitorProvidersSignal.set(providers);
  monitorsActive.set(true);

  stopCoreListeners = [
    onCoreEvent("lighthouse-connects-failing-event", () => {
      if (sessionGen !== monitorSessionGeneration) return;
      lighthouseConnectsState.update((prev) => ({
        ...prev,
        failing: true,
        restartFailed: false,
      }));
    }),
    onCoreEvent("lighthouse-connects-recovered-event", () => {
      if (sessionGen !== monitorSessionGeneration) return;
      lighthouseConnectsState.update((prev) => ({
        ...prev,
        failing: false,
        restartFailed: false,
      }));
    }),
  ];

  if (!monitorsEffectInstalled) {
    monitorsEffectInstalled = true;

    // Sustained VRChat process running timer (60s before vrcLogMissing / vrcOscMissing)
    effect(() => {
      const active = monitorsActive();
      const p = monitorProvidersSignal();
      const running = active && vrchatProcessActive();
      const gen = monitorSessionGeneration;
      const delayMs = p.sustainedWarningDelayMs ?? DEFAULT_SUSTAINED_WARNING_DELAY_MS;

      if (running) {
        if (!untracked(vrcRunningElapsed) && vrcRunningTimer === null) {
          vrcRunningTimer = setTimeout(() => {
            vrcRunningTimer = null;
            if (gen === monitorSessionGeneration && monitorsActive() && vrchatProcessActive()) {
              vrcRunningElapsed.set(true);
            }
          }, delayMs);
        }
      } else {
        if (vrcRunningTimer !== null) {
          clearTimeout(vrcRunningTimer);
          vrcRunningTimer = null;
        }
        if (untracked(vrcRunningElapsed)) {
          queueMicrotask(() => {
            if (gen === monitorSessionGeneration && (!monitorsActive() || !vrchatProcessActive())) {
              vrcRunningElapsed.set(false);
            }
          });
        }
      }
    });

    // VRChat websocket stable-OPEN timer (5s continuous OPEN before considered recovered)
    effect(() => {
      const active = monitorsActive();
      const p = monitorProvidersSignal();
      const isOpen = active && vrchatSocketStatus() === "OPEN";
      const gen = monitorSessionGeneration;
      const stableMs = p.wsStableConnectionDurationMs ?? DEFAULT_WS_STABLE_CONNECTION_DURATION_MS;

      if (isOpen) {
        if (!untracked(vrcWsStableElapsed) && vrcWsStableTimer === null) {
          vrcWsStableTimer = setTimeout(() => {
            vrcWsStableTimer = null;
            if (
              gen === monitorSessionGeneration &&
              monitorsActive() &&
              vrchatSocketStatus() === "OPEN"
            ) {
              vrcWsStableElapsed.set(true);
            }
          }, stableMs);
        }
      } else {
        if (vrcWsStableTimer !== null) {
          clearTimeout(vrcWsStableTimer);
          vrcWsStableTimer = null;
        }
        if (untracked(vrcWsStableElapsed)) {
          queueMicrotask(() => {
            if (
              gen === monitorSessionGeneration &&
              (!monitorsActive() || vrchatSocketStatus() !== "OPEN")
            ) {
              vrcWsStableElapsed.set(false);
            }
          });
        }
      }
    });

    // VRChat websocket warning delay timer (60s while LOGGED_IN without stable connection)
    effect(() => {
      const active = monitorsActive();
      const p = monitorProvidersSignal();
      const shouldWarn = active && vrchatStatus() === "LOGGED_IN" && !vrcWebsocketStablyConnected();
      const gen = monitorSessionGeneration;
      const delayMs = p.sustainedWarningDelayMs ?? DEFAULT_SUSTAINED_WARNING_DELAY_MS;

      if (shouldWarn) {
        if (!untracked(vrcWsWarnElapsed) && vrcWsWarnTimer === null) {
          vrcWsWarnTimer = setTimeout(() => {
            vrcWsWarnTimer = null;
            if (
              gen === monitorSessionGeneration &&
              monitorsActive() &&
              vrchatStatus() === "LOGGED_IN" &&
              !vrcWebsocketStablyConnected()
            ) {
              vrcWsWarnElapsed.set(true);
            }
          }, delayMs);
        }
      } else {
        if (vrcWsWarnTimer !== null) {
          clearTimeout(vrcWsWarnTimer);
          vrcWsWarnTimer = null;
        }
        if (untracked(vrcWsWarnElapsed)) {
          queueMicrotask(() => {
            if (
              gen === monitorSessionGeneration &&
              (!monitorsActive() || vrchatStatus() !== "LOGGED_IN" || vrcWebsocketStablyConnected())
            ) {
              vrcWsWarnElapsed.set(false);
            }
          });
        }
      }
    });

    // GPU sidecar 5s startup grace timer (keeps an already-shown message visible during enable)
    effect(() => {
      const active = monitorsActive();
      const p = monitorProvidersSignal();
      const missing = active && isGpuSidecarMissingCondition(p);
      const operation = p.getElevatedSidecarOperation?.() ?? "idle";
      const gen = monitorSessionGeneration;
      const graceMs = p.gpuSidecarGraceDelayMs ?? DEFAULT_GPU_SIDECAR_GRACE_DELAY_MS;

      if (!missing) {
        if (gpuSidecarGraceTimer !== null) {
          clearTimeout(gpuSidecarGraceTimer);
          gpuSidecarGraceTimer = null;
        }
        if (untracked(gpuSidecarGraceElapsed)) {
          queueMicrotask(() => {
            if (
              gen === monitorSessionGeneration &&
              (!monitorsActive() || !isGpuSidecarMissingCondition(monitorProvidersSignal()))
            ) {
              gpuSidecarGraceElapsed.set(false);
            }
          });
        }
        return;
      }

      if (untracked(gpuSidecarGraceElapsed)) {
        // Already shown: keep it visible through enable/disable until the sidecar starts or fails.
        return;
      }

      if (operation === "idle") {
        if (gpuSidecarGraceTimer === null) {
          gpuSidecarGraceTimer = setTimeout(() => {
            gpuSidecarGraceTimer = null;
            const liveProviders = monitorProvidersSignal();
            if (
              gen === monitorSessionGeneration &&
              monitorsActive() &&
              isGpuSidecarMissingCondition(liveProviders) &&
              (liveProviders.getElevatedSidecarOperation?.() ?? "idle") === "idle"
            ) {
              gpuSidecarGraceElapsed.set(true);
            }
          }, graceMs);
        }
      } else if (gpuSidecarGraceTimer !== null) {
        clearTimeout(gpuSidecarGraceTimer);
        gpuSidecarGraceTimer = null;
      }
    });
  }

  return () => {
    if (sessionGen !== monitorSessionGeneration) return;
    monitorSessionGeneration += 1;
    monitorsActive.set(false);
    clearCoreListeners();
    clearMonitorTimers();
    resetTransientMonitorState();
  };
}

/** Re-triggers monitor evaluation when non-signal providers change. */
export function refreshMessageCenterMonitors(): void {
  monitorProvidersSignal.update((prev) => ({ ...prev }));
}

/** Resets Message Center items and monitor hooks between tests. */
export function resetMessageCenterForTest(): void {
  monitorSessionGeneration += 1;
  monitorsActive.set(false);
  clearCoreListeners();
  clearMonitorTimers();
  resetTransientMonitorState();
  monitorProvidersSignal.set({});
  manualMessages.set([]);
}
