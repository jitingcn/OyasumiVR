//! Unified in-process VR overlay runtime orchestrating Dashboard, Tooltip, Notification,
//! Mic Mute Indicator, Splash, and Windows SteamVR Dashboard desktop mirror overlays.
//!
//! Driven exclusively by in-process `watch::Receiver<OverlayAppState>` and
//! `mpsc::Receiver<OverlayCommand>` channels with zero gRPC, zero `.unwrap()` on runtime paths,
//! and recoverable OpenVR / capture error handling.

use std::ffi::CStr;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::sync::{mpsc, oneshot, watch};

use crate::OverlayAppState;
use crate::desktop_mirror::DesktopMirror;
use crate::math::{
    HmdMatrix34, Mat4, dashboard_target_transform, lerp_rigid, splash_target_transform,
    tooltip_transform, tooltip_width_meters,
};
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
use crate::mic_mute::{
    MIC_MUTE_INITIAL_WIDTH, MIC_MUTE_OVERLAY_KEY, MIC_MUTE_OVERLAY_NAME, MicIcon,
};
use crate::mic_mute::MicMuteIndicatorState;
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
use crate::notifications::{
    NOTIFICATION_OVERLAY_KEY, NOTIFICATION_OVERLAY_NAME, NOTIFICATION_SORT_ORDER,
    NOTIFICATION_WIDTH_METERS,
};
use crate::notifications::{NotificationItem, NotificationOverlayController};

pub const DASHBOARD_OVERLAY_KEY: &CStr = c"co.raphii.oyasumivr:DashboardOverlay";
pub const DASHBOARD_OVERLAY_NAME: &CStr = c"OyasumiVR Dashboard Overlay";
pub const DASHBOARD_WIDTH_METERS: f32 = 0.45;
pub const DASHBOARD_PIXELS: [u32; 2] = [1024, 1024];

pub const TOOLTIP_OVERLAY_KEY: &CStr = c"co.raphii.oyasumivr:TooltipOverlay";
pub const TOOLTIP_OVERLAY_NAME: &CStr = c"OyasumiVR Tooltip Overlay";
pub const TOOLTIP_BASE_WIDTH_METERS: f32 = 0.35;
pub const TOOLTIP_SORT_ORDER: u32 = 150;
pub const TOOLTIP_PIXELS: [u32; 2] = [512, 512];

pub const SPLASH_OVERLAY_KEY: &CStr = c"co.raphii.oyasumivr:SplashOverlay";
pub const SPLASH_OVERLAY_NAME: &CStr = c"OyasumiVR Splash Overlay";
pub const SPLASH_WIDTH_METERS: f32 = 0.35;
pub const SPLASH_SORT_ORDER: u32 = 150;
pub const SPLASH_LERP_ALPHA: f32 = 0.02;
pub const SPLASH_PIXELS: [u32; 2] = [1024, 1024];

pub const DESKTOP_DASHBOARD_KEY: &CStr = c"co.raphii.oyasumivr:DesktopDashboard";
pub const DESKTOP_DASHBOARD_NAME: &CStr = c"OyasumiVR";
pub const DESKTOP_DASHBOARD_WIDTH_METERS: f32 = 2.8;

pub const POINTER_LEFT_KEY: &CStr = c"co.raphii.oyasumivr:PointerLeft";
pub const POINTER_LEFT_NAME: &CStr = c"OyasumiVR Left Pointer";
pub const POINTER_RIGHT_KEY: &CStr = c"co.raphii.oyasumivr:PointerRight";
pub const POINTER_RIGHT_NAME: &CStr = c"OyasumiVR Right Pointer";
pub const POINTER_WIDTH_METERS: f32 = 0.02;
pub const POINTER_SORT_ORDER: u32 = 150;

/// Hand role used when opening or toggling the floating dashboard overlay.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ControllerRole {
    Left,
    Right,
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
impl From<ControllerRole> for openvr_overlay::ControllerRole {
    fn from(role: ControllerRole) -> Self {
        match role {
            ControllerRole::Left => Self::Left,
            ControllerRole::Right => Self::Right,
        }
    }
}

/// Commands pushed in-process from OyasumiVR core/UI into [`OverlayRuntime`].
#[derive(Debug)]
pub enum OverlayCommand {
    OpenDashboard {
        role: ControllerRole,
    },
    CloseDashboard,
    ToggleDashboard {
        role: ControllerRole,
    },
    ShowTooltip {
        text: Option<String>,
    },
    AddNotification {
        message: String,
        duration: Option<Duration>,
        reply: Option<oneshot::Sender<String>>,
    },
    ClearNotification {
        id: String,
    },
    SetMicrophoneActive(bool),
    IndicatePresence {
        device_ids: Vec<u32>,
    },
    ShowSplash,
    SetEnabled(bool),
    SetDesktopMirrorEnabled(bool),
    SetDesktopMirrorTargetPid(Option<u32>),
    Shutdown,
}

/// Create a bounded in-process command channel for [`OverlayRuntime`].
pub fn command_channel(
    capacity: usize,
) -> (mpsc::Sender<OverlayCommand>, mpsc::Receiver<OverlayCommand>) {
    mpsc::channel(capacity.max(1))
}

/// Runtime configuration for [`OverlayRuntime`].
#[derive(Clone, Debug)]
pub struct OverlayRuntimeConfig {
    pub enabled: bool,
    pub desktop_mirror_enabled: bool,
    pub desktop_mirror_pid: Option<u32>,
    pub dashboard_icon: Option<PathBuf>,
    pub attach_existing_openvr: bool,
    pub allow_standalone_openvr: bool,
    pub show_startup_splash: bool,
    pub splash_delay: Duration,
    pub splash_duration: Duration,
    pub dashboard_close_delay: Duration,
    pub tooltip_hide_delay: Duration,
    pub retry_interval: Duration,
    pub active_tick_interval: Duration,
    pub idle_tick_interval: Duration,
}

impl Default for OverlayRuntimeConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            desktop_mirror_enabled: true,
            desktop_mirror_pid: None,
            dashboard_icon: None,
            attach_existing_openvr: true,
            allow_standalone_openvr: false,
            show_startup_splash: true,
            splash_delay: Duration::from_secs(1),
            splash_duration: Duration::from_secs(10),
            dashboard_close_delay: Duration::from_secs(1),
            tooltip_hide_delay: Duration::from_secs(1),
            retry_interval: Duration::from_secs(5),
            active_tick_interval: Duration::from_millis(11),
            idle_tick_interval: Duration::from_millis(100),
        }
    }
}

/// Phase of the floating dashboard overlay matching `DashboardOverlay.cs`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum DashboardPhase {
    Closed,
    Open {
        transform: HmdMatrix34,
    },
    Closing {
        transform: HmdMatrix34,
        close_at: Instant,
    },
}

/// Pure state controller for `DashboardOverlay`.
#[derive(Clone, Debug)]
pub struct DashboardOverlayState {
    phase: DashboardPhase,
    close_delay: Duration,
}

impl Default for DashboardOverlayState {
    fn default() -> Self {
        Self::new(Duration::from_secs(1))
    }
}

impl DashboardOverlayState {
    pub fn new(close_delay: Duration) -> Self {
        Self {
            phase: DashboardPhase::Closed,
            close_delay,
        }
    }

    pub fn phase(&self) -> DashboardPhase {
        self.phase
    }

    pub fn is_open(&self) -> bool {
        matches!(self.phase, DashboardPhase::Open { .. })
    }

    pub fn is_closing(&self) -> bool {
        matches!(self.phase, DashboardPhase::Closing { .. })
    }

    pub fn is_visible(&self) -> bool {
        !matches!(self.phase, DashboardPhase::Closed)
    }

    pub fn transform(&self) -> Option<HmdMatrix34> {
        match self.phase {
            DashboardPhase::Closed => None,
            DashboardPhase::Open { transform } | DashboardPhase::Closing { transform, .. } => {
                Some(transform)
            }
        }
    }

    /// Open at the computed head/hand target transform. Returns `None` if no valid head pose exists.
    pub fn open(
        &mut self,
        head: Option<&HmdMatrix34>,
        hand: Option<&HmdMatrix34>,
    ) -> Option<HmdMatrix34> {
        let head = head?;
        let transform = dashboard_target_transform(head, hand);
        self.phase = DashboardPhase::Open { transform };
        Some(transform)
    }

    /// Begin the 1-second close animation. Returns `true` if a transition into `Closing` occurred.
    pub fn close(&mut self, now: Instant) -> bool {
        match self.phase {
            DashboardPhase::Open { transform } => {
                self.phase = DashboardPhase::Closing {
                    transform,
                    close_at: now + self.close_delay,
                };
                true
            }
            DashboardPhase::Closed | DashboardPhase::Closing { .. } => false,
        }
    }

    /// Toggle matching `OvrManager.cs::ToggleDashboard` (re-opens when closed or closing).
    pub fn toggle(
        &mut self,
        head: Option<&HmdMatrix34>,
        hand: Option<&HmdMatrix34>,
        now: Instant,
    ) -> bool {
        if self.is_open() {
            self.close(now)
        } else {
            self.open(head, hand).is_some()
        }
    }

    /// Force immediate closure (e.g. on OpenVR disconnect or runtime disable).
    pub fn force_close(&mut self) {
        self.phase = DashboardPhase::Closed;
    }

    /// Advance closing timer. Returns `true` when the overlay finishes closing and should hide.
    pub fn tick(&mut self, now: Instant) -> bool {
        if let DashboardPhase::Closing { close_at, .. } = self.phase
            && now >= close_at
        {
            self.phase = DashboardPhase::Closed;
            return true;
        }
        false
    }
}

/// Output from ticking [`TooltipOverlayState`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TooltipFrameUpdate {
    pub visibility_changed: Option<bool>,
    pub text_changed: bool,
    pub transform: Option<HmdMatrix34>,
    pub width_meters: Option<f32>,
}

/// Pure state controller matching `TooltipOverlay.cs`.
#[derive(Clone, Debug)]
pub struct TooltipOverlayState {
    text: Option<String>,
    shown: bool,
    hide_at: Option<Instant>,
    hide_delay: Duration,
    target_transform: Option<HmdMatrix34>,
    dirty: bool,
    pending_visibility: Option<bool>,
}

impl Default for TooltipOverlayState {
    fn default() -> Self {
        Self::new(Duration::from_secs(1))
    }
}

impl TooltipOverlayState {
    pub fn new(hide_delay: Duration) -> Self {
        Self {
            text: None,
            shown: false,
            hide_at: None,
            hide_delay,
            target_transform: None,
            dirty: false,
            pending_visibility: None,
        }
    }

    pub fn text(&self) -> Option<&str> {
        self.text.as_deref()
    }

    pub fn is_shown(&self) -> bool {
        self.shown
    }

    pub fn set_hit_transform(&mut self, hit_transform: &HmdMatrix34) {
        self.target_transform = Some(tooltip_transform(hit_transform));
    }

    pub fn set_text(&mut self, text: Option<String>, now: Instant) {
        if self.text != text {
            self.text = text.clone();
            self.dirty = true;
        }
        if text.is_some() {
            self.hide_at = None;
            if !self.shown {
                self.shown = true;
                self.pending_visibility = Some(true);
            }
        } else if self.shown && self.hide_at.is_none() {
            self.hide_at = Some(now + self.hide_delay);
        }
    }

    pub fn force_hide(&mut self) {
        self.text = None;
        self.hide_at = None;
        self.target_transform = None;
        if self.shown {
            self.shown = false;
            self.pending_visibility = Some(false);
        }
        self.dirty = true;
    }

    pub fn tick(&mut self, head: Option<&HmdMatrix34>, now: Instant) -> TooltipFrameUpdate {
        let mut visibility_changed = self.pending_visibility.take();
        if let Some(hide_at) = self.hide_at
            && now >= hide_at
        {
            self.hide_at = None;
            self.shown = false;
            visibility_changed = Some(false);
        }
        let text_changed = std::mem::take(&mut self.dirty);
        let (transform, width_meters) = if self.shown {
            match (head, self.target_transform.as_ref()) {
                (Some(head_pose), Some(target)) => {
                    let width = tooltip_width_meters(head_pose, target).max(0.01);
                    (Some(*target), Some(width))
                }
                _ => (None, None),
            }
        } else {
            (None, None)
        };
        TooltipFrameUpdate {
            visibility_changed,
            text_changed,
            transform,
            width_meters,
        }
    }
}

/// Output from ticking [`SplashOverlayState`].
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SplashFrameUpdate {
    pub visibility_changed: Option<bool>,
    pub transform: Option<HmdMatrix34>,
}

/// Pure state controller matching `SplashOverlay.cs`.
#[derive(Clone, Debug)]
pub struct SplashOverlayState {
    scheduled_at: Option<Instant>,
    expires_at: Option<Instant>,
    duration: Duration,
    current_transform: Option<Mat4>,
    updated_once: bool,
}

impl Default for SplashOverlayState {
    fn default() -> Self {
        Self::new(Duration::from_secs(10))
    }
}

impl SplashOverlayState {
    pub fn new(duration: Duration) -> Self {
        Self {
            scheduled_at: None,
            expires_at: None,
            duration,
            current_transform: None,
            updated_once: false,
        }
    }

    pub fn is_active(&self) -> bool {
        self.expires_at.is_some()
    }

    pub fn schedule(&mut self, at: Instant) {
        self.scheduled_at = Some(at);
    }

    pub fn show_now(&mut self, now: Instant) {
        self.scheduled_at = None;
        self.expires_at = Some(now + self.duration);
        self.current_transform = None;
        self.updated_once = false;
    }

    pub fn reset(&mut self) {
        self.scheduled_at = None;
        self.expires_at = None;
        self.current_transform = None;
        self.updated_once = false;
    }

    pub fn tick(
        &mut self,
        head: Option<&HmdMatrix34>,
        live_transform: Option<&HmdMatrix34>,
        now: Instant,
    ) -> SplashFrameUpdate {
        let mut visibility_changed = None;
        if let Some(at) = self.scheduled_at
            && now >= at
        {
            self.show_now(now);
            visibility_changed = Some(true);
        }
        if let Some(expires_at) = self.expires_at {
            if now >= expires_at {
                self.reset();
                return SplashFrameUpdate {
                    visibility_changed: Some(false),
                    transform: None,
                };
            }
            let transform = head.map(|head_pose| {
                let target = Mat4::from_hmd_matrix34(&splash_target_transform(head_pose));
                let next = if self.updated_once {
                    let current = live_transform
                        .map(Mat4::from_hmd_matrix34)
                        .or(self.current_transform)
                        .unwrap_or(target);
                    lerp_rigid(current, target, SPLASH_LERP_ALPHA)
                } else {
                    target
                };
                self.current_transform = Some(next);
                self.updated_once = true;
                next.to_hmd_matrix34()
            });
            return SplashFrameUpdate {
                visibility_changed,
                transform,
            };
        }
        SplashFrameUpdate::default()
    }
}

/// Diagnostic snapshot of [`OverlayRuntime`] state for tests and telemetry.
#[derive(Clone, Debug, PartialEq)]
pub struct OverlayRuntimeSnapshot {
    pub enabled: bool,
    pub openvr_connected: bool,
    pub desktop_mirror_active: bool,
    pub dashboard_open: bool,
    pub dashboard_closing: bool,
    pub tooltip_shown: bool,
    pub tooltip_text: Option<String>,
    pub splash_active: bool,
    pub active_notifications: Vec<NotificationItem>,
    pub mic_indicator_enabled: bool,
    pub mic_muted: bool,
    pub mic_active: bool,
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
mod surfaces {
    use nsh_core::prelude::*;
    use nsh_overlay::{
        Surface,
        engine::{ColorScheme, EngineConfig, HostChannel, Root},
    };
    use serde::{Deserialize, Serialize};

    use crate::OverlayAppState;
    use crate::image_loader;
    use crate::notifications::NotificationItem;

    #[derive(Clone, Debug, Default, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub(super) struct TooltipPayload {
        pub text: Option<String>,
    }

    #[derive(Clone, Debug, Default, Serialize, Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub(super) struct NotificationsPayload {
        pub items: Vec<NotificationItem>,
    }

    #[component]
    pub(super) fn DashboardRoot() -> impl IntoElement {
        let state = signal(OverlayAppState::default());
        on_host_event("state", move |json| {
            if let Ok(next) = serde_json::from_value::<OverlayAppState>(json.clone()) {
                state.set(next);
            }
        });
        view()
            .flex_1()
            .bg(rgb(0x11131a))
            .p(px(24.0))
            .gap(px(12.0))
            .child(text("OyasumiVR").text_color(rgb(0xf8fafc)))
            .child(
                text(move || {
                    let s = state.get();
                    if s.sleep_mode {
                        "Sleep Mode: Active".to_owned()
                    } else {
                        "Sleep Mode: Inactive".to_owned()
                    }
                })
                .text_color(rgb(0x94a3b8)),
            )
            .child(
                text(move || {
                    let s = state.get();
                    format!("Brightness: {:.0}%", s.brightness.brightness)
                })
                .text_color(rgb(0xe2e8f0)),
            )
    }

    #[component]
    pub(super) fn TooltipRoot() -> impl IntoElement {
        let label = signal(String::new());
        on_host_event("tooltip", move |json| {
            if let Ok(payload) = serde_json::from_value::<TooltipPayload>(json.clone()) {
                label.set(payload.text.unwrap_or_default());
            }
        });
        view()
            .flex_1()
            .items_center()
            .justify_center()
            .child(
                view()
                    .bg(rgba(0x0f172ae6))
                    .p(px(12.0))
                    .child(text(move || label.get()).text_color(rgb(0xf8fafc))),
            )
    }

    #[component]
    pub(super) fn NotificationRoot() -> impl IntoElement {
        let items = signal(Vec::<NotificationItem>::new());
        on_host_event("notifications", move |json| {
            if let Ok(payload) = serde_json::from_value::<NotificationsPayload>(json.clone()) {
                items.set(payload.items);
            }
        });
        view()
            .flex_1()
            .justify_end()
            .p(px(24.0))
            .gap(px(8.0))
            .child(text(move || {
                items
                    .get()
                    .into_iter()
                    .map(|n| n.message)
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .text_color(rgb(0xf8fafc)))
    }

    #[component]
    pub(super) fn SplashRoot() -> impl IntoElement {
        view()
            .flex_1()
            .items_center()
            .justify_center()
            .bg(rgba(0x0f172ad9))
            .p(px(24.0))
            .child(text("OyasumiVR").text_color(rgb(0xf8fafc)))
    }

    pub(super) struct PanelSurface {
        pub surface: Surface,
        pub host: HostChannel,
        pub pixels: [u32; 2],
    }

    impl PanelSurface {
        pub(super) fn new<C: Component>(pixels: [u32; 2]) -> Result<Self, String>
        where
            C::Props: Default,
        {
            let host = HostChannel::new();
            let mut config = EngineConfig::new(Root::of::<C>());
            config.environment.pixel_ratio = 2.0;
            config.environment.color_scheme = ColorScheme::Dark;
            config.host = host.clone();
            let mut surface = Surface::new(config, pixels)?;
            surface.set_image_loader(image_loader::load_image);
            Ok(Self {
                surface,
                host,
                pixels,
            })
        }

        pub(super) fn send_json<T: Serialize>(&self, event: &str, payload: &T) {
            match serde_json::to_value(payload) {
                Ok(val) => {
                    if let Err(err) = self.host.send(event, val) {
                        log::warn!("failed to deliver overlay host event {event}: {err}");
                    }
                }
                Err(err) => {
                    log::warn!("failed to serialize overlay host event {event}: {err}");
                }
            }
        }
    }
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
struct LiveOpenVrSession {
    host: openvr_overlay::MultiOverlayHost,
    dashboard: Option<openvr_overlay::OverlaySurfaceHandle>,
    tooltip: Option<openvr_overlay::OverlaySurfaceHandle>,
    notifications: Option<openvr_overlay::OverlaySurfaceHandle>,
    mic_mute: Option<openvr_overlay::OverlaySurfaceHandle>,
    splash: Option<openvr_overlay::OverlaySurfaceHandle>,
    desktop_tab: Option<(
        openvr_overlay::OverlaySurfaceHandle,
        openvr_overlay::OverlaySurfaceHandle,
    )>,
    dashboard_surface: Option<surfaces::PanelSurface>,
    tooltip_surface: Option<surfaces::PanelSurface>,
    notification_surface: Option<surfaces::PanelSurface>,
    splash_surface: Option<surfaces::PanelSurface>,
    mic_muted_rgba: Option<(Vec<u8>, u32, u32)>,
    mic_unmuted_rgba: Option<(Vec<u8>, u32, u32)>,
    #[cfg(windows)]
    uploader_1024: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_512: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_desktop: Option<openvr_overlay::D3d11Uploader>,
    desktop_scale: [f32; 2],
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
impl LiveOpenVrSession {
    fn connect(config: &OverlayRuntimeConfig) -> Result<Self, String> {
        let host = if config.attach_existing_openvr {
            match openvr_overlay::MultiOverlayHost::attach() {
                Ok(host) => host,
                Err(attach_err) if config.allow_standalone_openvr => {
                    openvr_overlay::MultiOverlayHost::connect()
                        .map_err(|conn_err| format!("{attach_err}; {conn_err}"))?
                }
                Err(attach_err) => return Err(attach_err),
            }
        } else {
            openvr_overlay::MultiOverlayHost::connect()?
        };

        let dashboard = host
            .find_or_create_overlay(DASHBOARD_OVERLAY_KEY, DASHBOARD_OVERLAY_NAME)
            .and_then(|h| {
                h.set_width(DASHBOARD_WIDTH_METERS)?;
                h.set_premultiplied(true)?;
                Ok(h)
            })
            .map_err(|e| log::warn!("create dashboard overlay handle failed: {e}"))
            .ok();

        let tooltip = host
            .find_or_create_overlay(TOOLTIP_OVERLAY_KEY, TOOLTIP_OVERLAY_NAME)
            .and_then(|h| {
                h.set_width(TOOLTIP_BASE_WIDTH_METERS)?;
                h.set_sort_order(TOOLTIP_SORT_ORDER)?;
                h.set_premultiplied(true)?;
                Ok(h)
            })
            .map_err(|e| log::warn!("create tooltip overlay handle failed: {e}"))
            .ok();

        let notifications = host
            .find_or_create_overlay(NOTIFICATION_OVERLAY_KEY, NOTIFICATION_OVERLAY_NAME)
            .and_then(|mut h| {
                h.set_width(NOTIFICATION_WIDTH_METERS)?;
                h.set_sort_order(NOTIFICATION_SORT_ORDER)?;
                h.set_premultiplied(true)?;
                h.show()?;
                Ok(h)
            })
            .map_err(|e| log::warn!("create notification overlay handle failed: {e}"))
            .ok();

        let mic_mute = host
            .find_or_create_overlay(MIC_MUTE_OVERLAY_KEY, MIC_MUTE_OVERLAY_NAME)
            .and_then(|h| {
                h.set_alpha(0.0)?;
                h.set_width(MIC_MUTE_INITIAL_WIDTH)?;
                h.set_premultiplied(true)?;
                h.set_transform_tracked_device_relative(
                    0,
                    &MicMuteIndicatorState::head_relative_transform(),
                )?;
                Ok(h)
            })
            .map_err(|e| log::warn!("create mic mute overlay handle failed: {e}"))
            .ok();

        let splash = host
            .find_or_create_overlay(SPLASH_OVERLAY_KEY, SPLASH_OVERLAY_NAME)
            .and_then(|h| {
                h.set_width(SPLASH_WIDTH_METERS)?;
                h.set_sort_order(SPLASH_SORT_ORDER)?;
                h.set_premultiplied(true)?;
                Ok(h)
            })
            .map_err(|e| log::warn!("create splash overlay handle failed: {e}"))
            .ok();

        let desktop_tab = if config.desktop_mirror_enabled {
            host.create_dashboard_overlay(
                DESKTOP_DASHBOARD_KEY,
                DESKTOP_DASHBOARD_NAME,
                config.dashboard_icon.as_deref(),
            )
            .and_then(|(main, thumb)| {
                main.set_width(DESKTOP_DASHBOARD_WIDTH_METERS)?;
                main.set_premultiplied(true)?;
                Ok((main, thumb))
            })
            .map_err(|e| log::warn!("create SteamVR dashboard tab failed: {e}"))
            .ok()
        } else {
            None
        };

        let dashboard_surface = surfaces::PanelSurface::new::<surfaces::DashboardRoot>(DASHBOARD_PIXELS)
            .map_err(|e| log::warn!("init dashboard NSH surface failed: {e}"))
            .ok();
        let tooltip_surface = surfaces::PanelSurface::new::<surfaces::TooltipRoot>(TOOLTIP_PIXELS)
            .map_err(|e| log::warn!("init tooltip NSH surface failed: {e}"))
            .ok();
        let notification_surface =
            surfaces::PanelSurface::new::<surfaces::NotificationRoot>(DASHBOARD_PIXELS)
                .map_err(|e| log::warn!("init notification NSH surface failed: {e}"))
                .ok();
        let splash_surface = surfaces::PanelSurface::new::<surfaces::SplashRoot>(SPLASH_PIXELS)
            .map_err(|e| log::warn!("init splash NSH surface failed: {e}"))
            .ok();

        let mic_muted_rgba = MicIcon::Muted
            .decode_pixmap()
            .map(|p| {
                let (w, h) = (p.width(), p.height());
                (p.take(), w, h)
            })
            .map_err(|e| log::warn!("decode mic_mute.png failed: {e}"))
            .ok();
        let mic_unmuted_rgba = MicIcon::Unmuted
            .decode_pixmap()
            .map(|p| {
                let (w, h) = (p.width(), p.height());
                (p.take(), w, h)
            })
            .map_err(|e| log::warn!("decode mic_unmute.png failed: {e}"))
            .ok();

        Ok(Self {
            host,
            dashboard,
            tooltip,
            notifications,
            mic_mute,
            splash,
            desktop_tab,
            dashboard_surface,
            tooltip_surface,
            notification_surface,
            splash_surface,
            mic_muted_rgba,
            mic_unmuted_rgba,
            #[cfg(windows)]
            uploader_1024: None,
            #[cfg(windows)]
            uploader_512: None,
            #[cfg(windows)]
            uploader_desktop: None,
            desktop_scale: [1280.0, 720.0],
        })
    }

    fn upload_rgba(
        #[cfg(windows)] host: &openvr_overlay::MultiOverlayHost,
        #[cfg(windows)] uploader: &mut Option<openvr_overlay::D3d11Uploader>,
        handle: &mut openvr_overlay::OverlaySurfaceHandle,
        rgba: &[u8],
        pixels: [u32; 2],
    ) -> Result<(), String> {
        #[cfg(windows)]
        {
            let up = match uploader {
                Some(existing) => {
                    existing.resize(pixels)?;
                    existing
                }
                None => {
                    let adapter = host.adapter_index()?;
                    let created = openvr_overlay::D3d11Uploader::for_adapter(adapter, pixels)?;
                    uploader.insert(created)
                }
            };
            let tex = up.upload_rgba_single(rgba, handle.submitted_texture())?;
            handle.set_texture(tex)
        }
        #[cfg(not(windows))]
        {
            handle.set_raw(rgba, pixels[0], pixels[1], 4)
        }
    }
}

/// Unified VR overlay runtime managing all in-process overlays and desktop mirroring.
pub struct OverlayRuntime {
    config: OverlayRuntimeConfig,
    state_rx: watch::Receiver<OverlayAppState>,
    cmd_rx: mpsc::Receiver<OverlayCommand>,
    latest_state: OverlayAppState,
    state_dirty: bool,
    enabled: bool,
    shutdown: bool,
    next_openvr_attempt: Option<Instant>,
    dashboard: DashboardOverlayState,
    tooltip: TooltipOverlayState,
    notifications: NotificationOverlayController,
    mic_mute: MicMuteIndicatorState,
    splash: SplashOverlayState,
    desktop_mirror: Option<DesktopMirror>,
    next_mirror_attempt: Option<Instant>,
    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    openvr: Option<LiveOpenVrSession>,
    /// Optional simulated poses injected by tests when no live OpenVR runtime is present.
    simulated_head_pose: Option<HmdMatrix34>,
    simulated_hand_poses: [Option<HmdMatrix34>; 2],
}

impl OverlayRuntime {
    pub fn new(
        config: OverlayRuntimeConfig,
        state_rx: watch::Receiver<OverlayAppState>,
        cmd_rx: mpsc::Receiver<OverlayCommand>,
    ) -> Self {
        let latest_state = state_rx.borrow().clone();
        let enabled = config.enabled;
        let dashboard = DashboardOverlayState::new(config.dashboard_close_delay);
        let tooltip = TooltipOverlayState::new(config.tooltip_hide_delay);
        let splash = SplashOverlayState::new(config.splash_duration);
        Self {
            config,
            state_rx,
            cmd_rx,
            latest_state,
            state_dirty: true,
            enabled,
            shutdown: false,
            next_openvr_attempt: None,
            dashboard,
            tooltip,
            notifications: NotificationOverlayController::new(),
            mic_mute: MicMuteIndicatorState::new(),
            splash,
            desktop_mirror: None,
            next_mirror_attempt: None,
            #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
            openvr: None,
            simulated_head_pose: None,
            simulated_hand_poses: [None, None],
        }
    }

    /// Inject deterministic head/controller poses for offline testing without SteamVR.
    pub fn set_simulated_poses(
        &mut self,
        head: Option<HmdMatrix34>,
        left_hand: Option<HmdMatrix34>,
        right_hand: Option<HmdMatrix34>,
    ) {
        self.simulated_head_pose = head;
        self.simulated_hand_poses = [left_hand, right_hand];
    }

    pub fn is_shutdown(&self) -> bool {
        self.shutdown
    }

    pub fn snapshot(&self) -> OverlayRuntimeSnapshot {
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        let openvr_connected = self.openvr.is_some();
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let openvr_connected = false;
        OverlayRuntimeSnapshot {
            enabled: self.enabled,
            openvr_connected,
            desktop_mirror_active: self.desktop_mirror.is_some(),
            dashboard_open: self.dashboard.is_open(),
            dashboard_closing: self.dashboard.is_closing(),
            tooltip_shown: self.tooltip.is_shown(),
            tooltip_text: self.tooltip.text().map(str::to_owned),
            splash_active: self.splash.is_active(),
            active_notifications: self.notifications.queue().active(),
            mic_indicator_enabled: self.mic_mute.is_enabled(),
            mic_muted: self.mic_mute.is_muted(),
            mic_active: self.mic_mute.is_mic_active(),
        }
    }

    fn current_head_pose(&self) -> Option<HmdMatrix34> {
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &self.openvr
            && let Some(pose) = session.host.head_pose()
        {
            return Some(pose);
        }
        self.simulated_head_pose
    }

    fn current_controller_pose(&self, role: ControllerRole) -> Option<HmdMatrix34> {
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &self.openvr
            && let Some(pose) = session.host.controller_pose(role.into())
        {
            return Some(pose);
        }
        match role {
            ControllerRole::Left => self.simulated_hand_poses[0],
            ControllerRole::Right => self.simulated_hand_poses[1],
        }
    }

    fn drop_openvr(&mut self, retry_after: Option<Instant>) {
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        {
            self.openvr = None;
        }
        self.desktop_mirror = None;
        self.dashboard.force_close();
        self.tooltip.force_hide();
        self.notifications.reset_pose();
        self.mic_mute.reset_uploaded_state();
        self.splash.reset();
        self.next_openvr_attempt = retry_after;
    }

    fn drain_commands(&mut self, now: Instant) {
        while let Ok(cmd) = self.cmd_rx.try_recv() {
            match cmd {
                OverlayCommand::OpenDashboard { role } => {
                    let head = self.current_head_pose();
                    let hand = self.current_controller_pose(role);
                    self.tooltip.force_hide();
                    if let Some(transform) = self.dashboard.open(head.as_ref(), hand.as_ref()) {
                        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
                        if let Some(session) = &mut self.openvr
                            && let Some(handle) = &mut session.dashboard
                        {
                            if let Err(err) = handle.set_transform_absolute(
                                openvr_overlay::TRACKING_UNIVERSE_STANDING,
                                &transform,
                            ) {
                                log::warn!("set dashboard transform failed: {err}");
                            }
                            if let Err(err) = handle.show() {
                                log::warn!("show dashboard overlay failed: {err}");
                            }
                        }
                        let _ = transform;
                    }
                }
                OverlayCommand::CloseDashboard => {
                    if self.dashboard.close(now) {
                        self.tooltip.set_text(None, now);
                    }
                }
                OverlayCommand::ToggleDashboard { role } => {
                    let head = self.current_head_pose();
                    let hand = self.current_controller_pose(role);
                    let was_open = self.dashboard.is_open();
                    if self.dashboard.toggle(head.as_ref(), hand.as_ref(), now) {
                        if was_open {
                            self.tooltip.set_text(None, now);
                        } else if let Some(transform) = self.dashboard.transform() {
                            #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
                            if let Some(session) = &mut self.openvr
                                && let Some(handle) = &mut session.dashboard
                            {
                                let _ = handle.set_transform_absolute(
                                    openvr_overlay::TRACKING_UNIVERSE_STANDING,
                                    &transform,
                                );
                                let _ = handle.show();
                            }
                            let _ = transform;
                        }
                    }
                }
                OverlayCommand::ShowTooltip { text } => {
                    self.tooltip.set_text(text, now);
                }
                OverlayCommand::AddNotification {
                    message,
                    duration,
                    reply,
                } => {
                    let id = self.notifications.add_notification(message, duration, now);
                    if let Some(tx) = reply {
                        let _ = tx.send(id);
                    }
                }
                OverlayCommand::ClearNotification { id } => {
                    self.notifications.clear_notification(&id, now);
                }
                OverlayCommand::SetMicrophoneActive(active) => {
                    self.mic_mute.set_microphone_active(active, now);
                }
                OverlayCommand::IndicatePresence { device_ids } => {
                    self.mic_mute.update_presence_devices(&device_ids, now);
                }
                OverlayCommand::ShowSplash => {
                    self.splash.show_now(now);
                    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
                    if let Some(session) = &mut self.openvr
                        && let Some(handle) = &mut session.splash
                    {
                        let _ = handle.show();
                    }
                }
                OverlayCommand::SetEnabled(enabled) => {
                    self.enabled = enabled;
                    if !enabled {
                        self.drop_openvr(None);
                    } else {
                        self.next_openvr_attempt = None;
                    }
                }
                OverlayCommand::SetDesktopMirrorEnabled(enabled) => {
                    self.config.desktop_mirror_enabled = enabled;
                    if !enabled {
                        self.desktop_mirror = None;
                    }
                }
                OverlayCommand::SetDesktopMirrorTargetPid(pid) => {
                    self.config.desktop_mirror_pid = pid;
                    self.desktop_mirror = None;
                    self.next_mirror_attempt = None;
                }
                OverlayCommand::Shutdown => {
                    self.shutdown = true;
                    self.drop_openvr(None);
                    break;
                }
            }
        }
    }

    fn sync_app_state(&mut self, now: Instant) {
        if self.state_rx.has_changed().unwrap_or(false) {
            self.latest_state = self.state_rx.borrow_and_update().clone();
            self.state_dirty = true;
        }
        if self.state_dirty {
            let vis = self.mic_mute.apply_app_state(&self.latest_state, now);
            #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
            if let Some(session) = &mut self.openvr {
                if let Some(surface) = &session.dashboard_surface {
                    surface.send_json("state", &self.latest_state);
                }
                if let Some(show) = vis
                    && let Some(handle) = &mut session.mic_mute
                {
                    let res = if show { handle.show() } else { handle.hide() };
                    if let Err(err) = res {
                        log::warn!("mic mute overlay visibility update failed: {err}");
                    }
                }
            }
            let _ = vis;
            self.state_dirty = false;
        }
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    fn ensure_openvr_connected(&mut self, now: Instant) {
        if !self.enabled || self.openvr.is_some() {
            return;
        }
        if self.next_openvr_attempt.is_some_and(|at| now < at) {
            return;
        }
        match LiveOpenVrSession::connect(&self.config) {
            Ok(mut session) => {
                log::info!("OpenVR overlay session active");
                self.mic_mute.reset_uploaded_state();
                if let Some(surface) = &session.dashboard_surface {
                    surface.send_json("state", &self.latest_state);
                }
                if self.mic_mute.is_enabled()
                    && let Some(handle) = &mut session.mic_mute
                {
                    let _ = handle.show();
                }
                if self.config.show_startup_splash {
                    self.splash.schedule(now + self.config.splash_delay);
                }
                self.openvr = Some(session);
                self.next_openvr_attempt = None;
            }
            Err(err) => {
                log::debug!("OpenVR overlay session unavailable (retrying): {err}");
                self.next_openvr_attempt = Some(now + self.config.retry_interval);
            }
        }
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    fn tick_desktop_mirror(&mut self, now: Instant) {
        if !self.config.desktop_mirror_enabled {
            return;
        }
        let Some(session) = &mut self.openvr else {
            return;
        };
        let Some((tab_main, _)) = &mut session.desktop_tab else {
            return;
        };
        let open = session.host.is_dashboard_visible() && tab_main.is_active_dashboard();
        let (ray, scroll) = tab_main.poll_dashboard_input(open, session.desktop_scale);
        if !open {
            if let Some(mirror) = &mut self.desktop_mirror {
                let _ = mirror.pointer(None, false, 0.0);
            }
            return;
        }
        if self.desktop_mirror.is_none() && self.next_mirror_attempt.is_none_or(|at| now >= at) {
            let opened = match self.config.desktop_mirror_pid {
                Some(pid) => DesktopMirror::open_pid(pid),
                None => DesktopMirror::open_current_process(),
            };
            match opened {
                Ok(mirror) => self.desktop_mirror = Some(mirror),
                Err(err) => {
                    log::debug!("desktop mirror window unavailable: {err}");
                    self.next_mirror_attempt = Some(now + Duration::from_secs(1));
                }
            }
        }
        let Some(mirror) = &mut self.desktop_mirror else {
            return;
        };
        if let Err(err) = mirror.pointer(
            ray.and_then(|r| r.point),
            ray.is_some_and(|r| r.down),
            scroll,
        ) {
            log::warn!("desktop mirror pointer forwarding failed: {err}");
            self.desktop_mirror = None;
            self.next_mirror_attempt = Some(now + Duration::from_secs(1));
            return;
        }
        match mirror.frame() {
            Ok(Some(frame)) => {
                let next_scale = [frame.size[0] as f32, frame.size[1] as f32];
                if next_scale != session.desktop_scale {
                    session.desktop_scale = next_scale;
                    let _ = tab_main.set_mouse_scale(next_scale);
                }
                if let Err(err) = LiveOpenVrSession::upload_rgba(
                    #[cfg(windows)]
                    &session.host,
                    #[cfg(windows)]
                    &mut session.uploader_desktop,
                    tab_main,
                    frame.rgba,
                    frame.size,
                ) {
                    log::warn!("desktop mirror texture upload failed: {err}");
                }
            }
            Ok(None) => {}
            Err(err) => {
                log::warn!("desktop mirror frame capture failed: {err}");
                self.desktop_mirror = None;
                self.next_mirror_attempt = Some(now + Duration::from_secs(1));
            }
        }
    }

    /// Execute one deterministic runtime tick at timestamp `now`.
    ///
    /// Returns `true` while the runtime should continue running and `false` once shut down.
    pub fn step(&mut self, now: Instant) -> bool {
        self.drain_commands(now);
        if self.shutdown {
            return false;
        }
        self.sync_app_state(now);

        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        {
            self.ensure_openvr_connected(now);
            if self
                .openvr
                .as_ref()
                .is_some_and(|session| session.host.poll_quit())
            {
                log::info!("OpenVR quit event received; releasing overlays");
                self.drop_openvr(Some(now + self.config.retry_interval));
            }
        }

        let head = self.current_head_pose();

        // 1. Floating Dashboard overlay
        let dashboard_closed = self.dashboard.tick(now);
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if dashboard_closed
                && let Some(handle) = &mut session.dashboard
            {
                let _ = handle.hide();
                let _ = handle.clear_texture();
            }
            if self.dashboard.is_visible()
                && let (Some(surface), Some(handle)) =
                    (&mut session.dashboard_surface, &mut session.dashboard)
            {
                match surface.surface.render() {
                    Ok(Some(rgba)) => {
                        if let Err(err) = LiveOpenVrSession::upload_rgba(
                            #[cfg(windows)]
                            &session.host,
                            #[cfg(windows)]
                            &mut session.uploader_1024,
                            handle,
                            rgba,
                            surface.pixels,
                        ) {
                            log::warn!("dashboard texture upload failed: {err}");
                        }
                    }
                    Ok(None) => {}
                    Err(err) => log::warn!("dashboard surface render failed: {err}"),
                }
            }
        }
        let _ = dashboard_closed;

        // 2. Tooltip overlay
        let tip_update = self.tooltip.tick(head.as_ref(), now);
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let _ = tip_update;
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if tip_update.text_changed
                && let Some(surface) = &session.tooltip_surface
            {
                surface.send_json(
                    "tooltip",
                    &surfaces::TooltipPayload {
                        text: self.tooltip.text().map(str::to_owned),
                    },
                );
            }
            if let Some(handle) = &mut session.tooltip {
                if let Some(show) = tip_update.visibility_changed {
                    let _ = if show { handle.show() } else { handle.hide() };
                }
                if let Some(width) = tip_update.width_meters {
                    let _ = handle.set_width(width);
                }
                if let Some(transform) = tip_update.transform {
                    let _ = handle.set_transform_absolute(
                        openvr_overlay::TRACKING_UNIVERSE_STANDING,
                        &transform,
                    );
                }
                if self.tooltip.is_shown()
                    && let Some(surface) = &mut session.tooltip_surface
                {
                    match surface.surface.render() {
                        Ok(Some(rgba)) => {
                            let _ = LiveOpenVrSession::upload_rgba(
                                #[cfg(windows)]
                                &session.host,
                                #[cfg(windows)]
                                &mut session.uploader_512,
                                handle,
                                rgba,
                                surface.pixels,
                            );
                        }
                        Ok(None) => {}
                        Err(err) => log::warn!("tooltip surface render failed: {err}"),
                    }
                }
            }
        }

        // 3. Notification overlay
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        let live_notif_transform = self.openvr.as_ref().and_then(|s| {
            s.notifications
                .as_ref()
                .and_then(|h| h.get_transform_absolute().ok().map(|(_, m)| m))
        });
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let live_notif_transform: Option<HmdMatrix34> = None;

        let notif_update =
            self.notifications
                .tick(head.as_ref(), live_notif_transform.as_ref(), now);
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if notif_update.changed
                && let Some(surface) = &session.notification_surface
            {
                surface.send_json(
                    "notifications",
                    &surfaces::NotificationsPayload {
                        items: self.notifications.queue().active(),
                    },
                );
            }
            if let Some(handle) = &mut session.notifications {
                if let Some(transform) = notif_update.transform {
                    let _ = handle.set_transform_absolute(
                        openvr_overlay::TRACKING_UNIVERSE_STANDING,
                        &transform,
                    );
                }
                if let Some(surface) = &mut session.notification_surface {
                    match surface.surface.render() {
                        Ok(Some(rgba)) => {
                            let _ = LiveOpenVrSession::upload_rgba(
                                #[cfg(windows)]
                                &session.host,
                                #[cfg(windows)]
                                &mut session.uploader_1024,
                                handle,
                                rgba,
                                surface.pixels,
                            );
                        }
                        Ok(None) => {}
                        Err(err) => log::warn!("notification surface render failed: {err}"),
                    }
                }
            }
        }
        let _ = notif_update;

        // 4. Mic Mute Indicator overlay
        if let Some(mic_frame) = self.mic_mute.evaluate(now) {
            #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
            if let Some(session) = &mut self.openvr
                && let Some(handle) = &mut session.mic_mute
            {
                if mic_frame.icon_changed {
                    let pixels = match mic_frame.icon {
                        MicIcon::Muted => session.mic_muted_rgba.as_ref(),
                        MicIcon::Unmuted => session.mic_unmuted_rgba.as_ref(),
                    };
                    if let Some((rgba, w, h)) = pixels {
                        let _ = LiveOpenVrSession::upload_rgba(
                            #[cfg(windows)]
                            &session.host,
                            #[cfg(windows)]
                            &mut session.uploader_512,
                            handle,
                            rgba,
                            [*w, *h],
                        );
                    }
                }
                let _ = handle.set_alpha(mic_frame.alpha);
                if let Some(width) = mic_frame.width_meters {
                    let _ = handle.set_width(width);
                }
            }
            let _ = mic_frame;
        }

        // 5. Splash overlay
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        let live_splash_transform = self.openvr.as_ref().and_then(|s| {
            s.splash
                .as_ref()
                .and_then(|h| h.get_transform_absolute().ok().map(|(_, m)| m))
        });
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let live_splash_transform: Option<HmdMatrix34> = None;

        let splash_update =
            self.splash
                .tick(head.as_ref(), live_splash_transform.as_ref(), now);
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr
            && let Some(handle) = &mut session.splash
        {
            if let Some(show) = splash_update.visibility_changed {
                let _ = if show {
                    handle.show()
                } else {
                    let _ = handle.hide();
                    handle.clear_texture()
                };
            }
            if let Some(transform) = splash_update.transform {
                let _ = handle.set_transform_absolute(
                    openvr_overlay::TRACKING_UNIVERSE_STANDING,
                    &transform,
                );
            }
            if self.splash.is_active()
                && let Some(surface) = &mut session.splash_surface
            {
                match surface.surface.render() {
                    Ok(Some(rgba)) => {
                        let _ = LiveOpenVrSession::upload_rgba(
                            #[cfg(windows)]
                            &session.host,
                            #[cfg(windows)]
                            &mut session.uploader_1024,
                            handle,
                            rgba,
                            surface.pixels,
                        );
                    }
                    Ok(None) => {}
                    Err(err) => log::warn!("splash surface render failed: {err}"),
                }
            }
        }
        let _ = splash_update;

        // 6. SteamVR Dashboard Desktop Mirror
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        self.tick_desktop_mirror(now);

        true
    }

    /// Run the overlay tick loop on the current thread until [`OverlayCommand::Shutdown`].
    pub fn run_blocking(&mut self) {
        while self.step(Instant::now()) {
            #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
            let active = self.openvr.is_some();
            #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
            let active = false;
            let delay = if active {
                self.config.active_tick_interval
            } else {
                self.config.idle_tick_interval
            };
            std::thread::sleep(delay);
        }
    }

    /// Spawn [`OverlayRuntime`] on a dedicated OS thread (required because OpenVR, D3D11,
    /// WinRT WGC, and NSH `Surface` are thread-affine).
    pub fn spawn(
        config: OverlayRuntimeConfig,
        state_rx: watch::Receiver<OverlayAppState>,
        command_capacity: usize,
    ) -> Result<OverlayRuntimeHandle, String> {
        let (cmd_tx, cmd_rx) = command_channel(command_capacity);
        let join = std::thread::Builder::new()
            .name("oyasumi-vr-overlay".into())
            .spawn(move || {
                let mut runtime = OverlayRuntime::new(config, state_rx, cmd_rx);
                runtime.run_blocking();
            })
            .map_err(|e| format!("spawn overlay runtime thread: {e}"))?;
        Ok(OverlayRuntimeHandle {
            command_tx: cmd_tx,
            join: Some(join),
        })
    }
}

/// Thread-safe handle to a spawned [`OverlayRuntime`] thread.
pub struct OverlayRuntimeHandle {
    command_tx: mpsc::Sender<OverlayCommand>,
    join: Option<std::thread::JoinHandle<()>>,
}

impl OverlayRuntimeHandle {
    pub fn command_sender(&self) -> mpsc::Sender<OverlayCommand> {
        self.command_tx.clone()
    }

    pub fn try_send(&self, cmd: OverlayCommand) -> Result<(), mpsc::error::TrySendError<OverlayCommand>> {
        self.command_tx.try_send(cmd)
    }

    /// Request shutdown and wait for the overlay thread to exit cleanly.
    pub fn shutdown(mut self) {
        let _ = self.command_tx.try_send(OverlayCommand::Shutdown);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

impl Drop for OverlayRuntimeHandle {
    fn drop(&mut self) {
        let _ = self.command_tx.try_send(OverlayCommand::Shutdown);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state_channel;

    fn head_at(x: f32, y: f32, z: f32) -> HmdMatrix34 {
        Mat4::from_translation(x, y, z).to_hmd_matrix34()
    }

    #[test]
    fn runtime_orchestrates_all_overlays_via_watch_and_command_channels() {
        let t0 = Instant::now();
        let (state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(32);

        let cfg = OverlayRuntimeConfig {
            enabled: false, // Stay offline for deterministic unit test without SteamVR.
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        let head = head_at(0.0, 1.6, 0.0);
        let right_hand = head_at(0.3, 1.2, -0.2);
        rt.set_simulated_poses(Some(head), None, Some(right_hand));

        // 1. State watch propagates to MicMuteIndicatorState.
        let next_state = OverlayAppState {
            system_mic_muted: false,
            settings: crate::OverlayMicIndicatorSettings {
                enabled: true,
                opacity: 85.0,
                fadeout: true,
                ..Default::default()
            },
            ..Default::default()
        };
        state_tx.send(next_state).unwrap();
        cmd_tx.try_send(OverlayCommand::SetMicrophoneActive(true)).unwrap();
        cmd_tx
            .try_send(OverlayCommand::IndicatePresence {
                device_ids: vec![2],
            })
            .unwrap();
        assert!(rt.step(t0));
        let snap = rt.snapshot();
        assert!(snap.mic_indicator_enabled);
        assert!(!snap.mic_muted);
        assert!(snap.mic_active);

        // 2. Open dashboard + show tooltip + close dashboard (1s delay + tooltip dismissed).
        cmd_tx
            .try_send(OverlayCommand::OpenDashboard {
                role: ControllerRole::Right,
            })
            .unwrap();
        cmd_tx
            .try_send(OverlayCommand::ShowTooltip {
                text: Some("Brightness".into()),
            })
            .unwrap();
        assert!(rt.step(t0 + Duration::from_millis(10)));
        let snap = rt.snapshot();
        assert!(snap.dashboard_open);
        assert!(snap.tooltip_shown);
        assert_eq!(snap.tooltip_text.as_deref(), Some("Brightness"));

        cmd_tx.try_send(OverlayCommand::CloseDashboard).unwrap();
        assert!(rt.step(t0 + Duration::from_millis(20)));
        let snap = rt.snapshot();
        assert!(!snap.dashboard_open);
        assert!(snap.dashboard_closing);
        // After 1s close delay, both dashboard and tooltip finish hiding.
        assert!(rt.step(t0 + Duration::from_millis(1050)));
        let snap = rt.snapshot();
        assert!(!snap.dashboard_open);
        assert!(!snap.dashboard_closing);
        assert!(!snap.tooltip_shown);

        // 3. Notifications return UUID via oneshot and auto-expire.
        let (reply_tx, mut reply_rx) = oneshot::channel();
        cmd_tx
            .try_send(OverlayCommand::AddNotification {
                message: "Sleep Mode Enabled".into(),
                duration: Some(Duration::from_millis(500)),
                reply: Some(reply_tx),
            })
            .unwrap();
        assert!(rt.step(t0 + Duration::from_millis(1100)));
        let notif_id = reply_rx.try_recv().expect("notification UUID reply");
        assert_eq!(notif_id.len(), 36);
        assert_eq!(rt.snapshot().active_notifications.len(), 1);
        assert!(rt.step(t0 + Duration::from_millis(1650)));
        assert!(rt.snapshot().active_notifications.is_empty());

        // 4. Splash shows and expires after 10s.
        cmd_tx.try_send(OverlayCommand::ShowSplash).unwrap();
        assert!(rt.step(t0 + Duration::from_millis(1700)));
        assert!(rt.snapshot().splash_active);
        assert!(rt.step(t0 + Duration::from_millis(12000)));
        assert!(!rt.snapshot().splash_active);

        // 5. Shutdown exits cleanly.
        cmd_tx.try_send(OverlayCommand::Shutdown).unwrap();
        assert!(!rt.step(t0 + Duration::from_millis(12100)));
        assert!(rt.is_shutdown());
    }

    #[test]
    fn dashboard_open_fails_cleanly_without_head_pose_and_toggle_reopens_while_closing() {
        let t0 = Instant::now();
        let mut dash = DashboardOverlayState::new(Duration::from_secs(1));
        assert!(dash.open(None, None).is_none());
        assert!(!dash.is_visible());

        let head = head_at(0.0, 1.6, 0.0);
        assert!(dash.toggle(Some(&head), None, t0));
        assert!(dash.is_open());

        assert!(dash.toggle(Some(&head), None, t0 + Duration::from_millis(10)));
        assert!(dash.is_closing());

        // Toggling while closing re-opens immediately (matches OvrManager.cs::ToggleDashboard).
        assert!(dash.toggle(Some(&head), None, t0 + Duration::from_millis(100)));
        assert!(dash.is_open());
        assert!(!dash.is_closing());
    }

    #[test]
    fn spawn_and_shutdown_thread_exits_cleanly() {
        let (_tx, rx) = state_channel();
        let cfg = OverlayRuntimeConfig {
            enabled: false,
            idle_tick_interval: Duration::from_millis(5),
            ..Default::default()
        };
        let handle = OverlayRuntime::spawn(cfg, rx, 8).expect("spawn runtime");
        handle.shutdown();
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    #[test]
    fn nsh_overlay_surfaces_render_frames_and_react_to_host_events() {
        let mut dash = surfaces::PanelSurface::new::<surfaces::DashboardRoot>([256, 256]).unwrap();
        let initial = dash.surface.render().unwrap().unwrap().to_vec();
        assert_eq!(initial.len(), 256 * 256 * 4);
        assert!(initial.iter().any(|&b| b != 0));

        let updated_state = OverlayAppState {
            sleep_mode: true,
            brightness: crate::OverlayBrightnessState {
                brightness: 42.0,
                ..Default::default()
            },
            ..Default::default()
        };
        dash.send_json("state", &updated_state);
        let after = dash.surface.render().unwrap().unwrap().to_vec();
        assert_ne!(initial, after);

        let mut tip = surfaces::PanelSurface::new::<surfaces::TooltipRoot>([256, 128]).unwrap();
        tip.send_json(
            "tooltip",
            &surfaces::TooltipPayload {
                text: Some("Mute Mic".into()),
            },
        );
        assert!(tip.surface.render().unwrap().is_some());

        let mut notif =
            surfaces::PanelSurface::new::<surfaces::NotificationRoot>([256, 256]).unwrap();
        notif.send_json(
            "notifications",
            &surfaces::NotificationsPayload {
                items: vec![NotificationItem {
                    id: "id-1".into(),
                    message: "Hello".into(),
                    duration_ms: 3000,
                }],
            },
        );
        assert!(notif.surface.render().unwrap().is_some());

        let mut splash = surfaces::PanelSurface::new::<surfaces::SplashRoot>([256, 256]).unwrap();
        assert!(splash.surface.render().unwrap().is_some());
    }
}
