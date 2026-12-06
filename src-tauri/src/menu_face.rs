use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use serde::Deserialize;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    AppHandle, Manager, Wry,
};

#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    #[default]
    Idle,
    Ready,
    Requesting,
    Recording,
    Transcribing,
    Thinking,
    Searching,
    PreparingVoice,
    Speaking,
    Error,
}

impl Phase {
    fn label(self) -> &'static str {
        match self {
            Self::Idle | Self::Ready => "พร้อมคุย",
            Self::Requesting => "กำลังเปิดไมโครโฟน",
            Self::Recording => "กำลังฟัง พูดได้เลย",
            Self::Transcribing => "กำลังถอดเสียง",
            Self::Thinking => "กำลังคิด",
            Self::Searching => "กำลังค้นเว็บ",
            Self::PreparingVoice => "กำลังสร้างเสียง",
            Self::Speaking => "กำลังพูด",
            Self::Error => "เกิดข้อผิดพลาด",
        }
    }
}

#[derive(Clone, Default, PartialEq)]
struct Appearance {
    phase: Phase,
    reduced_motion: bool,
    can_send: bool,
    preview: Arc<str>,
}

#[derive(Default)]
pub struct MenuFace(Mutex<Appearance>);

#[tauri::command]
pub fn set_menu_face(
    state: tauri::State<'_, MenuFace>,
    phase: Phase,
    reduced_motion: bool,
    can_send: bool,
    transcript: String,
) -> Result<(), String> {
    *state.0.lock().map_err(|error| error.to_string())? = Appearance {
        phase,
        reduced_motion,
        can_send,
        preview: transcript_preview(&transcript).into(),
    };
    Ok(())
}

fn transcript_preview(transcript: &str) -> String {
    const LIMIT: usize = 80;
    let normalized = transcript.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut characters = normalized.chars();
    let mut preview: String = characters.by_ref().take(LIMIT).collect();
    if characters.next().is_some() {
        preview.push('…');
    }
    preview
}

fn rounded_box(x: f32, y: f32, half_width: f32, half_height: f32, radius: f32) -> f32 {
    let dx = x.abs() - half_width + radius;
    let dy = y.abs() - half_height + radius;
    dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius
}

pub fn icon(phase: Phase, frame: usize, reduced_motion: bool) -> Image<'static> {
    const WIDTH: u32 = 44;
    const HEIGHT: u32 = 36;
    let frame = if reduced_motion { 0 } else { frame };
    let gaze = [
        0.0, 0.0, 0.0, -1.0, -2.0, -2.0, -1.0, 0.0, 0.0, 1.0, 2.0, 2.0, 1.0, 0.0, 0.0, 0.0,
    ];
    let shift = gaze[frame % gaze.len()];
    let blink = frame % gaze.len() == 15;
    let eye_height = match phase {
        Phase::Error => 1.3,
        _ if blink => 0.8,
        Phase::Requesting | Phase::Recording => 4.3,
        _ => 3.1,
    };
    let eye_y = match phase {
        Phase::Thinking | Phase::Searching => -3.0,
        Phase::Speaking | Phase::PreparingVoice => -2.5,
        _ => 0.0,
    };
    let speaking_height = [1.1, 2.3, 1.2, 1.8][frame % 4];

    let mut rgba = Vec::with_capacity((WIDTH * HEIGHT * 4) as usize);
    for row in 0..HEIGHT {
        for column in 0..WIDTH {
            let x = column as f32 + 0.5 - WIDTH as f32 / 2.0;
            let y = row as f32 + 0.5 - HEIGHT as f32 / 2.0;
            let outline = rounded_box(x, y, 19.5, 14.0, 8.5).abs() - 0.9;
            let eye_x = ((x - shift).abs() - 5.6).abs();
            let eyes = rounded_box(eye_x, y - eye_y, 2.0, eye_height, 0.8);
            let mark = match phase {
                Phase::Speaking => rounded_box(x, y - 6.0, 5.1, speaking_height, 1.0),
                Phase::Requesting | Phase::Recording => x.hypot(y - 7.5) - 1.5,
                Phase::Thinking
                | Phase::Searching
                | Phase::Transcribing
                | Phase::PreparingVoice => {
                    let dot = ((frame % 3) as f32 - 1.0) * 4.0;
                    (x - dot).hypot(y - 6.0) - 1.1
                }
                Phase::Error => rounded_box(x, y - 6.0, 3.0, 1.0, 0.8),
                _ => f32::INFINITY,
            };
            let alpha = ((0.5 - outline.min(eyes).min(mark)).clamp(0.0, 1.0) * 255.0) as u8;
            rgba.extend_from_slice(&[255, 255, 255, alpha]);
        }
    }
    Image::new_owned(rgba, WIDTH, HEIGHT)
}

pub struct TrayItems {
    pub menu: Menu<Wry>,
    status: MenuItem<Wry>,
    talk: MenuItem<Wry>,
    review_separator: PredefinedMenuItem<Wry>,
    preview: MenuItem<Wry>,
    send: MenuItem<Wry>,
    edit: MenuItem<Wry>,
}

impl TrayItems {
    pub fn new(app: &AppHandle) -> tauri::Result<Self> {
        let status = MenuItem::with_id(app, "status", "LYLA · พร้อมคุย", false, None::<&str>)?;
        let talk = MenuItem::with_id(app, "talk", "เริ่มพูด", true, None::<&str>)?;
        let open = MenuItem::with_id(app, "open-chat", "เปิด LYLA", true, None::<&str>)?;
        let menu = Menu::with_items(
            app,
            &[
                &status,
                &PredefinedMenuItem::separator(app)?,
                &talk,
                &PredefinedMenuItem::separator(app)?,
                &open,
            ],
        )?;
        Ok(Self {
            menu,
            status,
            talk,
            review_separator: PredefinedMenuItem::separator(app)?,
            preview: MenuItem::new(app, "ข้อความที่ถอดได้", false, None::<&str>)?,
            send: MenuItem::with_id(app, "send-talk", "ส่งให้ LYLA", false, None::<&str>)?,
            edit: MenuItem::with_id(app, "edit-talk", "แก้ข้อความใน LYLA", false, None::<&str>)?,
        })
    }

    fn update(&self, current: &Appearance, previous: Option<&Appearance>) -> tauri::Result<()> {
        let has_transcript = !current.preview.is_empty();
        let had_transcript = previous.is_some_and(|value| !value.preview.is_empty());
        self.status.set_text(menu_status(current))?;
        self.talk.set_text(match current.phase {
            Phase::Recording => "หยุดและถอดเสียง",
            _ if has_transcript => "อัดใหม่",
            _ => "เริ่มพูด",
        })?;
        self.talk.set_enabled(matches!(
            current.phase,
            Phase::Idle | Phase::Ready | Phase::Error | Phase::Recording
        ))?;
        if has_transcript {
            self.preview
                .set_text(format!("“{}”", current.preview.replace('&', "&&")))?;
            self.send.set_enabled(current.can_send)?;
            self.edit.set_enabled(current.can_send)?;
            if !had_transcript {
                self.menu.insert_items(
                    &[
                        &self.review_separator,
                        &self.preview,
                        &self.send,
                        &self.edit,
                    ],
                    3,
                )?;
            }
        } else if had_transcript {
            self.menu.remove(&self.edit)?;
            self.menu.remove(&self.send)?;
            self.menu.remove(&self.preview)?;
            self.menu.remove(&self.review_separator)?;
        }
        Ok(())
    }
}

fn menu_status(appearance: &Appearance) -> String {
    let label = if appearance.can_send && !appearance.preview.is_empty() {
        "ตรวจข้อความก่อนส่ง"
    } else {
        appearance.phase.label()
    };
    format!("LYLA · {label}")
}

pub fn animate(app: AppHandle, items: TrayItems) {
    tauri::async_runtime::spawn(async move {
        let Some(tray) = app.tray_by_id("lyla") else {
            return;
        };
        let mut previous = Some(Appearance::default());
        let mut frame = 0;
        loop {
            let appearance = {
                let state = app.state::<MenuFace>();
                let Ok(value) = state.0.lock() else { break };
                value.clone()
            };
            let changed = previous.as_ref() != Some(&appearance);
            if changed {
                frame = 0;
                if let Err(error) = items.update(&appearance, previous.as_ref()) {
                    eprintln!("LYLA menu bar: {error}");
                }
                let _ = tray.set_tooltip(Some(menu_status(&appearance)));
            }
            if !appearance.reduced_motion || changed {
                let _ = tray.set_icon(Some(icon(
                    appearance.phase,
                    frame,
                    appearance.reduced_motion,
                )));
                frame = (frame + 1) % 48;
            }
            previous = Some(appearance);
            tokio::time::sleep(Duration::from_millis(210)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn menu_only_invites_review_when_a_transcript_can_be_sent() {
        let mut appearance = Appearance {
            phase: Phase::Transcribing,
            preview: Arc::from("งานพรุ่งนี้"),
            ..Appearance::default()
        };
        assert_eq!(menu_status(&appearance), "LYLA · กำลังถอดเสียง");
        appearance.can_send = true;
        assert_eq!(menu_status(&appearance), "LYLA · ตรวจข้อความก่อนส่ง");
    }

    #[test]
    fn transcript_preview_handles_thai_and_blank_text() {
        assert_eq!(
            transcript_preview("  เพิ่มนัด\n วันที่ 11 ธันวาคม  "),
            "เพิ่มนัด วันที่ 11 ธันวาคม"
        );
        assert_eq!(transcript_preview(" \n "), "");
        assert_eq!(
            transcript_preview(&"ก".repeat(81)),
            format!("{}…", "ก".repeat(80))
        );
    }

    #[test]
    fn icon_tracks_gaze_and_phase_and_respects_reduced_motion() {
        let idle = icon(Phase::Idle, 0, false);
        assert_ne!(idle.rgba(), icon(Phase::Idle, 4, false).rgba());
        assert_ne!(idle.rgba(), icon(Phase::Speaking, 0, false).rgba());
        assert_eq!(idle.rgba(), icon(Phase::Idle, 4, true).rgba());
        assert_eq!(idle.rgba()[3], 0);
        assert!(idle
            .rgba()
            .chunks_exact(4)
            .all(|pixel| pixel[..3] == [255; 3]));
    }
}
