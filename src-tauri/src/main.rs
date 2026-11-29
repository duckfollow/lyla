mod transcription;

use std::{process::Stdio, time::Duration};

use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};

#[derive(Deserialize)]
struct Model {
    name: String,
}

#[derive(Deserialize)]
struct Tags {
    models: Vec<Model>,
}

#[derive(Serialize)]
struct Prompt<'a> {
    role: &'a str,
    content: &'a str,
}

#[derive(Serialize)]
struct ChatRequest<'a> {
    model: &'a str,
    messages: [Prompt<'a>; 2],
    stream: bool,
}

#[derive(Deserialize)]
struct ChatResponse {
    message: Answer,
}

#[derive(Deserialize)]
struct Answer {
    content: String,
}

fn endpoint(address: &str, action: &str) -> Result<Url, String> {
    let mut url = Url::parse(address.trim()).map_err(|_| "URL ของ Ollama ไม่ถูกต้อง")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("ใส่ URL ของ Ollama เช่น http://localhost:11434".into());
    }
    url.path_segments_mut()
        .map_err(|_| "URL ของ Ollama ไม่ถูกต้อง")?
        .pop_if_empty()
        .extend(["api", action]);
    Ok(url)
}

fn ollama_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "Ollama ใช้เวลาตอบนานเกินไป".into()
    } else if error.status() == Some(reqwest::StatusCode::NOT_FOUND) {
        "ไม่พบโมเดลหรือ API ตรวจสอบโมเดลและ URL ของ Ollama".into()
    } else if let Some(status) = error.status() {
        format!("Ollama ตอบกลับด้วยรหัส {}", status.as_u16())
    } else if error.is_decode() {
        "อ่านคำตอบจาก Ollama ไม่ได้".into()
    } else {
        "ติดต่อ Ollama ไม่ได้ ลองตรวจ URL และเปิด Ollama บน Mac".into()
    }
}

#[tauri::command]
async fn list_models(
    client: tauri::State<'_, Client>,
    address: String,
) -> Result<Vec<String>, String> {
    let tags = client
        .get(endpoint(&address, "tags")?)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(ollama_error)?
        .json::<Tags>()
        .await
        .map_err(ollama_error)?;
    Ok(tags.models.into_iter().map(|model| model.name).collect())
}

#[tauri::command]
async fn ask(
    client: tauri::State<'_, Client>,
    address: String,
    model: String,
    text: String,
) -> Result<String, String> {
    if text.trim().is_empty() || model.trim().is_empty() {
        return Err("กรอกข้อความและชื่อโมเดลก่อนส่ง".into());
    }
    let request = ChatRequest {
        model: model.trim(),
        messages: [
            Prompt {
                role: "system",
                content: include_str!("persona.txt"),
            },
            Prompt {
                role: "user",
                content: text.trim(),
            },
        ],
        stream: false,
    };
    let response = client
        .post(endpoint(&address, "chat")?)
        .timeout(Duration::from_secs(120))
        .json(&request)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(ollama_error)?
        .json::<ChatResponse>()
        .await
        .map_err(ollama_error)?;
    let answer = response.message.content.trim();
    if answer.is_empty() {
        return Err("Ollama ส่งคำตอบว่างกลับมา".into());
    }
    Ok(answer.into())
}

#[tauri::command]
async fn vachana_audio(
    app: tauri::AppHandle,
    text: String,
) -> Result<tauri::ipc::Response, String> {
    let input = text.trim();
    if input.is_empty() {
        return Err("ไม่มีข้อความสำหรับอ่านออกเสียง".into());
    }
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|_| "เปิดโฟลเดอร์ข้อมูลของ LYLA ไม่ได้")?
        .join("vachana");
    let python = directory.join("venv/bin/python");
    if !python.is_file()
        || !directory.join("voices/th_f_1.onnx").is_file()
        || !directory.join("voices/speaker_config.json").is_file()
    {
        return Err("ยังไม่ได้ติดตั้งเสียง Vachana รัน sh scripts/setup-voice.sh ในโฟลเดอร์โปรเจกต์".into());
    }

    let output = timeout(Duration::from_secs(60), async {
        let mut child = Command::new(python)
            .args(["-c", include_str!("vachana.py")])
            .current_dir(directory)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()?;
        let mut stdin = child.stdin.take().expect("piped child stdin");
        stdin.write_all(input.as_bytes()).await?;
        drop(stdin);
        child.wait_with_output().await
    })
    .await
    .map_err(|_| "Vachana ใช้เวลาสร้างเสียงนานเกินไป")?
    .map_err(|_| "เปิดตัวสังเคราะห์เสียง Vachana ไม่ได้")?;

    if !output.status.success() || !output.stdout.starts_with(b"RIFF") {
        eprintln!("Vachana: {}", String::from_utf8_lossy(&output.stderr));
        return Err("Vachana สร้างเสียงไม่สำเร็จ ลองตรวจการติดตั้งเสียง".into());
    }
    Ok(tauri::ipc::Response::new(output.stdout))
}

#[derive(Serialize)]
struct PhononSpeech<'a> {
    model: &'static str,
    voice: &'static str,
    response_format: &'static str,
    input: &'a str,
}

#[tauri::command]
async fn phonon_audio(
    client: tauri::State<'_, Client>,
    text: String,
) -> Result<tauri::ipc::Response, String> {
    let input = text.trim();
    if input.is_empty() || input.chars().count() > 4096 {
        return Err("ข้อความอยู่นอกช่วงความยาวที่ Phonon รองรับ".into());
    }

    let pcm = client
        .post("http://127.0.0.1:11434/v1/audio/speech")
        .timeout(Duration::from_secs(30))
        .json(&PhononSpeech {
            model: "phonon",
            voice: "Zoey",
            response_format: "pcm",
            input,
        })
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| {
            if error.status() == Some(reqwest::StatusCode::NOT_FOUND) {
                "ไม่พบ Phonon ใน Ollama ลองรัน ollama pull phonon".into()
            } else {
                ollama_error(error)
            }
        })?
        .bytes()
        .await
        .map_err(ollama_error)?;

    // Ollama returns mono 16-bit PCM at 24 kHz. WebKit expects a WAV container.
    let size = u32::try_from(pcm.len()).map_err(|_| "ไฟล์เสียง Phonon ใหญ่เกินไป")?;
    if size == 0 || size % 2 != 0 || size > u32::MAX - 36 {
        return Err("ข้อมูลเสียงจาก Phonon ไม่สมบูรณ์".into());
    }
    let mut wav = Vec::with_capacity(44 + pcm.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + size).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16_u32.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&24_000_u32.to_le_bytes());
    wav.extend_from_slice(&48_000_u32.to_le_bytes());
    wav.extend_from_slice(&2_u16.to_le_bytes());
    wav.extend_from_slice(&16_u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&size.to_le_bytes());
    wav.extend_from_slice(&pcm);
    Ok(tauri::ipc::Response::new(wav))
}

fn main() {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("failed to initialize Ollama HTTP client");
    tauri::Builder::default()
        .manage(client)
        .invoke_handler(tauri::generate_handler![
            list_models,
            ask,
            vachana_audio,
            phonon_audio,
            transcription::transcribe,
            transcription::microphone_permission
        ])
        .run(tauri::generate_context!())
        .expect("failed to start LYLA");
}
