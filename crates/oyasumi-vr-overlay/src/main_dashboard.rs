//! One offscreen NSH root on the UI thread, one SteamVR tab on the overlay thread.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};

use crate::runtime::MAIN_DASHBOARD_PIXELS;

static HOST_READY: AtomicBool = AtomicBool::new(false);
static VIEW: Mutex<Weak<DashboardView>> = Mutex::new(Weak::new());

/// An unmodified NSH host would show the second window on the desktop.
pub fn register_host() {
    HOST_READY.store(true, Ordering::Release);
}

pub fn visibility_sink(
    notify: impl Fn(bool) + Send + Sync + 'static,
) -> Option<Arc<dyn Fn(bool) + Send + Sync>> {
    HOST_READY
        .load(Ordering::Acquire)
        .then(|| Arc::new(notify) as Arc<dyn Fn(bool) + Send + Sync>)
}

#[derive(Debug, PartialEq)]
pub enum Input {
    Pointer {
        position: Option<[f32; 2]>,
        down: bool,
        scroll: f32,
    },
    Text(String),
    Key(u16),
    DismissKeyboard,
}

#[derive(Default)]
struct Frame {
    pixels: Vec<u8>,
    pending: bool,
    editor: Option<(u32, bool)>,
}

pub struct DashboardView {
    send: Box<dyn Fn(Input) + Send + Sync>,
    frame: Mutex<Frame>,
}

impl DashboardView {
    pub fn attach(send: impl Fn(Input) + Send + Sync + 'static) -> Arc<Self> {
        let view = Arc::new(Self {
            send: Box::new(send),
            frame: Mutex::default(),
        });
        *VIEW.lock().unwrap_or_else(|e| e.into_inner()) = Arc::downgrade(&view);
        view
    }

    /// Exchange storage rather than copying or queuing frames behind the compositor.
    pub fn present(&self, bgra: &mut Vec<u8>, editor: Option<(u32, bool)>) {
        let mut frame = self.frame.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::swap(&mut frame.pixels, bgra);
        frame.editor = editor;
        frame.pending = true;
    }

    fn take_frame(&self, pixels: &mut Vec<u8>) -> Option<Option<(u32, bool)>> {
        let mut frame = self.frame.lock().unwrap_or_else(|e| e.into_inner());
        if !std::mem::take(&mut frame.pending) {
            return None;
        }
        std::mem::swap(&mut frame.pixels, pixels);
        let editor = frame.editor;
        drop(frame);
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
        }
        Some(editor)
    }
}

fn key_event(text: Option<&str>) -> Option<Input> {
    let Some(text) = text else {
        return Some(Input::DismissKeyboard);
    };
    Some(Input::Key(match text {
        "\x08" => 0x08,
        "\t" => 0x09,
        "\r" | "\n" | "\r\n" => 0x0d,
        "\x1b[F" => 0x23,
        "\x1b[H" => 0x24,
        "\x1b[D" => 0x25,
        "\x1b[A" => 0x26,
        "\x1b[C" => 0x27,
        "\x1b[B" => 0x28,
        "\x7f" | "\x1b[3~" => 0x2e,
        _ if text.is_empty() || text.chars().any(char::is_control) => return None,
        _ => return Some(Input::Text(text.to_owned())),
    }))
}

#[derive(Default)]
pub(crate) struct MainDashboard {
    position: Option<[f32; 2]>,
    down: bool,
    #[cfg(all(windows, feature = "panel"))]
    rgba: Vec<u8>,
    #[cfg(all(windows, feature = "panel"))]
    editor: Option<(u32, bool)>,
    #[cfg(all(windows, feature = "panel"))]
    ready: bool,
}

impl MainDashboard {
    fn point(&mut self, view: &DashboardView, point: Option<[f32; 2]>, down: bool, scroll: f32) {
        let down = point.is_some() && down;
        if self.position == point && self.down == down && scroll == 0.0 {
            return;
        }
        self.position = point;
        self.down = down;
        let [w, h] = MAIN_DASHBOARD_PIXELS.map(|n| n as f32);
        let position = point.map(|[x, y]| [(x * w).min(w - 1.0), (y * h).min(h - 1.0)]);
        (view.send)(Input::Pointer {
            position,
            down,
            scroll,
        });
    }

    #[cfg(all(windows, feature = "panel"))]
    pub(crate) fn new() -> Self {
        Self::default()
    }

    #[cfg(all(windows, feature = "panel"))]
    pub(crate) fn tick(
        &mut self,
        tab: &mut openvr_overlay::OverlaySurfaceHandle,
        uploader: &mut openvr_overlay::D3d11Uploader,
    ) -> Result<(), String> {
        let scale = MAIN_DASHBOARD_PIXELS.map(|n| n as f32);
        let view = VIEW.lock().unwrap_or_else(|e| e.into_inner()).upgrade();
        let Some(view) = view else {
            tab.poll_dashboard_input(false, scale, |_| {});
            return Ok(());
        };
        let (ray, scroll) = tab.poll_dashboard_input(self.ready, scale, |text| {
            if self.editor.is_some()
                && let Some(event) = key_event(text)
            {
                (view.send)(event);
            }
        });
        if self.ready {
            self.point(
                &view,
                ray.and_then(|r| r.point),
                ray.is_some_and(|r| r.down),
                scroll,
            );
        }
        if let Some(editor) = view.take_frame(&mut self.rgba) {
            if !self.ready {
                tab.set_mouse_scale(scale)?;
            }
            let texture = uploader.upload_rgba_single(&self.rgba, tab.submitted_texture())?;
            tab.set_texture(texture)?;
            self.ready = true;
            if self.editor != editor {
                self.editor = editor;
                match editor {
                    Some((_, password)) => tab.show_keyboard(c"OyasumiVR", password)?,
                    None => tab.hide_keyboard(),
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tab_takes_only_the_latest_frame_and_releases_the_root() {
        let input = Arc::new(Mutex::new(Vec::new()));
        let captured = Arc::clone(&input);
        let view = DashboardView::attach(move |event| captured.lock().unwrap().push(event));
        let mut pixels = Vec::new();
        view.present(&mut vec![1, 2, 3, 4], None);
        view.present(&mut vec![21, 22, 23, 255], Some((42, true)));
        assert_eq!(view.take_frame(&mut pixels), Some(Some((42, true))));
        assert_eq!(pixels, [23, 22, 21, 255]);
        assert_eq!(view.take_frame(&mut pixels), None);
        let mut tab = MainDashboard::default();
        tab.point(&view, Some([0.5, 0.25]), true, 0.0);
        tab.point(&view, Some([0.5, 0.25]), true, 0.0);
        tab.point(&view, None, true, 0.0);
        assert_eq!(
            *input.lock().unwrap(),
            [
                Input::Pointer {
                    position: Some([560.0, 189.0]),
                    down: true,
                    scroll: 0.0
                },
                Input::Pointer {
                    position: None,
                    down: false,
                    scroll: 0.0
                },
            ]
        );
        drop(view);
        assert!(VIEW.lock().unwrap().upgrade().is_none());
    }

    #[test]
    fn keyboard_distinguishes_editing_from_text_and_dismissal() {
        assert_eq!(key_event(Some("\x1b[3~")), Some(Input::Key(46)));
        assert_eq!(key_event(Some("\r\n")), Some(Input::Key(13)));
        assert_eq!(key_event(Some("文")), Some(Input::Text("文".into())));
        assert_eq!(key_event(None), Some(Input::DismissKeyboard));
    }
}
