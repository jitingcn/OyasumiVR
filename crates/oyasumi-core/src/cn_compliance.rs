use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

/// Present in the content of the Chinese Steam depot only.
pub const MARKER_FILE: &str = "cn_release";

static STEAMWORKS_ACTIVE: AtomicBool = AtomicBool::new(false);

/// Called by the Steam subsystem when Steamworks initializes or shuts down so
/// `is_cn_release` only queries `SteamAPI_SteamUtils_v010` while initialized.
pub fn set_steamworks_active(active: bool) {
    STEAMWORKS_ACTIVE.store(active, Ordering::Release);
}

pub fn has_cn_marker_in(dir: &Path) -> bool {
    dir.join(MARKER_FILE).exists()
}

pub async fn is_cn_release() -> bool {
    if Path::new(MARKER_FILE).exists() {
        return true;
    }
    #[cfg(windows)]
    {
        if !STEAMWORKS_ACTIVE.load(Ordering::Acquire) || !crate::win_dlls::is_steam_dll_available()
        {
            return false;
        }
        // SAFETY: `STEAMWORKS_ACTIVE` is only set while the Steamworks client is initialized,
        // and we check `utils` for null before calling `IsSteamChinaLauncher`.
        unsafe {
            let utils = steamworks::sys::SteamAPI_SteamUtils_v010();
            !utils.is_null() && steamworks::sys::SteamAPI_ISteamUtils_IsSteamChinaLauncher(utils)
        }
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub async fn cn_compliance_mode() -> bool {
    is_cn_release().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_cn_release_marker_file() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_cn_marker_in(dir.path()));
        std::fs::write(dir.path().join(MARKER_FILE), b"").unwrap();
        assert!(has_cn_marker_in(dir.path()));
    }
}
