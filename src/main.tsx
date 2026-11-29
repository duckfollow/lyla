import { invoke } from "@tauri-apps/api/core";
import { ArrowUp, AudioLines, Code2, Lightbulb, Mic, Plug, RotateCcw, Settings, Sparkles, Square, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { neutralThai } from "./neutralThai";
import { playVoice } from "./voicePlayback";
import { drawVoiceWaveform } from "./voiceWaveform";
import { useMicrophone } from "./useMicrophone";
import "./style.css";

const defaults = {
  address: "http://localhost:11434",
  model: "llama3.2:latest",
};

const suggestions = [
  { label: "ช่วยคิดไอเดีย", prompt: "ช่วยคิดไอเดียสำหรับโปรเจกต์ใหม่หน่อย", icon: Lightbulb },
  { label: "ช่วยดูโค้ด", prompt: "ช่วยดูโค้ดนี้และอธิบายสิ่งที่ควรปรับให้หน่อย", icon: Code2 },
];

const phaseLabels = {
  idle: "พร้อมคุย",
  requesting: "กำลังเปิดไมโครโฟน…",
  recording: "กำลังฟัง…",
  transcribing: "กำลังถอดเสียง…",
  thinking: "กำลังคิด…",
  preparingVoice: "กำลังสร้างเสียง…",
  speaking: "กำลังอ่านคำตอบ…",
  ready: "พร้อมคุย",
  error: "เกิดข้อผิดพลาด",
};

function followPointer(event: PointerEvent<HTMLDivElement>) {
  if (event.pointerType === "touch") return;
  const face = event.currentTarget;
  const bounds = face.getBoundingClientRect();
  const range = Math.min(14, bounds.width * 0.07);
  const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
  const y = (event.clientY - bounds.top) / bounds.height * 2 - 1;
  face.style.setProperty("--gaze-x", `${Math.max(-1, Math.min(1, x)) * range}px`);
  face.style.setProperty("--gaze-y", `${Math.max(-1, Math.min(1, y)) * range * 0.6}px`);
}

function resetGaze(event: PointerEvent<HTMLDivElement>) {
  event.currentTarget.style.removeProperty("--gaze-x");
  event.currentTarget.style.removeProperty("--gaze-y");
}

function App() {
  const [address, setAddress] = useState(() => localStorage.getItem("address") ?? defaults.address);
  const [model, setModel] = useState(() => localStorage.getItem("model") ?? defaults.model);
  const [readAloud, setReadAloud] = useState(() => localStorage.getItem("readAloud") !== "false");
  const [playing, setPlaying] = useState(false);
  const [voiceAction, setVoiceAction] = useState<"preview" | "replay" | null>(null);
  const voiceBusy = voiceAction !== null;
  const [voiceStatus, setVoiceStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [turn, setTurn] = useState(0);
  const settings = useRef<HTMLDialogElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const waveform = useRef<HTMLCanvasElement>(null);
  const eyes = useRef<HTMLDivElement>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const replyAudio = useRef(new Map<string, ArrayBuffer>());

  const microphone = useMicrophone((text) => {
    setDraft((previous) => previous.trim() ? `${previous.trim()} ${text}` : text);
  });
  const usingMicrophone = microphone.phase !== "idle";
  const phase = usingMicrophone ? microphone.phase : playing ? "speaking" :
    voiceBusy ? "preparingVoice" : busy ? (answer ? "preparingVoice" : "thinking") :
    error ? "error" : answer ? "ready" : "idle";

  useEffect(() => () => {
    const context = audioContext.current;
    audioContext.current = null;
    if (context && context.state !== "closed") void context.close().catch(() => {});
  }, []);

  function preparePlayback() {
    try {
      audioContext.current ??= new AudioContext();
      void audioContext.current.resume().catch(() => {});
    } catch {
      // Keep direct audio playback if this WebView lacks Web Audio.
    }
    return {
      context: audioContext.current,
      address,
      model,
      onPlaying: setPlaying,
      onBlink: () => eyes.current?.animate(
        [{ transform: "scaleY(1)" }, { transform: "scaleY(.13)", offset: .42 }, { transform: "scaleY(1)" }],
        { duration: 190, easing: "ease-in-out" },
      ),
      onWaveform: (samples: Uint8Array | null) => drawVoiceWaveform(waveform.current, samples),
    };
  }

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [question, answer, error]);

  useEffect(() => {
    localStorage.setItem("address", address);
    localStorage.setItem("model", model);
    localStorage.setItem("readAloud", String(readAloud));
  }, [address, model, readAloud]);

  async function checkConnection() {
    setChecking(true);
    setStatus("กำลังตรวจสอบ…");
    try {
      const models = await invoke<string[]>("list_models", { address });
      setStatus(models.includes(model.trim())
        ? `เชื่อมต่อแล้ว · ${model.trim()}`
        : models.length
          ? `โมเดลที่มีในเครื่อง · ${models.join(", ")}`
          : "เชื่อมต่อแล้ว แต่ยังไม่มีโมเดล");
    } catch (cause) {
      setStatus(String(cause));
    } finally {
      setChecking(false);
    }
  }

  async function previewVoice() {
    const playback = preparePlayback();
    setVoiceAction("preview");
    setVoiceStatus("");
    try {
      await playVoice("สวัสดีค่ะ มีอะไรให้ฉันช่วยบ้างนะ. Ready when you are!", playback);
    } catch (cause) {
      setVoiceStatus(String(cause));
    } finally {
      setVoiceAction(null);
    }
  }

  async function replayReply() {
    if (!answer || busy || voiceBusy || usingMicrophone) return;
    const playback = preparePlayback();
    setVoiceAction("replay");
    setError("");
    try {
      await playVoice(answer, playback, replyAudio.current);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setVoiceAction(null);
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy || voiceBusy || usingMicrophone) return;
    const playback = readAloud ? preparePlayback() : null;
    setBusy(true);
    setTurn((previous) => previous + 1);
    setQuestion(text);
    setAnswer("");
    replyAudio.current.clear();
    setError("");
    setVoiceStatus("");
    try {
      const response = await invoke<string>("ask", { address, model, text });
      const reply = neutralThai(response).trim() || "รับทราบ";
      setAnswer(reply);
      setDraft("");
      if (playback) await playVoice(reply, playback, replyAudio.current);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="workspace">
      <header className="topbar">
        <div className="wordmark">
          <span className="brand-icon"><AudioLines aria-hidden="true" /></span>
          <h1>LYLA</h1>
        </div>
        <button type="button" className="secondary settings-trigger"
          onClick={() => settings.current?.showModal()}>
          <Settings aria-hidden="true" /> ตั้งค่า
        </button>
      </header>

      <div className="layout">
        <aside className="presence" aria-label="สถานะ LYLA">
          <div className="presence-top">
            <AudioLines aria-hidden="true" />
            <span role="status" className="presence-status" data-phase={phase}>
              <span className="status-dot" aria-hidden="true" />{phaseLabels[phase]}
            </span>
          </div>
          <div className="display">
            <div className="face" data-phase={phase} aria-hidden="true"
              onPointerMove={followPointer} onPointerLeave={resetGaze} onPointerCancel={resetGaze}>
              <div className="gaze"><div className="eyes" ref={eyes}><span /><span /></div></div>
              <canvas className="voice-waveform" ref={waveform} width={240} height={54} />
              <div className="face-signal"><span /><span /><span /><span /><span /></div>
            </div>
          </div>
          <div className="presence-bottom">
            <span title={model}>{model || "ยังไม่ได้เลือกโมเดล"}</span>
            <Volume2 aria-hidden="true" data-muted={!readAloud} />
          </div>
        </aside>

        <section className="chat" aria-label="แชตกับ LYLA">
          <div className="conversation" ref={transcript} role="log" aria-label="การสนทนา">
            {!question && (
              <div className="welcome">
                <span className="welcome-icon"><Sparkles aria-hidden="true" /></span>
                <h2>วันนี้ให้ไลล่าช่วยอะไรดี?</h2>
                <p>พิมพ์ข้อความหรือกดไมค์เพื่อคุยกับไลล่า</p>
                <div className="suggestions">
                  {suggestions.map(({ label, prompt, icon: Icon }) => (
                    <button type="button" className="secondary" key={label}
                      disabled={usingMicrophone || busy || voiceBusy}
                      onClick={() => { setDraft(prompt); composer.current?.focus(); }}>
                      <Icon aria-hidden="true" />{label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {question && <article className="message user-message" key={`question-${turn}`}><h3>เธอ</h3><p>{question}</p></article>}
            {answer && <article className="message assistant-message" key={`answer-${turn}`}><h3>LYLA</h3><p>{answer}</p>
              <button type="button" className="replay" onClick={replayReply}
                disabled={busy || voiceBusy || usingMicrophone}>
                <RotateCcw aria-hidden="true" />{voiceAction === "replay" ? "กำลังเล่นซ้ำ…" : "เล่นซ้ำ"}
              </button>
            </article>}
            {error && <p role="alert" className="error">{error}</p>}
          </div>

          <div className="composer-area">
            <form onSubmit={send} className="composer">
              <textarea ref={composer} rows={2} aria-label="ข้อความถึง LYLA" placeholder="เขียนข้อความถึง LYLA…"
                value={draft} onChange={(event) => setDraft(event.target.value)}
                disabled={busy || voiceBusy || usingMicrophone}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }} />
              <div className="composer-actions">
                <button type="button" className="secondary microphone" aria-pressed={microphone.phase === "recording"}
                  disabled={busy || voiceBusy || microphone.phase === "requesting" || microphone.phase === "transcribing"}
                  onClick={microphone.toggle}>
                  {microphone.phase === "recording" ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
                  {microphone.phase === "recording" ? "หยุดไมค์" : "กดพูด"}
                </button>
                <button className="primary" disabled={busy || voiceBusy || usingMicrophone || !draft.trim()}>
                  ส่ง <ArrowUp aria-hidden="true" />
                </button>
              </div>
            </form>
            {microphone.error && <p className="error" role="alert">{microphone.error}</p>}
          </div>
        </section>
      </div>

      <dialog className="settings-panel" ref={settings} aria-labelledby="settings-title">
        <header className="settings-header">
          <h2 id="settings-title">การตั้งค่า</h2>
          <button type="button" className="secondary icon-button" aria-label="ปิดการตั้งค่า"
            onClick={() => settings.current?.close()}><X aria-hidden="true" /></button>
        </header>
        <fieldset disabled={checking}>
          <legend>Ollama</legend>
          <label>URL ของ Ollama
            <input value={address} onChange={(event) => { setAddress(event.target.value); setStatus(""); }} />
          </label>
          <label>ชื่อโมเดล
            <input value={model} onChange={(event) => { setModel(event.target.value); setStatus(""); }} />
          </label>
          <button type="button" className="secondary" onClick={checkConnection}>
            <Plug aria-hidden="true" />ทดสอบการเชื่อมต่อ
          </button>
          {status && <p role="status">{status}</p>}
        </fieldset>
        <fieldset>
          <legend>เสียงของ LYLA</legend>
          <label className="checkbox"><input type="checkbox" checked={readAloud}
            onChange={(event) => setReadAloud(event.target.checked)} /> อ่านคำตอบออกเสียง</label>
          <button type="button" className="secondary" onClick={previewVoice} disabled={busy || voiceBusy || usingMicrophone}>
            <Volume2 aria-hidden="true" />{voiceAction === "preview" ? "กำลังเล่นตัวอย่าง…" : "ลองฟังเสียง LYLA"}
          </button>
          {voiceStatus && <p role="status">{voiceStatus}</p>}
        </fieldset>
      </dialog>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
