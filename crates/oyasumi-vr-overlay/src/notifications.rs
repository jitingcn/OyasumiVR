//! Notification queue and head-following overlay state controller matching
//! OyasumiVR's upstream `NotificationOverlay.cs`.

use std::collections::hash_map::RandomState;
use std::ffi::CStr;
use std::hash::{BuildHasher, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::math::{HmdMatrix34, Mat4, lerp_rigid, notification_target_transform};

pub const NOTIFICATION_OVERLAY_KEY: &CStr = c"co.raphii.oyasumivr:NotificationOverlay";
pub const NOTIFICATION_OVERLAY_NAME: &CStr = c"OyasumiVR Notification Overlay";
pub const NOTIFICATION_WIDTH_METERS: f32 = 0.35;
pub const NOTIFICATION_SORT_ORDER: u32 = 150;
pub const NOTIFICATION_LERP_ALPHA: f32 = 0.04;
pub const DEFAULT_NOTIFICATION_DURATION: Duration = Duration::from_millis(3000);
pub const NOTIFICATION_FOLLOW_IDLE_GRACE: Duration = Duration::from_millis(1000);

/// Serializable notification item exposed to UI surfaces and state snapshots.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: String,
    pub message: String,
    pub duration_ms: u64,
}

#[derive(Clone, Debug)]
struct QueuedNotification {
    item: NotificationItem,
    expires_at: Instant,
}

/// Generate a standard lowercase RFC 4122 version-4 UUID string without external crates.
pub fn generate_uuid_v4() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());

    let mut h1 = RandomState::new().build_hasher();
    h1.write_u64(seq);
    h1.write_u128(nanos);
    let hi = h1.finish();

    let mut h2 = RandomState::new().build_hasher();
    h2.write_u64(hi.rotate_left(17));
    h2.write_u64(seq.wrapping_mul(0x9E37_79B9_7F4A_7C15));
    let lo = h2.finish();

    let mut bytes = [0u8; 16];
    bytes[..8].copy_from_slice(&hi.to_be_bytes());
    bytes[8..].copy_from_slice(&lo.to_be_bytes());
    // Set version 4 and RFC 4122 variant bits.
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15],
    )
}

/// Timed queue of active VR notifications with UUID lookup and automatic expiry.
#[derive(Clone, Debug, Default)]
pub struct NotificationQueue {
    items: Vec<QueuedNotification>,
    last_activity: Option<Instant>,
}

impl NotificationQueue {
    pub fn new() -> Self {
        Self::default()
    }

    /// Enqueue a notification and return its newly generated UUID.
    pub fn add_notification(
        &mut self,
        message: impl Into<String>,
        duration: Option<Duration>,
        now: Instant,
    ) -> String {
        let dur = duration.unwrap_or(DEFAULT_NOTIFICATION_DURATION);
        let id = generate_uuid_v4();
        let duration_ms = u64::try_from(dur.as_millis()).unwrap_or(u64::MAX);
        self.items.push(QueuedNotification {
            item: NotificationItem {
                id: id.clone(),
                message: message.into(),
                duration_ms,
            },
            expires_at: now + dur,
        });
        self.last_activity = Some(now);
        id
    }

    /// Dismiss a notification by ID. Returns `true` if one was removed.
    pub fn clear_notification(&mut self, id: &str, now: Instant) -> bool {
        let before = self.items.len();
        self.items.retain(|entry| entry.item.id != id);
        let removed = self.items.len() != before;
        if removed {
            self.last_activity = Some(now);
        }
        removed
    }

    /// Remove all notifications whose deadline has elapsed, returning their IDs.
    pub fn expire(&mut self, now: Instant) -> Vec<String> {
        let mut expired = Vec::new();
        self.items.retain(|entry| {
            if now >= entry.expires_at {
                expired.push(entry.item.id.clone());
                false
            } else {
                true
            }
        });
        if !expired.is_empty() {
            self.last_activity = Some(now);
        }
        expired
    }

    pub fn active(&self) -> Vec<NotificationItem> {
        self.items.iter().map(|entry| entry.item.clone()).collect()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn next_expiration(&self) -> Option<Instant> {
        self.items.iter().map(|entry| entry.expires_at).min()
    }

    pub fn last_activity(&self) -> Option<Instant> {
        self.last_activity
    }
}

/// Output from ticking [`NotificationOverlayController`].
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NotificationFrameUpdate {
    pub changed: bool,
    pub expired_ids: Vec<String>,
    pub transform: Option<HmdMatrix34>,
}

/// Combined notification queue and head-follow rigid lerp controller matching
/// `NotificationOverlay.cs`.
#[derive(Clone, Debug, Default)]
pub struct NotificationOverlayController {
    queue: NotificationQueue,
    current_transform: Option<Mat4>,
    updated_position_once: bool,
    dirty: bool,
}

impl NotificationOverlayController {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn queue(&self) -> &NotificationQueue {
        &self.queue
    }

    pub fn add_notification(
        &mut self,
        message: impl Into<String>,
        duration: Option<Duration>,
        now: Instant,
    ) -> String {
        self.dirty = true;
        self.queue.add_notification(message, duration, now)
    }

    pub fn clear_notification(&mut self, id: &str, now: Instant) -> bool {
        let removed = self.queue.clear_notification(id, now);
        self.dirty |= removed;
        removed
    }

    /// Reset pose smoothing state when OpenVR is reconnected.
    pub fn reset_pose(&mut self) {
        self.current_transform = None;
        self.updated_position_once = false;
    }

    /// Whether the notification overlay is actively animating or displaying messages.
    pub fn is_following(&self, now: Instant) -> bool {
        if !self.queue.is_empty() {
            return true;
        }
        self.queue
            .last_activity()
            .is_some_and(|at| now.saturating_duration_since(at) <= NOTIFICATION_FOLLOW_IDLE_GRACE)
    }

    /// Advance auto-expiration and compute the next head-followed standing transform.
    ///
    /// Pass `live_transform` from OpenVR `GetOverlayTransformAbsolute` if available; otherwise
    /// the controller uses its last computed transform.
    pub fn tick(
        &mut self,
        head: Option<&HmdMatrix34>,
        live_transform: Option<&HmdMatrix34>,
        now: Instant,
    ) -> NotificationFrameUpdate {
        let expired_ids = self.queue.expire(now);
        let changed = std::mem::take(&mut self.dirty) || !expired_ids.is_empty();

        let transform = if self.is_following(now) {
            head.map(|head_pose| {
                let target = Mat4::from_hmd_matrix34(&notification_target_transform(head_pose));
                let next = if self.updated_position_once {
                    let current = live_transform
                        .map(Mat4::from_hmd_matrix34)
                        .or(self.current_transform)
                        .unwrap_or(target);
                    lerp_rigid(current, target, NOTIFICATION_LERP_ALPHA)
                } else {
                    target
                };
                self.current_transform = Some(next);
                self.updated_position_once = true;
                next.to_hmd_matrix34()
            })
        } else {
            None
        };

        NotificationFrameUpdate {
            changed,
            expired_ids,
            transform,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    #[test]
    fn uuid_v4_has_standard_format_version_variant_and_uniqueness() {
        let a = generate_uuid_v4();
        let b = generate_uuid_v4();
        assert_ne!(a, b);
        assert_eq!(a.len(), 36);
        let parts: Vec<&str> = a.split('-').collect();
        assert_eq!(parts.len(), 5);
        assert_eq!(
            parts.iter().map(|p| p.len()).collect::<Vec<_>>(),
            vec![8, 4, 4, 4, 12]
        );
        assert!(parts[2].starts_with('4'));
        assert!(matches!(parts[3].as_bytes()[0], b'8' | b'9' | b'a' | b'b'));
    }

    #[test]
    fn queue_adds_clears_and_auto_expires_notifications() {
        let t0 = Instant::now();
        let mut queue = NotificationQueue::new();
        let id1 = queue.add_notification("Sleep Mode Enabled", None, t0);
        let id2 = queue.add_notification("Brightness 40%", Some(Duration::from_millis(5000)), t0);
        assert_eq!(queue.len(), 2);
        assert_eq!(
            queue.next_expiration(),
            Some(t0 + DEFAULT_NOTIFICATION_DURATION)
        );

        assert!(queue.expire(t0 + Duration::from_millis(2999)).is_empty());
        let expired = queue.expire(t0 + Duration::from_millis(3000));
        assert_eq!(expired, vec![id1]);
        assert_eq!(queue.len(), 1);
        assert_eq!(queue.active()[0].id, id2);

        assert!(queue.clear_notification(&id2, t0 + Duration::from_millis(3100)));
        assert!(!queue.clear_notification(&id2, t0 + Duration::from_millis(3100)));
        assert!(queue.is_empty());
    }

    #[test]
    fn overlay_controller_snaps_first_frame_then_lerps_with_0_04_and_stops_after_idle_grace() {
        let t0 = Instant::now();
        let mut ctrl = NotificationOverlayController::new();
        let head0 = Mat4::from_translation(0.0, 1.6, 0.0).to_hmd_matrix34();
        let head1 = Mat4::from_translation(1.0, 1.6, 0.0).to_hmd_matrix34();

        // Idle with no notifications: does not emit transform updates.
        assert!(ctrl.tick(Some(&head0), None, t0).transform.is_none());

        // Add a notification -> first tick snaps directly to target transform.
        let id = ctrl.add_notification("Hello VR", Some(Duration::from_millis(1000)), t0);
        let first = ctrl.tick(Some(&head0), None, t0);
        assert!(first.changed);
        let t_first = Mat4::from_hmd_matrix34(&first.transform.unwrap()).translation();
        assert!(approx(t_first.x, 0.0));
        assert!(approx(t_first.y, 1.475));
        assert!(approx(t_first.z, -0.55));

        // Second tick with shifted head -> rigid lerp by 0.04 along X (0.0 -> 0.04).
        let second = ctrl.tick(Some(&head1), None, t0 + Duration::from_millis(16));
        assert!(!second.changed);
        let t_second = Mat4::from_hmd_matrix34(&second.transform.unwrap()).translation();
        assert!(approx(t_second.x, 0.04));
        assert!(approx(t_second.y, 1.475));
        assert!(approx(t_second.z, -0.55));

        // After expiry, still follows during the 1000ms grace period, then stops.
        let at_expiry = ctrl.tick(Some(&head1), None, t0 + Duration::from_millis(1000));
        assert_eq!(at_expiry.expired_ids, vec![id]);
        assert!(at_expiry.changed);
        assert!(at_expiry.transform.is_some());

        let after_grace = ctrl.tick(Some(&head1), None, t0 + Duration::from_millis(2001));
        assert!(after_grace.transform.is_none());
    }
}
