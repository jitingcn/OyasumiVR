use serde::Serialize;

use super::{DebugSnapshot, SleepingPose};

#[derive(Debug, Clone, Serialize)]
pub struct SleepingPoseUpdateEvent(pub SleepingPose);

impl SleepingPoseUpdateEvent {
    pub const NAME: &'static str = "sleeping-pose-update-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SleepingPoseDebugEvent(pub DebugSnapshot);

impl SleepingPoseDebugEvent {
    pub const NAME: &'static str = "sleeping-pose-debug-event";

    pub fn emit(&self) {
        crate::events::emit_event(Self::NAME, self);
    }
}
