//! PNG and SVG image loader for `nsh_overlay::Surface::set_image_loader`.
//!
//! Decodes embedded OyasumiVR overlay PNG assets, `data:image/png;base64,...`,
//! `data:image/svg+xml` (both base64 and percent-encoded UTF-8), and local PNG/SVG files
//! into premultiplied RGBA8 [`tiny_skia::Pixmap`]s.

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
use std::path::Path;

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

/// Embedded overlay PNG assets bundled in `assets/overlay/`.
pub const ASSET_MIC_MUTE_PNG: &[u8] = include_bytes!("../../../assets/overlay/mic_mute.png");
pub const ASSET_MIC_UNMUTE_PNG: &[u8] = include_bytes!("../../../assets/overlay/mic_unmute.png");
pub const ASSET_POINTER_PNG: &[u8] = include_bytes!("../../../assets/overlay/pointer.png");
pub const ASSET_LOGO_PNG: &[u8] = include_bytes!("../../../assets/overlay/logo.png");
pub const ASSET_LOGO_ICON_PNG: &[u8] = include_bytes!("../../../assets/overlay/logo_icon.png");
pub const ASSET_ICON_CONTROLLER_PNG: &[u8] =
    include_bytes!("../../../assets/overlay/icon_controller.png");
pub const ASSET_ICON_DEVICE_CONTROL_PNG: &[u8] =
    include_bytes!("../../../assets/overlay/icon_device_control.png");
pub const ASSET_ICON_LIGHTHOUSE_PNG: &[u8] =
    include_bytes!("../../../assets/overlay/icon_lighthouse.png");
pub const ASSET_ICON_TRACKER_PNG: &[u8] =
    include_bytes!("../../../assets/overlay/icon_tracker.png");

/// Look up a bundled overlay PNG asset by name or URI suffix.
pub fn bundled_overlay_asset(uri: &str) -> Option<&'static [u8]> {
    let trimmed = uri
        .strip_prefix("asset:/overlay/")
        .or_else(|| uri.strip_prefix("asset://overlay/"))
        .or_else(|| uri.strip_prefix("oyasumi:/overlay/"))
        .or_else(|| uri.strip_prefix("oyasumi:/"))
        .or_else(|| uri.strip_prefix("assets/overlay/"))
        .or_else(|| uri.strip_prefix("/assets/overlay/"))
        .unwrap_or(uri);
    match trimmed {
        "mic_mute.png" => Some(ASSET_MIC_MUTE_PNG),
        "mic_unmute.png" => Some(ASSET_MIC_UNMUTE_PNG),
        "pointer.png" => Some(ASSET_POINTER_PNG),
        "logo.png" => Some(ASSET_LOGO_PNG),
        "logo_icon.png" => Some(ASSET_LOGO_ICON_PNG),
        "icon_controller.png" => Some(ASSET_ICON_CONTROLLER_PNG),
        "icon_device_control.png" => Some(ASSET_ICON_DEVICE_CONTROL_PNG),
        "icon_lighthouse.png" => Some(ASSET_ICON_LIGHTHOUSE_PNG),
        "icon_tracker.png" => Some(ASSET_ICON_TRACKER_PNG),
        _ => None,
    }
}

/// Decode standard RFC 4648 base64 (ignoring ASCII whitespace).
pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut vals = Vec::with_capacity(input.len());
    let mut pad = 0usize;
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            pad += 1;
            continue;
        }
        if pad > 0 {
            return Err("unexpected base64 data after padding".into());
        }
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return Err(format!("invalid base64 byte: 0x{b:02x}")),
        };
        vals.push(v);
    }
    if pad > 2 || (!(vals.len() + pad).is_multiple_of(4) && pad != 0) {
        return Err("invalid base64 padding".into());
    }
    if vals.len() % 4 == 1 {
        return Err("invalid base64 length".into());
    }
    let mut out = Vec::with_capacity((vals.len() * 3) / 4);
    let (chunks, remainder) = vals.as_chunks::<4>();
    for chunk in chunks {
        let n = (u32::from(chunk[0]) << 18)
            | (u32::from(chunk[1]) << 12)
            | (u32::from(chunk[2]) << 6)
            | u32::from(chunk[3]);
        out.push((n >> 16) as u8);
        out.push((n >> 8) as u8);
        out.push(n as u8);
    }
    match remainder {
        [] => {}
        [a, b] => {
            let n = (u32::from(*a) << 18) | (u32::from(*b) << 12);
            out.push((n >> 16) as u8);
        }
        [a, b, c] => {
            let n = (u32::from(*a) << 18) | (u32::from(*b) << 12) | (u32::from(*c) << 6);
            out.push((n >> 16) as u8);
            out.push((n >> 8) as u8);
        }
        _ => unreachable!(),
    }
    Ok(out)
}

/// Percent-decode a URI payload into raw bytes.
pub fn percent_decode(input: &str) -> Result<Vec<u8>, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("truncated percent escape in URI".into());
            }
            let hi = hex_nibble(bytes[i + 1])
                .ok_or_else(|| "invalid hex digit in percent escape".to_string())?;
            let lo = hex_nibble(bytes[i + 2])
                .ok_or_else(|| "invalid hex digit in percent escape".to_string())?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    Ok(out)
}

#[inline]
fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Decode a PNG byte slice into a premultiplied [`tiny_skia::Pixmap`].
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub fn decode_png(bytes: &[u8]) -> Result<tiny_skia::Pixmap, String> {
    tiny_skia::Pixmap::decode_png(bytes).map_err(|e| format!("decode PNG: {e}"))
}

/// Render an SVG document into a premultiplied [`tiny_skia::Pixmap`].
///
/// Small icon SVGs (e.g. `24x24` viewBox) are rasterized at least `128px` on their longer side
/// so VR overlay scaling stays sharp, while bounding output to `2048px` per side.
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub fn decode_svg(bytes: &[u8]) -> Result<tiny_skia::Pixmap, String> {
    decode_svg_scaled(bytes, 128, 2048)
}

/// Render an SVG document into a premultiplied [`tiny_skia::Pixmap`] with configurable
/// minimum and maximum side bounds in pixels.
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub fn decode_svg_scaled(
    bytes: &[u8],
    min_side: u32,
    max_side: u32,
) -> Result<tiny_skia::Pixmap, String> {
    if max_side == 0 {
        return Err("invalid SVG max_side".into());
    }
    let options = resvg::usvg::Options::default();
    let tree =
        resvg::usvg::Tree::from_data(bytes, &options).map_err(|e| format!("parse SVG: {e}"))?;
    let size = tree.size();
    let src_w = size.width();
    let src_h = size.height();
    if !src_w.is_finite() || !src_h.is_finite() || src_w <= 0.0 || src_h <= 0.0 {
        return Err("SVG has non-positive dimensions".into());
    }
    let longest = src_w.max(src_h);
    let scale = if min_side > 0 && longest < min_side as f32 {
        min_side as f32 / longest
    } else if longest > max_side as f32 {
        max_side as f32 / longest
    } else {
        1.0
    };
    let width = ((src_w * scale).round() as u32).clamp(1, max_side);
    let height = ((src_h * scale).round() as u32).clamp(1, max_side);
    let mut rendered = resvg::tiny_skia::Pixmap::new(width, height)
        .ok_or_else(|| format!("allocate {width}x{height} SVG pixmap"))?;
    let sx = width as f32 / src_w;
    let sy = height as f32 / src_h;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(sx, sy),
        &mut rendered.as_mut(),
    );
    let int_size = tiny_skia::IntSize::from_wh(rendered.width(), rendered.height())
        .ok_or_else(|| "invalid rendered SVG size".to_string())?;
    tiny_skia::Pixmap::from_vec(rendered.take(), int_size)
        .ok_or_else(|| "convert rendered SVG buffer to Pixmap".to_string())
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
fn decode_data_uri(uri: &str) -> Result<tiny_skia::Pixmap, String> {
    let rest = uri
        .strip_prefix("data:")
        .ok_or_else(|| "not a data URI".to_string())?;
    let (meta, payload) = rest
        .split_once(',')
        .ok_or_else(|| "malformed data URI: missing comma".to_string())?;
    let meta_lower = meta.to_ascii_lowercase();
    let is_base64 = meta_lower.split(';').any(|part| part.trim() == "base64");
    let mime = meta_lower.split(';').next().unwrap_or("").trim();
    let bytes = if is_base64 {
        decode_base64(payload)?
    } else {
        percent_decode(payload)?
    };
    match mime {
        "image/png" => decode_png(&bytes),
        "image/svg+xml" => decode_svg(&bytes),
        other => Err(format!("unsupported data URI media type: {other}")),
    }
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
fn decode_auto(bytes: &[u8], hint_svg: bool) -> Result<tiny_skia::Pixmap, String> {
    if bytes.starts_with(PNG_MAGIC) {
        return decode_png(bytes);
    }
    if hint_svg || looks_like_svg(bytes) {
        return decode_svg(bytes);
    }
    decode_png(bytes)
        .or_else(|png_err| decode_svg(bytes).map_err(|svg_err| format!("{png_err}; {svg_err}")))
}

#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
fn looks_like_svg(bytes: &[u8]) -> bool {
    let trimmed = bytes
        .iter()
        .position(|b| !b.is_ascii_whitespace())
        .map_or(&[][..], |idx| &bytes[idx..]);
    trimmed.starts_with(b"<svg") || trimmed.starts_with(b"<?xml")
}

/// Loader function compatible with [`nsh_overlay::Surface::set_image_loader`].
///
/// Supports:
/// - `data:image/png;base64,...`
/// - `data:image/svg+xml;base64,...` and `data:image/svg+xml;utf8,...` / `data:image/svg+xml,...`
/// - Embedded overlay PNG assets (`asset:/overlay/<name>.png`, `oyasumi:/<name>.png`, `<name>.png`)
/// - `file://...` and local filesystem paths to `.png` or `.svg` files
#[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
pub fn load_image(uri: &str) -> Result<tiny_skia::Pixmap, String> {
    if uri.starts_with("data:") {
        return decode_data_uri(uri);
    }
    if let Some(embedded) = bundled_overlay_asset(uri) {
        return decode_png(embedded);
    }
    let path_str = if let Some(file_path) = uri.strip_prefix("file://") {
        let decoded = percent_decode(file_path)?;
        String::from_utf8(decoded).map_err(|e| format!("invalid UTF-8 file URI: {e}"))?
    } else {
        uri.to_owned()
    };
    let path = Path::new(&path_str);
    let bytes = std::fs::read(path).map_err(|e| format!("read image {}: {e}", path.display()))?;
    let hint_svg = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"));
    decode_auto(&bytes, hint_svg)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_and_percent_decoders_handle_valid_and_invalid_inputs() {
        assert_eq!(decode_base64("SGVsbG8=").unwrap(), b"Hello");
        assert_eq!(decode_base64("SGVsbG8gV29ybGQ=").unwrap(), b"Hello World");
        assert_eq!(decode_base64("YQ==").unwrap(), b"a");
        assert_eq!(decode_base64("YWI=").unwrap(), b"ab");
        assert!(decode_base64("!!!").is_err());
        assert!(decode_base64("A").is_err());

        assert_eq!(
            percent_decode("%3Csvg%20width%3D%2210%22%3E%3C%2Fsvg%3E").unwrap(),
            b"<svg width=\"10\"></svg>"
        );
        assert!(percent_decode("abc%2").is_err());
        assert!(percent_decode("abc%ZZ").is_err());
    }

    #[cfg(all(feature = "panel", any(windows, target_os = "linux")))]
    #[test]
    fn loads_embedded_png_and_data_uri_svg_and_bundled_svg_files() {
        let mute = load_image("asset:/overlay/mic_mute.png").unwrap();
        assert!(mute.width() > 0 && mute.height() > 0);
        assert!(mute.data().iter().any(|&b| b != 0));

        let unmute = load_image("oyasumi:/mic_unmute.png").unwrap();
        assert_eq!(
            (unmute.width(), unmute.height()),
            (mute.width(), mute.height())
        );

        let svg_uri = "data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2224%22%20height%3D%2224%22%3E%3Crect%20width%3D%2224%22%20height%3D%2224%22%20fill%3D%22%23ff0000%22%2F%3E%3C%2Fsvg%3E";
        let svg_pix = load_image(svg_uri).unwrap();
        assert_eq!((svg_pix.width(), svg_pix.height()), (128, 128));
        let center = svg_pix.pixel(64, 64).unwrap();
        assert_eq!(
            (center.red(), center.green(), center.blue(), center.alpha()),
            (255, 0, 0, 255)
        );

        let svg_b64 = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiI+PGNpcmNsZSBjeD0iOCIgY3k9IjgiIHI9IjgiIGZpbGw9IiMwMGZmMDAiLz48L3N2Zz4=";
        let circle = load_image(svg_b64).unwrap();
        let px = circle.pixel(64, 64).unwrap();
        assert_eq!(
            (px.red(), px.green(), px.blue(), px.alpha()),
            (0, 255, 0, 255)
        );

        let repo_svg = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/icons/bed.svg");
        if repo_svg.exists() {
            let icon = load_image(repo_svg.to_str().unwrap()).unwrap();
            assert!(icon.width() >= 64 && icon.height() >= 64);
        }

        assert!(load_image("data:image/jpeg;base64,AAAA").is_err());
        assert!(load_image("nonexistent_asset_file.png").is_err());
    }
}
