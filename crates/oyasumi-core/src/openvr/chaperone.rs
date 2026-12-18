#[cfg(windows)]
mod platform {
    use std::ffi::CStr;

    use raphii_openvr_rs as ovr;

    use super::super::{OVR_CONTEXT, settings_interface_available};

    pub async fn get_fade_distance() -> Result<f32, String> {
        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        };
        if !settings_interface_available(context) {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        }
        let settings = &context.settings();
        let fade_distance = settings.get_float(
            CStr::from_bytes_with_nul(ovr::raw::k_pch_CollisionBounds_Section).unwrap(),
            c"CollisionBoundsFadeDistance",
        );
        fade_distance.map_err(|_| "FADE_DISTANCE_NOT_FOUND".to_string())
    }

    pub async fn set_fade_distance(fade_distance: f32) -> Result<(), String> {
        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        };
        if !settings_interface_available(context) {
            return Err("OPENVR_NOT_INITIALISED".to_string());
        }
        let settings = &context.settings();
        settings
            .set_float(
                CStr::from_bytes_with_nul(ovr::raw::k_pch_CollisionBounds_Section).unwrap(),
                c"CollisionBoundsFadeDistance",
                fade_distance,
            )
            .map_err(|e| format!("{e:?}"))?;
        Ok(())
    }
}

#[cfg(not(windows))]
mod platform {
    pub async fn get_fade_distance() -> Result<f32, String> {
        Err("windows-only".to_string())
    }

    pub async fn set_fade_distance(_fade_distance: f32) -> Result<(), String> {
        Err("windows-only".to_string())
    }
}

pub use platform::{get_fade_distance, set_fade_distance};
