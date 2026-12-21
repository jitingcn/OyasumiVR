//! Unified in-process VR overlay runtime orchestrating Dashboard, Tooltip, Notification,
//! Mic Mute Indicator, Splash, and Windows SteamVR Dashboard desktop mirror overlays.
//!
//! Driven exclusively by in-process `watch::Receiver<OverlayAppState>` and
//! `mpsc::Receiver<OverlayCommand>` channels with zero gRPC, zero `.unwrap()` on runtime paths,
//! and recoverable OpenVR / capture error handling.

use std::collections::VecDeque;
use std::ffi::CStr;
use std::fmt;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::task::{Context, Poll, Wake, Waker};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::{mpsc, oneshot, watch};

use crate::OverlayAppState;
use crate::desktop_mirror::DesktopMirror;
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
use crate::math::pointer_dot_transform;
use crate::math::{
    HmdMatrix34, Mat4, Vec3, dashboard_target_transform, lerp_rigid, splash_target_transform,
    tooltip_transform, tooltip_width_meters,
};
use crate::mic_mute::MicMuteIndicatorState;
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
use crate::mic_mute::{
    MIC_MUTE_INITIAL_WIDTH, MIC_MUTE_OVERLAY_KEY, MIC_MUTE_OVERLAY_NAME, MicIcon,
};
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
const NOTIFICATION_PIXELS: [u32; 2] = [1024, 512];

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

pub const DESKTOP_DASHBOARD_KEY: &CStr = c"co.raphii.oyasumivr:MainDashboard";
pub const DESKTOP_DASHBOARD_NAME: &CStr = c"OyasumiVR";
pub const DESKTOP_DASHBOARD_WIDTH_METERS: f32 = 2.8;
pub const DESKTOP_NOTICE_PIXELS: [u32; 2] = [1280, 720];

pub const POINTER_LEFT_KEY: &CStr = c"co.raphii.oyasumivr:PointerLeft";
pub const POINTER_LEFT_NAME: &CStr = c"OyasumiVR Left Pointer";
pub const POINTER_RIGHT_KEY: &CStr = c"co.raphii.oyasumivr:PointerRight";
pub const POINTER_RIGHT_NAME: &CStr = c"OyasumiVR Right Pointer";
pub const POINTER_WIDTH_METERS: f32 = 0.02;
pub const POINTER_SORT_ORDER: u32 = 150;
const PENDING_OPEN_DASHBOARD_TIMEOUT: Duration = Duration::from_secs(3);
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
const PENDING_OPENVR_RETRY_INTERVAL: Duration = Duration::from_millis(250);

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
const POINTER_PNG: &[u8] = include_bytes!("../../../assets/overlay/pointer.png");

/// Compute standing-space ray origin and unit direction from a tracked controller pose
/// (matches `OverlayPointer.cs:149`).
pub fn controller_ray_origin_direction(pose: &HmdMatrix34) -> ([f32; 3], [f32; 3]) {
    let ray_mat = Mat4::from_rotation_x(345.0f32) * Mat4::from_hmd_matrix34(pose);
    let source = ray_mat.translation().to_array();
    let direction = Vec3::new(-ray_mat.0[2][0], -ray_mat.0[2][1], -ray_mat.0[2][2])
        .normalize()
        .to_array();
    (source, direction)
}

/// Build OpenVR `ComputeOverlayIntersection` parameters for a tracked controller pose.
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub fn controller_ray_params(pose: &HmdMatrix34) -> openvr_overlay::IntersectionParams {
    let (source, direction) = controller_ray_origin_direction(pose);
    openvr_overlay::IntersectionParams {
        source,
        direction,
        origin: openvr_overlay::TRACKING_UNIVERSE_STANDING,
    }
}

/// Build a standing transform anchored at `hit_point` with the overlay's 3x3 rotation basis.
pub fn overlay_hit_transform(overlay_transform: &HmdMatrix34, hit_point: [f32; 3]) -> HmdMatrix34 {
    let mut hit = *overlay_transform;
    hit[0][3] = hit_point[0];
    hit[1][3] = hit_point[1];
    hit[2][3] = hit_point[2];
    hit
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
fn normalize_bcp47_locale(locale: &str) -> &str {
    match locale.trim() {
        "" | "en" | "EN" => "en-US",
        "cn" | "CN" => "zh-Hans",
        "tw" | "TW" => "zh-Hant",
        "jp" | "JP" => "ja-JP",
        "kr" | "KR" => "ko-KR",
        "ua" | "UA" => "uk-UA",
        other => other,
    }
}

/// Hand role used when opening or toggling the floating dashboard overlay.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ControllerRole {
    #[serde(alias = "Left", alias = "LEFT")]
    Left,
    #[serde(alias = "Right", alias = "RIGHT")]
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
        id: Option<String>,
        message: String,
        duration: Option<Duration>,
        immediate: bool,
        reply: oneshot::Sender<Option<String>>,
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
    SetOpenVrActive(bool),
    ReleaseOpenVr {
        ack: oneshot::Sender<()>,
    },
    SetInteractState {
        left_down: bool,
        right_down: bool,
    },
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
    pub require_host_openvr_signal: bool,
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
            .field(
                "action_sink",
                &self.action_sink.as_ref().map(|_| "<callback>"),
            )
            .field("attach_existing_openvr", &self.attach_existing_openvr)
            .field("allow_standalone_openvr", &self.allow_standalone_openvr)
            .field(
                "require_host_openvr_signal",
                &self.require_host_openvr_signal,
            )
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
            desktop_mirror_enabled: cfg!(windows),
            desktop_mirror_pid: None,
            dashboard_icon: None,
            overlay_bundle_path: None,
            action_sink: None,
            attach_existing_openvr: true,
            allow_standalone_openvr: false,
            require_host_openvr_signal: false,
            show_startup_splash: true,
            splash_delay: Duration::from_secs(1),
            splash_duration: Duration::from_millis(7600),
            dashboard_close_delay: Duration::from_millis(220),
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
        Self::new(Duration::from_millis(220))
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

    /// Begin the close animation. Returns `true` if a transition into `Closing` occurred.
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
    pub alpha: f32,
}

fn splash_alpha(elapsed: Duration) -> f32 {
    let ms = elapsed.as_secs_f32() * 1000.0;
    if ms < 200.0 {
        0.0
    } else if ms < 700.0 {
        ((ms - 200.0) / 500.0).clamp(0.0, 1.0)
    } else if ms < 5600.0 {
        1.0
    } else if ms < 7100.0 {
        ((7100.0 - ms) / 1500.0).clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Pure state controller matching `SplashOverlay.cs`.
#[derive(Clone, Debug)]
pub struct SplashOverlayState {
    scheduled_at: Option<Instant>,
    started_at: Option<Instant>,
    expires_at: Option<Instant>,
    duration: Duration,
    current_transform: Option<Mat4>,
    updated_once: bool,
}

impl Default for SplashOverlayState {
    fn default() -> Self {
        Self::new(Duration::from_millis(7600))
    }
}

impl SplashOverlayState {
    pub fn new(duration: Duration) -> Self {
        Self {
            scheduled_at: None,
            started_at: None,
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
        self.started_at = Some(now);
        self.expires_at = Some(now + self.duration);
        self.current_transform = None;
        self.updated_once = false;
    }

    pub fn reset(&mut self) {
        self.scheduled_at = None;
        self.started_at = None;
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
                    alpha: 0.0,
                };
            }
            let elapsed = self
                .started_at
                .map_or(Duration::ZERO, |start| now.saturating_duration_since(start));
            let alpha = splash_alpha(elapsed);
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
                alpha,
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
        "arrow-left" => Some("M19 12H5m7 7-7-7 7-7"),
        "arrow-right" => Some("M5 12h14m-7-7 7 7-7 7"),
        "battery" => Some(
            "M5 7h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm17 3v4M7 10v4m4-4v4m4-4v4",
        ),
        "battery-charging" => Some(
            "M8 7H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h1.5M16 7h1a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2M22 10v4M12.5 7 9.5 12h4l-3 5",
        ),
        "bed" => Some("M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"),
        "bedtime" => Some("M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Zm7 0v4m-2-2h4"),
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
        "white"
        | "foreground"
        | "primary-foreground"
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
                r#"<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 24 24" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="{path}"/></svg>"#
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
        config.environment.pixel_ratio = 1.0;
        config.environment.color_scheme = ColorScheme::Dark;
        let locale_tag = normalize_bcp47_locale(locale);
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
        self.host.send("overlay", payload.to_json()?)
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
            .items_center()
            .justify_center()
            .p(px(24.0))
            .child(
                view()
                    .bg(rgba(0x11131ae6))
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
                    ),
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
        view().flex_1().items_center().justify_center().child(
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
            .items_center()
            .justify_center()
            .p(px(24.0))
            .child(when(
                move || !items.get().is_empty(),
                move || {
                    view().bg(rgba(0x0f172ae6)).p(px(16.0)).gap(px(8.0)).child(
                        text(move || {
                            items
                                .get()
                                .first()
                                .map(|n| n.message.clone())
                                .unwrap_or_default()
                        })
                        .text_color(rgb(0xf8fafc)),
                    )
                },
            ))
    }

    #[component]
    pub(super) fn SplashRoot() -> impl IntoElement {
        view()
            .flex_1()
            .items_center()
            .justify_center()
            .p(px(24.0))
            .child(
                view()
                    .bg(rgba(0x0f172ad9))
                    .p(px(24.0))
                    .child(text("OyasumiVR").text_color(rgb(0xf8fafc))),
            )
    }

    #[component]
    pub(super) fn DashboardNoticeRoot() -> impl IntoElement {
        let notice = signal(String::new());
        on_host_event("dashboardNotice", move |json| {
            if let Ok(payload) = serde_json::from_value::<TooltipPayload>(json.clone()) {
                notice.set(payload.text.unwrap_or_default());
            }
        });
        view()
            .flex_1()
            .items_center()
            .justify_center()
            .bg(rgb(0x11131a))
            .p(px(24.0))
            .gap(px(12.0))
            .child(text("OyasumiVR").text_color(rgb(0xf8fafc)))
            .child(
                text(move || {
                    let msg = notice.get();
                    if msg.trim().is_empty() {
                        "Open the OyasumiVR desktop window to mirror it in SteamVR.".to_owned()
                    } else {
                        msg
                    }
                })
                .text_color(rgb(0x94a3b8)),
            )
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
            config.environment.pixel_ratio = 1.0;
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

        pub(super) fn push_dashboard_notice(
            &self,
            state: &OverlayAppState,
            notice: Option<String>,
        ) {
            match self {
                Self::Rust(panel) => {
                    panel.send_json("dashboardNotice", &TooltipPayload { text: notice })
                }
                Self::Js(panel) => {
                    if let Err(err) = panel
                        .push_host_payload(&OverlayHostPayload::dashboard_notice(state, notice))
                    {
                        log::warn!("failed to push JS dashboard notice payload: {err}");
                    }
                }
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
fn needs_desktop_tab(owned: bool, listed: impl Fn(&CStr) -> bool) -> bool {
    // Steam may mirror an already running OyasumiVR until another desktop game starts.
    !listed(c"valve.steam.desktopgame.2538150") && (owned || !listed(DESKTOP_DASHBOARD_KEY))
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
struct LiveOpenVrSession {
    host: openvr_overlay::MultiOverlayHost,
    dashboard: Option<openvr_overlay::OverlaySurfaceHandle>,
    tooltip: Option<openvr_overlay::OverlaySurfaceHandle>,
    notifications: Option<openvr_overlay::OverlaySurfaceHandle>,
    mic_mute: Option<openvr_overlay::OverlaySurfaceHandle>,
    splash: Option<openvr_overlay::OverlaySurfaceHandle>,
    pointer_left: Option<openvr_overlay::OverlaySurfaceHandle>,
    pointer_right: Option<openvr_overlay::OverlaySurfaceHandle>,
    pointer_visible: [bool; 2],
    next_desktop_tab_check: Option<Instant>,
    desktop_tab: Option<(
        openvr_overlay::OverlaySurfaceHandle,
        openvr_overlay::OverlaySurfaceHandle,
    )>,
    dashboard_surface: Option<surfaces::OverlaySurface>,
    tooltip_surface: Option<surfaces::OverlaySurface>,
    notification_surface: Option<surfaces::OverlaySurface>,
    splash_surface: Option<surfaces::OverlaySurface>,
    notice_surface: Option<surfaces::OverlaySurface>,
    mic_alpha: Option<f32>,
    mic_animating: bool,
    js_source: Option<Arc<str>>,
    surface_locale: String,
    mic_muted_rgba: Option<(Vec<u8>, u32, u32)>,
    mic_unmuted_rgba: Option<(Vec<u8>, u32, u32)>,
    #[cfg(windows)]
    d3d_seed: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_dashboard: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_tooltip: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_notifications: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_mic: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_splash: Option<openvr_overlay::D3d11Uploader>,
    #[cfg(windows)]
    uploader_desktop: Option<openvr_overlay::D3d11Uploader>,
    desktop_scale: [f32; 2],
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
impl LiveOpenVrSession {
    fn init_surface(
        js_source: Option<&str>,
        locale: &str,
        pixels: [u32; 2],
        label: &str,
        fallback: fn([u32; 2]) -> Result<surfaces::PanelSurface, String>,
    ) -> Option<surfaces::OverlaySurface> {
        if let Some(source) = js_source {
            match JsOverlayPanel::from_source(source.to_owned(), pixels, locale) {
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
    }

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
                h.hide()?;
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
                h.set_alpha(0.0)?;
                h.set_width(SPLASH_WIDTH_METERS)?;
                h.set_sort_order(SPLASH_SORT_ORDER)?;
                h.set_premultiplied(true)?;
                Ok(h)
            })
            .map_err(|e| log::warn!("create splash overlay handle failed: {e}"))
            .ok();

        let pointer_rgba = crate::image_loader::decode_png(POINTER_PNG)
            .map(|p| {
                let (w, h) = (p.width(), p.height());
                (p.take(), w, h)
            })
            .map_err(|e| log::warn!("decode pointer.png failed: {e}"))
            .ok();

        let init_pointer =
            |key: &CStr, name: &CStr| -> Option<openvr_overlay::OverlaySurfaceHandle> {
                host.find_or_create_overlay(key, name)
                    .and_then(|mut h| {
                        h.set_width(POINTER_WIDTH_METERS)?;
                        h.set_sort_order(POINTER_SORT_ORDER)?;
                        h.set_premultiplied(true)?;
                        if let Some((rgba, w, h_px)) = &pointer_rgba {
                            h.set_raw(rgba, *w, *h_px, 4)?;
                        }
                        let _ = h.hide();
                        Ok(h)
                    })
                    .map_err(|e| log::warn!("create pointer overlay handle failed: {e}"))
                    .ok()
            };
        let pointer_left = init_pointer(POINTER_LEFT_KEY, POINTER_LEFT_NAME);
        let pointer_right = init_pointer(POINTER_RIGHT_KEY, POINTER_RIGHT_NAME);

        let js_source: Option<Arc<str>> = config
            .overlay_bundle_path
            .as_deref()
            .filter(|path| path.is_file())
            .and_then(|path| {
                std::fs::read_to_string(path)
                    .map(Arc::from)
                    .map_err(|e| log::warn!("read JS overlay bundle {}: {e}", path.display()))
                    .ok()
            });

        let surface_locale = normalize_bcp47_locale(locale).to_owned();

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
            dashboard: None,
            tooltip,
            notifications,
            mic_mute,
            splash,
            pointer_left,
            pointer_right,
            pointer_visible: [false, false],
            next_desktop_tab_check: None,
            desktop_tab: None,
            dashboard_surface: None,
            tooltip_surface: None,
            notification_surface: None,
            splash_surface: None,
            notice_surface: None,
            mic_alpha: None,
            mic_animating: false,
            js_source,
            surface_locale,
            mic_muted_rgba,
            mic_unmuted_rgba,
            #[cfg(windows)]
            d3d_seed: None,
            #[cfg(windows)]
            uploader_dashboard: None,
            #[cfg(windows)]
            uploader_tooltip: None,
            #[cfg(windows)]
            uploader_notifications: None,
            #[cfg(windows)]
            uploader_mic: None,
            #[cfg(windows)]
            uploader_splash: None,
            #[cfg(windows)]
            uploader_desktop: None,
            desktop_scale: DESKTOP_NOTICE_PIXELS.map(|size| size as f32),
        })
    }

    fn refresh_desktop_tab(&mut self, config: &OverlayRuntimeConfig, now: Instant) {
        if self.next_desktop_tab_check.is_some_and(|at| now < at) {
            return;
        }
        self.next_desktop_tab_check = Some(now + Duration::from_secs(1));
        if !needs_desktop_tab(self.desktop_tab.is_some(), |key| {
            self.host.has_dashboard_tab(key)
        }) {
            self.desktop_tab = None;
        } else if self.desktop_tab.is_none() {
            self.desktop_scale = DESKTOP_NOTICE_PIXELS.map(|size| size as f32);
            self.desktop_tab = self
                .host
                .create_dashboard_overlay(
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
                .ok();
        }
    }

    fn ensure_dashboard_handle(&mut self) -> bool {
        if self.dashboard.is_some() {
            return true;
        }
        match self
            .host
            .create_overlay(DASHBOARD_OVERLAY_KEY, DASHBOARD_OVERLAY_NAME)
            .and_then(|h| {
                h.set_width(DASHBOARD_WIDTH_METERS)?;
                h.set_premultiplied(true)?;
                Ok(h)
            }) {
            Ok(h) => {
                self.dashboard = Some(h);
                true
            }
            Err(err) => {
                log::warn!("create dashboard overlay handle failed: {err}");
                false
            }
        }
    }

    fn ensure_dashboard_surface(
        &mut self,
        state: &OverlayAppState,
    ) -> Option<&mut surfaces::OverlaySurface> {
        if self.dashboard_surface.is_none() {
            self.dashboard_surface = Self::init_surface(
                self.js_source.as_deref(),
                &self.surface_locale,
                DASHBOARD_PIXELS,
                "dashboard",
                surfaces::PanelSurface::new::<surfaces::DashboardRoot>,
            );
            if let Some(surface) = &self.dashboard_surface {
                surface.push_dashboard(state);
            }
        }
        self.dashboard_surface.as_mut()
    }

    fn ensure_tooltip_surface(
        &mut self,
        state: &OverlayAppState,
        text: Option<String>,
    ) -> Option<&mut surfaces::OverlaySurface> {
        if self.tooltip_surface.is_none() {
            self.tooltip_surface = Self::init_surface(
                self.js_source.as_deref(),
                &self.surface_locale,
                TOOLTIP_PIXELS,
                "tooltip",
                surfaces::PanelSurface::new::<surfaces::TooltipRoot>,
            );
            if let Some(surface) = &self.tooltip_surface {
                surface.push_tooltip(state, text);
            }
        }
        self.tooltip_surface.as_mut()
    }

    fn prepare_notifications(&mut self, reply: &oneshot::Sender<Option<String>>) -> bool {
        let Some(handle) = &mut self.notifications else {
            return false;
        };
        if reply.is_closed() {
            return false;
        }
        if self.notification_surface.is_some() {
            return true;
        }
        let Some(surface) = Self::init_surface(
            self.js_source.as_deref(),
            &self.surface_locale,
            NOTIFICATION_PIXELS,
            "notification",
            surfaces::PanelSurface::new::<surfaces::NotificationRoot>,
        ) else {
            return false;
        };
        if reply.is_closed() || handle.show().is_err() {
            return false;
        }
        self.notification_surface = Some(surface);
        true
    }

    fn ensure_splash_surface(
        &mut self,
        state: &OverlayAppState,
    ) -> Option<&mut surfaces::OverlaySurface> {
        if self.splash_surface.is_none() {
            self.splash_surface = Self::init_surface(
                self.js_source.as_deref(),
                &self.surface_locale,
                SPLASH_PIXELS,
                "splash",
                surfaces::PanelSurface::new::<surfaces::SplashRoot>,
            );
            if let Some(surface) = &self.splash_surface {
                surface.push_splash(state);
            }
        }
        self.splash_surface.as_mut()
    }

    fn ensure_notice_surface(
        &mut self,
        state: &OverlayAppState,
    ) -> Option<&mut surfaces::OverlaySurface> {
        if self.notice_surface.is_none() {
            self.notice_surface = Self::init_surface(
                self.js_source.as_deref(),
                &self.surface_locale,
                DESKTOP_NOTICE_PIXELS,
                "dashboard notice",
                surfaces::PanelSurface::new::<surfaces::DashboardNoticeRoot>,
            );
            if let Some(surface) = &self.notice_surface {
                surface.push_dashboard_notice(state, None);
            }
        }
        self.notice_surface.as_mut()
    }

    fn rebuild_js_surfaces(&mut self, locale: &str) {
        let normalized = normalize_bcp47_locale(locale);
        self.surface_locale = normalized.to_owned();
        let Some(source) = self.js_source.as_deref() else {
            return;
        };
        let specs: [(&mut Option<surfaces::OverlaySurface>, [u32; 2], &str); 5] = [
            (&mut self.dashboard_surface, DASHBOARD_PIXELS, "dashboard"),
            (&mut self.tooltip_surface, TOOLTIP_PIXELS, "tooltip"),
            (
                &mut self.notification_surface,
                NOTIFICATION_PIXELS,
                "notification",
            ),
            (&mut self.splash_surface, SPLASH_PIXELS, "splash"),
            (
                &mut self.notice_surface,
                DESKTOP_NOTICE_PIXELS,
                "dashboard notice",
            ),
        ];
        for (slot, pixels, label) in specs {
            if slot.is_none() {
                continue;
            }
            match JsOverlayPanel::from_source(source.to_owned(), pixels, normalized) {
                Ok(panel) => *slot = Some(surfaces::OverlaySurface::Js(panel)),
                Err(err) => {
                    log::warn!(
                        "rebuild JS {label} NSH surface for locale '{normalized}' failed: {err}"
                    );
                }
            }
        }
    }

    fn hide_pointer_dots(&mut self) {
        if self.pointer_visible[0] {
            if let Some(handle) = &mut self.pointer_left {
                let _ = handle.hide();
            }
            self.pointer_visible[0] = false;
        }
        if self.pointer_visible[1] {
            if let Some(handle) = &mut self.pointer_right {
                let _ = handle.hide();
            }
            self.pointer_visible[1] = false;
        }
    }

    fn close_dashboard(&mut self) {
        self.hide_pointer_dots();
        self.dashboard_surface = None;
    }

    fn hide_dashboard(&mut self) {
        self.close_dashboard();
        self.dashboard = None;
        #[cfg(windows)]
        {
            self.uploader_dashboard = None;
        }
    }

    fn clear_desktop(&mut self) {
        if let Some((main, _)) = &mut self.desktop_tab {
            main.hide_keyboard();
            let _ = main.clear_texture();
        }
        self.notice_surface = None;
        #[cfg(windows)]
        {
            self.uploader_desktop = None;
        }
    }

    #[cfg(windows)]
    fn ensure_uploader<'a>(
        host: &openvr_overlay::MultiOverlayHost,
        d3d_seed: &mut Option<openvr_overlay::D3d11Uploader>,
        uploader: &'a mut Option<openvr_overlay::D3d11Uploader>,
        pixels: [u32; 2],
    ) -> Result<&'a mut openvr_overlay::D3d11Uploader, String> {
        match uploader {
            Some(existing) => {
                existing.resize(pixels)?;
                Ok(existing)
            }
            None => {
                let seed = match d3d_seed {
                    Some(seed) => seed,
                    None => {
                        let adapter = host.adapter_index()?;
                        let created = openvr_overlay::D3d11Uploader::for_adapter(adapter, [1, 1])?;
                        d3d_seed.insert(created)
                    }
                };
                let created = seed.clone_for_pixels(pixels)?;
                Ok(uploader.insert(created))
            }
        }
    }

    fn upload_rgba(
        #[cfg(windows)] host: &openvr_overlay::MultiOverlayHost,
        #[cfg(windows)] d3d_seed: &mut Option<openvr_overlay::D3d11Uploader>,
        #[cfg(windows)] uploader: &mut Option<openvr_overlay::D3d11Uploader>,
        handle: &mut openvr_overlay::OverlaySurfaceHandle,
        rgba: &[u8],
        pixels: [u32; 2],
    ) -> Result<(), String> {
        #[cfg(windows)]
        {
            let up = Self::ensure_uploader(host, d3d_seed, uploader, pixels)?;
            let tex = up.upload_rgba_single(rgba, handle.submitted_texture())?;
            handle.set_texture(tex)
        }
        #[cfg(not(windows))]
        {
            handle.set_raw(rgba, pixels[0], pixels[1], 4)
        }
    }

    fn render_and_upload_dashboard(&mut self, state: &OverlayAppState) -> bool {
        if !self.ensure_dashboard_handle() {
            return false;
        }
        if self.ensure_dashboard_surface(state).is_none() {
            return false;
        }
        let (Some(surface), Some(handle)) = (&mut self.dashboard_surface, &mut self.dashboard)
        else {
            return false;
        };
        let pixels = surface.pixels();
        match surface.surface_mut().render() {
            Ok(Some(rgba)) => {
                if let Err(err) = Self::upload_rgba(
                    #[cfg(windows)]
                    &self.host,
                    #[cfg(windows)]
                    &mut self.d3d_seed,
                    #[cfg(windows)]
                    &mut self.uploader_dashboard,
                    handle,
                    rgba,
                    pixels,
                ) {
                    log::warn!("dashboard texture upload failed: {err}");
                    surface.surface_mut().suspend();
                    return false;
                }
            }
            Ok(None) => {}
            Err(err) => {
                log::warn!("dashboard surface render failed: {err}");
                return false;
            }
        }
        true
    }
}

struct CommandWake(thread::Thread);

impl Wake for CommandWake {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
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
    openvr_ready: bool,
    interact_down: [bool; 2],
    interact_queue: VecDeque<[bool; 2]>,
    pending_open_dashboard: Option<(ControllerRole, Instant)>,
    shutdown: bool,
    shutdown_flag: Arc<AtomicBool>,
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
        let openvr_ready = !config.require_host_openvr_signal;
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
            openvr_ready,
            interact_down: [false, false],
            interact_queue: VecDeque::new(),
            pending_open_dashboard: None,
            shutdown: false,
            shutdown_flag: Arc::new(AtomicBool::new(false)),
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

    fn dashboard_poses(&self) -> (Option<HmdMatrix34>, [Option<HmdMatrix34>; 2]) {
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &self.openvr {
            let (head, hands) = session.host.dashboard_poses();
            return (
                head.or(self.simulated_head_pose),
                [0, 1].map(|i| hands[i].or(self.simulated_hand_poses[i])),
            );
        }
        (self.simulated_head_pose, self.simulated_hand_poses)
    }

    fn release_desktop(&mut self) {
        self.desktop_mirror = None;
        self.next_mirror_attempt = None;
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            session.clear_desktop();
        }
    }

    fn drop_openvr(&mut self, retry_after: Option<Instant>) {
        self.release_desktop();
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        {
            self.openvr = None;
        }
        self.interact_down = [false, false];
        self.interact_queue.clear();
        self.pending_open_dashboard = None;
        self.dashboard.force_close();
        self.tooltip.force_hide();
        self.notifications = NotificationOverlayController::new();
        self.mic_mute.reset_uploaded_state();
        self.splash.reset();
        self.next_openvr_attempt = retry_after;
    }

    fn try_open_dashboard_now(&mut self, role: ControllerRole) -> bool {
        let (head, hands) = self.dashboard_poses();
        let hand = match role {
            ControllerRole::Left => hands[0],
            ControllerRole::Right => hands[1],
        };
        let Some(transform) = self.dashboard.open(head.as_ref(), hand.as_ref()) else {
            return false;
        };
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if !session.render_and_upload_dashboard(&self.latest_state) {
                session.hide_dashboard();
                self.dashboard.force_close();
                return false;
            }
            if let Some(handle) = &session.dashboard {
                if let Err(err) = handle.set_alpha(1.0) {
                    log::warn!("reset dashboard alpha failed: {err}");
                }
                if let Err(err) = handle
                    .set_transform_absolute(openvr_overlay::TRACKING_UNIVERSE_STANDING, &transform)
                {
                    log::warn!("set dashboard transform failed: {err}");
                }
            }
            let shown = if let Some(handle) = &mut session.dashboard {
                match handle.show() {
                    Ok(()) => true,
                    Err(err) => {
                        log::warn!("show dashboard overlay failed: {err}");
                        false
                    }
                }
            } else {
                false
            };
            if !shown {
                session.hide_dashboard();
                self.dashboard.force_close();
                return false;
            }
            session.host.trigger_haptic_pulse(role.into(), 65535);
        }
        self.pending_open_dashboard = None;
        self.tooltip.force_hide();
        let _ = transform;
        true
    }

    fn close_dashboard(&mut self, now: Instant) {
        self.pending_open_dashboard = None;
        if self.dashboard.close(now) {
            self.tooltip.force_hide();
            #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
            if let Some(session) = &mut self.openvr {
                session.close_dashboard();
            }
        }
    }

    fn drain_commands(&mut self, now: Instant, waker: &Waker) {
        let mut cx = Context::from_waker(waker);
        while let Poll::Ready(Some(cmd)) = self.cmd_rx.poll_recv(&mut cx) {
            match cmd {
                OverlayCommand::OpenDashboard { role } => {
                    if !self.try_open_dashboard_now(role) && self.enabled {
                        self.pending_open_dashboard =
                            Some((role, now + PENDING_OPEN_DASHBOARD_TIMEOUT));
                        self.next_openvr_attempt = None;
                    }
                }
                OverlayCommand::CloseDashboard => self.close_dashboard(now),
                OverlayCommand::ToggleDashboard { role } => {
                    if self.dashboard.is_open() {
                        self.close_dashboard(now);
                        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
                        if let Some(session) = &self.openvr {
                            session.host.trigger_haptic_pulse(role.into(), 65535);
                        }
                    } else if !self.try_open_dashboard_now(role) && self.enabled {
                        self.pending_open_dashboard =
                            Some((role, now + PENDING_OPEN_DASHBOARD_TIMEOUT));
                        self.next_openvr_attempt = None;
                    }
                }
                OverlayCommand::ShowTooltip { text } => {
                    if self.dashboard.is_open() {
                        self.tooltip.set_text(text, now);
                    }
                }
                OverlayCommand::AddNotification {
                    id,
                    message,
                    duration,
                    immediate,
                    reply,
                } => {
                    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
                    let ready = self
                        .openvr
                        .as_mut()
                        .is_some_and(|session| session.prepare_notifications(&reply));
                    #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
                    let ready = false;
                    let accepted = ready.then(|| {
                        self.notifications
                            .add_notification_with_options(id, message, duration, immediate, now)
                    });
                    let _ = reply.send(accepted);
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
                        let _ = handle.set_alpha(0.0);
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
                OverlayCommand::SetOpenVrActive(active) => {
                    self.openvr_ready = active;
                    if active {
                        self.next_openvr_attempt = None;
                    } else {
                        self.drop_openvr(None);
                    }
                }
                OverlayCommand::ReleaseOpenVr { ack } => {
                    self.openvr_ready = false;
                    self.drop_openvr(None);
                    let _ = ack.send(());
                }
                OverlayCommand::SetInteractState {
                    left_down,
                    right_down,
                } => {
                    let next = [left_down, right_down];
                    let last = self
                        .interact_queue
                        .back()
                        .copied()
                        .unwrap_or(self.interact_down);
                    if next != last {
                        if self.interact_queue.len() >= 8
                            && let Some(oldest) = self.interact_queue.pop_front()
                        {
                            self.interact_down = oldest;
                        }
                        self.interact_queue.push_back(next);
                    }
                }
                OverlayCommand::SetDesktopMirrorEnabled(enabled) => {
                    self.config.desktop_mirror_enabled = enabled;
                    if !enabled {
                        self.release_desktop();
                        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
                        if let Some(session) = &mut self.openvr {
                            session.desktop_tab = None;
                            session.next_desktop_tab_check = None;
                        }
                    }
                }
                OverlayCommand::SetDesktopMirrorTargetPid(pid) => {
                    self.config.desktop_mirror_pid = pid;
                    self.release_desktop();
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
                let next_locale = self.latest_state.locale.trim();
                if !next_locale.is_empty() {
                    let normalized = normalize_bcp47_locale(next_locale);
                    if normalized != session.surface_locale {
                        session.rebuild_js_surfaces(normalized);
                        if let Some(surface) = &session.tooltip_surface {
                            surface.push_tooltip(
                                &self.latest_state,
                                self.tooltip.text().map(str::to_owned),
                            );
                        }
                        if let Some(surface) = &session.notification_surface {
                            surface.push_notifications(
                                &self.latest_state,
                                &self.notifications.queue().visible(),
                            );
                        }
                    }
                }
                if let Some(surface) = &session.dashboard_surface {
                    surface.push_dashboard(&self.latest_state);
                }
                if let Some(surface) = &session.splash_surface {
                    surface.push_splash(&self.latest_state);
                }
                if let Some(surface) = &session.notice_surface {
                    surface.push_dashboard_notice(&self.latest_state, None);
                }
                if let Some(show) = vis
                    && let Some(handle) = &mut session.mic_mute
                {
                    let res = if show {
                        handle.show()
                    } else {
                        self.mic_mute.reset_uploaded_state();
                        session.mic_animating = false;
                        let _ = handle.clear_texture();
                        #[cfg(windows)]
                        {
                            session.uploader_mic = None;
                        }
                        handle.hide()
                    };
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
        if !self.enabled || !self.openvr_ready || self.openvr.is_some() {
            return;
        }
        if self.next_openvr_attempt.is_some_and(|at| now < at) {
            return;
        }
        match LiveOpenVrSession::connect(&self.config, &self.latest_state.locale) {
            Ok(mut session) => {
                log::info!("OpenVR overlay session active");
                self.mic_mute.reset_uploaded_state();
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
                let retry_delay = if self.pending_open_dashboard.is_some() {
                    self.config
                        .retry_interval
                        .min(PENDING_OPENVR_RETRY_INTERVAL)
                } else {
                    self.config.retry_interval
                };
                self.next_openvr_attempt = Some(now + retry_delay);
            }
        }
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    fn tick_desktop_mirror(&mut self, now: Instant) {
        if !cfg!(windows) || !self.config.desktop_mirror_enabled {
            return;
        }
        let Some(session) = &mut self.openvr else {
            return;
        };
        let Some((tab_main, _)) = &mut session.desktop_tab else {
            session.refresh_desktop_tab(&self.config, now);
            return;
        };
        if !session.host.is_dashboard_visible() || !tab_main.is_active_dashboard() {
            if self.desktop_mirror.is_some()
                || session.notice_surface.is_some()
                || self.next_mirror_attempt.is_some()
            {
                let _ = tab_main.poll_dashboard_input(false, session.desktop_scale, |_| {});
                self.release_desktop();
            } else {
                session.refresh_desktop_tab(&self.config, now);
            }
            return;
        }
        let (ray, scroll) = tab_main.poll_dashboard_input(true, session.desktop_scale, |_key| {
            #[cfg(windows)]
            if let Some(mirror) = &mut self.desktop_mirror {
                mirror.keyboard_input(_key);
            }
        });
        if self.desktop_mirror.is_none() && self.next_mirror_attempt.is_none_or(|at| now >= at) {
            let pid = self
                .config
                .desktop_mirror_pid
                .unwrap_or_else(std::process::id);
            #[cfg(windows)]
            let opened = LiveOpenVrSession::ensure_uploader(
                &session.host,
                &mut session.d3d_seed,
                &mut session.uploader_desktop,
                [1, 1],
            )
            .and_then(|up| DesktopMirror::open_for_overlay(pid, up));
            #[cfg(not(windows))]
            let opened = DesktopMirror::open_pid(pid);
            match opened {
                Ok(mirror) => {
                    session.clear_desktop();
                    self.desktop_mirror = Some(mirror);
                    self.next_mirror_attempt = None;
                }
                Err(err) => {
                    log::debug!("desktop mirror window unavailable: {err}");
                    self.next_mirror_attempt = Some(now + Duration::from_secs(1));
                }
            }
        }
        let Some(mirror) = &mut self.desktop_mirror else {
            let notice_scale = DESKTOP_NOTICE_PIXELS.map(|size| size as f32);
            if session.desktop_scale != notice_scale {
                session.desktop_scale = notice_scale;
                if let Some((tab_main, _)) = &mut session.desktop_tab {
                    let _ = tab_main.set_mouse_scale(notice_scale);
                }
            }
            let _ = session.ensure_notice_surface(&self.latest_state);
            if let (Some((tab_main, _)), Some(notice)) =
                (&mut session.desktop_tab, &mut session.notice_surface)
            {
                notice.surface_mut().point([ray, None], true);
                let pixels = notice.pixels();
                match notice.surface_mut().render() {
                    Ok(Some(rgba)) => {
                        if let Err(err) = LiveOpenVrSession::upload_rgba(
                            #[cfg(windows)]
                            &session.host,
                            #[cfg(windows)]
                            &mut session.d3d_seed,
                            #[cfg(windows)]
                            &mut session.uploader_desktop,
                            tab_main,
                            rgba,
                            pixels,
                        ) {
                            log::warn!("dashboard notice texture upload failed: {err}");
                        }
                    }
                    Ok(None) => {}
                    Err(err) => log::warn!("dashboard notice surface render failed: {err}"),
                }
                for action in notice.drain_actions() {
                    if let Some(sink) = &self.config.action_sink {
                        sink(action);
                    }
                }
            }
            return;
        };
        let Some((tab_main, _)) = &mut session.desktop_tab else {
            return;
        };
        #[cfg(windows)]
        mirror.sync_keyboard(tab_main, now);
        if let Err(err) = mirror.pointer(
            ray.and_then(|r| r.point),
            ray.is_some_and(|r| r.down),
            scroll,
        ) {
            log::warn!("desktop mirror pointer forwarding failed: {err}");
            self.release_desktop();
            self.next_mirror_attempt = Some(now + Duration::from_secs(1));
            return;
        }
        match mirror.submit_frame(tab_main) {
            Ok(Some([width, height])) => {
                let next_scale = [width as f32, height as f32];
                if next_scale != session.desktop_scale {
                    session.desktop_scale = next_scale;
                    let _ = tab_main.set_mouse_scale(next_scale);
                }
            }
            Ok(None) => {}
            Err(err) => {
                log::warn!("desktop mirror frame capture failed: {err}");
                self.release_desktop();
                self.next_mirror_attempt = Some(now + Duration::from_secs(1));
            }
        }
    }

    /// Execute one deterministic runtime tick at timestamp `now`.
    ///
    /// Returns `true` while the runtime should continue running and `false` once shut down.
    pub fn step(&mut self, now: Instant) -> bool {
        self.step_with_waker(now, Waker::noop())
    }

    fn step_with_waker(&mut self, now: Instant, waker: &Waker) -> bool {
        if self.shutdown_flag.load(Ordering::Acquire) {
            self.shutdown = true;
            return false;
        }
        self.drain_commands(now, waker);
        if self.shutdown || self.shutdown_flag.load(Ordering::Acquire) {
            self.shutdown = true;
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

        if let Some((role, deadline)) = self.pending_open_dashboard {
            if now > deadline {
                self.pending_open_dashboard = None;
            } else {
                let _ = self.try_open_dashboard_now(role);
            }
        }

        let dashboard_closed = self.dashboard.tick(now);
        let (head, controller_poses) = if self.dashboard.is_open() {
            self.dashboard_poses()
        } else {
            let follow = self.tooltip.is_shown()
                || self.notifications.is_following(now)
                || self.splash.is_active()
                || self.splash.scheduled_at.is_some_and(|at| now >= at);
            let head = if follow {
                self.current_head_pose()
            } else {
                None
            };
            (head, [None, None])
        };
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let _ = controller_poses;
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if dashboard_closed {
                session.hide_dashboard();
            }
            if let DashboardPhase::Closing { close_at, .. } = self.dashboard.phase()
                && let Some(handle) = &session.dashboard
            {
                let total = self.config.dashboard_close_delay.as_secs_f32();
                let alpha = if total > 0.0 {
                    (close_at.saturating_duration_since(now).as_secs_f32() / total).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let _ = handle.set_alpha(alpha);
            }
            if self.dashboard.is_open() {
                let mut hit_uvs: [Option<[f32; 2]>; 2] = [None, None];
                let has_pose = [controller_poses[0].is_some(), controller_poses[1].is_some()];
                let mut hit_transforms: [Option<HmdMatrix34>; 2] = [None, None];
                if let Some(dash_handle) = &session.dashboard {
                    let overlay_transform = self.dashboard.transform();
                    for (idx, pose_opt) in controller_poses.iter().enumerate() {
                        let pointer_handle = if idx == 0 {
                            &mut session.pointer_left
                        } else {
                            &mut session.pointer_right
                        };
                        let hit = pose_opt.and_then(|pose| {
                            let params = controller_ray_params(&pose);
                            let res = dash_handle.compute_intersection(&params)?;
                            ((0.0..=1.0).contains(&res.uv[0]) && (0.0..=1.0).contains(&res.uv[1]))
                                .then_some(res)
                        });
                        if let Some(res) = hit {
                            hit_uvs[idx] = Some([res.uv[0], 1.0 - res.uv[1]]);
                            if let Some(ov_tf) = overlay_transform {
                                let hit_transform = overlay_hit_transform(&ov_tf, res.point);
                                hit_transforms[idx] = Some(hit_transform);
                                let dot_transform = pointer_dot_transform(&hit_transform);
                                if let Some(ptr_handle) = pointer_handle {
                                    let _ = ptr_handle.set_transform_absolute(
                                        openvr_overlay::TRACKING_UNIVERSE_STANDING,
                                        &dot_transform,
                                    );
                                    if !session.pointer_visible[idx] && ptr_handle.show().is_ok() {
                                        session.pointer_visible[idx] = true;
                                    }
                                }
                            }
                        } else if session.pointer_visible[idx] {
                            if let Some(ptr_handle) = pointer_handle {
                                let _ = ptr_handle.hide();
                            }
                            session.pointer_visible[idx] = false;
                        }
                    }
                }
                let build_rays = |down: [bool; 2]| -> [Option<openvr_overlay::Ray>; 2] {
                    [0, 1].map(|idx| {
                        if let Some(uv) = hit_uvs[idx] {
                            Some(openvr_overlay::Ray {
                                point: Some(uv),
                                down: down[idx],
                            })
                        } else if has_pose[idx] {
                            Some(openvr_overlay::Ray {
                                point: None,
                                down: down[idx],
                            })
                        } else {
                            None
                        }
                    })
                };
                let mut active_hand = None;
                if self.interact_queue.is_empty() {
                    active_hand = session.dashboard_surface.as_mut().and_then(|surface| {
                        surface
                            .surface_mut()
                            .point(build_rays(self.interact_down), false)
                    });
                } else {
                    while let Some(state) = self.interact_queue.pop_front() {
                        self.interact_down = state;
                        active_hand = session.dashboard_surface.as_mut().and_then(|surface| {
                            surface.surface_mut().point(build_rays(state), false)
                        });
                    }
                }
                let preferred_hit = active_hand
                    .and_then(|(hand, _)| hit_transforms[hand])
                    .or_else(|| {
                        if self.interact_down[1] {
                            hit_transforms[1].or(hit_transforms[0])
                        } else {
                            hit_transforms[0].or(hit_transforms[1])
                        }
                    });
                if let Some(hit_transform) = preferred_hit {
                    self.tooltip.set_hit_transform(&hit_transform);
                }
            } else if session.pointer_visible.iter().any(|&v| v) {
                session.hide_pointer_dots();
            }
            if self.dashboard.is_open() {
                let _ = session.render_and_upload_dashboard(&self.latest_state);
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
                match action.get("type").and_then(|v| v.as_str()) {
                    Some("closeDashboard") => {
                        self.close_dashboard(now);
                        continue;
                    }
                    Some("showTooltip") => {
                        if !self.dashboard.is_open() {
                            continue;
                        }
                        let text = action
                            .get("text")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.trim().is_empty())
                            .map(str::to_owned);
                        self.tooltip.set_text(text, now);
                        continue;
                    }
                    _ => {}
                }
                if let Some(sink) = &self.config.action_sink {
                    sink(action);
                }
            }
        }
        if let Some(latest) = self.interact_queue.pop_back() {
            self.interact_down = latest;
            self.interact_queue.clear();
        }
        let _ = dashboard_closed;

        // 2. Tooltip overlay
        let tip_update = self.tooltip.tick(head.as_ref(), now);
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let _ = tip_update;
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if self.tooltip.is_shown() {
                if session.tooltip_surface.is_none() {
                    let _ = session.ensure_tooltip_surface(
                        &self.latest_state,
                        self.tooltip.text().map(str::to_owned),
                    );
                } else if tip_update.text_changed
                    && let Some(surface) = &session.tooltip_surface
                {
                    surface
                        .push_tooltip(&self.latest_state, self.tooltip.text().map(str::to_owned));
                }
            }
            if let Some(handle) = &mut session.tooltip {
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
                                &mut session.d3d_seed,
                                #[cfg(windows)]
                                &mut session.uploader_tooltip,
                                handle,
                                rgba,
                                pixels,
                            );
                        }
                        Ok(None) => {}
                        Err(err) => log::warn!("tooltip surface render failed: {err}"),
                    }
                }
                if let Some(show) = tip_update.visibility_changed {
                    let _ = if show { handle.show() } else { handle.hide() };
                }
            }
            if tip_update.visibility_changed == Some(false) {
                if let Some(handle) = &mut session.tooltip {
                    let _ = handle.clear_texture();
                }
                session.tooltip_surface = None;
                #[cfg(windows)]
                {
                    session.uploader_tooltip = None;
                }
            }
        }

        // 3. Notification overlay
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        let live_notif_transform = self.openvr.as_ref().and_then(|s| {
            if !self.notifications.is_following(now) {
                return None;
            }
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
            let queue_empty = self.notifications.queue().is_empty();
            if notif_update.changed
                && !queue_empty
                && let Some(surface) = &session.notification_surface
            {
                surface
                    .push_notifications(&self.latest_state, &self.notifications.queue().visible());
            }
            if let Some(handle) = &mut session.notifications {
                if let Some(transform) = notif_update.transform {
                    let _ = handle.set_transform_absolute(
                        openvr_overlay::TRACKING_UNIVERSE_STANDING,
                        &transform,
                    );
                }
                if !queue_empty {
                    if let Some(surface) = &mut session.notification_surface {
                        let pixels = surface.pixels();
                        match surface.surface_mut().render() {
                            Ok(Some(rgba)) => {
                                if let Err(err) = LiveOpenVrSession::upload_rgba(
                                    #[cfg(windows)]
                                    &session.host,
                                    #[cfg(windows)]
                                    &mut session.d3d_seed,
                                    #[cfg(windows)]
                                    &mut session.uploader_notifications,
                                    handle,
                                    rgba,
                                    pixels,
                                ) {
                                    log::warn!("notification texture upload failed: {err}");
                                }
                            }
                            Ok(None) => {}
                            Err(err) => log::warn!("notification surface render failed: {err}"),
                        }
                    }
                } else if notif_update.changed {
                    let _ = handle.hide();
                    let _ = handle.clear_texture();
                    session.notification_surface = None;
                    #[cfg(windows)]
                    {
                        session.uploader_notifications = None;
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
                            &mut session.d3d_seed,
                            #[cfg(windows)]
                            &mut session.uploader_mic,
                            handle,
                            rgba,
                            [*w, *h],
                        );
                    }
                }
                session.mic_animating =
                    mic_frame.width_meters.is_some() || session.mic_alpha != Some(mic_frame.alpha);
                if session.mic_alpha != Some(mic_frame.alpha)
                    && handle.set_alpha(mic_frame.alpha).is_ok()
                {
                    session.mic_alpha = Some(mic_frame.alpha);
                }
                if let Some(width) = mic_frame.width_meters {
                    let _ = handle.set_width(width);
                }
            }
            let _ = mic_frame;
        }

        // 5. Splash overlay
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        let live_splash_transform = self.openvr.as_ref().and_then(|s| {
            if !self.splash.is_active() {
                return None;
            }
            s.splash
                .as_ref()
                .and_then(|h| h.get_transform_absolute().ok().map(|(_, m)| m))
        });
        #[cfg(not(all(feature = "panel", any(windows, target_os = "linux"))))]
        let live_splash_transform: Option<HmdMatrix34> = None;

        let splash_update = self
            .splash
            .tick(head.as_ref(), live_splash_transform.as_ref(), now);
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if let Some(session) = &mut self.openvr {
            if self.splash.is_active() {
                let _ = session.ensure_splash_surface(&self.latest_state);
            }
            if let Some(handle) = &mut session.splash {
                if self.splash.is_active() {
                    let _ = handle.set_alpha(splash_update.alpha);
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
                                &mut session.d3d_seed,
                                #[cfg(windows)]
                                &mut session.uploader_splash,
                                handle,
                                rgba,
                                pixels,
                            );
                        }
                        Ok(None) => {}
                        Err(err) => log::warn!("splash surface render failed: {err}"),
                    }
                }
                if let Some(show) = splash_update.visibility_changed {
                    let _ = if show {
                        handle.show()
                    } else {
                        let _ = handle.hide();
                        handle.clear_texture()
                    };
                }
            }
            if splash_update.visibility_changed == Some(false) {
                session.splash_surface = None;
                #[cfg(windows)]
                {
                    session.uploader_splash = None;
                }
            }
        }
        let _ = splash_update;

        // 6. SteamVR Dashboard Desktop Mirror
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        self.tick_desktop_mirror(now);

        true
    }

    fn needs_active_tick(&self) -> bool {
        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        if self
            .openvr
            .as_ref()
            .is_some_and(|session| session.mic_animating || session.notice_surface.is_some())
        {
            return true;
        }
        self.dashboard.is_visible()
            || self.tooltip.is_shown()
            || self.splash.is_active()
            || !self.notifications.queue().is_empty()
            || self.desktop_mirror.is_some()
    }

    /// Run the overlay tick loop on the current thread until [`OverlayCommand::Shutdown`].
    pub fn run_blocking(&mut self) {
        let waker = Waker::from(Arc::new(CommandWake(thread::current())));
        while self.step_with_waker(Instant::now(), &waker) {
            if self.cmd_rx.is_closed() && self.cmd_rx.is_empty() {
                break;
            }
            if self.needs_active_tick() {
                thread::sleep(self.config.active_tick_interval);
            } else if !self.cmd_rx.is_empty() {
                continue;
            } else if !self.enabled || !self.openvr_ready {
                thread::park();
            } else {
                thread::park_timeout(self.config.idle_tick_interval);
            }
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
        let shutdown_flag = Arc::new(AtomicBool::new(false));
        let thread_shutdown = Arc::clone(&shutdown_flag);
        let join = std::thread::Builder::new()
            .name("oyasumi-vr-overlay".into())
            .spawn(move || {
                let mut runtime = OverlayRuntime::new(config, state_rx, cmd_rx);
                runtime.shutdown_flag = thread_shutdown;
                runtime.run_blocking();
            })
            .map_err(|e| format!("spawn overlay runtime thread: {e}"))?;
        Ok(OverlayRuntimeHandle {
            command_tx: cmd_tx,
            shutdown_flag,
            join: Some(join),
        })
    }
}

/// Thread-safe handle to a spawned [`OverlayRuntime`] thread.
pub struct OverlayRuntimeHandle {
    command_tx: mpsc::Sender<OverlayCommand>,
    shutdown_flag: Arc<AtomicBool>,
    join: Option<std::thread::JoinHandle<()>>,
}

impl OverlayRuntimeHandle {
    pub fn command_sender(&self) -> mpsc::Sender<OverlayCommand> {
        self.command_tx.clone()
    }

    pub fn try_send(
        &self,
        cmd: OverlayCommand,
    ) -> Result<(), mpsc::error::TrySendError<OverlayCommand>> {
        self.command_tx.try_send(cmd)
    }

    /// Request shutdown and wait for the overlay thread to exit cleanly.
    pub fn shutdown(mut self) {
        self.shutdown_flag.store(true, Ordering::Release);
        let _ = self.command_tx.try_send(OverlayCommand::Shutdown);
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

impl Drop for OverlayRuntimeHandle {
    fn drop(&mut self) {
        self.shutdown_flag.store(true, Ordering::Release);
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
        cmd_tx
            .try_send(OverlayCommand::SetMicrophoneActive(true))
            .unwrap();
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

        // The tooltip belongs to the panel, not its fading texture.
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
        assert!(!snap.tooltip_shown);
        assert!(rt.step(t0 + Duration::from_millis(240)));
        let snap = rt.snapshot();
        assert!(!snap.dashboard_open);
        assert!(!snap.dashboard_closing);
        assert!(!snap.tooltip_shown);

        // Offline notifications must not be replayed after reconnect.
        let (reply_tx, mut reply_rx) = oneshot::channel();
        cmd_tx
            .try_send(OverlayCommand::AddNotification {
                id: None,
                message: "Sleep Mode Enabled".into(),
                duration: Some(Duration::from_millis(500)),
                immediate: false,
                reply: reply_tx,
            })
            .unwrap();
        assert!(rt.step(t0 + Duration::from_millis(1100)));
        assert_eq!(reply_rx.try_recv().unwrap(), None);
        assert!(rt.snapshot().active_notifications.is_empty());

        // 4. Splash shows and expires after 7.6s.
        cmd_tx.try_send(OverlayCommand::ShowSplash).unwrap();
        assert!(rt.step(t0 + Duration::from_millis(1700)));
        assert!(rt.snapshot().splash_active);
        assert!(rt.step(t0 + Duration::from_millis(9400)));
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

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    #[test]
    fn desktop_tab_yields_to_steam_and_returns_when_another_game_takes_over() {
        let steam = c"valve.steam.desktopgame.2538150";
        let original = c"co.raphii.oyasumivr:MainDashboard";
        assert!(!needs_desktop_tab(false, |key| key == steam));
        assert!(!needs_desktop_tab(true, |key| key == steam || key == original));
        let other_game = c"valve.steam.desktopgame.4296960";
        assert!(needs_desktop_tab(false, |key| key == other_game));
        assert!(!needs_desktop_tab(false, |key| key == original));
        assert!(needs_desktop_tab(true, |key| key == original));
    }

    #[test]
    fn toggling_during_fade_dismisses_old_tooltips_and_returns_to_idle() {
        let (_state_tx, state_rx) = state_channel();
        let (tx, rx) = command_channel(8);
        let cfg = OverlayRuntimeConfig {
            enabled: false,
            ..Default::default()
        };
        let fade = cfg.dashboard_close_delay;
        let mut rt = OverlayRuntime::new(cfg, state_rx, rx);
        rt.set_simulated_poses(Some(head_at(0.0, 1.6, 0.0)), None, None);
        let mut now = Instant::now();
        for role in [ControllerRole::Right, ControllerRole::Left] {
            tx.try_send(OverlayCommand::ToggleDashboard { role })
                .unwrap();
            tx.try_send(OverlayCommand::ShowTooltip {
                text: Some("Brightness".into()),
            })
            .unwrap();
            assert!(rt.step(now));
            assert!(rt.dashboard.is_open() && rt.tooltip.is_shown());

            tx.try_send(OverlayCommand::ToggleDashboard { role })
                .unwrap();
            tx.try_send(OverlayCommand::ShowTooltip {
                text: Some("Late hover".into()),
            })
            .unwrap();
            assert!(rt.step(now));
            assert!(rt.dashboard.is_closing());
            assert!(!rt.tooltip.is_shown());
            now += fade / 2;
        }
        assert!(rt.step(now + fade));
        assert!(!rt.needs_active_tick());
    }

    #[test]
    fn notifications_keep_idle_menu_at_frame_rate_only_until_expiry() {
        let now = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (_cmd_tx, cmd_rx) = command_channel(1);
        let cfg = OverlayRuntimeConfig {
            enabled: false,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        assert!(!rt.needs_active_tick());
        let id =
            rt.notifications
                .add_notification("Sleep mode", Some(Duration::from_millis(500)), now);
        assert!(rt.step(now));
        assert!(rt.needs_active_tick());
        assert_eq!(rt.snapshot().active_notifications[0].id, id);
        assert!(rt.step(now + Duration::from_millis(500)));
        assert!(rt.snapshot().active_notifications.is_empty());
        assert!(!rt.needs_active_tick());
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

    #[test]
    fn controller_role_deserializes_case_aliases() {
        for (raw, expected) in [
            ("\"left\"", ControllerRole::Left),
            ("\"Left\"", ControllerRole::Left),
            ("\"LEFT\"", ControllerRole::Left),
            ("\"right\"", ControllerRole::Right),
            ("\"Right\"", ControllerRole::Right),
            ("\"RIGHT\"", ControllerRole::Right),
        ] {
            let parsed: ControllerRole =
                serde_json::from_str(raw).unwrap_or_else(|e| panic!("parse {raw}: {e}"));
            assert_eq!(parsed, expected);
        }
        assert_eq!(
            serde_json::to_string(&ControllerRole::Left).unwrap(),
            "\"left\""
        );
        assert_eq!(
            serde_json::to_string(&ControllerRole::Right).unwrap(),
            "\"right\""
        );
    }

    #[test]
    fn openvr_active_signal_gates_connection_and_drops_state_on_false() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);

        let cfg = OverlayRuntimeConfig {
            enabled: true,
            require_host_openvr_signal: true,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        let head = head_at(0.0, 1.6, 0.0);
        rt.set_simulated_poses(Some(head), None, None);

        // Host has not signaled OpenVR active yet: no connection attempt should be scheduled.
        assert!(!rt.openvr_ready);
        assert!(rt.step(t0));
        assert!(rt.next_openvr_attempt.is_none());
        assert!(!rt.snapshot().openvr_connected);

        // Open overlays and set interact state, then signal OpenVR inactive.
        cmd_tx
            .try_send(OverlayCommand::SetOpenVrActive(true))
            .unwrap();
        cmd_tx
            .try_send(OverlayCommand::OpenDashboard {
                role: ControllerRole::Left,
            })
            .unwrap();
        cmd_tx
            .try_send(OverlayCommand::ShowTooltip {
                text: Some("Tip".into()),
            })
            .unwrap();
        cmd_tx.try_send(OverlayCommand::ShowSplash).unwrap();
        cmd_tx
            .try_send(OverlayCommand::SetInteractState {
                left_down: true,
                right_down: false,
            })
            .unwrap();
        assert!(rt.step(t0 + Duration::from_millis(10)));
        assert!(rt.openvr_ready);
        assert!(rt.snapshot().dashboard_open);
        assert!(rt.snapshot().tooltip_shown);
        assert!(rt.snapshot().splash_active);
        assert_eq!(rt.interact_down, [true, false]);
        rt.notifications.add_notification("In session", None, t0);
        assert!(rt.needs_active_tick());

        cmd_tx
            .try_send(OverlayCommand::SetOpenVrActive(false))
            .unwrap();
        assert!(rt.step(t0 + Duration::from_millis(20)));
        let snap = rt.snapshot();
        assert!(!rt.openvr_ready);
        assert!(rt.next_openvr_attempt.is_none());
        assert!(!snap.openvr_connected);
        assert!(!snap.dashboard_open);
        assert!(!snap.dashboard_closing);
        assert!(!snap.tooltip_shown);
        assert!(!snap.splash_active);
        assert!(snap.active_notifications.is_empty());
        assert!(!rt.needs_active_tick());
        assert_eq!(rt.interact_down, [false, false]);
    }

    #[test]
    fn set_interact_state_command_updates_both_hands() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);

        let cfg = OverlayRuntimeConfig {
            enabled: false,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        assert_eq!(rt.interact_down, [false, false]);

        for (left_down, right_down) in [(true, false), (true, true), (false, true), (false, false)]
        {
            cmd_tx
                .try_send(OverlayCommand::SetInteractState {
                    left_down,
                    right_down,
                })
                .unwrap();
            assert!(rt.step(t0));
            assert_eq!(rt.interact_down, [left_down, right_down]);
        }
    }

    #[test]
    fn controller_ray_params_and_overlay_hit_transform_match_geometry() {
        let approx = |a: f32, b: f32| (a - b).abs() < 1e-5;

        let pose = Mat4::from_translation(1.0, 1.5, -0.4).to_hmd_matrix34();
        let (source, direction) = controller_ray_origin_direction(&pose);
        assert!(approx(source[0], 1.0) && approx(source[1], 1.5) && approx(source[2], -0.4));
        let (sin_a, cos_a) = 345.0f32.sin_cos();
        assert!(approx(direction[0], 0.0));
        assert!(approx(direction[1], sin_a));
        assert!(approx(direction[2], -cos_a));
        let dir_len = Vec3::from_array(direction).length();
        assert!(approx(dir_len, 1.0));

        // Rotate controller 90 deg CCW around +Y: unrotated (0, sin_a, -cos_a) maps to (-cos_a, sin_a, 0).
        let rotated_pose = Mat4::from_rotation_y(std::f32::consts::FRAC_PI_2)
            .with_translation(Vec3::new(-0.2, 1.1, 0.3))
            .to_hmd_matrix34();
        let (rot_src, rot_dir) = controller_ray_origin_direction(&rotated_pose);
        assert!(approx(rot_src[0], -0.2) && approx(rot_src[1], 1.1) && approx(rot_src[2], 0.3));
        assert!(approx(rot_dir[0], -cos_a));
        assert!(approx(rot_dir[1], sin_a));
        assert!(approx(rot_dir[2], 0.0));

        #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
        {
            let params = controller_ray_params(&rotated_pose);
            assert_eq!(params.source, rot_src);
            assert_eq!(params.direction, rot_dir);
            assert_eq!(params.origin, openvr_overlay::TRACKING_UNIVERSE_STANDING);
        }

        let overlay_tf = Mat4::from_rotation_y(0.7)
            .with_translation(Vec3::new(0.5, 1.4, -1.2))
            .to_hmd_matrix34();
        let hit_point = [0.25, 1.35, -0.8];
        let hit_tf = overlay_hit_transform(&overlay_tf, hit_point);
        for row in 0..3 {
            for col in 0..3 {
                assert_eq!(hit_tf[row][col], overlay_tf[row][col]);
            }
            assert_eq!(hit_tf[row][3], hit_point[row]);
        }
    }

    #[test]
    fn release_openvr_sends_ack_and_clears_ready_flag() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);
        let cfg = OverlayRuntimeConfig {
            enabled: false,
            require_host_openvr_signal: true,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        cmd_tx
            .try_send(OverlayCommand::SetOpenVrActive(true))
            .unwrap();
        assert!(rt.step(t0));
        assert!(rt.openvr_ready);

        let (ack_tx, mut ack_rx) = oneshot::channel();
        cmd_tx
            .try_send(OverlayCommand::ReleaseOpenVr { ack: ack_tx })
            .unwrap();
        assert!(rt.step(t0));
        assert!(!rt.openvr_ready);
        assert!(ack_rx.try_recv().is_ok());
    }

    #[test]
    fn toggle_dashboard_defers_until_head_pose_is_available() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);
        let cfg = OverlayRuntimeConfig {
            enabled: true,
            require_host_openvr_signal: true,
            attach_existing_openvr: false,
            allow_standalone_openvr: false,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);

        // Toggle arrives together with OpenVR activation before a head pose exists.
        cmd_tx
            .try_send(OverlayCommand::SetOpenVrActive(true))
            .unwrap();
        cmd_tx
            .try_send(OverlayCommand::ToggleDashboard {
                role: ControllerRole::Right,
            })
            .unwrap();
        assert!(rt.step(t0));
        assert!(!rt.dashboard.is_open());
        assert_eq!(
            rt.pending_open_dashboard,
            Some((ControllerRole::Right, t0 + Duration::from_secs(3)))
        );

        // A retry ToggleDashboard while pending refreshes the pending role/deadline instead of cancelling.
        cmd_tx
            .try_send(OverlayCommand::ToggleDashboard {
                role: ControllerRole::Left,
            })
            .unwrap();
        assert!(rt.step(t0 + Duration::from_millis(500)));
        assert!(!rt.dashboard.is_open());
        assert_eq!(
            rt.pending_open_dashboard,
            Some((ControllerRole::Left, t0 + Duration::from_millis(3500)))
        );

        // Once the first valid head pose arrives, the deferred open fires automatically.
        rt.set_simulated_poses(Some(head_at(0.0, 1.5, 0.0)), None, None);
        assert!(rt.step(t0 + Duration::from_millis(516)));
        assert!(rt.dashboard.is_open());
        assert_eq!(rt.pending_open_dashboard, None);
    }

    #[test]
    fn pending_open_dashboard_expires_after_three_seconds() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);
        let cfg = OverlayRuntimeConfig {
            enabled: true,
            require_host_openvr_signal: true,
            attach_existing_openvr: false,
            allow_standalone_openvr: false,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);

        // Toggle arrives even before SetOpenVrActive(true); queued while enabled.
        cmd_tx
            .try_send(OverlayCommand::ToggleDashboard {
                role: ControllerRole::Right,
            })
            .unwrap();
        assert!(rt.step(t0));
        assert_eq!(
            rt.pending_open_dashboard,
            Some((ControllerRole::Right, t0 + Duration::from_secs(3)))
        );

        // Still pending right at the 3s deadline.
        assert!(rt.step(t0 + Duration::from_secs(3)));
        assert_eq!(
            rt.pending_open_dashboard,
            Some((ControllerRole::Right, t0 + Duration::from_secs(3)))
        );

        // Past the 3s deadline, the pending request expires and does not open later.
        assert!(rt.step(t0 + Duration::from_millis(3001)));
        assert_eq!(rt.pending_open_dashboard, None);

        rt.set_simulated_poses(Some(head_at(0.0, 1.5, 0.0)), None, None);
        assert!(rt.step(t0 + Duration::from_millis(3100)));
        assert!(!rt.dashboard.is_open());
    }

    #[test]
    fn dashboard_close_defaults_to_220ms_delay() {
        assert_eq!(
            OverlayRuntimeConfig::default().dashboard_close_delay,
            Duration::from_millis(220)
        );
        let t0 = Instant::now();
        let head = head_at(0.0, 1.6, 0.0);
        let mut dash = DashboardOverlayState::default();
        assert!(dash.open(Some(&head), None).is_some());
        assert!(dash.close(t0));
        assert!(dash.is_closing());
        assert!(!dash.tick(t0 + Duration::from_millis(219)));
        assert!(dash.is_closing());
        assert!(dash.is_visible());
        assert!(dash.tick(t0 + Duration::from_millis(220)));
        assert!(!dash.is_closing());
        assert!(!dash.is_visible());
    }

    #[test]
    fn splash_alpha_fade_curve_and_default_duration() {
        let approx = |a: f32, b: f32| (a - b).abs() < 1e-4;
        assert_eq!(
            OverlayRuntimeConfig::default().splash_duration,
            Duration::from_millis(7600)
        );

        let t0 = Instant::now();
        let head = head_at(0.0, 1.6, 0.0);
        let mut splash = SplashOverlayState::default();
        splash.show_now(t0);

        for (ms, expected) in [
            (0, 0.0),
            (199, 0.0),
            (200, 0.0),
            (450, 0.5),
            (700, 1.0),
            (3000, 1.0),
            (5600, 1.0),
            (6350, 0.5),
            (7100, 0.0),
            (7599, 0.0),
        ] {
            let update = splash.tick(Some(&head), None, t0 + Duration::from_millis(ms));
            assert!(
                approx(update.alpha, expected),
                "at {ms}ms expected alpha {expected}, got {}",
                update.alpha
            );
            assert!(splash.is_active(), "expected splash active at {ms}ms");
        }

        let end = splash.tick(Some(&head), None, t0 + Duration::from_millis(7600));
        assert_eq!(end.visibility_changed, Some(false));
        assert!(approx(end.alpha, 0.0));
        assert!(!splash.is_active());
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    #[test]
    fn overlay_icons_and_transparent_fallback_roots_render_at_128px_and_preserve_alpha() {
        assert_eq!(overlay_icon_stroke_color("white"), "#FFFFFF");
        assert_eq!(overlay_icon_stroke_color("foreground"), "#FFFFFF");

        for uri in [
            "asset:/overlay-icon/arrow-left/white",
            "asset:/overlay-icon/bedtime/foreground",
        ] {
            let pixmap = load_overlay_image(uri).unwrap_or_else(|e| panic!("load {uri}: {e}"));
            assert_eq!((pixmap.width(), pixmap.height()), (128, 128));
            assert!(pixmap.data().iter().any(|&b| b != 0));
        }

        // Fallback roots keep outer root container transparent around the centered card.
        let mut dash = surfaces::PanelSurface::new::<surfaces::DashboardRoot>([256, 256]).unwrap();
        let dash_rgba = dash.surface.render().unwrap().unwrap();
        assert_eq!(dash_rgba[3], 0, "DashboardRoot corner must be transparent");

        let mut splash = surfaces::PanelSurface::new::<surfaces::SplashRoot>([256, 256]).unwrap();
        let splash_rgba = splash.surface.render().unwrap().unwrap();
        assert_eq!(splash_rgba[3], 0, "SplashRoot corner must be transparent");

        let mut notif =
            surfaces::PanelSurface::new::<surfaces::NotificationRoot>([256, 256]).unwrap();
        let empty_notif_rgba = notif.surface.render().unwrap().unwrap();
        assert!(
            empty_notif_rgba
                .as_chunks::<4>()
                .0
                .iter()
                .all(|px| px[3] == 0),
            "empty NotificationRoot must render fully transparent"
        );
        notif.send_json(
            "notifications",
            &surfaces::NotificationsPayload {
                items: vec![NotificationItem {
                    id: "id-1".into(),
                    message: "Queued".into(),
                    duration_ms: 3000,
                }],
            },
        );
        let notif_rgba = notif.surface.render().unwrap().unwrap();
        assert_eq!(
            notif_rgba[3], 0,
            "NotificationRoot corner must be transparent"
        );
        assert!(
            notif_rgba.as_chunks::<4>().0.iter().any(|px| px[3] > 0),
            "NotificationRoot with an active item must render a visible card"
        );
    }

    #[test]
    fn queued_open_dashboard_clears_openvr_retry_backoff() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);
        let cfg = OverlayRuntimeConfig {
            enabled: true,
            require_host_openvr_signal: true,
            attach_existing_openvr: false,
            allow_standalone_openvr: false,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        rt.next_openvr_attempt = Some(t0 + Duration::from_secs(5));

        cmd_tx
            .try_send(OverlayCommand::ToggleDashboard {
                role: ControllerRole::Right,
            })
            .unwrap();
        rt.drain_commands(t0, Waker::noop());
        assert_eq!(
            rt.pending_open_dashboard,
            Some((ControllerRole::Right, t0 + Duration::from_secs(3)))
        );
        assert_eq!(rt.next_openvr_attempt, None);
    }

    #[test]
    fn spawned_runtime_shuts_down_even_when_command_channel_is_full() {
        let (_state_tx, state_rx) = state_channel();
        let cfg = OverlayRuntimeConfig {
            enabled: false,
            active_tick_interval: Duration::from_millis(5),
            idle_tick_interval: Duration::from_millis(5),
            ..Default::default()
        };
        let handle = OverlayRuntime::spawn(cfg, state_rx, 1).unwrap();
        // Saturate the single-slot command channel, then shut down via the atomic flag.
        let _ = handle.try_send(OverlayCommand::ShowTooltip { text: None });
        handle.shutdown();
    }

    #[test]
    fn queued_interact_press_and_release_preserve_transitions() {
        let t0 = Instant::now();
        let (_state_tx, state_rx) = state_channel();
        let (cmd_tx, cmd_rx) = command_channel(16);
        let cfg = OverlayRuntimeConfig {
            enabled: false,
            ..Default::default()
        };
        let mut rt = OverlayRuntime::new(cfg, state_rx, cmd_rx);
        cmd_tx
            .try_send(OverlayCommand::SetInteractState {
                left_down: true,
                right_down: false,
            })
            .unwrap();
        cmd_tx
            .try_send(OverlayCommand::SetInteractState {
                left_down: false,
                right_down: false,
            })
            .unwrap();
        rt.drain_commands(t0, Waker::noop());
        assert_eq!(
            rt.interact_queue,
            VecDeque::from([[true, false], [false, false]])
        );
        assert!(rt.step(t0));
        assert_eq!(rt.interact_down, [false, false]);
        assert!(rt.interact_queue.is_empty());
    }
}
