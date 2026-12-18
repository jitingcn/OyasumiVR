#[cfg(windows)]
mod platform {
    use std::ffi::CStr;

    use raphii_openvr_rs as ovr;

    use super::super::{OVR_CONTEXT, settings_interface_available};

    pub async fn get_supersample_scale() -> Result<Option<f32>, String> {
        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        };
        if !settings_interface_available(context) {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        }
        let settings = &context.settings();
        let supersample_manual_override = settings
            .get_bool(
                CStr::from_bytes_with_nul(ovr::raw::k_pch_SteamVR_Section).unwrap(),
                c"supersampleManualOverride",
            )
            .map_err(|_| "SUPERSAMPLE_MANUAL_OVERRIDE_NOT_FOUND".to_string())?;
        if !supersample_manual_override {
            return Ok(None);
        }
        let supersample_scale = settings
            .get_float(
                CStr::from_bytes_with_nul(ovr::raw::k_pch_SteamVR_Section).unwrap(),
                c"supersampleScale",
            )
            .map_err(|_| "SUPERSAMPLE_SCALE_NOT_FOUND".to_string())?;
        Ok(Some(supersample_scale))
    }

    pub async fn set_supersample_scale(supersample_scale: Option<f32>) -> Result<(), String> {
        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        };
        if !settings_interface_available(context) {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        }
        let settings = &context.settings();
        settings
            .set_bool(
                CStr::from_bytes_with_nul(ovr::raw::k_pch_SteamVR_Section).unwrap(),
                c"supersampleManualOverride",
                supersample_scale.is_some(),
            )
            .map_err(|e| format!("{e:?}"))?;
        if let Some(scale) = supersample_scale {
            settings
                .set_float(
                    CStr::from_bytes_with_nul(ovr::raw::k_pch_SteamVR_Section).unwrap(),
                    c"supersampleScale",
                    scale,
                )
                .map_err(|e| format!("{e:?}"))?;
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    pub async fn get_supersample_scale() -> Result<Option<f32>, String> {
        Err("windows-only".to_string())
    }

    pub async fn set_supersample_scale(_supersample_scale: Option<f32>) -> Result<(), String> {
        Err("windows-only".to_string())
    }
}

pub use platform::{get_supersample_scale, set_supersample_scale};
