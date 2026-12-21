#[cfg(windows)]
use std::fmt::Display;

#[cfg(windows)]
use log::error;
#[cfg(windows)]
use raphii_openvr_rs as ovr;
#[cfg(windows)]
use raphii_openvr_rs::input::{InputString, InputValueHandle};

use super::models::{BindingOriginData, OVRDevice, OVRFrameLimits, OpenVRStatus};
#[cfg(windows)]
use super::{OVR_CONTEXT, STEAM_APP_KEY};

#[cfg(windows)]
fn collect_localized_names<I, E>(results: I, label: &str) -> Vec<String>
where
    I: IntoIterator<Item = Result<String, E>>,
    E: Display,
{
    results
        .into_iter()
        .map(|result| match result {
            Ok(name) => name,
            Err(e) => {
                error!("[Core] Failed to get origin localized {label}: {e}");
                String::new()
            }
        })
        .collect()
}

#[cfg(windows)]
fn assemble_binding_origins(
    origin_count: usize,
    localized_controller_types: &[String],
    localized_hands: &[String],
    localized_input_sources: &[String],
    binding_infos: &[ovr::raw::InputBindingInfo_t],
) -> Option<Vec<BindingOriginData>> {
    (0..origin_count)
        .map(|i| {
            let binding_info = binding_infos.get(i)?;
            let device_path_name =
                super::convert_char_array_to_string(&binding_info.rchDevicePathName)?;
            let input_path_name =
                super::convert_char_array_to_string(&binding_info.rchInputPathName)?;
            let localized_controller_type = localized_controller_types.get(i)?;
            let localized_hand = localized_hands.get(i)?;
            let localized_input_source = localized_input_sources.get(i)?;
            Some(BindingOriginData {
                localized_controller_type: if localized_controller_type.is_empty() {
                    device_path_name.clone()
                } else {
                    localized_controller_type.clone()
                },
                localized_hand: if localized_hand.is_empty() {
                    device_path_name.clone()
                } else {
                    localized_hand.clone()
                },
                localized_input_source: if localized_input_source.is_empty() {
                    input_path_name.clone()
                } else {
                    localized_input_source.clone()
                },
                device_path_name,
                input_path_name,
                mode_name: super::convert_char_array_to_string(&binding_info.rchModeName)?,
                slot_name: super::convert_char_array_to_string(&binding_info.rchSlotName)?,
                input_source_type: super::convert_char_array_to_string(
                    &binding_info.rchInputSourceType,
                )?,
            })
        })
        .collect()
}

pub async fn openvr_set_app_framelimit(
    app_id: u32,
    limits: Option<OVRFrameLimits>,
) -> Result<(), String> {
    super::framelimiter::set_app_framelimits(app_id, limits).await
}

pub async fn openvr_get_app_framelimit(app_id: u32) -> Result<Option<OVRFrameLimits>, String> {
    super::framelimiter::get_app_framelimits(app_id).await
}

pub async fn openvr_set_init_delay_fix(enabled: bool) {
    *super::OVR_INIT_DELAY_FIX.lock().await = enabled;
}

pub async fn openvr_get_devices() -> Vec<OVRDevice> {
    super::devices::get_devices().await
}

/// Legacy WebView2 dashboard capture was replaced by in-process `oyasumi-vr-overlay`.
pub fn openvr_dashboard_render_mode() -> &'static str {
    "notRendering"
}

pub async fn openvr_status() -> OpenVRStatus {
    *super::OVR_STATUS.lock().await
}

pub async fn openvr_set_analog_gain(analog_gain: f32) -> Result<(), String> {
    super::brightness_analog::set_analog_gain(analog_gain).await
}

pub async fn openvr_get_analog_gain() -> Result<f32, String> {
    super::brightness_analog::get_analog_gain().await
}

pub async fn openvr_set_supersample_scale(supersample_scale: Option<f32>) -> Result<(), String> {
    super::supersampling::set_supersample_scale(supersample_scale).await
}

pub async fn openvr_get_supersample_scale() -> Result<Option<f32>, String> {
    super::supersampling::get_supersample_scale().await
}

pub async fn openvr_set_fade_distance(fade_distance: f32) -> Result<(), String> {
    super::chaperone::set_fade_distance(fade_distance).await
}

pub async fn openvr_get_fade_distance() -> Result<f32, String> {
    super::chaperone::get_fade_distance().await
}

pub async fn openvr_set_analog_color_temp(
    temperature: Option<u32>,
) -> Result<(f64, f64, f64), String> {
    super::colortemp_analog::set_color_temp(temperature).await
}

pub async fn openvr_set_image_brightness(
    brightness: f64,
    perceived_brightness_adjustment_gamma: Option<f64>,
) -> Result<(), String> {
    super::brightness_overlay::set_brightness(brightness, perceived_brightness_adjustment_gamma)
        .await
}

#[cfg(windows)]
pub async fn openvr_launch_binding_configuration(show_on_desktop: bool) {
    let context = OVR_CONTEXT.lock().await;
    let Some(context) = context.as_ref() else {
        return;
    };
    let input = context.input();
    let input_handle = match input.get_input_source_handle("/user/hand/right") {
        Ok(handle) => handle,
        Err(e) => {
            error!("[Core] Failed to get input source handle: {e}");
            return;
        }
    };
    if let Err(e) = input.open_binding_ui(None, None, input_handle, show_on_desktop) {
        error!("[Core] Failed to open SteamVR binding UI: {e}");
    }
}

#[cfg(not(windows))]
pub async fn openvr_launch_binding_configuration(_show_on_desktop: bool) {}

#[cfg(windows)]
pub async fn openvr_is_dashboard_visible() -> bool {
    let context = OVR_CONTEXT.lock().await;
    let Some(context) = context.as_ref() else {
        return false;
    };
    context.overlays().is_dashboard_visible().unwrap_or(false)
}

#[cfg(not(windows))]
pub async fn openvr_is_dashboard_visible() -> bool {
    false
}

#[cfg(windows)]
pub async fn openvr_get_application_auto_launch() -> Result<bool, String> {
    let context = OVR_CONTEXT.lock().await;
    let Some(context) = context.as_ref() else {
        return Err(String::from("OPENVR_NOT_INITIALIZED"));
    };
    context
        .applications()
        .get_application_auto_launch(STEAM_APP_KEY)
        .map_err(|e| {
            error!("[Core] Failed to read application auto-launch: {e}");
            String::from("AUTO_LAUNCH_READ_FAILED")
        })
}

#[cfg(not(windows))]
pub async fn openvr_get_application_auto_launch() -> Result<bool, String> {
    Err("windows-only".to_string())
}

#[cfg(windows)]
pub async fn openvr_set_application_auto_launch(enabled: bool) -> Result<(), String> {
    let context = OVR_CONTEXT.lock().await;
    let Some(context) = context.as_ref() else {
        return Err(String::from("OPENVR_NOT_INITIALIZED"));
    };
    context
        .applications()
        .set_application_auto_launch(STEAM_APP_KEY, enabled)
        .map_err(|e| {
            error!("[Core] Failed to set application auto-launch: {e}");
            String::from("AUTO_LAUNCH_WRITE_FAILED")
        })
}

#[cfg(not(windows))]
pub async fn openvr_set_application_auto_launch(_enabled: bool) -> Result<(), String> {
    Err("windows-only".to_string())
}

#[cfg(windows)]
pub async fn openvr_reregister_manifest() -> Result<(), String> {
    let ctx = OVR_CONTEXT.lock().await;
    let ctx = ctx.as_ref().ok_or("OPENVR_NOT_INITIALIZED")?;
    let applications = ctx.applications();
    let manifest_path_buf =
        std::fs::canonicalize(crate::resolve_resource_path("manifest.vrmanifest"))
            .map_err(|e| format!("MANIFEST_NOT_FOUND: {e}"))?;
    let manifest_path: &std::path::Path = manifest_path_buf.as_ref();
    match applications.is_application_installed(STEAM_APP_KEY) {
        Ok(value) => {
            if !value {
                Err(String::from("MANIFEST_NOT_REGISTERED"))
            } else {
                match applications.remove_application_manifest(manifest_path) {
                    Ok(_) => {
                        let install_for_flavours =
                            [crate::BuildFlavour::Standalone, crate::BuildFlavour::Dev];
                        let should_install_for_flavour =
                            install_for_flavours.contains(&crate::BUILD_FLAVOUR);
                        if should_install_for_flavour {
                            match applications.add_application_manifest(manifest_path, false) {
                                Ok(_) => Ok(()),
                                Err(e) => {
                                    error!("[Core] Failed to add VR manifest: {e}");
                                    Err(String::from("MANIFEST_ADD_FAILED"))
                                }
                            }
                        } else {
                            Err(String::from("FLAVOUR_NOT_ELIGIBLE"))
                        }
                    }
                    Err(e) => {
                        error!("[Core] Failed to remove VR manifest: {e}");
                        Err(String::from("MANIFEST_REMOVE_FAILED"))
                    }
                }
            }
        }
        Err(e) => {
            error!(
                "[Core] Failed to check if VR manifest is registered: {:#?}",
                e.to_string()
            );
            Err(String::from("MANIFEST_CHECK_FAILED"))
        }
    }
}

#[cfg(not(windows))]
pub async fn openvr_reregister_manifest() -> Result<(), String> {
    Err("windows-only".to_string())
}

#[cfg(windows)]
pub async fn openvr_get_binding_origins(
    action_set_key: String,
    action_key: String,
) -> Result<Vec<BindingOriginData>, String> {
    let mut input_ctx = super::OVR_INPUT_CONTEXT.lock().await;
    let Some(action_set) = input_ctx
        .action_sets
        .iter()
        .find(|a| a.name == action_set_key)
        .map(|a| a.handle)
    else {
        return Err(String::from("ACTION_SET_NOT_FOUND"));
    };
    let Some(action) = input_ctx
        .actions
        .iter()
        .find(|a| a.name == action_key)
        .map(|a| a.handle)
    else {
        return Err(String::from("ACTION_NOT_FOUND"));
    };
    let context = OVR_CONTEXT.lock().await;
    let Some(context) = context.as_ref() else {
        return Err(String::from("OPENVR_NOT_INITIALIZED"));
    };
    let input = context.input();
    if let Err(e) = input.update_actions(input_ctx.active_sets.as_mut_slice()) {
        error!("[Core] Failed to update actions: {e}");
        return Err(String::from("UPDATE_ACTIONS_FAILED"));
    }
    let origins: Vec<u64> = match input.get_action_origins(action_set, action) {
        Ok(origins) => origins
            .iter()
            .filter(|origin| **origin > 0)
            .copied()
            .collect(),
        Err(e) => {
            error!("[Core] Failed to get action origins: {e}");
            return Err(String::from("GET_ACTION_ORIGINS_FAILED"));
        }
    };
    let localized_controller_types = collect_localized_names(
        origins.iter().map(|origin| {
            input.get_origin_localized_name(
                InputValueHandle(*origin),
                &[InputString::ControllerType],
            )
        }),
        "controller type",
    );
    let localized_hands = collect_localized_names(
        origins.iter().map(|origin| {
            input.get_origin_localized_name(InputValueHandle(*origin), &[InputString::Hand])
        }),
        "hand",
    );
    let localized_input_sources = collect_localized_names(
        origins.iter().map(|origin| {
            input.get_origin_localized_name(InputValueHandle(*origin), &[InputString::InputSource])
        }),
        "input source",
    );
    let binding_infos: Vec<ovr::raw::InputBindingInfo_t> =
        match input.get_action_binding_info(action) {
            Ok(result) => result,
            Err(e) => {
                error!("[Core] Failed to get action binding info: {e}");
                return Err(String::from("GET_ACTION_BINDING_INFO_FAILED"));
            }
        };
    match assemble_binding_origins(
        origins.len(),
        &localized_controller_types,
        &localized_hands,
        &localized_input_sources,
        &binding_infos,
    ) {
        Some(data) => Ok(data),
        None => {
            error!("[Core] OpenVR returned incomplete binding origin data");
            Err(String::from("INCOMPLETE_BINDING_DATA"))
        }
    }
}

#[cfg(not(windows))]
pub async fn openvr_get_binding_origins(
    _action_set_key: String,
    _action_key: String,
) -> Result<Vec<BindingOriginData>, String> {
    Err("windows-only".to_string())
}

/// Powers off a tracked device through openhouse's `"poweroff"` OpenVR driver debug request.
pub async fn openvr_power_off_openhouse_device(device_index: u32) -> Result<(), String> {
    super::openhouse::power_off_device(device_index).await
}

#[cfg(all(test, windows))]
mod tests {
    use std::ffi::c_char;

    use super::{assemble_binding_origins, collect_localized_names, ovr};

    fn char_array<const N: usize>(value: &str) -> [c_char; N] {
        let mut result = [0; N];
        for (target, source) in result.iter_mut().zip(value.bytes()) {
            *target = source as c_char;
        }
        result
    }

    fn binding_info(device_path_name: &str) -> ovr::raw::InputBindingInfo_t {
        ovr::raw::InputBindingInfo_t {
            rchDevicePathName: char_array(device_path_name),
            rchInputPathName: char_array("/input/a"),
            rchModeName: char_array("button"),
            rchSlotName: char_array("click"),
            rchInputSourceType: char_array("button"),
        }
    }

    #[test]
    fn localized_name_errors_keep_origin_alignment() {
        let controller_types = collect_localized_names(
            [Ok("controller one".to_string()), Err("lookup failed")],
            "controller type",
        );
        let data = assemble_binding_origins(
            2,
            &controller_types,
            &["left".to_string(), "right".to_string()],
            &["a".to_string(), "b".to_string()],
            &[
                binding_info("/user/hand/left"),
                binding_info("/user/hand/right"),
            ],
        )
        .unwrap();

        assert_eq!(data.len(), 2);
        assert_eq!(data[0].localized_controller_type, "controller one");
        assert_eq!(data[0].device_path_name, "/user/hand/left");
        assert_eq!(data[1].localized_controller_type, "/user/hand/right");
        assert_eq!(data[1].localized_hand, "right");
        assert_eq!(data[1].localized_input_source, "b");
        assert_eq!(data[1].device_path_name, "/user/hand/right");
    }
}
