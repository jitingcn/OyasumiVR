import { computed, signal } from "nsh";
import { t } from "../../../i18n";
import type { TString } from "../../../models/translatable-string";
import {
  appSettings,
  automationConfigs,
  storeRecoveryFallbacks,
  updateAppSettings,
} from "../../foundation";
import { pulsoidLoggedIn, pulsoidConnected } from "../pulsoid";
import { vrchatStatus } from "../vrchat-api";

export type MessageCenterSeverity = "info" | "warning" | "error";

export interface MessageCenterAction {
  label: TString;
  action: () => void | Promise<void>;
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

export interface MessageCenterMonitorProviders {
  getOpenvrStatus?: () => "INACTIVE" | "INITIALIZING" | "INITIALIZED";
  hasSteamvrBindings?: () => boolean;
  isElevatedSidecarActive?: () => boolean;
  hasOscPortConflict?: () => boolean;
  getLighthouseStatus?: () => string;
  hasWindowsPowerPolicyPermission?: () => boolean;
  isAfterburnerPathValid?: () => boolean;
  hasUpdateAvailable?: () => boolean;
  needsSteamFrameEnrollment?: () => boolean;
  onEnableElevatedFeatures?: () => void | Promise<void>;
  onOpenSettingsRoute?: (route: string) => void;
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

const monitorProvidersSignal = signal<MessageCenterMonitorProviders>({});
const monitorsActive = signal(false);

const monitorMessages = computed<MessageCenterItem[]>(() => {
  if (!monitorsActive()) return [];
  return buildMonitorMessages(monitorProvidersSignal());
});

/** All currently active message center items (manual + active health monitors). */
export const messages = computed<MessageCenterItem[]>(() => {
  const map = new Map<string, MessageCenterItem>();
  for (const item of monitorMessages()) {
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

/** Removes a message center item by `id`. */
export function removeMessage(id: string): void {
  manualMessages.update((prev) => prev.filter((item) => item.id !== id));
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
  const settings = appSettings();
  const configs = automationConfigs();
  const out: MessageCenterItem[] = [];
  const pushIf = (active: boolean, item: MessageCenterItem) => {
    if (active) out.push(item);
  };

  // 1. OpenVR inactive warning
  pushIf(p.getOpenvrStatus?.() === "INACTIVE", {
    id: "monitor:openvrInactive",
    title: "message-center.messages.openvrInactive.title",
    message: "message-center.messages.openvrInactive.message",
    hideable: true,
    type: "info",
  });

  // 2. SteamVR bindings missing
  pushIf(p.hasSteamvrBindings ? !p.hasSteamvrBindings() : false, {
    id: "monitor:steamvrBindingsMissing",
    title: "message-center.messages.steamvrBindingsMissing.title",
    message: "message-center.messages.steamvrBindingsMissing.message",
    hideable: true,
    type: "warning",
  });

  // 3. Elevated sidecar required when GPU power limits or Afterburner automations are active
  const afterburnerActive =
    configs.MSI_AFTERBURNER.onSleepEnableProfile > 0 ||
    configs.MSI_AFTERBURNER.onSleepDisableProfile > 0;
  const gpuAutomationActive =
    configs.GPU_POWER_LIMITS.onSleepEnable.enabled ||
    configs.GPU_POWER_LIMITS.onSleepDisable.enabled ||
    afterburnerActive;
  const sidecarMissing =
    gpuAutomationActive && (!settings.elevatedFeaturesEnabled || p.isElevatedSidecarActive?.() === false);
  pushIf(sidecarMissing, {
    id: "monitor:elevatedSidecarRequired",
    title: "message-center.messages.elevatedSidecarRequired.title",
    message: "message-center.messages.elevatedSidecarRequired.message",
    hideable: true,
    type: "warning",
    actions: p.onEnableElevatedFeatures
      ? [
          {
            label: "message-center.actions.enable",
            action: () => p.onEnableElevatedFeatures?.(),
          },
        ]
      : undefined,
  });

  // 4. VRChat login required when VRChat automations are enabled
  const vrcAutomationActive =
    configs.AUTO_ACCEPT_INVITE_REQUESTS.enabled ||
    configs.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled ||
    configs.CHANGE_STATUS_GENERAL_EVENTS.enabled ||
    configs.VRCHAT_AVATAR_AUTOMATIONS.onSleepEnable !== null ||
    configs.VRCHAT_AVATAR_AUTOMATIONS.onSleepDisable !== null ||
    configs.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepModeEnable !== "DONT_CHANGE" ||
    configs.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepModeDisable !== "DONT_CHANGE";
  pushIf(vrcAutomationActive && vrchatStatus() === "LOGGED_OUT", {
    id: "monitor:vrcLoginExpired",
    title: "message-center.messages.vrcLoginExpired.title",
    message: "message-center.messages.vrcLoginExpired.message",
    hideable: true,
    type: "warning",
  });

  // 5. OSC port conflict
  pushIf(Boolean(p.hasOscPortConflict?.()), {
    id: "monitor:oscPortConflict",
    title: "message-center.messages.oscPortConflict.title",
    message: "message-center.messages.oscPortConflict.message",
    hideable: true,
    type: "error",
  });

  // 6. Pulsoid disconnected when heart-rate automations are active
  const hrAutomationActive =
    configs.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD.enabled ||
    configs.NIGHTMARE_DETECTION.enabled;
  pushIf(hrAutomationActive && (!pulsoidLoggedIn() || !pulsoidConnected()), {
    id: "monitor:pulsoidDisconnected",
    title: "message-center.messages.pulsoidDisconnected.title",
    message: "message-center.messages.pulsoidDisconnected.message",
    hideable: true,
    type: "warning",
  });

  // 7. Lighthouse Bluetooth unavailable
  const lhStatus = p.getLighthouseStatus?.();
  pushIf(
    settings.lighthousePowerControl &&
      (lhStatus === "NO_ADAPTER" || lhStatus === "ADAPTER_ERROR"),
    {
      id: "monitor:lighthouseNoAdapter",
      title: "message-center.messages.lighthouseNoAdapter.title",
      message: "message-center.messages.lighthouseNoAdapter.message",
      hideable: true,
      type: "warning",
    }
  );

  // 8. Windows power policy permission
  pushIf(p.hasWindowsPowerPolicyPermission?.() === false, {
    id: "monitor:windowsPowerPolicyPermission",
    title: "message-center.messages.windowsPowerPolicyPermission.title",
    message: "message-center.messages.windowsPowerPolicyPermission.message",
    hideable: true,
    type: "warning",
  });

  // 9. MSI Afterburner executable path invalid
  pushIf(afterburnerActive && p.isAfterburnerPathValid?.() === false, {
    id: "monitor:afterburnerInvalidPath",
    title: "message-center.messages.afterburnerInvalidPath.title",
    message: "message-center.messages.afterburnerInvalidPath.message",
    hideable: true,
    type: "error",
  });

  // 10. Update available
  pushIf(Boolean(p.hasUpdateAvailable?.()), {
    id: "monitor:updateAvailable",
    title: "message-center.messages.updateAvailable.title",
    message: "message-center.messages.updateAvailable.message",
    closeable: true,
    type: "info",
    actions: p.onOpenSettingsRoute
      ? [
          {
            label: "message-center.actions.viewUpdate",
            action: () => p.onOpenSettingsRoute?.("settingsUpdates"),
          },
        ]
      : undefined,
  });

  // 11. Store recovery quarantine fallback notice
  pushIf(storeRecoveryFallbacks().length > 0, {
    id: "monitor:storeRecoveryFallback",
    title: "message-center.messages.storeRecoveryFallback.title",
    message: "message-center.messages.storeRecoveryFallback.message",
    closeable: true,
    type: "error",
  });

  // 12. Steam Frame SSH enrollment required
  pushIf(Boolean(p.needsSteamFrameEnrollment?.()), {
    id: "monitor:steamFrameEnrollment",
    title: "message-center.messages.steamFrameEnrollment.title",
    message: "message-center.messages.steamFrameEnrollment.message",
    hideable: true,
    type: "info",
  });

  return out;
}

/** Installs reactive evaluation for all 12 Message Center health monitors. */
export function initMessageCenterMonitors(providers: MessageCenterMonitorProviders = {}): () => void {
  monitorProvidersSignal.set(providers);
  monitorsActive.set(true);
  return () => {
    monitorsActive.set(false);
  };
}

/** Re-triggers monitor evaluation when non-signal providers change. */
export function refreshMessageCenterMonitors(): void {
  monitorProvidersSignal.update((prev) => ({ ...prev }));
}

/** Resets Message Center items and monitor hooks between tests. */
export function resetMessageCenterForTest(): void {
  monitorsActive.set(false);
  monitorProvidersSignal.set({});
  manualMessages.set([]);
}
