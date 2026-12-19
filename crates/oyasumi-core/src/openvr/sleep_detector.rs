use std::collections::VecDeque;

use super::current_time_ms;
use super::events::SleepDetectorStateReportEvent;
use super::models::SleepDetectorStateReport;

const WINDOWS_MS: [u128; 5] = [900_000, 600_000, 300_000, 60_000, 10_000];

#[derive(Clone, Copy)]
struct PoseEvent {
    position: [f32; 3],
    quaternion: [f64; 4],
    timestamp: u128,
}

impl PoseEvent {
    fn distance_to(&self, other: &PoseEvent) -> f64 {
        let dx = f64::from(self.position[0] - other.position[0]);
        let dy = f64::from(self.position[1] - other.position[1]);
        let dz = f64::from(self.position[2] - other.position[2]);
        (dx * dx + dy * dy + dz * dz).sqrt()
    }

    fn angular_distance_degrees(&self, other: &PoseEvent) -> f64 {
        let q1 = self.quaternion;
        let q2 = other.quaternion;
        let dot_product = q1[0] * q2[0] + q1[1] * q2[1] + q1[2] * q2[2] + q1[3] * q2[3];
        let angle = 2.0 * dot_product.abs().clamp(-1.0, 1.0).acos();
        angle * 180.0 / std::f64::consts::PI
    }
}

struct Movement {
    from: u128,
    distance: f64,
    rotation: f64,
}

#[derive(Default)]
pub struct SleepDetector {
    movements: VecDeque<Movement>,
    last_pose: Option<PoseEvent>,
    start_time: u128,
    next_state_report: u128,
}

impl SleepDetector {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn log_pose(&mut self, position: [f32; 3], quaternion: [f64; 4]) {
        let event = PoseEvent {
            position,
            quaternion,
            timestamp: current_time_ms(),
        };
        if let Some(report) = self.record(event) {
            SleepDetectorStateReportEvent(report).emit();
        }
    }

    fn record(&mut self, event: PoseEvent) -> Option<SleepDetectorStateReport> {
        let now = event.timestamp;
        let previous = self.last_pose.replace(event);
        if previous.is_none_or(|pose| now.saturating_sub(pose.timestamp) > 60_000) {
            self.start_time = now;
        }
        let oldest = now.saturating_sub(WINDOWS_MS[0]);
        while self.movements.front().is_some_and(|m| m.from < oldest) {
            self.movements.pop_front();
        }
        if let Some(pose) = previous
            && (pose.timestamp >= oldest || !self.movements.is_empty())
        {
            self.movements.push_back(Movement {
                from: pose.timestamp,
                distance: pose.distance_to(&event),
                rotation: pose.angular_distance_degrees(&event),
            });
        }
        if now <= self.next_state_report {
            return None;
        }
        self.next_state_report = now + 1000;
        Some(self.report(now))
    }

    fn report(&self, now: u128) -> SleepDetectorStateReport {
        let starts = WINDOWS_MS.map(|window| now.saturating_sub(window));
        let mut totals = [(0.0, 0.0); 5];
        let mut active = 0;
        // Sum each suffix in capture order, including after a wall-clock adjustment.
        for movement in &self.movements {
            while active < starts.len() && movement.from >= starts[active] {
                active += 1;
            }
            for (distance, rotation) in &mut totals[..active] {
                *distance += movement.distance;
                *rotation += movement.rotation;
            }
        }
        SleepDetectorStateReport {
            distance_in_last_15_minutes: totals[0].0,
            distance_in_last_10_minutes: totals[1].0,
            distance_in_last_5_minutes: totals[2].0,
            distance_in_last_1_minute: totals[3].0,
            distance_in_last_10_seconds: totals[4].0,
            rotation_in_last_15_minutes: totals[0].1,
            rotation_in_last_10_minutes: totals[1].1,
            rotation_in_last_5_minutes: totals[2].1,
            rotation_in_last_1_minute: totals[3].1,
            rotation_in_last_10_seconds: totals[4].1,
            start_time: self.start_time,
            last_log: now,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pose(timestamp: u128, index: usize) -> PoseEvent {
        let (sin, cos) = (index as f64 * 0.017).sin_cos();
        PoseEvent {
            position: [sin as f32, cos as f32, (index % 11) as f32 * 0.001],
            quaternion: [0.0, sin, 0.0, cos],
            timestamp,
        }
    }

    #[test]
    fn saturated_history_matches_independent_pose_windows_exactly() {
        let now = 3_000_000;
        let mut detector = SleepDetector {
            next_state_report: now - 1,
            ..SleepDetector::new()
        };
        let poses: Vec<_> = (0..=62_500)
            .map(|i| pose(1_000_000 + i as u128 * 32, i))
            .collect();
        let (last, history) = poses.split_last().unwrap();
        for &event in history {
            assert!(detector.record(event).is_none());
        }
        let report = detector.record(*last).unwrap();
        let distances = [
            report.distance_in_last_15_minutes,
            report.distance_in_last_10_minutes,
            report.distance_in_last_5_minutes,
            report.distance_in_last_1_minute,
            report.distance_in_last_10_seconds,
        ];
        let rotations = [
            report.rotation_in_last_15_minutes,
            report.rotation_in_last_10_minutes,
            report.rotation_in_last_5_minutes,
            report.rotation_in_last_1_minute,
            report.rotation_in_last_10_seconds,
        ];
        let windows = [900_000, 600_000, 300_000, 60_000, 10_000];
        for (i, window) in windows.into_iter().enumerate() {
            let start = poses
                .iter()
                .position(|p| p.timestamp >= now - window)
                .unwrap();
            let pairs = poses[start..].windows(2);
            let mut expected_distance = 0.0;
            let mut expected_rotation = 0.0;
            for pair in pairs {
                expected_distance += pair[0].distance_to(&pair[1]);
                expected_rotation += pair[0].angular_distance_degrees(&pair[1]);
            }
            assert_eq!(distances[i], expected_distance);
            assert_eq!(rotations[i], expected_rotation);
        }
    }

    #[test]
    fn reports_observe_strict_intervals_and_retain_poses_across_a_restart() {
        let mut detector = SleepDetector::new();
        let first = pose(1_000_000, 0);
        let mut next = first;
        next.position[0] = 1.0;
        next.timestamp += 1000;
        let report = detector.record(first).unwrap();
        assert_eq!(report.distance_in_last_15_minutes, 0.0);
        let half = std::f64::consts::FRAC_1_SQRT_2;
        next.quaternion = [0.0, half, 0.0, half];
        assert!(detector.record(next).is_none());
        next.timestamp += 1;
        next.quaternion = next.quaternion.map(|c| -c);
        let report = detector.record(next).unwrap();
        assert_eq!(report.distance_in_last_10_seconds, 1.0);
        assert!((report.rotation_in_last_10_seconds - 90.0).abs() < 1e-10);
        next.timestamp += 60_000;
        assert_eq!(detector.record(next).unwrap().start_time, first.timestamp);
        next.timestamp += 60_001;
        let report = detector.record(next).unwrap();
        assert_eq!(report.start_time, next.timestamp);
        assert_eq!(report.last_log, next.timestamp);
        assert_eq!(report.distance_in_last_5_minutes, 1.0);
        assert_eq!(report.distance_in_last_1_minute, 0.0);
        next.timestamp += 900_001;
        next.position[0] = 2.0;
        let report = detector.record(next).unwrap();
        assert_eq!(report.distance_in_last_15_minutes, 0.0);
    }
}
