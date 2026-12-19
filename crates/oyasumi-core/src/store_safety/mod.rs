pub mod commands;

use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const APP_IDENTIFIER: &str = "co.raphii.oyasumi";
pub const CHECKPOINT_FORMAT_VERSION: u32 = 1;

const MAX_NAME_LENGTH: usize = 128;

/// Resolves the AppData directory (`%APPDATA%\co.raphii.oyasumi` on Windows,
/// `$XDG_DATA_HOME/co.raphii.oyasumi` on Linux) so settings and checkpoints stay compatible
/// with existing OyasumiVR installations.
pub fn default_app_data_dir() -> Result<PathBuf, String> {
    dirs::data_dir()
        .map(|dir| dir.join(APP_IDENTIFIER))
        .ok_or_else(|| "Could not resolve the app data directory".to_string())
}

/// Resolves the log directory (`%LOCALAPPDATA%\co.raphii.oyasumi\logs` on Windows).
pub fn default_app_log_dir() -> Result<PathBuf, String> {
    dirs::data_local_dir()
        .map(|dir| dir.join(APP_IDENTIFIER).join("logs"))
        .ok_or_else(|| "Could not resolve the app log directory".to_string())
}

/// Resolves the cache directory (`%LOCALAPPDATA%\co.raphii.oyasumi` on Windows).
pub fn default_app_cache_dir() -> Result<PathBuf, String> {
    dirs::cache_dir()
        .map(|dir| dir.join(APP_IDENTIFIER))
        .ok_or_else(|| "Could not resolve the app cache directory".to_string())
}

/// Checkpoint metadata, serialized camelCase for the frontend.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointMetadata {
    pub format_version: u32,
    pub id: String,
    pub store_name: String,
    pub app_version: String,
    pub reason: String,
    pub created_at: String,
    pub created_at_millis: i64,
    pub sequence: u64,
    pub schema_versions: BTreeMap<String, u32>,
    pub content_checksum: String,
    pub content_size_bytes: u64,
    pub content_file: String,
    #[serde(default)]
    pub content_file_exists: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotData {
    pub contents: String,
    pub modified_at_millis: u64,
}

pub fn base_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("StoreProtector")
}

/// Resolve a store file name inside the app data dir.
pub fn store_file_path(app_data_dir: &Path, store_file_name: &str) -> Result<PathBuf, String> {
    validate_name(store_file_name, true)?;
    Ok(app_data_dir.join(store_file_name))
}

/// Resolves either a bare store name (`"settings"`) or an explicit store file name
/// (`"settings.dat"`) to a validated file path inside `app_data_dir`.
pub fn resolve_store_path(app_data_dir: &Path, store_name: &str) -> Result<PathBuf, String> {
    if store_name.contains('.') {
        store_file_path(app_data_dir, store_name)
    } else {
        validate_name(store_name, false)?;
        Ok(app_data_dir.join(format!("{store_name}.dat")))
    }
}

fn snapshot_path(base: &Path, store_name: &str) -> PathBuf {
    base.join(format!("{store_name}.dat"))
}

fn checkpoint_dir(base: &Path, store_name: &str) -> PathBuf {
    base.join("checkpoints").join(store_name)
}

fn checkpoint_content_dir(base: &Path, store_name: &str) -> PathBuf {
    checkpoint_dir(base, store_name).join("content")
}

fn quarantine_dir(base: &Path, store_name: &str) -> PathBuf {
    base.join("quarantine").join(store_name)
}

fn validate_name(name: &str, allow_dot: bool) -> Result<(), String> {
    let valid = !name.is_empty()
        && name.len() <= MAX_NAME_LENGTH
        && !name.starts_with('.')
        && !name.contains("..")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || (allow_dot && c == '.'));
    if valid {
        Ok(())
    } else {
        Err(format!("Invalid name '{name}'"))
    }
}

fn validate_checkpoint_metadata(
    metadata: &CheckpointMetadata,
    store_name: &str,
    checkpoint_id: &str,
) -> Result<(), String> {
    if metadata.format_version != CHECKPOINT_FORMAT_VERSION {
        return Err(format!(
            "Checkpoint '{checkpoint_id}' uses unsupported metadata format {}",
            metadata.format_version
        ));
    }
    if metadata.store_name != store_name || metadata.id != checkpoint_id {
        return Err(format!(
            "Checkpoint '{checkpoint_id}' has mismatched metadata"
        ));
    }
    validate_name(&metadata.content_file, true)
        .map_err(|_| format!("Checkpoint '{checkpoint_id}' has an invalid content file"))
}

fn checksum(bytes: &[u8]) -> String {
    format!("{:x}", md5::compute(bytes))
}

fn is_store_object(bytes: &[u8]) -> bool {
    serde_json::from_slice::<Value>(bytes)
        .map(|value| value.is_object())
        .unwrap_or(false)
}

fn serialize_store(mut value: Value) -> Result<Vec<u8>, String> {
    if !value.is_object() {
        return Err("Store value must be a JSON object".to_string());
    }
    value.sort_all_objects();
    serde_json::to_vec_pretty(&value)
        .map_err(|e| format!("Failed to serialize sorted store JSON: {e}"))
}

/// Write via a temp file, fsync, verify the written bytes, then rename over
/// the target, so a crash never leaves a half-written file under a final name.
fn write_file_atomic(path: &Path, contents: &[u8]) -> Result<(), String> {
    let dir = path
        .parent()
        .ok_or_else(|| format!("'{}' has no parent directory", path.display()))?;
    fs::create_dir_all(dir)
        .map_err(|e| format!("Failed to create directory '{}': {e}", dir.display()))?;
    let file_name = path
        .file_name()
        .ok_or_else(|| format!("'{}' has no file name", path.display()))?
        .to_string_lossy();
    let tmp_path = dir.join(format!("{file_name}.tmp-{}", uuid::Uuid::new_v4().simple()));
    let result = (|| -> Result<(), String> {
        fs::write(&tmp_path, contents)
            .map_err(|e| format!("Failed to write '{}': {e}", tmp_path.display()))?;
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed to open '{}': {e}", tmp_path.display()))?;
        file.sync_all()
            .map_err(|e| format!("Failed to flush '{}': {e}", tmp_path.display()))?;
        let written = fs::read(&tmp_path)
            .map_err(|e| format!("Failed to verify '{}': {e}", tmp_path.display()))?;
        if written != contents {
            return Err(format!(
                "Verified bytes of '{}' do not match the expected contents",
                tmp_path.display()
            ));
        }
        drop(file);
        rename_replacing(&tmp_path, path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    result
}

#[cfg(windows)]
fn rename_replacing(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
    };
    let from_wide: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let to_wide: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    // SAFETY: Both pointers reference null-terminated UTF-16 buffers alive for the duration of `MoveFileExW`.
    let moved = unsafe {
        MoveFileExW(
            from_wide.as_ptr(),
            to_wide.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if moved != 0 {
        Ok(())
    } else {
        Err(format!(
            "Failed to move '{}' into place: {}",
            from.display(),
            std::io::Error::last_os_error()
        ))
    }
}

#[cfg(not(windows))]
fn rename_replacing(from: &Path, to: &Path) -> Result<(), String> {
    fs::rename(from, to).map_err(|e| format!("Failed to move '{}' into place: {e}", from.display()))
}

/// Reads and validates a JSON object store file from `app_data_dir`.
/// Returns `Ok(None)` when the store file does not exist yet.
pub fn read_store_json_in(app_data_dir: &Path, store_name: &str) -> Result<Option<Value>, String> {
    let path = resolve_store_path(app_data_dir, store_name)?;
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = fs::read(&path).map_err(|e| {
        format!(
            "Failed to read store '{}' ({}): {e}",
            store_name,
            path.display()
        )
    })?;
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Store '{store_name}' is not valid JSON: {e}"))?;
    if !value.is_object() {
        return Err(format!("Store '{store_name}' is not a JSON object"));
    }
    Ok(Some(value))
}

/// Atomically persists a JSON object store file into `app_data_dir` using sorted pretty-printed JSON.
pub fn write_store_json_in(
    app_data_dir: &Path,
    store_name: &str,
    value: Value,
    snapshot: bool,
) -> Result<(), String> {
    let path = resolve_store_path(app_data_dir, store_name)?;
    let bytes = serialize_store(value)?;
    write_file_atomic(&path, &bytes)?;
    // The live write has committed. A snapshot failure must not roll back the caller's state.
    if snapshot
        && let Err(error) = write_file_atomic(
            &base_dir(app_data_dir).join(path.file_name().unwrap()),
            &bytes,
        )
    {
        log::warn!("Could not update {store_name} snapshot: {error}");
    }
    Ok(())
}

/// Reads a JSON store from the default OyasumiVR AppData directory (`co.raphii.oyasumi`).
pub async fn read_store_json(store_name: String) -> Result<Option<Value>, String> {
    let data_dir = default_app_data_dir()?;
    read_store_json_in(&data_dir, &store_name)
}

/// Overwrite the rolling latest-known-good snapshot for a store.
pub fn save_snapshot(base: &Path, store_name: &str, contents: &str) -> Result<(), String> {
    validate_name(store_name, false)?;
    if !is_store_object(contents.as_bytes()) {
        return Err(format!(
            "Snapshot contents for store '{store_name}' are not a JSON object"
        ));
    }
    write_file_atomic(&snapshot_path(base, store_name), contents.as_bytes())
}

/// Read the rolling snapshot without touching the live store. None means no
/// viable snapshot exists.
pub fn read_snapshot(base: &Path, store_name: &str) -> Result<Option<SnapshotData>, String> {
    validate_name(store_name, false)?;
    let snapshot = snapshot_path(base, store_name);
    if !snapshot.is_file() {
        return Ok(None);
    }
    let metadata = fs::metadata(&snapshot)
        .map_err(|e| format!("Failed to read snapshot metadata for store '{store_name}': {e}"))?;
    let bytes = fs::read(&snapshot)
        .map_err(|e| format!("Failed to read snapshot of store '{store_name}': {e}"))?;
    if !is_store_object(&bytes) {
        return Err(format!(
            "Snapshot of store '{store_name}' is not a JSON object"
        ));
    }
    let contents = String::from_utf8(bytes)
        .map_err(|e| format!("Snapshot of store '{store_name}' is not valid UTF-8: {e}"))?;
    let modified_at_millis = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or_default();
    Ok(Some(SnapshotData {
        contents,
        modified_at_millis,
    }))
}

/// Replace a corrupt live store file with the rolling snapshot. False means no
/// viable snapshot; the live file is left untouched in that case.
pub fn restore_snapshot(base: &Path, store_name: &str, live_path: &Path) -> Result<bool, String> {
    validate_name(store_name, false)?;
    let snapshot = snapshot_path(base, store_name);
    if !snapshot.is_file() {
        return Ok(false);
    }
    let bytes = fs::read(&snapshot)
        .map_err(|e| format!("Failed to read snapshot of store '{store_name}': {e}"))?;
    if !is_store_object(&bytes) {
        return Ok(false);
    }
    write_file_atomic(live_path, &bytes)?;
    Ok(true)
}

/// Create an immutable checkpoint; identical content returns the existing one.
pub fn create_checkpoint(
    base: &Path,
    store_name: &str,
    contents: &str,
    reason: &str,
    app_version: &str,
    schema_versions: BTreeMap<String, u32>,
) -> Result<CheckpointMetadata, String> {
    validate_name(store_name, false)?;
    if !is_store_object(contents.as_bytes()) {
        return Err(format!(
            "Checkpoint contents for store '{store_name}' are not a JSON object"
        ));
    }
    let checksum = checksum(contents.as_bytes());
    let existing = list_checkpoints(base, store_name)?;
    if let Some(metadata) = existing.iter().find(|metadata| {
        metadata.content_checksum == checksum
            && read_checkpoint(base, store_name, &metadata.id).as_deref() == Ok(contents)
    }) {
        return Ok(metadata.clone());
    }
    let content_file = format!("{checksum}.dat");
    let content_path = checkpoint_content_dir(base, store_name).join(&content_file);
    write_file_atomic(&content_path, contents.as_bytes())?;
    let now = Utc::now();
    let sequence = existing.iter().map(|m| m.sequence).max().unwrap_or(0) + 1;
    let id = format!(
        "{}-{}-{}",
        now.timestamp_millis(),
        sequence,
        uuid::Uuid::new_v4().simple()
    );
    let metadata = CheckpointMetadata {
        format_version: CHECKPOINT_FORMAT_VERSION,
        id: id.clone(),
        store_name: store_name.to_string(),
        app_version: app_version.to_string(),
        reason: reason.to_string(),
        created_at: now.to_rfc3339_opts(SecondsFormat::Millis, true),
        created_at_millis: now.timestamp_millis(),
        sequence,
        schema_versions,
        content_checksum: checksum,
        content_size_bytes: contents.len() as u64,
        content_file,
        content_file_exists: true,
    };
    let metadata_path = checkpoint_dir(base, store_name).join(format!("{id}.json"));
    let metadata_bytes = serde_json::to_vec_pretty(&metadata)
        .map_err(|e| format!("Failed to serialize checkpoint metadata: {e}"))?;
    write_file_atomic(&metadata_path, &metadata_bytes)?;
    Ok(metadata)
}

fn history_entries(
    dir: &Path,
) -> Result<impl Iterator<Item = std::io::Result<fs::DirEntry>>, String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => Some(entries),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("Cannot list '{}': {error}", dir.display())),
    };
    Ok(entries.into_iter().flatten())
}

fn read_metadata(path: &Path, store_name: &str) -> Result<CheckpointMetadata, String> {
    let id = path
        .file_stem()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Invalid checkpoint name '{}'", path.display()))?;
    validate_name(id, false)?;
    let bytes = fs::read(path).map_err(|e| format!("Cannot read checkpoint '{id}': {e}"))?;
    let metadata = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Checkpoint '{id}' has unreadable metadata: {e}"))?;
    validate_checkpoint_metadata(&metadata, store_name, id)?;
    Ok(metadata)
}

/// List a store's checkpoints, newest first, skipping unreadable entries.
pub fn list_checkpoints(base: &Path, store_name: &str) -> Result<Vec<CheckpointMetadata>, String> {
    validate_name(store_name, false)?;
    let mut checkpoints: Vec<CheckpointMetadata> = Vec::new();
    let dir = checkpoint_dir(base, store_name);
    let content = dir.join("content");
    for entry in history_entries(&dir)?.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let Ok(mut metadata) = read_metadata(&path, store_name) else {
            continue;
        };
        metadata.content_file_exists = content.join(&metadata.content_file).is_file();
        checkpoints.push(metadata);
    }
    checkpoints.sort_by_key(|m| std::cmp::Reverse((m.created_at_millis, m.sequence)));
    Ok(checkpoints)
}

/// Read checkpoint contents, verifying the stored checksum first.
pub fn read_checkpoint(
    base: &Path,
    store_name: &str,
    checkpoint_id: &str,
) -> Result<String, String> {
    validate_name(store_name, false)?;
    validate_name(checkpoint_id, false)?;
    let metadata_path = checkpoint_dir(base, store_name).join(format!("{checkpoint_id}.json"));
    let metadata = read_metadata(&metadata_path, store_name)?;
    read_content(&checkpoint_content_dir(base, store_name), &metadata)
}

fn read_content(dir: &Path, metadata: &CheckpointMetadata) -> Result<String, String> {
    let checkpoint_id = &metadata.id;
    let content_path = dir.join(&metadata.content_file);
    let content = fs::read(&content_path)
        .map_err(|_| format!("Checkpoint '{checkpoint_id}' is missing its content"))?;
    if content.len() as u64 != metadata.content_size_bytes {
        return Err(format!(
            "Checkpoint '{checkpoint_id}' failed size verification"
        ));
    }
    if checksum(&content) != metadata.content_checksum {
        return Err(format!(
            "Checkpoint '{checkpoint_id}' failed checksum verification"
        ));
    }
    String::from_utf8(content)
        .map_err(|_| format!("Checkpoint '{checkpoint_id}' is not valid UTF-8"))
}

fn remove_if_present(path: &Path, directory: bool) -> Result<(), String> {
    let result = if directory {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Cannot clear '{}': {error}", path.display())),
    }
}

fn remove_keys(data: &mut Value, keys: &[String]) -> Result<bool, String> {
    let object = data
        .as_object_mut()
        .ok_or_else(|| "Store history is not a JSON object".to_string())?;
    let mut changed = false;
    for key in keys {
        if let Some(field) = key.strip_prefix("APP_SETTINGS.")
            && let Some(settings) = object.get_mut("APP_SETTINGS")
        {
            let settings = settings
                .as_object_mut()
                .ok_or_else(|| "APP_SETTINGS is not a JSON object".to_string())?;
            changed |= settings.remove(field).is_some();
        } else {
            changed |= object.remove(key).is_some();
        }
    }
    if !changed {
        return Ok(false);
    }
    if let Some(settings) = object.get_mut("APP_SETTINGS")
        && let Some(password) = settings.get("mqttPassword").and_then(Value::as_str)
        && !password.is_empty()
    {
        let protected = crate::secrets::protect_secret(password.to_string())?;
        settings["mqttPassword"] = Value::Null;
        settings["mqttProtectedPassword"] = Value::String(protected);
    }
    Ok(true)
}

fn clear_history(data_dir: &Path, store: &str, keys: &[String]) -> Result<(), String> {
    validate_name(store, false)?;
    let base = base_dir(data_dir);
    remove_if_present(&snapshot_path(&base, store), false)?;
    if store == "event_log" {
        remove_if_present(&data_dir.join("event-log.dat"), false)?;
    }
    let checkpoints = checkpoint_dir(&base, store);
    let quarantine = quarantine_dir(&base, store);
    if keys.is_empty() {
        remove_if_present(&checkpoints, true)?;
        return remove_if_present(&quarantine, true);
    }

    let content = checkpoint_content_dir(&base, store);
    let mut reachable = HashSet::new();
    for entry in history_entries(&checkpoints)? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let mut meta = read_metadata(&path, store)?;
        let raw = read_content(&content, &meta)?;
        let mut data = serde_json::from_str(&raw)
            .map_err(|e| format!("Cannot parse checkpoint '{}': {e}", meta.id))?;
        if remove_keys(&mut data, keys)? {
            let bytes = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
            meta.content_checksum = checksum(&bytes);
            meta.content_file = format!("{}.dat", meta.content_checksum);
            meta.content_size_bytes = bytes.len() as u64;
            meta.schema_versions.retain(|key, _| !keys.contains(key));
            let target = content.join(&meta.content_file);
            match fs::read(&target) {
                Ok(existing) if existing == bytes => {}
                Ok(_) => return Err(format!("Conflicting content '{}'", target.display())),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    write_file_atomic(&target, &bytes)?;
                }
                Err(e) => return Err(format!("Cannot read '{}': {e}", target.display())),
            }
            let bytes = serde_json::to_vec_pretty(&meta).map_err(|e| e.to_string())?;
            write_file_atomic(&path, &bytes)?;
        }
        reachable.insert(meta.content_file);
    }
    for entry in history_entries(&content)? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("dat")
            && let Some(name) = path.file_name().and_then(|name| name.to_str())
            && !reachable.contains(name)
        {
            remove_if_present(&path, false)?;
        }
    }
    for entry in history_entries(&quarantine)? {
        let path = entry.map_err(|e| e.to_string())?.path();
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        let mut data = serde_json::from_slice(&bytes)
            .map_err(|e| format!("Cannot parse quarantined store '{}': {e}", path.display()))?;
        if remove_keys(&mut data, keys)? {
            let bytes = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
            write_file_atomic(&path, &bytes)?;
        }
    }
    Ok(())
}

/// Move unusable live store bytes aside; None when there is no live file.
pub fn quarantine_store(
    base: &Path,
    store_name: &str,
    live_path: &Path,
) -> Result<Option<String>, String> {
    validate_name(store_name, false)?;
    if !live_path.is_file() {
        return Ok(None);
    }
    let dir = quarantine_dir(base, store_name);
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create quarantine directory: {e}"))?;
    let id = format!(
        "{}-{}",
        Utc::now().timestamp_millis(),
        uuid::Uuid::new_v4().simple()
    );
    let destination = dir.join(format!("{id}.dat"));
    fs::rename(live_path, &destination)
        .map_err(|e| format!("Failed to quarantine store '{store_name}': {e}"))?;
    Ok(Some(destination.to_string_lossy().into_owned()))
}

/// Crash-safely replace a physical store file with new contents.
pub fn replace_store(live_path: &Path, contents: &str) -> Result<(), String> {
    if !is_store_object(contents.as_bytes()) {
        return Err(format!(
            "Replacement contents for '{}' are not a JSON object",
            live_path.display()
        ));
    }
    write_file_atomic(live_path, contents.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn setup() -> (TempDir, TempDir) {
        (TempDir::new().unwrap(), TempDir::new().unwrap())
    }

    fn live_path(live_dir: &Path) -> PathBuf {
        live_dir.join("settings.dat")
    }

    fn dir_entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn clearing_a_category_keeps_other_checkpoint_values_and_removes_old_bytes() {
        let app = TempDir::new().unwrap();
        let base = base_dir(app.path());
        let raw = r#"{"APP_SETTINGS":{"language":"ja"},"VRCHAT_API":{"token":"private"}}"#;
        let meta =
            create_checkpoint(&base, "settings", raw, "manual", "1", BTreeMap::new()).unwrap();
        save_snapshot(&base, "settings", raw).unwrap();
        clear_history(app.path(), "settings", &["VRCHAT_API".into()]).unwrap();
        let clean = read_checkpoint(&base, "settings", &meta.id).unwrap();
        assert_eq!(clean, r#"{"APP_SETTINGS":{"language":"ja"}}"#);
        assert!(
            !checkpoint_content_dir(&base, "settings")
                .join(meta.content_file)
                .exists()
        );
        assert_eq!(read_snapshot(&base, "settings").unwrap(), None);
        clear_history(app.path(), "settings", &[]).unwrap();
        assert!(list_checkpoints(&base, "settings").unwrap().is_empty());
    }

    #[test]
    fn selective_clear_rejects_unreadable_history_without_discarding_it() {
        let app = TempDir::new().unwrap();
        let base = base_dir(app.path());
        let raw = r#"{"secret":1,"kept":2}"#;
        let meta =
            create_checkpoint(&base, "settings", raw, "manual", "1", BTreeMap::new()).unwrap();
        let path = checkpoint_dir(&base, "settings").join(format!("{}.json", meta.id));
        let content = checkpoint_content_dir(&base, "settings").join(meta.content_file);
        let clear = || clear_history(app.path(), "settings", &["secret".into()]);
        let original = fs::read(&path).unwrap();
        fs::write(&path, "{").unwrap();
        assert!(list_checkpoints(&base, "settings").unwrap().is_empty());
        assert!(clear().is_err());
        assert_eq!(fs::read_to_string(&content).unwrap(), raw);
        fs::write(&path, original).unwrap();
        fs::write(&content, r#"{"secret":3,"kept":2}"#).unwrap();
        assert!(clear().is_err());
        fs::remove_file(&content).unwrap();
        assert!(clear().is_err());
        fs::write(&content, raw).unwrap();
        let quarantine = quarantine_dir(&base, "settings").join("broken.dat");
        fs::create_dir_all(quarantine.parent().unwrap()).unwrap();
        for broken in ["{", "[]"] {
            fs::write(&quarantine, broken).unwrap();
            assert!(clear().is_err());
            assert_eq!(fs::read_to_string(&quarantine).unwrap(), broken);
        }
        fs::write(&quarantine, raw).unwrap();
        clear().unwrap();
        assert_eq!(fs::read_to_string(quarantine).unwrap(), r#"{"kept":2}"#);
    }

    #[test]
    fn retry_removes_orphaned_bytes_and_keeps_shared_checkpoint_content() {
        let app = TempDir::new().unwrap();
        let base = base_dir(app.path());
        let make = |raw| {
            create_checkpoint(&base, "settings", raw, "manual", "1", BTreeMap::new()).unwrap()
        };
        let clean = r#"{"language":"ja"}"#;
        let first = make(clean);
        let raw = r#"{"language":"ja","secret":42}"#;
        let second = make(raw);
        let other = make(r#"{"language":"en"}"#);
        let old = checkpoint_content_dir(&base, "settings").join(second.content_file);
        let keys = ["secret".into()];
        clear_history(app.path(), "settings", &keys).unwrap();
        fs::write(&old, raw).unwrap();
        clear_history(app.path(), "settings", &keys).unwrap();
        assert!(!old.exists());
        for id in [first.id, second.id] {
            assert_eq!(read_checkpoint(&base, "settings", &id).unwrap(), clean);
        }
        assert_eq!(
            read_checkpoint(&base, "settings", &other.id).unwrap(),
            r#"{"language":"en"}"#
        );
    }

    #[test]
    fn clearing_mqtt_preserves_unrelated_settings_in_checkpoints_and_quarantine() {
        let app = TempDir::new().unwrap();
        let base = base_dir(app.path());
        let raw = r#"{"APP_SETTINGS":{"language":"ja","mqttHost":"private","mqttPassword":"old","mqttProtectedPassword":"secret"}}"#;
        let meta =
            create_checkpoint(&base, "settings", raw, "manual", "1", BTreeMap::new()).unwrap();
        let live = live_path(app.path());
        fs::write(&live, raw).unwrap();
        let path = quarantine_store(&base, "settings", &live).unwrap().unwrap();
        let keys = ["mqttHost", "mqttPassword", "mqttProtectedPassword"]
            .map(|key| format!("APP_SETTINGS.{key}"));
        clear_history(app.path(), "settings", &keys).unwrap();
        let clean = r#"{"APP_SETTINGS":{"language":"ja"}}"#;
        assert_eq!(read_checkpoint(&base, "settings", &meta.id).unwrap(), clean);
        assert_eq!(fs::read_to_string(path).unwrap(), clean);
    }

    #[test]
    fn sorted_json_store_write_and_read_round_trips_deterministically() {
        let (_, app_dir) = setup();
        assert_eq!(
            read_store_json_in(app_dir.path(), "settings").unwrap(),
            None
        );

        let value = serde_json::json!({
            "VRCHAT_API": { "z": 1, "a": 2 },
            "APP_SETTINGS": { "theme": "dark", "autoStart": true },
            "AUTOMATION_CONFIGS": { "version": 8 }
        });
        write_store_json_in(app_dir.path(), "settings", value.clone(), false).unwrap();

        assert_eq!(
            dir_entries(app_dir.path()),
            vec!["settings.dat".to_string()]
        );
        let raw = fs::read_to_string(app_dir.path().join("settings.dat")).unwrap();
        let app_pos = raw.find("\"APP_SETTINGS\"").unwrap();
        let auto_pos = raw.find("\"AUTOMATION_CONFIGS\"").unwrap();
        let vrc_pos = raw.find("\"VRCHAT_API\"").unwrap();
        assert!(app_pos < auto_pos && auto_pos < vrc_pos);
        assert!(raw.find("\"a\": 2").unwrap() < raw.find("\"z\": 1").unwrap());

        assert_eq!(
            read_store_json_in(app_dir.path(), "settings").unwrap(),
            Some(value.clone())
        );
        assert_eq!(
            read_store_json_in(app_dir.path(), "settings.dat").unwrap(),
            Some(value)
        );
    }

    #[test]
    fn snapshot_reuses_live_bytes_and_failure_does_not_reject_a_committed_write() {
        let (_, app) = setup();
        let snapshot = base_dir(app.path()).join("settings.dat");
        let live = app.path().join("settings.dat");
        write_store_json_in(
            app.path(),
            "settings.dat",
            serde_json::json!({"b":1,"a":2}),
            true,
        )
        .unwrap();
        assert_eq!(fs::read(&snapshot).unwrap(), fs::read(live).unwrap());
        fs::remove_file(&snapshot).unwrap();
        fs::create_dir(&snapshot).unwrap();
        let updated = serde_json::json!({"b":3});
        write_store_json_in(app.path(), "settings", updated.clone(), true).unwrap();
        assert_eq!(
            read_store_json_in(app.path(), "settings").unwrap(),
            Some(updated)
        );
    }

    #[test]
    fn store_json_rejects_non_objects_and_corrupt_files() {
        let (_, app_dir) = setup();
        for invalid in [
            serde_json::json!([1, 2, 3]),
            serde_json::json!("hello"),
            serde_json::json!(42),
            serde_json::Value::Null,
        ] {
            assert!(write_store_json_in(app_dir.path(), "settings", invalid, false).is_err());
        }
        assert!(
            write_store_json_in(app_dir.path(), "../evil", serde_json::json!({}), false).is_err()
        );
        assert!(
            write_store_json_in(app_dir.path(), "a..b.dat", serde_json::json!({}), false).is_err()
        );

        fs::write(app_dir.path().join("settings.dat"), "{corrupt").unwrap();
        assert!(read_store_json_in(app_dir.path(), "settings").is_err());
    }

    #[test]
    fn checkpoint_metadata_is_stable() {
        let (base, _) = setup();
        let mut schema_versions = BTreeMap::new();
        schema_versions.insert("Z_STORE".to_string(), 8);
        schema_versions.insert("A_STORE".to_string(), 2);
        let contents = r#"{"AUTOMATION_CONFIGS":{"version":8}}"#;
        let metadata = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "pre-migration",
            "26.8.0-beta.6",
            schema_versions.clone(),
        )
        .unwrap();
        assert_eq!(metadata.format_version, CHECKPOINT_FORMAT_VERSION);
        assert_eq!(metadata.store_name, "settings");
        assert_eq!(metadata.app_version, "26.8.0-beta.6");
        assert_eq!(metadata.reason, "pre-migration");
        assert_eq!(metadata.schema_versions, schema_versions);
        assert_eq!(
            metadata.content_checksum,
            "612547ae6afca607839b5fb6d9b7d07c"
        );
        assert_eq!(metadata.content_size_bytes, 36);
        assert_eq!(metadata.sequence, 1);
        assert_eq!(
            metadata.content_file,
            "612547ae6afca607839b5fb6d9b7d07c.dat"
        );
        assert!(metadata.content_file_exists);
        let created_at = chrono::DateTime::parse_from_rfc3339(&metadata.created_at).unwrap();
        assert_eq!(created_at.timestamp_millis(), metadata.created_at_millis);
        let raw = fs::read_to_string(
            checkpoint_dir(base.path(), "settings").join(format!("{}.json", metadata.id)),
        )
        .unwrap();
        let stored: CheckpointMetadata = serde_json::from_str(&raw).unwrap();
        assert_eq!(stored.id, metadata.id);
        assert_eq!(stored.content_checksum, metadata.content_checksum);
        assert_eq!(stored.schema_versions, metadata.schema_versions);
        assert!(stored.content_file_exists);
        let mut previous_key = 0;
        for key in [
            "formatVersion",
            "id",
            "storeName",
            "appVersion",
            "reason",
            "createdAt",
            "createdAtMillis",
            "sequence",
            "schemaVersions",
            "contentChecksum",
            "contentSizeBytes",
            "contentFile",
            "contentFileExists",
        ] {
            let key = format!("\"{key}\"");
            let position = raw.find(&key).unwrap_or_else(|| panic!("missing {key}"));
            assert!(position > previous_key, "unstable key order at {key}");
            previous_key = position;
        }
        assert!(raw.find("\"A_STORE\": 2").unwrap() < raw.find("\"Z_STORE\": 8").unwrap());
    }

    #[test]
    fn checkpoints_deduplicate_by_content_hash() {
        let (base, _) = setup();
        let contents = r#"{"SLEEP_MODE":true}"#;
        let first = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "pre-migration",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        let second = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "manual",
            "2.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        assert_eq!(first.id, second.id);
        assert_eq!(
            dir_entries(&checkpoint_dir(base.path(), "settings")),
            vec![format!("{}.json", first.id), "content".to_string()]
        );
        assert_eq!(
            dir_entries(&checkpoint_content_dir(base.path(), "settings")).len(),
            1
        );
    }

    #[test]
    fn checkpoint_deduplication_recreates_missing_content() {
        let (base, _) = setup();
        let contents = r#"{"SLEEP_MODE":true}"#;
        let first = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "pre-migration",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        fs::remove_file(checkpoint_content_dir(base.path(), "settings").join(first.content_file))
            .unwrap();
        let replacement = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "store-recovery",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        assert_ne!(replacement.id, first.id);
        assert_eq!(
            read_checkpoint(base.path(), "settings", &replacement.id).unwrap(),
            contents
        );
    }

    #[test]
    fn checkpoint_deduplication_replaces_corrupt_content() {
        let (base, _) = setup();
        let contents = r#"{"SLEEP_MODE":true}"#;
        let first = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "pre-migration",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        fs::write(
            checkpoint_content_dir(base.path(), "settings").join(first.content_file),
            "corrupt",
        )
        .unwrap();
        let replacement = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "store-recovery",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        assert_ne!(replacement.id, first.id);
        assert_eq!(
            read_checkpoint(base.path(), "settings", &replacement.id).unwrap(),
            contents
        );
    }

    #[test]
    fn checkpoints_list_newest_first() {
        let (base, _) = setup();
        let oldest = create_checkpoint(
            base.path(),
            "settings",
            r#"{"step":1}"#,
            "r1",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        let middle = create_checkpoint(
            base.path(),
            "settings",
            r#"{"step":2}"#,
            "r2",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        let newest = create_checkpoint(
            base.path(),
            "settings",
            r#"{"step":3}"#,
            "r3",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        let list = list_checkpoints(base.path(), "settings").unwrap();
        assert_eq!(
            list.iter().map(|m| m.id.clone()).collect::<Vec<_>>(),
            vec![newest.id.clone(), middle.id.clone(), oldest.id.clone()]
        );
        assert!(newest.sequence > middle.sequence && middle.sequence > oldest.sequence);
        assert!(list.first().unwrap().content_file_exists);
        assert_eq!(
            serde_json::to_value(list.first().unwrap()).unwrap()["contentFileExists"],
            true
        );
    }

    #[test]
    fn snapshot_write_leaves_no_temp_files() {
        let (base, live_dir) = setup();
        save_snapshot(base.path(), "settings", r#"{"a":1}"#).unwrap();
        assert_eq!(dir_entries(base.path()), vec!["settings.dat".to_string()]);
        fs::write(live_path(live_dir.path()), r#"{"old":true}"#).unwrap();
        replace_store(&live_path(live_dir.path()), r#"{"b":2}"#).unwrap();
        assert_eq!(
            dir_entries(live_dir.path()),
            vec!["settings.dat".to_string()]
        );
        assert_eq!(
            fs::read_to_string(live_path(live_dir.path())).unwrap(),
            r#"{"b":2}"#
        );
    }

    #[test]
    fn snapshot_write_replaces_existing_snapshot() {
        let (base, _) = setup();
        save_snapshot(base.path(), "settings", r#"{"v":1}"#).unwrap();
        save_snapshot(base.path(), "settings", r#"{"v":2}"#).unwrap();
        assert_eq!(
            fs::read_to_string(snapshot_path(base.path(), "settings")).unwrap(),
            r#"{"v":2}"#
        );
    }

    #[test]
    fn snapshot_and_replacement_contents_must_be_json_objects() {
        let (base, live_dir) = setup();
        let live = live_path(live_dir.path());
        for contents in ["", "not json", r#"["array"]"#, "3"] {
            assert!(save_snapshot(base.path(), "settings", contents).is_err());
            assert!(replace_store(&live, contents).is_err());
        }
        assert!(!snapshot_path(base.path(), "settings").exists());
        assert!(!live.exists());
    }

    #[test]
    fn restore_snapshot_recovers_corrupt_live_store() {
        let (base, live_dir) = setup();
        let live = live_path(live_dir.path());
        for corrupt in ["", "{", r#"{"torn":"#] {
            fs::write(&live, corrupt).unwrap();
            save_snapshot(base.path(), "settings", r#"{"good":true}"#).unwrap();
            assert!(restore_snapshot(base.path(), "settings", &live).unwrap());
            assert_eq!(fs::read_to_string(&live).unwrap(), r#"{"good":true}"#);
        }
    }

    #[test]
    fn restore_snapshot_rejects_invalid_snapshot() {
        let (base, live_dir) = setup();
        let live = live_path(live_dir.path());
        fs::write(&live, r#"{"original":true}"#).unwrap();
        for snapshot_bytes in ["", "not json", r#"["array"]"#, "42"] {
            fs::write(snapshot_path(base.path(), "settings"), snapshot_bytes).unwrap();
            assert!(!restore_snapshot(base.path(), "settings", &live).unwrap());
            assert_eq!(fs::read_to_string(&live).unwrap(), r#"{"original":true}"#);
        }
    }

    #[test]
    fn restore_snapshot_without_snapshot_returns_false() {
        let (base, live_dir) = setup();
        assert!(!restore_snapshot(base.path(), "settings", &live_path(live_dir.path())).unwrap());
    }

    #[test]
    fn read_snapshot_returns_contents_without_touching_live() {
        let (base, live_dir) = setup();
        let live = live_path(live_dir.path());
        fs::write(&live, r#"{"original":true}"#).unwrap();
        save_snapshot(base.path(), "settings", r#"{"good":true}"#).unwrap();
        assert_eq!(
            read_snapshot(base.path(), "settings")
                .unwrap()
                .unwrap()
                .contents,
            r#"{"good":true}"#
        );
        assert_eq!(fs::read_to_string(&live).unwrap(), r#"{"original":true}"#);
    }

    #[test]
    fn read_snapshot_returns_none_for_missing_snapshot_and_rejects_invalid_snapshot() {
        let (base, _) = setup();
        assert_eq!(read_snapshot(base.path(), "settings").unwrap(), None);
        for snapshot_bytes in ["", "not json", r#"["array"]"#, "42"] {
            fs::write(snapshot_path(base.path(), "settings"), snapshot_bytes).unwrap();
            assert!(read_snapshot(base.path(), "settings").is_err());
        }
        assert!(read_snapshot(base.path(), "../evil").is_err());
    }

    #[test]
    fn read_checkpoint_detects_corruption() {
        let (base, _) = setup();
        let contents = r#"{"data":1}"#;
        let metadata = create_checkpoint(
            base.path(),
            "settings",
            contents,
            "pre-migration",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        assert_eq!(
            read_checkpoint(base.path(), "settings", &metadata.id).unwrap(),
            contents
        );
        let content_path =
            checkpoint_content_dir(base.path(), "settings").join(&metadata.content_file);
        fs::write(&content_path, r#"{"data":2}"#).unwrap();
        assert!(
            read_checkpoint(base.path(), "settings", &metadata.id)
                .unwrap_err()
                .contains("checksum")
        );
        fs::write(&content_path, r#"{"data":"too long"}"#).unwrap();
        assert!(
            read_checkpoint(base.path(), "settings", &metadata.id)
                .unwrap_err()
                .contains("size")
        );
        fs::remove_file(&content_path).unwrap();
        assert!(
            read_checkpoint(base.path(), "settings", &metadata.id)
                .unwrap_err()
                .contains("missing")
        );
        let list = list_checkpoints(base.path(), "settings").unwrap();
        assert_eq!(list.len(), 1);
        assert!(!list[0].content_file_exists);
    }

    #[test]
    fn checkpoint_metadata_must_match_its_file_name() {
        let (base, _) = setup();
        let metadata = create_checkpoint(
            base.path(),
            "settings",
            r#"{"data":1}"#,
            "pre-migration",
            "1.0.0",
            BTreeMap::new(),
        )
        .unwrap();
        let metadata_path =
            checkpoint_dir(base.path(), "settings").join(format!("{}.json", metadata.id));
        let mut stored: CheckpointMetadata =
            serde_json::from_str(&fs::read_to_string(&metadata_path).unwrap()).unwrap();
        stored.id = "different".to_string();
        fs::write(&metadata_path, serde_json::to_vec(&stored).unwrap()).unwrap();
        assert!(
            list_checkpoints(base.path(), "settings")
                .unwrap()
                .is_empty()
        );
        assert!(
            read_checkpoint(base.path(), "settings", &metadata.id)
                .unwrap_err()
                .contains("mismatched")
        );
    }

    #[test]
    fn quarantine_store_preserves_bytes() {
        let (base, live_dir) = setup();
        let live = live_path(live_dir.path());
        assert_eq!(
            quarantine_store(base.path(), "settings", &live).unwrap(),
            None
        );
        fs::write(&live, r#"{"broken":"bytes"}"#).unwrap();
        let quarantined = quarantine_store(base.path(), "settings", &live)
            .unwrap()
            .expect("live file should be quarantined");
        assert!(!live.exists());
        assert_eq!(
            fs::read_to_string(&quarantined).unwrap(),
            r#"{"broken":"bytes"}"#
        );
        assert!(quarantined.contains("quarantine"));
        assert_eq!(
            quarantine_store(base.path(), "settings", &live).unwrap(),
            None
        );
    }

    #[test]
    fn names_are_validated() {
        let (base, live_dir) = setup();
        for name in ["", "..", "../evil", "a/b", "a\\b", ".hidden", "sp ace"] {
            assert!(
                validate_name(name, false).is_err(),
                "{name} should be rejected"
            );
        }
        assert!(save_snapshot(base.path(), "../evil", "{}").is_err());
        assert!(create_checkpoint(base.path(), "a/b", "{}", "r", "1", BTreeMap::new()).is_err());
        assert!(restore_snapshot(base.path(), "..", &live_path(live_dir.path())).is_err());
        assert!(validate_name("settings", false).is_ok());
        assert!(validate_name("event_log-1", false).is_ok());
        assert!(validate_name("settings.dat", true).is_ok());
        assert!(validate_name("..", true).is_err());
    }

    #[test]
    fn checkpoint_contents_must_be_a_json_object() {
        let (base, _) = setup();
        for contents in ["", "not json", r#"[1,2]"#, "3"] {
            assert!(
                create_checkpoint(
                    base.path(),
                    "settings",
                    contents,
                    "pre-migration",
                    "1.0.0",
                    BTreeMap::new()
                )
                .is_err()
            );
        }
    }
}
