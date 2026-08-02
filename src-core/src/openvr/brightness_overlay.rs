use super::OVR_CONTEXT;
use log::error;
use ovr_overlay as ovr;
use std::sync::LazyLock;
use tokio::sync::Mutex;

const DEFAULT_DISTANCE_M: f32 = 3.0;
const DEFAULT_WIDTH_M: f32 = 20.0;
const DEFAULT_SORT_ORDER: u32 = 0;

const MIN_DISTANCE_M: f32 = 0.1;
const MAX_DISTANCE_M: f32 = 7.0;
const MIN_WIDTH_M: f32 = 0.5;
const MAX_WIDTH_M: f32 = 100.0;
const MAX_SORT_ORDER: u32 = 200;

#[derive(Clone, Copy)]
struct OverlayParams {
    distance_m: f32,
    width_m: f32,
    sort_order: u32,
}

impl Default for OverlayParams {
    fn default() -> Self {
        Self {
            distance_m: DEFAULT_DISTANCE_M,
            width_m: DEFAULT_WIDTH_M,
            sort_order: DEFAULT_SORT_ORDER,
        }
    }
}

impl OverlayParams {
    fn clamped(distance_m: f32, width_m: f32, sort_order: u32) -> Self {
        Self {
            distance_m: distance_m.clamp(MIN_DISTANCE_M, MAX_DISTANCE_M),
            width_m: width_m.clamp(MIN_WIDTH_M, MAX_WIDTH_M),
            sort_order: sort_order.min(MAX_SORT_ORDER),
        }
    }
}

static OVERLAY_HANDLE: LazyLock<Mutex<Option<ovr_overlay::overlay::OverlayHandle>>> =
    LazyLock::new(Default::default);
static BRIGHTNESS: LazyLock<Mutex<f64>> = LazyLock::new(|| Mutex::new(1.0));
static OVERLAY_PARAMS: LazyLock<Mutex<OverlayParams>> =
    LazyLock::new(|| Mutex::new(OverlayParams::default()));

pub async fn on_ovr_init(context: &ovr::Context) -> Result<(), String> {
    // Dispose of any existing overlay
    *OVERLAY_HANDLE.lock().await = None;
    // Create the overlay
    let overlay_handle = match create_overlay(context).await {
        Ok(handle) => handle,
        Err(_) => return Err("Failed to create overlay".to_string()),
    };
    // Save the handle
    *OVERLAY_HANDLE.lock().await = Some(overlay_handle);
    Ok(())
}

pub async fn on_ovr_quit() {
    *OVERLAY_HANDLE.lock().await = None;
}

pub async fn set_overlay_params(distance_m: f32, width_m: f32, sort_order: u32) {
    let params = OverlayParams::clamped(distance_m, width_m, sort_order);
    *OVERLAY_PARAMS.lock().await = params;

    let mut context_guard = OVR_CONTEXT.lock().await;
    let context = match context_guard.as_mut() {
        Some(manager) => manager,
        None => return,
    };
    let mut manager = context.overlay_mngr();
    let overlay_handle_guard = OVERLAY_HANDLE.lock().await;
    let overlay_handle = match overlay_handle_guard.as_ref() {
        Some(handle) => handle,
        None => return,
    };
    apply_overlay_params(&mut manager, *overlay_handle, params);
}

pub async fn set_brightness(brightness: f64, perceived_brightness_adjustment_gamma: Option<f64>) {
    // Clamp brightness between 0.0 and 1.0
    let mut brightness = brightness.clamp(0.0, 1.0);
    // Adjust the brightness value for perceived brightness
    if let Some(gamma) = perceived_brightness_adjustment_gamma {
        brightness = adjust_for_perceived_brightness(brightness, gamma);
    }
    // Convert to alpha value
    let alpha = 1.0 - brightness;
    // Store the brightness
    *BRIGHTNESS.lock().await = brightness;
    // Get the context
    let mut context_guard = OVR_CONTEXT.lock().await;
    let context = match context_guard.as_mut() {
        Some(manager) => manager,
        None => return,
    };
    // Get the manager
    let mut manager = context.overlay_mngr();
    // Get the overlay handle
    let overlay_handle_guard = OVERLAY_HANDLE.lock().await;
    let overlay_handle = match overlay_handle_guard.as_ref() {
        Some(handle) => handle,
        None => return,
    };
    // Set the brightness
    if let Err(e) = manager.set_opacity(*overlay_handle, alpha as f32) {
        error!("[Core] Failed to set overlay opacity: {e}");
    };
    // Hide when fully bright so a transparent near-plane cannot interfere.
    let visible = alpha > 0.0;
    if let Err(e) = manager.set_visibility(*overlay_handle, visible) {
        error!("[Core] Failed to set overlay visibility: {e}");
    };
}

async fn create_overlay(
    context: &ovr_overlay::Context,
) -> Result<ovr_overlay::overlay::OverlayHandle, ()> {
    // Get the manager
    let mut manager = context.overlay_mngr();
    // Create the overlay
    let result = manager.create_overlay(
        "co.raphii.oyasumi:BrightnessOverlay",
        "OyasumiVR Brightness Overlay",
    );
    let overlay: ovr_overlay::overlay::OverlayHandle = match result {
        Ok(handle) => handle,
        Err(_) => return Err(()),
    };
    // Set overlay image data (1 black pixel)
    if let Err(e) = manager.set_raw_data(overlay, &[0x00, 0x00, 0x00, 0xff], 1, 1, 4) {
        error!("[Core] Failed to set overlay image data: {e}");
        return Err(());
    }
    let params = *OVERLAY_PARAMS.lock().await;
    apply_overlay_params(&mut manager, overlay, params);
    let brightness = BRIGHTNESS.lock().await;
    let alpha = 1.0 - *brightness;
    if let Err(e) = manager.set_opacity(overlay, alpha as f32) {
        error!("[Core] Failed to set overlay opacity: {e}");
        return Err(());
    }
    // Only show when actually dimming
    let visible = alpha > 0.0;
    if let Err(e) = manager.set_visibility(overlay, visible) {
        error!("[Core] Failed to set overlay visibility: {e}");
        return Err(());
    }
    // Return overlay
    Ok(overlay)
}

fn apply_overlay_params(
    manager: &mut ovr_overlay::overlay::OverlayManager,
    overlay: ovr_overlay::overlay::OverlayHandle,
    params: OverlayParams,
) {
    let transformation_matrix = ovr_overlay::pose::Matrix3x4([
        [1., 0., 0., 0.],
        [0., 1., 0., 0.],
        [0., 0., 1., -params.distance_m],
    ]);
    if let Err(e) = manager.set_transform_tracked_device_relative(
        overlay,
        ovr_overlay::TrackedDeviceIndex::new(0).unwrap(), // HMD is always at 0
        &transformation_matrix,
    ) {
        error!("[Core] Failed to set overlay transform: {e}");
    }
    if let Err(e) = manager.set_sort_order(overlay, params.sort_order) {
        error!("[Core] Failed to set overlay sort order: {e}");
    }
    if let Err(e) = manager.set_width(overlay, params.width_m) {
        error!("[Core] Failed to set overlay width: {e}");
    }
}

fn adjust_for_perceived_brightness(linear_percent: f64, gamma: f64) -> f64 {
    linear_percent.powf(1.0 / gamma)
}
