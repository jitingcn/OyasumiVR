pub mod commands;
pub mod events;
pub mod geometry;
#[cfg(test)]
mod tests;

pub use geometry::{PoseGeometry, SleepingPose};

use std::sync::{
    LazyLock,
    atomic::{AtomicBool, Ordering},
};
use std::time::Instant;

use serde::Serialize;
use tokio::sync::Mutex;

use events::{SleepingPoseDebugEvent, SleepingPoseUpdateEvent};

/// The shortest time between two classified headset poses.
const SAMPLE_INTERVAL_MS: u64 = 250;
/// The length of the window in which every classification must agree.
const WINDOW_MS: u64 = 1000;

static TRACKER: LazyLock<Mutex<PoseTracker>> = LazyLock::new(|| Mutex::new(PoseTracker::new(0)));
static EPOCH: LazyLock<Instant> = LazyLock::new(Instant::now);
static DEBUG_ENABLED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugSnapshot {
    pub quaternion: [f64; 4],
    pub geometry: PoseGeometry,
    pub raw_pose: SleepingPose,
    pub stable_pose: SleepingPose,
}

/// Debounces raw classifications into a stable pose.
///
/// Windows of [`WINDOW_MS`] follow each other from `start_ms`. A window with at least two
/// classifications that all agree makes that pose stable.
pub struct PoseTracker {
    raw_pose: SleepingPose,
    window: Vec<SleepingPose>,
    window_end_ms: u64,
    next_sample_ms: u64,
    stable_pose: SleepingPose,
}

impl PoseTracker {
    pub fn new(start_ms: u64) -> Self {
        Self {
            raw_pose: classify(
                &PoseGeometry::new([0.0, 0.0, 0.0, 1.0]),
                SleepingPose::Unknown,
            ),
            window: Vec::new(),
            window_end_ms: start_ms + WINDOW_MS,
            next_sample_ms: 0,
            stable_pose: SleepingPose::Unknown,
        }
    }

    /// Closes every window that ended by `now_ms`, and returns the stable pose if it changed.
    pub fn advance(&mut self, now_ms: u64) -> Option<SleepingPose> {
        if now_ms < self.window_end_ms {
            return None;
        }
        let elapsed = (now_ms - self.window_end_ms) / WINDOW_MS + 1;
        self.window_end_ms += elapsed * WINDOW_MS;
        let pose = (self.window.len() >= 2 && self.window.iter().all(|&p| p == self.window[0]))
            .then(|| self.window[0]);
        self.window.clear();
        pose.and_then(|p| self.set_stable(p))
    }

    /// Whether a headset pose at `now_ms` is due for classification.
    pub fn sample_due(&self, now_ms: u64) -> bool {
        now_ms > self.next_sample_ms
    }

    /// Classifies a headset pose into the current window. Call [`Self::advance`] first.
    pub fn sample(&mut self, now_ms: u64, geometry: &PoseGeometry) -> SleepingPose {
        self.next_sample_ms = now_ms + SAMPLE_INTERVAL_MS;
        self.raw_pose = classify(geometry, self.raw_pose);
        self.window.push(self.raw_pose);
        self.raw_pose
    }

    /// Closes the windows that ended by `now_ms`, then sets the stable pose to `pose`.
    ///
    /// Returns every change of the stable pose, in order.
    pub fn force(&mut self, now_ms: u64, pose: SleepingPose) -> Vec<SleepingPose> {
        let closed = self.advance(now_ms);
        closed.into_iter().chain(self.set_stable(pose)).collect()
    }

    /// Sets the stable pose, and returns it if it changed.
    pub fn set_stable(&mut self, pose: SleepingPose) -> Option<SleepingPose> {
        if pose == self.stable_pose {
            return None;
        }
        self.stable_pose = pose;
        Some(pose)
    }

    pub fn stable_pose(&self) -> SleepingPose {
        self.stable_pose
    }
}

/// The colliding pose, or `previous` when no receiver collides.
pub fn classify(geometry: &PoseGeometry, previous: SleepingPose) -> SleepingPose {
    geometry.active_pose().unwrap_or(previous)
}

fn now_ms() -> u64 {
    EPOCH.elapsed().as_millis() as u64
}

fn publish_closed_windows(tracker: &mut PoseTracker, now: u64) {
    if let Some(pose) = tracker.advance(now) {
        SleepingPoseUpdateEvent(pose).emit();
    }
}

/// Returns the time until the next pose window closes, even after SteamVR quits.
pub async fn on_task_tick() -> std::time::Duration {
    let mut tracker = TRACKER.lock().await;
    let now = now_ms();
    publish_closed_windows(&mut tracker, now);
    std::time::Duration::from_millis(tracker.window_end_ms - now)
}

/// Call on every OpenVR device tick, with the headset orientation when its pose is valid.
pub async fn on_ovr_tick(hmd_quaternion: Option<[f64; 4]>) {
    let now = now_ms();
    let mut tracker = TRACKER.lock().await;
    publish_closed_windows(&mut tracker, now);
    let mut snapshot = None;
    if let Some(quaternion) = hmd_quaternion.filter(|_| tracker.sample_due(now)) {
        let geometry = PoseGeometry::new(quaternion);
        let raw_pose = tracker.sample(now, &geometry);
        if DEBUG_ENABLED.load(Ordering::Relaxed) {
            snapshot = Some(DebugSnapshot {
                quaternion,
                geometry,
                raw_pose,
                stable_pose: tracker.stable_pose(),
            });
        }
    }
    drop(tracker);

    if let Some(snapshot) = snapshot {
        SleepingPoseDebugEvent(snapshot).emit();
    }
}
