fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=../../proto/oyasumi-core.proto");
    println!("cargo:rerun-if-changed=../../proto/elevated-sidecar.proto");
    println!("cargo:rerun-if-changed=../../src-frame-helper/Cargo.toml");
    println!("cargo:rerun-if-env-changed=OYASUMI_BUILD_ID");
    println!("cargo:rerun-if-changed=../../resources/build-flavour");
    let flavour = std::fs::read_to_string("../../resources/build-flavour")
        .expect("could not read the build flavour");
    println!("cargo:rustc-env=OYASUMI_BUILD_FLAVOUR={}", flavour.trim());

    set_frame_helper_version();
    set_build_id();
    configure_tonic_build();
}

fn set_build_id() {
    let git_dir = std::path::Path::new("../../.git");
    let head_path = git_dir.join("HEAD");
    if head_path.is_file() {
        println!("cargo:rerun-if-changed={}", head_path.display());
        if let Ok(head) = std::fs::read_to_string(&head_path)
            && let Some(ref_rel) = head.trim().strip_prefix("ref: ")
        {
            let ref_path = git_dir.join(ref_rel);
            if ref_path.is_file() {
                println!("cargo:rerun-if-changed={}", ref_path.display());
            }
        }
    }

    let build_id = std::env::var("OYASUMI_BUILD_ID")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::process::Command::new("git")
                .args(["rev-parse", "--short", "HEAD"])
                .output()
                .ok()
                .filter(|out| out.status.success())
                .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "dev".to_string());
    println!("cargo:rustc-env=OYASUMI_BUILD_ID={build_id}");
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
        .type_attribute(
            "NvmlSetGpuLockedClocksError",
            "#[derive(serde::Serialize, serde::Deserialize)]",
        )
        .type_attribute(
            "RtssStatus",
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
