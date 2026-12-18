use super::current_time_ms;
use super::events::SleepDetectorStateReportEvent;
use super::models::SleepDetectorStateReport;

const MAX_EVENT_AGE_MS: u128 = 900_000; // 15 minutes

#[derive(Clone, Copy)]
struct PoseEvent {
    x: f32,
    y: f32,
    z: f32,
    quaternion: [f64; 4],
    timestamp: u128, // in milliseconds
}

impl PoseEvent {
    fn distance_to(&self, other: &PoseEvent) -> f64 {
        let dx: f64 = (self.x - other.x).into();
        let dy: f64 = (self.y - other.y).into();
        let dz: f64 = (self.z - other.z).into();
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

pub struct SleepDetector {
    events: Vec<PoseEvent>,
    distance_in_last_15_minutes: f64,
    distance_in_last_10_minutes: f64,
    distance_in_last_5_minutes: f64,
    distance_in_last_1_minute: f64,
    distance_in_last_10_seconds: f64,
    rotation_in_last_15_minutes: f64,
    rotation_in_last_10_minutes: f64,
    rotation_in_last_5_minutes: f64,
    rotation_in_last_1_minute: f64,
    rotation_in_last_10_seconds: f64,
    start_time: u128,
    last_log: u128,
    next_state_report: u128,
}

impl Default for SleepDetector {
    fn default() -> Self {
        Self::new()
    }
}

impl SleepDetector {
    pub fn new() -> Self {
        Self {
            events: Vec::new(),
            distance_in_last_10_seconds: 0.0,
            distance_in_last_1_minute: 0.0,
            distance_in_last_5_minutes: 0.0,
            distance_in_last_10_minutes: 0.0,
            distance_in_last_15_minutes: 0.0,
            rotation_in_last_10_seconds: 0.0,
            rotation_in_last_1_minute: 0.0,
            rotation_in_last_5_minutes: 0.0,
            rotation_in_last_10_minutes: 0.0,
            rotation_in_last_15_minutes: 0.0,
            start_time: 0,
            last_log: 0,
            next_state_report: 0,
        }
    }

    pub async fn log_pose(&mut self, position: [f32; 3], quaternion: [f64; 4]) {
        let now = current_time_ms();
        let event = PoseEvent {
            x: position[0],
            y: position[1],
            z: position[2],
            quaternion,
            timestamp: now,
        };
        self.events.push(event);
        let oldest_time = event.timestamp.saturating_sub(MAX_EVENT_AGE_MS);
        let old_event_count = self
            .events
            .iter()
            .take_while(|e| e.timestamp < oldest_time)
            .count();
        self.events.drain(..old_event_count);

        // Restart the observation window after a minute without poses
        if current_time_ms().saturating_sub(self.last_log) > 60_000 {
            self.start_time = current_time_ms();
        }
        self.last_log = event.timestamp;

        // Recompute movement only for the next published report
        if self.take_report_slot(current_time_ms()) {
            self.recompute_windows();
            self.send_state_report();
        }
    }

    fn take_report_slot(&mut self, now: u128) -> bool {
        if now <= self.next_state_report {
            return false;
        }
        self.next_state_report = now + 1000;
        true
    }

    fn recompute_windows(&mut self) {
        self.distance_in_last_15_minutes = self.distance_in_window(900_000);
        self.distance_in_last_10_minutes = self.distance_in_window(600_000);
        self.distance_in_last_5_minutes = self.distance_in_window(300_000);
        self.distance_in_last_1_minute = self.distance_in_window(60_000);
        self.distance_in_last_10_seconds = self.distance_in_window(10_000);
        self.rotation_in_last_15_minutes = self.rotation_in_window(900_000);
        self.rotation_in_last_10_minutes = self.rotation_in_window(600_000);
        self.rotation_in_last_5_minutes = self.rotation_in_window(300_000);
        self.rotation_in_last_1_minute = self.rotation_in_window(60_000);
        self.rotation_in_last_10_seconds = self.rotation_in_window(10_000);
    }

    fn distance_in_window(&self, window_ms: u128) -> f64 {
        let start_time = current_time_ms().saturating_sub(window_ms);
        let start_index = self
            .events
            .iter()
            .position(|e| e.timestamp >= start_time)
            .unwrap_or(0);
        let events = &self.events[start_index..];
        let mut total_distance = 0.0;
        for pair in events.windows(2) {
            total_distance += pair[0].distance_to(&pair[1]);
        }
        total_distance
    }

    fn rotation_in_window(&self, window_ms: u128) -> f64 {
        let start_time = current_time_ms().saturating_sub(window_ms);
        let start_index = self
            .events
            .iter()
            .position(|e| e.timestamp >= start_time)
            .unwrap_or(0);
        let events = &self.events[start_index..];
        let mut total_rotation = 0.0;
        for pair in events.windows(2) {
            total_rotation += pair[0].angular_distance_degrees(&pair[1]);
        }
        total_rotation
    }

    fn send_state_report(&self) {
        SleepDetectorStateReportEvent(SleepDetectorStateReport {
            distance_in_last_15_minutes: self.distance_in_last_15_minutes,
            distance_in_last_10_minutes: self.distance_in_last_10_minutes,
            distance_in_last_5_minutes: self.distance_in_last_5_minutes,
            distance_in_last_1_minute: self.distance_in_last_1_minute,
            distance_in_last_10_seconds: self.distance_in_last_10_seconds,
            rotation_in_last_15_minutes: self.rotation_in_last_15_minutes,
            rotation_in_last_10_minutes: self.rotation_in_last_10_minutes,
            rotation_in_last_5_minutes: self.rotation_in_last_5_minutes,
            rotation_in_last_1_minute: self.rotation_in_last_1_minute,
            rotation_in_last_10_seconds: self.rotation_in_last_10_seconds,
            start_time: self.start_time,
            last_log: self.last_log,
        })
        .emit();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saturated_history_preserves_all_ten_movement_totals() {
        let mut detector = SleepDetector::new();
        let now = current_time_ms();
        for (count, age) in [
            (9375, 700_000),
            (9375, 450_000),
            (7500, 180_000),
            (1562, 30_000),
            (313, 5_000),
        ] {
            for _ in 0..count {
                let index = detector.events.len();
                detector.events.push(PoseEvent {
                    x: index as f32,
                    y: 0.0,
                    z: 0.0,
                    quaternion: if index.is_multiple_of(2) {
                        [1.0, 0.0, 0.0, 0.0]
                    } else {
                        [
                            std::f64::consts::FRAC_1_SQRT_2,
                            0.0,
                            0.0,
                            std::f64::consts::FRAC_1_SQRT_2,
                        ]
                    },
                    timestamp: now - age,
                });
            }
        }
        assert_eq!(detector.events.len(), 28125);
        for (window_ms, event_count) in [
            (900_000, 28125),
            (600_000, 18750),
            (300_000, 9375),
            (60_000, 1875),
            (10_000, 313),
        ] {
            assert_eq!(
                detector
                    .events
                    .iter()
                    .filter(|event| event.timestamp >= now - window_ms)
                    .count(),
                event_count
            );
        }
        detector.recompute_windows();
        let distances = [
            detector.distance_in_last_15_minutes,
            detector.distance_in_last_10_minutes,
            detector.distance_in_last_5_minutes,
            detector.distance_in_last_1_minute,
            detector.distance_in_last_10_seconds,
        ];
        let rotations = [
            detector.rotation_in_last_15_minutes,
            detector.rotation_in_last_10_minutes,
            detector.rotation_in_last_5_minutes,
            detector.rotation_in_last_1_minute,
            detector.rotation_in_last_10_seconds,
        ];
        assert_eq!(distances, [28124.0, 18749.0, 9374.0, 1874.0, 312.0]);
        for (actual, expected) in
            rotations
                .into_iter()
                .zip([2_531_160.0, 1_687_410.0, 843_660.0, 168_660.0, 28_080.0])
        {
            assert!((actual - expected).abs() < 0.000001);
        }
    }

    #[test]
    fn report_gate_keeps_the_strict_one_second_boundary_without_catching_up() {
        let mut detector = SleepDetector::new();
        assert!(detector.take_report_slot(10_000));
        assert_eq!(detector.next_state_report, 11_000);
        for now in 10_000..=11_000 {
            assert!(!detector.take_report_slot(now));
        }
        assert!(detector.take_report_slot(11_001));
        assert!(detector.take_report_slot(80_000));
        assert!(!detector.take_report_slot(80_000));
        assert!(!detector.take_report_slot(81_000));
        assert!(detector.take_report_slot(81_001));
    }

    #[tokio::test]
    async fn poses_between_reports_retain_history_and_timestamps_without_recomputing() {
        let mut detector = SleepDetector::new();
        let before = current_time_ms();
        detector.next_state_report = u128::MAX;
        detector.distance_in_last_15_minutes = 123.0;
        detector.distance_in_last_10_minutes = 124.0;
        detector.distance_in_last_5_minutes = 125.0;
        detector.distance_in_last_1_minute = 126.0;
        detector.distance_in_last_10_seconds = 127.0;
        detector.rotation_in_last_15_minutes = 223.0;
        detector.rotation_in_last_10_minutes = 224.0;
        detector.rotation_in_last_5_minutes = 225.0;
        detector.rotation_in_last_1_minute = 226.0;
        detector.rotation_in_last_10_seconds = 227.0;
        detector.last_log = before - 60_001;
        detector.events.push(PoseEvent {
            x: 99.0,
            y: 0.0,
            z: 0.0,
            quaternion: [1.0, 0.0, 0.0, 0.0],
            timestamp: before - MAX_EVENT_AGE_MS - 1,
        });

        detector
            .log_pose([1.0, 2.0, 3.0], [1.0, 0.0, 0.0, 0.0])
            .await;
        assert_eq!(detector.events.len(), 1);
        assert_eq!(detector.last_log, detector.events[0].timestamp);
        assert!(detector.start_time >= before && detector.start_time <= current_time_ms());
        let start_time = detector.start_time;

        detector
            .log_pose([4.0, 5.0, 6.0], [1.0, 0.0, 0.0, 0.0])
            .await;
        assert_eq!(detector.events.len(), 2);
        assert_eq!(detector.last_log, detector.events[1].timestamp);
        assert_eq!(detector.start_time, start_time);
        assert_eq!(
            [
                detector.distance_in_last_15_minutes,
                detector.distance_in_last_10_minutes,
                detector.distance_in_last_5_minutes,
                detector.distance_in_last_1_minute,
                detector.distance_in_last_10_seconds,
            ],
            [123.0, 124.0, 125.0, 126.0, 127.0]
        );
        assert_eq!(
            [
                detector.rotation_in_last_15_minutes,
                detector.rotation_in_last_10_minutes,
                detector.rotation_in_last_5_minutes,
                detector.rotation_in_last_1_minute,
                detector.rotation_in_last_10_seconds,
            ],
            [223.0, 224.0, 225.0, 226.0, 227.0]
        );
    }
}
