import { invoke } from "@tauri-apps/api/core";
import { ArrowUp, AudioLines, BookOpen, CircleAlert, Code2, FileText, Globe, Lightbulb, Mic, MicOff, Plug, RotateCcw, Settings, Sparkles, Square, Volume2, Waves, X, MessageCircle, Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { MemoryDialog } from "./MemoryDialog";
import { faceExpression } from "./faceExpression";
import { neutralThai } from "./neutralThai";
import { playVoice } from "./voicePlayback";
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

const phaseDisplay = {
  idle: { label: "พร้อมคุย", icon: MessageCircle },
  requesting: { label: "กำลังเปิดไมโครโฟน…", icon: MicOff },
  recording: { label: "กำลังฟัง…", icon: Mic },
  transcribing: { label: "กำลังถอดเสียง…", icon: FileText },
  thinking: { label: "กำลังคิด…", icon: Ellipsis },
  searching: { label: "กำลังค้นข้อมูลภายนอก…", icon: Ellipsis },
  preparingVoice: { label: "กำลังสร้างเสียง…", icon: Waves },
  speaking: { label: "กำลังอ่านคำตอบ…", icon: AudioLines },
  ready: { label: "พร้อมคุย", icon: MessageCircle },
  error: { label: "เกิดข้อผิดพลาด", icon: CircleAlert },
};

function usePointerGaze() {
  const face = useRef<HTMLDivElement>(null);
  const motion = useRef({ x: 0, y: 0, targetX: 0, targetY: 0, frame: 0, lastTime: 0, tracking: false });

  useEffect(() => () => cancelAnimationFrame(motion.current.frame), []);

  function animate(now: number) {
    const gaze = motion.current;
    const elapsed = gaze.lastTime ? Math.min(now - gaze.lastTime, 40) : 16;
    gaze.lastTime = now;
    const blend = 1 - Math.exp(-elapsed / 75);
    gaze.x += (gaze.targetX - gaze.x) * blend;
    gaze.y += (gaze.targetY - gaze.y) * blend;

    const settled = Math.hypot(gaze.targetX - gaze.x, gaze.targetY - gaze.y) < 0.05;
    if (settled) {
      gaze.x = gaze.targetX;
      gaze.y = gaze.targetY;
    }
    face.current?.style.setProperty("--gaze-x", `${gaze.x}px`);
    face.current?.style.setProperty("--gaze-y", `${gaze.y}px`);
    gaze.frame = settled ? 0 : requestAnimationFrame(animate);
    if (settled) {
      gaze.lastTime = 0;
      if (!gaze.tracking) face.current?.removeAttribute("data-tracking");
    }
  }

  function setTarget(x: number, y: number) {
    const gaze = motion.current;
    gaze.targetX = x;
    gaze.targetY = y;
    if (!gaze.frame) gaze.frame = requestAnimationFrame(animate);
  }

  function followPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const element = event.currentTarget;
    motion.current.tracking = true;
    if (!element.hasAttribute("data-tracking")) {
      const gazeElement = element.querySelector(".gaze");
      const transform = gazeElement && getComputedStyle(gazeElement).transform;
      if (transform && transform !== "none") {
        const position = new DOMMatrixReadOnly(transform);
        motion.current.x = position.m41;
        motion.current.y = position.m42;
        element.style.setProperty("--gaze-x", `${position.m41}px`);
        element.style.setProperty("--gaze-y", `${position.m42}px`);
      }
      element.setAttribute("data-tracking", "");
    }
    const bounds = element.getBoundingClientRect();
    const range = Math.min(14, bounds.width * 0.07);
    const clamp = (value: number) => Math.max(-1, Math.min(1, value));
    const x = clamp((event.clientX - bounds.left) / bounds.width * 2 - 1);
    const y = clamp((event.clientY - bounds.top) / bounds.height * 2 - 1);
    setTarget(x * range, y * range * 0.6);
  }

  function releasePointer() {
    motion.current.tracking = false;
    setTarget(0, 0);
  }

  return { ref: face, onPointerMove: followPointer, onPointerLeave: releasePointer,
    onPointerCancel: releasePointer };
}

type SearchSource = { title: string; url: string };
type SearchAnswer = { answer: string; sources: SearchSource[] };
type Turn = { question: string; answer: string; sources?: SearchSource[] };

function App() {
  const [address, setAddress] = useState(() => localStorage.getItem("address") ?? defaults.address);
  const [model, setModel] = useState(() => localStorage.getItem("model") ?? defaults.model);
  const [installedModels, setInstalledModels] = useState<string[]>([]);
  const [readAloud, setReadAloud] = useState(() => localStorage.getItem("readAloud") !== "false");
  const [playing, setPlaying] = useState(false);
  const [voiceAction, setVoiceAction] = useState<"preview" | number | null>(null);
  const voiceBusy = voiceAction !== null;
  const [voiceStatus, setVoiceStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const latestAnswer = turns.at(-1)?.answer;
  const [searching, setSearching] = useState(false);
  const [searchKey, setSearchKey] = useState("");
  const [autoSearch, setAutoSearch] = useState(() => localStorage.getItem("autoSearch") === "true");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [settingsSection, setSettingsSection] = useState<"ollama" | "voice" | "search">("ollama");
  const gaze = usePointerGaze();
  const settings = useRef<HTMLDialogElement>(null);
  const memoryDialog = useRef<HTMLDialogElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const mouth = useRef<HTMLDivElement>(null);
  const presenceStatus = useRef<HTMLSpanElement>(null);
  const eyes = useRef<HTMLDivElement>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const replyAudio = useRef(new Map<string, ArrayBuffer>());

  const microphone = useMicrophone((text) => {
    setDraft((previous) => previous.trim() ? `${previous.trim()} ${text}` : text);
  });
  const usingMicrophone = microphone.phase !== "idle";
  const phase = usingMicrophone ? microphone.phase : playing ? "speaking" : searching ? "searching" :
    voiceBusy ? "preparingVoice" : busy ? (latestAnswer ? "preparingVoice" : "thinking") :
    error ? "error" : latestAnswer ? "ready" : "idle";

  const { label: phaseLabel, icon: PhaseIcon } = phaseDisplay[phase];
  const animationPhase = phase === "searching" ? "thinking" : phase;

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
      onSpeechLevel: (level: number | null) => {
        presenceStatus.current?.style.setProperty("--speech-level", String(level ?? 0));
        mouth.current?.style.setProperty("--speech-level", String(level ?? 0));
      },
    };
  }

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [turns, error]);

  useEffect(() => {
    localStorage.setItem("address", address);
    localStorage.setItem("model", model);
    localStorage.setItem("readAloud", String(readAloud));
    localStorage.setItem("autoSearch", String(autoSearch));
  }, [address, model, readAloud, autoSearch]);

  useEffect(() => {
    let active = true;
    void invoke<Turn[]>("chat_history").then((history) => {
      if (active) setTurns(history.map((turn) => ({
        ...turn, answer: neutralThai(turn.answer).trim(),
      })));
    }).catch((cause) => {
      if (active) setError(String(cause));
    }).finally(() => {
      if (active) setLoadingHistory(false);
    });
    return () => { active = false; };
  }, []);

  async function checkConnection() {
    setChecking(true);
    setStatus("กำลังตรวจสอบ…");
    try {
      const models = await invoke<string[]>("list_models", { address });
      setInstalledModels(models);
      setStatus(models.includes(model.trim())
        ? `เชื่อมต่อแล้ว · ${model.trim()}`
        : models.length
          ? "เชื่อมต่อแล้ว เลือกโมเดลจากรายการได้เลย"
          : "เชื่อมต่อแล้ว แต่ยังไม่มีโมเดล");
    } catch (cause) {
      setInstalledModels([]);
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

  async function replayReply(answer: string, index: number) {
    if (!answer || busy || voiceBusy || usingMicrophone) return;
    const playback = preparePlayback();
    setVoiceAction(index);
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
    if (!text || loadingHistory || busy || voiceBusy || usingMicrophone) return;
    const playback = readAloud ? preparePlayback() : null;
    setBusy(true);
    setTurns((previous) => [...previous, { question: text, answer: "" }]);
    replyAudio.current.clear();
    setError("");
    setVoiceStatus("");
    try {
      const provider = /^(?:ช่วย\s*)?ค้น(?:หา)?\s*(?:(?:ใน|จาก)\s*)?(google|กูเกิล|กูเกิ้ล|เว็บ|วิกิพีเดีย)\s*[:：]?\s*/iu.exec(text);
      const requestedGoogle = provider && /^(?:google|กูเกิล|กูเกิ้ล)$/iu.test(provider[1]);
      let sources: SearchSource[] = [];
      let response = provider ? "[[SEARCH_REQUIRED]]" :
        await invoke<string>("ask", { address, model, text, allowSearch: autoSearch });
      if (response === "[[SEARCH_REQUIRED]]") {
        setSearching(true);
        try {
          const result = await invoke<SearchAnswer>("search_web", {
            address, model, text: provider ? text.slice(provider[0].length).trim() : text,
            googleKey: requestedGoogle ? searchKey : null,
            wikipediaOnly: provider?.[1] === "วิกิพีเดีย",
          });
          response = result.answer;
          sources = result.sources;
        } finally {
          setSearching(false);
        }
      }
      const reply = neutralThai(response).trim() || "รับทราบ";
      setTurns((previous) => [...previous.slice(0, -1), { question: text, answer: reply, sources }]);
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
        <div className="topbar-actions">
          <button type="button" className="secondary" disabled={loadingHistory || busy || voiceBusy || usingMicrophone}
            onClick={() => memoryDialog.current?.showModal()}>
            <BookOpen aria-hidden="true" /> ความจำ
          </button>
          <button type="button" className="secondary settings-trigger"
            onClick={() => {
              settings.current?.showModal();
              if (!checking) void checkConnection();
            }}>
            <Settings aria-hidden="true" /> ตั้งค่า
          </button>
        </div>
      </header>

      <div className="layout">
        <aside className="presence" aria-label="สถานะ LYLA">
          <div className="presence-top">
            <AudioLines aria-hidden="true" />
            <span role="status" ref={presenceStatus} className="presence-status" data-phase={animationPhase}>
              <PhaseIcon key={animationPhase} aria-hidden="true" />
              <span>{phaseLabel}</span>
            </span>
          </div>
          <div className="display">
            <div className="face" data-phase={animationPhase} data-expression={faceExpression(animationPhase, voiceAction === "preview" ? "" : typeof voiceAction === "number" ? turns[voiceAction]?.answer ?? "" : latestAnswer ?? "")} aria-hidden="true"
              {...gaze}>
              <div className="gaze"><div className="eyes" ref={eyes}><span /><span /></div></div>
              <div className="voice-mouth" ref={mouth} />
              <div className="face-signal"><span /><span /><span /><span /><span /></div>
            </div>
          </div>
          <div className="presence-bottom">
            <span title={model}>{model || "ยังไม่ได้เลือกโมเดล"}</span>
            <button type="button" className="voice-toggle" aria-label="อ่านคำตอบออกเสียง"
              aria-pressed={readAloud} title={readAloud ? "ปิดการอ่านออกเสียง" : "เปิดการอ่านออกเสียง"}
              onClick={() => setReadAloud((enabled) => !enabled)}>
              <Volume2 aria-hidden="true" />
            </button>
          </div>
        </aside>

        <section className="chat" aria-label="แชตกับ LYLA">
          <div className="conversation" ref={transcript} role="log" aria-label="การสนทนา">
            {loadingHistory && <p role="status">กำลังโหลดประวัติแชต…</p>}
            {!loadingHistory && turns.length === 0 && (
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
            {turns.length > 0 && <ol className="chat-history" role="list">
              {turns.map(({ question, answer, sources }, index) => (
                <li key={index}>
                  <article className="message user-message"><h3>เธอ</h3><p>{question}</p></article>
                  {answer && <article className="message assistant-message"><h3>LYLA</h3><p>{answer}</p>
                    {sources && sources.length > 0 && (
                      <div className="search-sources">
                        <h4>แหล่งข้อมูลจากการค้น</h4>
                        <ul>
                          {sources.map((source) => <li key={source.url}>
                            <button type="button" className="search-source" title={source.url}
                              onClick={() => void invoke("open_search_source", { url: source.url })
                                .catch((cause) => setError(String(cause)))}>
                              <Globe aria-hidden="true" />{source.title || source.url}
                            </button>
                          </li>)}
                        </ul>
                      </div>
                    )}
                    <button type="button" className="replay" onClick={() => void replayReply(answer, index)}
                      disabled={busy || voiceBusy || usingMicrophone}>
                      <RotateCcw aria-hidden="true" />{voiceAction === index ? "กำลังเล่นซ้ำ…" : "เล่นซ้ำ"}
                    </button>
                  </article>}
                </li>
              ))}
            </ol>}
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
                <button className="primary" disabled={loadingHistory || busy || voiceBusy || usingMicrophone || !draft.trim()}>
                  ส่ง <ArrowUp aria-hidden="true" />
                </button>
              </div>
            </form>
            {microphone.error && <p className="error" role="alert">{microphone.error}</p>}
          </div>
        </section>
      </div>

      <MemoryDialog dialog={memoryDialog} onClearHistory={() => {
        setTurns([]);
        setError("");
        replyAudio.current.clear();
      }} />

      <dialog className="settings-panel" ref={settings} aria-labelledby="settings-title">
        <header className="settings-header">
          <h2 id="settings-title">การตั้งค่า</h2>
          <button type="button" className="secondary icon-button" aria-label="ปิดการตั้งค่า"
            onClick={() => settings.current?.close()}><X aria-hidden="true" /></button>
        </header>
        <nav className="settings-sections" aria-label="หมวดการตั้งค่า">
          <button type="button" aria-pressed={settingsSection === "ollama"} onClick={() => setSettingsSection("ollama")}>Ollama</button>
          <button type="button" aria-pressed={settingsSection === "voice"} onClick={() => setSettingsSection("voice")}>เสียง</button>
          <button type="button" aria-pressed={settingsSection === "search"} onClick={() => setSettingsSection("search")}>ค้นเว็บ</button>
        </nav>
        {settingsSection === "ollama" && <fieldset disabled={checking}>
          <legend>Ollama</legend>
          <label>URL ของ Ollama
            <input value={address} onChange={(event) => {
              setAddress(event.target.value);
              setInstalledModels([]);
              setStatus("");
            }} />
          </label>
          <label>ชื่อโมเดล
            <input value={model} onChange={(event) => { setModel(event.target.value); setStatus(""); }} />
          </label>
          {installedModels.length > 0 && <label>โมเดลที่ติดตั้งใน Ollama
            <select value={installedModels.includes(model) ? model : ""} onChange={(event) => {
              setModel(event.target.value);
              setStatus(`เลือก ${event.target.value} แล้ว`);
            }}>
              <option value="" disabled>เลือกโมเดล</option>
              {installedModels.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>}
          <button type="button" className="secondary" onClick={checkConnection}>
            <Plug aria-hidden="true" />ทดสอบการเชื่อมต่อ
          </button>
          {status && <p role="status">{status}</p>}
        </fieldset>}
        {settingsSection === "search" && <fieldset>
          <legend>ค้นข้อมูลภายนอก</legend>
          <label>Serper API key สำหรับ Google (ไม่บังคับ)
            <input type="password" value={searchKey} autoComplete="off"
              onChange={(event) => setSearchKey(event.target.value)} />
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={autoSearch}
              onChange={(event) => setAutoSearch(event.target.checked)} />
            ค้นอัตโนมัติเมื่อไม่แน่ใจ
          </label>
          <p className="memory-hint">พิมพ์ “ค้นเว็บ …” เพื่อค้นเว็บไซต์ทั่วไปด้วย Brave Search Lyla ใช้แชตล่าสุดช่วยเติมหัวข้อให้คำค้น แล้วส่งเฉพาะคำค้นที่สร้างขึ้นไปยัง Brave Search หรือ Bing เมื่อใช้แหล่งค้นสำรอง</p>
        </fieldset>}
        {settingsSection === "voice" && <fieldset>
          <legend>เสียงของ LYLA</legend>
          <label className="checkbox"><input type="checkbox" checked={readAloud}
            onChange={(event) => setReadAloud(event.target.checked)} /> อ่านคำตอบออกเสียง</label>
          <button type="button" className="secondary" onClick={previewVoice} disabled={busy || voiceBusy || usingMicrophone}>
            <Volume2 aria-hidden="true" />{voiceAction === "preview" ? "กำลังเล่นตัวอย่าง…" : "ลองฟังเสียง LYLA"}
          </button>
          {voiceStatus && <p role="status">{voiceStatus}</p>}
        </fieldset>}
      </dialog>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
