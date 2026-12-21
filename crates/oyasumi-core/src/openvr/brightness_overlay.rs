use std::sync::{LazyLock, Mutex};

#[cfg(windows)]
use log::error;
#[cfg(windows)]
use raphii_openvr_rs as ovr;

#[cfg(windows)]
use super::OVR_CONTEXT;

/// Alpha at or below this threshold is visually identical to 100% brightness,
/// so the overlay is hidden to let SteamVR skip compositing it.
const ALPHA_HIDE_THRESHOLD: f32 = 1e-4;

/// Minimum opacity delta needed to push another OpenVR `SetOverlayAlpha` call
/// during smooth transitions (about half a 10-bit step).
#[cfg(any(windows, test))]
const ALPHA_UPDATE_EPSILON: f32 = 0.0005;

#[cfg(windows)]
struct ActiveOverlay {
    handle: ovr::overlay::OverlayHandle,
    visible: bool,
    applied_alpha: f32,
}

struct BrightnessOverlayState {
    target_alpha: f32,
    #[cfg(windows)]
    active: Option<ActiveOverlay>,
}

static STATE: LazyLock<Mutex<BrightnessOverlayState>> = LazyLock::new(|| {
    Mutex::new(BrightnessOverlayState {
        target_alpha: 0.0,
        #[cfg(windows)]
        active: None,
    })
});

#[cfg(any(windows, test))]
#[derive(Debug, Clone, Copy, PartialEq)]
struct OverlayUpdate {
    set_opacity: Option<f32>,
    set_visibility: Option<bool>,
}

#[cfg(any(windows, test))]
impl OverlayUpdate {
    fn is_noop(self) -> bool {
        self.set_opacity.is_none() && self.set_visibility.is_none()
    }
}

#[cfg(windows)]
pub async fn on_ovr_init(context: &ovr::Context) -> Result<(), String> {
    {
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        state.active = None;
    }
    create_overlay(context).map_err(|_| "Failed to create overlay".to_string())
}

#[cfg(windows)]
pub async fn on_ovr_quit() {
    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    state.active = None;
}

pub async fn set_brightness(
    brightness: f64,
    perceived_brightness_adjustment_gamma: Option<f64>,
) -> Result<(), String> {
    let alpha = target_alpha(brightness, perceived_brightness_adjustment_gamma);

    #[cfg(windows)]
    {
        let needs_apply = {
            let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
            state.target_alpha = alpha;
            state.active.as_ref().is_some_and(|active| {
                !plan_overlay_update(active.visible, active.applied_alpha, state.target_alpha)
                    .is_noop()
            })
        };
        if !needs_apply {
            return Ok(());
        }

        let context_guard = OVR_CONTEXT.lock().await;
        let Some(context) = context_guard.as_ref() else {
            return Ok(());
        };
        if !context.overlay_interface_available() {
            return Ok(());
        }
        let manager = context.overlays();
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        let target = state.target_alpha;
        let Some(active) = state.active.as_mut() else {
            return Ok(());
        };
        let update = plan_overlay_update(active.visible, active.applied_alpha, target);
        apply_overlay_update(&manager, active, update)
    }
    #[cfg(not(windows))]
    {
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        state.target_alpha = alpha;
        Ok(())
    }
}

#[cfg(windows)]
fn apply_overlay_update(
    manager: &ovr::overlay::Overlays<'_>,
    active: &mut ActiveOverlay,
    update: OverlayUpdate,
) -> Result<(), String> {
    match update.set_visibility {
        Some(false) => {
            let mut first_err: Option<String> = None;
            if let Err(e) = manager.set_visibility(active.handle, false) {
                error!("[Core] Failed to hide brightness overlay: {e}");
                first_err = Some(format!("Failed to hide brightness overlay: {e}"));
            } else {
                active.visible = false;
            }
            if let Some(alpha) = update.set_opacity {
                if let Err(e) = manager.set_opacity(active.handle, alpha) {
                    error!("[Core] Failed to set overlay opacity: {e}");
                    if first_err.is_none() {
                        first_err = Some(format!("Failed to set overlay opacity: {e}"));
                    }
                } else {
                    active.applied_alpha = alpha;
                }
            }
            match first_err {
                Some(err) => Err(err),
                None => Ok(()),
            }
        }
        Some(true) => {
            if let Some(alpha) = update.set_opacity {
                if let Err(e) = manager.set_opacity(active.handle, alpha) {
                    error!("[Core] Failed to set overlay opacity: {e}");
                    return Err(format!("Failed to set overlay opacity: {e}"));
                }
                active.applied_alpha = alpha;
            }
            if let Err(e) = manager.set_visibility(active.handle, true) {
                error!("[Core] Failed to show brightness overlay: {e}");
                return Err(format!("Failed to show brightness overlay: {e}"));
            }
            active.visible = true;
            Ok(())
        }
        None => {
            if let Some(alpha) = update.set_opacity {
                if let Err(e) = manager.set_opacity(active.handle, alpha) {
                    error!("[Core] Failed to set overlay opacity: {e}");
                    return Err(format!("Failed to set overlay opacity: {e}"));
                }
                active.applied_alpha = alpha;
            }
            Ok(())
        }
    }
}

#[cfg(windows)]
fn create_overlay(context: &ovr::Context) -> Result<(), ()> {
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

    let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let alpha = state.target_alpha;
    let visible = alpha > ALPHA_HIDE_THRESHOLD;
    if let Err(e) = manager.set_opacity(overlay, alpha) {
        error!("[Core] Failed to set overlay opacity: {e}");
        return Err(());
    }
    if let Err(e) = manager.set_visibility(overlay, visible) {
        error!("[Core] Failed to set overlay visibility: {e}");
        return Err(());
    }
    state.active = Some(ActiveOverlay {
        handle: overlay,
        visible,
        applied_alpha: alpha,
    });

    Ok(())
}

fn target_alpha(brightness: f64, gamma: Option<f64>) -> f32 {
    if !brightness.is_finite() {
        return 0.0;
    }
    let mut adjusted = brightness.clamp(0.0, 1.0);
    if let Some(gamma) = gamma.filter(|g| g.is_finite() && *g > 0.0 && (1.0 / *g).is_finite()) {
        adjusted = adjust_for_perceived_brightness(adjusted, gamma);
    }
    let alpha = (1.0 - adjusted).clamp(0.0, 1.0) as f32;
    if alpha <= ALPHA_HIDE_THRESHOLD {
        0.0
    } else {
        alpha
    }
}

#[cfg(any(windows, test))]
fn alpha_needs_update(applied: f32, target: f32) -> bool {
    if applied == target {
        return false;
    }
    applied == 0.0
        || applied == 1.0
        || target == 0.0
        || target == 1.0
        || (applied - target).abs() >= ALPHA_UPDATE_EPSILON
}

#[cfg(any(windows, test))]
fn plan_overlay_update(
    current_visible: bool,
    current_alpha: f32,
    target_alpha: f32,
) -> OverlayUpdate {
    if target_alpha <= ALPHA_HIDE_THRESHOLD {
        if current_visible {
            OverlayUpdate {
                set_opacity: (current_alpha != 0.0).then_some(0.0),
                set_visibility: Some(false),
            }
        } else {
            OverlayUpdate {
                set_opacity: None,
                set_visibility: None,
            }
        }
    } else if !current_visible {
        OverlayUpdate {
            set_opacity: Some(target_alpha),
            set_visibility: Some(true),
        }
    } else if alpha_needs_update(current_alpha, target_alpha) {
        OverlayUpdate {
            set_opacity: Some(target_alpha),
            set_visibility: None,
        }
    } else {
        OverlayUpdate {
            set_opacity: None,
            set_visibility: None,
        }
    }
}

fn adjust_for_perceived_brightness(linear_percent: f64, gamma: f64) -> f64 {
    linear_percent.powf(1.0 / gamma)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_alpha_clamps_and_snaps_near_full_brightness_to_zero() {
        assert_eq!(target_alpha(1.0, Some(0.55)), 0.0);
        assert_eq!(target_alpha(1.5, Some(0.55)), 0.0);
        assert_eq!(target_alpha(0.99999, Some(0.55)), 0.0);
        assert_eq!(target_alpha(0.0, Some(0.55)), 1.0);
        assert_eq!(target_alpha(-0.5, Some(0.55)), 1.0);
        assert_eq!(target_alpha(f64::NAN, Some(0.55)), 0.0);
        assert_eq!(target_alpha(0.5, Some(0.0)), 0.5);
        assert_eq!(target_alpha(0.5, None), 0.5);
        assert!(target_alpha(0.99, Some(0.55)) > ALPHA_HIDE_THRESHOLD);
    }

    #[test]
    fn plan_overlay_update_hides_at_zero_and_deduplicates_small_steps() {
        // Already hidden at full brightness: no OpenVR calls needed.
        let hidden_noop = plan_overlay_update(false, 0.0, 0.0);
        assert!(hidden_noop.is_noop());
        assert_eq!(
            hidden_noop,
            OverlayUpdate {
                set_opacity: None,
                set_visibility: None,
            }
        );

        // Transitioning from hidden to dimmed sets opacity and shows the overlay.
        let show = plan_overlay_update(false, 0.0, 0.4);
        assert!(!show.is_noop());
        assert_eq!(
            show,
            OverlayUpdate {
                set_opacity: Some(0.4),
                set_visibility: Some(true),
            }
        );

        // Sub-epsilon opacity changes are skipped while visible.
        assert!(plan_overlay_update(true, 0.4, 0.4002).is_noop());

        // Entering or leaving endpoints (0.0 / 1.0) is never dropped even if within epsilon.
        assert_eq!(
            plan_overlay_update(true, 0.9998, 1.0),
            OverlayUpdate {
                set_opacity: Some(1.0),
                set_visibility: None,
            }
        );
        assert_eq!(
            plan_overlay_update(true, 1.0, 0.9998),
            OverlayUpdate {
                set_opacity: Some(0.9998),
                set_visibility: None,
            }
        );
        assert_eq!(
            plan_overlay_update(true, 0.0, 0.0002),
            OverlayUpdate {
                set_opacity: Some(0.0002),
                set_visibility: None,
            }
        );

        // Showing from hidden with a tiny visible alpha above the hide threshold still shows.
        assert_eq!(
            plan_overlay_update(false, 0.0, 0.0002),
            OverlayUpdate {
                set_opacity: Some(0.0002),
                set_visibility: Some(true),
            }
        );

        // Returning to full brightness hides the overlay and zeroes opacity.
        assert_eq!(
            plan_overlay_update(true, 0.4, 0.0),
            OverlayUpdate {
                set_opacity: Some(0.0),
                set_visibility: Some(false),
            }
        );

        // Retrying hide after opacity was already zeroed skips redundant opacity write.
        assert_eq!(
            plan_overlay_update(true, 0.0, 0.0),
            OverlayUpdate {
                set_opacity: None,
                set_visibility: Some(false),
            }
        );
    }
}
