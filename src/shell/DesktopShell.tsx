import { Clipboard, computed, Image, linkedSignal, Scroll, signal, Text, View, type JSX } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window } from "nsh/desktop";
import icon150 from "../../assets/images/icon_150x150.png";
import type { RouteId, RouteState } from "../contracts/routes";
import { t } from "../i18n";
import { UserStatus } from "../models";
import {
  anyBrightnessTransitionActive,
  anyCctTransitionActive,
  availableUpdate,
  brightnessAdvancedMode,
  cctBounds,
  cctEnabled,
  cctTransitionTarget,
  cctTransitioning,
  cctValue,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  hardwareBrightnessTransitionTarget,
  hardwareBrightnessTransitioning,
  openModal,
  openvrStatus,
  pulsoidConnected,
  pulsoidHeartRate,
  runtimeInfo,
  setCct,
  setHardwareBrightness,
  setSimpleBrightness,
  setSoftwareBrightness,
  showToast,
  simpleBrightness,
  simpleBrightnessTransitionTarget,
  simpleBrightnessTransitioning,
  sleepMode,
  softwareBrightness,
  softwareBrightnessTransitionTarget,
  softwareBrightnessTransitioning,
  systemMicMuted,
  toggleSleepMode,
  toggleSystemMicMute,
  unreadMessageCount,
  vrchatStatus,
  vrchatUser,
} from "../services";
import {
  BrightnessSlider,
  ColorTempSlider,
  Icon,
  Popover,
  Spinner,
  StatusDot,
  ToastHost,
  Tooltip,
  controlMotion,
  focusRing,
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

type SubMenuId = "GENERAL" | "HARDWARE" | "VRCHAT" | "MISCELLANEOUS" | "SETTINGS";
type DrilldownSubMenuId = Exclude<SubMenuId, "GENERAL">;

interface SubMenuNavItem {
  readonly id: RouteId;
  readonly labelKey: string;
  readonly icon: IconName;
}

type RootNavEntry =
  | {
      readonly kind: "route";
      readonly key: string;
      readonly id: RouteId;
      readonly labelKey: string;
      readonly icon: IconName;
    }
  | {
      readonly kind: "submenu";
      readonly key: string;
      readonly testID: string;
      readonly target: DrilldownSubMenuId;
      readonly labelKey: string;
      readonly icon: IconName;
    };

const ROOT_NAV_ENTRIES: readonly RootNavEntry[] = [
  {
    kind: "route",
    key: "overview",
    id: "overview",
    labelKey: "comp.dashboard-navbar.overview",
    icon: "dashboard",
  },
  {
    kind: "route",
    key: "sleepDetection",
    id: "sleepDetection",
    labelKey: "comp.dashboard-navbar.sleepDetection",
    icon: "sleep",
  },
  {
    kind: "submenu",
    key: "group-hardware",
    testID: "nav-group-hardware",
    target: "HARDWARE",
    labelKey: "comp.dashboard-navbar.hardwareAutomations",
    icon: "headset",
  },
  {
    kind: "submenu",
    key: "group-vrchat",
    testID: "nav-group-vrchat",
    target: "VRCHAT",
    labelKey: "comp.dashboard-navbar.vrcAutomations",
    icon: "vrchat",
  },
  {
    kind: "submenu",
    key: "group-misc",
    testID: "nav-group-misc",
    target: "MISCELLANEOUS",
    labelKey: "comp.dashboard-navbar.miscAutomations",
    icon: "automations",
  },
  {
    kind: "route",
    key: "shutdownAutomations",
    id: "shutdownAutomations",
    labelKey: "comp.dashboard-navbar.shutdownAutomations",
    icon: "shutdown",
  },
  {
    kind: "route",
    key: "deviceManager",
    id: "deviceManager",
    labelKey: "comp.dashboard-navbar.deviceManager",
    icon: "controller",
  },
  {
    kind: "submenu",
    key: "group-settings",
    testID: "nav-group-settings",
    target: "SETTINGS",
    labelKey: "comp.dashboard-navbar.settings.subMenu",
    icon: "settings",
  },
  {
    kind: "route",
    key: "about",
    id: "about",
    labelKey: "comp.dashboard-navbar.about",
    icon: "info",
  },
];

const SUBMENU_ITEMS: Readonly<Record<DrilldownSubMenuId, readonly SubMenuNavItem[]>> = {
  HARDWARE: [
    {
      id: "powerAutomations",
      labelKey: "comp.dashboard-navbar.powerAutomations",
      icon: "battery",
    },
    {
      id: "gpuAutomations",
      labelKey: "comp.dashboard-navbar.gpuAutomations",
      icon: "gpu",
    },
    {
      id: "brightnessAutomations",
      labelKey: "comp.dashboard-navbar.brightnessAutomations",
      icon: "brightness",
    },
    {
      id: "hmdAutomations",
      labelKey: "comp.dashboard-navbar.hmdAutomations",
      icon: "headset",
    },
    {
      id: "audioVolumeAutomations",
      labelKey: "comp.dashboard-navbar.audioVolumeAutomations",
      icon: "volume",
    },
    {
      id: "systemMicMuteAutomations",
      labelKey: "comp.dashboard-navbar.systemMicMuteAutomations",
      icon: "mic-off",
    },
    {
      id: "resolutionAutomations",
      labelKey: "comp.dashboard-navbar.resolutionAutomations",
      icon: "resolution",
    },
  ],
  VRCHAT: [
    {
      id: "statusAutomations",
      labelKey: "comp.dashboard-navbar.statusAutomations",
      icon: "account",
    },
    {
      id: "autoInviteRequestAccept",
      labelKey: "comp.dashboard-navbar.autoInviteRequestAccept",
      icon: "invite",
    },
    {
      id: "vrchatMicMuteAutomations",
      labelKey: "comp.dashboard-navbar.vrchatMicMuteAutomations",
      icon: "mic",
    },
    {
      id: "vrchatAvatarAutomations",
      labelKey: "comp.dashboard-navbar.vrchatAvatarAutomations",
      icon: "avatar",
    },
    {
      id: "vrchatGroupAutomations",
      labelKey: "comp.dashboard-navbar.vrchatGroupAutomations",
      icon: "group",
    },
    {
      id: "joinNotifications",
      labelKey: "comp.dashboard-navbar.joinNotifications",
      icon: "bell",
    },
    {
      id: "oscAutomations",
      labelKey: "comp.dashboard-navbar.oscAutomations",
      icon: "osc",
    },
    {
      id: "sleepAnimations",
      labelKey: "comp.dashboard-navbar.sleepAnimations",
      icon: "sleep",
    },
  ],
  MISCELLANEOUS: [
    {
      id: "chaperoneAutomations",
      labelKey: "comp.dashboard-navbar.chaperoneAutomations",
      icon: "chaperone",
    },
    {
      id: "nightmareDetection",
      labelKey: "comp.dashboard-navbar.nightmareDetection",
      icon: "heart-pulse",
    },
    {
      id: "frameLimitAutomations",
      labelKey: "comp.dashboard-navbar.frameLimiter",
      icon: "gauge",
    },
    {
      id: "runAutomations",
      labelKey: "comp.dashboard-navbar.runAutomations",
      icon: "run",
    },
  ],
  SETTINGS: [
    {
      id: "settingsGeneral",
      labelKey: "comp.dashboard-navbar.settings.general",
      icon: "settings",
    },
    {
      id: "settingsNotifications",
      labelKey: "comp.dashboard-navbar.settings.notifications",
      icon: "bell",
    },
    {
      id: "settingsHotkeys",
      labelKey: "comp.dashboard-navbar.settings.hotkeys",
      icon: "hotkey",
    },
    {
      id: "settingsOsc",
      labelKey: "comp.dashboard-navbar.settings.osc",
      icon: "osc",
    },
    {
      id: "settingsUpdates",
      labelKey: "comp.dashboard-navbar.settings.updates",
      icon: "refresh",
    },
    {
      id: "settingsIntegrations",
      labelKey: "comp.dashboard-navbar.settings.integrations",
      icon: "plug",
    },
    {
      id: "settingsTroubleshooting",
      labelKey: "comp.dashboard-navbar.settings.troubleshooting",
      icon: "exclamation-circle",
    },
    {
      id: "settingsTranslationAndData",
      labelKey: "comp.dashboard-navbar.settings.translationAndData",
      icon: "globe",
    },
  ],
};

function submenuTitleKey(subMenu: SubMenuId): string {
  switch (subMenu) {
    case "HARDWARE":
      return "comp.dashboard-navbar.hardwareAutomations";
    case "VRCHAT":
      return "comp.dashboard-navbar.vrcAutomations";
    case "MISCELLANEOUS":
      return "comp.dashboard-navbar.miscAutomations";
    case "SETTINGS":
      return "comp.dashboard-navbar.settings.subMenu";
    case "GENERAL":
      return "comp.dashboard-navbar.overview";
  }
}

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

function submenuForRoute(routeId: RouteId): SubMenuId {
  for (const group of ["HARDWARE", "VRCHAT", "MISCELLANEOUS", "SETTINGS"] as const) {
    if (SUBMENU_ITEMS[group].some((item) => matchesNavRoute(routeId, item.id))) {
      return group;
    }
  }
  return "GENERAL";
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

/** Main OyasumiVR desktop shell with frameless titlebar, 2-level drill-down sidebar, floating pane, and status bar. */
export function DesktopShell(props: DesktopShellProps) {
  const info = runtimeInfo();
  const activeSubMenu = linkedSignal<SubMenuId>(() => submenuForRoute(props.route.id));
  const brightnessPopoverOpen = signal(false);
  const cctPopoverOpen = signal(false);
  const sleepPillHovered = signal(false);
  const micPillHovered = signal(false);
  const heartPillHovered = signal(false);
  const cctPillHovered = signal(false);
  const brightnessPillHovered = signal(false);
  const steamvrPillHovered = signal(false);
  const vrchatPillHovered = signal(false);

  const activeSubMenuItems = computed<readonly SubMenuNavItem[]>(() => {
    const sub = activeSubMenu();
    return sub === "GENERAL" ? [] : SUBMENU_ITEMS[sub];
  });

  const handleCopyVersion = async () => {
    const versionText = `v${info.version}-${info.flavour}`;
    try {
      const result = await Clipboard.writeText(versionText);
      if (result === "failed") {
        showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
        return;
      }
      showToast(t("toasts.clipboard.copied"), {
        description: `${versionText} — ${t("toasts.clipboard.version")}`,
        tone: "success",
        timeout: 3000,
      });
    } catch {
      showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
    }
  };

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

  const navigateFromPopover = (routeId: RouteId) => {
    brightnessPopoverOpen.set(false);
    cctPopoverOpen.set(false);
    props.onNavigate(routeId);
  };

  return (
    <View testID="desktop-shell" class="flex-1 flex-col bg-surface-0">
      {/* Custom 32px frameless title bar */}
      <View
        testID="shell-titlebar"
        class="h-8 shrink-0 bg-surface-0 flex-row items-center justify-between"
        desktop={{ windowDrag: true }}
      >
        <View class="ps-2.5 flex-row items-center gap-1.5">
          <View class="flex-row items-baseline">
            <Text class="text-xs font-light text-text-3">Oyasumi</Text>
            <Text class="text-xs font-medium text-text-3">VR</Text>
          </View>
          <BaseButton
            testID="shell-version-btn"
            desktop={{ windowDrag: false }}
            class={`group rounded-sm px-1 py-0.5 text-xs text-surface-4 hover:text-surface-5 active:opacity-70 ${focusRing} ${controlMotion}`}
            accessibilityLabel={`v${info.version}-${info.flavour}`}
            onPress={() => {
              void handleCopyVersion();
            }}
          >
            <Text class="text-xs text-surface-4 group-hover:text-surface-5">{`v${info.version}`}</Text>
          </BaseButton>
        </View>

        <View class="flex-row items-stretch h-full" desktop={{ windowDrag: false }}>
          <BaseButton
            testID="shell-message-center-btn"
            class={`w-[35px] h-8 items-center justify-center rounded-none hover:bg-surface-3 active:bg-surface-2 relative ${focusRing} ${controlMotion}`}
            accessibilityLabel={t("message-center.tooltip")}
            tooltip={<Tooltip placement="bottom" label={t("message-center.tooltip")} />}
            onPress={() => openModal("messageCenter")}
          >
            <Icon
              name="comment"
              size={14}
              mono
              tone={unreadMessageCount() > 0 ? "attention" : "muted-foreground"}
            />
            <If when={unreadMessageCount() > 0}>
              <View
                testID="shell-unread-dot"
                class="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-surface-0 items-center justify-center"
              >
                <View class="size-1.5 rounded-full bg-attention" />
              </View>
            </If>
          </BaseButton>

          <View class="w-3 h-full items-center justify-center">
            <Text class="text-xs text-text-4">|</Text>
          </View>

          <BaseButton
            testID="shell-window-minimize"
            desktop={{ windowControl: "minimize" }}
            class={`w-[35px] h-8 items-center justify-center rounded-none hover:bg-surface-3 active:bg-surface-2 ${focusRing} ${controlMotion}`}
            accessibilityLabel="Minimize"
            onPress={handleMinimize}
          >
            <Icon name="window-minimize" size={12} mono tone="muted-foreground" />
          </BaseButton>

          <BaseButton
            testID="shell-window-maximize"
            desktop={{ windowControl: "maximize" }}
            class={`w-[35px] h-8 items-center justify-center rounded-none hover:bg-surface-3 active:bg-surface-2 ${focusRing} ${controlMotion}`}
            accessibilityLabel="Maximize"
            onPress={handleToggleMaximize}
          >
            <Icon name="window-maximize" size={12} mono tone="muted-foreground" />
          </BaseButton>

          <BaseButton
            testID="shell-window-close"
            desktop={{ windowControl: "close" }}
            class={`w-[35px] h-8 items-center justify-center rounded-none hover:bg-destructive active:bg-destructive/85 ${focusRing} ${controlMotion}`}
            accessibilityLabel={t("shared.modals.close")}
            onPress={handleClose}
          >
            <Icon name="window-close" size={12} mono tone="muted-foreground" />
          </BaseButton>
        </View>
      </View>

      {/* Floating main pane: 225px left navbar + right content host with 12px gutter */}
      <View class="flex-1 min-h-0 flex-row gap-3 px-3 pb-3 bg-surface-0">
        {/* Left Sidebar */}
        <View testID="shell-sidebar" class="w-[225px] shrink-0 min-h-0 flex-col">
          {/* Logo header */}
          <View testID="shell-logo" class="py-6 px-3 flex-row items-center gap-3 shrink-0">
            <Image src={icon150} class="size-[42px] shrink-0" />
            <View class="min-w-0 flex-1 flex-col">
              <View class="flex-row items-baseline">
                <Text class="text-2xl font-light text-foreground leading-tight">Oyasumi</Text>
                <Text class="text-2xl font-medium text-foreground leading-tight">VR</Text>
              </View>
              <Text class="text-xs text-text-4 truncate">{t("shared.logo.tagline")}</Text>
            </View>
          </View>

          {/* Rounded menu container with 2-level drill-down */}
          <View class="flex-1 min-h-0 bg-surface-1 rounded-(--radius) p-2.5 flex-col">
            <If
              when={activeSubMenu() === "GENERAL"}
              else={
                <Scroll testID="shell-nav-scroll" class="flex-1 min-h-0" contentClass="gap-1">
                  <BaseButton
                    testID="nav-submenu-back"
                    class={`w-full bg-surface-0 hover:bg-surface-2 active:opacity-80 rounded-(--radius) px-2.5 py-2 mb-1.5 flex-row items-center gap-2 ${focusRing} ${controlMotion}`}
                    accessibilityLabel={t(submenuTitleKey(activeSubMenu()))}
                    onPress={() => activeSubMenu.set("GENERAL")}
                  >
                    <Icon name="chevron-left" size={13} mono tone="muted-foreground" class="opacity-70" />
                    <Text
                      style={{ numberOfLines: 1, textAlignVertical: "center" }}
                      class="min-w-0 flex-1 truncate text-(length:--type-sm) font-medium text-text-2"
                    >
                      {t(submenuTitleKey(activeSubMenu()))}
                    </Text>
                  </BaseButton>

                  <Each of={activeSubMenuItems()} key={(item) => item.id}>
                    {(item) => {
                      const isSelected = () => matchesNavRoute(props.route.id, item().id);
                      const label = () => t(item().labelKey);
                      return (
                        <BaseButton
                          testID={`nav-${item().id}`}
                          selected={isSelected()}
                          class={`w-full rounded-(--radius) px-2.5 py-2.5 flex-row items-center gap-2.5 ${
                            isSelected() ? "bg-surface-3" : "hover:bg-surface-2"
                          } active:opacity-85 ${focusRing} ${controlMotion}`}
                          accessibilityLabel={label()}
                          onPress={() => props.onNavigate(item().id)}
                        >
                          <View class="w-6 shrink-0 items-center justify-center">
                            <Icon name={item().icon} size={21} />
                          </View>
                          <Text
                            style={{ numberOfLines: 2, textAlignVertical: "center" }}
                            class={`min-w-0 flex-1 text-(length:--type-sm) leading-snug ${
                              isSelected() ? "font-medium text-foreground" : "font-normal text-text-2"
                            }`}
                          >
                            {label()}
                          </Text>
                          <If when={item().id === "settingsUpdates" && availableUpdate() !== null}>
                            <Icon name="warning" size={16} tone="warning" />
                          </If>
                        </BaseButton>
                      );
                    }}
                  </Each>
                </Scroll>
              }
            >
              <Scroll testID="shell-nav-scroll" class="flex-1 min-h-0" contentClass="gap-1">
                <Each of={ROOT_NAV_ENTRIES} key={(entry) => entry.key}>
                  {(entry) => {
                    const isSelected = () => {
                      const e = entry();
                      return e.kind === "route"
                        ? matchesNavRoute(props.route.id, e.id)
                        : submenuForRoute(props.route.id) === e.target;
                    };
                    const label = () => t(entry().labelKey);
                    const testID = () => {
                      const e = entry();
                      return e.kind === "route" ? `nav-${e.id}` : e.testID;
                    };
                    return (
                      <BaseButton
                        testID={testID()}
                        selected={isSelected()}
                        class={`w-full rounded-(--radius) px-2.5 py-2.5 flex-row items-center gap-2.5 ${
                          isSelected() ? "bg-surface-3" : "hover:bg-surface-2"
                        } active:opacity-85 ${focusRing} ${controlMotion}`}
                        accessibilityLabel={label()}
                        onPress={() => {
                          const e = entry();
                          if (e.kind === "route") {
                            props.onNavigate(e.id);
                          } else {
                            activeSubMenu.set(e.target);
                          }
                        }}
                      >
                        <View class="w-6 shrink-0 items-center justify-center">
                          <Icon name={entry().icon} size={21} />
                        </View>
                        <Text
                          style={{ numberOfLines: 2, textAlignVertical: "center" }}
                          class={`min-w-0 flex-1 text-(length:--type-sm) leading-snug ${
                            isSelected() ? "font-medium text-foreground" : "font-normal text-text-2"
                          }`}
                        >
                          {label()}
                        </Text>
                        <If
                          when={
                            entry().kind === "submenu" &&
                            (entry() as Extract<RootNavEntry, { kind: "submenu" }>).target ===
                              "SETTINGS" &&
                            availableUpdate() !== null
                          }
                        >
                          <Icon name="warning" size={16} tone="warning" />
                        </If>
                        <If when={entry().kind === "submenu"}>
                          <Icon
                            name="chevron-right"
                            size={12}
                            mono
                            tone="muted-foreground"
                            class="opacity-65"
                          />
                        </If>
                      </BaseButton>
                    );
                  }}
                </Each>
              </Scroll>
            </If>
          </View>
        </View>

        {/* Right Content Host */}
        <View testID="shell-content" class="flex-1 min-w-0 min-h-0 flex-col">
          {props.children}
        </View>
      </View>

      {/* Bottom main-status-bar */}
      <View
        testID="shell-status-bar"
        class="h-8 shrink-0 bg-surface-2 px-1.5 flex-row items-center justify-between gap-2"
      >
        {/* Left: Sleep Mode toggle pill */}
        <View class="flex-row items-center gap-1.5">
          <BaseButton
            testID="status-sleep-toggle"
            class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 border ${
              sleepMode() ? "border-primary" : "border-transparent"
            } hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
            accessibilityLabel={t("comp.main-status-bar.sleepMode.tooltip")}
            accessibilityState={{ pressed: sleepMode() }}
            tooltip={<Tooltip placement="top" label={t("comp.main-status-bar.sleepMode.tooltip")} />}
            onMouseEnter={() => sleepPillHovered.set(true)}
            onMouseLeave={() => sleepPillHovered.set(false)}
            onPress={() => toggleSleepMode({ type: "MANUAL" })}
          >
            <Icon name="sleep" size={15} />
            <If when={sleepPillHovered()}>
              <Text class="text-xs text-foreground/50">
                {`${t("comp.main-status-bar.sleepMode.label")}:`}
              </Text>
            </If>
            <Text class="text-xs text-foreground">
              {sleepMode()
                ? t("comp.main-status-bar.active")
                : t("comp.main-status-bar.inactive")}
            </Text>
          </BaseButton>
        </View>

        {/* Right: Mic mute, Heartrate, CCT popover, Brightness popover, SteamVR, VRChat */}
        <View class="flex-row items-center gap-1.5 shrink-0">
          <If when={systemMicMuted() === true}>
            <BaseButton
              testID="status-pill-mic-muted"
              class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
              accessibilityLabel={t("comp.main-status-bar.systemMicMuted.label")}
              tooltip={
                <Tooltip
                  placement="top"
                  label={t("comp.main-status-bar.systemMicMuted.tooltip.TOGGLE_MUTE")}
                />
              }
              onMouseEnter={() => micPillHovered.set(true)}
              onMouseLeave={() => micPillHovered.set(false)}
              onPress={() => {
                void toggleSystemMicMute();
              }}
            >
              <Icon name="mic-off" size={15} mono tone="destructive" />
              <If when={micPillHovered()}>
                <Text class="text-xs text-foreground">
                  {t("comp.main-status-bar.systemMicMuted.label")}
                </Text>
              </If>
            </BaseButton>
          </If>

          <If when={pulsoidConnected() && (pulsoidHeartRate() ?? 0) > 0}>
            <View
              testID="status-pill-heartrate"
              class="h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5"
              tooltip={<Tooltip placement="top" label={t("comp.main-status-bar.heartrate")} />}
              onMouseEnter={() => heartPillHovered.set(true)}
              onMouseLeave={() => heartPillHovered.set(false)}
            >
              <Icon name="heart-pulse" size={15} mono tone="heart" />
              <If when={heartPillHovered()}>
                <Text class="text-xs text-foreground/50">
                  {`${t("comp.main-status-bar.heartrate")}:`}
                </Text>
              </If>
              <Text class="font-mono text-xs tabular-nums text-foreground">
                {`${pulsoidHeartRate() ?? 0} BPM`}
              </Text>
            </View>
          </If>

          <If when={cctEnabled()}>
            <Popover
              open={cctPopoverOpen()}
              onOpenChange={(event) => cctPopoverOpen.set(event.open)}
              placement="top"
              align="end"
              offset={8}
              popupClass="w-72 gap-2.5 p-3"
              trigger={
                <BaseButton
                  testID="status-pill-cct"
                  class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 border ${
                    anyCctTransitionActive() ? "border-attention" : "border-transparent"
                  } hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
                  accessibilityLabel={t("comp.main-status-bar.cctControl.tooltip")}
                  tooltip={
                    <Tooltip placement="top" label={t("comp.main-status-bar.cctControl.tooltip")} />
                  }
                  onMouseEnter={() => cctPillHovered.set(true)}
                  onMouseLeave={() => cctPillHovered.set(false)}
                >
                  <Icon
                    name="brightness-cct"
                    size={15}
                    mono
                    tone={
                      cctValue() <= 4000 ? "warning" : cctValue() >= 7000 ? "info" : "foreground"
                    }
                  />
                  <If when={cctPillHovered()}>
                    <Text class="text-xs text-foreground/50">
                      {`${t("comp.main-status-bar.cctControl.label")}:`}
                    </Text>
                  </If>
                  <Text class="font-mono text-xs tabular-nums text-foreground">
                    {`${Math.round(cctValue())}K`}
                  </Text>
                </BaseButton>
              }
            >
              <View testID="status-cct-popover" class="gap-2.5">
                <ColorTempSlider
                  testID="status-cct-slider"
                  label={t("comp.cct-control-modal.colorTemperature")}
                  value={cctValue()}
                  min={cctBounds()[0]}
                  max={cctBounds()[1]}
                  disabled={!cctEnabled()}
                  transitioning={cctTransitioning()}
                  transitionTarget={cctTransitionTarget() ?? undefined}
                  onChange={(value) => {
                    void setCct(value, { cancelActiveTransition: true });
                  }}
                />
                <View class="flex-row items-center justify-end">
                  <BaseButton
                    testID="status-cct-automations-btn"
                    class={`h-6 px-2 rounded-sm bg-surface-2 hover:bg-surface-3 active:opacity-80 flex-row items-center gap-1.5 ${focusRing} ${controlMotion}`}
                    onPress={() => navigateFromPopover("brightnessAutomations")}
                  >
                    <Icon name="automations" size={13} />
                    <Text class="text-xs text-text-2">
                      {t("comp.dashboard-navbar.brightnessAutomations")}
                    </Text>
                  </BaseButton>
                </View>
              </View>
            </Popover>
          </If>

          <Popover
            open={brightnessPopoverOpen()}
            onOpenChange={(event) => brightnessPopoverOpen.set(event.open)}
            placement="top"
            align="end"
            offset={8}
            popupClass="w-72 gap-2.5 p-3"
            trigger={
              <BaseButton
                testID="status-pill-brightness"
                class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 border ${
                  anyBrightnessTransitionActive() ? "border-attention" : "border-transparent"
                } hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
                accessibilityLabel={t("comp.main-status-bar.brightness.tooltip")}
                tooltip={
                  <Tooltip placement="top" label={t("comp.main-status-bar.brightness.tooltip")} />
                }
                onMouseEnter={() => brightnessPillHovered.set(true)}
                onMouseLeave={() => brightnessPillHovered.set(false)}
              >
                <If
                  when={!brightnessAdvancedMode()}
                  else={
                    <View class="flex-row items-center gap-1">
                      <Icon
                        name="monitor"
                        size={14}
                        mono
                        tone={hardwareBrightnessAvailable() ? "foreground" : "muted-foreground"}
                      />
                      <Text
                        class={`font-mono text-xs tabular-nums ${
                          hardwareBrightnessAvailable()
                            ? "text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        {`${Math.round(hardwareBrightness())}%`}
                      </Text>
                      <Text class="text-xs text-text-4">|</Text>
                      <Text class="font-mono text-xs tabular-nums text-foreground">
                        {`${Math.round(softwareBrightness())}%`}
                      </Text>
                      <Icon name="image" size={14} mono tone="foreground" />
                    </View>
                  }
                >
                  <Icon name="brightness" size={15} mono tone="foreground" />
                  <If when={brightnessPillHovered()}>
                    <Text class="text-xs text-foreground/50">
                      {`${t("comp.main-status-bar.brightness.simple")}:`}
                    </Text>
                  </If>
                  <Text class="font-mono text-xs tabular-nums text-foreground">
                    {`${Math.round(simpleBrightness())}%`}
                  </Text>
                </If>
              </BaseButton>
            }
          >
            <View testID="status-brightness-popover" class="gap-2.5">
              <If
                when={!brightnessAdvancedMode()}
                else={
                  <View class="gap-3">
                    <BrightnessSlider
                      testID="status-hardware-brightness-slider"
                      mode="hardware"
                      label={t("comp.brightness-control-modal.hardwareBrightness")}
                      value={hardwareBrightness()}
                      min={hardwareBrightnessBounds()[0]}
                      max={hardwareBrightnessBounds()[1]}
                      disabled={!hardwareBrightnessAvailable()}
                      transitioning={hardwareBrightnessTransitioning()}
                      transitionTarget={hardwareBrightnessTransitionTarget() ?? undefined}
                      onChange={(value) => {
                        void setHardwareBrightness(value, { cancelActiveTransition: true });
                      }}
                    />
                    <BrightnessSlider
                      testID="status-software-brightness-slider"
                      mode="software"
                      label={t("comp.brightness-control-modal.softwareBrightness")}
                      value={softwareBrightness()}
                      transitioning={softwareBrightnessTransitioning()}
                      transitionTarget={softwareBrightnessTransitionTarget() ?? undefined}
                      onChange={(value) => {
                        void setSoftwareBrightness(value, { cancelActiveTransition: true });
                      }}
                    />
                  </View>
                }
              >
                <BrightnessSlider
                  testID="status-simple-brightness-slider"
                  mode="simple"
                  label={t("comp.brightness-control-modal.brightness")}
                  value={simpleBrightness()}
                  transitioning={simpleBrightnessTransitioning()}
                  transitionTarget={simpleBrightnessTransitionTarget() ?? undefined}
                  onChange={(value) => {
                    void setSimpleBrightness(value, { cancelActiveTransition: true });
                  }}
                />
              </If>
              <View class="flex-row items-center justify-end">
                <BaseButton
                  testID="status-brightness-automations-btn"
                  class={`h-6 px-2 rounded-sm bg-surface-2 hover:bg-surface-3 active:opacity-80 flex-row items-center gap-1.5 ${focusRing} ${controlMotion}`}
                  onPress={() => navigateFromPopover("brightnessAutomations")}
                >
                  <Icon name="automations" size={13} />
                  <Text class="text-xs text-text-2">
                    {t("comp.dashboard-navbar.brightnessAutomations")}
                  </Text>
                </BaseButton>
              </View>
            </View>
          </Popover>

          <View
            testID="status-pill-steamvr"
            class="h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5"
            tooltip={
              <Tooltip
                placement="top"
                label={`SteamVR: ${t(`comp.main-status-bar.steamvr.${openvrStatus()}`)}`}
              />
            }
            onMouseEnter={() => steamvrPillHovered.set(true)}
            onMouseLeave={() => steamvrPillHovered.set(false)}
          >
            <If
              when={openvrStatus() === "INITIALIZING"}
              else={<Icon name="headset" size={15} />}
            >
              <Spinner size={12} />
            </If>
            <If when={steamvrPillHovered()}>
              <Text class="text-xs text-foreground/50">SteamVR:</Text>
            </If>
            <Text class="text-xs text-foreground">
              {t(`comp.main-status-bar.steamvr.${openvrStatus()}`)}
            </Text>
          </View>

          <BaseButton
            testID="status-pill-vrchat"
            class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
            accessibilityLabel={t("comp.main-status-bar.vrchat.tooltip")}
            tooltip={<Tooltip placement="top" label={t("comp.main-status-bar.vrchat.tooltip")} />}
            onMouseEnter={() => vrchatPillHovered.set(true)}
            onMouseLeave={() => vrchatPillHovered.set(false)}
            onPress={() => {
              activeSubMenu.set("SETTINGS");
              props.onNavigate("settingsIntegrations");
            }}
          >
            <If
              when={
                vrchatStatus() === "LOGGED_IN" &&
                vrchatUser() !== null &&
                vrchatUser()!.status !== UserStatus.Offline
              }
              else={<Icon name="vrchat" size={15} />}
            >
              <StatusDot status={vrchatDotKind()} size="sm" />
            </If>
            <If when={vrchatPillHovered()}>
              <Text class="text-xs text-foreground/50">VRChat:</Text>
            </If>
            <Text class="text-xs text-foreground">
              {vrchatStatus() === "LOGGED_IN" && vrchatUser()
                ? vrchatUser()!.displayName
                : t("comp.main-status-bar.loggedOut")}
            </Text>
          </BaseButton>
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
