use serde::{Deserialize, Serialize};

pub const ELEVATED_SIDECAR_STARTED_EVENT: &str = "elevated-sidecar-started-event";
pub const ELEVATED_SIDECAR_STOPPED_EVENT: &str = "elevated-sidecar-stopped-event";
pub const ELEVATION_PROMPT_SHOWN_EVENT: &str = "elevation-prompt-shown-event";

/// Carries the sidecar's gRPC-web port.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct ElevatedSidecarStartedEvent(pub u32);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct ElevatedSidecarStoppedEvent;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct ElevationPromptShownEvent;
