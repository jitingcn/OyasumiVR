use super::models::OVRFrameLimits;

#[cfg(windows)]
mod platform {
    use std::ffi::CStr;

    use super::super::{OVR_CONTEXT, settings_interface_available};
    use super::OVRFrameLimits;

    pub async fn set_app_framelimits(
        app_id: u32,
        limits: Option<OVRFrameLimits>,
    ) -> Result<(), String> {
        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        };
        if !settings_interface_available(context) {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        }
        let settings = &context.settings();

        let section_string = format!("steam.app.{app_id}\0");
        let pch_section = CStr::from_bytes_with_nul(section_string.as_bytes()).unwrap();
        let pch_settings_key_additional_frames_to_predict = c"additionalFramesToPredict";
        let pch_settings_key_frames_to_throttle = c"framesToThrottle";

        if let Some(limits) = limits {
            settings
                .set_int32(
                    pch_section,
                    pch_settings_key_additional_frames_to_predict,
                    limits.additional_frames_to_predict as i32,
                )
                .map_err(|e| format!("{e:?}"))?;
            settings
                .set_int32(
                    pch_section,
                    pch_settings_key_frames_to_throttle,
                    limits.frames_to_throttle as i32,
                )
                .map_err(|e| format!("{e:?}"))?;
        } else {
            settings
                .remove_key_in_section(pch_section, pch_settings_key_additional_frames_to_predict)
                .map_err(|e| format!("{e:?}"))?;
            settings
                .remove_key_in_section(pch_section, pch_settings_key_frames_to_throttle)
                .map_err(|e| format!("{e:?}"))?;
        }

        Ok(())
    }

    pub async fn get_app_framelimits(app_id: u32) -> Result<Option<OVRFrameLimits>, String> {
        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        };
        if !settings_interface_available(context) {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        }
        let settings = &context.settings();

        let section_string = format!("steam.app.{app_id}\0");
        let pch_section = CStr::from_bytes_with_nul(section_string.as_bytes()).unwrap();
        let pch_settings_key_additional_frames_to_predict = c"additionalFramesToPredict";
        let pch_settings_key_frames_to_throttle = c"framesToThrottle";

        let additional_frames_to_predict =
            settings.get_int32(pch_section, pch_settings_key_additional_frames_to_predict);
        let frames_to_throttle =
            settings.get_int32(pch_section, pch_settings_key_frames_to_throttle);

        match (additional_frames_to_predict, frames_to_throttle) {
            (Ok(additional_frames_to_predict), Ok(frames_to_throttle)) => {
                Ok(Some(OVRFrameLimits {
                    additional_frames_to_predict: additional_frames_to_predict as u8,
                    frames_to_throttle: frames_to_throttle as u8,
                }))
            }
            _ => Ok(None),
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::OVRFrameLimits;

    pub async fn set_app_framelimits(
        _app_id: u32,
        _limits: Option<OVRFrameLimits>,
    ) -> Result<(), String> {
        Err("windows-only".to_string())
    }

    pub async fn get_app_framelimits(_app_id: u32) -> Result<Option<OVRFrameLimits>, String> {
        Err("windows-only".to_string())
    }
}

pub use platform::{get_app_framelimits, set_app_framelimits};
