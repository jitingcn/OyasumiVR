//! Command dispatcher routing TSX `OyasumiNative.invoke(command, args)` calls to
//! `oyasumi-core` and the in-process `oyasumi-vr-overlay` command channel.

use std::collections::BTreeMap;
use std::time::Duration;

use oyasumi_vr_overlay::{ControllerRole, OverlayCommand};
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use tokio::sync::{mpsc, oneshot};

fn obj(args: &Value) -> &Map<String, Value> {
    static EMPTY: std::sync::LazyLock<Map<String, Value>> = std::sync::LazyLock::new(Map::new);
    args.as_object().unwrap_or(&EMPTY)
}

fn req<T: DeserializeOwned>(args: &Value, keys: &[&str]) -> Result<T, String> {
    let map = obj(args);
    for &key in keys {
        if let Some(val) = map.get(key) {
            return serde_json::from_value(val.clone())
                .map_err(|e| format!("invalid argument '{key}': {e}"));
        }
    }
    Err(format!("missing required argument '{}'", keys[0]))
}

fn opt<T: DeserializeOwned>(args: &Value, keys: &[&str]) -> Result<Option<T>, String> {
    let map = obj(args);
    for &key in keys {
        if let Some(val) = map.get(key) {
            if val.is_null() {
                return Ok(None);
            }
            return serde_json::from_value(val.clone())
                .map(Some)
                .map_err(|e| format!("invalid argument '{key}': {e}"));
        }
    }
    Ok(None)
}

fn ok_json<T: serde::Serialize>(val: T) -> Result<Value, String> {
    serde_json::to_value(val).map_err(|e| format!("serialize result: {e}"))
}

pub(crate) async fn dispatch(
    command: &str,
    args: Value,
    overlay_tx: &mpsc::Sender<OverlayCommand>,
) -> Result<Value, String> {
    use oyasumi_core::*;

    match command {
        // --- OpenVR ---
        "openvr_get_devices" => ok_json(openvr::commands::openvr_get_devices().await),
        "openvr_status" => ok_json(openvr::commands::openvr_status().await),
        "openvr_dashboard_render_mode" => ok_json(openvr::commands::openvr_dashboard_render_mode()),
        "openvr_get_analog_gain" => ok_json(openvr::commands::openvr_get_analog_gain().await?),
        "openvr_set_analog_gain" => {
            let gain: f32 = req(&args, &["analogGain", "analog_gain"])?;
            openvr::commands::openvr_set_analog_gain(gain).await?;
            Ok(Value::Null)
        }
        "openvr_get_supersample_scale" => {
            ok_json(openvr::commands::openvr_get_supersample_scale().await?)
        }
        "openvr_set_supersample_scale" => {
            let scale: Option<f32> = opt(&args, &["supersampleScale", "supersample_scale"])?;
            openvr::commands::openvr_set_supersample_scale(scale).await?;
            Ok(Value::Null)
        }
        "openvr_get_fade_distance" => ok_json(openvr::commands::openvr_get_fade_distance().await?),
        "openvr_set_fade_distance" => {
            let dist: f32 = req(&args, &["fadeDistance", "fade_distance"])?;
            openvr::commands::openvr_set_fade_distance(dist).await?;
            Ok(Value::Null)
        }
        "openvr_set_image_brightness" => {
            let brightness: f64 = req(&args, &["brightness"])?;
            let gamma: Option<f64> = opt(
                &args,
                &[
                    "perceivedBrightnessAdjustmentGamma",
                    "perceived_brightness_adjustment_gamma",
                ],
            )?;
            openvr::commands::openvr_set_image_brightness(brightness, gamma).await?;
            Ok(Value::Null)
        }
        "openvr_launch_binding_configuration" => {
            let show: bool = opt(&args, &["showOnDesktop", "show_on_desktop"])?.unwrap_or(true);
            openvr::commands::openvr_launch_binding_configuration(show).await;
            Ok(Value::Null)
        }
        "openvr_get_binding_origins" => {
            let set_key: String = req(&args, &["actionSetKey", "action_set_key"])?;
            let action_key: String = req(&args, &["actionKey", "action_key"])?;
            ok_json(openvr::commands::openvr_get_binding_origins(set_key, action_key).await?)
        }
        "openvr_is_dashboard_visible" => {
            ok_json(openvr::commands::openvr_is_dashboard_visible().await)
        }
        "openvr_get_application_auto_launch" => {
            ok_json(openvr::commands::openvr_get_application_auto_launch().await?)
        }
        "openvr_set_application_auto_launch" => {
            let enabled: bool = req(&args, &["enabled"])?;
            openvr::commands::openvr_set_application_auto_launch(enabled).await?;
            Ok(Value::Null)
        }
        "openvr_reregister_manifest" => {
            openvr::commands::openvr_reregister_manifest().await?;
            Ok(Value::Null)
        }
        "openvr_set_init_delay_fix" => {
            let enabled: bool = req(&args, &["enabled"])?;
            openvr::commands::openvr_set_init_delay_fix(enabled).await;
            Ok(Value::Null)
        }
        "openvr_set_analog_color_temp" => {
            let temp: Option<u32> = opt(&args, &["temperature"])?;
            ok_json(openvr::commands::openvr_set_analog_color_temp(temp).await?)
        }
        "openvr_set_app_framelimit" => {
            let app_id: u32 = req(&args, &["appId", "app_id"])?;
            let limits = opt(&args, &["limits"])?;
            openvr::commands::openvr_set_app_framelimit(app_id, limits).await?;
            Ok(Value::Null)
        }
        "openvr_get_app_framelimit" => {
            let app_id: u32 = req(&args, &["appId", "app_id"])?;
            ok_json(openvr::commands::openvr_get_app_framelimit(app_id).await?)
        }
        "openvr_power_off_openhouse_device" => {
            let index: u32 = req(&args, &["deviceIndex", "device_index"])?;
            openvr::commands::openvr_power_off_openhouse_device(index).await?;
            Ok(Value::Null)
        }

        // --- Sleeping Pose ---
        "sleeping_pose_get" => ok_json(openvr::sleeping_pose::commands::sleeping_pose_get().await),
        "sleeping_pose_force" => {
            let pose = req(&args, &["pose"])?;
            openvr::sleeping_pose::commands::sleeping_pose_force(pose).await;
            Ok(Value::Null)
        }
        "sleeping_pose_set_debug" => {
            let enabled: bool = req(&args, &["enabled"])?;
            openvr::sleeping_pose::commands::sleeping_pose_set_debug(enabled);
            Ok(Value::Null)
        }
        "sleeping_pose_debug_preview" => {
            let quaternion: [f64; 4] = req(&args, &["quaternion"])?;
            ok_json(openvr::sleeping_pose::commands::sleeping_pose_debug_preview(quaternion).await)
        }

        // --- Hardware (Bigscreen Beyond) ---
        "bigscreen_beyond_is_connected" => {
            ok_json(hardware::beyond::commands::bigscreen_beyond_is_connected().await)
        }
        "bigscreen_beyond_set_brightness" => {
            let brightness: u16 = req(&args, &["brightness"])?;
            hardware::beyond::commands::bigscreen_beyond_set_brightness(brightness).await?;
            Ok(Value::Null)
        }
        "bigscreen_beyond_set_led_color" => {
            let r: u8 = req(&args, &["r"])?;
            let g: u8 = req(&args, &["g"])?;
            let b: u8 = req(&args, &["b"])?;
            hardware::beyond::commands::bigscreen_beyond_set_led_color(r, g, b).await?;
            Ok(Value::Null)
        }
        "bigscreen_beyond_set_fan_speed" => {
            let speed: u8 = req(&args, &["speed"])?;
            hardware::beyond::commands::bigscreen_beyond_set_fan_speed(speed).await?;
            Ok(Value::Null)
        }
        "bigscreen_beyond_get_saved_preferences" => {
            ok_json(hardware::beyond::commands::bigscreen_beyond_get_saved_preferences().await?)
        }

        // --- OS, Audio, Power ---
        "run_command" => {
            let cmd: String = req(&args, &["command"])?;
            let cmd_args: Vec<String> = opt(&args, &["args"])?.unwrap_or_default();
            ok_json(os::commands::run_command(cmd, cmd_args).await?)
        }
        "run_cmd_commands" => {
            let commands: String = req(&args, &["commands"])?;
            os::commands::run_cmd_commands(commands).await?;
            Ok(Value::Null)
        }
        "play_sound" => {
            let name: String = req(&args, &["name"])?;
            let volume: f32 = req(&args, &["volume"])?;
            os::commands::play_sound(name, volume).await?;
            Ok(Value::Null)
        }
        "quit_steamvr" => {
            let kill: bool = opt(&args, &["kill"])?.unwrap_or(false);
            os::commands::quit_steamvr(kill).await;
            Ok(Value::Null)
        }
        "get_windows_power_policies" => ok_json(os::commands::get_windows_power_policies().await),
        "set_windows_power_policy" => {
            let guid: String = req(&args, &["guid"])?;
            os::commands::set_windows_power_policy(guid).await;
            Ok(Value::Null)
        }
        "active_windows_power_policy" => ok_json(os::commands::active_windows_power_policy().await),
        "windows_shutdown" => {
            let message: String = opt(&args, &["message"])?.unwrap_or_default();
            let timeout: u32 = opt(&args, &["timeout"])?.unwrap_or(0);
            let force: bool = opt(&args, &["forceCloseApps", "force_close_apps"])?.unwrap_or(false);
            os::commands::windows_shutdown(message, timeout, force).await?;
            Ok(Value::Null)
        }
        "windows_reboot" => {
            let message: String = opt(&args, &["message"])?.unwrap_or_default();
            let timeout: u32 = opt(&args, &["timeout"])?.unwrap_or(0);
            let force: bool = opt(&args, &["forceCloseApps", "force_close_apps"])?.unwrap_or(false);
            os::commands::windows_reboot(message, timeout, force).await?;
            Ok(Value::Null)
        }
        "windows_sleep" => {
            os::commands::windows_sleep().await?;
            Ok(Value::Null)
        }
        "windows_logout" => {
            os::commands::windows_logout().await?;
            Ok(Value::Null)
        }
        "windows_hibernate" => {
            os::commands::windows_hibernate().await?;
            Ok(Value::Null)
        }
        "windows_is_elevated" => ok_json(os::commands::windows_is_elevated().await),
        "get_audio_devices" => {
            let refresh: bool = opt(&args, &["refresh"])?.unwrap_or(false);
            ok_json(os::commands::get_audio_devices(refresh).await)
        }
        "set_audio_device_volume" => {
            let device_id: String = req(&args, &["deviceId", "device_id"])?;
            let volume: f32 = req(&args, &["volume"])?;
            os::commands::set_audio_device_volume(device_id, volume).await?;
            Ok(Value::Null)
        }
        "set_audio_device_mute" => {
            let device_id: String = req(&args, &["deviceId", "device_id"])?;
            let mute: bool = req(&args, &["mute"])?;
            os::commands::set_audio_device_mute(device_id, mute).await?;
            Ok(Value::Null)
        }
        "set_mic_activity_device_id" => {
            let device_id: Option<String> = opt(&args, &["deviceId", "device_id"])?;
            os::commands::set_mic_activity_device_id(device_id).await;
            Ok(Value::Null)
        }
        "set_mic_level_reporting_enabled" => {
            let enabled: bool = req(&args, &["enabled"])?;
            os::commands::set_mic_level_reporting_enabled(enabled).await;
            Ok(Value::Null)
        }
        "set_hardware_mic_activity_enabled" => {
            let enabled: bool = req(&args, &["enabled"])?;
            os::commands::set_hardware_mic_activity_enabled(enabled).await;
            Ok(Value::Null)
        }
        "set_hardware_mic_activivation_threshold" | "set_hardware_mic_activation_threshold" => {
            let threshold: f32 = req(&args, &["threshold"])?;
            os::commands::set_hardware_mic_activivation_threshold(threshold).await;
            Ok(Value::Null)
        }
        "is_vrchat_active" => ok_json(os::commands::is_vrchat_active().await),
        "is_elevation_security_disabled" => {
            ok_json(os::commands::is_elevation_security_disabled().await)
        }

        // --- OSC ---
        "osc_send_command" => {
            let addr: String = req(&args, &["addr"])?;
            let osc_addr: String = req(&args, &["oscAddr", "osc_addr"])?;
            let types = req(&args, &["types"])?;
            let values: Vec<String> = req(&args, &["values"])?;
            ok_json(osc::commands::osc_send_command(addr, osc_addr, types, values).await?)
        }
        "osc_valid_addr" => {
            let addr: String = req(&args, &["addr"])?;
            ok_json(osc::commands::osc_valid_addr(addr).await)
        }
        "start_osc_server" => ok_json(osc::commands::start_osc_server().await),
        "stop_osc_server" => {
            osc::commands::stop_osc_server().await;
            Ok(Value::Null)
        }
        "get_vrchat_osc_address" => ok_json(osc::commands::get_vrchat_osc_address().await),
        "get_vrchat_oscquery_address" => {
            ok_json(osc::commands::get_vrchat_oscquery_address().await)
        }
        "add_osc_method" => {
            let method = req(&args, &["method"])?;
            osc::commands::add_osc_method(method).await;
            Ok(Value::Null)
        }
        "set_osc_method_value" => {
            let address: String = req(&args, &["address"])?;
            let value: String = req(&args, &["value"])?;
            osc::commands::set_osc_method_value(address, value).await;
            Ok(Value::Null)
        }
        "set_osc_receive_address_whitelist" => {
            let whitelist: Vec<String> = req(&args, &["whitelist"])?;
            osc::commands::set_osc_receive_address_whitelist(whitelist).await;
            Ok(Value::Null)
        }

        // --- Lighthouse BLE ---
        "lighthouse_start_scan" => {
            let duration: u64 = req(&args, &["duration"])?;
            lighthouse::commands::lighthouse_start_scan(duration).await;
            Ok(Value::Null)
        }
        "lighthouse_get_devices" => ok_json(lighthouse::commands::lighthouse_get_devices().await),
        "lighthouse_set_device_power_state" => {
            let device_id: String = req(&args, &["deviceId", "device_id"])?;
            let power_state = req(&args, &["powerState", "power_state"])?;
            let v1_timeout: Option<u16> = opt(&args, &["v1Timeout", "v1_timeout"])?;
            let v1_identifier: Option<u32> = opt(&args, &["v1Identifier", "v1_identifier"])?;
            lighthouse::commands::lighthouse_set_device_power_state(
                device_id,
                power_state,
                v1_timeout,
                v1_identifier,
            )
            .await
            .map_err(|e| format!("{e:?}"))?;
            Ok(Value::Null)
        }
        "lighthouse_get_device_power_state" => {
            let device_id: String = req(&args, &["deviceId", "device_id"])?;
            let state = lighthouse::commands::lighthouse_get_device_power_state(device_id)
                .await
                .map_err(|e| format!("{e:?}"))?;
            ok_json(state)
        }
        "lighthouse_get_status" => ok_json(lighthouse::commands::lighthouse_get_status().await),
        "lighthouse_get_scanning_status" => {
            ok_json(lighthouse::commands::lighthouse_get_scanning_status().await)
        }
        "lighthouse_reset" => {
            lighthouse::commands::lighthouse_reset().await;
            Ok(Value::Null)
        }
        "lighthouse_restart_bluetooth_radio" => {
            lighthouse::commands::lighthouse_restart_bluetooth_radio().await?;
            Ok(Value::Null)
        }
        "lighthouse_set_disabled_devices" => {
            let devices = req(&args, &["devices"])?;
            lighthouse::commands::lighthouse_set_disabled_devices(devices).await;
            Ok(Value::Null)
        }

        // --- Steam & Steam Frame ---
        "steam_active" => ok_json(steam::commands::steam_active().await),
        "steam_achievement_get" => {
            let id: String = req(&args, &["achievementId", "achievement_id"])?;
            ok_json(steam::commands::steam_achievement_get(id).await?)
        }
        "steam_achievement_set" => {
            let id: String = req(&args, &["achievementId", "achievement_id"])?;
            let unlocked: bool = req(&args, &["unlocked"])?;
            steam::commands::steam_achievement_set(id, unlocked).await?;
            Ok(Value::Null)
        }
        "steam_frame_get_supported_models" => {
            ok_json(steam_frame::commands::steam_frame_get_supported_models())
        }
        "steam_frame_discover_headsets" => {
            ok_json(steam_frame::commands::steam_frame_discover_headsets().await)
        }
        "steam_frame_get_ssh_user" => {
            let address: String = req(&args, &["address"])?;
            ok_json(steam_frame::commands::steam_frame_get_ssh_user(address).await)
        }
        "steam_frame_create_pairing_keys" => {
            ok_json(steam_frame::commands::steam_frame_create_pairing_keys().await?)
        }
        "steam_frame_request_approval" => {
            let address: String = req(&args, &["address"])?;
            let public_key: String = req(&args, &["publicKey", "public_key"])?;
            ok_json(steam_frame::commands::steam_frame_request_approval(address, public_key).await)
        }
        "steam_frame_check_ssh_access" => {
            let access = req(&args, &["access"])?;
            ok_json(steam_frame::commands::steam_frame_check_ssh_access(access).await)
        }
        "steam_frame_set_up_helper" => {
            let request = req(&args, &["request"])?;
            ok_json(steam_frame::commands::steam_frame_set_up_helper(request).await)
        }
        "steam_frame_remove_access" => {
            let request = req(&args, &["request"])?;
            ok_json(steam_frame::commands::steam_frame_remove_access(request).await)
        }
        "steam_frame_sync_connections" => {
            let pairings = req(&args, &["pairings"])?;
            steam_frame::commands::steam_frame_sync_connections(pairings).await;
            Ok(Value::Null)
        }
        "steam_frame_get_connection_states" => {
            ok_json(steam_frame::commands::steam_frame_get_connection_states().await)
        }
        "steam_frame_update_helper" => {
            let pairing_id: String = req(&args, &["pairingId", "pairing_id"])?;
            ok_json(steam_frame::commands::steam_frame_update_helper(pairing_id).await)
        }
        "steam_frame_count_other_pcs" => {
            let access = req(&args, &["access"])?;
            let pc_id: String = req(&args, &["pcId", "pc_id"])?;
            ok_json(steam_frame::commands::steam_frame_count_other_pcs(access, pc_id).await)
        }
        "steam_frame_set_brightness" => {
            let pairing_id: String = req(&args, &["pairingId", "pairing_id"])?;
            let percentage: f64 = req(&args, &["percentage"])?;
            let res = steam_frame::commands::steam_frame_set_brightness(pairing_id, percentage)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            ok_json(res)
        }
        "steam_frame_set_cct" => {
            let pairing_id: String = req(&args, &["pairingId", "pairing_id"])?;
            let kelvin: u32 = req(&args, &["kelvin"])?;
            let res = steam_frame::commands::steam_frame_set_cct(pairing_id, kelvin)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            ok_json(res)
        }
        "steam_frame_disconnect_controller" => {
            let pairing_id: String = req(&args, &["pairingId", "pairing_id"])?;
            let serial: String = req(&args, &["serial"])?;
            steam_frame::commands::steam_frame_disconnect_controller(pairing_id, serial)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            Ok(Value::Null)
        }
        "steam_frame_fade" => {
            let pairing_id: String = req(&args, &["pairingId", "pairing_id"])?;
            let request = req(&args, &["request"])?;
            steam_frame::commands::steam_frame_fade(pairing_id, request)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            Ok(Value::Null)
        }
        "steam_frame_cancel_fade" => {
            let pairing_id: String = req(&args, &["pairingId", "pairing_id"])?;
            let operation: String = req(&args, &["operation"])?;
            steam_frame::commands::steam_frame_cancel_fade(pairing_id, operation).await;
            Ok(Value::Null)
        }

        // --- Elevated Sidecar, NVML, Afterburner ---
        "elevated_sidecar_started" => {
            ok_json(elevated_sidecar::commands::elevated_sidecar_started().await)
        }
        "elevated_sidecar_release" => {
            ok_json(elevated_sidecar::commands::elevated_sidecar_release().await)
        }
        "elevated_features_enable" => {
            ok_json(elevated_sidecar::commands::elevated_features_enable().await)
        }
        "elevated_features_disable" => {
            ok_json(elevated_sidecar::commands::elevated_features_disable().await)
        }
        "elevated_sidecar_get_grpc_web_port" => {
            ok_json(elevated_sidecar::commands::elevated_sidecar_get_grpc_web_port().await)
        }
        "elevated_sidecar_get_grpc_port" => {
            ok_json(elevated_sidecar::commands::elevated_sidecar_get_grpc_port().await)
        }
        "nvml_status" => ok_json(elevated_sidecar::nvml::nvml_status().await),
        "nvml_get_devices" => {
            let devices = elevated_sidecar::nvml::nvml_get_devices()
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            ok_json(devices)
        }
        "nvml_set_power_management_limit" => {
            let uuid: String = req(&args, &["uuid"])?;
            let power_limit: u32 = req(&args, &["powerLimit", "power_limit"])?;
            elevated_sidecar::nvml::nvml_set_power_management_limit(uuid, power_limit)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            Ok(Value::Null)
        }
        "nvml_set_gpu_locked_clocks" => {
            let uuid: String = req(&args, &["uuid"])?;
            let min_clock_mhz: u32 = req(&args, &["minClockMhz", "min_clock_mhz"])?;
            let max_clock_mhz: u32 = req(&args, &["maxClockMhz", "max_clock_mhz"])?;
            elevated_sidecar::nvml::nvml_set_gpu_locked_clocks(uuid, min_clock_mhz, max_clock_mhz)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            Ok(Value::Null)
        }
        "nvml_reset_gpu_locked_clocks" => {
            let uuid: String = req(&args, &["uuid"])?;
            elevated_sidecar::nvml::nvml_reset_gpu_locked_clocks(uuid)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            Ok(Value::Null)
        }
        "msi_afterburner_set_profile" => {
            let executable_path: String = req(&args, &["executablePath", "executable_path"])?;
            let profile: u32 = req(&args, &["profile"])?;
            let ok = elevated_sidecar::afterburner::msi_afterburner_set_profile(
                executable_path,
                profile,
            )
            .await
            .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            ok_json(ok)
        }
        "rtss_status" => {
            let install_path =
                opt::<String>(&args, &["installPath", "install_path"])?.unwrap_or_default();
            ok_json(elevated_sidecar::rtss::rtss_get_status(install_path).await)
        }
        "rtss_start" => {
            let install_path =
                opt::<String>(&args, &["installPath", "install_path"])?.unwrap_or_default();
            ok_json(elevated_sidecar::rtss::rtss_start(install_path).await)
        }
        "rtss_get_frame_limit" => {
            let install_path =
                opt::<String>(&args, &["installPath", "install_path"])?.unwrap_or_default();
            let profile: String = req(&args, &["profile"])?;
            let limit = elevated_sidecar::rtss::rtss_get_frame_limit(install_path, profile)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            ok_json(limit)
        }
        "rtss_set_frame_limit" => {
            let install_path =
                opt::<String>(&args, &["installPath", "install_path"])?.unwrap_or_default();
            let profile: String = req(&args, &["profile"])?;
            let framerate_limit: u32 = req(&args, &["framerateLimit", "framerate_limit"])?;
            elevated_sidecar::rtss::rtss_set_frame_limit(install_path, profile, framerate_limit)
                .await
                .map_err(|e| serde_json::to_string(&e).unwrap_or_else(|_| format!("{e:?}")))?;
            Ok(Value::Null)
        }

        // --- Store Safety & Persistence ---
        "read_store_json" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            Ok(store_safety::commands::read_store_json(store_name)
                .await?
                .unwrap_or(Value::Null))
        }
        "write_store_json" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let snapshot = opt(&args, &["snapshot"])?.unwrap_or(false);
            let mut args = args;
            let value = args
                .get_mut("value")
                .ok_or("missing required argument 'value'")?
                .take();
            store_safety::commands::write_store_json(store_name, value, snapshot).await?;
            Ok(Value::Null)
        }
        "store_safety_clear_history" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let keys: Vec<String> = opt(&args, &["keys"])?.unwrap_or_default();
            store_safety::commands::store_safety_clear_history(store_name, keys).await?;
            Ok(Value::Null)
        }
        "store_safety_save_snapshot" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let contents: String = req(&args, &["contents"])?;
            store_safety::commands::store_safety_save_snapshot(store_name, contents).await?;
            Ok(Value::Null)
        }
        "store_safety_read_snapshot" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            ok_json(store_safety::commands::store_safety_read_snapshot(store_name).await?)
        }
        "store_safety_restore_snapshot" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let store_file_name: String = req(&args, &["storeFileName", "store_file_name"])?;
            ok_json(
                store_safety::commands::store_safety_restore_snapshot(store_name, store_file_name)
                    .await?,
            )
        }
        "store_safety_create_checkpoint" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let contents: String = req(&args, &["contents"])?;
            let reason: String = req(&args, &["reason"])?;
            let app_version: String =
                opt(&args, &["appVersion", "app_version"])?.unwrap_or_else(|| APP_VERSION.into());
            let schema_versions: BTreeMap<String, u32> =
                opt(&args, &["schemaVersions", "schema_versions"])?.unwrap_or_default();
            ok_json(
                store_safety::commands::store_safety_create_checkpoint(
                    store_name,
                    contents,
                    reason,
                    app_version,
                    schema_versions,
                )
                .await?,
            )
        }
        "store_safety_list_checkpoints" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            ok_json(store_safety::commands::store_safety_list_checkpoints(store_name).await?)
        }
        "store_safety_read_checkpoint" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let checkpoint_id: String = req(&args, &["checkpointId", "checkpoint_id"])?;
            ok_json(
                store_safety::commands::store_safety_read_checkpoint(store_name, checkpoint_id)
                    .await?,
            )
        }
        "store_safety_quarantine_store" => {
            let store_name: String = req(&args, &["storeName", "store_name"])?;
            let store_file_name: String = req(&args, &["storeFileName", "store_file_name"])?;
            ok_json(
                store_safety::commands::store_safety_quarantine_store(store_name, store_file_name)
                    .await?,
            )
        }
        "store_safety_replace_store" => {
            let store_file_name: String = req(&args, &["storeFileName", "store_file_name"])?;
            let contents: String = req(&args, &["contents"])?;
            store_safety::commands::store_safety_replace_store(store_file_name, contents).await?;
            Ok(Value::Null)
        }

        // --- HTTP, Image Cache, Logs, Integrations, Utilities ---
        "http_request" => {
            let request: http_client::HttpRequest = serde_json::from_value(args)
                .map_err(|e| format!("invalid http_request args: {e}"))?;
            ok_json(http_client::http_request(request).await?)
        }
        "get_http_server_port" => ok_json(http::commands::get_http_server_port().await),
        "clean_image_cache" => {
            let only_expired: bool = opt(&args, &["onlyExpired", "only_expired"])?.unwrap_or(true);
            image_cache::commands::clean_image_cache(only_expired).await?;
            Ok(Value::Null)
        }
        "get_core_grpc_port" => ok_json(grpc::commands::get_core_grpc_port().await),
        "get_core_grpc_web_port" => ok_json(grpc::commands::get_core_grpc_web_port().await),
        "init_vrc_log_watcher" => {
            vrc_log_parser::commands::init_vrc_log_watcher().await;
            Ok(Value::Null)
        }
        "stop_vrc_log_watcher" => {
            vrc_log_parser::commands::stop_vrc_log_watcher().await;
            Ok(Value::Null)
        }
        "discord_update_activity" => {
            let details: String = req(&args, &["details"])?;
            let state: String = req(&args, &["state"])?;
            let asset: String = req(&args, &["asset"])?;
            let asset_label: Option<String> = opt(&args, &["assetLabel", "asset_label"])?;
            ok_json(
                discord::commands::discord_update_activity(details, state, asset, asset_label)
                    .await,
            )
        }
        "discord_clear_activity" => ok_json(discord::commands::discord_clear_activity().await),
        "vrcx_log" => {
            let msg: String = req(&args, &["msg"])?;
            ok_json(vrcx::commands::vrcx_log(msg).await)
        }
        "xsoverlay_send_message" => {
            let message: Vec<u8> = req(&args, &["message"])?;
            notifications::xsoverlay_send_message(message).await;
            Ok(Value::Null)
        }
        "clear_log_files" => {
            log_utils::clear_log_files().await?;
            Ok(Value::Null)
        }
        "debug_report_create" => {
            let ui_state: Value = req(&args, &["uiState", "ui_state"])?;
            let include_steamvr: bool =
                opt(&args, &["includeSteamvrLogs", "include_steamvr_logs"])?.unwrap_or(false);
            let include_vrchat: bool =
                opt(&args, &["includeVrchatLogs", "include_vrchat_logs"])?.unwrap_or(false);
            ok_json(
                debug_report::commands::debug_report_create(
                    ui_state,
                    include_steamvr,
                    include_vrchat,
                )
                .await?,
            )
        }
        "debug_report_upload" => ok_json(debug_report::commands::debug_report_upload().await?),
        "debug_report_save" => {
            let path: String = req(&args, &["path"])?;
            debug_report::commands::debug_report_save(path).await?;
            Ok(Value::Null)
        }
        "debug_report_discard" => {
            debug_report::commands::debug_report_discard().await;
            Ok(Value::Null)
        }
        "cn_compliance_mode" => ok_json(cn_compliance::cn_compliance_mode().await),
        "get_sunrise_sunset_time" => ok_json(time_utils::get_sunrise_sunset_time().await?),
        "protect_secret" => {
            let secret: String = req(&args, &["secret"])?;
            ok_json(secrets::protect_secret(secret)?)
        }
        "unprotect_secret" => {
            let secret: String = req(&args, &["secret"])?;
            ok_json(secrets::unprotect_secret(secret)?)
        }
        "set_telemetry_enabled" => {
            let enable: bool = req(&args, &["enable"])?;
            telemetry::commands::set_telemetry_enabled(enable).await;
            Ok(Value::Null)
        }
        "track_event" => {
            let name: String = req(&args, &["name"])?;
            let props: Option<Map<String, Value>> = opt(&args, &["props"])?;
            telemetry::commands::track_event(name, props).await?;
            Ok(Value::Null)
        }

        // --- In-process VR Overlays (replacing overlay-sidecar gRPC) ---
        "overlay_open_menu" => {
            let role: ControllerRole = opt(&args, &["controllerRole", "controller_role", "role"])?
                .unwrap_or(ControllerRole::Right);
            overlay_tx
                .send(OverlayCommand::OpenDashboard { role })
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_close_menu" => {
            overlay_tx
                .send(OverlayCommand::CloseDashboard)
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_toggle_menu" => {
            let role: ControllerRole = opt(&args, &["controllerRole", "controller_role", "role"])?
                .unwrap_or(ControllerRole::Right);
            overlay_tx
                .send(OverlayCommand::ToggleDashboard { role })
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_add_notification" => {
            let message: String = req(&args, &["message"])?;
            let duration_ms: Option<u64> = opt(&args, &["duration"])?;
            let immediate: bool = opt(&args, &["immediate"])?.unwrap_or(false);
            let duration = duration_ms.map(Duration::from_millis);
            let (reply_tx, reply_rx) = oneshot::channel();
            let request = OverlayCommand::AddNotification {
                id: None,
                message,
                duration,
                immediate,
                reply: reply_tx,
            };
            if overlay_tx.try_send(request).is_err() {
                return Ok(Value::Null);
            }
            match tokio::time::timeout(Duration::from_secs(2), reply_rx).await {
                Ok(Ok(Some(id))) => Ok(json!({ "notificationId": id })),
                _ => Ok(Value::Null),
            }
        }
        "overlay_clear_notification" => {
            let id: String = req(&args, &["notificationId", "notification_id", "id"])?;
            overlay_tx
                .send(OverlayCommand::ClearNotification { id })
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_set_mic_active" => {
            let active: bool = req(&args, &["active"])?;
            overlay_tx
                .send(OverlayCommand::SetMicrophoneActive(active))
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_show_splash" => {
            overlay_tx
                .send(OverlayCommand::ShowSplash)
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_set_enabled" => {
            let enabled: bool = req(&args, &["enabled"])?;
            overlay_tx
                .send(OverlayCommand::SetEnabled(enabled))
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_show_tooltip" => {
            let text: Option<String> = opt(&args, &["text"])?;
            overlay_tx
                .send(OverlayCommand::ShowTooltip { text })
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_set_interact" => {
            let left_down: bool = opt(&args, &["leftDown", "left_down"])?.unwrap_or(false);
            let right_down: bool = opt(&args, &["rightDown", "right_down"])?.unwrap_or(false);
            overlay_tx
                .send(OverlayCommand::SetInteractState {
                    left_down,
                    right_down,
                })
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }
        "overlay_indicate_presence" => {
            let device_ids: Vec<u32> =
                opt(&args, &["deviceIds", "device_ids"])?.unwrap_or_default();
            overlay_tx
                .send(OverlayCommand::IndicatePresence { device_ids })
                .await
                .map_err(|e| format!("VR overlay channel closed: {e}"))?;
            Ok(Value::Null)
        }

        other => Err(format!("unknown oyasumi-core command '{other}'")),
    }
}
