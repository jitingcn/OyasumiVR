pub mod commands;
pub mod events;

use chrono::{Local, NaiveDateTime, TimeZone};
use events::{VRC_LOG_CURRENT_FILE_EVENT, VRC_LOG_EVENT, VRCLogEvent, VrcLogCurrentFileEvent};
use log::{debug, info, trace, warn};
use std::ffi::OsStr;
use std::sync::LazyLock;
use std::sync::atomic::{AtomicBool, Ordering};
use std::{
    fs::{File, read_dir},
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use sysinfo::{ProcessesToUpdate, System};
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

static MUTE_LOG_DIR_NO_EXIST_WARNINGS: AtomicBool = AtomicBool::new(false);
static PROCESS_SYSINFO: LazyLock<Mutex<System>> = LazyLock::new(|| Mutex::new(System::new()));

const RECENT_WRITE: Duration = Duration::from_secs(60);
const LOG_AGE_LIMIT: Duration = Duration::from_secs(24 * 60 * 60);

async fn is_vrchat_running() -> bool {
    let mut sys = PROCESS_SYSINFO.lock().await;
    sys.refresh_processes(ProcessesToUpdate::All, true);
    sys.processes_by_exact_name(OsStr::new("VRChat.exe"))
        .count()
        > 0
}

#[cfg(windows)]
fn vrchat_log_dir() -> Option<PathBuf> {
    let home_dir = dirs::home_dir()?;
    Some(home_dir.join(r"AppData\LocalLow\VRChat\VRChat"))
}

#[cfg(not(windows))]
fn vrchat_log_dir() -> Option<PathBuf> {
    let home_dir = dirs::home_dir()?;
    let proton_prefix = home_dir.join(
        ".local/share/Steam/steamapps/compatdata/438100/pfx/drive_c/users/steamuser/AppData/LocalLow/VRChat/VRChat",
    );
    if proton_prefix.is_dir() {
        return Some(proton_prefix);
    }
    Some(home_dir.join("AppData/LocalLow/VRChat/VRChat"))
}

fn get_latest_log_path(
    attached: Option<&str>,
    held_by_vrchat: &mut dyn FnMut(&Path) -> bool,
) -> Option<String> {
    let dir = vrchat_log_dir()?;
    if read_dir(&dir).is_err() {
        if !MUTE_LOG_DIR_NO_EXIST_WARNINGS.load(Ordering::Relaxed) {
            warn!("[Core] VRChat log directory doesn't exist (yet)");
            MUTE_LOG_DIR_NO_EXIST_WARNINGS.store(true, Ordering::Relaxed);
        }
        return None;
    }
    MUTE_LOG_DIR_NO_EXIST_WARNINGS.store(false, Ordering::Relaxed);
    pick_log_path(&dir, attached, SystemTime::now(), held_by_vrchat)
}

/// A log qualifies on its creation time, or on a write recent enough to mean a session is running.
pub fn is_current_enough(
    created: Option<SystemTime>,
    modified: Option<SystemTime>,
    now: SystemTime,
) -> bool {
    let elapsed = |time: Option<SystemTime>| time.and_then(|time| now.duration_since(time).ok());
    elapsed(modified).is_some_and(|duration| duration <= RECENT_WRITE)
        || elapsed(created).is_some_and(|duration| duration <= LOG_AGE_LIMIT)
}

/// Whether any handle to `path` has write access while still allowing shared reads.
/// Read-only handles, including exclusive readers, return false.
#[cfg(windows)]
fn is_open_for_writing(path: &Path) -> bool {
    use std::fs::OpenOptions;
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::{
        Foundation::ERROR_SHARING_VIOLATION,
        Storage::FileSystem::{FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE},
    };

    let Ok(shared_read) = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .open(path)
    else {
        return false;
    };
    let has_writer = matches!(
        OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
            .open(path),
        Err(e) if e.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32)
    );
    drop(shared_read);
    has_writer
}

#[cfg(not(windows))]
fn is_open_for_writing(_path: &Path) -> bool {
    false
}

#[cfg(windows)]
fn candidate_sort_key(path: &Path) -> Option<u64> {
    use std::os::windows::prelude::MetadataExt;
    path.metadata().ok().map(|m| m.creation_time())
}

#[cfg(not(windows))]
fn candidate_sort_key(path: &Path) -> Option<SystemTime> {
    let meta = path.metadata().ok()?;
    meta.created().ok().or_else(|| meta.modified().ok())
}

pub fn pick_log_path(
    dir: &Path,
    attached: Option<&str>,
    now: SystemTime,
    held_by_vrchat: &mut dyn FnMut(&Path) -> bool,
) -> Option<String> {
    let mut candidates: Vec<PathBuf> = read_dir(dir)
        .ok()?
        .filter_map(|entry| entry.ok())
        .filter(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            name.starts_with("output_log_") && name.ends_with(".txt")
        })
        .filter(|entry| {
            let path = entry.path();
            if attached.is_some_and(|attached| path == Path::new(attached)) {
                return true;
            }
            path.metadata().is_ok_and(|metadata| {
                is_current_enough(metadata.created().ok(), metadata.modified().ok(), now)
            })
        })
        .filter(|entry| {
            entry
                .path()
                .metadata()
                .ok()
                .map(|metadata| metadata.len() > 0)
                .unwrap_or(false)
        })
        .map(|entry| entry.path())
        .collect();
    candidates.sort_by_key(|path| candidate_sort_key(path));
    let newest = candidates.last()?;
    let attached = attached
        .map(Path::new)
        .filter(|attached| candidates.iter().any(|candidate| candidate == attached));
    if let Some(attached) = attached
        && held_by_vrchat(attached)
    {
        return attached.to_str().map(String::from);
    }
    candidates
        .iter()
        .rev()
        .find(|candidate| held_by_vrchat(candidate))
        .unwrap_or(newest)
        .to_str()
        .map(String::from)
}

pub fn parse_datetime_from_line(line: &str) -> Option<u64> {
    let localtime = NaiveDateTime::parse_from_str(line.get(0..19)?, "%Y.%m.%d %H:%M:%S").ok()?;
    let time = Local.from_local_datetime(&localtime).latest();
    time.map(|v| v.timestamp_millis() as u64)
}

/// Parses a single VRChat log line into a [`VRCLogEvent`], returning `None` for non-matching
/// or malformed lines.
pub fn parse_log_line(line: &str, initial_load: bool) -> Option<VRCLogEvent> {
    if let Some(event) = parse_on_player_joined(line, initial_load) {
        return Some(event);
    }
    if let Some(event) = parse_on_player_left(line, initial_load) {
        return Some(event);
    }
    parse_on_location_change(line, initial_load)
}

fn parse_on_player_joined(line: &str, initial_load: bool) -> Option<VRCLogEvent> {
    if !line.contains("[Behaviour] OnPlayerJoined") || line.contains("] OnPlayerJoined:") {
        return None;
    }
    let offset = line.rfind("] OnPlayerJoined")? + 17;
    let display_name = line.get(offset..).filter(|v| !v.is_empty())?.to_string();
    let time = parse_datetime_from_line(line)?;
    Some(VRCLogEvent {
        time,
        event: String::from("OnPlayerJoined"),
        data: display_name,
        initial_load,
    })
}

fn parse_on_player_left(line: &str, initial_load: bool) -> Option<VRCLogEvent> {
    if !line.contains("[Behaviour] OnPlayerLeft")
        || line.contains("] OnPlayerLeft:")
        || line.contains("] OnPlayerLeftRoom")
    {
        return None;
    }
    let offset = line.rfind("] OnPlayerLeft")? + 15;
    let display_name = line.get(offset..).filter(|v| !v.is_empty())?.to_string();
    let time = parse_datetime_from_line(line)?;
    Some(VRCLogEvent {
        time,
        event: String::from("OnPlayerLeft"),
        data: display_name,
        initial_load,
    })
}

fn parse_on_location_change(line: &str, initial_load: bool) -> Option<VRCLogEvent> {
    if !line.contains("[Behaviour] Joining ")
        || line.contains("] Joining or Creating Room: ")
        || line.contains("] Joining friend: ")
    {
        return None;
    }
    let offset = line.rfind("] Joining ")? + 10;
    let instance_id = line.get(offset..).filter(|v| !v.is_empty())?.to_string();
    let time = parse_datetime_from_line(line)?;
    Some(VRCLogEvent {
        time,
        event: String::from("OnLocationChange"),
        data: instance_id,
        initial_load,
    })
}

pub fn process_log_line(line: &str, initial_load: bool) -> bool {
    let Some(event) = parse_log_line(line, initial_load) else {
        return false;
    };
    crate::events::emit_event(VRC_LOG_EVENT, &event);
    if initial_load {
        trace!("[Core] VRC Log Event: {event:?}");
    } else {
        debug!("[Core] VRC Log Event: {event:?}");
    }
    true
}

/// Returns the next newline-terminated line, decoded lossily, or `None` at the end of the file.
/// A partial last line stays in `line_buf` until VRChat finishes writing it.
pub fn read_complete_line(reader: &mut impl BufRead, line_buf: &mut Vec<u8>) -> Option<String> {
    match reader.read_until(b'\n', line_buf) {
        Ok(_) if line_buf.ends_with(b"\n") => {
            let line = String::from_utf8_lossy(line_buf)
                .trim_end_matches(['\r', '\n'])
                .to_string();
            line_buf.clear();
            Some(line)
        }
        Ok(_) => None,
        Err(e) => {
            warn!("[Core] Could not read the VRChat log file: {e}");
            None
        }
    }
}

fn start_log_watch_task(path: String) -> CancellationToken {
    let cancellation_token = CancellationToken::new();
    let cancellation_token_internal = cancellation_token.clone();
    tokio::spawn(async move {
        let file = match File::open(&path) {
            Ok(file) => file,
            Err(e) => {
                warn!("[Core] Could not open VRChat log file '{path}': {e}");
                return;
            }
        };
        let mut reader = BufReader::new(file);
        let mut line_buf = Vec::new();
        let mut first_run = true;

        while !cancellation_token_internal.is_cancelled() {
            if !first_run {
                tokio::time::sleep(Duration::from_secs(1)).await;
            }

            while let Some(line) = read_complete_line(&mut reader, &mut line_buf) {
                if line.trim().is_empty() {
                    continue;
                }
                process_log_line(&line, first_run);
            }

            if first_run {
                debug!("[Core] Initial read of VRChat log file complete. ({path})");
                let now_ms = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                crate::events::emit_event(
                    VRC_LOG_EVENT,
                    &VRCLogEvent {
                        time: now_ms,
                        event: String::from("InitialLoadComplete"),
                        data: String::new(),
                        initial_load: true,
                    },
                );
                first_run = false;
            }
        }

        info!("[Core] Log reader task terminated. ({path})");
    });
    cancellation_token
}

pub fn start_log_locator_task() -> CancellationToken {
    let cancellation_token = CancellationToken::new();
    let cancellation_token_internal = cancellation_token.clone();
    tokio::spawn(async move {
        struct LoopContext {
            current_log_path: Option<String>,
            reader_task_cancellation_token: Option<CancellationToken>,
        }
        let mut ctx = LoopContext {
            current_log_path: None,
            reader_task_cancellation_token: None,
        };
        while !cancellation_token_internal.is_cancelled() {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            let vrchat_running = is_vrchat_running().await;
            let log_path_option =
                get_latest_log_path(ctx.current_log_path.as_deref(), &mut |path| {
                    vrchat_running && is_open_for_writing(path)
                });
            let Some(log_path) = log_path_option else {
                if ctx.current_log_path.is_some() {
                    if let Some(token) = &ctx.reader_task_cancellation_token {
                        crate::events::emit_event(
                            VRC_LOG_CURRENT_FILE_EVENT,
                            &VrcLogCurrentFileEvent(None),
                        );
                        token.cancel();
                    }
                    ctx = LoopContext {
                        current_log_path: None,
                        reader_task_cancellation_token: None,
                    };
                }
                continue;
            };
            if ctx.current_log_path.as_deref() == Some(log_path.as_str()) {
                continue;
            }
            if let Some(token) = &ctx.reader_task_cancellation_token {
                crate::events::emit_event(
                    VRC_LOG_CURRENT_FILE_EVENT,
                    &VrcLogCurrentFileEvent(None),
                );
                token.cancel();
            }
            info!("[Core] Starting VRChat log watcher. ({log_path})");
            ctx = LoopContext {
                current_log_path: Some(log_path.clone()),
                reader_task_cancellation_token: Some(start_log_watch_task(log_path.clone())),
            };
            crate::events::emit_event(
                VRC_LOG_CURRENT_FILE_EVENT,
                &VrcLogCurrentFileEvent(Some(log_path)),
            );
        }
        if let Some(token) = &ctx.reader_task_cancellation_token {
            token.cancel();
        }
        crate::events::emit_event(VRC_LOG_CURRENT_FILE_EVENT, &VrcLogCurrentFileEvent(None));
        info!("[Core] Terminated VRChat log watcher");
    });
    cancellation_token
}

#[cfg(test)]
mod tests {
    use super::events::{VRC_LOG_EVENT, VRCLogEvent};
    use super::{
        is_current_enough, parse_datetime_from_line, parse_log_line, pick_log_path,
        process_log_line, read_complete_line,
    };
    use chrono::{Local, TimeZone, Utc};
    use std::{
        fs,
        path::Path,
        time::{Duration, SystemTime},
    };
    use tempfile::tempdir;

    #[test]
    fn event_time_is_serialized_in_epoch_milliseconds() {
        let instant = Utc.with_ymd_and_hms(2026, 8, 23, 20, 42, 35).unwrap();
        let line = instant
            .with_timezone(&Local)
            .format("%Y.%m.%d %H:%M:%S")
            .to_string();
        let event = VRCLogEvent {
            time: parse_datetime_from_line(&line).unwrap(),
            event: "OnPlayerJoined".to_string(),
            data: "Me (usr_me)".to_string(),
            initial_load: false,
        };
        let payload = serde_json::to_value(event).unwrap();
        assert_eq!(payload["time"], 1_787_517_755_000_u64);
        assert_eq!(payload["initialLoad"], false);
    }

    #[test]
    fn parses_player_joined_left_and_location_change_and_ignores_noise() {
        let ts = "2026.10.17 12:34:56 Debug      -  ";

        let joined = parse_log_line(
            &format!("{ts}[Behaviour] OnPlayerJoined Raphii (usr_123)"),
            false,
        )
        .expect("OnPlayerJoined parsed");
        assert_eq!(joined.event, "OnPlayerJoined");
        assert_eq!(joined.data, "Raphii (usr_123)");
        assert!(!joined.initial_load);

        let left = parse_log_line(
            &format!("{ts}[Behaviour] OnPlayerLeft Raphii (usr_123)"),
            true,
        )
        .expect("OnPlayerLeft parsed");
        assert_eq!(left.event, "OnPlayerLeft");
        assert_eq!(left.data, "Raphii (usr_123)");
        assert!(left.initial_load);

        let loc = parse_log_line(
            &format!("{ts}[Behaviour] Joining wrld_abc123:42~friends(usr_host)"),
            false,
        )
        .expect("OnLocationChange parsed");
        assert_eq!(loc.event, "OnLocationChange");
        assert_eq!(loc.data, "wrld_abc123:42~friends(usr_host)");

        for ignored in [
            format!("{ts}[Behaviour] OnPlayerJoined: legacy format"),
            format!("{ts}[Behaviour] OnPlayerLeft: legacy format"),
            format!("{ts}[Behaviour] OnPlayerLeftRoom"),
            format!("{ts}[Behaviour] Joining or Creating Room: Sleep World"),
            format!("{ts}[Behaviour] Joining friend: usr_friend"),
            format!("{ts}[Behaviour] Unrelated log entry"),
        ] {
            assert_eq!(
                parse_log_line(&ignored, false),
                None,
                "should ignore {ignored}"
            );
        }
    }

    #[test]
    fn process_log_line_emits_on_core_event_bus() {
        let mut rx = crate::events::subscribe_events();
        let line = "2026.10.17 12:34:56 Debug      -  [Behaviour] Joining wrld_sleep:999";
        assert!(process_log_line(line, false));
        let mut matched = None;
        while let Ok(ev) = rx.try_recv() {
            if ev.name == VRC_LOG_EVENT {
                matched = Some(ev);
                break;
            }
        }
        let emitted = matched.expect("event delivered on core bus");
        assert_eq!(emitted.name, VRC_LOG_EVENT);
        assert_eq!(emitted.payload["event"], "OnLocationChange");
        assert_eq!(emitted.payload["data"], "wrld_sleep:999");
        assert_eq!(emitted.payload["initialLoad"], false);
    }

    #[test]
    fn reads_complete_lines_across_split_and_invalid_utf8() {
        let mut line_buf = Vec::new();

        let mut first_write: &[u8] = b"bad \xff byte\r\nJoined \xe3\x81";
        assert_eq!(
            read_complete_line(&mut first_write, &mut line_buf).as_deref(),
            Some("bad \u{fffd} byte")
        );
        assert_eq!(read_complete_line(&mut first_write, &mut line_buf), None);

        let mut second_write: &[u8] = b"\x82\n";
        assert_eq!(
            read_complete_line(&mut second_write, &mut line_buf).as_deref(),
            Some("Joined \u{3042}")
        );
        assert_eq!(read_complete_line(&mut second_write, &mut line_buf), None);
    }

    #[test]
    fn skips_event_lines_with_a_replacement_character_at_a_slice_offset() {
        assert_eq!(
            parse_datetime_from_line("2026.10.17 12:34:5\u{fffd} Log"),
            None
        );
        assert_eq!(parse_datetime_from_line("short"), None);

        let ts = "2026.10.17 12:34:56 Debug      -  ";
        let joined = format!("{ts}[Behaviour] OnPlayerJoined\u{fffd}Name (usr_a)");
        let left = format!("{ts}[Behaviour] OnPlayerLeft\u{fffd}Name (usr_a)");
        let bad_time = "2026.10.17 12:34:5\u{fffd} Debug - [Behaviour] OnPlayerJoined Name";
        assert_eq!(parse_log_line(&joined, false), None);
        assert_eq!(parse_log_line(&left, false), None);
        assert_eq!(parse_log_line(bad_time, false), None);
    }

    #[test]
    fn keeps_a_log_that_is_still_being_written_past_the_age_limit() {
        let now = SystemTime::now();
        let day_ago = now - Duration::from_secs(25 * 60 * 60);

        assert!(is_current_enough(
            Some(day_ago),
            Some(now - Duration::from_secs(10)),
            now
        ));
        assert!(!is_current_enough(
            Some(day_ago),
            Some(now - Duration::from_secs(120)),
            now
        ));
        assert!(is_current_enough(
            Some(now - Duration::from_secs(60 * 60)),
            Some(day_ago),
            now
        ));
        assert!(!is_current_enough(None, None, now));
    }

    #[test]
    fn pick_log_path_filters_empty_and_prefers_held_log() {
        let dir = tempdir().unwrap();
        let empty = dir.path().join("output_log_empty.txt");
        let first = dir.path().join("output_log_1.txt");
        let second = dir.path().join("output_log_2.txt");
        let unrelated = dir.path().join("other.txt");
        fs::write(&empty, b"").unwrap();
        fs::write(&unrelated, b"ignored").unwrap();
        fs::write(&first, b"first log").unwrap();
        fs::write(&second, b"second log").unwrap();

        let now = SystemTime::now();
        // When `first` is held open by VRChat, prefer it even when unattached or attached to `second`.
        let first_str = first.to_str().unwrap().to_string();
        let second_str = second.to_str().unwrap().to_string();
        assert_eq!(
            pick_log_path(dir.path(), None, now, &mut |p: &Path| p == first),
            Some(first_str.clone())
        );
        assert_eq!(
            pick_log_path(dir.path(), Some(&second_str), now, &mut |p: &Path| {
                p == first
            }),
            Some(first_str)
        );

        let only_empty = tempdir().unwrap();
        fs::write(only_empty.path().join("output_log_empty.txt"), b"").unwrap();
        assert_eq!(
            pick_log_path(only_empty.path(), None, now, &mut |_: &Path| false),
            None
        );
    }

    #[cfg(windows)]
    #[test]
    fn counts_a_log_as_open_only_while_a_handle_can_write_to_it() {
        use std::fs::{File, OpenOptions};
        use std::os::windows::fs::OpenOptionsExt;

        let dir = tempdir().unwrap();
        let path = dir.path().join("output_log_running.txt");
        let writer = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .unwrap();
        let reader = File::open(&path).unwrap();
        assert!(super::is_open_for_writing(&path));

        drop(writer);
        assert!(!super::is_open_for_writing(&path));

        drop(reader);
        let _exclusive_reader = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        assert!(!super::is_open_for_writing(&path));

        assert!(!super::is_open_for_writing(
            &dir.path().join("output_log_missing.txt")
        ));
    }
}
