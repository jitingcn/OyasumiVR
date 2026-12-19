use std::{
    ffi::OsStr,
    sync::{
        LazyLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

#[cfg(windows)]
use log::error;
use log::info;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tokio::sync::{Mutex, MutexGuard};

use super::{VRCHAT_ACTIVE, events::VrchatProcessActiveEvent};

const VRCHAT: &str = "VRChat.exe";
static SYSINFO: LazyLock<Mutex<System>> = LazyLock::new(|| Mutex::new(System::new()));
static MONITOR_STARTED: AtomicBool = AtomicBool::new(false);

async fn process_table(refresh: bool) -> MutexGuard<'static, System> {
    let mut system = SYSINFO.lock().await;
    if refresh || system.processes().is_empty() {
        let updated = system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing().without_tasks(),
        );
        if updated > 0 {
            let running = system
                .processes_by_exact_name(OsStr::new(VRCHAT))
                .next()
                .is_some();
            let mut active = VRCHAT_ACTIVE.lock().await;
            update_vrchat_active(&mut active, running);
        }
    }
    system
}

fn update_vrchat_active(active: &mut bool, running: bool) {
    if *active != running {
        *active = running;
        VrchatProcessActiveEvent(running).emit();
        let state = if running { "started" } else { "stopped" };
        info!("[Core] Detected VRChat process has {state}");
    }
}

pub fn init_process_monitor() {
    if MONITOR_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    tokio::task::spawn(async {
        let mut running = is_process_active(VRCHAT, false).await;
        loop {
            let seconds = if running { 1 } else { 3 };
            tokio::time::sleep(Duration::from_secs(seconds)).await;
            running = is_process_active(VRCHAT, true).await;
        }
    });
}

pub async fn is_process_active(process_name: &str, refresh_processes: bool) -> bool {
    let sysinfo = process_table(refresh_processes).await;
    if process_name == VRCHAT {
        return *VRCHAT_ACTIVE.lock().await;
    }
    sysinfo
        .processes_by_exact_name(OsStr::new(process_name))
        .next()
        .is_some()
}

/// Without `kill`, this only requests a close: the target may ignore it, so the caller must escalate.
pub async fn stop_process(process_name: &str, kill: bool) {
    let sysinfo = process_table(true).await;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

        for process in sysinfo.processes_by_exact_name(OsStr::new(process_name)) {
            let pid = process.pid();
            match Command::new("taskkill.exe")
                .args(taskkill_args(pid, kill))
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                Ok(output) if !output.status.success() => {
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    error!(
                        "[Core] Failed to stop process {process_name} ({pid}): {} {}",
                        output.status,
                        stderr.trim()
                    );
                }
                Err(e) => error!("[Core] Failed to stop process {process_name} ({pid}): {e}"),
                Ok(_) => {}
            }
        }
    }
    #[cfg(not(windows))]
    {
        use sysinfo::Signal;
        let signal = if kill { Signal::Kill } else { Signal::Term };
        for process in sysinfo.processes_by_exact_name(OsStr::new(process_name)) {
            let _ = process.kill_with(signal);
        }
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn taskkill_args(pid: Pid, kill: bool) -> Vec<String> {
    let mut args = vec![String::from("/PID"), pid.to_string()];
    if kill {
        args.push(String::from("/F"));
    }
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vrchat_events_report_only_changes_in_process_presence() {
        let mut events = crate::subscribe_events();
        let mut active = false;
        for running in [false, true, true, false, false, true] {
            update_vrchat_active(&mut active, running);
            assert_eq!(active, running);
        }
        let mut transitions = Vec::new();
        while let Ok(event) = events.try_recv() {
            if event.name == VrchatProcessActiveEvent::NAME {
                transitions.push(event.payload.as_bool().unwrap());
            }
        }
        assert_eq!(transitions, [true, false, true]);
    }

    #[test]
    fn graceful_stop_never_forces() {
        assert_eq!(taskkill_args(Pid::from_u32(1234), false), ["/PID", "1234"]);
        assert_eq!(
            taskkill_args(Pid::from_u32(1234), true),
            ["/PID", "1234", "/F"]
        );
    }
}
