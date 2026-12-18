fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=../../proto/oyasumi-core.proto");
    println!("cargo:rerun-if-changed=../../proto/elevated-sidecar.proto");
    println!("cargo:rerun-if-changed=../../src-frame-helper/Cargo.toml");

    set_frame_helper_version();
    configure_tonic_build();
}

fn set_frame_helper_version() {
    let manifest = std::fs::read_to_string("../../src-frame-helper/Cargo.toml")
        .expect("could not read the frame helper manifest");
    let version = manifest
        .lines()
        .find_map(|line| line.strip_prefix("version = \""))
        .and_then(|rest| rest.strip_suffix('"'))
        .expect("the frame helper manifest has no version");
    println!("cargo:rustc-env=FRAME_HELPER_VERSION={version}");
}

fn configure_tonic_build() {
    if std::env::var_os("PROTOC").is_none()
        && let Ok(protoc) = protoc_bin_vendored::protoc_bin_path()
    {
        // SAFETY: Cargo build script runs single-threaded before invoking protoc.
        unsafe { std::env::set_var("PROTOC", protoc) };
    }
    tonic_prost_build::configure()
        .type_attribute(
            "NvmlDevice",
            "#[derive(serde::Serialize, serde::Deserialize)] #[serde(rename_all = \"camelCase\")]",
        )
        .type_attribute(
            "AddNotificationRequest",
            "#[derive(serde::Serialize, serde::Deserialize)] #[serde(rename_all = \"camelCase\")]",
        )
        .type_attribute(
            "AddNotificationResponse",
            "#[derive(serde::Serialize, serde::Deserialize)] #[serde(rename_all = \"camelCase\")]",
        )
        .type_attribute(
            "NvmlStatus",
            "#[derive(serde::Serialize, serde::Deserialize)]",
        )
        .type_attribute(
            "NvmlSetPowerManagementLimitError",
            "#[derive(serde::Serialize, serde::Deserialize)]",
        )
        .type_attribute(
            "SetMsiAfterburnerProfileError",
            "#[derive(serde::Serialize, serde::Deserialize)]",
        )
        .compile_protos(
            &[
                "../../proto/oyasumi-core.proto",
                "../../proto/elevated-sidecar.proto",
            ],
            &["../../proto/"],
        )
        .expect("compile oyasumi gRPC protos");
}
