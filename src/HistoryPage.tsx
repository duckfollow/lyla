import { History, Play, Volume2, RotateCcw, Globe } from "lucide-react";
import { useState } from "react";
import type { ActivityStep } from "./ActivityPage";

export type HistoryEntry = {
  id: number;
  question: string;
  answer: string;
  steps: ActivityStep[];
  sources: { title: string; url: string }[];
  status: "done" | "error";
  createdAt?: number;
  model?: string;
  error?: string;
};

const dateFormat = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" });

export function HistoryPage({ entries, loading, disabled, voiceId, onPlay, onSpeak, onReuse, onSource }: {
  entries: HistoryEntry[];
  loading: boolean;
  disabled: boolean;
  voiceId: number | null;
  onPlay: (entry: HistoryEntry) => void;
  onSpeak: (entry: HistoryEntry) => void;
  onReuse: (entry: HistoryEntry) => void;
  onSource: (url: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<number>();
  const selected = entries.find((entry) => entry.id === selectedId) ?? entries[0];
  return <section className="activity-page action-history" aria-labelledby="history-title">
    <header className="activity-header">
      <h2 id="history-title"><History aria-hidden="true" /> ประวัติการทำงาน</h2>
    </header>
    {loading ? <p role="status">กำลังโหลดประวัติ…</p> : !selected ? <p>ยังไม่มีรายการในประวัติ</p> :
      <div className="history-content">
        <nav className="history-list" aria-label="รายการคำขอ">
          {entries.map((entry) => <button type="button" key={entry.id} className="secondary"
            aria-current={entry.id === selected.id ? "true" : undefined} onClick={() => setSelectedId(entry.id)}>
            <strong>{entry.question}</strong>
            <small>{entry.createdAt ? dateFormat.format(entry.createdAt) : "ประวัติเดิม"}
              {entry.status === "error" && " · พบข้อผิดพลาด"}</small>
          </button>)}
        </nav>
        <article className="history-detail">
          <h3>{selected.question}</h3>
          {selected.model && <small>{selected.model}</small>}
          <p className="history-answer">{selected.answer}</p>
          {selected.error && <p className="error">{selected.error}</p>}
          {selected.sources.length > 0 && <ul className="history-sources">
            {selected.sources.map((source) => <li key={source.url}>
              <button type="button" className="search-source" onClick={() => onSource(source.url)}>
                <Globe aria-hidden="true" />{source.title || source.url}
              </button>
            </li>)}
          </ul>}
          {!selected.steps.length && <p>รายการนี้ไม่มีข้อมูลขั้นตอนย้อนหลัง</p>}
          <div className="history-actions">
            {selected.steps.length > 0 && <button type="button" className="primary" disabled={disabled}
              onClick={() => onPlay(selected)}><Play aria-hidden="true" /> เล่นขั้นตอน
            </button>}
            {selected.answer && <button type="button" className="secondary" disabled={disabled}
              onClick={() => onSpeak(selected)}><Volume2 aria-hidden="true" />
              {voiceId === selected.id ? "กำลังเล่นเสียง…" : "ฟังคำตอบ"}
            </button>}
            <button type="button" className="secondary" disabled={disabled}
              onClick={() => onReuse(selected)}><RotateCcw aria-hidden="true" /> ใช้คำขออีกครั้ง</button>
          </div>
        </article>
      </div>}
  </section>;
}
