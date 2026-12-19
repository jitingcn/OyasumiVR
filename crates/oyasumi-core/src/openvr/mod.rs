mod brightness_analog;
mod brightness_overlay;
mod chaperone;
mod colortemp_analog;
pub mod commands;
pub mod devices;
pub mod events;
mod framelimiter;
pub mod gesture_detector;
pub mod models;
mod openhouse;
pub mod sleep_detector;
pub mod sleeping_pose;
mod supersampling;

use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, LazyLock, OnceLock};
#[cfg(windows)]
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

use tokio::sync::Mutex;

use models::OpenVRStatus;

#[cfg(windows)]
use log::{error, info, warn};
#[cfg(windows)]
use models::{OpenVRAction, OpenVRActionSet};
#[cfg(windows)]
use raphii_openvr_rs as ovr;
#[cfg(windows)]
use raphii_openvr_rs::input::ActiveActionSet;
#[cfg(windows)]
use std::ffi::c_char;
#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering};

pub const fn steam_app_key() -> &'static str {
    match crate::BUILD_FLAVOUR {
        crate::BuildFlavour::Dev => "steam.overlay.2538150-DEV",
        crate::BuildFlavour::Standalone => "steam.overlay.2538150-STANDALONE",
        crate::BuildFlavour::Steam => "steam.overlay.2538150-STEAM",
    }
}

pub const STEAM_APP_KEY: &str = steam_app_key();

pub type OvrPreShutdownHook =
    Arc<dyn Fn() -> Pin<Box<dyn Future<Output = ()> + Send>> + Send + Sync>;

static OVR_PRE_SHUTDOWN_HOOK: OnceLock<OvrPreShutdownHook> = OnceLock::new();

/// Registers an async callback invoked and awaited before `context.shutdown()` tears down OpenVR.
pub fn set_pre_shutdown_hook(hook: OvrPreShutdownHook) {
    let _ = OVR_PRE_SHUTDOWN_HOOK.set(hook);
}

#[cfg(windows)]
#[derive(Default)]
pub struct OpenVRInputContext {
    pub actions: Vec<OpenVRAction>,
    pub action_sets: Vec<OpenVRActionSet>,
    pub active_sets: Vec<ActiveActionSet>,
}

#[cfg(windows)]
pub static OVR_CONTEXT: LazyLock<Mutex<Option<ovr::Context>>> = LazyLock::new(Default::default);
static OVR_STATUS: LazyLock<Mutex<OpenVRStatus>> =
    LazyLock::new(|| Mutex::new(OpenVRStatus::Inactive));
static OVR_ACTIVE: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));
#[cfg(windows)]
pub static OVR_INPUT_CONTEXT: LazyLock<Mutex<OpenVRInputContext>> = LazyLock::new(Mutex::default);
static OVR_INIT_DELAY_FIX: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));

pub fn current_time_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[cfg(windows)]
pub(crate) fn convert_char_array_to_string(slice: &[c_char]) -> Option<String> {
    let trimmed: Vec<u8> = slice
        .iter()
        .map(|&c| c as u8)
        .take_while(|&x| x != 0)
        .collect();
    String::from_utf8(trimmed).ok()
}

pub async fn init() {
    super::os::process::init_process_monitor();
    *OVR_ACTIVE.lock().await = true;
    tokio::spawn(task());
}

#[cfg(windows)]
pub async fn task() {
    let mut ovr_active = false;
    let mut ovr_next_init = tokio::time::Instant::now();
    let mut logged_missing_dll = false;

    'ovr_loop: loop {
        if ovr_active {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let window_delay = sleeping_pose::on_task_tick().await;
        if *OVR_ACTIVE.lock().await {
            if !ovr_active {
                let retry_delay =
                    ovr_next_init.saturating_duration_since(tokio::time::Instant::now());
                if !retry_delay.is_zero() {
                    tokio::time::sleep(window_delay.min(retry_delay)).await;
                    continue;
                }
                ovr_next_init = tokio::time::Instant::now() + Duration::from_secs(3);
                crate::win_dlls::ensure_bundled_dlls_loaded();
                if !crate::win_dlls::is_openvr_dll_available() {
                    if !logged_missing_dll {
                        warn!("[Core] openvr_api.dll is unavailable; OpenVR integration disabled.");
                        logged_missing_dll = true;
                    }
                    update_status(OpenVRStatus::Inactive).await;
                    continue;
                }
                if !super::os::process::is_process_active("vrmonitor.exe", false).await {
                    update_status(OpenVRStatus::Inactive).await;
                    continue;
                }

                update_status(OpenVRStatus::Initializing).await;
                if *OVR_INIT_DELAY_FIX.lock().await {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                } else {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }

                let ctx = match ovr::Context::init(
                    ovr::raw::EVRApplicationType::VRApplication_Background,
                ) {
                    Ok(ctx) => ctx,
                    Err(e) => {
                        let reason = e.to_string();
                        error!("[Core] Could not initialize OpenVR: {reason}");
                        shutdown_ovr().await;
                        continue;
                    }
                };

                *OVR_CONTEXT.lock().await = Some(ctx.clone());
                if let Err(e) = brightness_overlay::on_ovr_init(&ctx).await {
                    error!("[Core] Could not initialize the brightness overlay: {e}");
                    shutdown_ovr().await;
                    continue;
                }
                info!("[Core] OpenVR Initialized");

                'manifest: {
                    let ctx = OVR_CONTEXT.lock().await;
                    let applications = ctx.as_ref().unwrap().applications();

                    let manifest_path_buf = match std::fs::canonicalize(
                        crate::resolve_resource_path("manifest.vrmanifest"),
                    ) {
                        Ok(path) => path,
                        Err(e) => {
                            error!("[Core] Could not find the VR manifest: {e}");
                            break 'manifest;
                        }
                    };
                    let manifest_path: &std::path::Path = manifest_path_buf.as_ref();

                    let is_installed = match applications.is_application_installed(STEAM_APP_KEY) {
                        Ok(value) => Some(value),
                        Err(e) => {
                            error!(
                                "[Core] Failed to check if VR manifest is registered: {:#?}",
                                e.to_string()
                            );
                            None
                        }
                    };
                    let install_for_flavours =
                        [crate::BuildFlavour::Standalone, crate::BuildFlavour::Dev];
                    let should_install_for_flavour =
                        install_for_flavours.contains(&crate::BUILD_FLAVOUR);

                    if is_installed.is_some_and(|v| v) && !should_install_for_flavour {
                        match applications.remove_application_manifest(manifest_path) {
                            Ok(_) => {
                                info!(
                                    "[Core] Steam app manifest unregistered, as it's not required for this build flavour ({}) ({})",
                                    STEAM_APP_KEY,
                                    manifest_path.display()
                                );
                            }
                            Err(e) => {
                                error!(
                                    "[Core] Failed to unregister VR manifest: {:#?}",
                                    e.to_string()
                                );
                            }
                        }
                    }

                    if is_installed.is_some_and(|v| !v) && should_install_for_flavour {
                        if let Err(e) = applications.add_application_manifest(manifest_path, false)
                        {
                            error!(
                                "[Core] Failed to register VR manifest: {:#?}",
                                e.to_string()
                            );
                        } else {
                            info!("[Core] Steam app manifest registered ({STEAM_APP_KEY})");
                        }
                    }
                }

                if crate::BUILD_FLAVOUR != crate::BuildFlavour::Steam {
                    let ctx = OVR_CONTEXT.lock().await;
                    if let Err(e) = ctx
                        .as_ref()
                        .unwrap()
                        .applications()
                        .identify_application(std::process::id(), STEAM_APP_KEY)
                    {
                        error!("[Core] Could not identify as {STEAM_APP_KEY}: {e}");
                    }
                }
                ovr_active = true;
                update_status(OpenVRStatus::Initialized).await;

                let mut actions = vec![];
                let mut action_sets = vec![];
                let mut active_sets = vec![];
                'input: {
                    let ctx = OVR_CONTEXT.lock().await;
                    let input = ctx.as_ref().unwrap().input();
                    info!("[Core] Registering Action Manifest");
                    let manifest_path_buf = match std::fs::canonicalize(
                        crate::resolve_resource_path("input/action_manifest.json"),
                    ) {
                        Ok(path) => path,
                        Err(e) => {
                            error!("[Core] Could not find the action manifest: {e}");
                            break 'input;
                        }
                    };
                    let manifest_path: &std::path::Path = manifest_path_buf.as_ref();
                    if let Err(e) = input.set_action_manifest(manifest_path) {
                        error!(
                            "[Core] Failed to register action manifest: {:#?}",
                            e.to_string()
                        );
                    } else {
                        for action in [
                            "/actions/main/in/OpenOverlay",
                            "/actions/main/in/MuteMicrophone",
                            "/actions/hidden/in/IndicatePresence",
                            "/actions/hidden/in/OverlayInteract",
                        ] {
                            let handle = match input.get_action_handle(action) {
                                Ok(value) => value,
                                Err(error) => {
                                    error!(
                                        "[Core] Failed get action handle: {:?}",
                                        error.to_string()
                                    );
                                    continue;
                                }
                            };
                            actions.push(OpenVRAction {
                                name: action.to_string(),
                                handle,
                            });
                        }
                        for action_set in ["/actions/main", "/actions/hidden"] {
                            let handle = match input.get_action_set_handle(action_set) {
                                Ok(value) => value,
                                Err(error) => {
                                    error!(
                                        "[Core] Failed get action set handle: {:?}",
                                        error.to_string()
                                    );
                                    continue;
                                }
                            };
                            active_sets.push(ActiveActionSet::new(handle));
                            action_sets.push(OpenVRActionSet {
                                name: action_set.to_string(),
                                handle,
                            });
                        }
                    }
                }
                {
                    let mut input_ctx = OVR_INPUT_CONTEXT.lock().await;
                    input_ctx.actions.clear();
                    input_ctx.actions.extend(actions);
                    input_ctx.action_sets.clear();
                    input_ctx.action_sets.extend(action_sets);
                    input_ctx.active_sets.clear();
                    input_ctx.active_sets.extend(active_sets);
                }
            }

            devices::on_ovr_tick().await;
            loop {
                let event = {
                    let ctx = OVR_CONTEXT.lock().await;
                    let Some(ctx) = ctx.as_ref() else {
                        continue 'ovr_loop;
                    };
                    let system = ctx.system();
                    match system.poll_next_event() {
                        Ok(Some(event)) => event,
                        Ok(None) => break,
                        Err(e) => {
                            error!("[Core] Failed to poll OpenVR events: {e}");
                            break;
                        }
                    }
                };
                if event.is(ovr::raw::EVREventType::VREvent_Quit) {
                    info!("[Core] OpenVR is Quitting. Shutting down OpenVR module");
                    ovr_active = false;
                    update_status(OpenVRStatus::Inactive).await;
                    shutdown_ovr().await;
                    ovr_next_init = tokio::time::Instant::now() + Duration::from_secs(5);
                    continue 'ovr_loop;
                }
                devices::on_ovr_event(event).await;
            }
        } else if ovr_active {
            ovr_active = false;
            info!("[Core] Shutting down OpenVR module");
            update_status(OpenVRStatus::Inactive).await;
            if OVR_CONTEXT.lock().await.is_some() {
                shutdown_ovr().await;
            }
        } else {
            tokio::time::sleep(window_delay).await;
        }
    }
}

#[cfg(not(windows))]
pub async fn task() {
    loop {
        tokio::time::sleep(sleeping_pose::on_task_tick().await).await;
    }
}

/// Clears runtime, overlay, and device state before reconnecting.
#[cfg(windows)]
async fn shutdown_ovr() {
    update_status(OpenVRStatus::Inactive).await;
    if let Some(hook) = OVR_PRE_SHUTDOWN_HOOK.get() {
        let _ = tokio::time::timeout(Duration::from_secs(2), hook()).await;
    }
    let mut context = OVR_CONTEXT.lock().await;
    brightness_overlay::on_ovr_quit().await;
    if let Some(context) = context.as_ref() {
        context.shutdown();
    }
    *context = None;
    drop(context);
    devices::on_ovr_quit().await;
    brightness_analog::on_ovr_quit().await;
}

#[cfg(windows)]
pub fn settings_interface_available(context: &ovr::Context) -> bool {
    static WARNED: AtomicBool = AtomicBool::new(false);
    let available = context.settings_interface_available();
    if available {
        WARNED.store(false, Ordering::Relaxed);
    } else if !WARNED.swap(true, Ordering::Relaxed) {
        warn!("[Core] The OpenVR settings interface is unavailable");
    }
    available
}

#[cfg(windows)]
async fn update_status(new_status: OpenVRStatus) {
    let mut status = OVR_STATUS.lock().await;
    if *status == new_status {
        return;
    }
    *status = new_status;
    events::OvrStatusUpdateEvent(new_status).emit();
}
