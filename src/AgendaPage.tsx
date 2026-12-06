import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

export type AgendaDraft = { kind: "event" | "task"; title: string; day: string; time: string | null; end_day?: string | null };
export type AgendaReply = { reply: string; drafts: AgendaDraft[] };
type Item = AgendaDraft & { id: number; done: boolean };

function localDay(offset = 0, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}

const weekdays = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const monthFormat = new Intl.DateTimeFormat("th-TH", { month: "long", year: "numeric" });
const dayFormat = new Intl.DateTimeFormat("th-TH", { dateStyle: "full" });

function MonthCalendar({ day, selectedDay, today, revision, onSelect }: {
  day: string;
  selectedDay: string | null;
  today: string;
  revision: number;
  onSelect: (day: string, button: HTMLButtonElement) => void;
}) {
  const month = day.slice(0, 7);
  const first = new Date(`${month}-01T12:00:00`);
  const start = localDay(-first.getDay(), first);
  const gridStart = new Date(`${start}T12:00:00`);
  const days = Array.from({ length: 42 }, (_, offset) => localDay(offset, gridStart));
  const end = days[days.length - 1];
  const [entries, setEntries] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setEntries([]);
    void invoke<Item[]>("agenda_calendar", { start, end }).then((result) => {
      if (active) setEntries(result);
    }).catch((cause) => {
      if (active) setError(String(cause));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [start, end, revision]);

  const grouped = new Map<string, Item[]>();
  for (const entry of entries) {
    for (const date of days.filter((key) => key >= entry.day && key <= (entry.end_day ?? entry.day))) {
      const items = grouped.get(date) ?? [];
      items.push(entry);
      grouped.set(date, items);
    }
  }

  return <section className="agenda-calendar" aria-label="ปฏิทินรายเดือน" aria-busy={loading}>
    <div className="agenda-weekdays" aria-hidden="true">
      {weekdays.map((name) => <span key={name}>{name}</span>)}
    </div>
    <div className="agenda-days">
      {days.map((key) => {
        const items = grouped.get(key) ?? [];
        const label = dayFormat.format(new Date(`${key}T12:00:00`));
        return <button type="button" className="agenda-day" key={key}
          data-outside={!key.startsWith(month)} aria-current={key === today ? "date" : undefined}
          aria-pressed={key === selectedDay} aria-label={items.length ? `${label}, ${items.length} รายการ` : label}
          onClick={(event) => onSelect(key, event.currentTarget)}>
          <span className="agenda-day-number">{Number(key.slice(-2))}</span>
          {items.slice(0, 2).map((item) => <span key={item.id} className="agenda-calendar-item"
            data-kind={item.kind} data-done={item.done} title={item.title}>
            {item.time && `${item.time} `}{item.title}
          </span>)}
          {items.length > 2 && <span className="agenda-extra">+ {items.length - 2}</span>}
        </button>;
      })}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}

const AGENDA_PAGE_SIZE = 3;

function AgendaPager({ page, count, onChange }: { page: number; count: number; onChange: (page: number) => void }) {
  const pages = Math.ceil(count / AGENDA_PAGE_SIZE);
  if (pages <= 1) return null;
  return <nav className="agenda-pager" aria-label="หน้ารายการ">
    <button type="button" className="secondary icon-button" aria-label="หน้าก่อนหน้า" disabled={page === 0}
      onClick={() => onChange(page - 1)}><ChevronLeft aria-hidden="true" /></button>
    <span aria-live="polite">{page + 1} / {pages}</span>
    <button type="button" className="secondary icon-button" aria-label="หน้าถัดไป" disabled={page >= pages - 1}
      onClick={() => onChange(page + 1)}><ChevronRight aria-hidden="true" /></button>
  </nav>;
}

export function AgendaPage({ initial, onBack, onRead, reading }: {
  initial: AgendaDraft[];
  onBack: () => void;
  onRead: () => Promise<void>;
  reading: boolean;
}) {
  const [day, setDay] = useState(localDay);
  const [viewDay, setViewDay] = useState(localDay);
  const [detailsOpen, setDetailsOpen] = useState(initial.length > 0);
  const lastDayButton = useRef<HTMLButtonElement | null>(null);
  const [batch, setBatch] = useState<AgendaDraft[]>([]);
  const [form, setForm] = useState<AgendaDraft | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const editing = form !== null;

  useEffect(() => {
    if (editing) titleInput.current?.focus();
  }, [editing]);

  useEffect(() => {
    setError("");
    const initialDay = initial[0]?.day ?? localDay();
    setDay(initialDay);
    setViewDay(initialDay);
    setDetailsOpen(initial.length > 0);
    setForm(initial.length === 1 ? initial[0] : null);
    setBatch(initial.length > 1 ? initial : []);
    setPage(0);
  }, [initial]);

  useEffect(() => {
    if (!detailsOpen) return;
    let active = true;
    setLoading(true);
    setItems([]);
    void invoke<Item[]>("agenda_items", { day }).then((result) => {
      if (active) setItems(result);
    }).catch((cause) => {
      if (active) setError(String(cause));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [day, detailsOpen, revision]);

  async function mutate(action: () => Promise<void>) {
    setPending(true);
    setError("");
    try {
      await action();
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!form || pending) return;
    void mutate(async () => {
      await invoke("save_agenda_item", { draft: form });
      setDay(form.day);
      setViewDay(form.day);
      setForm(null);
    });
  }

  function closeDetails() {
    setDetailsOpen(false);
    const button = lastDayButton.current;
    if (button?.isConnected) requestAnimationFrame(() => button.focus({ preventScroll: true }));
  }

  const today = localDay();
  const firstOfView = new Date(`${viewDay.slice(0, 7)}-01T12:00:00`);

  function changeMonth(offset: number) {
    const nextMonth = new Date(firstOfView);
    nextMonth.setMonth(nextMonth.getMonth() + offset);
    setViewDay(localDay(0, nextMonth));
  }

  const count = batch.length || items.length;
  const currentPage = Math.min(page, Math.max(0, Math.ceil(count / AGENDA_PAGE_SIZE) - 1));
  const pageStart = currentPage * AGENDA_PAGE_SIZE;
  const pageItems = items.slice(pageStart, pageStart + AGENDA_PAGE_SIZE);
  return <section className="agenda-panel" aria-labelledby="agenda-title">
    <header className="agenda-page-header">
      <div className="agenda-title-row">
        <h2 id="agenda-title"><span className="agenda-title-icon"><CalendarDays aria-hidden="true" /></span> ปฏิทิน</h2>
        <button type="button" className="secondary agenda-back" onClick={onBack}>
          <ArrowLeft aria-hidden="true" /> กลับไปแชต
        </button>
      </div>
      <div className="agenda-toolbar">
        <div className="agenda-month-heading">
          <h3 aria-live="polite">{monthFormat.format(firstOfView)}</h3>
          <div className="agenda-month-nav" role="group" aria-label="เปลี่ยนเดือน">
            <button type="button" className="secondary icon-button" aria-label="เดือนก่อนหน้า"
              onClick={() => changeMonth(-1)}><ChevronLeft aria-hidden="true" /></button>
            <button type="button" className="secondary icon-button" aria-label="เดือนถัดไป"
              onClick={() => changeMonth(1)}><ChevronRight aria-hidden="true" /></button>
          </div>
        </div>
        <div className="agenda-toolbar-actions">
          <button type="button" className="secondary agenda-today" onClick={() => {
            setViewDay(today);
            if (detailsOpen) { setDay(today); setPage(0); }
          }}>วันนี้</button>
          <button type="button" className="secondary" disabled={reading}
            onClick={() => { void onRead().catch((cause) => setError(String(cause))); }}>
            <Volume2 aria-hidden="true" /> อ่านสรุปวันนี้
          </button>
        </div>
      </div>
    </header>
    <div className="agenda-workspace" data-details-open={detailsOpen}
      onKeyDown={(event) => {
        if (detailsOpen && event.key === "Escape") {
          event.preventDefault();
          closeDetails();
        }
      }}>
      <MonthCalendar day={viewDay} selectedDay={detailsOpen ? day : null} today={today} revision={revision}
        onSelect={(selected, button) => {
          lastDayButton.current = button;
          setPage(0);
          setDay(selected);
          setViewDay(selected);
          setDetailsOpen(true);
        }} />
      <aside className="agenda-details" aria-labelledby="agenda-detail-title" inert={!detailsOpen}>
        <div className="agenda-detail-content">
          <header className="agenda-detail-heading">
            <h3 id="agenda-detail-title" aria-live="polite">{form
              ? (form.kind === "event" ? "เพิ่มนัดหมาย" : "เพิ่มงาน")
              : dayFormat.format(new Date(`${day}T12:00:00`))}</h3>
            <button type="button" className="secondary icon-button" aria-label="ปิดรายละเอียดวันที่"
              onClick={closeDetails}><X aria-hidden="true" /></button>
          </header>
          {batch.length ? <section className="agenda-form" aria-labelledby="agenda-review">
      <h3 id="agenda-review">ตรวจนัดหมาย {batch.length} รายการ</h3>
      <ul className="agenda-batch">
        {batch.slice(pageStart, pageStart + AGENDA_PAGE_SIZE).map((draft, index) => <li key={index}>
          <time dateTime={draft.day}>{dayFormat.format(new Date(`${draft.day}T12:00:00`))}
            {draft.end_day && ` ถึง ${dayFormat.format(new Date(`${draft.end_day}T12:00:00`))}`}</time>
          <span title={draft.title}>{draft.title} · ตลอดวัน</span>
        </li>)}
      </ul>
      <AgendaPager page={currentPage} count={batch.length} onChange={setPage} />
      <div>
        <button type="button" className="primary" disabled={pending} onClick={() => {
          void mutate(async () => {
            await invoke("save_agenda_batch", { drafts: batch });
            setDay(batch[0].day);
            setViewDay(batch[0].day);
            setBatch([]);
            setPage(0);
          });
        }}>บันทึกทั้งหมด</button>
        <button type="button" className="secondary" disabled={pending} onClick={() => { setBatch([]); setPage(0); }}>ยกเลิก</button>
      </div>
          </section> : form ? <form className="agenda-form" onSubmit={save} aria-labelledby="agenda-detail-title">
            <label>ชื่อ<input ref={titleInput} required maxLength={240} value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
            <div className="agenda-date-fields" data-kind={form.kind}>
              <label>วันที่<input type="date" required value={form.day}
                onChange={(event) => setForm({ ...form, day: event.target.value })} /></label>
              {form.kind === "event" && <>
                <label>เวลา<input type="time" value={form.time ?? ""}
                  onChange={(event) => setForm({ ...form, time: event.target.value })} /></label>
                <label>ถึงวันที่<input type="date" min={form.day} value={form.end_day ?? ""}
                  onChange={(event) => setForm({ ...form, end_day: event.target.value || null })} /></label>
              </>}
            </div>
            <div>
              <button type="submit" className="primary" disabled={pending}>บันทึก</button>
              <button type="button" className="secondary" disabled={pending} onClick={() => setForm(null)}>ยกเลิก</button>
            </div>
          </form> : <>
            <div className="agenda-lists" aria-busy={loading}>
              {loading ? <p>กำลังโหลด…</p> : pageItems.length ? <ul>
                {pageItems.map((item) => <li key={item.id}>
                  {item.kind === "event" ? <>
                    <time>{item.time || "ตลอดวัน"}</time><span title={item.title}>{item.title}</span>
                  </> : <label>
                    <input type="checkbox" disabled={pending} checked={item.done} onChange={(event) => {
                      const done = event.target.checked;
                      void mutate(() => invoke("set_agenda_done", { id: item.id, done }));
                    }} />
                    <span title={item.title}>{item.title}{item.day < today && !item.done && <small> · ค้างจาก {item.day}</small>}</span>
                  </label>}
                </li>)}
              </ul> : <p>ไม่มีนัดหมายหรืองาน</p>}
            </div>
            <AgendaPager page={currentPage} count={items.length} onChange={setPage} />
            <div className="agenda-controls">
              <button type="button" className="primary" onClick={() => setForm({ kind: "event", title: "", day, time: null })}>เพิ่มนัดหมาย</button>
              <button type="button" className="secondary" onClick={() => setForm({ kind: "task", title: "", day, time: null })}>เพิ่มงาน</button>
            </div>
          </>}
        </div>
      </aside>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}
