//! Unified in-process VR overlay runtime orchestrating Dashboard, Tooltip, Notification,
//! Mic Mute Indicator, Splash, and Windows SteamVR Dashboard desktop mirror overlays.
//!
//! Driven exclusively by in-process `watch::Receiver<OverlayAppState>` and
//! `mpsc::Receiver<OverlayCommand>` channels with zero gRPC, zero `.unwrap()` on runtime paths,
//! and recoverable OpenVR / capture error handling.

use std::ffi::CStr;
use std::fmt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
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

/// Notification entry serialized inside [`OverlayHostPayload`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayHostNotification {
    pub id: String,
    pub message: String,
    pub duration: u64,
}

impl From<&NotificationItem> for OverlayHostNotification {
    fn from(item: &NotificationItem) -> Self {
        Self {
            id: item.id.clone(),
            message: item.message.clone(),
            duration: item.duration_ms,
        }
    }
}

/// Typed `"overlay"` host event payload delivered to the windowless NSH JS bundle.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayHostPayload {
    pub role: String,
    pub state: serde_json::Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notifications: Option<Vec<OverlayHostNotification>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tooltip_text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dashboard_notice: Option<String>,
}

impl OverlayHostPayload {
    pub fn dashboard(state: &OverlayAppState) -> Self {
        Self {
            role: "dashboard".into(),
            state: overlay_state_to_snapshot_json(state),
            notifications: None,
            tooltip_text: None,
            dashboard_notice: None,
        }
    }

    pub fn notifications(state: &OverlayAppState, items: &[NotificationItem]) -> Self {
        Self {
            role: "notifications".into(),
            state: overlay_state_to_snapshot_json(state),
            notifications: Some(items.iter().map(OverlayHostNotification::from).collect()),
            tooltip_text: None,
            dashboard_notice: None,
        }
    }

    pub fn tooltip(state: &OverlayAppState, tooltip_text: Option<String>) -> Self {
        Self {
            role: "tooltip".into(),
            state: overlay_state_to_snapshot_json(state),
            notifications: None,
            tooltip_text,
            dashboard_notice: None,
        }
    }

    pub fn splash(state: &OverlayAppState) -> Self {
        Self {
            role: "splash".into(),
            state: overlay_state_to_snapshot_json(state),
            notifications: None,
            tooltip_text: None,
            dashboard_notice: None,
        }
    }

    pub fn dashboard_notice(state: &OverlayAppState, notice: Option<String>) -> Self {
        Self {
            role: "dashboardNotice".into(),
            state: overlay_state_to_snapshot_json(state),
            notifications: None,
            tooltip_text: None,
            dashboard_notice: notice,
        }
    }

    pub fn to_json(&self) -> Result<serde_json::Value, String> {
        serde_json::to_value(self).map_err(|e| format!("serialize OverlayHostPayload: {e}"))
    }
}

fn overlay_state_to_snapshot_json(state: &OverlayAppState) -> serde_json::Value {
    let vrc_status = if state.vrc_status.is_empty() {
        "Offline"
    } else {
        state.vrc_status.as_str()
    };
    let locale = if state.locale.is_empty() {
        "en"
    } else {
        state.locale.as_str()
    };
    let automations = if state.automations.is_object() {
        state.automations.clone()
    } else {
        json!({
            "autoAcceptInviteRequests": {
                "enabled": false,
                "mode": "Whitelist",
                "playerCount": 0
            },
            "changeStatusBasedOnPlayerCount": {
                "enabled": false,
                "threshold": 1
            },
            "sleepingAnimations": {
                "enabled": false,
                "presetName": ""
            },
            "shutdownAutomations": {
                "triggersEnabled": false,
                "running": false,
                "canStart": false,
                "triggersConfigured": 0
            },
            "sleepModeEnableForSleepDetector": {
                "enabled": false,
                "sensitivity": "MEDIUM",
                "activationWindow": false,
                "activationWindowStart": [23, 0],
                "activationWindowEnd": [7, 0]
            }
        })
    };
    let device_info = if state.device_info.is_object() {
        state.device_info.clone()
    } else {
        json!({
            "controllers": [],
            "trackers": []
        })
    };
    json!({
        "sleepMode": state.sleep_mode,
        "vrcStatus": vrc_status,
        "vrcUsername": state.vrc_username,
        "locale": locale,
        "sleepPreparationAvailable": state.sleep_preparation_available,
        "sleepPreparationTimedOut": state.sleep_preparation_timed_out,
        "systemMicMuted": state.system_mic_muted,
        "automations": automations,
        "deviceInfo": device_info,
        "settings": state.settings,
        "brightnessState": state.brightness,
        "cctState": state.cct,
    })
}

/// Callback invoked whenever a JS VR overlay surface emits a host `"action"` message.
pub type OverlayActionSink = Arc<dyn Fn(serde_json::Value) + Send + Sync>;

/// Runtime configuration for [`OverlayRuntime`].
#[derive(Clone)]
pub struct OverlayRuntimeConfig {
    pub enabled: bool,
    pub desktop_mirror_enabled: bool,
    pub desktop_mirror_pid: Option<u32>,
    pub dashboard_icon: Option<PathBuf>,
    pub overlay_bundle_path: Option<PathBuf>,
    pub action_sink: Option<OverlayActionSink>,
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

impl fmt::Debug for OverlayRuntimeConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OverlayRuntimeConfig")
            .field("enabled", &self.enabled)
            .field("desktop_mirror_enabled", &self.desktop_mirror_enabled)
            .field("desktop_mirror_pid", &self.desktop_mirror_pid)
            .field("dashboard_icon", &self.dashboard_icon)
            .field("overlay_bundle_path", &self.overlay_bundle_path)
            .field("action_sink", &self.action_sink.as_ref().map(|_| "<callback>"))
            .field("attach_existing_openvr", &self.attach_existing_openvr)
            .field("allow_standalone_openvr", &self.allow_standalone_openvr)
            .field("show_startup_splash", &self.show_startup_splash)
            .field("splash_delay", &self.splash_delay)
            .field("splash_duration", &self.splash_duration)
            .field("dashboard_close_delay", &self.dashboard_close_delay)
            .field("tooltip_hide_delay", &self.tooltip_hide_delay)
            .field("retry_interval", &self.retry_interval)
            .field("active_tick_interval", &self.active_tick_interval)
            .field("idle_tick_interval", &self.idle_tick_interval)
            .finish()
    }
}

impl Default for OverlayRuntimeConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            desktop_mirror_enabled: true,
            desktop_mirror_pid: None,
            dashboard_icon: None,
            overlay_bundle_path: None,
            action_sink: None,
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
fn overlay_icon_svg_path(name: &str) -> Option<&'static str> {
    match name {
        "arrow-right" => Some("M5 12h14m-7-7 7 7-7 7"),
        "battery" => Some(
            "M5 7h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm17 3v4M7 10v4m4-4v4m4-4v4",
        ),
        "battery-charging" => Some(
            "M8 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h1.5M16 7h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2M22 10v4M12.5 7 9.5 12h4l-3 5",
        ),
        "bed" => Some("M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"),
        "clock" => Some("M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10-5v5l3 2"),
        "gamepad" => Some(
            "M6 11h4M8 9v4M15 12h.01M18 10h.01M17.32 5H6.68a4 4 0 0 0-3.98 3.59C2.6 9.42 2 14.46 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.41-1.41A2 2 0 0 1 9.83 16h4.34a2 2 0 0 1 1.42.59L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.54-.6-6.58-.7-7.41A4 4 0 0 0 17.32 5Z",
        ),
        "home" => Some("m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V10Zm6 12V12h6v10"),
        "loader" => Some("M21 12a9 9 0 1 1-9-9"),
        "mail" => Some(
            "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm18 3-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7",
        ),
        "mic" => Some(
            "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
        ),
        "mic-off" => Some(
            "M2 2l20 20M18.89 13.23A7.12 7.12 0 0 0 19 12v-2M5 10v2a7 7 0 0 0 12 5M15 9.34V5a3 3 0 0 0-5.68-1.33M9 9v3a3 3 0 0 0 5.12 2.12M12 19v3",
        ),
        "moon" => Some("M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z"),
        "power" => Some("M12 2v10M18.4 6.6a9 9 0 1 1-12.77.04"),
        "radio" => Some(
            "M12 12h.01M8.5 8.5a5 5 0 0 0 0 7m7-7a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8m12.8-12.8a9 9 0 0 1 0 12.8",
        ),
        "sliders" => Some("M4 7h6m4 0h6M4 17h10m4 0h2M10 4v6m4 4v6"),
        "sparkles" => Some(
            "m12 3-1.91 5.81a2 2 0 0 1-1.28 1.28L3 12l5.81 1.91a2 2 0 0 1 1.28 1.28L12 21l1.91-5.81a2 2 0 0 1 1.28-1.28L21 12l-5.81-1.91a2 2 0 0 1-1.28-1.28L12 3ZM5 3v4M19 17v4M3 5h4M17 19h4",
        ),
        "sun" => Some(
            "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41",
        ),
        "thermometer" => Some("M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"),
        "users" => Some(
            "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
        ),
        "x" => Some("M18 6 6 18M6 6l12 12"),
        "zap" => Some("M13 2 3 14h9l-1 8 10-12h-9l1-8Z"),
        _ => None,
    }
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
fn overlay_icon_stroke_color(tone: &str) -> &'static str {
    match tone {
        "muted-foreground" => "#B4B4B4",
        "primary" => "#FF5370",
        "primary-foreground"
        | "destructive-foreground"
        | "info-foreground"
        | "warning-foreground"
        | "success-foreground"
        | "overlay-active-foreground" => "#FFFFFF",
        "secondary-foreground" => "#E6E6E6",
        "destructive" => "#B71C1C",
        "info" => "#0D47A1",
        "warning" => "#FF6F00",
        "success" => "#33691E",
        "vrc-blue" => "#409EFF",
        "vrc-green" => "#67C23A",
        "vrc-orange" => "#FD9200",
        "vrc-red" => "#F56C6C",
        "overlay-active" => "#06B6D4",
        _ => "#F8F8F2",
    }
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
fn load_overlay_image(uri: &str) -> Result<tiny_skia::Pixmap, String> {
    if let Some(rest) = uri.strip_prefix("asset:/overlay-icon/") {
        let (name, tone) = rest.split_once('/').unwrap_or((rest, "foreground"));
        if let Some(path) = overlay_icon_svg_path(name) {
            let color = overlay_icon_stroke_color(tone);
            let svg = format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="{path}"/></svg>"#
            );
            return crate::image_loader::decode_svg(svg.as_bytes());
        }
    }
    crate::image_loader::load_image(uri)
}

/// Windowless NSH 0.10.1 JS bundle overlay panel hosting `crates/oyasumi-vr-overlay/ui`.
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub struct JsOverlayPanel {
    pub surface: nsh_overlay::Surface,
    host: nsh_overlay::engine::HostChannel,
    actions: std::sync::mpsc::Receiver<serde_json::Value>,
    pixels: [u32; 2],
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
impl JsOverlayPanel {
    /// Mount a compiled NSH JS bundle string into an offscreen [`nsh_overlay::Surface`].
    pub fn from_source(source: String, pixels: [u32; 2], locale: &str) -> Result<Self, String> {
        use nsh_overlay::Surface;
        use nsh_overlay::engine::{Bundle, ColorScheme, EngineConfig, Locale};

        let bundle =
            Bundle::source(source).with_capabilities_json(Some(r#"{"host":["action"]}"#))?;
        let mut config = EngineConfig::new(bundle);
        config.environment.pixel_ratio = 2.0;
        config.environment.color_scheme = ColorScheme::Dark;
        let locale_tag = if locale.trim().is_empty() {
            "en-US"
        } else {
            locale
        };
        config.environment.locale = Locale::parse(locale_tag).unwrap_or(Locale::EN_US);

        let (tx, actions) = std::sync::mpsc::channel();
        let host = config.host.clone();
        host.handle("action", move |mut call| {
            let value = call.take_data();
            let _ = tx.send(value);
        });
        config.ui_sets.push(nsh_base::registry());

        let mut surface = Surface::new(config, pixels)?;
        surface.set_image_loader(load_overlay_image);
        Ok(Self {
            surface,
            host,
            actions,
            pixels,
        })
    }

    /// Read a compiled `bundle.js` file from disk and mount it into a [`JsOverlayPanel`].
    pub fn from_file(
        path: &std::path::Path,
        pixels: [u32; 2],
        locale: &str,
    ) -> Result<Self, String> {
        let source =
            std::fs::read_to_string(path).map_err(|err| format!("{}: {err}", path.display()))?;
        Self::from_source(source, pixels, locale)
    }

    pub fn pixels(&self) -> [u32; 2] {
        self.pixels
    }

    /// Push a raw JSON `"overlay"` event payload to the mounted JS root.
    pub fn push_overlay(&self, payload: &serde_json::Value) -> Result<(), String> {
        self.host.send("overlay", payload.clone())
    }

    /// Serialize and push a typed [`OverlayHostPayload`] to the mounted JS root.
    pub fn push_host_payload(&self, payload: &OverlayHostPayload) -> Result<(), String> {
        let value = payload.to_json()?;
        self.push_overlay(&value)
    }

    /// Drain all queued `"action"` JSON payloads posted by the JS overlay UI.
    pub fn drain_actions(&self) -> Vec<serde_json::Value> {
        self.actions.try_iter().collect()
    }
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
mod surfaces {
    use nsh_core::prelude::*;
    use nsh_overlay::{
        Surface,
        engine::{ColorScheme, EngineConfig, HostChannel, Root},
    };
    use serde::{Deserialize, Serialize};

    use super::{JsOverlayPanel, OverlayHostPayload};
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

    pub(super) enum OverlaySurface {
        Rust(PanelSurface),
        Js(JsOverlayPanel),
    }

    impl OverlaySurface {
        pub(super) fn surface_mut(&mut self) -> &mut Surface {
            match self {
                Self::Rust(panel) => &mut panel.surface,
                Self::Js(panel) => &mut panel.surface,
            }
        }

        pub(super) fn pixels(&self) -> [u32; 2] {
            match self {
                Self::Rust(panel) => panel.pixels,
                Self::Js(panel) => panel.pixels(),
            }
        }

        pub(super) fn push_dashboard(&self, state: &OverlayAppState) {
            match self {
                Self::Rust(panel) => panel.send_json("state", state),
                Self::Js(panel) => {
                    if let Err(err) = panel.push_host_payload(&OverlayHostPayload::dashboard(state))
                    {
                        log::warn!("failed to push JS dashboard payload: {err}");
                    }
                }
            }
        }

        pub(super) fn push_tooltip(&self, state: &OverlayAppState, text: Option<String>) {
            match self {
                Self::Rust(panel) => panel.send_json("tooltip", &TooltipPayload { text }),
                Self::Js(panel) => {
                    if let Err(err) =
                        panel.push_host_payload(&OverlayHostPayload::tooltip(state, text))
                    {
                        log::warn!("failed to push JS tooltip payload: {err}");
                    }
                }
            }
        }

        pub(super) fn push_notifications(
            &self,
            state: &OverlayAppState,
            items: &[NotificationItem],
        ) {
            match self {
                Self::Rust(panel) => panel.send_json(
                    "notifications",
                    &NotificationsPayload {
                        items: items.to_vec(),
                    },
                ),
                Self::Js(panel) => {
                    if let Err(err) =
                        panel.push_host_payload(&OverlayHostPayload::notifications(state, items))
                    {
                        log::warn!("failed to push JS notifications payload: {err}");
                    }
                }
            }
        }

        pub(super) fn push_splash(&self, state: &OverlayAppState) {
            if let Self::Js(panel) = self
                && let Err(err) = panel.push_host_payload(&OverlayHostPayload::splash(state))
            {
                log::warn!("failed to push JS splash payload: {err}");
            }
        }

        pub(super) fn drain_actions(&self) -> Vec<serde_json::Value> {
            match self {
                Self::Rust(_) => Vec::new(),
                Self::Js(panel) => panel.drain_actions(),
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
    dashboard_surface: Option<surfaces::OverlaySurface>,
    tooltip_surface: Option<surfaces::OverlaySurface>,
    notification_surface: Option<surfaces::OverlaySurface>,
    splash_surface: Option<surfaces::OverlaySurface>,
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
    fn connect(config: &OverlayRuntimeConfig, locale: &str) -> Result<Self, String> {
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

        let js_source = config
            .overlay_bundle_path
            .as_deref()
            .filter(|path| path.is_file())
            .and_then(|path| {
                std::fs::read_to_string(path)
                    .map_err(|e| log::warn!("read JS overlay bundle {}: {e}", path.display()))
                    .ok()
            });

        let init_surface = |pixels: [u32; 2],
                            label: &str,
                            fallback: fn([u32; 2]) -> Result<surfaces::PanelSurface, String>|
         -> Option<surfaces::OverlaySurface> {
            if let Some(source) = &js_source {
                match JsOverlayPanel::from_source(source.clone(), pixels, locale) {
                    Ok(panel) => return Some(surfaces::OverlaySurface::Js(panel)),
                    Err(err) => {
                        log::warn!("init JS {label} NSH surface failed (falling back): {err}");
                    }
                }
            }
            fallback(pixels)
                .map(surfaces::OverlaySurface::Rust)
                .map_err(|e| log::warn!("init {label} NSH surface failed: {e}"))
                .ok()
        };

        let dashboard_surface = init_surface(
            DASHBOARD_PIXELS,
            "dashboard",
            surfaces::PanelSurface::new::<surfaces::DashboardRoot>,
        );
        let tooltip_surface = init_surface(
            TOOLTIP_PIXELS,
            "tooltip",
            surfaces::PanelSurface::new::<surfaces::TooltipRoot>,
        );
        let notification_surface = init_surface(
            DASHBOARD_PIXELS,
            "notification",
            surfaces::PanelSurface::new::<surfaces::NotificationRoot>,
        );
        let splash_surface = init_surface(
            SPLASH_PIXELS,
            "splash",
            surfaces::PanelSurface::new::<surfaces::SplashRoot>,
        );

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
                    surface.push_dashboard(&self.latest_state);
                }
                if let Some(surface) = &session.splash_surface {
                    surface.push_splash(&self.latest_state);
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
        match LiveOpenVrSession::connect(&self.config, &self.latest_state.locale) {
            Ok(mut session) => {
                log::info!("OpenVR overlay session active");
                self.mic_mute.reset_uploaded_state();
                if let Some(surface) = &session.dashboard_surface {
                    surface.push_dashboard(&self.latest_state);
                }
                if let Some(surface) = &session.tooltip_surface {
                    surface.push_tooltip(&self.latest_state, self.tooltip.text().map(str::to_owned));
                }
                if let Some(surface) = &session.notification_surface {
                    surface.push_notifications(
                        &self.latest_state,
                        &self.notifications.queue().active(),
                    );
                }
                if let Some(surface) = &session.splash_surface {
                    surface.push_splash(&self.latest_state);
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
                let pixels = surface.pixels();
                match surface.surface_mut().render() {
                    Ok(Some(rgba)) => {
                        if let Err(err) = LiveOpenVrSession::upload_rgba(
                            #[cfg(windows)]
                            &session.host,
                            #[cfg(windows)]
                            &mut session.uploader_1024,
                            handle,
                            rgba,
                            pixels,
                        ) {
                            log::warn!("dashboard texture upload failed: {err}");
                        }
                    }
                    Ok(None) => {}
                    Err(err) => log::warn!("dashboard surface render failed: {err}"),
                }
            }
            let mut drained_actions = Vec::new();
            for surface in [
                session.dashboard_surface.as_ref(),
                session.tooltip_surface.as_ref(),
                session.notification_surface.as_ref(),
                session.splash_surface.as_ref(),
            ]
            .into_iter()
            .flatten()
            {
                drained_actions.extend(surface.drain_actions());
            }
            for action in drained_actions {
                if action.get("type").and_then(|v| v.as_str()) == Some("closeDashboard") {
                    if self.dashboard.close(now) {
                        self.tooltip.set_text(None, now);
                    }
                }
                if let Some(sink) = &self.config.action_sink {
                    sink(action);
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
                surface.push_tooltip(&self.latest_state, self.tooltip.text().map(str::to_owned));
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
                    let pixels = surface.pixels();
                    match surface.surface_mut().render() {
                        Ok(Some(rgba)) => {
                            let _ = LiveOpenVrSession::upload_rgba(
                                #[cfg(windows)]
                                &session.host,
                                #[cfg(windows)]
                                &mut session.uploader_512,
                                handle,
                                rgba,
                                pixels,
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
                surface.push_notifications(
                    &self.latest_state,
                    &self.notifications.queue().active(),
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
                    let pixels = surface.pixels();
                    match surface.surface_mut().render() {
                        Ok(Some(rgba)) => {
                            let _ = LiveOpenVrSession::upload_rgba(
                                #[cfg(windows)]
                                &session.host,
                                #[cfg(windows)]
                                &mut session.uploader_1024,
                                handle,
                                rgba,
                                pixels,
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
                let pixels = surface.pixels();
                match surface.surface_mut().render() {
                    Ok(Some(rgba)) => {
                        let _ = LiveOpenVrSession::upload_rgba(
                            #[cfg(windows)]
                            &session.host,
                            #[cfg(windows)]
                            &mut session.uploader_1024,
                            handle,
                            rgba,
                            pixels,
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
