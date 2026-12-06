import {
  Activity, History, Square, AudioLines, BookOpen, Brain, CalendarDays, Check, ChevronLeft, ChevronRight,
  CircleAlert, Cpu, FileText, Globe, MessageCircle, Mic, Route, Volume2,
} from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";

const steps = {
  microphone: { label: "ไมโครโฟน", detail: "รับเสียงจากเครื่อง", icon: Mic },
  transcribe: { label: "ถอดเสียง", detail: "Whisper · ภาษาไทย", icon: AudioLines },
  input: { label: "รับข้อความ", detail: "ข้อความที่ส่งถึง LYLA", icon: MessageCircle },
  route: { label: "ตรวจคำขอ", detail: "เลือกแหล่งข้อมูลที่ใช้", icon: Route },
  agenda: { label: "ปฏิทิน", detail: "นัดหมายและงานในเครื่อง", icon: CalendarDays },
  system: { label: "สถานะเครื่อง", detail: "ข้อมูลจาก macOS", icon: Cpu },
  memory: { label: "ความจำ", detail: "เปิดหรือแก้รายการในเครื่อง", icon: BookOpen },
  model: { label: "Ollama", detail: "สร้างคำตอบด้วยโมเดลที่เลือก", icon: Brain },
  web: { label: "ค้นเว็บ", detail: "อ่านแหล่งข้อมูลภายนอก", icon: Globe },
  reply: { label: "แสดงคำตอบ", detail: "เตรียมคำตอบสำหรับประวัติ", icon: FileText },
  voice: { label: "สร้างเสียง", detail: "สังเคราะห์เสียงภาษาไทย", icon: AudioLines },
  speaking: { label: "อ่านออกเสียง", detail: "กำลังเล่นเสียงคำตอบ", icon: Volume2 },
};

export type ActivityStep = keyof typeof steps;
export type ActivityState = "running" | "draft" | "done" | "error";
export type ActivityTrace = {
  id: number;
  steps: ActivityStep[];
  status: ActivityState;
  model?: string;
  startedAt: number;
  endedAt?: number;
};

const stateLabels: Record<ActivityState, string> = {
  running: "กำลังทำงาน",
  draft: "ถอดเสียงแล้ว รอส่งข้อความ",
  done: "เสร็จแล้ว",
  error: "เกิดข้อผิดพลาด",
};

const stations: Array<{
  label: string;
  icon: typeof Mic;
  steps: ActivityStep[];
  angle: number;
  hue: number;
  direction: "normal" | "reverse" | "alternate";
}> = [
  { label: "ข้อความ / ไมค์", icon: Mic, steps: ["microphone", "transcribe", "input"], angle: -90, hue: 262, direction: "reverse" },
  { label: "Ollama", icon: Brain, steps: ["model"], angle: -30, hue: 260, direction: "alternate" },
  { label: "ค้นเว็บ", icon: Globe, steps: ["web"], angle: 30, hue: 215, direction: "alternate" },
  { label: "คำตอบ / เสียง", icon: Volume2, steps: ["reply", "voice", "speaking"], angle: 90, hue: 322, direction: "normal" },
  { label: "สถานะเครื่อง", icon: Cpu, steps: ["system"], angle: 150, hue: 29, direction: "reverse" },
  { label: "ปฏิทิน / ความจำ", icon: CalendarDays, steps: ["agenda", "memory"], angle: 210, hue: 166, direction: "reverse" },
];

function ActivityNetwork({ trace }: { trace: ActivityTrace | null }) {
  const current = trace?.steps.at(-1);
  return <div className="activity-network" aria-hidden="true">
    <div className="network-orbit" />
    <div className="network-core" data-state={trace?.status ?? "idle"}>
      <div className="network-face"><i /><i /></div>
      <span>LYLA</span>
    </div>
    {stations.map(({ label, icon: Icon, steps: group, angle, hue, direction }) => {
      const radians = (angle * Math.PI) / 180;
      const visited = trace?.steps.some((step) => group.includes(step));
      const selected = current !== undefined && group.includes(current);
      const state = selected && trace?.status === "running" ? "running"
        : selected && trace?.status === "error" ? "error"
        : visited ? "done" : "idle";
      const style = {
        "--network-angle": `${angle}deg`,
        "--network-x": `${50 + 35 * Math.cos(radians)}%`,
        "--network-y": `${50 + 35 * Math.sin(radians)}%`,
        "--network-hue": hue,
        "--network-direction": direction,
      } as CSSProperties;
      return <div key={label} className="network-station" style={style} data-state={state}>
        <span className="network-spoke"><i /></span>
        <div className="network-node">
          <span className="network-node-icon"><Icon /></span>
          <span>{label}</span>
        </div>
      </div>;
    })}
  </div>;
}

function ActivityClock({ start, end }: { start: number; end?: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (end !== undefined) return;
    const update = () => setNow(performance.now());
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [start, end]);
  const seconds = (Math.max(0, (end ?? now) - start) / 1000).toFixed(1);
  return <span className="activity-clock" aria-label={`เวลาที่ใช้ ${seconds} วินาที`}>{seconds} วิ</span>;
}

function ActivityLog({ trace }: { trace: ActivityTrace | null }) {
  const list = useRef<HTMLOListElement>(null);
  const [rows, setRows] = useState(1);
  const [selectedPage, selectPage] = useState<number | null>(null);
  const path = trace?.steps ?? [];
  const pageCount = Math.max(1, Math.ceil(path.length / rows));
  const page = Math.min(selectedPage ?? pageCount - 1, pageCount - 1);
  const start = page * rows;

  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const rowSize = parseFloat(getComputedStyle(element).getPropertyValue("--activity-log-row"));
      setRows(Math.max(1, Math.floor(entry.contentRect.height / rowSize)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <section className="activity-log" aria-labelledby="activity-log-title">
    <h3 id="activity-log-title">ลำดับการทำงาน</h3>
    <ol ref={list} aria-label="ขั้นตอนของคำขอล่าสุด">
      {!path.length && <li className="activity-empty">ยังไม่มีคำขอในรอบนี้</li>}
      {path.slice(start, start + rows).map((step, offset) => {
        const { label, detail, icon: Icon } = steps[step];
        const index = start + offset;
        const last = index === path.length - 1;
        const state = !last || trace?.status === "done" || trace?.status === "draft" ? "done" : trace?.status;
        const description = step === "model" && trace?.model ? trace.model : detail;
        return <li key={`${step}-${index}`} className="activity-log-step" data-state={state}
          aria-current={state === "running" ? "step" : undefined}>
          <span className="activity-log-icon"><Icon aria-hidden="true" /></span>
          <div><h4>{label}</h4><p title={description}>{description}</p></div>
          {state === "done" && <Check className="activity-step-state" aria-label="เสร็จแล้ว" />}
          {state === "error" && <CircleAlert className="activity-step-state" aria-label="เกิดข้อผิดพลาดในขั้นตอนนี้" />}
        </li>;
      })}
    </ol>
    {pageCount > 1 && <nav className="activity-log-pages" aria-label="หน้าลำดับการทำงาน">
      <button type="button" className="secondary icon-button" aria-label="หน้าก่อนหน้า" disabled={page === 0}
        onClick={() => selectPage(page - 1)}><ChevronLeft aria-hidden="true" /></button>
      <span aria-live="polite">{page + 1} / {pageCount}</span>
      <button type="button" className="secondary icon-button" aria-label="หน้าถัดไป" disabled={page === pageCount - 1}
        onClick={() => selectPage(page + 1 === pageCount - 1 ? null : page + 1)}><ChevronRight aria-hidden="true" /></button>
    </nav>}
  </section>;
}

export function ActivityPage({ trace, onBack, replayQuestion, onStopReplay }: {
  trace: ActivityTrace | null;
  onBack: () => void;
  replayQuestion?: string;
  onStopReplay: () => void;
}) {
  const current = trace?.steps.at(-1);
  return <section className="activity-page" aria-labelledby="activity-title">
    <header className="activity-header">
      <h2 id="activity-title"><Activity aria-hidden="true" /> การทำงานของ LYLA</h2>
      <button className="secondary" type="button" onClick={replayQuestion ? onStopReplay : onBack}>
        {replayQuestion ? <><Square aria-hidden="true" /> ออกจากการเล่นย้อนหลัง</>
          : <><History aria-hidden="true" /> ประวัติ</>}
      </button>
    </header>
    <div className="activity-meta">
      {replayQuestion && <span className="replay-question" title={replayQuestion}>เล่นย้อนหลัง · {replayQuestion}</span>}
      <p className="activity-state" role="status" data-state={trace?.status ?? "idle"}>
        <span aria-hidden="true" />
        {trace ? stateLabels[trace.status] : "ส่งข้อความจากหน้าแชตเพื่อเริ่ม"}
        {trace?.status === "running" && current && ` · ${steps[current].label}`}
      </p>
      {trace && <ActivityClock start={trace.startedAt} end={trace.endedAt} />}
    </div>
    <div className="activity-canvas">
      <div className="activity-network-frame"><ActivityNetwork trace={trace} /></div>
      <ActivityLog key={trace?.id ?? "idle"} trace={trace} />
    </div>
  </section>;
}
