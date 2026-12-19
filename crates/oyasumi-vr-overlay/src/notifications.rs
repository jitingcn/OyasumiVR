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
const MAX_NOTIFICATIONS: usize = 32;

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
    duration: Duration,
    expires_at: Option<Instant>,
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

    fn arm_front(&mut self, now: Instant) {
        if let Some(front) = self.items.first_mut()
            && front.expires_at.is_none()
        {
            front.expires_at = Some(now + front.duration);
        }
    }

    /// Enqueue a notification using an optional caller-supplied non-empty ID.
    ///
    /// When `immediate` is `true`, the notification is inserted at the front of the queue and
    /// any displaced front item has its expiration timer reset so it receives its full duration
    /// once it returns to the front.
    pub fn add_notification_with_options(
        &mut self,
        id: Option<String>,
        message: impl Into<String>,
        duration: Option<Duration>,
        immediate: bool,
        now: Instant,
    ) -> String {
        let dur = duration.unwrap_or(DEFAULT_NOTIFICATION_DURATION);
        let id = id
            .filter(|s| !s.is_empty())
            .unwrap_or_else(generate_uuid_v4);
        let duration_ms = u64::try_from(dur.as_millis()).unwrap_or(u64::MAX);
        let entry = QueuedNotification {
            item: NotificationItem {
                id: id.clone(),
                message: message.into(),
                duration_ms,
            },
            duration: dur,
            expires_at: None,
        };
        if immediate || self.items.len() == MAX_NOTIFICATIONS {
            self.expire(now);
        }
        if self.items.len() == MAX_NOTIFICATIONS {
            self.items.remove(1);
        }
        if immediate {
            if let Some(prev_front) = self.items.first_mut() {
                prev_front.expires_at = None;
            }
            self.items.insert(0, entry);
        } else {
            self.items.push(entry);
        }
        self.arm_front(now);
        self.last_activity = Some(now);
        id
    }

    /// Enqueue a notification using a caller-supplied non-empty ID or a newly generated UUID.
    pub fn add_notification_with_id(
        &mut self,
        id: Option<String>,
        message: impl Into<String>,
        duration: Option<Duration>,
        now: Instant,
    ) -> String {
        self.add_notification_with_options(id, message, duration, false, now)
    }

    /// Enqueue a notification and return its newly generated UUID.
    pub fn add_notification(
        &mut self,
        message: impl Into<String>,
        duration: Option<Duration>,
        now: Instant,
    ) -> String {
        self.add_notification_with_id(None, message, duration, now)
    }

    /// Dismiss a notification by ID. Returns `true` if one was removed.
    pub fn clear_notification(&mut self, id: &str, now: Instant) -> bool {
        let before = self.items.len();
        self.items.retain(|entry| entry.item.id != id);
        let removed = self.items.len() != before;
        if removed {
            self.arm_front(now);
            self.last_activity = Some(now);
        }
        removed
    }

    /// Remove all notifications whose deadline has elapsed, returning their IDs.
    pub fn expire(&mut self, now: Instant) -> Vec<String> {
        let mut expired = Vec::new();
        loop {
            self.arm_front(now);
            let front_expired = self
                .items
                .first()
                .and_then(|entry| entry.expires_at)
                .is_some_and(|expires_at| now >= expires_at);
            if !front_expired {
                break;
            }
            let entry = self.items.remove(0);
            expired.push(entry.item.id);
        }
        if !expired.is_empty() {
            self.last_activity = Some(now);
        }
        expired
    }

    pub fn active(&self) -> Vec<NotificationItem> {
        self.items.iter().map(|entry| entry.item.clone()).collect()
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    pub(crate) fn visible(&self) -> Vec<NotificationItem> {
        self.items.iter().take(3).map(|e| e.item.clone()).collect()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn next_expiration(&self) -> Option<Instant> {
        self.items.first().and_then(|entry| entry.expires_at)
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

    pub fn add_notification_with_options(
        &mut self,
        id: Option<String>,
        message: impl Into<String>,
        duration: Option<Duration>,
        immediate: bool,
        now: Instant,
    ) -> String {
        self.dirty = true;
        self.queue
            .add_notification_with_options(id, message, duration, immediate, now)
    }

    pub fn add_notification_with_id(
        &mut self,
        id: Option<String>,
        message: impl Into<String>,
        duration: Option<Duration>,
        now: Instant,
    ) -> String {
        self.add_notification_with_options(id, message, duration, false, now)
    }

    pub fn add_notification(
        &mut self,
        message: impl Into<String>,
        duration: Option<Duration>,
        now: Instant,
    ) -> String {
        self.add_notification_with_id(None, message, duration, now)
    }

    pub fn clear_notification(&mut self, id: &str, now: Instant) -> bool {
        let removed = self.queue.clear_notification(id, now);
        self.dirty |= removed;
        removed
    }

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
            if self.updated_position_once {
                self.reset_pose();
            }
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
        assert_eq!(
            queue.next_expiration(),
            Some(t0 + Duration::from_millis(8000))
        );

        assert!(queue.clear_notification(&id2, t0 + Duration::from_millis(3100)));
        assert!(!queue.clear_notification(&id2, t0 + Duration::from_millis(3100)));
        assert!(queue.is_empty());
        assert_eq!(queue.next_expiration(), None);
    }

    #[test]
    fn queued_notifications_wait_for_front_item_to_expire_or_clear() {
        let t0 = Instant::now();
        let mut queue = NotificationQueue::new();
        let id1 = queue.add_notification("First", Some(Duration::from_millis(2000)), t0);
        let id2 = queue.add_notification("Second", Some(Duration::from_millis(3000)), t0);
        let id3 = queue.add_notification("Third", Some(Duration::from_millis(1500)), t0);

        // Only the front item is armed initially.
        assert_eq!(
            queue.next_expiration(),
            Some(t0 + Duration::from_millis(2000))
        );

        // Clearing a non-front item leaves the front item's countdown intact.
        assert!(queue.clear_notification(&id3, t0 + Duration::from_millis(500)));
        assert_eq!(
            queue.next_expiration(),
            Some(t0 + Duration::from_millis(2000))
        );

        // When the first item expires at t0 + 2500ms, the second item starts its full 3000ms
        // countdown from t0 + 2500ms (expiring at t0 + 5500ms, not t0 + 3000ms).
        assert_eq!(queue.expire(t0 + Duration::from_millis(2500)), vec![id1]);
        assert_eq!(
            queue.next_expiration(),
            Some(t0 + Duration::from_millis(5500))
        );
        assert!(queue.expire(t0 + Duration::from_millis(5499)).is_empty());
        assert_eq!(queue.expire(t0 + Duration::from_millis(5500)), vec![id2]);
        assert!(queue.is_empty());

        // Clearing the front item immediately arms the next queued item from the clear time.
        let t1 = t0 + Duration::from_secs(10);
        let a = queue.add_notification("Front", Some(Duration::from_millis(5000)), t1);
        let b = queue.add_notification("Queued", Some(Duration::from_millis(2000)), t1);
        assert!(queue.clear_notification(&a, t1 + Duration::from_millis(1000)));
        assert_eq!(
            queue.next_expiration(),
            Some(t1 + Duration::from_millis(3000))
        );
        assert!(queue.expire(t1 + Duration::from_millis(2999)).is_empty());
        assert_eq!(queue.expire(t1 + Duration::from_millis(3000)), vec![b]);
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

        let resumed = t0 + Duration::from_millis(2100);
        ctrl.add_notification("Next", None, resumed);
        let frame = ctrl.tick(Some(&head1), None, resumed);
        assert!(approx(frame.transform.unwrap()[0][3], 1.0));
    }

    #[test]
    fn add_notification_with_id_preserves_non_empty_id_and_falls_back_on_empty() {
        let t0 = Instant::now();
        let mut ctrl = NotificationOverlayController::new();
        let custom = ctrl.add_notification_with_id(
            Some("custom-notif-id".into()),
            "Sleep Check",
            Some(Duration::from_millis(8000)),
            t0,
        );
        assert_eq!(custom, "custom-notif-id");
        assert!(ctrl.clear_notification("custom-notif-id", t0));
        assert!(ctrl.queue().is_empty());

        let generated = ctrl.add_notification_with_id(Some(String::new()), "Fallback", None, t0);
        assert_eq!(generated.len(), 36);
    }

    #[test]
    fn overflow_keeps_front_deadline_and_newest_backlog_even_on_preemption() {
        let now = Instant::now();
        let mut queue = NotificationQueue::new();
        for index in 0..34 {
            queue.add_notification(index.to_string(), None, now);
        }
        let items = queue.active();
        assert_eq!(items.len(), 32);
        assert_eq!(items[0].message, "0");
        assert_eq!(items[1].message, "3");
        assert_eq!(items[31].message, "33");
        let later = now + Duration::from_secs(1);
        queue.add_notification("last", None, later);
        assert_eq!(
            queue.next_expiration(),
            Some(now + DEFAULT_NOTIFICATION_DURATION)
        );
        let urgent = queue.add_notification_with_options(None, "urgent", None, true, later);
        let items = queue.active();
        assert_eq!(items.len(), 32);
        assert_eq!(items[0].id, urgent);
        assert_eq!(items[1].message, "0");
        assert_eq!(items[2].message, "5");
        assert_eq!(items[31].message, "last");
        assert!(queue.clear_notification(&urgent, later));
        assert_eq!(
            queue.next_expiration(),
            Some(later + DEFAULT_NOTIFICATION_DURATION)
        );
    }

    #[test]
    fn immediate_notification_preempts_front_and_preserves_displaced_item_duration() {
        let t0 = Instant::now();
        let mut queue = NotificationQueue::new();
        let backlog_id = queue.add_notification("Existing", Some(Duration::from_millis(3000)), t0);
        assert_eq!(
            queue.next_expiration(),
            Some(t0 + Duration::from_millis(3000))
        );

        let t1 = t0 + Duration::from_millis(1000);
        let calib_id = queue.add_notification_with_options(
            Some("calib-stage-1".into()),
            "Stay still",
            Some(Duration::from_millis(5000)),
            true,
            t1,
        );
        assert_eq!(calib_id, "calib-stage-1");
        assert_eq!(queue.active()[0].id, calib_id);
        assert_eq!(queue.active()[1].id, backlog_id);
        assert_eq!(
            queue.next_expiration(),
            Some(t1 + Duration::from_millis(5000))
        );

        // Once the immediate prompt is cleared at t2, the displaced item resumes with its full 3000ms.
        let t2 = t1 + Duration::from_millis(2000);
        assert!(queue.clear_notification(&calib_id, t2));
        assert_eq!(queue.active()[0].id, backlog_id);
        assert_eq!(
            queue.next_expiration(),
            Some(t2 + Duration::from_millis(3000))
        );
        assert!(queue.expire(t2 + Duration::from_millis(2999)).is_empty());
        assert_eq!(
            queue.expire(t2 + Duration::from_millis(3000)),
            vec![backlog_id]
        );
    }

    #[test]
    fn immediate_notification_evicts_already_expired_front_item_instead_of_resurrecting() {
        let t0 = Instant::now();
        let mut queue = NotificationQueue::new();
        let stale_id = queue.add_notification("Stale", Some(Duration::from_millis(3000)), t0);
        let live_backlog_id =
            queue.add_notification("Backlog", Some(Duration::from_millis(4000)), t0);

        // At t0 + 3000ms the front item has already reached its deadline before tick() calls expire().
        let t_expired = t0 + Duration::from_millis(3000);
        let urgent_id = queue.add_notification_with_options(
            Some("urgent-calib".into()),
            "Stay still",
            Some(Duration::from_millis(5000)),
            true,
            t_expired,
        );

        let ids: Vec<String> = queue.active().into_iter().map(|item| item.id).collect();
        assert_eq!(ids, vec![urgent_id.clone(), live_backlog_id.clone()]);
        assert!(!ids.contains(&stale_id));

        assert!(queue.clear_notification(&urgent_id, t_expired + Duration::from_millis(500)));
        assert_eq!(queue.active()[0].id, live_backlog_id);
        assert_eq!(
            queue.next_expiration(),
            Some(t_expired + Duration::from_millis(4500))
        );
    }
}
