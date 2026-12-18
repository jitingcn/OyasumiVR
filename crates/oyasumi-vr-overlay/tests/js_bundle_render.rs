#![cfg(all(feature = "panel", any(windows, target_os = "linux")))]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::LazyLock;
use std::time::Duration;

use nsh_overlay::openvr::{Hit, Ray};
use oyasumi_vr_overlay::runtime::{DASHBOARD_PIXELS, SPLASH_PIXELS, TOOLTIP_PIXELS};
use oyasumi_vr_overlay::{
    JsOverlayPanel, NotificationItem, OverlayAppState, OverlayBrightnessState, OverlayCctState,
    OverlayHostPayload,
};

const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(10);

fn build_overlay_bundle() -> &'static str {
    static SOURCE: LazyLock<String> = LazyLock::new(|| {
        let crate_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let ui_dir = crate_dir.join("ui");
        let out_dir: PathBuf = std::env::temp_dir().join("oyasumi-overlay-ui-test");
        let status = Command::new("nsh")
            .args(["build"])
            .arg(&ui_dir)
            .arg("--out")
            .arg(&out_dir)
            .status()
            .expect("failed to invoke `nsh build`");
        assert!(status.success(), "`nsh build` failed with status {status}");
        std::fs::read_to_string(out_dir.join("bundle.js"))
            .expect("failed to read built overlay bundle.js")
    });
    SOURCE.as_str()
}

fn sample_state() -> OverlayAppState {
    OverlayAppState {
        sleep_mode: false,
        vrc_status: "Active".into(),
        vrc_username: "OyasumiTester".into(),
        locale: "en".into(),
        sleep_preparation_available: true,
        sleep_preparation_timed_out: false,
        system_mic_muted: false,
        brightness: OverlayBrightnessState {
            brightness: 75.0,
            ..Default::default()
        },
        cct: OverlayCctState {
            enabled: true,
            value: 5200,
            ..Default::default()
        },
        ..Default::default()
    }
}

fn assert_has_visible_pixels(rgba: &[u8], pixels: [u32; 2], label: &str) {
    let expected_len = (pixels[0] * pixels[1] * 4) as usize;
    assert_eq!(rgba.len(), expected_len, "{label}: unexpected RGBA length");
    let visible = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .filter(|px| px[3] > 0)
        .count();
    assert!(
        visible > 0,
        "{label}: rendered frame has no visible alpha pixels"
    );
}

#[test]
fn js_bundle_renders_all_overlay_roles_and_dispatches_laser_ray_actions() {
    let source = build_overlay_bundle();
    let state = sample_state();

    // 1. Dashboard role renders visible RGBA frame.
    let mut dashboard = JsOverlayPanel::from_source(source.to_owned(), DASHBOARD_PIXELS, "en-US")
        .expect("mount dashboard JsOverlayPanel");
    dashboard
        .push_host_payload(&OverlayHostPayload::dashboard(&state))
        .expect("push dashboard payload");
    let dash_frame = dashboard
        .surface
        .snapshot(SNAPSHOT_TIMEOUT)
        .expect("snapshot dashboard")
        .to_vec();
    assert_has_visible_pixels(&dash_frame, DASHBOARD_PIXELS, "dashboard");

    // 2. Simulate laser ray click on the hero Sleep Mode button and assert `"action"` delivery.
    // The Sleep Mode toggle spans the top-left of the Overview body below header + tab bar.
    let sleep_uv = [0.25_f32, 0.27_f32];
    assert_eq!(
        dashboard.surface.hit(sleep_uv),
        Hit::Control,
        "expected Sleep Mode toggle control at uv {sleep_uv:?}"
    );
    for down in [false, true, true, false] {
        dashboard.surface.point(
            [
                None,
                Some(Ray {
                    point: Some(sleep_uv),
                    down,
                }),
            ],
            false,
        );
        dashboard.surface.render().expect("render after laser ray");
    }
    let actions = dashboard.drain_actions();
    assert!(
        actions.iter().any(|action| {
            action.get("type").and_then(|v| v.as_str()) == Some("toggleSleepMode")
                && action.get("enabled").and_then(|v| v.as_bool()) == Some(true)
        }),
        "expected toggleSleepMode action from laser click, got: {actions:?}"
    );
    assert!(dashboard.drain_actions().is_empty());

    // Clicking Sleep Mode updates rendered pixels (active state tint).
    let dash_after = dashboard
        .surface
        .snapshot(SNAPSHOT_TIMEOUT)
        .expect("snapshot dashboard after click")
        .to_vec();
    assert_ne!(
        dash_frame, dash_after,
        "expected visual change after toggling sleep mode"
    );

    // 3. Notifications role renders visible RGBA frame.
    let mut notifications =
        JsOverlayPanel::from_source(source.to_owned(), DASHBOARD_PIXELS, "en-US")
            .expect("mount notifications JsOverlayPanel");
    notifications
        .push_host_payload(&OverlayHostPayload::notifications(
            &state,
            &[NotificationItem {
                id: "notif-1".into(),
                message: "Sleep Mode Enabled".into(),
                duration_ms: 3000,
            }],
        ))
        .expect("push notifications payload");
    let notif_frame = notifications
        .surface
        .snapshot(SNAPSHOT_TIMEOUT)
        .expect("snapshot notifications")
        .to_vec();
    assert_has_visible_pixels(&notif_frame, DASHBOARD_PIXELS, "notifications");
    assert_ne!(dash_frame, notif_frame);

    // 4. Tooltip role renders visible RGBA frame.
    let mut tooltip = JsOverlayPanel::from_source(source.to_owned(), TOOLTIP_PIXELS, "en-US")
        .expect("mount tooltip JsOverlayPanel");
    tooltip
        .push_host_payload(&OverlayHostPayload::tooltip(
            &state,
            Some("Prepare for sleep".into()),
        ))
        .expect("push tooltip payload");
    let tip_frame = tooltip
        .surface
        .snapshot(SNAPSHOT_TIMEOUT)
        .expect("snapshot tooltip")
        .to_vec();
    assert_has_visible_pixels(&tip_frame, TOOLTIP_PIXELS, "tooltip");

    // 5. Splash role renders visible RGBA frame.
    let mut splash = JsOverlayPanel::from_source(source.to_owned(), SPLASH_PIXELS, "en-US")
        .expect("mount splash JsOverlayPanel");
    splash
        .push_host_payload(&OverlayHostPayload::splash(&state))
        .expect("push splash payload");
    let splash_frame = splash
        .surface
        .snapshot(SNAPSHOT_TIMEOUT)
        .expect("snapshot splash")
        .to_vec();
    assert_has_visible_pixels(&splash_frame, SPLASH_PIXELS, "splash");
    assert_ne!(notif_frame, splash_frame);

    // 6. DashboardNotice role renders visible RGBA frame.
    let mut notice = JsOverlayPanel::from_source(source.to_owned(), DASHBOARD_PIXELS, "en-US")
        .expect("mount dashboardNotice JsOverlayPanel");
    notice
        .push_host_payload(&OverlayHostPayload::dashboard_notice(
            &state,
            Some("Desktop mirror unavailable.".into()),
        ))
        .expect("push dashboardNotice payload");
    let notice_frame = notice
        .surface
        .snapshot(SNAPSHOT_TIMEOUT)
        .expect("snapshot dashboardNotice")
        .to_vec();
    assert_has_visible_pixels(&notice_frame, DASHBOARD_PIXELS, "dashboardNotice");
    assert_ne!(splash_frame, notice_frame);
}
