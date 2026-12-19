pub mod color_temperature;
pub mod error_reporting;
pub mod handshake;
pub mod logging;
pub mod task;
pub mod windows;

/// Bumped by hand, only when the launcher's own behaviour changes. Every bump costs each user one
/// UAC prompt.
pub const PRIVILEGED_LAUNCHER_VERSION: u32 = 3;

/// The public half of the key that signs the elevated sidecar.
pub const ELEVATED_SIDECAR_PUBLIC_KEY: &str = include_str!("../elevated-sidecar-signing.pub");

/// The key's base64 line, recorded in `launcher.json` so the core can spot a launcher built with a
/// different key.
pub fn elevated_sidecar_key_id() -> &'static str {
    ELEVATED_SIDECAR_PUBLIC_KEY
        .lines()
        .find(|line| !line.starts_with("untrusted comment:") && !line.trim().is_empty())
        .unwrap_or("")
        .trim()
}

/// Makes ring the process-wide TLS provider, unless one is already set. reqwest panics when it
/// builds a client before any provider is installed.
pub fn install_tls_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[cfg(test)]
mod tests {
    #[test]
    fn reqwest_builds_a_client_once_the_tls_provider_is_installed() {
        const CHILD_RUN: &str = "OYASUMIVR_TLS_PROVIDER_TEST_CHILD";

        if std::env::var_os(CHILD_RUN).is_some() {
            super::install_tls_provider();
            reqwest::blocking::Client::builder().build().unwrap();
            return;
        }

        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("reqwest_builds_a_client_once_the_tls_provider_is_installed")
            .env(CHILD_RUN, "1")
            .status()
            .unwrap();
        assert!(
            status.success(),
            "the isolated client build failed: {status}"
        );
    }

    #[test]
    fn the_key_id_is_the_base64_line_not_the_comment() {
        use base64::Engine;
        let id = super::elevated_sidecar_key_id();
        let key = base64::engine::general_purpose::STANDARD
            .decode(id)
            .unwrap();
        assert_eq!(key.len(), 42);
        assert_eq!(&key[..2], b"Ed");
        let key_id = u64::from_le_bytes(key[2..10].try_into().unwrap());
        assert!(super::ELEVATED_SIDECAR_PUBLIC_KEY
            .lines()
            .next()
            .unwrap()
            .ends_with(&format!("{key_id:016X}")));
    }
}
