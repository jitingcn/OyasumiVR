//! Whether the privileged launcher is installed and healthy, how to install it, and how to start
//! it.
//!
//! The launcher is a small binary in `%ProgramFiles%\OyasumiVR\privileged\`, started by a
//! triggerless scheduled task with highest privileges. Registering that task needs admin once.
//! Starting it needs nothing.

use super::sidecar_manager::StartOutcome;
use log::{error, info};
use std::path::PathBuf;
use std::time::Duration;

pub const LAUNCHER_EXE: &str = "oyasumivr-privileged-launcher.exe";
pub const SIDECAR_EXE: &str = "oyasumivr-elevated-sidecar.exe";

/// Where the app ships the launcher and the sidecar, relative to the executable's directory.
pub const LAUNCHER_RESOURCE_DIR: &str = "resources/privileged-launcher";
pub const SIDECAR_RESOURCE_DIR: &str = "resources/elevated-sidecar";

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum LauncherState {
    /// Not an administrator account, so no elevated token is available.
    NotSupported,
    NotInstalled,
    Outdated {
        installed: u32,
        expected: u32,
    },
    /// Installed by a build with a different signing key, so it would refuse this sidecar.
    KeyMismatch,
    /// The task exists but does not match what we registered.
    Untrusted {
        reason: String,
    },
    Ready,
}

#[cfg(windows)]
#[derive(serde::Deserialize)]
struct Marker {
    version: u32,
    #[serde(default)]
    key: String,
}

#[cfg(windows)]
pub fn privileged_dir() -> Option<PathBuf> {
    oyasumivr_shared::windows::program_files()
        .ok()
        .map(|p| p.join("OyasumiVR").join("privileged"))
}

#[cfg(not(windows))]
pub fn privileged_dir() -> Option<PathBuf> {
    None
}

#[cfg(windows)]
fn installed_launcher() -> Option<PathBuf> {
    privileged_dir().map(|p| p.join(LAUNCHER_EXE))
}

fn resource(dir: &str, file: &str) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(exe.parent()?.join(dir).join(file))
}

pub fn bundled_launcher() -> Option<PathBuf> {
    resource(LAUNCHER_RESOURCE_DIR, LAUNCHER_EXE)
}

pub fn bundled_sidecar() -> Option<PathBuf> {
    resource(SIDECAR_RESOURCE_DIR, SIDECAR_EXE)
}

/// Only an administrator account can use these features. Without an elevated token,
/// `RunLevel Highest` runs the sidecar unprivileged and every privileged call fails.
#[cfg(windows)]
pub fn supported() -> bool {
    oyasumivr_shared::windows::is_elevated() || can_elevate()
}

#[cfg(not(windows))]
pub fn supported() -> bool {
    false
}

/// Whether this account can produce an elevated token at all.
#[cfg(windows)]
fn can_elevate() -> bool {
    use windows::Win32::Security::{
        GetTokenInformation, TOKEN_ELEVATION_TYPE, TOKEN_QUERY, TokenElevationType,
        TokenElevationTypeFull, TokenElevationTypeLimited,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    // SAFETY: Queries the current process token elevation type with properly sized output storage and closes the token handle.
    unsafe {
        let mut token = windows::Win32::Foundation::HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return false;
        }
        let mut elevation = TOKEN_ELEVATION_TYPE::default();
        let mut returned = 0u32;
        let read = GetTokenInformation(
            token,
            TokenElevationType,
            Some((&mut elevation as *mut TOKEN_ELEVATION_TYPE).cast()),
            std::mem::size_of::<TOKEN_ELEVATION_TYPE>() as u32,
            &mut returned,
        )
        .is_ok();
        let _ = windows::Win32::Foundation::CloseHandle(token);
        if !read {
            return false;
        }
        elevation == TokenElevationTypeFull || elevation == TokenElevationTypeLimited
    }
}

#[cfg(windows)]
pub fn state() -> LauncherState {
    use log::warn;
    use oyasumivr_shared::windows::current_user_sid;
    use oyasumivr_shared::{PRIVILEGED_LAUNCHER_VERSION, elevated_sidecar_key_id, task};

    if !supported() {
        return LauncherState::NotSupported;
    }
    let (Some(dir), Some(expected_exe)) = (privileged_dir(), installed_launcher()) else {
        return LauncherState::NotInstalled;
    };
    if !expected_exe.is_file() {
        return LauncherState::NotInstalled;
    }

    let marker = match std::fs::read(dir.join("launcher.json"))
        .ok()
        .and_then(|raw| serde_json::from_slice::<Marker>(&raw).ok())
    {
        Some(marker) => marker,
        None => return LauncherState::NotInstalled,
    };

    let sid = match current_user_sid() {
        Ok(sid) if !sid.is_empty() => sid,
        _ => {
            return LauncherState::Untrusted {
                reason: "cannot read this account's sid, so the task cannot be checked".to_string(),
            };
        }
    };
    let registration = match task::registration(&sid) {
        Ok(registration) => registration,
        Err(e) => {
            info!("[Core] No usable privileged launcher task: {e}");
            return LauncherState::NotInstalled;
        }
    };
    if !registration.enabled {
        info!("[Core] The privileged launcher task is disabled");
        return LauncherState::NotInstalled;
    }
    let mismatch = if !paths_match(&registration.action_path, &expected_exe) {
        Some(format!("action points at {}", registration.action_path))
    } else if !registration.action_arguments.trim().is_empty() {
        Some(format!(
            "action carries arguments: {}",
            registration.action_arguments
        ))
    } else if !registration.run_level_is_highest {
        Some("run level is not highest".to_string())
    } else if !sddl_is_ours(&registration.sddl, &sid) {
        Some(format!("security descriptor is {}", registration.sddl))
    } else {
        None
    };
    if let Some(reason) = mismatch {
        warn!("[Core] Privileged launcher task is not trustworthy: {reason}");
        return LauncherState::Untrusted { reason };
    }
    if !marker.key.is_empty() && marker.key != elevated_sidecar_key_id() {
        warn!("[Core] The installed privileged launcher was built with a different signing key");
        return LauncherState::KeyMismatch;
    }

    if marker.version < PRIVILEGED_LAUNCHER_VERSION {
        return LauncherState::Outdated {
            installed: marker.version,
            expected: PRIVILEGED_LAUNCHER_VERSION,
        };
    }
    LauncherState::Ready
}

#[cfg(not(windows))]
pub fn state() -> LauncherState {
    LauncherState::NotSupported
}

#[allow(dead_code)]
fn paths_match(reported: &str, expected: &std::path::Path) -> bool {
    reported
        .trim()
        .trim_matches('"')
        .eq_ignore_ascii_case(expected.to_str().unwrap_or_default())
}

/// Anything wider than read and execute for the user is a way to re-aim the task.
#[allow(dead_code)]
fn sddl_is_ours(reported: &str, sid: &str) -> bool {
    let reported = reported.replace(' ', "");
    let Some(dacl) = reported.split("D:").nth(1).map(str::to_string) else {
        return false;
    };
    let owner = reported
        .split("O:")
        .nth(1)
        .map(|rest| {
            rest.split(['G', 'D', 'S', '('])
                .next()
                .unwrap_or_default()
                .to_string()
        })
        .unwrap_or_default();
    if owner != "BA" && owner != "SY" {
        return false;
    }
    let flags = dacl.split('(').next().unwrap_or_default();
    if !flags.contains('P') {
        return false;
    }
    let mut saw_system = false;
    let mut saw_administrators = false;
    let mut saw_user = false;

    for ace in dacl.split('(').skip(1) {
        let Some(ace) = ace.split(')').next() else {
            return false;
        };
        if ace.is_empty() {
            continue;
        }
        let fields: Vec<&str> = ace.split(';').collect();
        if fields.len() != 6 || fields[0] != "A" {
            return false;
        }
        let (rights, trustee) = (fields[2], fields[5]);
        match trustee {
            "SY" if rights == "FA" => saw_system = true,
            "BA" if rights == "FA" => saw_administrators = true,
            t if t == sid && (rights == "FRFX" || rights == "0x1200a9") => saw_user = true,
            _ => return false,
        }
    }
    saw_system && saw_administrators && saw_user
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallOutcome {
    Ok,
    PromptDeclined,
    Failed,
}

/// Runs the bundled launcher with `--install`, elevated. This is the one UAC prompt the user sees.
pub fn install() -> InstallOutcome {
    let Some(source) = bundled_launcher() else {
        error!("[Core] Cannot find the bundled privileged launcher");
        return InstallOutcome::Failed;
    };
    if !source.is_file() {
        error!(
            "[Core] The bundled privileged launcher is missing: {}",
            source.display()
        );
        return InstallOutcome::Failed;
    }
    match super::elevate::run_and_wait(&source, "--install") {
        Ok(0) => {
            info!("[Core] Installed the privileged launcher");
            InstallOutcome::Ok
        }
        Ok(code) => {
            error!("[Core] The privileged launcher installer exited with {code}");
            InstallOutcome::Failed
        }
        Err(super::elevate::ElevateError::Declined) => InstallOutcome::PromptDeclined,
        Err(e) => {
            error!("[Core] Could not run the privileged launcher installer: {e}");
            InstallOutcome::Failed
        }
    }
}

/// Starts the task. Needs no elevation and raises no prompt.
#[cfg(windows)]
pub fn trigger() -> Result<(), String> {
    let sid = oyasumivr_shared::windows::current_user_sid().map_err(|e| e.to_string())?;
    oyasumivr_shared::task::run(&sid).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
pub fn trigger() -> Result<(), String> {
    Err("privileged launcher is only supported on Windows".to_string())
}

/// The launcher's exit code from its last run, its only channel back to the core.
#[cfg(windows)]
pub fn last_launcher_result() -> Option<i32> {
    oyasumivr_shared::task::last_result(&oyasumivr_shared::windows::current_user_sid().ok()?).ok()
}

#[cfg(not(windows))]
pub fn last_launcher_result() -> Option<i32> {
    None
}

pub fn describe_launcher_result(code: i32) -> &'static str {
    match code {
        0 => "ok",
        0x0004_1301 => "the launcher is still running",
        0x0004_1303 => "the launcher has never run",
        10 => "the launcher was started without elevation",
        11 => "the launcher could not install itself",
        12 => "the launcher could not register its task",
        20 => "the launcher found no usable handshake",
        21 => "the launcher refused the sidecar's signature",
        22 => "the launcher could not stage the sidecar",
        23 => "the launcher could not start the sidecar",
        _ => "unknown launcher failure",
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(tag = "result", rename_all = "camelCase")]
pub enum EnableResult {
    Ok,
    /// The user dismissed the UAC prompt.
    PromptDeclined,
    InstallFailed,
    TaskFailed {
        reason: String,
        /// A fixed identifier for telemetry. Never a path, SID, or other text about the machine.
        code: String,
    },
    /// Not an administrator account, so these features stay unavailable.
    NotSupported,
}

/// How long enable waits for the sidecar to report in.
pub(super) const START_TIMEOUT: Duration =
    Duration::from_secs(super::sidecar_manager::GIVE_UP_AFTER.as_secs() + 1);

/// Makes sure the launcher is installed and healthy, then starts the sidecar.
pub async fn enable() -> EnableResult {
    let _transition = super::TRANSITION.lock().await;
    let through_task = super::uses_scheduled_task().await;
    if through_task && let Some(failure) = install_if_needed().await {
        return failure;
    }

    match super::commands::start_sidecar().await {
        outcome if outcome.is_on_its_way() => {}
        StartOutcome::Declined => return EnableResult::PromptDeclined,
        _ => {
            return EnableResult::TaskFailed {
                reason: "the elevated sidecar could not be started".to_string(),
                code: "startFailed".to_string(),
            };
        }
    }

    if !super::wait_until_started(START_TIMEOUT).await {
        let (reason, code) = match (through_task, last_launcher_result()) {
            (true, Some(result)) => (
                describe_launcher_result(result),
                format!("launcherExit{result}"),
            ),
            (true, None) => (
                "the launcher reported no result",
                "noLauncherResult".to_string(),
            ),
            (false, _) => (
                "the elevated sidecar did not report in",
                "notReportedIn".to_string(),
            ),
        };
        error!("[Core] The elevated sidecar did not start: {reason}");
        return EnableResult::TaskFailed {
            reason: reason.to_string(),
            code,
        };
    }
    EnableResult::Ok
}

/// `None` when the launcher is ready to start a sidecar.
async fn install_if_needed() -> Option<EnableResult> {
    match tokio::task::spawn_blocking(state).await {
        Ok(LauncherState::NotSupported) => {
            info!("[Core] Elevated features are unavailable on this account");
            return Some(EnableResult::NotSupported);
        }
        Ok(LauncherState::Ready) => return None,
        Ok(_) => {}
        Err(e) => {
            error!("[Core] Could not read the privileged launcher state: {e}");
            return Some(EnableResult::InstallFailed);
        }
    }

    crate::events::emit_event(
        super::events::ELEVATION_PROMPT_SHOWN_EVENT,
        &super::events::ElevationPromptShownEvent,
    );
    match tokio::task::spawn_blocking(install).await {
        Ok(InstallOutcome::Ok) => {}
        Ok(InstallOutcome::PromptDeclined) => return Some(EnableResult::PromptDeclined),
        Ok(InstallOutcome::Failed) => return Some(EnableResult::InstallFailed),
        Err(e) => {
            error!("[Core] The privileged launcher installer panicked: {e}");
            return Some(EnableResult::InstallFailed);
        }
    }

    match tokio::task::spawn_blocking(state).await {
        Ok(LauncherState::Ready) => None,
        Ok(LauncherState::Untrusted { reason }) => Some(EnableResult::TaskFailed {
            reason,
            code: "untrustedAfterInstall".to_string(),
        }),
        Ok(other) => Some(EnableResult::TaskFailed {
            reason: format!("the launcher is {other:?} after installing"),
            code: "notReadyAfterInstall".to_string(),
        }),
        Err(e) => {
            error!("[Core] Could not read the privileged launcher state: {e}");
            Some(EnableResult::InstallFailed)
        }
    }
}

#[cfg(test)]
mod tests {
    const SID: &str = "S-1-5-21-1-2-3-1001";

    #[test]
    fn task_failure_matches_the_frontend_contract() {
        assert_eq!(
            serde_json::to_value(super::EnableResult::TaskFailed {
                reason: "the launcher could not stage the sidecar".to_string(),
                code: "launcherExit22".to_string(),
            })
            .unwrap(),
            serde_json::json!({
                "result": "taskFailed",
                "reason": "the launcher could not stage the sidecar",
                "code": "launcherExit22",
            })
        );
    }

    #[test]
    fn accepts_the_descriptor_we_register() {
        assert!(super::sddl_is_ours(
            &format!("O:BAD:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})"),
            SID
        ));
        assert!(super::sddl_is_ours(
            &format!("O:BAG:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FRFX;;;{SID})"),
            SID
        ));
    }

    #[test]
    fn rejects_an_extra_ace_for_another_trustee() {
        assert!(!super::sddl_is_ours(
            &format!("O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})(A;;FA;;;WD)"),
            SID
        ));
    }

    #[test]
    fn rejects_write_access_for_the_user() {
        assert!(!super::sddl_is_ours(
            &format!("O:BAD:P(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;{SID})"),
            SID
        ));
    }

    #[test]
    fn rejects_a_descriptor_missing_an_expected_ace() {
        assert!(!super::sddl_is_ours(
            &format!("O:BAD:P(A;;FA;;;SY)(A;;0x1200a9;;;{SID})"),
            SID
        ));
        assert!(!super::sddl_is_ours("", SID));
    }

    #[test]
    fn rejects_a_dacl_that_is_not_protected() {
        assert!(!super::sddl_is_ours(
            &format!("O:BAD:AI(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})"),
            SID
        ));
    }

    #[test]
    fn rejects_an_owner_who_is_not_an_administrator() {
        assert!(!super::sddl_is_ours(
            &format!("O:{SID}D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})"),
            SID
        ));
        assert!(!super::sddl_is_ours(
            &format!("D:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})"),
            SID
        ));
    }

    #[test]
    fn paths_match_ignores_quoting_and_case() {
        let expected = std::path::Path::new(r"C:\Program Files\OyasumiVR\privileged\x.exe");
        assert!(super::paths_match(
            r"C:\Program Files\OyasumiVR\privileged\x.exe",
            expected
        ));
        assert!(super::paths_match(
            r#"  "C:\program files\oyasumivr\privileged\X.EXE"  "#,
            expected
        ));
        assert!(!super::paths_match(
            r"C:\Windows\System32\cmd.exe",
            expected
        ));
        assert!(!super::paths_match("", expected));
    }

    #[test]
    fn rejects_a_deny_ace_and_a_conditional_ace() {
        assert!(!super::sddl_is_ours(
            &format!("O:BAD:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})(D;;FA;;;WD)"),
            SID
        ));
        assert!(!super::sddl_is_ours(
            &format!(
                "O:BAD:PAI(XA;;FA;;;WD;(Member_of{{SID(BA)}}))(A;;FA;;;SY)(A;;FA;;;BA)(A;;0x1200a9;;;{SID})"
            ),
            SID
        ));
    }

    #[test]
    fn the_scheduler_results_are_not_reported_as_a_launcher_failure() {
        assert_eq!(super::describe_launcher_result(0), "ok");
        assert_eq!(
            super::describe_launcher_result(0x0004_1301),
            "the launcher is still running"
        );
        assert_eq!(
            super::describe_launcher_result(0x0004_1303),
            "the launcher has never run"
        );
        assert_eq!(
            super::describe_launcher_result(21),
            "the launcher refused the sidecar's signature"
        );
    }

    #[test]
    fn the_wait_outlasts_the_give_up_timer() {
        assert!(super::START_TIMEOUT > super::super::sidecar_manager::GIVE_UP_AFTER);
    }

    #[cfg(windows)]
    #[test]
    fn an_elevated_process_is_supported() {
        assert!(!oyasumivr_shared::windows::is_elevated() || super::supported());
        assert!(
            !oyasumivr_shared::windows::is_elevated()
                || super::state() != super::LauncherState::NotSupported
        );
    }
}
