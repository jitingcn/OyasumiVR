use super::sidecar_manager::StartOutcome;

pub use super::afterburner::msi_afterburner_set_profile;
pub use super::nvml::{
    nvml_get_devices, nvml_reset_gpu_locked_clocks, nvml_set_gpu_locked_clocks,
    nvml_set_power_management_limit, nvml_status,
};
pub use super::rtss::{
    RtssStatusInfo, rtss_get_frame_limit, rtss_get_status, rtss_set_frame_limit, rtss_start,
};

/// Starts the sidecar and says what the attempt did. On the scheduled task path `Started` means
/// the task was asked to run, which is not the same as the sidecar running.
pub(super) async fn start_sidecar() -> StartOutcome {
    let mut sidecar_manager_guard = super::SIDECAR_MANAGER.lock().await;
    let Some(sidecar_manager) = sidecar_manager_guard.as_mut() else {
        return StartOutcome::Failed;
    };
    sidecar_manager.start().await
}

pub async fn elevated_sidecar_started() -> bool {
    let sidecar_manager_guard = super::SIDECAR_MANAGER.lock().await;
    let Some(sidecar_manager) = sidecar_manager_guard.as_ref() else {
        return false;
    };
    sidecar_manager.has_started().await
}

pub async fn elevated_sidecar_get_grpc_web_port() -> Option<u32> {
    let manager_guard = super::SIDECAR_MANAGER.lock().await;
    match manager_guard.as_ref() {
        Some(manager) => *manager.grpc_web_port.lock().await,
        None => None,
    }
}

pub async fn elevated_sidecar_get_grpc_port() -> Option<u32> {
    let manager_guard = super::SIDECAR_MANAGER.lock().await;
    match manager_guard.as_ref() {
        Some(manager) => *manager.grpc_port.lock().await,
        None => None,
    }
}

/// The one call that can raise a UAC prompt. The result distinguishes a declined prompt from a
/// failure, which the UI reports differently.
pub async fn elevated_features_enable() -> super::launcher::EnableResult {
    super::launcher::enable().await
}

pub async fn elevated_sidecar_release() -> bool {
    let _transition = super::TRANSITION.lock().await;
    if super::uses_interactive_elevation().await {
        return false;
    }
    super::request_stop().await;
    let mut guard = super::SIDECAR_MANAGER.lock().await;
    if let Some(manager) = guard.as_mut()
        && manager.has_started().await
        && !manager.stop_and_stay_stopped().await
    {
        return false;
    }
    *super::SIDECAR_GRPC_CLIENT.lock().await = None;
    true
}

pub async fn elevated_features_disable() -> DisableResult {
    // Taken before the manager lock, the same order enable uses.
    let _transition = super::TRANSITION.lock().await;
    let launcher_cleanup = super::remove_privileged_launcher().await;
    let handshake_cleanup = super::remove_launcher_handshake();
    let cleanup_process = match &launcher_cleanup {
        Ok(super::LauncherCleanup::RemoveInstallation(process_id)) => {
            super::CleanupProcess::open(*process_id).map(Some)
        }
        _ => Ok(None),
    };
    super::request_stop().await;
    let mut manager_guard = super::SIDECAR_MANAGER.lock().await;
    if let Some(manager) = manager_guard.as_mut() {
        manager.stop_and_stay_stopped().await;
    }
    drop(manager_guard);
    let cleanup_result = match cleanup_process {
        Ok(Some(process)) => tokio::task::spawn_blocking(move || {
            process.wait(std::time::Duration::from_secs(5))?;
            super::remove_cleanup_helper()
        })
        .await
        .map_err(|e| format!("cannot join the cleanup wait: {e}"))
        .and_then(|result| result),
        Ok(None)
            if matches!(
                &launcher_cleanup,
                Ok(super::LauncherCleanup::AlreadyRemoved)
            ) =>
        {
            super::remove_cleanup_helper()
        }
        Ok(None) => Ok(()),
        Err(e) => Err(e),
    };
    let cleanup_errors: Vec<_> = [
        handshake_cleanup.err(),
        launcher_cleanup.err(),
        cleanup_result.err(),
    ]
    .into_iter()
    .flatten()
    .collect();
    if !cleanup_errors.is_empty() {
        let reason = cleanup_errors.join("; ");
        log::error!("[Core] Could not remove the privileged launcher: {reason}");
        return DisableResult::CleanupFailed { reason };
    }
    DisableResult::Ok
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "result", rename_all = "camelCase")]
pub enum DisableResult {
    Ok,
    CleanupFailed { reason: String },
}

#[cfg(test)]
mod tests {
    use super::DisableResult;

    #[test]
    fn cleanup_failure_matches_the_frontend_contract() {
        assert_eq!(
            serde_json::to_value(DisableResult::CleanupFailed {
                reason: "Task Scheduler refused deletion".to_string(),
            })
            .unwrap(),
            serde_json::json!({
                "result": "cleanupFailed",
                "reason": "Task Scheduler refused deletion",
            })
        );
    }
}
