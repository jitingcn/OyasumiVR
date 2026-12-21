//! Native Shell 0.10.1 extension (`oyasumi-native`) bridging TSX screens to `oyasumi-core`
//! and in-process VR overlays.

mod commands;

use std::cell::Cell;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{Arc, LazyLock};

use nsh_core::JsonValue;
use nsh_core::element::{CallCx, Callback, JsObject, Stop, module, native_module};
use oyasumi_vr_overlay::{
    OverlayAppState, OverlayCommand, OverlayRuntime, OverlayRuntimeConfig, command_channel,
    state_channel,
};
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};

static RUNTIME: LazyLock<tokio::runtime::Runtime> = LazyLock::new(|| {
    let worker_threads = std::thread::available_parallelism().map_or(4, |n| n.get().clamp(2, 4));
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(worker_threads)
        .enable_all()
        .thread_name("oyasumi-core")
        .build()
        .expect("tokio multi-thread runtime for oyasumi-core")
});

struct OverlayChannels {
    state_tx: watch::Sender<OverlayAppState>,
    command_tx: mpsc::Sender<OverlayCommand>,
    /// Kept alive until the overlay runtime consumes commands in interactive builds.
    _state_rx: watch::Receiver<OverlayAppState>,
    _command_rx: std::sync::Mutex<Option<mpsc::Receiver<OverlayCommand>>>,
}

static OVERLAY_CHANNELS: LazyLock<OverlayChannels> = LazyLock::new(|| {
    let (state_tx, state_rx) = state_channel();
    let (command_tx, command_rx) = command_channel(128);
    OverlayChannels {
        state_tx,
        command_tx,
        _state_rx: state_rx,
        _command_rx: std::sync::Mutex::new(Some(command_rx)),
    }
});

/// Basic runtime metadata exposed to TSX at startup.
#[derive(Debug, Clone, Default, PartialEq, Eq, JsObject)]
pub struct AppRuntimeInfo {
    /// Semantic version string (`Cargo.toml`).
    pub version: String,
    /// Build flavour (`Dev`, `Standalone`, or `Steam`).
    pub flavour: String,
    /// Short build revision identifier (git SHA).
    pub build_id: String,
    /// Bundled Steam Frame helper crate version.
    pub frame_helper_version: String,
    /// Operating system identifier (`windows` or `linux`).
    pub os: String,
}

fn discover_overlay_bundle_path() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join("overlay.js"));
        candidates.push(dir.join("overlay-ui").join("bundle.js"));
        candidates.push(dir.join("resources").join("overlay.js"));
    }
    candidates.push(PathBuf::from("target/overlay-ui/bundle.js"));
    candidates.push(PathBuf::from("overlay.js"));
    candidates.into_iter().find(|path| path.is_file())
}

fn discover_dashboard_icon() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        candidates.push(dir.join("resources").join("icon.png"));
        candidates.push(dir.join("icon.png"));
    }
    candidates.push(PathBuf::from("assets/icon.png"));
    candidates.into_iter().find(|path| path.is_file())
}

fn start_overlay_runtime_once() -> Result<(), String> {
    let Some(cmd_rx) = OVERLAY_CHANNELS
        ._command_rx
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
    else {
        return Ok(());
    };
    if std::env::var_os("OYASUMI_DISABLE_VR_OVERLAY").is_some() {
        return Ok(());
    }
    let state_rx = OVERLAY_CHANNELS._state_rx.clone();
    let config = OverlayRuntimeConfig {
        #[cfg(windows)]
        main_dashboard_visibility: oyasumi_vr_overlay::main_dashboard::visibility_sink(|active| {
            oyasumi_core::emit_event("overlay:mainDashboard", &active);
        }),
        dashboard_icon: discover_dashboard_icon(),
        overlay_bundle_path: discover_overlay_bundle_path(),
        require_host_openvr_signal: true,
        action_sink: Some(Arc::new(|payload| {
            oyasumi_core::emit_event("overlay:action", &payload);
        })),
        ..OverlayRuntimeConfig::default()
    };
    std::thread::Builder::new()
        .name("oyasumi-vr-overlay".into())
        .spawn(move || {
            let mut runtime = OverlayRuntime::new(config, state_rx, cmd_rx);
            runtime.run_blocking();
        })
        .map_err(|e| format!("failed to spawn oyasumi-vr-overlay thread: {e}"))?;

    let shutdown_tx = OVERLAY_CHANNELS.command_tx.clone();
    oyasumi_core::openvr::set_pre_shutdown_hook(Arc::new(move || {
        let tx = shutdown_tx.clone();
        Box::pin(async move {
            let (ack_tx, ack_rx) = tokio::sync::oneshot::channel();
            if tx
                .send(OverlayCommand::ReleaseOpenVr { ack: ack_tx })
                .await
                .is_ok()
            {
                let _ = ack_rx.await;
            }
        })
    }));

    let cmd_tx = OVERLAY_CHANNELS.command_tx.clone();
    RUNTIME.spawn(async move {
        let mut rx = oyasumi_core::subscribe_events();
        let initial_status = oyasumi_core::openvr::commands::openvr_status().await;
        if initial_status == oyasumi_core::openvr::models::OpenVRStatus::Initialized {
            if cmd_tx
                .send(OverlayCommand::SetOpenVrActive(true))
                .await
                .is_err()
            {
                return;
            }
            let (left_down, right_down) =
                oyasumi_core::openvr::devices::current_overlay_interact_state().await;
            if cmd_tx
                .send(OverlayCommand::SetInteractState {
                    left_down,
                    right_down,
                })
                .await
                .is_err()
            {
                return;
            }
        }
        loop {
            match rx.recv().await {
                Ok(ev) => {
                    let cmd = match ev.name.as_str() {
                        oyasumi_core::openvr::events::OvrStatusUpdateEvent::NAME => {
                            let active = ev.payload.as_str() == Some("INITIALIZED");
                            Some(OverlayCommand::SetOpenVrActive(active))
                        }
                        oyasumi_core::openvr::events::OvrOverlayInteractEvent::NAME => {
                            serde_json::from_value::<
                                oyasumi_core::openvr::events::OvrOverlayInteractEvent,
                            >(ev.payload)
                            .ok()
                            .map(|interact| OverlayCommand::SetInteractState {
                                left_down: interact.left_down,
                                right_down: interact.right_down,
                            })
                        }
                        oyasumi_core::openvr::events::OvrIndicatePresenceEvent::NAME => {
                            serde_json::from_value::<
                                oyasumi_core::openvr::events::OvrIndicatePresenceEvent,
                            >(ev.payload)
                            .ok()
                            .map(|presence| OverlayCommand::IndicatePresence {
                                device_ids: presence.device_ids,
                            })
                        }
                        _ => None,
                    };
                    if let Some(cmd) = cmd
                        && cmd_tx.send(cmd).await.is_err()
                    {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    rx = oyasumi_core::subscribe_events();
                    let status = oyasumi_core::openvr::commands::openvr_status().await;
                    let active = status == oyasumi_core::openvr::models::OpenVRStatus::Initialized;
                    if cmd_tx
                        .send(OverlayCommand::SetOpenVrActive(active))
                        .await
                        .is_err()
                    {
                        break;
                    }
                    let (left_down, right_down) =
                        oyasumi_core::openvr::devices::current_overlay_interact_state().await;
                    if cmd_tx
                        .send(OverlayCommand::SetInteractState {
                            left_down,
                            right_down,
                        })
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });
    Ok(())
}

/// Primary NSH native module for OyasumiVR commands, event streaming, and overlay sync.
#[derive(Debug)]
#[module]
pub struct OyasumiNative;

#[module]
impl OyasumiNative {
    /// Returns build metadata and host platform identity.
    pub fn runtime_info() -> AppRuntimeInfo {
        let flavour = match oyasumi_core::BUILD_FLAVOUR {
            oyasumi_core::BuildFlavour::Dev => "Dev",
            oyasumi_core::BuildFlavour::Standalone => "Standalone",
            oyasumi_core::BuildFlavour::Steam => "Steam",
        };
        AppRuntimeInfo {
            version: oyasumi_core::APP_VERSION.to_string(),
            flavour: flavour.to_string(),
            build_id: oyasumi_core::BUILD_ID.to_string(),
            frame_helper_version: oyasumi_core::FRAME_HELPER_VERSION.to_string(),
            os: std::env::consts::OS.to_string(),
        }
    }

    /// Starts background `oyasumi-core` services and the in-process VR overlay loop (idempotent).
    pub async fn init_core() -> Result<(), String> {
        RUNTIME
            .spawn(async {
                oyasumi_core::init_core_runtime().await;
                start_overlay_runtime_once()
            })
            .await
            .map_err(|e| format!("init_core join error: {e}"))?
    }

    /// Dispatches a named `oyasumi-core` or in-process VR overlay command on the Tokio runtime.
    pub async fn invoke(command: String, args: Option<JsonValue>) -> Result<JsonValue, String> {
        let args = args.unwrap_or(Value::Null);
        let overlay_tx = OVERLAY_CHANNELS.command_tx.clone();
        RUNTIME
            .spawn(async move { commands::dispatch(&command, args, &overlay_tx).await })
            .await
            .map_err(|e| format!("command task panicked: {e}"))?
    }

    /// Pushes the latest overlay snapshot directly into the in-process `watch` channel (zero IPC).
    pub fn sync_overlay_state(state: JsonValue) -> Result<(), String> {
        let parsed: OverlayAppState =
            serde_json::from_value(state).map_err(|e| format!("invalid overlay state: {e}"))?;
        OVERLAY_CHANNELS.state_tx.send_if_modified(|current| {
            if *current == parsed {
                false
            } else {
                *current = parsed;
                true
            }
        });
        Ok(())
    }

    /// Subscribes to `oyasumi-core` backend events (`{ name, payload }`) on the NSH engine thread.
    pub fn on_event(#[args(event)] listener: Callback<JsonValue>, cx: CallCx<'_>) -> Stop {
        let active = Rc::new(Cell::new(true));
        let task_active = Rc::clone(&active);
        let mut rx = oyasumi_core::subscribe_events();
        cx.start(async move {
            while task_active.get() {
                match rx.recv().await {
                    Ok(ev) => {
                        if !task_active.get() {
                            break;
                        }
                        listener.post(json!({
                            "name": ev.name,
                            "payload": ev.payload,
                        }));
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                }
            }
        });
        Stop::new(move || {
            active.set(false);
        })
    }
}

/// Registers the `oyasumi-native` exports imported by TSX screens.
#[native_module("oyasumi-native")]
fn native(registry: &mut nsh_core::element::Registry) {
    oyasumi_core::win_dlls::ensure_bundled_dlls_loaded();
    oyasumi_core::install_tls_provider();
    registry.module::<OyasumiNative>();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_info_reports_version() {
        let info = OyasumiNative::runtime_info();
        assert_eq!(info.version, oyasumi_core::APP_VERSION);
        assert_eq!(info.flavour, format!("{:?}", oyasumi_core::BUILD_FLAVOUR));
        assert!(!info.build_id.is_empty());
    }

    #[test]
    fn dispatches_core_commands_and_overlay_state_sync() {
        let rt = &*RUNTIME;
        let tx = OVERLAY_CHANNELS.command_tx.clone();

        let pose = rt
            .block_on(commands::dispatch("sleeping_pose_get", Value::Null, &tx))
            .expect("sleeping_pose_get");
        assert!(pose.is_string());

        let valid = rt
            .block_on(commands::dispatch(
                "osc_valid_addr",
                json!({ "addr": "127.0.0.1:9000" }),
                &tx,
            ))
            .expect("osc_valid_addr");
        assert_eq!(valid, Value::Bool(true));

        let protected = rt
            .block_on(commands::dispatch(
                "protect_secret",
                json!({ "secret": "hello-oyasumi" }),
                &tx,
            ))
            .expect("protect_secret");
        let unprotected = rt
            .block_on(commands::dispatch(
                "unprotect_secret",
                json!({ "secret": protected }),
                &tx,
            ))
            .expect("unprotect_secret");
        assert_eq!(unprotected, json!("hello-oyasumi"));

        let err = rt
            .block_on(commands::dispatch("nonexistent_cmd", Value::Null, &tx))
            .unwrap_err();
        assert!(err.contains("unknown oyasumi-core command"));

        let mut state_rx = OVERLAY_CHANNELS._state_rx.clone();
        let state = serde_json::to_value(OverlayAppState {
            sleep_mode: true,
            locale: "ja".into(),
            ..Default::default()
        })
        .unwrap();
        OyasumiNative::sync_overlay_state(state.clone()).expect("sync overlay state");
        assert!(state_rx.has_changed().unwrap());
        {
            let borrowed = state_rx.borrow_and_update();
            assert!(borrowed.sleep_mode);
            assert_eq!(borrowed.locale, "ja");
        }
        OyasumiNative::sync_overlay_state(state).expect("deduplicated sync overlay state");
        assert!(!state_rx.has_changed().unwrap());
    }

    #[test]
    fn notifications_require_acceptance_by_a_live_overlay() {
        RUNTIME.block_on(async {
            let (tx, mut rx) = command_channel(1);
            let args = json!({ "message": "Sleep mode" });
            for accepted in [None, Some("visible".to_owned())] {
                let request = commands::dispatch("overlay_add_notification", args.clone(), &tx);
                let acknowledge = async {
                    let Some(OverlayCommand::AddNotification { reply, .. }) = rx.recv().await
                    else {
                        panic!("expected a notification");
                    };
                    reply.send(accepted.clone()).unwrap();
                };
                let (response, ()) = tokio::join!(request, acknowledge);
                let expected = accepted.map(|id| json!({ "notificationId": id }));
                assert_eq!(response.unwrap(), expected.unwrap_or(Value::Null));
            }
            drop(rx);
            let result = commands::dispatch("overlay_add_notification", args, &tx).await;
            assert_eq!(result.unwrap(), Value::Null);
        });
    }

    #[test]
    fn overlay_commands_accept_case_variants_and_forward_input_state() {
        use oyasumi_vr_overlay::ControllerRole;

        let rt = &*RUNTIME;
        let (tx, mut rx) = command_channel(16);

        for (raw_role, expected) in [
            ("left", ControllerRole::Left),
            ("right", ControllerRole::Right),
            ("Left", ControllerRole::Left),
            ("Right", ControllerRole::Right),
        ] {
            rt.block_on(commands::dispatch(
                "overlay_toggle_menu",
                json!({ "controllerRole": raw_role }),
                &tx,
            ))
            .expect("overlay_toggle_menu");
            let cmd = rx.try_recv().expect("queued ToggleDashboard");
            assert!(
                matches!(cmd, OverlayCommand::ToggleDashboard { role } if role == expected),
                "unexpected command for {raw_role}: {cmd:?}"
            );
        }

        rt.block_on(commands::dispatch(
            "overlay_set_interact",
            json!({ "leftDown": true, "rightDown": false }),
            &tx,
        ))
        .expect("overlay_set_interact");
        assert!(matches!(
            rx.try_recv().expect("queued SetInteractState"),
            OverlayCommand::SetInteractState {
                left_down: true,
                right_down: false
            }
        ));

        rt.block_on(commands::dispatch(
            "overlay_indicate_presence",
            json!({ "deviceIds": [1, 3] }),
            &tx,
        ))
        .expect("overlay_indicate_presence");
        assert!(matches!(
            rx.try_recv().expect("queued IndicatePresence"),
            OverlayCommand::IndicatePresence { device_ids } if device_ids == vec![1, 3]
        ));
    }
}
