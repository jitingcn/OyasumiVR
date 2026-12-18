use std::sync::atomic::Ordering;

use super::{DEBUG_ENABLED, DebugSnapshot, PoseGeometry, SleepingPose, TRACKER, classify, now_ms};

pub async fn sleeping_pose_get() -> SleepingPose {
    TRACKER.lock().await.stable_pose()
}

pub async fn sleeping_pose_force(pose: SleepingPose) {
    let mut tracker = TRACKER.lock().await;
    for pose in tracker.force(now_ms(), pose) {
        super::events::SleepingPoseUpdateEvent(pose).emit();
    }
}

/// Starts or stops `SleepingPoseDebugEvent` with the geometry of every classification.
pub fn sleeping_pose_set_debug(enabled: bool) {
    DEBUG_ENABLED.store(enabled, Ordering::Relaxed);
}

/// The geometry and classification of `quaternion`, without changing the tracked pose.
pub async fn sleeping_pose_debug_preview(quaternion: [f64; 4]) -> DebugSnapshot {
    let tracker = TRACKER.lock().await;
    let geometry = PoseGeometry::new(quaternion);
    DebugSnapshot {
        quaternion,
        raw_pose: classify(&geometry, tracker.raw_pose),
        geometry,
        stable_pose: tracker.stable_pose(),
    }
}
