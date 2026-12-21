import {
  cleanup,
  Clipboard,
  computed,
  createAnimatedValue,
  createMotion,
  effect,
  Image,
  lifecycle,
  linkedSignal,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
  type JSX,
} from "nsh";
import { Button as BaseButton } from "nsh/base";
import { Window, windowState } from "nsh/desktop";
import { DeveloperDebugModal } from "./DeveloperDebugModal";
import aboutBg from "../../assets/images/about_bg.jpg";
import hassLogoMono from "../../assets/images/hass_logo_mono.png";
import icon150 from "../../assets/images/icon_150x150.png";
import type { RouteId, RouteState } from "../contracts/routes";
import { t } from "../i18n";
import { UserStatus } from "../models";
import {
  anyBrightnessTransitionActive,
  anyCctTransitionActive,
  appSettings,
  availableUpdate,
  brightnessAdvancedMode,
  bsbConnected,
  bsbFanSafetyActive,
  bsbFanSpeed,
  cctBounds,
  cctCssColor,
  cctEnabled,
  cctTransitionTarget,
  cctTransitioning,
  cctValue,
  getIdForOpenVRDevice,
  hardwareBrightness,
  hardwareBrightnessAvailable,
  hardwareBrightnessBounds,
  hardwareBrightnessTransitionTarget,
  hardwareBrightnessTransitioning,
  mqttStatus,
  openvrDevices,
  openvrStatus,
  pulsoidConnected,
  pulsoidHeartRate,
  runtimeInfo,
  setBsbFanSpeed,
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
  updateAppSettings,
  vrchatStatus,
  vrchatUser,
} from "../services";
import { surfaceUi } from "../services/surface-ui";
import {
  animateLayoutChange,
  BrightnessSlider,
  ColorTempSlider,
  Icon,
  Popover,
  Slider,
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
import { createHolidaySeason, HolidaySeason, Snowfall } from "./Seasonal";
import { ShutdownSequenceModal } from "./ShutdownSequenceModal";
import { UpdateAvailableModal } from "./UpdateAvailableModal";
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
      icon: "status",
    },
    {
      id: "autoInviteRequestAccept",
      labelKey: "comp.dashboard-navbar.autoInviteRequestAccept",
      icon: "invite",
    },
    {
      id: "vrchatMicMuteAutomations",
      labelKey: "comp.dashboard-navbar.vrchatMicMuteAutomations",
      icon: "mic-off",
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
      icon: "person-alert",
    },
    {
      id: "oscAutomations",
      labelKey: "comp.dashboard-navbar.oscAutomations",
      icon: "osc",
    },
    {
      id: "sleepAnimations",
      labelKey: "comp.dashboard-navbar.sleepAnimations",
      icon: "sleep-animation",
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
      icon: "update",
    },
    {
      id: "settingsIntegrations",
      labelKey: "comp.dashboard-navbar.settings.integrations",
      icon: "plug",
    },
    {
      id: "settingsTroubleshooting",
      labelKey: "comp.dashboard-navbar.settings.troubleshooting",
      icon: "checklist",
    },
    {
      id: "settingsTranslationAndData",
      labelKey: "comp.dashboard-navbar.settings.translationAndData",
      icon: "sliders",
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

const navItemMotion =
  "transition-[color,background-color,border-color,opacity,transform] duration-200 ease-out motion-reduce:transition-none";
const versionTextMotion = "transition-[color,opacity] duration-500 motion-reduce:transition-none";
const versionEaseStyle = { transitionTimingFunction: "ease" } as const;

function FadeInView(props: { duration?: number; class?: string; testID?: string; children?: JSX.Element }) {
  const motion = createMotion({
    enter: {
      keyframes: { opacity: [0, 1] },
      duration: props.duration ?? 150,
      easing: "ease",
    },
  });
  return (
    <View testID={props.testID} class={props.class} style={motion.style}>
      {props.children}
    </View>
  );
}

function MenuSlideView(props: { fromX: number; animate?: boolean; class?: string; children?: JSX.Element }) {
  const motion = createMotion(
    props.animate === false
      ? undefined
      : {
          enter: {
            keyframes: {
              translateX: [props.fromX, 0],
              opacity: [0, 1],
            },
            duration: 200,
            easing: "ease",
          },
        }
  );
  return (
    <View class={props.class} style={motion.style}>
      {props.children}
    </View>
  );
}

function MessageCenterGlow() {
  const opacity = createAnimatedValue(0.06);
  effect(() => {
    if (reduceMotion()) {
      opacity.set(0.06);
      return;
    }
    void opacity.keyframes(
      [
        { offset: 0, value: 0.06 },
        { offset: 0.25, value: 0.4 },
        { offset: 0.38, value: 0.4 },
        { offset: 0.7, value: 0.06 },
        { offset: 1, value: 0.06 },
      ],
      { duration: 6000, easing: "easeInOut", iterations: "infinite" }
    );
    cleanup(() => {
      void opacity.stop();
    });
  });
  return (
    <View
      accessibilityElementsHidden
      class="absolute inset-y-1 inset-x-0 rounded-[5px] bg-attention"
      style={{ opacity, filter: "blur(6px)", pointerEvents: "none" }}
    />
  );
}

function BreathingPillBorder() {
  const opacity = createAnimatedValue(0.4);
  effect(() => {
    if (reduceMotion()) {
      opacity.set(1);
      return;
    }
    void opacity.keyframes(
      [
        { offset: 0, value: 0.4 },
        { offset: 0.25, value: 1 },
        { offset: 0.6, value: 0.4 },
        { offset: 1, value: 0.4 },
      ],
      { duration: 3000, easing: "easeOut", iterations: "infinite" }
    );
    cleanup(() => {
      void opacity.stop();
    });
  });
  return (
    <View
      accessibilityElementsHidden
      class="absolute inset-0 rounded-[3px] border border-primary"
      style={{ opacity, pointerEvents: "none" }}
    />
  );
}

function HeartbeatIcon(props: { bpm: number }) {
  const scale = createAnimatedValue(1);
  effect(() => {
    const bpm = props.bpm;
    if (reduceMotion() || bpm <= 0) {
      scale.set(1);
      return;
    }
    const clampedBpm = Math.min(240, Math.max(30, bpm));
    void scale.keyframes(
      [
        { offset: 0, value: 0.8 },
        { offset: 0.05, value: 0.9 },
        { offset: 0.1, value: 1.1 },
        { offset: 0.5, value: 1 },
        { offset: 0.7, value: 0.9 },
        { offset: 1, value: 0.8 },
      ],
      {
        duration: Math.round(60000 / clampedBpm),
        easing: [0.68, -0.55, 0.27, 1.55],
        iterations: "infinite",
      }
    );
    cleanup(() => {
      void scale.stop();
    });
  });
  return (
    <View style={{ transform: [{ scale }] }}>
      <Icon name="heart-pulse" size={15} mono tone="heart" />
    </View>
  );
}

/** Main OyasumiVR desktop shell with frameless titlebar, 2-level drill-down sidebar, floating pane, and status bar. */
export function DesktopShell(props: DesktopShellProps) {
  const ui = surfaceUi();
  const debugOpen = signal(false);
  let logoClicks = 0;
  const info = runtimeInfo();
  const versionExtra = `-${info.flavour.toUpperCase()}${info.buildId ? ` (${info.buildId})` : ""}`;
  const fullVersionText = `v${info.version}${versionExtra}`;
  const activeSubMenu = linkedSignal<SubMenuId>(() => submenuForRoute(props.route.id));
  const hasSwitchedMenu = signal(false);
  const versionHovered = signal(false);
  const closeHovered = signal(false);
  const brightnessPopoverOpen = signal(false);
  const cctPopoverOpen = signal(false);
  const bsbFanPopoverOpen = signal(false);
  const sleepPillHovered = signal(false);
  const holidays = createHolidaySeason(ui.vr);
  const snowLabel = computed(() =>
    t(appSettings().hideSnowverlay ? "comp.main-status-bar.showSnow" : "comp.main-status-bar.hideSnow")
  );
  const showSnow = computed(() => {
    if (!holidays() || appSettings().hideSnowverlay || reduceMotion()) return false;
    if (ui.vr) return true;
    if (lifecycle() === "background") return false;
    const state = windowState();
    return !!state?.visible && !state.minimized;
  });
  const micPillHovered = signal(false);
  const bsbPillHovered = signal(false);
  const mqttPillHovered = signal(false);
  const heartPillHovered = signal(false);
  const cctPillHovered = signal(false);
  const brightnessPillHovered = signal(false);
  const steamvrPillHovered = signal(false);
  const vrchatPillHovered = signal(false);

  const isAboutRoute = computed(() => props.route.id === "about");
  const activeHmdDeviceId = computed<string | null>(() => {
    const hmd = openvrDevices().find((d) => d.class === "HMD");
    return hmd ? getIdForOpenVRDevice(hmd) : null;
  });
  const isOnSystemMicRoute = computed(() => props.route.id === "systemMicMuteAutomations");
  const isOnBrightnessRoute = computed(() => props.route.id === "brightnessAutomations");
  const isOnHmdRoute = computed(() => props.route.id === "hmdAutomations");
  const mqttDotStatus = computed<StatusDotKind>(() => {
    switch (mqttStatus()) {
      case "CONNECTED":
        return "success";
      case "ERROR":
        return "destructive";
      default:
        return "warning";
    }
  });

  const setPillHovered = (target: { set: (value: boolean) => void }, hovered: boolean) => {
    animateLayoutChange(180);
    target.set(hovered);
  };

  const openSubMenu = (next: SubMenuId) => {
    hasSwitchedMenu.set(true);
    activeSubMenu.set(next);
  };

  const activeSubMenuItems = computed<readonly SubMenuNavItem[]>(() => {
    const sub = activeSubMenu();
    return sub === "GENERAL" ? [] : SUBMENU_ITEMS[sub];
  });

  const handleCopyVersion = async () => {
    try {
      const result = await Clipboard.writeText(fullVersionText);
      if (result === "failed") {
        showToast(t("toasts.clipboard.failed"), { tone: "destructive" });
        return;
      }
      showToast(t("toasts.clipboard.copied"), {
        description: `${fullVersionText} — ${t("toasts.clipboard.version")}`,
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

  const navigateFromPopover = (routeId: RouteId, deviceId?: string) => {
    brightnessPopoverOpen.set(false);
    cctPopoverOpen.set(false);
    bsbFanPopoverOpen.set(false);
    props.onNavigate(routeId, deviceId);
  };

  return (
    <View
      testID="desktop-shell"
      class="relative flex-1 flex-col bg-surface-0 border border-surface-3 overflow-hidden"
    >
      {/* Full-window atmospheric background for About view */}
      <If when={isAboutRoute()}>
        <View
          accessibilityElementsHidden
          class="absolute inset-0 top-8 overflow-hidden"
          style={{ pointerEvents: "none" }}
        >
          <Image
            src={aboutBg}
            class="w-full h-full object-cover opacity-25"
          />
          <View class="absolute inset-0 bg-surface-0/40" />
        </View>
      </If>

      {/* Custom 32px frameless title bar */}
      <View
        testID="shell-titlebar"
        class="h-8 shrink-0 bg-surface-0 flex-row items-center justify-between"
        desktop={{ windowDrag: !ui.vr }}
      >
        <View class="ps-2.5 flex-row items-center gap-1">
          <View class="flex-row items-baseline">
            <Text class="text-xs font-light text-text-3">Oyasumi</Text>
            <Text class="text-xs font-medium text-text-3">VR</Text>
          </View>
          <BaseButton
            testID="shell-version-btn"
            desktop={{ windowDrag: false }}
            class={`rounded-sm px-0.5 py-0.5 flex-row items-center active:opacity-70 active:duration-0 ${focusRing} ${versionTextMotion}`}
            style={versionEaseStyle}
            accessibilityLabel={fullVersionText}
            onMouseEnter={() => versionHovered.set(true)}
            onMouseLeave={() => versionHovered.set(false)}
            onPress={() => {
              void handleCopyVersion();
            }}
          >
            <Text
              testID="shell-version-text"
              class={`text-xs ${versionHovered() ? "text-surface-5" : "text-surface-4"} ${versionTextMotion}`}
              style={versionEaseStyle}
            >
              {`v${info.version}`}
            </Text>
            <Text
              testID="shell-version-extra"
              class={`text-xs text-surface-5 ${versionHovered() ? "opacity-100" : "opacity-0"} ${versionTextMotion}`}
              style={versionEaseStyle}
            >
              {versionExtra}
            </Text>
          </BaseButton>
        </View>

        <View class="flex-row items-stretch h-full" desktop={{ windowDrag: false }}>
          <BaseButton
            testID="shell-message-center-btn"
            class={`w-[35px] h-8 items-center justify-center rounded-none hover:bg-surface-3 active:bg-surface-2 relative overflow-hidden ${focusRing} ${controlMotion}`}
            accessibilityLabel={t("message-center.tooltip")}
            tooltip={<Tooltip placement="bottom" label={t("message-center.tooltip")} />}
            onPress={() => ui.modals.openModal("messageCenter")}
          >
            <If when={unreadMessageCount() > 0}>
              <MessageCenterGlow />
            </If>
            <Icon
              name="comment"
              size={14}
              mono
              tone={unreadMessageCount() > 0 ? "attention" : "muted-foreground"}
            />
            <If when={unreadMessageCount() > 0}>
              <FadeInView
                testID="shell-unread-dot"
                class="absolute top-1.5 right-1.5 size-2.5 rounded-full bg-surface-0 items-center justify-center"
              >
                <View class="size-1.5 rounded-full bg-attention" />
              </FadeInView>
            </If>
          </BaseButton>

          <If when={!ui.vr}>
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
              onMouseEnter={() => closeHovered.set(true)}
              onMouseLeave={() => closeHovered.set(false)}
              onPress={handleClose}
            >
              <Icon
                name="window-close"
                size={12}
                mono
                tone={closeHovered() ? "destructive-foreground" : "muted-foreground"}
              />
            </BaseButton>
          </If>
        </View>
      </View>

      {/* Floating main pane: 225px left navbar + right content host with 12px gutter */}
      <View class={`flex-1 min-h-0 flex-row gap-3 px-3 pb-3 ${isAboutRoute() ? "bg-transparent" : "bg-surface-0"}`}>
        {/* Left Sidebar */}
        <View testID="shell-sidebar" class="w-[225px] shrink-0 min-h-0 flex-col">
          {/* Logo header */}
          <BaseButton
            testID="shell-logo"
            accessibilityLabel="OyasumiVR"
            class={`py-6 px-3 flex-row items-center gap-3 shrink-0 ${focusRing}`}
            onPress={() => {
              if (++logoClicks < 3) return;
              logoClicks = 0;
              debugOpen.set(true);
            }}
          >
            <Image src={icon150} class="size-[42px] shrink-0" />
            <View class="min-w-0 flex-1 flex-col">
              <View class="flex-row items-baseline">
                <Text class="text-2xl font-light text-foreground leading-tight">Oyasumi</Text>
                <Text class="text-2xl font-medium text-foreground leading-tight">VR</Text>
              </View>
              <Text class="text-xs text-text-4 truncate">{t("shared.logo.tagline")}</Text>
            </View>
          </BaseButton>

          {/* Rounded menu container with 2-level drill-down */}
          <View
            class={`flex-1 min-h-0 ${
              isAboutRoute() ? "bg-surface-1/80 border border-surface-3/60" : "bg-surface-1"
            } rounded-(--radius) flex-col overflow-hidden`}
          >
            <If
              when={activeSubMenu() === "GENERAL"}
              else={
                <MenuSlideView fromX={48} class="flex-1 min-h-0 flex-col">
                  <BaseButton
                    testID="nav-submenu-back"
                    class={`w-full shrink-0 bg-surface-0/90 hover:bg-surface-2 active:opacity-80 border-b border-surface-3 px-3.5 py-2.5 flex-row items-center gap-2 ${focusRing} ${controlMotion}`}
                    accessibilityLabel={t(submenuTitleKey(activeSubMenu()))}
                    onPress={() => openSubMenu("GENERAL")}
                  >
                    <Icon name="chevron-left" size={13} mono tone="muted-foreground" class="opacity-70" />
                    <Text
                      style={{ numberOfLines: 1, textAlignVertical: "center" }}
                      class="min-w-0 flex-1 truncate text-(length:--type-sm) font-medium text-text-2"
                    >
                      {t(submenuTitleKey(activeSubMenu()))}
                    </Text>
                  </BaseButton>
                  <Scroll testID="shell-nav-scroll" class="flex-1 min-h-0" contentClass="p-2.5 gap-1">
                    <Each of={activeSubMenuItems()} key={(item) => item.id}>
                      {(item) => {
                        const isSelected = () => matchesNavRoute(props.route.id, item().id);
                        const label = () => t(item().labelKey);
                        const isBrightnessActive = () =>
                          item().id === "brightnessAutomations" &&
                          (anyBrightnessTransitionActive() || anyCctTransitionActive());
                        return (
                          <BaseButton
                            testID={`nav-${item().id}`}
                            selected={isSelected()}
                            class={`group relative w-full rounded-(--radius) px-2.5 py-2.5 flex-row items-center gap-2.5 ${
                              isSelected() ? "bg-surface-3" : "hover:bg-surface-2"
                            } hover:translate-x-[2px] active:opacity-85 ${focusRing} ${navItemMotion}`}
                            accessibilityLabel={label()}
                            onPress={() => props.onNavigate(item().id)}
                          >
                            <If when={isBrightnessActive()}>
                              <BreathingPillBorder />
                            </If>
                            <View class="w-6 shrink-0 items-center justify-center">
                              <Icon name={item().icon} size={21} />
                            </View>
                            <Text
                              style={{ numberOfLines: 2, textAlignVertical: "center" }}
                              class={`min-w-0 flex-1 text-(length:--type-sm) leading-snug transition-[color] duration-200 ease-out motion-reduce:transition-none group-hover:text-foreground ${
                                isSelected() ? "font-medium text-foreground" : "font-normal text-text-2"
                              }`}
                            >
                              {label()}
                            </Text>
                            <If when={item().id === "settingsUpdates" && availableUpdate() !== null}>
                              <FadeInView>
                                <Icon name="warning" size={16} tone="warning" />
                              </FadeInView>
                            </If>
                          </BaseButton>
                        );
                      }}
                    </Each>
                  </Scroll>
                </MenuSlideView>
              }
            >
              <MenuSlideView fromX={-32} animate={hasSwitchedMenu()} class="flex-1 min-h-0 flex-col">
                <Scroll testID="shell-nav-scroll" class="flex-1 min-h-0" contentClass="p-2.5 gap-1">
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
                          class={`group w-full rounded-(--radius) px-2.5 py-2.5 flex-row items-center gap-2.5 ${
                            isSelected() ? "bg-surface-3" : "hover:bg-surface-2"
                          } hover:translate-x-[2px] active:opacity-85 ${focusRing} ${navItemMotion}`}
                          accessibilityLabel={label()}
                          onPress={() => {
                            const e = entry();
                            if (e.kind === "route") {
                              props.onNavigate(e.id);
                            } else {
                              openSubMenu(e.target);
                            }
                          }}
                        >
                          <View class="w-6 shrink-0 items-center justify-center">
                            <Icon name={entry().icon} size={21} />
                          </View>
                          <Text
                            style={{ numberOfLines: 2, textAlignVertical: "center" }}
                            class={`min-w-0 flex-1 text-(length:--type-sm) leading-snug transition-[color] duration-200 ease-out motion-reduce:transition-none group-hover:text-foreground ${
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
                            <FadeInView>
                              <Icon name="warning" size={16} tone="warning" />
                            </FadeInView>
                          </If>
                          <If when={entry().kind === "submenu"}>
                            <Icon
                              name="chevron-right"
                              size={12}
                              mono
                              tone="muted-foreground"
                              class="opacity-65 transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none group-hover:translate-x-[1px] group-hover:opacity-100"
                            />
                          </If>
                        </BaseButton>
                      );
                    }}
                  </Each>
                </Scroll>
              </MenuSlideView>
            </If>
          </View>
        </View>

        {/* Right Content Host */}
        <View testID="shell-content" class="flex-1 min-w-0 min-h-0 flex-col">
          <HolidaySeason.Provider value={holidays()}>{props.children}</HolidaySeason.Provider>
        </View>
      </View>

      {/* Bottom main-status-bar */}
      <View
        testID="shell-status-bar"
        class={`h-8 shrink-0 ${
          isAboutRoute() ? "bg-surface-2/80 border-t border-surface-3/60" : "bg-surface-2"
        } px-1.5 flex-row items-center justify-between gap-2`}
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
            onMouseEnter={() => setPillHovered(sleepPillHovered, true)}
            onMouseLeave={() => setPillHovered(sleepPillHovered, false)}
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
          <If when={holidays()}>
            <BaseButton
              testID="status-snow-toggle"
              class={`h-6 px-2 rounded-[3px] bg-surface-0 items-center justify-center hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
              accessibilityLabel={snowLabel()}
              accessibilityState={{ pressed: !appSettings().hideSnowverlay }}
              tooltip={<Tooltip placement="top" label={snowLabel()} />}
              onPress={() => updateAppSettings({ hideSnowverlay: !appSettings().hideSnowverlay })}
            >
              <Icon
                name="snowflake"
                size={15}
                mono
                tone={appSettings().hideSnowverlay ? "muted-foreground" : "foreground"}
              />
            </BaseButton>
          </If>
        </View>

        {/* Right: Mic mute, BSB fan, MQTT, Heartrate, CCT popover, Brightness popover, SteamVR, VRChat */}
        <View class="flex-row items-center gap-1.5 shrink-0">
          <If when={systemMicMuted() === true}>
            <BaseButton
              testID="status-pill-mic-muted"
              class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
              accessibilityLabel={t("comp.main-status-bar.systemMicMuted.label")}
              tooltip={
                <Tooltip
                  placement="top"
                  label={
                    isOnSystemMicRoute()
                      ? t("comp.main-status-bar.systemMicMuted.tooltip.TOGGLE_MUTE")
                      : t("comp.main-status-bar.systemMicMuted.tooltip.NAVIGATE")
                  }
                />
              }
              onMouseEnter={() => setPillHovered(micPillHovered, true)}
              onMouseLeave={() => setPillHovered(micPillHovered, false)}
              onPress={() => {
                if (isOnSystemMicRoute()) {
                  void toggleSystemMicMute();
                } else {
                  openSubMenu("HARDWARE");
                  props.onNavigate("systemMicMuteAutomations");
                }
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

          <If when={bsbConnected()}>
            <Popover
              open={bsbFanPopoverOpen()}
              onOpenChange={(event) => bsbFanPopoverOpen.set(event.open)}
              placement="top"
              align="end"
              offset={8}
              popupClass="w-72 gap-2.5 p-3"
              trigger={
                <BaseButton
                  testID="status-pill-bsb-fan"
                  class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
                  accessibilityLabel={t("comp.main-status-bar.bsbFanSpeed.tooltip")}
                  tooltip={
                    <Tooltip placement="top" label={t("comp.main-status-bar.bsbFanSpeed.tooltip")} />
                  }
                  onMouseEnter={() => setPillHovered(bsbPillHovered, true)}
                  onMouseLeave={() => setPillHovered(bsbPillHovered, false)}
                >
                  <Icon
                    name="fan"
                    size={15}
                    mono
                    tone={bsbFanSafetyActive() ? "warning" : "foreground"}
                  />
                  <If when={bsbPillHovered()}>
                    <Text class="text-xs text-foreground/50">
                      {`${t("comp.main-status-bar.bsbFanSpeed.label")}:`}
                    </Text>
                  </If>
                  <Text class="font-mono text-xs tabular-nums text-foreground">
                    {`${Math.round(bsbFanSpeed())}%`}
                  </Text>
                </BaseButton>
              }
            >
              <View testID="status-bsb-fan-popover" class="gap-2.5">
                <View class="flex-row items-center justify-between gap-2">
                  <View class="flex-row items-center gap-2">
                    <Icon name="fan" size={15} tone="primary" />
                    <Text class="text-(length:--type-sm) font-medium text-foreground">
                      {t("comp.bsb-fan-speed-control-modal.fanSpeed")}
                    </Text>
                  </View>
                  <Text class="font-mono text-(length:--type-sm) tabular-nums text-foreground">
                    {`${Math.round(bsbFanSpeed())}%`}
                  </Text>
                </View>
                <Slider
                  testID="status-bsb-fan-slider"
                  min={appSettings().bigscreenBeyondAllowUnsafeFanSpeed ? 0 : 40}
                  max={100}
                  step={1}
                  value={bsbFanSpeed()}
                  accessibilityLabel={t("comp.bsb-fan-speed-control-modal.fanSpeed")}
                  onChange={(event) => {
                    const next = Array.isArray(event.value) ? event.value[0] : event.value;
                    void setBsbFanSpeed(next);
                  }}
                />
                <If when={!isOnHmdRoute()}>
                  <View class="flex-row items-center justify-end">
                    <BaseButton
                      testID="status-bsb-automations-btn"
                      class={`h-6 px-2 rounded-sm bg-surface-2 hover:bg-surface-3 active:opacity-80 flex-row items-center gap-1.5 ${focusRing} ${controlMotion}`}
                      onPress={() => navigateFromPopover("hmdAutomations")}
                    >
                      <Icon name="automations" size={13} />
                      <Text class="text-xs text-text-2">
                        {t("comp.dashboard-navbar.hmdAutomations")}
                      </Text>
                    </BaseButton>
                  </View>
                </If>
              </View>
            </Popover>
          </If>

          <If when={mqttStatus() !== "DISABLED"}>
            <BaseButton
              testID="status-pill-mqtt"
              class={`h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
              accessibilityLabel={t("comp.main-status-bar.mqttStatus.tooltip")}
              tooltip={
                <Tooltip placement="top" label={t("comp.main-status-bar.mqttStatus.tooltip")} />
              }
              onMouseEnter={() => setPillHovered(mqttPillHovered, true)}
              onMouseLeave={() => setPillHovered(mqttPillHovered, false)}
              onPress={() => {
                openSubMenu("SETTINGS");
                props.onNavigate("settingsIntegrations");
              }}
            >
              <Image src={hassLogoMono} class="size-3.5 shrink-0 opacity-85" />
              <StatusDot status={mqttDotStatus()} size="sm" />
              <If when={mqttPillHovered()}>
                <Text class="text-xs text-foreground/50">
                  {t("comp.main-status-bar.mqttStatus.label")}
                </Text>
              </If>
            </BaseButton>
          </If>

          <If when={pulsoidConnected() && (pulsoidHeartRate() ?? 0) > 0}>
            <View
              testID="status-pill-heartrate"
              class="h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5"
              tooltip={<Tooltip placement="top" label={t("comp.main-status-bar.heartrate")} />}
              onMouseEnter={() => setPillHovered(heartPillHovered, true)}
              onMouseLeave={() => setPillHovered(heartPillHovered, false)}
            >
              <HeartbeatIcon bpm={pulsoidHeartRate() ?? 0} />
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
                  class={`relative h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
                  accessibilityLabel={t("comp.main-status-bar.cctControl.tooltip")}
                  tooltip={
                    <Tooltip placement="top" label={t("comp.main-status-bar.cctControl.tooltip")} />
                  }
                  onMouseEnter={() => setPillHovered(cctPillHovered, true)}
                  onMouseLeave={() => setPillHovered(cctPillHovered, false)}
                >
                  <If when={anyCctTransitionActive()}>
                    <BreathingPillBorder />
                  </If>
                  <View
                    accessibilityElementsHidden
                    class="size-3 rounded-full border border-surface-4 shrink-0"
                    style={{ backgroundColor: cctCssColor() }} // data-color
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
                <If when={!isOnBrightnessRoute() || activeHmdDeviceId() !== null}>
                  <View class="flex-row items-center justify-end gap-1.5">
                    <If when={activeHmdDeviceId() !== null}>
                      <BaseButton
                        testID="status-cct-hmd-settings-btn"
                        class={`size-6 rounded-sm bg-surface-2 hover:bg-surface-3 active:opacity-80 items-center justify-center ${focusRing} ${controlMotion}`}
                        accessibilityLabel={t("comp.dashboard-navbar.deviceManager")}
                        onPress={() => navigateFromPopover("deviceDetail", activeHmdDeviceId()!)}
                      >
                        <Icon name="settings" size={13} mono tone="muted-foreground" />
                      </BaseButton>
                    </If>
                    <If when={!isOnBrightnessRoute()}>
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
                    </If>
                  </View>
                </If>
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
                class={`relative h-6 px-2 rounded-[3px] bg-surface-0 flex-row items-center gap-1.5 hover:bg-surface-1 active:opacity-80 ${focusRing} ${controlMotion}`}
                accessibilityLabel={t("comp.main-status-bar.brightness.tooltip")}
                tooltip={
                  <Tooltip placement="top" label={t("comp.main-status-bar.brightness.tooltip")} />
                }
                onMouseEnter={() => setPillHovered(brightnessPillHovered, true)}
                onMouseLeave={() => setPillHovered(brightnessPillHovered, false)}
              >
                <If when={anyBrightnessTransitionActive()}>
                  <BreathingPillBorder />
                </If>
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
              <If when={!isOnBrightnessRoute() || activeHmdDeviceId() !== null}>
                <View class="flex-row items-center justify-end gap-1.5">
                  <If when={activeHmdDeviceId() !== null}>
                    <BaseButton
                      testID="status-brightness-hmd-settings-btn"
                      class={`size-6 rounded-sm bg-surface-2 hover:bg-surface-3 active:opacity-80 items-center justify-center ${focusRing} ${controlMotion}`}
                      accessibilityLabel={t("comp.dashboard-navbar.deviceManager")}
                      onPress={() => navigateFromPopover("deviceDetail", activeHmdDeviceId()!)}
                    >
                      <Icon name="settings" size={13} mono tone="muted-foreground" />
                    </BaseButton>
                  </If>
                  <If when={!isOnBrightnessRoute()}>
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
                  </If>
                </View>
              </If>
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
            onMouseEnter={() => setPillHovered(steamvrPillHovered, true)}
            onMouseLeave={() => setPillHovered(steamvrPillHovered, false)}
          >
            <If
              when={openvrStatus() === "INITIALIZING"}
              else={
                <FadeInView>
                  <Icon name="headset" size={15} />
                </FadeInView>
              }
            >
              <FadeInView>
                <Spinner size={12} />
              </FadeInView>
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
            onMouseEnter={() => setPillHovered(vrchatPillHovered, true)}
            onMouseLeave={() => setPillHovered(vrchatPillHovered, false)}
            onPress={() => {
              openSubMenu("SETTINGS");
              props.onNavigate("settingsIntegrations");
            }}
          >
            <If
              when={
                vrchatStatus() === "LOGGED_IN" &&
                vrchatUser() !== null &&
                vrchatUser()!.status !== UserStatus.Offline
              }
              else={
                <FadeInView>
                  <Icon name="vrchat" size={15} />
                </FadeInView>
              }
            >
              <FadeInView>
                <StatusDot status={vrchatDotKind()} size="sm" />
              </FadeInView>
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

      <If when={showSnow()}>
        <Snowfall />
      </If>

      {/* Global modal hosts */}
      <MessageCenterDrawer />
      <VrchatLoginModal />
      <ShutdownSequenceModal />
      <If when={!ui.vr}>
        <FirstRunOnboardingModal />
        <UpdateAvailableModal />
      </If>
      <If when={debugOpen()}>
        <DeveloperDebugModal onClose={() => debugOpen.set(false)} />
      </If>
      <ToastHost />
    </View>
  );
}
