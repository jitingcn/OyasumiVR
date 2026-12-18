use std::sync::LazyLock;
use tokio::sync::Mutex;

#[cfg(windows)]
use log::error;
#[cfg(windows)]
use raphii_openvr_rs as ovr;

#[cfg(windows)]
use super::OVR_CONTEXT;

#[cfg(windows)]
static OVERLAY_HANDLE: LazyLock<Mutex<Option<ovr::overlay::OverlayHandle>>> =
    LazyLock::new(Default::default);
static BRIGHTNESS: LazyLock<Mutex<f64>> = LazyLock::new(|| Mutex::new(1.0));

#[cfg(windows)]
pub async fn on_ovr_init(context: &ovr::Context) -> Result<(), String> {
    *OVERLAY_HANDLE.lock().await = None;
    let overlay_handle = create_overlay(context)
        .await
        .map_err(|_| "Failed to create overlay".to_string())?;
    *OVERLAY_HANDLE.lock().await = Some(overlay_handle);
    Ok(())
}

#[cfg(windows)]
pub async fn on_ovr_quit() {
    *OVERLAY_HANDLE.lock().await = None;
}

pub async fn set_brightness(brightness: f64, perceived_brightness_adjustment_gamma: Option<f64>) {
    let mut brightness = brightness.clamp(0.0, 1.0);
    if let Some(gamma) = perceived_brightness_adjustment_gamma {
        brightness = adjust_for_perceived_brightness(brightness, gamma);
    }
    let alpha = 1.0 - brightness;
    *BRIGHTNESS.lock().await = brightness;

    #[cfg(windows)]
    {
        let mut context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_mut() else {
            return;
        };
        if !context.overlay_interface_available() {
            return;
        }
        let manager = context.overlays();
        let overlay_handle_guard = OVERLAY_HANDLE.lock().await;
        let Some(overlay_handle) = overlay_handle_guard.as_ref() else {
            return;
        };
        if let Err(e) = manager.set_opacity(*overlay_handle, alpha as f32) {
            error!("[Core] Failed to set overlay opacity: {e}");
        }
    }
    #[cfg(not(windows))]
    {
        let _ = alpha;
    }
}

#[cfg(windows)]
async fn create_overlay(context: &ovr::Context) -> Result<ovr::overlay::OverlayHandle, ()> {
    if !context.overlay_interface_available() {
        error!("[Core] The OpenVR overlay interface is unavailable");
        return Err(());
    }

    let manager = context.overlays();
    let overlay = manager
        .create_overlay(
            "co.raphii.oyasumi:BrightnessOverlay",
            "OyasumiVR Brightness Overlay",
        )
        .map_err(|_| ())?;
    // SteamVR cannot load a file through a verbatim \\?\ path, which canonicalize returns
    let image_path = std::path::absolute(crate::resolve_resource_path("brightness_overlay.png"))
        .map_err(|e| {
            error!("[Core] Could not resolve the brightness overlay image: {e}");
        })?;
    if let Err(e) = manager.set_from_file(overlay, &image_path) {
        error!("[Core] Failed to set overlay image: {e}");
        return Err(());
    }
    let transformation_matrix =
        ovr::pose::Matrix3x4([[1., 0., 0., 0.], [0., 1., 0., 0.], [0., 0., 1., -0.15]]);
    if let Err(e) = manager.set_transform_tracked_device_relative(
        overlay,
        ovr::TrackedDeviceIndex::HMD,
        &transformation_matrix,
    ) {
        error!("[Core] Failed to set overlay transform: {e}");
        return Err(());
    }
    if let Err(e) = manager.set_sort_order(overlay, u32::MAX) {
        error!("[Core] Failed to set overlay sort order: {e}");
        return Err(());
    }
    if let Err(e) = manager.set_width(overlay, 1.) {
        error!("[Core] Failed to set overlay width: {e}");
        return Err(());
    }
    let brightness = *BRIGHTNESS.lock().await;
    let alpha = 1.0 - brightness;
    if let Err(e) = manager.set_opacity(overlay, alpha as f32) {
        error!("[Core] Failed to set overlay opacity: {e}");
        return Err(());
    }
    if let Err(e) = manager.set_visibility(overlay, true) {
        error!("[Core] Failed to set overlay visibility: {e}");
        return Err(());
    }

    Ok(overlay)
}

fn adjust_for_perceived_brightness(linear_percent: f64, gamma: f64) -> f64 {
    linear_percent.powf(1.0 / gamma)
}
