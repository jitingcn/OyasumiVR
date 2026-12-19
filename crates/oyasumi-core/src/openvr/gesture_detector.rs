use std::collections::VecDeque;

use nalgebra::{Quaternion, UnitQuaternion};

use super::current_time_ms;
use super::events::GestureDetectedEvent;
use super::models::GestureDetected;

const MAX_EVENT_AGE_MS: u128 = 5000; // 5 seconds

#[derive(Clone, Copy)]
struct YawEvent {
    yaw: f64,
    movement: f64,
    timestamp: u128,
}

pub struct GestureDetector {
    events: VecDeque<YawEvent>,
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
            events: VecDeque::new(),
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
        if self.record_yaw(yaw, current_time_ms()) {
            GestureDetectedEvent(GestureDetected {
                gesture: "head_shake".to_string(),
            })
            .emit();
        }
    }

    fn record_yaw(&mut self, yaw: f64, now: u128) -> bool {
        let oldest = now.saturating_sub(MAX_EVENT_AGE_MS);
        while self.events.front().is_some_and(|e| e.timestamp < oldest) {
            self.events.pop_front();
        }
        let diff = self.events.back().map_or(0.0, |last| yaw - last.yaw);
        let movement = if diff > 180.0 {
            diff - 360.0
        } else if diff < -180.0 {
            diff + 360.0
        } else {
            diff
        };
        self.events.push_back(YawEvent {
            yaw,
            movement,
            timestamp: now,
        });
        if now.saturating_sub(self.last_detection) < 5000 || self.events.len() < 4 {
            return false;
        }
        if !self.shake_in_direction(-1.0) && !self.shake_in_direction(1.0) {
            return false;
        }
        self.last_detection = now;
        true
    }

    fn shake_in_direction(&self, direction: f64) -> bool {
        // The first movement starts outside the retained window.
        self.detect_angular_change(1, 15.0 * direction)
            .and_then(|i| self.detect_angular_change(i + 1, -30.0 * direction))
            .and_then(|i| self.detect_angular_change(i + 1, 15.0 * direction))
            .is_some()
    }

    fn detect_angular_change(&self, start: usize, mut offset: f64) -> Option<usize> {
        let sign = if offset < 0.0 {
            offset = -offset;
            -1.0
        } else {
            1.0
        };
        let mut delta = 0.0;
        for (i, event) in self.events.iter().enumerate().skip(start) {
            delta += event.movement * sign;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shake_requires_three_legs_in_either_direction() {
        for offset in [-20.0, 20.0] {
            let mut detector = GestureDetector::new();
            assert!(!detector.record_yaw(180.0, 5000));
            assert!(!detector.record_yaw(180.0 + offset, 5100));
            assert!(!detector.record_yaw(180.0 - offset, 5200));
            assert!(detector.record_yaw(180.0, 5300));
        }
    }

    #[test]
    fn shake_crosses_yaw_wrap_and_accumulates_during_cooldown() {
        let mut detector = GestureDetector::new();
        for (time, yaw) in [(5000, 5.0), (5100, 345.0), (5200, 20.0)] {
            assert!(!detector.record_yaw(yaw, time));
        }
        assert!(detector.record_yaw(5.0, 5300));
        assert!(!detector.record_yaw(345.0, 10_100));
        assert!(!detector.record_yaw(20.0, 10_200));
        assert!(!detector.record_yaw(5.0, 10_299));
        assert!(detector.record_yaw(5.0, 10_300));
        assert!(!detector.record_yaw(5.0, 15_301));
    }
}
