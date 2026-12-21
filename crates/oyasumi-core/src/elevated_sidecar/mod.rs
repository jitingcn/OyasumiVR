pub mod afterburner;
pub mod commands;
pub mod elevate;
pub mod events;
pub mod launcher;
pub mod nvml;
pub mod rtss;
pub mod sidecar_manager;

use super::grpc::models::{
    elevated_sidecar::oyasumi_elevated_sidecar_client::OyasumiElevatedSidecarClient,
    oyasumi_core::ElevatedSidecarStartArgs,
};
use events::{
    ELEVATED_SIDECAR_STARTED_EVENT, ELEVATED_SIDECAR_STOPPED_EVENT, ElevatedSidecarStartedEvent,
    ElevatedSidecarStoppedEvent,
};
use log::{info, warn};
use sidecar_manager::{SidecarLaunch, SidecarManager};
use std::sync::{
    LazyLock,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tokio::sync::Mutex;
use tonic::transport::Channel;

pub use afterburner::msi_afterburner_set_profile;
pub use nvml::{
    nvml_get_devices, nvml_reset_gpu_locked_clocks, nvml_set_gpu_locked_clocks,
    nvml_set_power_management_limit, nvml_status,
};
pub use rtss::{
    RtssStatusInfo, rtss_get_frame_limit, rtss_get_status, rtss_set_frame_limit, rtss_start,
};

pub static SIDECAR_GRPC_CLIENT: LazyLock<Mutex<Option<OyasumiElevatedSidecarClient<Channel>>>> =
    LazyLock::new(Default::default);
static SIDECAR_MANAGER: LazyLock<Mutex<Option<SidecarManager>>> = LazyLock::new(Default::default);
static ERROR_REPORTING_ENABLED: AtomicBool = AtomicBool::new(false);
/// Held across a whole enable or disable to serialize transitions.
pub(super) static TRANSITION: LazyLock<Mutex<()>> = LazyLock::new(Default::default);

pub async fn init() {
    let (tx, mut rx) = tokio::sync::mpsc::channel(10);
    let launch = choose_launch_strategy();
    info!("[Core] Elevated sidecar launch strategy: {launch:?}");
    *SIDECAR_MANAGER.lock().await = Some(SidecarManager::new(
        "ELEVATED".to_string(),
        "resources/elevated-sidecar/".to_string(),
        "oyasumivr-elevated-sidecar.exe".to_string(),
        tx,
        false,
        vec![],
        launch,
    ));
    tokio::spawn(async move {
        while rx.recv().await.is_some() {
            let guard = SIDECAR_MANAGER.lock().await;
            if let Some(manager) = guard.as_ref()
                && manager.has_started().await
            {
                continue;
            }
            *SIDECAR_GRPC_CLIENT.lock().await = None;
            crate::events::emit_event(ELEVATED_SIDECAR_STOPPED_EVENT, &ElevatedSidecarStoppedEvent);
        }
    });
}

#[cfg(windows)]
fn is_process_elevated() -> bool {
    oyasumivr_shared::windows::is_elevated()
}

#[cfg(not(windows))]
fn is_process_elevated() -> bool {
    false
}

/// A debug build never installs a prompt-free privileged task, and an elevated core needs none.
fn choose_launch_strategy() -> SidecarLaunch {
    if is_process_elevated() {
        return SidecarLaunch::Spawn;
    }
    if crate::BUILD_FLAVOUR == crate::BuildFlavour::Dev {
        return SidecarLaunch::ElevatedSpawn;
    }
    SidecarLaunch::ScheduledTask
}

/// Waits for the sidecar to report in, releasing the manager lock between polls so the start
/// signal can be handled.
pub async fn wait_until_started(timeout: Duration) -> bool {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        if commands::elevated_sidecar_started().await {
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

/// Whether the elevated sidecar goes through the privileged launcher's scheduled task.
pub async fn uses_scheduled_task() -> bool {
    let manager_guard = SIDECAR_MANAGER.lock().await;
    manager_guard
        .as_ref()
        .map(|m| m.launch == SidecarLaunch::ScheduledTask)
        .unwrap_or(false)
}

/// Whether starting the elevated sidecar prompts UAC interactively (Dev builds).
pub async fn uses_interactive_elevation() -> bool {
    let manager_guard = SIDECAR_MANAGER.lock().await;
    manager_guard
        .as_ref()
        .map(|m| m.launch == SidecarLaunch::ElevatedSpawn)
        .unwrap_or(false)
}

pub async fn set_error_reporting_enabled(enabled: bool) {
    let enabled = enabled && crate::BUILD_FLAVOUR != crate::BuildFlavour::Dev;
    ERROR_REPORTING_ENABLED.store(enabled, Ordering::Relaxed);
    let mut manager_guard = SIDECAR_MANAGER.lock().await;
    let Some(manager) = manager_guard.as_mut() else {
        return;
    };
    manager
        .set_arg("--error-reporting-enabled", enabled, true)
        .await;
    drop(manager_guard);
    let client = SIDECAR_GRPC_CLIENT.lock().await.clone();
    if let Some(mut client) = client {
        for attempt in 0..3 {
            let result = tokio::time::timeout(
                Duration::from_millis(500),
                client.set_error_reporting_enabled(tonic::Request::new(
                    super::grpc::models::elevated_sidecar::SetErrorReportingEnabledRequest {
                        enabled,
                    },
                )),
            )
            .await;
            if matches!(result, Ok(Ok(_))) {
                return;
            }
            if attempt < 2 {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        }
        if enabled {
            warn!("[Core] Failed to enable elevated sidecar error reporting");
            return;
        }
        warn!("[Core] Failed to disable elevated sidecar error reporting; stopping it");
        let stopped = matches!(
            tokio::time::timeout(
                Duration::from_millis(500),
                client.request_stop(tonic::Request::new(
                    super::grpc::models::elevated_sidecar::Empty {},
                )),
            )
            .await,
            Ok(Ok(_))
        );
        if !stopped {
            retry_disabled_consent();
        }
    }
}

fn retry_disabled_consent() {
    tokio::spawn(async {
        for _ in 0..30 {
            if ERROR_REPORTING_ENABLED.load(Ordering::Relaxed) {
                return;
            }
            let client = SIDECAR_GRPC_CLIENT.lock().await.clone();
            if let Some(mut client) = client {
                let result = tokio::time::timeout(
                    Duration::from_millis(500),
                    client.set_error_reporting_enabled(tonic::Request::new(
                        super::grpc::models::elevated_sidecar::SetErrorReportingEnabledRequest {
                            enabled: false,
                        },
                    )),
                )
                .await;
                if matches!(result, Ok(Ok(_))) {
                    return;
                }
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        warn!("[Core] Elevated sidecar did not acknowledge disabled error reporting consent");
    });
}

pub async fn request_stop() {
    let client = SIDECAR_GRPC_CLIENT.lock().await.clone();
    let Some(mut client) = client else {
        return;
    };
    info!("[Core] Stopping current sidecar...");
    let stopped = matches!(
        tokio::time::timeout(
            Duration::from_secs(2),
            client.request_stop(tonic::Request::new(
                super::grpc::models::elevated_sidecar::Empty {},
            )),
        )
        .await,
        Ok(Ok(_))
    );
    if !stopped {
        warn!("[Core] The elevated sidecar did not acknowledge the stop request");
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LauncherCleanup {
    RemoveInstallation(u32),
    RetainInstallation,
    AlreadyRemoved,
}

async fn remove_privileged_launcher() -> Result<LauncherCleanup, String> {
    if SIDECAR_GRPC_CLIENT.lock().await.is_none() {
        if cleanup_already_complete().await? {
            return Ok(LauncherCleanup::AlreadyRemoved);
        }
        if uses_scheduled_task().await {
            let state = tokio::task::spawn_blocking(launcher::state)
                .await
                .map_err(|e| format!("cannot inspect the privileged launcher: {e}"))?;
            if state != launcher::LauncherState::Ready {
                return Err(format!(
                    "the elevated sidecar is not running and the launcher is {state:?}"
                ));
            }
        }
        if !commands::start_sidecar().await.is_on_its_way()
            || !wait_until_started(launcher::START_TIMEOUT).await
        {
            return Err("the elevated sidecar could not be started for cleanup".to_string());
        }
    }
    let Some(mut client) = SIDECAR_GRPC_CLIENT.lock().await.clone() else {
        return Err("the elevated sidecar did not connect for cleanup".to_string());
    };
    match tokio::time::timeout(
        Duration::from_secs(5),
        client.remove_privileged_launcher(tonic::Request::new(
            super::grpc::models::elevated_sidecar::Empty {},
        )),
    )
    .await
    {
        Ok(Ok(response)) => {
            let response = response.into_inner();
            if response.installation_retained {
                Ok(LauncherCleanup::RetainInstallation)
            } else if response.cleanup_process_id != 0 {
                Ok(LauncherCleanup::RemoveInstallation(
                    response.cleanup_process_id,
                ))
            } else {
                Err("the cleanup process reported no process id".to_string())
            }
        }
        Ok(Err(e)) => Err(e.message().to_string()),
        Err(_) => Err("cleanup timed out".to_string()),
    }
}

#[cfg(windows)]
struct CleanupProcess(usize);

#[cfg(windows)]
impl CleanupProcess {
    fn open(process_id: u32) -> Result<Self, String> {
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
        };

        // SAFETY: `OpenProcess` returns either null or an owned process handle wrapped in `Self`.
        let handle = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                process_id,
            )
        };
        if handle.is_null() {
            return Err(format!(
                "cannot open cleanup process {process_id}: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(Self(handle as usize))
    }

    fn wait(self, timeout: Duration) -> Result<(), String> {
        use windows_sys::Win32::Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT};
        use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};

        let handle = self.0 as windows_sys::Win32::Foundation::HANDLE;
        // SAFETY: `handle` is a valid process handle owned by `self` until `Drop`.
        let wait = unsafe { WaitForSingleObject(handle, timeout.as_millis() as u32) };
        if wait == WAIT_TIMEOUT {
            return Err("the cleanup process did not finish in time".to_string());
        }
        if wait != WAIT_OBJECT_0 {
            return Err(format!(
                "cannot wait for the cleanup process: {}",
                std::io::Error::last_os_error()
            ));
        }
        let mut exit_code = 0u32;
        // SAFETY: `handle` is still valid and `exit_code` points to initialized writable storage.
        if unsafe { GetExitCodeProcess(handle, &mut exit_code) } == 0 {
            return Err(format!(
                "cannot read the cleanup process result: {}",
                std::io::Error::last_os_error()
            ));
        }
        match exit_code {
            0 => Ok(()),
            code => Err(format!("the cleanup process exited with code {code}")),
        }
    }
}

#[cfg(windows)]
impl Drop for CleanupProcess {
    fn drop(&mut self) {
        // SAFETY: `self.0` is an owned process handle opened by `CleanupProcess::open`.
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(
                self.0 as windows_sys::Win32::Foundation::HANDLE,
            );
        }
    }
}

#[cfg(not(windows))]
struct CleanupProcess;

#[cfg(not(windows))]
impl CleanupProcess {
    fn open(_process_id: u32) -> Result<Self, String> {
        Ok(Self)
    }

    fn wait(self, _timeout: Duration) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(windows)]
fn remove_cleanup_helper() -> Result<(), String> {
    let dir = oyasumivr_shared::windows::privileged_cleanup_dir()
        .map_err(|e| format!("cannot resolve the cleanup helper directory: {e}"))?;
    let exe = dir.join(oyasumivr_shared::windows::PRIVILEGED_LAUNCHER_CLEANUP_EXE);
    match std::fs::remove_file(&exe) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("cannot delete {}: {e}", exe.display())),
    }
    match std::fs::remove_dir(&dir) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("cannot delete {}: {e}", dir.display())),
    }
}

#[cfg(not(windows))]
fn remove_cleanup_helper() -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
async fn cleanup_already_complete() -> Result<bool, String> {
    if wait_until_privileged_launcher_removed(Duration::from_secs(1)).await {
        let task_exists = tokio::task::spawn_blocking(|| {
            let sid = oyasumivr_shared::windows::current_user_sid()?;
            oyasumivr_shared::task::exists(&sid)
        })
        .await
        .map_err(|e| format!("cannot inspect the scheduled task: {e}"))?
        .map_err(|e| format!("cannot inspect the scheduled task: {e}"))?;
        return Ok(!task_exists);
    }
    Ok(false)
}

#[cfg(not(windows))]
async fn cleanup_already_complete() -> Result<bool, String> {
    Ok(true)
}

#[cfg(windows)]
fn remove_launcher_handshake() -> Result<(), String> {
    let path = oyasumivr_shared::handshake::path()
        .map_err(|e| format!("cannot resolve the launcher handshake: {e}"))?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("cannot delete {}: {e}", path.display())),
    }
}

#[cfg(not(windows))]
fn remove_launcher_handshake() -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
async fn wait_until_privileged_launcher_removed(timeout: Duration) -> bool {
    let Some(dir) = launcher::privileged_dir() else {
        return false;
    };
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        if !dir.exists() {
            return true;
        }
        if tokio::time::Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Returned when a sidecar reports in that the core never asked for. The gRPC layer turns it into
/// an error status, which the sidecar treats as fatal.
#[derive(Debug)]
pub struct SidecarRejected;

impl std::fmt::Display for SidecarRejected {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "this sidecar was not requested")
    }
}

impl std::error::Error for SidecarRejected {}

pub async fn handle_elevated_sidecar_start(
    args: &ElevatedSidecarStartArgs,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let manager_guard = SIDECAR_MANAGER.lock().await;
    let Some(manager) = manager_guard.as_ref() else {
        return Err(Box::new(SidecarRejected));
    };
    if !manager
        .handle_start_signal(Some(args.grpc_port), Some(args.grpc_web_port), args.pid)
        .await
    {
        return Err(Box::new(SidecarRejected));
    }
    let mut client_guard = SIDECAR_GRPC_CLIENT.lock().await;
    let mut grpc_client = tokio::time::timeout(
        Duration::from_secs(2),
        OyasumiElevatedSidecarClient::connect(format!("http://127.0.0.1:{}", args.grpc_port)),
    )
    .await??;
    let consent_result = tokio::time::timeout(
        Duration::from_millis(500),
        grpc_client.set_error_reporting_enabled(tonic::Request::new(
            super::grpc::models::elevated_sidecar::SetErrorReportingEnabledRequest {
                enabled: ERROR_REPORTING_ENABLED.load(Ordering::Relaxed),
            },
        )),
    )
    .await;
    if !matches!(consent_result, Ok(Ok(_))) {
        warn!("[Core] Elevated sidecar did not acknowledge startup error reporting consent");
    }
    *client_guard = Some(grpc_client);
    drop(client_guard);
    crate::events::emit_event(
        ELEVATED_SIDECAR_STARTED_EVENT,
        &ElevatedSidecarStartedEvent(args.grpc_web_port),
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::grpc::models::elevated_sidecar::{
        NvmlSetGpuLockedClocksError, NvmlSetPowerManagementLimitError, NvmlStatus, RtssStatus,
        SetMsiAfterburnerProfileError,
    };
    use super::*;

    #[tokio::test]
    async fn nvml_and_afterburner_report_unavailable_when_sidecar_stopped() {
        *SIDECAR_GRPC_CLIENT.lock().await = None;
        assert_eq!(nvml_status().await, NvmlStatus::SidecarUnavailable);
        assert_eq!(
            nvml_get_devices().await,
            Err(NvmlStatus::SidecarUnavailable)
        );
        assert_eq!(
            nvml_set_power_management_limit("GPU-0".to_string(), 150).await,
            Err(NvmlSetPowerManagementLimitError::UnknownError)
        );
        assert_eq!(
            nvml_set_gpu_locked_clocks("GPU-0".to_string(), 210, 450).await,
            Err(NvmlSetGpuLockedClocksError::SidecarUnavailable)
        );
        assert_eq!(
            nvml_reset_gpu_locked_clocks("GPU-0".to_string()).await,
            Err(NvmlSetGpuLockedClocksError::SidecarUnavailable)
        );
        assert_eq!(
            msi_afterburner_set_profile("MSIAfterburner.exe".to_string(), 1).await,
            Err(SetMsiAfterburnerProfileError::UnknownError)
        );
        assert_eq!(
            rtss_get_status(String::new()).await,
            RtssStatusInfo {
                status: RtssStatus::SidecarUnavailable,
                resolved_path: String::new(),
                running: false,
            }
        );
        assert_eq!(
            rtss_start(String::new()).await,
            RtssStatusInfo {
                status: RtssStatus::SidecarUnavailable,
                resolved_path: String::new(),
                running: false,
            }
        );
        assert_eq!(
            rtss_get_frame_limit(String::new(), "VRChat.exe".to_string()).await,
            Err(RtssStatus::SidecarUnavailable)
        );
        assert_eq!(
            rtss_set_frame_limit(String::new(), "VRChat.exe".to_string(), 15).await,
            Err(RtssStatus::SidecarUnavailable)
        );
    }

    #[tokio::test]
    async fn interactive_elevation_keeps_sidecar_alive_on_idle_release() {
        let (tx, _rx) = tokio::sync::mpsc::channel(4);
        let manager = SidecarManager::new(
            "ELEVATED".to_string(),
            "resources/elevated-sidecar/".to_string(),
            "oyasumivr-elevated-sidecar.exe".to_string(),
            tx,
            false,
            vec![],
            SidecarLaunch::ElevatedSpawn,
        );
        *SIDECAR_MANAGER.lock().await = Some(manager);
        assert!(uses_interactive_elevation().await);
        assert!(!commands::elevated_sidecar_release().await);
        *SIDECAR_MANAGER.lock().await = None;
    }
}
