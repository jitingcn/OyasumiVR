#[cfg(windows)]
use oyasumivr_shared::windows::is_elevated;
#[cfg(windows)]
use winreg::{RegKey, enums::*};

#[cfg(windows)]
pub async fn process_elevation_cli_args() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--reset-elevation-security") {
        reset_elevation_security().await;
    } else if args
        .iter()
        .any(|a| a == "--dont-need-security-where-im-going-uwu")
    {
        disable_elevation_security().await;
    }
}

#[cfg(not(windows))]
pub async fn process_elevation_cli_args() {}

#[cfg(windows)]
async fn reset_elevation_security() {
    if !is_elevated() {
        eprintln!(
            "In order to reset elevation security, OyasumiVR.exe must be run with administrative privileges."
        );
        std::process::exit(1);
    }

    match clear_elevation_security_override_registry_flag() {
        Ok(_) => {
            println!(
                "[Core] Elevation security has been reset. OyasumiVR will no longer run with administrative privileges."
            );
        }
        Err(e) => {
            eprintln!("[Core] Failed to reset elevation security: {e}");
        }
    }
    std::process::exit(0);
}

#[cfg(windows)]
async fn disable_elevation_security() {
    if !is_elevated() {
        eprintln!(
            "In order to disable elevation security, OyasumiVR.exe must be run with administrative privileges."
        );
        std::process::exit(1);
    }

    match set_elevation_security_override_registry_flag() {
        Ok(_) => {
            println!(
                "Elevation security has been disabled. You can now run OyasumiVR with administrative privileges."
            );
        }
        Err(e) => {
            eprintln!("[Core] Failed to disable elevation security: {e}");
        }
    }
    std::process::exit(0);
}

#[cfg(windows)]
fn set_elevation_security_override_registry_flag() -> Result<(), std::io::Error> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let (key, _) = hklm.create_subkey("SOFTWARE\\OyasumiVR")?;
    key.set_value("ElevationSecurityOverride", &1u32)?;
    Ok(())
}

#[cfg(windows)]
fn clear_elevation_security_override_registry_flag() -> Result<(), std::io::Error> {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);

    match hklm.open_subkey_with_flags("SOFTWARE\\OyasumiVR", KEY_WRITE) {
        Ok(key) => match key.delete_value("ElevationSecurityOverride") {
            Ok(_) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

#[cfg(windows)]
pub fn is_elevation_security_disabled() -> bool {
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);

    match hklm.open_subkey("SOFTWARE\\OyasumiVR") {
        Ok(key) => matches!(key.get_value::<u32, _>("ElevationSecurityOverride"), Ok(1)),
        Err(_) => false,
    }
}

#[cfg(not(windows))]
pub fn is_elevation_security_disabled() -> bool {
    false
}
