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

#[derive(Deserialize)]
struct ThaiReadings {
    readings: Vec<String>,
}

#[tauri::command]
async fn thai_pronunciations(
    client: tauri::State<'_, Client>,
    address: String,
    model: String,
    phrases: Vec<String>,
) -> Result<Vec<String>, String> {
    if phrases.is_empty() {
        return Ok(Vec::new());
    }

    let input = serde_json::to_string(&phrases).map_err(|_| "เตรียมข้อความสำหรับถอดเสียงอ่านไม่ได้")?;
    let request = serde_json::json!({
        "model": model.trim(),
        "stream": false,
        "options": {"temperature": 0},
        "format": {
            "type": "object",
            "properties": {"readings": {"type": "array", "items": {"type": "string"}, "minItems": phrases.len(), "maxItems": phrases.len()}},
            "required": ["readings"]
        },
        "messages": [
            {"role": "system", "content": "Transcribe each English string as it sounds using Thai script. Do not translate meaning. Keep exactly one Thai reading for each input string in the same order. Example: [Hello world, GitHub, ready when you are] becomes readings [เฮลโล เวิลด์, กิตฮับ, เรดดี เว็น ยู อาร์]. Output only the JSON object with key readings."},
            {"role": "user", "content": input}
        ]
    });

    let response = client
        .post(endpoint(&address, "chat")?)
        .timeout(Duration::from_secs(35))
        .json(&request)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(ollama_error)?
        .json::<ChatResponse>()
        .await
        .map_err(ollama_error)?;
    let readings = serde_json::from_str::<ThaiReadings>(&response.message.content)
        .map_err(|_| "Ollama ส่งคำอ่านภาษาไทยในรูปแบบที่ใช้ไม่ได้")?
        .readings;
    if readings.len() != phrases.len()
        || readings.iter().any(|reading| {
            !reading
                .chars()
                .any(|character| ('\u{0E01}'..='\u{0E5B}').contains(&character))
                || reading.chars().any(|character| {
                    character.is_alphabetic() && !('\u{0E01}'..='\u{0E5B}').contains(&character)
                })
        })
    {
        return Err("Ollama ถอดคำอ่านภาษาไทยได้ไม่ครบ ลองใช้โมเดลอื่นในหน้าตั้งค่า".into());
    }
    Ok(readings)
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
            thai_pronunciations,
            transcription::transcribe,
            transcription::microphone_permission
        ])
        .run(tauri::generate_context!())
        .expect("failed to start LYLA");
}
