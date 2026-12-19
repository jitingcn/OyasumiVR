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
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tokio::sync::Mutex;

static SYSINFO: LazyLock<Mutex<System>> = LazyLock::new(|| {
    let mut system = System::new();
    refresh_process_table(&mut system);
    Mutex::new(system)
});
static MONITOR_STARTED: AtomicBool = AtomicBool::new(false);

fn refresh_process_table(system: &mut System) {
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
}

pub fn init_process_monitor() {
    if MONITOR_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    tokio::task::spawn(async {
        LazyLock::force(&SYSINFO);
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            refresh_process_table(&mut *SYSINFO.lock().await);
        }
    });
}

pub async fn is_process_active(process_name: &str, refresh_processes: bool) -> bool {
    let mut sysinfo = SYSINFO.lock().await;
    if refresh_processes {
        refresh_process_table(&mut sysinfo);
    }
    sysinfo
        .processes_by_exact_name(OsStr::new(process_name))
        .next()
        .is_some()
}

/// Without `kill`, this only requests a close: the target may ignore it, so the caller must escalate.
pub async fn stop_process(process_name: &str, kill: bool) {
    let mut sysinfo = SYSINFO.lock().await;
    refresh_process_table(&mut sysinfo);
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
    fn graceful_stop_never_forces() {
        assert_eq!(taskkill_args(Pid::from_u32(1234), false), ["/PID", "1234"]);
        assert_eq!(
            taskkill_args(Pid::from_u32(1234), true),
            ["/PID", "1234", "/F"]
        );
    }
}
