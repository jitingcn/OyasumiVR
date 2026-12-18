use serde::{Deserialize, Serialize};

pub const VRC_LOG_EVENT: &str = "vrc-log-event";
pub const VRC_LOG_CURRENT_FILE_EVENT: &str = "vrc-log-current-file-event";

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VRCLogEvent {
    pub time: u64,
    pub event: String,
    pub data: String,
    pub initial_load: bool,
}

/// The VRChat log file the parser reads, if any.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct VrcLogCurrentFileEvent(pub Option<String>);
