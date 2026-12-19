use std::collections::BTreeMap;

use log::info;
use serde_json::Value;

use super::{CheckpointMetadata, SnapshotData, base_dir, default_app_data_dir, store_file_path};

pub async fn read_store_json(store_name: String) -> Result<Option<Value>, String> {
    let path = super::resolve_store_path(&default_app_data_dir()?, &store_name)?;
    match std::fs::read(path) {
        Ok(bytes) => {
            // Recovery distinguishes readable corruption from an I/O failure.
            let value = match serde_json::from_slice::<Value>(&bytes) {
                Ok(value @ Value::Object(_)) => value,
                _ => Value::String(String::from_utf8_lossy(&bytes).into_owned()),
            };
            Ok(Some(value))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Cannot read store '{store_name}': {error}")),
    }
}

pub async fn write_store_json(
    store_name: String,
    value: Value,
    snapshot: bool,
) -> Result<(), String> {
    super::write_store_json_in(&default_app_data_dir()?, &store_name, value, snapshot)
}

pub async fn store_safety_clear_history(
    store_name: String,
    keys: Vec<String>,
) -> Result<(), String> {
    super::clear_history(&default_app_data_dir()?, &store_name, &keys)
}

pub async fn store_safety_save_snapshot(
    store_name: String,
    contents: String,
) -> Result<(), String> {
    let base = base_dir(&default_app_data_dir()?);
    super::save_snapshot(&base, &store_name, &contents)
}

pub async fn store_safety_read_snapshot(
    store_name: String,
) -> Result<Option<SnapshotData>, String> {
    let base = base_dir(&default_app_data_dir()?);
    super::read_snapshot(&base, &store_name)
}

pub async fn store_safety_restore_snapshot(
    store_name: String,
    store_file_name: String,
) -> Result<bool, String> {
    let data_dir = default_app_data_dir()?;
    let base = base_dir(&data_dir);
    let live = store_file_path(&data_dir, &store_file_name)?;
    super::restore_snapshot(&base, &store_name, &live)
}

pub async fn store_safety_create_checkpoint(
    store_name: String,
    contents: String,
    reason: String,
    app_version: String,
    schema_versions: BTreeMap<String, u32>,
) -> Result<CheckpointMetadata, String> {
    let base = base_dir(&default_app_data_dir()?);
    let metadata = super::create_checkpoint(
        &base,
        &store_name,
        &contents,
        &reason,
        &app_version,
        schema_versions,
    )?;
    info!(
        "[StoreSafety] Created checkpoint '{}' for store '{}' (reason '{}', {} bytes)",
        metadata.id, metadata.store_name, metadata.reason, metadata.content_size_bytes
    );
    Ok(metadata)
}

pub async fn store_safety_list_checkpoints(
    store_name: String,
) -> Result<Vec<CheckpointMetadata>, String> {
    let base = base_dir(&default_app_data_dir()?);
    super::list_checkpoints(&base, &store_name)
}

pub async fn store_safety_read_checkpoint(
    store_name: String,
    checkpoint_id: String,
) -> Result<String, String> {
    let base = base_dir(&default_app_data_dir()?);
    super::read_checkpoint(&base, &store_name, &checkpoint_id)
}

pub async fn store_safety_quarantine_store(
    store_name: String,
    store_file_name: String,
) -> Result<Option<String>, String> {
    let data_dir = default_app_data_dir()?;
    let base = base_dir(&data_dir);
    let live = store_file_path(&data_dir, &store_file_name)?;
    let quarantined = super::quarantine_store(&base, &store_name, &live)?;
    if let Some(path) = &quarantined {
        info!(
            "[StoreSafety] Quarantined store file of '{}' to '{}'",
            store_name, path
        );
    }
    Ok(quarantined)
}

pub async fn store_safety_replace_store(
    store_file_name: String,
    contents: String,
) -> Result<(), String> {
    let data_dir = default_app_data_dir()?;
    let live = store_file_path(&data_dir, &store_file_name)?;
    super::replace_store(&live, &contents)
}
