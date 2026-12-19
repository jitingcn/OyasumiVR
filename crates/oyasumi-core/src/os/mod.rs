pub mod audio_devices;
pub mod commands;
pub mod elevation;
pub mod events;
pub mod models;
pub mod process;
#[cfg(windows)]
mod sounds_gen;

use std::env;
use std::sync::LazyLock;

use log::{error, info, warn};
use tokio::sync::Mutex;

use self::audio_devices::manager::AudioDeviceManager;

#[cfg(windows)]
use rodio::buffer::SamplesBuffer;
#[cfg(windows)]
use rodio::source::Source;
#[cfg(windows)]
use rodio::{Decoder, DeviceSinkBuilder, MixerDeviceSink, Player};
#[cfg(windows)]
use std::collections::HashMap;
#[cfg(windows)]
use std::ffi::OsString;
#[cfg(windows)]
use std::fs::File;
#[cfg(windows)]
use std::io::BufReader;
#[cfg(windows)]
use std::os::windows::ffi::OsStringExt;
#[cfg(windows)]
use std::slice;
#[cfg(windows)]
use tokio::sync::mpsc::{Receiver, Sender};
#[cfg(windows)]
use tokio::sync::oneshot;
#[cfg(windows)]
use windows::Win32::Foundation::ERROR_SUCCESS;
#[cfg(windows)]
use windows::Win32::System::Power::{
    ACCESS_SCHEME, PowerEnumerate, PowerGetActiveScheme, PowerReadFriendlyName,
    PowerSetActiveScheme,
};
#[cfg(windows)]
use windows::core::GUID;
#[cfg(windows)]
use winreg::RegKey;
#[cfg(windows)]
use winreg::enums::HKEY_CURRENT_USER;

#[cfg(windows)]
type PlaySoundRequest = (String, f32, oneshot::Sender<Result<(), String>>);
#[cfg(windows)]
type PlaySoundSender = LazyLock<Mutex<Option<Sender<PlaySoundRequest>>>>;

#[cfg(windows)]
static PLAY_SOUND_TX: PlaySoundSender = LazyLock::new(Mutex::default);
static AUDIO_DEVICE_MANAGER: LazyLock<Mutex<Option<AudioDeviceManager>>> =
    LazyLock::new(Mutex::default);
static VRCHAT_ACTIVE: Mutex<bool> = Mutex::const_new(false);

pub async fn init_audio_device_manager() {
    process::init_process_monitor();
    let mut manager = AUDIO_DEVICE_MANAGER.lock().await;
    if manager.is_some() {
        return;
    }
    let m = match AudioDeviceManager::create().await {
        Ok(m) => m,
        Err(e) => {
            error!("[Core] Failed to create audio device manager: {e}");
            return;
        }
    };
    if let Err(e) = m.refresh_audio_devices().await {
        error!("[Core] Failed to refresh audio devices: {e}");
    }
    *manager = Some(m);
}

#[cfg(windows)]
fn decode_sound_file(path: &std::path::Path) -> Result<SamplesBuffer, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let decoder = Decoder::new(BufReader::new(file)).map_err(|e| e.to_string())?;
    let channels = decoder.channels();
    let sample_rate = decoder.sample_rate();
    let samples: Vec<f32> = decoder.collect();
    Ok(SamplesBuffer::new(channels, sample_rate, samples))
}

#[cfg(windows)]
pub async fn init_sound_playback() {
    let (tx, rx) = tokio::sync::mpsc::channel::<PlaySoundRequest>(32);
    *PLAY_SOUND_TX.lock().await = Some(tx);

    std::thread::spawn(move || {
        run_playback_worker(rx, decode_sound_file, || {
            DeviceSinkBuilder::open_default_sink().map_err(|e| e.to_string())
        });
    });
}

#[cfg(not(windows))]
pub async fn init_sound_playback() {}

#[cfg(windows)]
fn bundled_sound<'a>(
    sounds: &'a mut HashMap<&'static str, SamplesBuffer>,
    sound: &str,
    decode: &mut impl FnMut(&std::path::Path) -> Result<SamplesBuffer, String>,
) -> Result<&'a SamplesBuffer, String> {
    use std::collections::hash_map::Entry;

    let Some(&name) = sounds_gen::SOUND_FILES.iter().find(|&&name| name == sound) else {
        return Err(format!("sound not found: {sound}"));
    };
    match sounds.entry(name) {
        Entry::Occupied(entry) => Ok(entry.into_mut()),
        Entry::Vacant(entry) => {
            let path = crate::resolve_resource_path(format!("sounds/{name}.ogg"));
            Ok(entry.insert(decode(&path)?))
        }
    }
}

#[cfg(windows)]
trait SoundSink {
    fn play(&self, buffer: SamplesBuffer, volume: f32);
}

#[cfg(windows)]
impl SoundSink for MixerDeviceSink {
    fn play(&self, buffer: SamplesBuffer, volume: f32) {
        let player = Player::connect_new(self.mixer());
        player.set_volume(volume);
        player.append(buffer);
        player.detach();
    }
}

/// Runs until the sender is dropped, so a sink that cannot open yet never ends the worker.
#[cfg(windows)]
fn run_playback_worker<S: SoundSink>(
    mut rx: Receiver<PlaySoundRequest>,
    mut decode: impl FnMut(&std::path::Path) -> Result<SamplesBuffer, String>,
    mut open_sink: impl FnMut() -> Result<S, String>,
) {
    let mut sounds = HashMap::new();
    let mut sink: Option<S> = None;
    while let Some((sound, volume, respond)) = rx.blocking_recv() {
        let result = bundled_sound(&mut sounds, &sound, &mut decode)
            .and_then(|buffer| play_on_sink(&mut sink, &mut open_sink, buffer, volume));
        if let Err(e) = &result {
            error!("[Core] Could not play sound \"{sound}\": {e}");
        }
        let _ = respond.send(result);
    }
}

#[cfg(windows)]
fn play_on_sink<S: SoundSink>(
    sink: &mut Option<S>,
    open_sink: &mut impl FnMut() -> Result<S, String>,
    buffer: &SamplesBuffer,
    volume: f32,
) -> Result<(), String> {
    if sink.is_none() {
        *sink = Some(open_sink()?);
    }
    if let Some(sink) = sink.as_ref() {
        sink.play(buffer.clone(), volume);
    }
    Ok(())
}

/// Must run before the first desktop notification, or Windows drops it.
#[cfg(windows)]
pub fn register_notification_app_id(app_id: &str, display_name: &str) {
    let icon_uri = std::env::current_exe()
        .ok()
        .and_then(|exe| {
            exe.parent()
                .map(|dir| dir.join("resources").join("icon.png"))
        })
        .filter(|path| path.exists())
        .map(|path| path.to_string_lossy().into_owned());
    let result = RegKey::predef(HKEY_CURRENT_USER)
        .create_subkey(format!("Software\\Classes\\AppUserModelId\\{app_id}"))
        .and_then(|(key, _)| {
            key.set_value("DisplayName", &display_name)?;
            match &icon_uri {
                Some(icon_uri) => key.set_value("IconUri", icon_uri),
                None => Ok(()),
            }
        });
    match result {
        Ok(()) => info!("[Core] Registered notification app id \"{app_id}\""),
        Err(e) => error!("[Core] Failed to register notification app id \"{app_id}\": {e}"),
    }
}

#[cfg(not(windows))]
pub fn register_notification_app_id(_app_id: &str, _display_name: &str) {}

/// Cleanup old batch files created by `run_cmd_commands`.
pub async fn cleanup_batch_files() {
    let temp_dir = env::temp_dir();

    match tokio::fs::read_dir(&temp_dir).await {
        Ok(mut entries) => {
            let mut cleanup_count = 0;
            while let Ok(Some(entry)) = entries.next_entry().await {
                if let Some(filename) = entry.file_name().to_str()
                    && filename.starts_with("oyasumi_")
                    && filename.ends_with(".bat")
                {
                    let file_path = entry.path();
                    match tokio::fs::remove_file(&file_path).await {
                        Ok(_) => {
                            cleanup_count += 1;
                        }
                        Err(e) => {
                            warn!("[Core] Could not remove batch file {file_path:?}: {e}");
                        }
                    }
                }
            }
            if cleanup_count > 0 {
                info!("[Core] Cleaned up {cleanup_count} old batch files from temp directory");
            }
        }
        Err(e) => {
            error!("[Core] Failed to read temp directory for batch file cleanup: {e}");
        }
    }
}

#[cfg(windows)]
pub(crate) fn guid_to_string(guid: &GUID) -> String {
    format!(
        "{:08X}-{:04X}-{:04X}-{:02X}{:02X}-{:02X}{:02X}{:02X}{:02X}{:02X}{:02X}",
        guid.data1,
        guid.data2,
        guid.data3,
        guid.data4[0],
        guid.data4[1],
        guid.data4[2],
        guid.data4[3],
        guid.data4[4],
        guid.data4[5],
        guid.data4[6],
        guid.data4[7]
    )
    .to_uppercase()
}

#[cfg(windows)]
pub(crate) fn string_to_guid(guid_str: &str) -> Result<GUID, String> {
    let segments: Vec<&str> = guid_str.split('-').collect();
    if segments.len() != 5 {
        return Err("Invalid GUID format".to_string());
    }

    let data1 =
        u32::from_str_radix(segments[0], 16).map_err(|e| format!("Failed to parse Data1: {e}"))?;
    let data2 =
        u16::from_str_radix(segments[1], 16).map_err(|e| format!("Failed to parse Data2: {e}"))?;
    let data3 =
        u16::from_str_radix(segments[2], 16).map_err(|e| format!("Failed to parse Data3: {e}"))?;

    let mut data4_bytes = [0u8; 8];
    let combined: Vec<char> = segments[3].chars().chain(segments[4].chars()).collect();
    if combined.len() != 16 {
        return Err("Invalid GUID Data4 length".to_string());
    }
    for (i, chunk) in combined.chunks(2).enumerate() {
        let byte_str: String = chunk.iter().collect();
        data4_bytes[i] = u8::from_str_radix(&byte_str, 16)
            .map_err(|e| format!("Failed to parse Data4 segment {i}: {e}"))?;
    }

    Ok(GUID {
        data1,
        data2,
        data3,
        data4: data4_bytes,
    })
}

#[cfg(windows)]
fn get_windows_power_policies() -> Vec<GUID> {
    let mut power_schemes = Vec::new();
    let mut index: u32 = 0;
    let mut buffer_size: u32 = std::mem::size_of::<GUID>() as u32;

    loop {
        let mut buffer = GUID::zeroed();
        // SAFETY: `buffer` is sized to `size_of::<GUID>()` matching `buffer_size`.
        let result = unsafe {
            PowerEnumerate(
                None,
                None,
                None,
                ACCESS_SCHEME,
                index,
                Some(&mut buffer as *mut _ as *mut u8),
                &mut buffer_size as *mut _,
            )
        };

        if result == ERROR_SUCCESS {
            power_schemes.push(buffer);
            index += 1;
        } else {
            break;
        }
    }

    power_schemes
}

#[cfg(windows)]
fn active_windows_power_policy() -> Option<GUID> {
    // SAFETY: `PowerGetActiveScheme` writes a valid `LocalAlloc`-backed `GUID` pointer on success.
    unsafe {
        let mut guid: *mut GUID = std::ptr::null_mut();
        if PowerGetActiveScheme(None, &mut guid).is_ok() && !guid.is_null() {
            let value = *guid;
            let _ = windows::Win32::Foundation::LocalFree(Some(
                windows::Win32::Foundation::HLOCAL(guid.cast()),
            ));
            Some(value)
        } else {
            None
        }
    }
}

#[cfg(windows)]
fn set_windows_power_policy(guid: &GUID) -> bool {
    // SAFETY: `guid` is a valid reference for the duration of the Win32 call.
    let result = unsafe { PowerSetActiveScheme(None, Some(guid)) };
    if result.is_err() {
        error!("[Core] Failed to set Windows power policy. Result code {result:?}");
    }
    result.is_ok()
}

#[cfg(windows)]
fn get_friendly_name_for_windows_power_policy(scheme_guid: &GUID) -> Option<String> {
    let mut buffer_size: u32 = 0;

    // SAFETY: First call queries required UTF-16 byte size without writing a buffer.
    let result = unsafe {
        PowerReadFriendlyName(
            None,
            Some(scheme_guid as *const _),
            None,
            None,
            None,
            &mut buffer_size,
        )
    };

    if result != ERROR_SUCCESS || buffer_size == 0 {
        return None;
    }

    let mut buffer: Vec<u16> = vec![0; (buffer_size as usize).div_ceil(2)];

    // SAFETY: `buffer` has at least `buffer_size` bytes and 2-byte alignment for UTF-16 output.
    let result = unsafe {
        PowerReadFriendlyName(
            None,
            Some(scheme_guid as *const _),
            None,
            None,
            Some(buffer.as_mut_ptr() as *mut u8),
            &mut buffer_size,
        )
    };

    if result != ERROR_SUCCESS {
        return None;
    }

    let wide_len = (buffer_size as usize / 2).min(buffer.len());
    // SAFETY: `wide_len <= buffer.len()` and `buffer` is properly aligned `u16`.
    let wide_buffer = unsafe { slice::from_raw_parts(buffer.as_ptr(), wide_len) };
    let os_str = OsString::from_wide(wide_buffer);

    match os_str.to_string_lossy().into_owned() {
        s if !s.is_empty() => Some(s.trim_end_matches('\0').to_string()),
        _ => None,
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct FakeSink {
        played: Arc<AtomicUsize>,
    }

    impl SoundSink for FakeSink {
        fn play(&self, _buffer: SamplesBuffer, _volume: f32) {
            self.played.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn test_runtime() -> tokio::runtime::Runtime {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
    }

    async fn request(tx: &Sender<PlaySoundRequest>, sound: &str) -> Result<(), String> {
        let (respond_tx, respond_rx) = oneshot::channel();
        tx.send((String::from(sound), 1.0, respond_tx))
            .await
            .unwrap();
        respond_rx.await.unwrap()
    }

    #[test]
    fn playback_worker_decodes_on_demand_and_retries_sink_acquisition() {
        let (tx, rx) = tokio::sync::mpsc::channel::<PlaySoundRequest>(4);
        let decodes = Arc::new(AtomicUsize::new(0));
        let attempts = Arc::new(AtomicUsize::new(0));
        let played = Arc::new(AtomicUsize::new(0));

        let worker = std::thread::spawn({
            let attempts = attempts.clone();
            let played = played.clone();
            let decodes = decodes.clone();
            move || {
                let decode = |path: &std::path::Path| {
                    assert!(path.ends_with("sounds/pebbles.ogg"));
                    decodes.fetch_add(1, Ordering::SeqCst);
                    decode_sound_file(std::path::Path::new(concat!(
                        env!("CARGO_MANIFEST_DIR"),
                        "/../../resources/sounds/pebbles.ogg"
                    )))
                };
                run_playback_worker(rx, decode, move || {
                    if attempts.fetch_add(1, Ordering::SeqCst) == 0 {
                        Err(String::from("no usable sink"))
                    } else {
                        Ok(FakeSink {
                            played: played.clone(),
                        })
                    }
                })
            }
        });

        test_runtime().block_on(async {
            assert_eq!(
                request(&tx, "missing").await,
                Err(String::from("sound not found: missing")),
                "an unknown sound must report an error"
            );
            assert_eq!(decodes.load(Ordering::SeqCst), 0);
            assert_eq!(
                request(&tx, "pebbles").await,
                Err(String::from("no usable sink")),
                "the first playback attempt must report the sink failure"
            );
            assert_eq!(decodes.load(Ordering::SeqCst), 1);
            assert_eq!(
                request(&tx, "pebbles").await,
                Ok(()),
                "a later request must retry sink acquisition and play"
            );
            assert_eq!(
                request(&tx, "pebbles").await,
                Ok(()),
                "the acquired sink must be reused"
            );
            assert_eq!(decodes.load(Ordering::SeqCst), 1);
        });

        assert_eq!(attempts.load(Ordering::SeqCst), 2);
        assert_eq!(played.load(Ordering::SeqCst), 2);

        drop(tx);
        worker.join().unwrap();
    }

    #[test]
    fn play_sound_command_errors_when_the_worker_stopped() {
        test_runtime().block_on(async {
            let (tx, rx) = tokio::sync::mpsc::channel::<PlaySoundRequest>(1);
            drop(rx);
            *PLAY_SOUND_TX.lock().await = Some(tx);
            assert_eq!(
                commands::play_sound(String::from("pebbles"), 1.0).await,
                Err(String::from("the sound playback worker is not running"))
            );
            *PLAY_SOUND_TX.lock().await = None;
            assert_eq!(
                commands::play_sound(String::from("pebbles"), 1.0).await,
                Err(String::from("sound playback is not initialized"))
            );
        });
    }
}
