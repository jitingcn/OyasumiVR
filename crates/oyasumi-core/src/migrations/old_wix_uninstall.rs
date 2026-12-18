// Due to the rebrand from "Oyasumi" to "OyasumiVR", the new NSIS installer does not
// uninstall the previous installation. This migration looks for any old WIX based installations
// prior to Oyasumi v1.7.0, and uninstalls them passively.

#[allow(dead_code)]
fn is_legacy_wix_version(
    display_name: &str,
    publisher: &str,
    version_major: u32,
    version_minor: u32,
) -> bool {
    display_name == "Oyasumi"
        && publisher == "raphii"
        && (version_major < 1 || (version_major == 1 && version_minor <= 6))
}

#[cfg(windows)]
pub async fn run() {
    use log::{info, warn};
    use winreg::RegKey;
    use winreg::enums::HKEY_LOCAL_MACHINE;

    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let uninstall = match hklm
        .open_subkey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall")
    {
        Ok(key) => key,
        Err(e) => {
            warn!(
                "[Core] Failed to open read uninstall key from Windows registry for migrating old versions: {e}"
            );
            return;
        }
    };

    // Attempt to find uninstaller key for an old version
    let old_version = uninstall.enum_keys().find_map(|entry| {
        let sub_path = entry.ok()?;
        let key = uninstall.open_subkey(&sub_path).ok()?;
        let display_name: String = key.get_value("DisplayName").ok()?;
        let publisher: String = key.get_value("Publisher").ok()?;
        let version_major: u32 = key.get_value("VersionMajor").ok()?;
        let version_minor: u32 = key.get_value("VersionMinor").ok()?;
        if is_legacy_wix_version(&display_name, &publisher, version_major, version_minor) {
            info!(
                "[Core] Found old Oyasumi version ({version_major}.{version_minor}). Uninstalling it..."
            );
            Some(sub_path)
        } else {
            None
        }
    });
    let Some(old_version) = old_version else {
        return;
    };
    let uninstall_entry = match uninstall.open_subkey(old_version) {
        Ok(key) => key,
        Err(e) => {
            warn!("[Core] Failed to get uninstall entry for old Oyasumi version: {e}");
            return;
        }
    };
    let uninstall_string: String = match uninstall_entry.get_value("UninstallString") {
        Ok(uninstall_string) => uninstall_string,
        Err(e) => {
            warn!("[Core] Failed to get uninstall string for old Oyasumi version: {e}");
            return;
        }
    };
    let mut command = std::process::Command::new("cmd");
    command.arg("/C").arg(uninstall_string + " /passive");
    match command.spawn() {
        Ok(_) => {
            info!("[Core] Old Oyasumi version was uninstalled successfully!");
        }
        Err(e) => {
            warn!("[Core] Failed to uninstall old Oyasumi version: {e}");
        }
    }
}

#[cfg(not(windows))]
pub async fn run() {}

#[cfg(test)]
mod tests {
    use super::is_legacy_wix_version;

    #[test]
    fn matches_pre_1_7_oyasumi_wix_installations_only() {
        assert!(is_legacy_wix_version("Oyasumi", "raphii", 0, 9));
        assert!(is_legacy_wix_version("Oyasumi", "raphii", 1, 6));
        assert!(!is_legacy_wix_version("Oyasumi", "raphii", 1, 7));
        assert!(!is_legacy_wix_version("OyasumiVR", "raphii", 1, 6));
        assert!(!is_legacy_wix_version("Oyasumi", "other", 1, 5));
    }
}
