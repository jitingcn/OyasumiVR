use log::{error, info, warn};
use std::{
    path::{Path, PathBuf},
    sync::LazyLock,
    time::{Duration, SystemTime},
};
use tokio::sync::Mutex;

pub static LOG_DIR: LazyLock<Mutex<Option<PathBuf>>> = LazyLock::new(Default::default);

// Files rotate at 1 MiB, so anything larger is from a runaway or an older build.
const CLEANUP_MAX_LOG_FILE_SIZE: u64 = 2 * 1024 * 1024;
const CLEANUP_MAX_LOG_AGE: Duration = Duration::from_secs(60 * 60 * 24 * 14);
const CLEANUP_INTERVAL: Duration = Duration::from_secs(60 * 60 * 24);

pub async fn init(path: PathBuf) {
    *LOG_DIR.lock().await = Some(path);
    clean_log_files().await;
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(CLEANUP_INTERVAL);
        interval.tick().await;
        loop {
            interval.tick().await;
            clean_log_files().await;
        }
    });
}

pub async fn current_log_dir() -> Option<PathBuf> {
    LOG_DIR.lock().await.clone()
}

async fn resolve_log_dir() -> Option<PathBuf> {
    if let Some(dir) = current_log_dir().await {
        return Some(dir);
    }
    super::store_safety::default_app_log_dir().ok()
}

pub fn clear_log_files_in(log_dir: &Path) -> std::io::Result<usize> {
    let entries = match std::fs::read_dir(log_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    let mut deleted = 0;
    let mut failure = None;
    for entry in entries {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            continue;
        }
        match std::fs::remove_file(entry.path()) {
            Ok(()) => deleted += 1,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => failure = Some(e),
        }
    }
    failure.map_or(Ok(deleted), Err)
}

pub async fn clear_log_files() -> Result<(), String> {
    let dir = resolve_log_dir().await.ok_or("Log directory unavailable")?;
    let deleted = clear_log_files_in(&dir).map_err(|e| format!("Cannot clear logs: {e}"))?;
    info!("[Core] Deleted {deleted} log file(s)");
    Ok(())
}

pub async fn print_file_debug_data(path: PathBuf) {
    error!("<FILE DEBUG DATA>");
    error!("Path: {path:?}");
    let now = SystemTime::now();
    error!("System Time: {now:?}");
    // Print now as unix time
    match now.duration_since(SystemTime::UNIX_EPOCH) {
        Ok(duration) => {
            error!("System Time [UNIX]: {}", duration.as_secs())
        }
        Err(e) => {
            error!("Error getting unix time for now: {e}");
        }
    };
    match std::fs::metadata(&path) {
        Ok(metadata) => {
            // Print modified time
            match metadata.modified() {
                Ok(modified) => {
                    error!("Modified Time: {modified:?}");
                    match modified.elapsed() {
                        Ok(elapsed) => {
                            error!("Elapsed Time: {elapsed:?}");
                            error!("Elapsed Time [UNIX]: {}", elapsed.as_secs());
                        }
                        Err(e) => {
                            error!("Error getting elapsed time for log file: {e}");
                        }
                    };
                    match modified.duration_since(SystemTime::UNIX_EPOCH) {
                        Ok(duration) => {
                            error!("Modified Time [UNIX]: {}", duration.as_secs())
                        }
                        Err(e) => {
                            error!("Error getting unix time for modified: {e}");
                        }
                    };
                }
                Err(e) => {
                    error!("Error getting modified time for log file: {e}");
                }
            };
        }
        Err(e) => {
            error!("Error getting metadata for log file: {e}");
        }
    };
    error!("</FILE DEBUG DATA>");
}

pub async fn clean_log_files_in(log_dir: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(log_dir) else {
        error!("Could not read log directory");
        return 0;
    };
    let mut logs_deleted = 0;
    for entry in entries {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if path.is_file() {
            let Ok(metadata) = std::fs::metadata(&path) else {
                continue;
            };
            let too_large = metadata.len() > CLEANUP_MAX_LOG_FILE_SIZE;
            let too_old = match metadata.modified() {
                Ok(modified) => match modified.elapsed() {
                    Ok(elapsed) => elapsed > CLEANUP_MAX_LOG_AGE,
                    Err(e) => {
                        error!("Error getting elapsed time for log file: {e}");
                        print_file_debug_data(path.clone()).await;
                        false
                    }
                },
                Err(e) => {
                    error!("Error getting modified time for log file: {e}");
                    print_file_debug_data(path.clone()).await;
                    false
                }
            };
            if (too_large || too_old) && std::fs::remove_file(&path).is_ok() {
                logs_deleted += 1;
            }
        }
    }
    logs_deleted
}

pub async fn clean_log_files() {
    info!("[Core] Cleaning old and oversized log files...");
    let Some(log_dir) = resolve_log_dir().await else {
        warn!("[Core] Log directory is not configured");
        return;
    };
    let logs_deleted = clean_log_files_in(&log_dir).await;
    info!("[Core] Deleted {logs_deleted} log file(s)");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{self, File};

    #[test]
    fn clear_log_files_in_removes_files_and_preserves_subdirectories() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("OyasumiVR.log"), b"entry").unwrap();
        fs::write(dir.path().join("sidecar.log"), b"entry").unwrap();
        let nested = dir.path().join("subdir");
        fs::create_dir(&nested).unwrap();
        fs::write(nested.join("keep.log"), b"nested").unwrap();

        let deleted = clear_log_files_in(dir.path()).unwrap();
        assert_eq!(deleted, 2);
        assert!(!dir.path().join("OyasumiVR.log").exists());
        assert!(!dir.path().join("sidecar.log").exists());
        assert!(nested.join("keep.log").exists());
    }

    #[test]
    fn missing_log_directory_is_empty_but_a_failed_scan_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("logs");
        assert_eq!(clear_log_files_in(&path).unwrap(), 0);
        fs::write(&path, "not a directory").unwrap();
        assert!(clear_log_files_in(&path).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn locked_log_reports_partial_failure_and_can_be_retried() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = tempfile::tempdir().unwrap();
        let locked = dir.path().join("locked.log");
        let handle = File::options()
            .create_new(true)
            .write(true)
            .share_mode(0)
            .open(&locked)
            .unwrap();
        let other = dir.path().join("other.log");
        fs::write(&other, "entry").unwrap();
        assert!(clear_log_files_in(dir.path()).is_err());
        assert!(!other.exists());
        drop(handle);
        assert_eq!(clear_log_files_in(dir.path()).unwrap(), 1);
        assert!(!locked.exists());
    }

    #[tokio::test]
    async fn clean_log_files_in_prunes_oversized_and_aged_logs_only() {
        let dir = tempfile::tempdir().unwrap();
        let fresh = dir.path().join("fresh.log");
        let oversized = dir.path().join("oversized.log");
        let aged = dir.path().join("aged.log");

        fs::write(&fresh, b"recent log").unwrap();
        fs::write(
            &oversized,
            vec![b'x'; (CLEANUP_MAX_LOG_FILE_SIZE + 1) as usize],
        )
        .unwrap();
        fs::write(&aged, b"old log").unwrap();
        let old_time = SystemTime::now() - (CLEANUP_MAX_LOG_AGE + Duration::from_secs(60));
        File::options()
            .write(true)
            .open(&aged)
            .unwrap()
            .set_modified(old_time)
            .unwrap();

        let deleted = clean_log_files_in(dir.path()).await;
        assert_eq!(deleted, 2);
        assert!(fresh.exists());
        assert!(!oversized.exists());
        assert!(!aged.exists());
    }
}
