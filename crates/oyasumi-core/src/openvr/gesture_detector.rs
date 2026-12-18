use nalgebra::{Quaternion, UnitQuaternion};

use super::current_time_ms;
use super::events::GestureDetectedEvent;
use super::models::GestureDetected;

const MAX_EVENT_AGE_MS: u128 = 5000; // 5 seconds

#[derive(Clone, Copy)]
struct YawEvent {
    yaw: f64,
    timestamp: u128,
}

pub struct GestureDetector {
    events: Vec<YawEvent>,
    last_detection: u128,
}

impl Default for GestureDetector {
    fn default() -> Self {
        Self::new()
    }
}

impl GestureDetector {
    pub fn new() -> Self {
        Self {
            events: Vec::new(),
            last_detection: 0,
        }
    }

    pub async fn log_pose(&mut self, _position: [f32; 3], quaternion: [f64; 4]) {
        let q = UnitQuaternion::from_quaternion(Quaternion::new(
            quaternion[3],
            quaternion[0],
            quaternion[1],
            quaternion[2],
        ));
        let yaw = (2.0 * q.as_ref().imag().y.atan2(q.as_ref().scalar()))
            * (180.0 / std::f64::consts::PI)
            + 180.0;
        let event = YawEvent {
            yaw,
            timestamp: current_time_ms(),
        };
        self.events.push(event);
        let oldest_time = event.timestamp.saturating_sub(MAX_EVENT_AGE_MS);
        let old_event_count = self
            .events
            .iter()
            .take_while(|e| e.timestamp < oldest_time)
            .count();
        self.events.drain(..old_event_count);

        let mut movements = Vec::with_capacity(self.events.len().saturating_sub(1));
        for pair in self.events.windows(2) {
            let yaw_diff = pair[1].yaw - pair[0].yaw;
            let yaw_diff = if yaw_diff > 180.0 {
                yaw_diff - 360.0
            } else if yaw_diff < -180.0 {
                yaw_diff + 360.0
            } else {
                yaw_diff
            };
            movements.push(yaw_diff);
        }

        let now = current_time_ms();
        if now.saturating_sub(self.last_detection) >= 5000 && self.detect_head_shake(&movements) {
            self.last_detection = now;
            GestureDetectedEvent(GestureDetected {
                gesture: "head_shake".to_string(),
            })
            .emit();
        }
    }

    fn detect_head_shake(&self, movements: &[f64]) -> bool {
        let mut offset_dir = 1.0;
        let change_dir_a = self.detect_angular_change(movements, -15.0);
        let change_dir_b = self.detect_angular_change(movements, 15.0);
        let start = if let Some(idx) = change_dir_a {
            idx
        } else if let Some(idx) = change_dir_b {
            offset_dir = -1.0;
            idx
        } else {
            return false;
        };
        let rest = &movements[start..];
        let Some(second) = self.detect_angular_change(rest, 30.0 * offset_dir) else {
            return false;
        };
        let rest = &rest[second..];
        self.detect_angular_change(rest, -15.0 * offset_dir)
            .is_some()
    }

    fn detect_angular_change(&self, data: &[f64], mut offset: f64) -> Option<usize> {
        let sign = if offset < 0.0 {
            offset = -offset;
            -1.0
        } else {
            1.0
        };
        let mut delta = 0.0;
        for (i, &item) in data.iter().enumerate() {
            delta += item * sign;
            if delta < 0.0 {
                delta = 0.0;
            }
            if delta >= offset {
                return Some(i);
            }
        }
        None
    }
}
