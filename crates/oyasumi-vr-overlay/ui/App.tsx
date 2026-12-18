import { cleanup, host, mount, platform, signal, View } from "nsh";
import { setAppLocale } from "../../../src/i18n";
import { DashboardNotice } from "./overlays/DashboardNotice";
import { DashboardOverlay } from "./overlays/DashboardOverlay";
import { NotificationsOverlay } from "./overlays/NotificationsOverlay";
import { SplashOverlay } from "./overlays/SplashOverlay";
import { TooltipOverlay } from "./overlays/TooltipOverlay";
import {
  DEFAULT_OVERLAY_PAYLOAD,
  normalizeOverlayPayload,
  postOverlayAction,
  type OverlayDashboardTab,
  type OverlayHostPayload,
  type OverlayUiAction,
} from "./types";

function applyOptimisticAction(
  prev: OverlayHostPayload,
  action: OverlayUiAction,
): OverlayHostPayload {
  const s = prev.state;
  switch (action.type) {
    case "toggleSleepMode": {
      const nextMode = action.enabled ?? !s.sleepMode;
      return { ...prev, state: { ...s, sleepMode: nextMode } };
    }
    case "setBrightness":
      return {
        ...prev,
        state: {
          ...s,
          brightnessState: { ...s.brightnessState, brightness: action.value },
        },
      };
    case "setHardwareBrightness":
      return {
        ...prev,
        state: {
          ...s,
          brightnessState: { ...s.brightnessState, hardwareBrightness: action.value },
        },
      };
    case "setSoftwareBrightness":
      return {
        ...prev,
        state: {
          ...s,
          brightnessState: { ...s.brightnessState, softwareBrightness: action.value },
        },
      };
    case "setCct":
      return {
        ...prev,
        state: {
          ...s,
          cctState: { ...s.cctState, value: action.value },
        },
      };
    case "toggleSystemMicMute":
      return {
        ...prev,
        state: { ...s, systemMicMuted: !s.systemMicMuted },
      };
    case "toggleAutoAcceptInviteRequests":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            autoAcceptInviteRequests: {
              ...s.automations.autoAcceptInviteRequests,
              enabled: !s.automations.autoAcceptInviteRequests.enabled,
            },
          },
        },
      };
    case "toggleStatusBasedOnPlayerCount":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            changeStatusBasedOnPlayerCount: {
              ...s.automations.changeStatusBasedOnPlayerCount,
              enabled: !s.automations.changeStatusBasedOnPlayerCount.enabled,
            },
          },
        },
      };
    case "toggleSleepingAnimations":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            sleepingAnimations: {
              ...s.automations.sleepingAnimations,
              enabled: !s.automations.sleepingAnimations.enabled,
            },
          },
        },
      };
    case "toggleSleepDetector":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            sleepModeEnableForSleepDetector: {
              ...s.automations.sleepModeEnableForSleepDetector,
              enabled: !s.automations.sleepModeEnableForSleepDetector.enabled,
            },
          },
        },
      };
    case "setSleepDetectorSensitivity":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            sleepModeEnableForSleepDetector: {
              ...s.automations.sleepModeEnableForSleepDetector,
              sensitivity: action.sensitivity,
            },
          },
        },
      };
    case "toggleShutdownTriggers":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            shutdownAutomations: {
              ...s.automations.shutdownAutomations,
              triggersEnabled: !s.automations.shutdownAutomations.triggersEnabled,
            },
          },
        },
      };
    case "calibrateSleepDetector":
      return {
        ...prev,
        state: {
          ...s,
          automations: {
            ...s.automations,
            sleepModeEnableForSleepDetector: {
              ...s.automations.sleepModeEnableForSleepDetector,
              calibrating: true,
            },
          },
        },
      };
    default:
      return prev;
  }
}

function OverlayApp() {
  const payload = signal<OverlayHostPayload | null>(
    platform.name === "overlay" ? null : DEFAULT_OVERLAY_PAYLOAD,
  );
  const activeTab = signal<OverlayDashboardTab>("overview");

  cleanup(
    host.on<OverlayHostPayload>("overlay", (next) => {
      const normalized = normalizeOverlayPayload(next);
      setAppLocale(normalized.state.locale);
      payload.set(normalized);
    }),
  );

  function handleAction(action: OverlayUiAction): void {
    postOverlayAction(action);
    if (action.type === "setTab") {
      activeTab.set(action.tab);
      return;
    }
    payload.update((prev) => (prev ? applyOptimisticAction(prev, action) : prev));
  }

  return (
    <View testID="overlay-root" class="flex-1">
      <If when={payload()}>
        {(current) => (
          <View class="flex-1">
            <If when={current().role === "dashboard"}>
              <DashboardOverlay
                state={current().state}
                activeTab={activeTab()}
                onSelectTab={(tab) => activeTab.set(tab)}
                onAction={handleAction}
              />
            </If>
            <If when={current().role === "notifications"}>
              <NotificationsOverlay notifications={current().notifications ?? []} />
            </If>
            <If when={current().role === "tooltip"}>
              <TooltipOverlay text={current().tooltipText} />
            </If>
            <If when={current().role === "splash"}>
              <SplashOverlay />
            </If>
            <If when={current().role === "dashboardNotice"}>
              <DashboardNotice notice={current().dashboardNotice} onAction={handleAction} />
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

mount(OverlayApp);
