use std::{
    sync::{
        LazyLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use log::{info, warn};
use serde_json::{Map, Value, json};
use tokio::sync::Mutex;

pub mod commands;

pub const OPENPANEL_API_URL: &str = "https://openpanel.raphii.co/api";
pub const OPENPANEL_CLIENT_ID: &str = "277dcfa8-567e-426d-834c-85f0a5a27d52";
pub const OPENPANEL_CLIENT_SECRET: &str = "sec_625fc5edf7c0a054bddc";

pub static TELEMETRY_INITIALIZED: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));
pub static TELEMETRY_ENABLED: LazyLock<AtomicBool> = LazyLock::new(|| AtomicBool::new(false));

// OpenPanel records no device or session for a user agent it cannot parse an OS or browser from
static USER_AGENT: LazyLock<String> = LazyLock::new(|| {
    format!(
        "OyasumiVR/{} ({})",
        crate::APP_VERSION,
        sysinfo::System::long_os_version().unwrap_or_default()
    )
});

fn build_http_client() -> reqwest::Client {
    crate::install_tls_provider();
    reqwest::Client::builder()
        .user_agent(USER_AGENT.as_str())
        .timeout(Duration::from_secs(30))
        .build()
        .expect("telemetry HTTP client builds with default TLS provider")
}

static HTTP_CLIENT: LazyLock<reqwest::Client> = LazyLock::new(build_http_client);

#[cfg(windows)]
fn os_version_string() -> String {
    let os = windows_version::OsVersion::current();
    format!("{}.{}.{}", os.major, os.minor, os.build)
}

#[cfg(not(windows))]
fn os_version_string() -> String {
    sysinfo::System::os_version().unwrap_or_default()
}

/// Added to every event. OpenPanel reads `__osVersion` in place of the version it parses from the user
/// agent, and hides it from the property list.
static SYSTEM_PROPERTIES: LazyLock<Map<String, Value>> = LazyLock::new(|| {
    let flavour = serde_json::to_string(&crate::BUILD_FLAVOUR)
        .unwrap_or_default()
        .trim_matches('"')
        .to_uppercase();
    let properties = json!({
        "app_version": crate::APP_VERSION,
        "__osVersion": os_version_string(),
        "webview_version": "",
        "flavour": flavour,
    });
    match properties {
        Value::Object(map) => map,
        _ => Map::new(),
    }
});

/// Sends an event in the background when telemetry is enabled. Failures are logged and dropped.
pub fn track_event(name: &str, props: Option<Map<String, Value>>) {
    if !TELEMETRY_ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let name = name.to_string();
    tokio::spawn(async move {
        // telemetry may be disabled between the check above and this task running
        if !TELEMETRY_ENABLED.load(Ordering::Relaxed) {
            return;
        }
        if let Err(e) = send_event(&name, props).await {
            warn!("[Core] Could not send telemetry event {name}: {e}");
        }
    });
}

/// Sends an event and waits for OpenPanel to accept it. Ignores whether telemetry is enabled.
async fn send_event(name: &str, props: Option<Map<String, Value>>) -> Result<(), String> {
    send_event_with_client(&HTTP_CLIENT, name, props).await
}

async fn send_event_with_client(
    client: &reqwest::Client,
    name: &str,
    props: Option<Map<String, Value>>,
) -> Result<(), String> {
    let mut properties = props.unwrap_or_default();
    properties.extend(SYSTEM_PROPERTIES.clone());
    let body = json!({
        "type": "track",
        "payload": { "name": name, "properties": properties },
    });
    client
        .post(format!("{OPENPANEL_API_URL}/track"))
        .header("openpanel-client-id", OPENPANEL_CLIENT_ID)
        .header("openpanel-client-secret", OPENPANEL_CLIENT_SECRET)
        .json(&body)
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Sends `app_quit`, blocking the caller for up to 2 seconds while OpenPanel accepts it.
pub fn track_quit() {
    if !TELEMETRY_ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let existing_handle = tokio::runtime::Handle::try_current().ok();
    // the caller can run inside the async runtime, where block_on panics
    let sent = std::thread::spawn(move || {
        if let Some(handle) = existing_handle {
            handle.block_on(tokio::time::timeout(
                Duration::from_secs(2),
                send_event("app_quit", None),
            ))
        } else {
            let rt = match tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            {
                Ok(rt) => rt,
                Err(e) => return Ok(Err(e.to_string())),
            };
            let client = build_http_client();
            rt.block_on(tokio::time::timeout(
                Duration::from_secs(2),
                send_event_with_client(&client, "app_quit", None),
            ))
        }
    })
    .join();
    match sent {
        Ok(Ok(Ok(()))) => {}
        Ok(Ok(Err(e))) => warn!("[Core] Could not send telemetry event app_quit: {e}"),
        Ok(Err(_)) => warn!("[Core] Could not send telemetry event app_quit: timed out"),
        Err(_) => warn!("[Core] Could not send telemetry event app_quit: the sender panicked"),
    }
}

pub async fn init_telemetry() {
    *TELEMETRY_INITIALIZED.lock().await = true;
    // a session that ends without app_quit reads short by up to this interval
    tokio::task::spawn(async {
        loop {
            tokio::time::sleep(Duration::from_secs(3600)).await;
            track_event("app_heartbeat", None);
        }
    });
    if !TELEMETRY_ENABLED.load(Ordering::Relaxed) {
        return;
    }
    info!("[Core] Initializing telemetry");
    track_event("app_started", None);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_properties_include_expected_metadata_fields() {
        assert_eq!(
            SYSTEM_PROPERTIES.get("app_version").and_then(Value::as_str),
            Some(crate::APP_VERSION)
        );
        assert!(SYSTEM_PROPERTIES.contains_key("__osVersion"));
        assert_eq!(
            SYSTEM_PROPERTIES
                .get("webview_version")
                .and_then(Value::as_str),
            Some("")
        );
        assert_eq!(
            SYSTEM_PROPERTIES.get("flavour").and_then(Value::as_str),
            Some("DEV")
        );
    }

    #[tokio::test]
    async fn track_event_command_rejects_when_disabled() {
        TELEMETRY_ENABLED.store(false, Ordering::Relaxed);
        let result = commands::track_event("test_event".to_string(), None).await;
        assert_eq!(result, Err("telemetry is disabled in the core".to_string()));
    }
}
