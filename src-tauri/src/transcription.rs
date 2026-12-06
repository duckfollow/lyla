use std::{path::Path, time::Duration};

use tauri::{
    ipc::{InvokeBody, Request},
    Manager,
};
use tokio::{process::Command, time::timeout};

const THAI_CONTEXT: &str =
    "ไลล่า ช่วยเพิ่มนัดในปฏิทิน วันศุกร์บ่ายสองครึ่ง วันที่ 11 ธันวาคม งานมอเตอร์โชว์ วันนี้ พรุ่งนี้ แรม แบตเตอรี่";

#[tauri::command]
pub async fn microphone_permission() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_av_foundation::{AVCaptureDevice, AVMediaTypeAudio};

        let (send, mut receive) = tokio::sync::mpsc::unbounded_channel();
        {
            let callback = block2::RcBlock::new(move |granted: objc2::runtime::Bool| {
                let _ = send.send(granted.as_bool());
            });

            // AVFoundation copies the completion block and may call it off the main thread.
            unsafe {
                let audio = AVMediaTypeAudio.ok_or("macOS ไม่พบประเภทอุปกรณ์เสียง")?;
                AVCaptureDevice::requestAccessForMediaType_completionHandler(audio, &callback);
            }
        }
        let granted = receive
            .recv()
            .await
            .ok_or("macOS ไม่ส่งผลการขอสิทธิ์ไมโครโฟนกลับมา")?;
        if granted {
            return Ok(true);
        }
        if cfg!(debug_assertions) {
            return Err("macOS ปฏิเสธไมค์สำหรับ LYLA รุ่นพัฒนา ลองเปิด LYLA.app โดยตรงจาก Finder แล้วกดคุยอีกครั้ง".into());
        }
        Err("macOS ปฏิเสธไมค์สำหรับ LYLA.app ที่เปิดอยู่ ตรวจสิทธิ์ของแอปนี้ที่ System Settings → Privacy & Security → Microphone".into())
    }
    #[cfg(not(target_os = "macos"))]
    Ok(true)
}

#[tauri::command]
pub async fn transcribe(app: tauri::AppHandle, request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(audio) = request.body() else {
        return Err("อ่านข้อมูลเสียงไม่ได้".into());
    };
    if audio.is_empty() || audio.len() > 8 * 1024 * 1024 {
        return Err("ไม่มีเสียงบันทึก หรือไฟล์เสียงใหญ่เกินไป".into());
    }

    let models = app
        .path()
        .app_data_dir()
        .map_err(|_| "เปิดโฟลเดอร์ข้อมูลของ LYLA ไม่ได้")?
        .join("whisper");
    let model = ["ggml-small-q5_1.bin", "ggml-base.bin"]
        .map(|name| models.join(name))
        .into_iter()
        .find(|model| model.is_file());
    let executable = [
        "/opt/homebrew/bin/whisper-cli",
        "/usr/local/bin/whisper-cli",
    ]
    .into_iter()
    .find(|path| Path::new(path).is_file());
    let (Some(executable), Some(model)) = (executable, model) else {
        return Err("ยังไม่ได้ติดตั้งระบบถอดเสียง รัน sh scripts/setup-microphone.sh".into());
    };

    let directory = tempfile::tempdir().map_err(|_| "สร้างที่เก็บเสียงชั่วคราวไม่ได้")?;
    let recording = directory.path().join("recording.m4a");
    let wav = directory.path().join("recording.wav");
    let result = directory.path().join("transcript");
    tokio::fs::write(&recording, audio)
        .await
        .map_err(|_| "บันทึกเสียงชั่วคราวไม่ได้")?;
    let conversion = Command::new("/usr/bin/afconvert")
        .args(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1"])
        .arg(&recording)
        .arg(&wav)
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|_| "เปิดเครื่องมือแปลงเสียงไม่ได้")?;
    if !conversion.status.success() {
        return Err("แปลงเสียงจากไมโครโฟนไม่ได้ ลองบันทึกอีกครั้ง".into());
    }

    let output = timeout(
        Duration::from_secs(60),
        Command::new(executable)
            .arg("-m")
            .arg(model)
            .arg("--prompt")
            .arg(THAI_CONTEXT)
            .args(["-l", "th", "-np", "-otxt", "-of"])
            .arg(&result)
            .arg("-f")
            .arg(wav)
            .kill_on_drop(true)
            .output(),
    )
    .await
    .map_err(|_| "Whisper ใช้เวลาถอดเสียงนานเกินไป")?
    .map_err(|_| "เปิด Whisper ไม่ได้")?;
    if !output.status.success() {
        eprintln!("Whisper: {}", String::from_utf8_lossy(&output.stderr));
        return Err("Whisper ถอดเสียงไม่สำเร็จ".into());
    }

    let transcript = tokio::fs::read_to_string(result.with_extension("txt"))
        .await
        .map_err(|_| "อ่านผลถอดเสียงไม่ได้")?;
    let transcript = transcript.trim();
    if transcript.is_empty() {
        return Err("ยังไม่ได้ยินคำพูด ลองกดไมค์แล้วพูดอีกครั้ง".into());
    }
    Ok(transcript.into())
}
