import { computed, Scroll, signal, Text, View, type JSX } from "nsh";
import { Window } from "nsh/desktop";
import type { RouteId, RouteState } from "../contracts/routes";
import { t } from "../i18n";
import { UserStatus, type AutomationConfigs, type DeviceSelection, type LighthouseStatus } from "../models";
import {
  automationConfigs,
  enabledLighthouseDevices,
  lighthouseStatus,
  openModal,
  openvrDevices,
  openvrStatus,
  oscServerRunning,
  pulsoidConnected,
  pulsoidHeartRate,
  runtimeInfo,
  sleepMode,
  toggleSleepMode,
  unreadMessageCount,
  vrchatStatus,
  vrchatUser,
} from "../services";
import {
  Badge,
  Button,
  Card,
  Divider,
  Icon,
  IconButton,
  StatusDot,
  ToastHost,
  Tooltip,
  type IconName,
  type StatusDotKind,
} from "../ui";
import { FirstRunOnboardingModal } from "./FirstRunOnboardingModal";
import { MessageCenterDrawer } from "./MessageCenterDrawer";
import { ShutdownSequenceModal } from "./ShutdownSequenceModal";
import { VrchatLoginModal } from "./VrchatLoginModal";

export interface DesktopShellProps {
  route: RouteState;
  onNavigate: (id: RouteId, deviceId?: string) => void;
  onMinimize?: () => void;
  onToggleMaximize?: () => void;
  onClose?: () => void;
  children?: JSX.Element;
}

interface NavItemDefinition {
  readonly id: RouteId;
  readonly labelKey: string;
  readonly icon: IconName;
  readonly isAutomationEnabled?: (configs: AutomationConfigs) => boolean;
}

interface NavGroupDefinition {
  readonly id: string;
  readonly label: string;
  readonly items: readonly NavItemDefinition[];
}

function hasDeviceSelection(selection: DeviceSelection): boolean {
  return (
    selection.devices.length > 0 ||
    selection.types.length > 0 ||
    selection.tagIds.length > 0
  );
}

const NAV_GROUPS: readonly NavGroupDefinition[] = [
  {
    id: "core",
    label: "Core",
    items: [
      {
        id: "overview",
        labelKey: "comp.dashboard-navbar.overview",
        icon: "home",
        isAutomationEnabled: () => sleepMode(),
      },
      {
        id: "sleepDetection",
        labelKey: "comp.dashboard-navbar.sleepDetection",
        icon: "bed",
        isAutomationEnabled: (c) =>
          c.SLEEP_MODE_ENABLE_FOR_SLEEP_DETECTOR.enabled ||
          c.SLEEP_MODE_ENABLE_AT_TIME.enabled ||
          c.SLEEP_MODE_ENABLE_AT_BATTERY_PERCENTAGE.enabled ||
          c.SLEEP_MODE_ENABLE_ON_CONTROLLERS_POWERED_OFF.enabled ||
          c.SLEEP_MODE_ENABLE_ON_HEART_RATE_CALM_PERIOD.enabled ||
          c.SLEEP_MODE_DISABLE_AT_TIME.enabled ||
          c.SLEEP_MODE_DISABLE_AFTER_TIME.enabled ||
          c.SLEEP_MODE_DISABLE_ON_DEVICE_POWER_ON.enabled ||
          c.SLEEP_MODE_DISABLE_ON_SIDE_FRONT_POSE.enabled ||
          c.SLEEP_MODE_DISABLE_ON_PLAYER_JOIN_OR_LEAVE.enabled ||
          (c.SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS.enabled &&
            c.SLEEP_MODE_CHANGE_ON_STEAMVR_STATUS.disableOnSteamVRStop),
      },
      {
        id: "deviceManager",
        labelKey: "comp.dashboard-navbar.deviceManager",
        icon: "gamepad",
        isAutomationEnabled: () =>
          openvrDevices().some((d) => d.isConnected) || enabledLighthouseDevices().length > 0,
      },
    ],
  },
  {
    id: "display-vr",
    label: "Display & VR",
    items: [
      {
        id: "brightnessAutomations",
        labelKey: "comp.dashboard-navbar.brightnessAutomations",
        icon: "sun",
        isAutomationEnabled: (c) =>
          c.BRIGHTNESS_AUTOMATIONS.enabled &&
          (c.BRIGHTNESS_AUTOMATIONS.AT_SUNSET.enabled ||
            c.BRIGHTNESS_AUTOMATIONS.AT_SUNRISE.enabled ||
            c.BRIGHTNESS_AUTOMATIONS.SLEEP_PREPARATION.enabled ||
            c.BRIGHTNESS_AUTOMATIONS.SLEEP_MODE_ENABLE.enabled ||
            c.BRIGHTNESS_AUTOMATIONS.SLEEP_MODE_DISABLE.enabled ||
            c.BRIGHTNESS_AUTOMATIONS.HMD_CONNECT.enabled),
      },
      {
        id: "hmdAutomations",
        labelKey: "comp.dashboard-navbar.hmdAutomations",
        icon: "glasses",
        isAutomationEnabled: (c) =>
          c.BIGSCREEN_BEYOND_FAN_CONTROL.onSleepEnable ||
          c.BIGSCREEN_BEYOND_FAN_CONTROL.onSleepDisable ||
          c.BIGSCREEN_BEYOND_FAN_CONTROL.onSleepPreparation ||
          c.BIGSCREEN_BEYOND_RGB_CONTROL.onSleepEnable ||
          c.BIGSCREEN_BEYOND_RGB_CONTROL.onSleepDisable ||
          c.BIGSCREEN_BEYOND_RGB_CONTROL.onSleepPreparation,
      },
      {
        id: "resolutionAutomations",
        labelKey: "comp.dashboard-navbar.resolutionAutomations",
        icon: "monitor",
        isAutomationEnabled: (c) =>
          c.RENDER_RESOLUTION_ON_SLEEP_MODE_ENABLE.enabled ||
          c.RENDER_RESOLUTION_ON_SLEEP_MODE_DISABLE.enabled,
      },
      {
        id: "chaperoneAutomations",
        labelKey: "comp.dashboard-navbar.chaperoneAutomations",
        icon: "layers",
        isAutomationEnabled: (c) =>
          c.CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_ENABLE.enabled ||
          c.CHAPERONE_FADE_DISTANCE_ON_SLEEP_MODE_DISABLE.enabled,
      },
      {
        id: "frameLimitAutomations",
        labelKey: "comp.dashboard-navbar.frameLimiter",
        icon: "gauge",
        isAutomationEnabled: (c) =>
          c.FRAME_LIMIT_AUTOMATIONS.enabled &&
          c.FRAME_LIMIT_AUTOMATIONS.configs.some(
            (app) =>
              app.onSleepEnable !== "DISABLED" ||
              app.onSleepDisable !== "DISABLED" ||
              app.onSleepPreparation !== "DISABLED"
          ),
      },
    ],
  },
  {
    id: "power-audio",
    label: "Power & Audio",
    items: [
      {
        id: "powerAutomations",
        labelKey: "comp.dashboard-navbar.powerAutomations",
        icon: "battery",
        isAutomationEnabled: (c) =>
          c.WINDOWS_POWER_POLICY_ON_SLEEP_MODE_ENABLE.enabled ||
          c.WINDOWS_POWER_POLICY_ON_SLEEP_MODE_DISABLE.enabled ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepModeEnable) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepModeDisable) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSleepPreparation) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOffDevicesWhenCharging) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOffDevicesBelowBatteryLevel) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOffDevicesOnSteamVRStop) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOnDevicesOnSteamVRStart) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOnDevicesOnOyasumiStart) ||
          hasDeviceSelection(c.DEVICE_POWER_AUTOMATIONS.turnOnDevicesOnSleepModeDisable),
      },
      {
        id: "gpuAutomations",
        labelKey: "comp.dashboard-navbar.gpuAutomations",
        icon: "cpu",
        isAutomationEnabled: (c) =>
          c.GPU_POWER_LIMITS.onSleepEnable.enabled ||
          c.GPU_POWER_LIMITS.onSleepDisable.enabled ||
          c.MSI_AFTERBURNER.onSleepEnableProfile > 0 ||
          c.MSI_AFTERBURNER.onSleepDisableProfile > 0,
      },
      {
        id: "shutdownAutomations",
        labelKey: "comp.dashboard-navbar.shutdownAutomations",
        icon: "power",
        isAutomationEnabled: (c) =>
          c.SHUTDOWN_AUTOMATIONS.enabled &&
          c.SHUTDOWN_AUTOMATIONS.triggersEnabled &&
          (c.SHUTDOWN_AUTOMATIONS.triggerOnSleep || c.SHUTDOWN_AUTOMATIONS.triggerWhenAlone),
      },
      {
        id: "systemMicMuteAutomations",
        labelKey: "comp.dashboard-navbar.systemMicMuteAutomations",
        icon: "mic-off",
        isAutomationEnabled: (c) => c.SYSTEM_MIC_MUTE_AUTOMATIONS.enabled,
      },
      {
        id: "audioVolumeAutomations",
        labelKey: "comp.dashboard-navbar.audioVolumeAutomations",
        icon: "volume-2",
        isAutomationEnabled: (c) =>
          c.AUDIO_DEVICE_AUTOMATIONS.enabled &&
          (c.AUDIO_DEVICE_AUTOMATIONS.onSleepEnableAutomations.length > 0 ||
            c.AUDIO_DEVICE_AUTOMATIONS.onSleepDisableAutomations.length > 0 ||
            c.AUDIO_DEVICE_AUTOMATIONS.onSleepPreparationAutomations.length > 0),
      },
      {
        id: "nightmareDetection",
        labelKey: "comp.dashboard-navbar.nightmareDetection",
        icon: "heart",
        isAutomationEnabled: (c) => c.NIGHTMARE_DETECTION.enabled,
      },
      {
        id: "runAutomations",
        labelKey: "comp.dashboard-navbar.runAutomations",
        icon: "terminal",
        isAutomationEnabled: (c) =>
          c.RUN_AUTOMATIONS.onSleepModeEnable ||
          c.RUN_AUTOMATIONS.onSleepModeDisable ||
          c.RUN_AUTOMATIONS.onSleepPreparation,
      },
    ],
  },
  {
    id: "vrchat-osc",
    label: "VRChat & OSC",
    items: [
      {
        id: "oscAutomations",
        labelKey: "comp.dashboard-navbar.oscAutomations",
        icon: "radio",
        isAutomationEnabled: (c) =>
          c.OSC_GENERAL.enabled &&
          ((c.OSC_GENERAL.onSleepModeEnable?.commands.length ?? 0) > 0 ||
            (c.OSC_GENERAL.onSleepModeDisable?.commands.length ?? 0) > 0 ||
            (c.OSC_GENERAL.onSleepPreparation?.commands.length ?? 0) > 0),
      },
      {
        id: "sleepAnimations",
        labelKey: "comp.dashboard-navbar.sleepAnimations",
        icon: "sparkles",
        isAutomationEnabled: (c) => c.SLEEPING_ANIMATIONS.enabled,
      },
      {
        id: "statusAutomations",
        labelKey: "comp.dashboard-navbar.statusAutomations",
        icon: "activity",
        isAutomationEnabled: (c) =>
          c.CHANGE_STATUS_BASED_ON_PLAYER_COUNT.enabled ||
          c.CHANGE_STATUS_GENERAL_EVENTS.changeStatusOnSleepModeEnable ||
          c.CHANGE_STATUS_GENERAL_EVENTS.changeStatusMessageOnSleepModeEnable ||
          c.CHANGE_STATUS_GENERAL_EVENTS.changeStatusOnSleepModeDisable ||
          c.CHANGE_STATUS_GENERAL_EVENTS.changeStatusMessageOnSleepModeDisable ||
          c.CHANGE_STATUS_GENERAL_EVENTS.changeStatusOnSleepPreparation ||
          c.CHANGE_STATUS_GENERAL_EVENTS.changeStatusMessageOnSleepPreparation,
      },
      {
        id: "autoInviteRequestAccept",
        labelKey: "comp.dashboard-navbar.autoInviteRequestAccept",
        icon: "mail",
        isAutomationEnabled: (c) => c.AUTO_ACCEPT_INVITE_REQUESTS.enabled,
      },
      {
        id: "joinNotifications",
        labelKey: "comp.dashboard-navbar.joinNotifications",
        icon: "bell-ring",
        isAutomationEnabled: (c) => c.JOIN_NOTIFICATIONS.enabled,
      },
      {
        id: "vrchatMicMuteAutomations",
        labelKey: "comp.dashboard-navbar.vrchatMicMuteAutomations",
        icon: "mic",
        isAutomationEnabled: (c) =>
          c.VRCHAT_MIC_MUTE_AUTOMATIONS.enabled &&
          (c.VRCHAT_MIC_MUTE_AUTOMATIONS.onSleepModeEnable !== "NONE" ||
            c.VRCHAT_MIC_MUTE_AUTOMATIONS.onSleepModeDisable !== "NONE" ||
            c.VRCHAT_MIC_MUTE_AUTOMATIONS.onSleepPreparation !== "NONE"),
      },
      {
        id: "vrchatAvatarAutomations",
        labelKey: "comp.dashboard-navbar.vrchatAvatarAutomations",
        icon: "user",
        isAutomationEnabled: (c) =>
          c.VRCHAT_AVATAR_AUTOMATIONS.enabled &&
          (c.VRCHAT_AVATAR_AUTOMATIONS.onSleepEnable !== null ||
            c.VRCHAT_AVATAR_AUTOMATIONS.onSleepDisable !== null ||
            c.VRCHAT_AVATAR_AUTOMATIONS.onSleepPreparation !== null),
      },
      {
        id: "vrchatGroupAutomations",
        labelKey: "comp.dashboard-navbar.vrchatGroupAutomations",
        icon: "users",
        isAutomationEnabled: (c) =>
          c.VRCHAT_GROUP_AUTOMATIONS.enabled &&
          (c.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepModeEnable !== "DONT_CHANGE" ||
            c.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepModeDisable !== "DONT_CHANGE" ||
            c.VRCHAT_GROUP_AUTOMATIONS.representGroupIdOnSleepPreparation !== "DONT_CHANGE"),
      },
    ],
  },
  {
    id: "system",
    label: "System",
    items: [
      { id: "settingsGeneral", labelKey: "comp.dashboard-navbar.settings.general", icon: "settings" },
      {
        id: "settingsNotifications",
        labelKey: "comp.dashboard-navbar.settings.notifications",
        icon: "bell",
      },
      { id: "settingsHotkeys", labelKey: "comp.dashboard-navbar.settings.hotkeys", icon: "keyboard" },
      { id: "settingsOsc", labelKey: "comp.dashboard-navbar.settings.osc", icon: "sliders" },
      {
        id: "settingsIntegrations",
        labelKey: "comp.dashboard-navbar.settings.integrations",
        icon: "link",
      },
      { id: "settingsUpdates", labelKey: "comp.dashboard-navbar.settings.updates", icon: "download" },
      {
        id: "settingsTranslationAndData",
        labelKey: "comp.dashboard-navbar.settings.translationAndData",
        icon: "globe",
      },
      {
        id: "settingsTroubleshooting",
        labelKey: "comp.dashboard-navbar.settings.troubleshooting",
        icon: "wrench",
      },
      { id: "about", labelKey: "comp.dashboard-navbar.about", icon: "info" },
    ],
  },
];

function matchesNavRoute(activeId: RouteId, navId: RouteId): boolean {
  if (activeId === navId) return true;
  if (navId === "deviceManager" && activeId === "deviceDetail") return true;
  if (
    navId === "settingsTranslationAndData" &&
    (activeId === "translationLoader" || activeId === "translationEditor")
  ) {
    return true;
  }
  return false;
}

function vrchatDotKind(): StatusDotKind {
  if (vrchatStatus() !== "LOGGED_IN") return "offline";
  switch (vrchatUser()?.status) {
    case UserStatus.JoinMe:
      return "join-me";
    case UserStatus.Active:
      return "online";
    case UserStatus.AskMe:
      return "ask-me";
    case UserStatus.Busy:
      return "busy";
    default:
      return "offline";
  }
}

function lighthouseDotKind(status: LighthouseStatus): StatusDotKind {
  switch (status) {
    case "ready":
      return "online";
    case "uninitialized":
      return "warning";
    case "noAdapter":
    case "adapterError":
      return "destructive";
  }
}

function lighthouseStatusLabel(status: LighthouseStatus): string {
  switch (status) {
    case "ready":
      return t("comp.main-status-bar.active");
    case "uninitialized":
      return t("comp.main-status-bar.inactive");
    case "noAdapter":
    case "adapterError":
      return t("comp.main-status-bar.inactive");
  }
}

/** Main desktop shell providing frameless title bar, collapsible navigation sidebar, status bar, and global modals. */
export function DesktopShell(props: DesktopShellProps) {
  const sidebarCollapsed = signal(false);
  const info = runtimeInfo();

  const steamvrDot = computed<StatusDotKind>(() => {
    switch (openvrStatus()) {
      case "INITIALIZED":
        return "online";
      case "INITIALIZING":
        return "warning";
      default:
        return "offline";
    }
  });

  const handleMinimize = () => {
    if (props.onMinimize) {
      props.onMinimize();
      return;
    }
    try {
      Window.get("main")?.minimize();
    } catch {
      // Ignore outside desktop window runtime.
    }
  };

  const handleToggleMaximize = () => {
    if (props.onToggleMaximize) {
      props.onToggleMaximize();
      return;
    }
    try {
      const win = Window.get("main");
      if (!win) return;
      const mode = win.state()?.mode;
      win.setMode(mode === "maximized" ? "normal" : "maximized");
    } catch {
      // Ignore outside desktop window runtime.
    }
  };

  const handleClose = () => {
    if (props.onClose) {
      props.onClose();
      return;
    }
    try {
      Window.get("main")?.close();
    } catch {
      // Ignore outside desktop window runtime.
    }
  };

  return (
    <View testID="desktop-shell" class="flex-1 flex-col bg-background">
      {/* Custom frameless title bar */}
      <View
        testID="shell-titlebar"
        class="h-10 shrink-0 flex-row items-center gap-2 border-b border-border bg-surface-0 px-2"
      >
        <IconButton
          testID="shell-sidebar-toggle"
          icon="menu"
          size="sm"
          variant="ghost"
          accessibilityLabel={sidebarCollapsed() ? "Expand sidebar" : "Collapse sidebar"}
          tooltip={<Tooltip label={sidebarCollapsed() ? "Expand sidebar" : "Collapse sidebar"} />}
          onPress={() => sidebarCollapsed.update((c) => !c)}
        />

        <View class="flex-row items-center gap-2">
          <Icon name="moon" size={16} tone="primary" />
          <Text class="text-(length:--type-sm) font-semibold text-foreground">OyasumiVR</Text>
          <Badge testID="shell-version-badge" size="sm" tone="secondary" label={`v${info.version}`} />
        </View>

        <View testID="shell-drag-spacer" class="flex-1 self-stretch" desktop={{ windowDrag: true }} />

        <View class="flex-row items-center gap-1">
          <Button
            testID="shell-message-center-btn"
            variant="ghost"
            size="sm"
            icon="bell"
            accessibilityLabel={t("message-center.tooltip")}
            onPress={() => openModal("messageCenter")}
          >
            <If when={unreadMessageCount() > 0}>
              <Badge
                testID="shell-unread-badge"
                size="sm"
                tone="primary"
                label={String(unreadMessageCount())}
              />
            </If>
          </Button>

          <Divider axis="vertical" class="mx-1 h-4" />

          <IconButton
            testID="shell-window-minimize"
            icon="minus"
            size="sm"
            variant="ghost"
            accessibilityLabel="Minimize window"
            onPress={handleMinimize}
          />
          <IconButton
            testID="shell-window-maximize"
            icon="square"
            size="sm"
            variant="ghost"
            accessibilityLabel="Toggle maximize window"
            onPress={handleToggleMaximize}
          />
          <IconButton
            testID="shell-window-close"
            icon="x"
            size="sm"
            variant="ghost"
            accessibilityLabel="Close window"
            onPress={handleClose}
          />
        </View>
      </View>

      {/* Body: left collapsible sidebar + main page host */}
      <View class="min-h-0 flex-1 flex-row">
        <View
          testID="shell-sidebar"
          class={`shrink-0 flex-col border-r border-border bg-surface-1 ${
            sidebarCollapsed() ? "w-16" : "w-60"
          }`}
        >
          {/* Prominent Sleep Mode toggle card */}
          <View class="shrink-0 border-b border-border p-2">
            <If
              when={!sidebarCollapsed()}
              else={
                <View class="items-center justify-center py-1">
                  <IconButton
                    testID="sidebar-sleep-toggle"
                    icon="moon"
                    size="lg"
                    variant={sleepMode() ? "primary" : "secondary"}
                    accessibilityLabel={t("comp.main-status-bar.sleepMode.tooltip")}
                    tooltip={<Tooltip label={t("comp.main-status-bar.sleepMode.tooltip")} />}
                    onPress={() => toggleSleepMode({ type: "MANUAL" })}
                  />
                </View>
              }
            >
              <Card testID="sidebar-sleep-card" variant="elevated" padding="sm" class="gap-2">
                <View class="flex-row items-center justify-between gap-2">
                  <View class="min-w-0 flex-1 flex-row items-center gap-2">
                    <Icon
                      name={sleepMode() ? "moon" : "sun"}
                      size={16}
                      tone={sleepMode() ? "primary" : "muted-foreground"}
                    />
                    <Text class="truncate text-(length:--type-sm) font-semibold text-foreground">
                      {t("overview.sleep-mode.label")}
                    </Text>
                  </View>
                  <StatusDot
                    testID="sidebar-sleep-dot"
                    status={sleepMode() ? "sleeping" : "offline"}
                    size="sm"
                    pulse={sleepMode()}
                  />
                </View>
                <Button
                  testID="sidebar-sleep-toggle"
                  variant={sleepMode() ? "secondary" : "primary"}
                  size="sm"
                  fullWidth
                  label={
                    sleepMode()
                      ? t("overview.sleep-mode.deactivate")
                      : t("overview.sleep-mode.activate")
                  }
                  onPress={() => toggleSleepMode({ type: "MANUAL" })}
                />
              </Card>
            </If>
          </View>

          {/* Categorized route navigation */}
          <Scroll testID="shell-nav-scroll" class="flex-1" contentClass="p-2 gap-3">
            <Each of={NAV_GROUPS} key={(group) => group.id}>
              {(group) => (
                <View class="gap-1">
                  <If when={!sidebarCollapsed()}>
                    <Text class="px-2 pt-1 text-(length:--type-xs) font-semibold text-muted-foreground">
                      {group().label}
                    </Text>
                  </If>
                  <Each of={group().items} key={(item) => item.id}>
                    {(item) => {
                      const isSelected = () => matchesNavRoute(props.route.id, item().id);
                      const isEnabled = () =>
                        item().isAutomationEnabled
                          ? item().isAutomationEnabled!(automationConfigs())
                          : false;
                      const label = () => t(item().labelKey);
                      return (
                        <If
                          when={!sidebarCollapsed()}
                          else={
                            <View class="items-center">
                              <IconButton
                                testID={`nav-${item().id}`}
                                icon={item().icon}
                                size="md"
                                variant={isSelected() ? "secondary" : "ghost"}
                                accessibilityLabel={label()}
                                tooltip={<Tooltip label={label()} />}
                                onPress={() => props.onNavigate(item().id)}
                              />
                            </View>
                          }
                        >
                          <Button
                            testID={`nav-${item().id}`}
                            variant={isSelected() ? "secondary" : "ghost"}
                            size="sm"
                            fullWidth
                            class="justify-start px-2.5"
                            accessibilityLabel={label()}
                            onPress={() => props.onNavigate(item().id)}
                          >
                            <Icon
                              name={item().icon}
                              size={15}
                              tone={isSelected() ? "primary" : "muted-foreground"}
                            />
                            <Text
                              style={{ numberOfLines: 1, textAlignVertical: "center" }}
                              class={`min-w-0 flex-1 truncate text-(length:--type-sm) ${
                                isSelected()
                                  ? "font-semibold text-foreground"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {label()}
                            </Text>
                            <If when={isEnabled()}>
                              <StatusDot
                                testID={`nav-dot-${item().id}`}
                                status="active"
                                size="sm"
                              />
                            </If>
                          </Button>
                        </If>
                      );
                    }}
                  </Each>
                </View>
              )}
            </Each>
          </Scroll>
        </View>

        {/* Active page content */}
        <View testID="shell-content" class="min-w-0 flex-1 bg-background">
          {props.children}
        </View>
      </View>

      {/* Bottom connection status bar */}
      <View
        testID="shell-status-bar"
        class="h-9 shrink-0 flex-row items-center justify-between gap-2 border-t border-border bg-surface-0 px-2"
      >
        <View class="min-w-0 flex-1 flex-row items-center gap-1 overflow-hidden">
          <Button
            testID="status-pill-steamvr"
            variant="ghost"
            size="sm"
            class="px-2"
            onPress={() => props.onNavigate("deviceManager")}
          >
            <StatusDot status={steamvrDot()} size="sm" />
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`SteamVR: ${t(`comp.main-status-bar.steamvr.${openvrStatus()}`)}`}
            </Text>
          </Button>

          <Button
            testID="status-pill-vrchat"
            variant="ghost"
            size="sm"
            class="px-2"
            onPress={() => openModal("vrchatLogin")}
          >
            <StatusDot status={vrchatDotKind()} size="sm" />
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`VRChat: ${
                vrchatStatus() === "LOGGED_IN" && vrchatUser()
                  ? vrchatUser()!.displayName
                  : t("comp.main-status-bar.loggedOut")
              }`}
            </Text>
          </Button>

          <Button
            testID="status-pill-osc"
            variant="ghost"
            size="sm"
            class="px-2"
            onPress={() => props.onNavigate("settingsOsc")}
          >
            <StatusDot status={oscServerRunning() ? "online" : "offline"} size="sm" />
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`OSC: ${
                oscServerRunning()
                  ? t("comp.main-status-bar.active")
                  : t("comp.main-status-bar.inactive")
              }`}
            </Text>
          </Button>

          <Button
            testID="status-pill-pulsoid"
            variant="ghost"
            size="sm"
            class="px-2"
            onPress={() => props.onNavigate("settingsIntegrations")}
          >
            <StatusDot status={pulsoidConnected() ? "online" : "offline"} size="sm" />
            <Icon name="heart" size={12} tone={pulsoidConnected() ? "primary" : "muted-foreground"} />
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {pulsoidHeartRate() !== null
                ? `${pulsoidHeartRate()} BPM`
                : `${t("comp.main-status-bar.heartrate")}: ${
                    pulsoidConnected()
                      ? t("comp.main-status-bar.active")
                      : t("comp.main-status-bar.inactive")
                  }`}
            </Text>
          </Button>

          <Button
            testID="status-pill-lighthouse"
            variant="ghost"
            size="sm"
            class="px-2"
            onPress={() => props.onNavigate("deviceManager")}
          >
            <StatusDot status={lighthouseDotKind(lighthouseStatus())} size="sm" />
            <Text class="text-(length:--type-xs) text-muted-foreground">
              {`${t("comp.device-list.category.Lighthouse")}: ${lighthouseStatusLabel(lighthouseStatus())}`}
            </Text>
          </Button>
        </View>
      </View>

      {/* Global modal hosts */}
      <MessageCenterDrawer />
      <VrchatLoginModal />
      <ShutdownSequenceModal />
      <FirstRunOnboardingModal />
      <ToastHost />
    </View>
  );
}
