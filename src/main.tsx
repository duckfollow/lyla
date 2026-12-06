import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Activity, ArrowUp, AudioLines, BatteryCharging, BatteryLow, BookOpen, Box, CalendarDays, ChevronDown, CircleAlert, Code2, Cpu, FileText, Globe, History, Lightbulb, Mic, MicOff, PictureInPicture2, Plug, RotateCcw, Settings, Sparkles, Square, Volume2, VolumeX, Waves, X, MessageCircle, Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { ActivityPage, type ActivityState, type ActivityStep, type ActivityTrace } from "./ActivityPage";
import { AgendaPage, type AgendaDraft, type AgendaReply } from "./AgendaPage";
import { HistoryPage, type HistoryEntry } from "./HistoryPage";
import { MemoryDialog } from "./MemoryDialog";
import { SystemDashboard } from "./SystemDashboard";
import { faceExpression } from "./faceExpression";
import { neutralThai } from "./neutralThai";
import { playVoice } from "./voicePlayback";
import { useMicrophone } from "./useMicrophone";
import { useSystemLoad } from "./useSystemLoad";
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

function App() {
  const systemLoad = useSystemLoad();
  const battery = systemLoad.battery;
  const batteryState = battery?.[2] ? "charging"
    : battery && !battery[1] && battery[0] != null && battery[0] <= 20 ? "low" : null;
  const batteryLabel = batteryState === "charging" ? `กำลังชาร์จ${battery?.[0] != null ? ` · ${battery[0]}%` : ""}`
    : batteryState === "low" ? `แบตเตอรี่เหลือ ${battery?.[0]}% ควรเสียบชาร์จ` : "";
  const BatteryIcon = batteryState === "charging" ? BatteryCharging : BatteryLow;
  const [floating, setFloating] = useState(false);
  const [switchingWindow, setSwitchingWindow] = useState(false);
  const [hasChangedWindowMode, setHasChangedWindowMode] = useState(false);
  const workspace = useRef<HTMLElement>(null);
  const [windowError, setWindowError] = useState("");
  const [trayAction, setTrayAction] = useState<"open" | "talk" | "send" | null>(null);
  const [trayTranscript, setTrayTranscript] = useState("");
  const recordedFromTray = useRef(false);
  const trayAgendaPending = useRef(false);
  useEffect(() => {
    const actions = listen<"open" | "talk" | "send">("lyla-tray-action", ({ payload }) => {
      setTrayAction(payload);
    }).catch(() => undefined);
    const errors = listen<string>("lyla-tray-error", ({ payload }) => setWindowError(payload))
      .catch(() => undefined);
    return () => {
      void actions.then((unlisten) => unlisten?.());
      void errors.then((unlisten) => unlisten?.());
    };
  }, []);

  async function openFloating() {
    if (switchingWindow) return;
    setSwitchingWindow(true);
    setWindowError("");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fade = reducedMotion ? undefined : workspace.current?.animate(
      [{ opacity: 1 }, { opacity: 0.28 }],
      { duration: 120, easing: "ease-in", fill: "forwards" },
    );
    try {
      await fade?.finished.catch(() => {});
      await invoke("enter_floating");
      setHasChangedWindowMode(true);
      setFloating(true);
    } catch (cause) {
      setWindowError(String(cause));
    } finally {
      fade?.cancel();
      setSwitchingWindow(false);
    }
  }
  const [address, setAddress] = useState(() => localStorage.getItem("address") ?? defaults.address);
  const [model, setModel] = useState(() => localStorage.getItem("model") ?? defaults.model);
  const [installedModels, setInstalledModels] = useState<string[]>([]);
  const [readAloud, setReadAloud] = useState(() => localStorage.getItem("readAloud") !== "false");
  const [playing, setPlaying] = useState(false);
  const [voiceAction, setVoiceAction] = useState<"preview" | number | null>(null);
  const voiceBusy = voiceAction !== null;
  const [voiceStatus, setVoiceStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [replay, setReplay] = useState<{ entry: HistoryEntry; trace: ActivityTrace } | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [pendingReply, setPendingReply] = useState<Omit<HistoryEntry, "id"> | null>(null);
  const latestAnswer = pendingReply?.answer || history.find((entry) => entry.answer)?.answer;
  const [searching, setSearching] = useState(false);
  const [searchKey, setSearchKey] = useState("");
  const [pedworkEndpoint, setPedworkEndpoint] = useState(() => localStorage.getItem("pedworkEndpoint") ?? "");
  const [pedworkKey, setPedworkKey] = useState("");
  const [autoSearch, setAutoSearch] = useState(() => localStorage.getItem("autoSearch") === "true");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [settingsSection, setSettingsSection] = useState<"ollama" | "voice" | "search">("ollama");
  const gaze = usePointerGaze();
  const settings = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<"chat" | "history" | "calendar" | "activity">("chat");
  const transcript = useRef<HTMLDivElement>(null);
  const chatEntries = history.slice().reverse();
  if (pendingReply) chatEntries.push({ ...pendingReply, id: 0 });

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [history, pendingReply, page, floating]);
  const agendaOpen = page === "calendar";
  const pendingAgendaDraft = useRef<AgendaDraft[] | null>(null);
  const [agendaDraft, setAgendaDraft] = useState<AgendaDraft[]>([]);

  function openAgenda(draft: AgendaDraft[] = []) {
    setAgendaDraft(draft);
    pendingAgendaDraft.current = null;
    setPage("calendar");
  }

  async function readAgenda() {
    if (busy || voiceBusy || usingMicrophone) return;
    const playback = preparePlayback();
    setVoiceAction("preview");
    try {
      const result = await invoke<AgendaReply>("agenda_command", { text: "สรุปวันนี้" });
      await playVoice(result.reply, playback);
    } finally {
      setVoiceAction(null);
    }
  }
  const dashboard = useRef<HTMLDialogElement>(null);
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const memoryDialog = useRef<HTMLDialogElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const mouth = useRef<HTMLDivElement>(null);
  const presenceStatus = useRef<HTMLSpanElement>(null);
  const eyes = useRef<HTMLDivElement>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const replyAudio = useRef(new Map<string, ArrayBuffer>());
  const startedAgenda = useRef(false);

  const [activity, setActivity] = useState<ActivityTrace | null>(null);
  const activityRef = useRef<ActivityTrace | null>(null);

  function updateActivity(update: (trace: ActivityTrace | null) => ActivityTrace | null) {
    activityRef.current = update(activityRef.current);
    setActivity(activityRef.current);
  }

  useEffect(() => {
    if (!replay || replay.trace.status !== "running") return;
    const { entry, trace } = replay;
    const timeout = window.setTimeout(() => {
      const next = entry.steps[trace.steps.length];
      setReplay({
        entry,
        trace: next ? { ...trace, steps: [...trace.steps, next] }
          : { ...trace, status: entry.status, endedAt: performance.now() },
      });
    }, 550);
    return () => window.clearTimeout(timeout);
  }, [replay]);

  function playHistory(entry: HistoryEntry) {
    setReplay({
      entry,
      trace: {
        id: ++traceSequence.current, steps: entry.steps.slice(0, 1),
        startedAt: performance.now(), status: "running", model: entry.model,
      },
    });
    setPage("activity");
  }
  const traceSequence = useRef(0);
  const microphoneTrace = useRef<number | null>(null);

  function addActivityStep(id: number, step: ActivityStep) {
    updateActivity((trace) => trace?.id === id && trace.status === "running" && trace.steps.at(-1) !== step
      ? { ...trace, steps: [...trace.steps, step] } : trace);
  }

  function endActivity(id: number, status: ActivityState) {
    const endedAt = performance.now();
    updateActivity((trace) => trace?.id === id ? { ...trace, status, endedAt } : trace);
  }

  useEffect(() => {
    const listener = listen<{ id: number; stage: "memory" | "system" | "model" }>("lyla-request-stage", ({ payload }) => {
      addActivityStep(payload.id, payload.stage);
    }).catch(() => undefined);
    return () => { void listener.then((unlisten) => unlisten?.()); };
  }, []);

  const microphone = useMicrophone((text) => {
    if (recordedFromTray.current) {
      setTrayTranscript(text);
    } else {
      setDraft((previous) => previous.trim() ? `${previous.trim()} ${text}` : text);
    }
    recordedFromTray.current = false;
    if (microphoneTrace.current !== null) {
      endActivity(microphoneTrace.current, "draft");
      microphoneTrace.current = null;
    }
  });
  useEffect(() => {
    if (microphone.phase === "requesting") {
      const id = ++traceSequence.current;
      microphoneTrace.current = id;
      setReplay(null);
      updateActivity(() => ({ id, steps: ["microphone"], status: "running", startedAt: performance.now() }));
    }
    if (microphone.phase === "transcribing" && microphoneTrace.current !== null) {
      addActivityStep(microphoneTrace.current, "transcribe");
    }
    if (microphone.phase === "idle" && microphone.error && microphoneTrace.current !== null) {
      endActivity(microphoneTrace.current, "error");
      microphoneTrace.current = null;
    }
  }, [microphone.phase, microphone.error]);
  const usingMicrophone = microphone.phase !== "idle";
  const trayCanSend = Boolean(trayTranscript) && !loadingHistory && !busy && !voiceBusy && !usingMicrophone;

  const phase = usingMicrophone ? microphone.phase : playing ? "speaking" : searching ? "searching" :
    voiceBusy ? "preparingVoice" : busy ? (pendingReply?.answer ? "preparingVoice" : "thinking") :
    error || microphone.error ? "error" : latestAnswer ? "ready" : "idle";

  const { label: phaseLabel, icon: PhaseIcon } = phaseDisplay[phase];
  const animationPhase = phase === "searching" ? "thinking" : phase;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncMenuFace = () => {
      void invoke("set_menu_face", {
        phase,
        reducedMotion: motion.matches,
        canSend: trayCanSend,
        transcript: usingMicrophone ? "" : trayTranscript,
      })
        .catch(() => {});
    };
    syncMenuFace();
    motion.addEventListener("change", syncMenuFace);
    return () => motion.removeEventListener("change", syncMenuFace);
  }, [phase, trayCanSend, trayTranscript, usingMicrophone]);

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
    if (loadingHistory || startedAgenda.current) return;
    startedAgenda.current = true;
    if (!readAloud || busy || usingMicrophone) return;
    let active = true;
    setVoiceAction("preview");
    void (async () => {
      try {
        const summary = await invoke<string | null>("agenda_startup_summary");
        if (!active || !summary) return;
        await playVoice(summary, preparePlayback());
      } catch {
        // The agenda remains available if desktop audio cannot start automatically.
      } finally {
        if (active) setVoiceAction(null);
      }
    })();
    return () => { active = false; };
  }, [loadingHistory]);

  useEffect(() => {
    localStorage.setItem("address", address);
    localStorage.setItem("model", model);
    localStorage.setItem("readAloud", String(readAloud));
    localStorage.setItem("autoSearch", String(autoSearch));
    localStorage.setItem("pedworkEndpoint", pedworkEndpoint.trim());
  }, [address, model, readAloud, autoSearch, pedworkEndpoint]);

  useEffect(() => {
    let active = true;
    void invoke<HistoryEntry[]>("action_history").then((history) => {
      if (active) setHistory(history.map((turn) => ({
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

  async function sendText(message: string, source: "workspace" | "tray") {
    const text = message.trim();
    if (!text || loadingHistory || busy || voiceBusy || usingMicrophone) return;
    const playback = readAloud ? preparePlayback() : null;
    const traceId = ++traceSequence.current;
    const startedAt = performance.now();
    const createdAt = Date.now();
    setReplay(null);
    updateActivity((previous) => ({
      id: traceId,
      steps: [...(previous?.status === "draft" ? previous.steps : []), "input", "route"],
      status: "running",
      startedAt,
      model,
    }));
    setBusy(true);
    setPendingReply({ question: text, answer: "", sources: [], steps: [], status: "done" });
    replyAudio.current.clear();
    setError("");
    setVoiceStatus("");
    let answer = "";
    let sources: SearchSource[] = [];
    let failure: string | undefined;
    try {
      const provider = /^(?:ช่วย\s*)?ค้น(?:หา)?\s*(?:(?:ใน|จาก)\s*)?(google|กูเกิล|กูเกิ้ล|เว็บ|วิกิพีเดีย)\s*[:：]?\s*/iu.exec(text);
      const requestedGoogle = provider && /^(?:google|กูเกิล|กูเกิ้ล)$/iu.test(provider[1]);
      const agendaResult = provider ? null : await invoke<AgendaReply | null>("agenda_command", { text });
      if (agendaResult) addActivityStep(traceId, "agenda");
      if (agendaResult?.drafts.length) {
        trayAgendaPending.current = source === "tray" && floating;
        if (trayAgendaPending.current || page === "activity") pendingAgendaDraft.current = agendaResult.drafts;
        else openAgenda(agendaResult.drafts);
      }
      let response = provider ? "[[SEARCH_REQUIRED]]" : agendaResult?.reply ??
        await invoke<string>("ask", { address, model, text, allowSearch: autoSearch, traceId });
      if (response === "[[SEARCH_REQUIRED]]") {
        addActivityStep(traceId, "web");
        setSearching(true);
        try {
          const result = await invoke<SearchAnswer>("search_web", {
            address, model, text: provider ? text.slice(provider[0].length).trim() : text,
            googleKey: requestedGoogle ? searchKey : null,
            wikipediaOnly: provider?.[1] === "วิกิพีเดีย",
            pedwork: pedworkEndpoint.trim() || pedworkKey.trim()
              ? { endpoint: pedworkEndpoint.trim(), key: pedworkKey.trim() }
              : null,
          });
          response = result.answer;
          sources = result.sources;
        } finally {
          setSearching(false);
        }
      }
      const reply = neutralThai(response).trim() || "รับทราบ";
      addActivityStep(traceId, "reply");
      answer = reply;
      setPendingReply((previous) => previous && { ...previous, answer: reply, sources });
      if (source === "tray") setTrayTranscript("");
      else setDraft("");
      if (playback) {
        addActivityStep(traceId, "voice");
        await playVoice(reply, {
          ...playback,
          onPlaying: (isPlaying) => {
            playback.onPlaying(isPlaying);
            if (isPlaying) addActivityStep(traceId, "speaking");
          },
        }, replyAudio.current);
      }
      endActivity(traceId, "done");
    } catch (cause) {
      endActivity(traceId, "error");
      failure = String(cause);
      setError(failure);
    } finally {
      const trace = activityRef.current;
      const entry: Omit<HistoryEntry, "id"> = {
        question: text, answer, sources, steps: trace?.id === traceId ? trace.steps : [],
        createdAt, model, status: failure === undefined ? "done" : "error", error: failure,
      };
      try {
        const id = await invoke<number>("save_action_history", { entry });
        setHistory((previous) => [{ ...entry, id }, ...previous]);
      } catch (cause) {
        setHistory((previous) => [{ ...entry, id: -traceId }, ...previous]);
        setError(String(cause));
      } finally {
        setPendingReply(null);
        setBusy(false);
      }
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendText(draft, "workspace");
  }

  useEffect(() => {
    if (!trayAction) return;
    setTrayAction(null);
    setWindowError("");
    if (trayAction === "open") {
      if (floating) setHasChangedWindowMode(true);
      setFloating(false);
      if (trayAgendaPending.current) openAgenda(pendingAgendaDraft.current ?? []);
      else setPage("chat");
      trayAgendaPending.current = false;
      recordedFromTray.current = false;
      if (trayTranscript && !busy) {
        setDraft((previous) => previous.trim() ? `${previous.trim()} ${trayTranscript}` : trayTranscript);
        setTrayTranscript("");
      }
      return;
    }
    if (trayAction === "send") {
      if (trayCanSend) void sendText(trayTranscript, "tray");
      return;
    }
    setHasChangedWindowMode(true);
    setFloating(true);
    settings.current?.close();
    memoryDialog.current?.close();
    dashboard.current?.close();
    if (busy || voiceBusy) return;
    recordedFromTray.current = true;
    void microphone.toggle();
  }, [trayAction, floating, busy, voiceBusy, microphone.phase, microphone.toggle, trayCanSend, trayTranscript, sendText]);

  function showChat() {
    setPage("chat");
    requestAnimationFrame(() => composer.current?.focus());
  }

  const dockItems = [
    { label: "แชต", icon: MessageCircle, primary: page === "chat", action: showChat },
    { label: "การทำงาน", icon: Activity, primary: page === "activity", action: () => setPage("activity") },
    { label: "ประวัติ", icon: History, primary: page === "history", action: () => setPage("history") },
    { label: "ปฏิทิน", icon: CalendarDays, primary: agendaOpen, action: () => {
      if (!agendaOpen) openAgenda(pendingAgendaDraft.current ?? []);
    } },
    { label: "สถานะเครื่อง", compactLabel: "เครื่อง", icon: Cpu, action: () => {
      dashboard.current?.showModal();
      setDashboardOpen(true);
    } },
    { label: "ความจำ", icon: BookOpen, action: () => memoryDialog.current?.showModal(),
      disabled: loadingHistory || busy || voiceBusy || usingMicrophone },
    { label: "ตั้งค่า", icon: Settings, action: () => {
      settings.current?.showModal();
      if (!checking) void checkConnection();
    } },
  ];

  const messageComposer = (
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
  );

  return (
    <main ref={workspace} className="workspace" data-floating={floating} data-mode-changed={hasChangedWindowMode} data-page={page}>
      <header className="topbar">
        <div className="wordmark">
          <span className="brand-icon" aria-hidden="true"><span /><span /></span>
          <h1>LYLA</h1>
        </div>
        <button type="button" className="floating-toggle" disabled={switchingWindow}
          aria-busy={switchingWindow} title="ย่อ LYLA เป็นหน้าต่างลอย" onClick={openFloating}>
          <span className="floating-toggle-icon"><PictureInPicture2 aria-hidden="true" /></span>
          <span>{switchingWindow ? "กำลังเปิด…" : "โหมดลอย"}</span>
        </button>
      </header>
      {windowError && <p className="error window-error" role="alert">{windowError}</p>}

      <div className="layout">
        <aside className="presence" aria-label="สถานะ LYLA">
          <div className="presence-top">
            <span role="status" ref={presenceStatus} className="presence-status" data-phase={animationPhase}>
              <PhaseIcon key={animationPhase} aria-hidden="true" />
              <span>{phaseLabel}
                {batteryState === "low" && <small className="battery-text" data-battery="low">{batteryLabel}</small>}</span>
            </span>
            {batteryState === "charging" && <span className="presence-status charging-balloon" role="status">
              <BatteryCharging aria-hidden="true" /> {batteryLabel}
            </span>}
            {systemLoad.cpu && <span className="presence-status load-balloon" role="status">
              CPU ใช้งานสูง
            </span>}
            {systemLoad.ram && <span className="presence-status load-balloon" role="status">
              RAM ใช้งานสูง
            </span>}
          </div>
          <div className="display" onPointerDown={(event) => {
            if (floating && event.button === 0) {
              void getCurrentWindow().startDragging().catch((cause) => setWindowError(String(cause)));
            }
          }}>
            <div className="face" data-phase={animationPhase} data-load-high={systemLoad.cpu || systemLoad.ram}
              data-expression={faceExpression(animationPhase, voiceAction === "preview" ? "" : typeof voiceAction === "number" ? history.find((entry) => entry.id === voiceAction)?.answer ?? "" : latestAnswer ?? "")} aria-hidden="true"
              {...gaze}>
              <div className="gaze"><div className="eyes" ref={eyes}><span /><span /></div></div>
              <div className="voice-mouth" ref={mouth} />
              {batteryState && <BatteryIcon className="face-battery" data-battery={batteryState} aria-hidden="true" />}
              <div className="face-signal"><span /><span /><span /><span /><span /></div>
            </div>
          </div>
          <div className="presence-bottom">
            <button type="button" className="presence-model" title={model || "เลือกโมเดล"}
              aria-label={model ? `เลือกโมเดล Ollama, ตอนนี้ใช้ ${model}` : "เลือกโมเดล Ollama"}
              aria-haspopup="dialog" onClick={() => {
                setSettingsSection("ollama");
                settings.current?.showModal();
                if (!checking) void checkConnection();
              }}>
              <Box aria-hidden="true" />
              <span>{model || "เลือกโมเดล"}</span>
              <ChevronDown aria-hidden="true" />
            </button>
            <button type="button" className="voice-toggle" aria-label="อ่านคำตอบออกเสียง"
              aria-pressed={readAloud} title={readAloud ? "ปิดการอ่านออกเสียง" : "เปิดการอ่านออกเสียง"}
              onClick={() => setReadAloud((enabled) => !enabled)}>
              {readAloud ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
            </button>
          </div>
        </aside>

      {page === "chat" && !floating && (
        <section className="chat" aria-label="แชตกับ LYLA">
          <div className="conversation" ref={transcript} role="log" aria-label="การสนทนา">
            {loadingHistory && <p role="status">กำลังโหลดประวัติแชต…</p>}
            {!loadingHistory && chatEntries.length === 0 && (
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
            {chatEntries.length > 0 && <ol className="chat-history" role="list">
              {chatEntries.map(({ id, question, answer, sources }) => (
                <li key={id}>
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
                    <button type="button" className="replay" onClick={() => void replayReply(answer, id)}
                      disabled={busy || voiceBusy || usingMicrophone}>
                      <RotateCcw aria-hidden="true" />{voiceAction === id ? "กำลังเล่นซ้ำ…" : "เล่นซ้ำ"}
                    </button>
                  </article>}
                </li>
              ))}
            </ol>}
          </div>

          {messageComposer}
        </section>
      )}
      </div>

      {agendaOpen && !floating && <AgendaPage initial={agendaDraft} onBack={showChat}
        onRead={readAgenda} reading={busy || voiceBusy || usingMicrophone} />}

      {page === "activity" && !floating && <ActivityPage trace={replay?.trace ?? activity}
        replayQuestion={replay?.entry.question} onStopReplay={() => setReplay(null)}
        onBack={() => setPage("history")} />}
      {page === "history" && !floating && <HistoryPage entries={history} loading={loadingHistory}
        disabled={busy || voiceBusy || usingMicrophone}
        voiceId={typeof voiceAction === "number" ? voiceAction : null}
        onPlay={playHistory} onSpeak={(entry) => void replayReply(entry.answer, entry.id)}
        onReuse={(entry) => { setReplay(null); setDraft(entry.question); showChat(); }}
        onSource={(url) => void invoke("open_search_source", { url }).catch((cause) => setError(String(cause)))} />}
      {error && !floating && <div className="error action-error">
        <span role="alert">{error}</span>
        <button type="button" className="secondary icon-button" aria-label="ปิดข้อความผิดพลาด"
          onClick={() => setError("")}><X aria-hidden="true" /></button>
      </div>}

      <nav className="app-dock" aria-label="เมนูหลักของ LYLA">
        {dockItems.map(({ label, compactLabel, icon: Icon, action, disabled, primary }) => (
          <button type="button" key={label} className="dock-item" data-primary={primary} aria-current={primary ? "page" : undefined}
            aria-label={label} title={label} disabled={disabled} onClick={action}>
            <span className="dock-icon"><Icon aria-hidden="true" /></span>
            <span className="dock-label">{compactLabel ? <>
              <span className="dock-label-full">{label}</span>
              <span className="dock-label-compact">{compactLabel}</span>
            </> : label}</span>
          </button>
        ))}
      </nav>

      <SystemDashboard dialog={dashboard} open={dashboardOpen} onClose={() => setDashboardOpen(false)} />

      <MemoryDialog dialog={memoryDialog} onClearHistory={() => {
        setHistory([]);
        setReplay(null);
        updateActivity(() => null);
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
          <label>URL ของ Pedwork Search API
            <input type="url" value={pedworkEndpoint} placeholder="https://example.com/api/search"
              onChange={(event) => setPedworkEndpoint(event.target.value)} />
          </label>
          <label>Pedwork API key
            <input type="password" value={pedworkKey} autoComplete="off"
              onChange={(event) => setPedworkKey(event.target.value)} />
          </label>
          <p className="memory-hint">LYLA จำ URL และเก็บคีย์ไว้จนปิดแอป</p>
          <label>Serper API key สำหรับ Google (ไม่บังคับ)
            <input type="password" value={searchKey} autoComplete="off"
              onChange={(event) => setSearchKey(event.target.value)} />
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={autoSearch}
              onChange={(event) => setAutoSearch(event.target.checked)} />
            ค้นอัตโนมัติเมื่อไม่แน่ใจ
          </label>
          <p className="memory-hint">พิมพ์ “ค้นเว็บ …” เพื่อค้นผ่าน Pedwork เมื่อตั้ง URL และคีย์ไว้ หากเว้นทั้งสองช่องไว้ LYLA จะค้นผ่าน Brave หรือ Bing โดยตรง</p>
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
