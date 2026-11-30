import { invoke } from "@tauri-apps/api/core";
import { Plus, Trash2, X } from "lucide-react";
import { useState, type FormEvent, type RefObject } from "react";

type Memory = { id: number; text: string };
export type Turn = { question: string; answer: string };

export function MemoryDialog({ dialog, onClearHistory }: {
  dialog: RefObject<HTMLDialogElement | null>;
  onClearHistory: () => void;
}) {
  const [notes, setNotes] = useState<Memory[]>([]);
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  async function update(action?: () => Promise<unknown>, success = "") {
    setPending(true);
    setFeedback("");
    try {
      await action?.();
      setNotes(await invoke<Memory[]>("list_memories"));
      setFeedback(success);
    } catch (error) {
      setFeedback(String(error));
    } finally {
      setPending(false);
    }
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    await update(async () => {
      await invoke("remember_memory", { text });
      setDraft("");
    }, "บันทึกความจำแล้ว");
  }

  return (
    <dialog ref={dialog} className="settings-panel memory-panel" aria-labelledby="memory-title"
      onToggle={(event) => { if (event.currentTarget.open) void update(); }}
      onClose={() => setConfirmClear(false)}>
      <header className="settings-header">
        <h2 id="memory-title">ความจำของไลล่า</h2>
        <button type="button" className="secondary icon-button" aria-label="ปิดความจำ"
          onClick={() => dialog.current?.close()}><X aria-hidden="true" /></button>
      </header>
      <form className="memory-form" onSubmit={add}>
        <label htmlFor="memory-note">สิ่งที่อยากให้จำ</label>
        <input id="memory-note" value={draft} maxLength={300} placeholder="ฉันชอบคำตอบสั้น ๆ"
          onChange={(event) => setDraft(event.target.value)} />
        <button className="primary" disabled={pending || !draft.trim()}><Plus aria-hidden="true" />บันทึก</button>
      </form>
      {feedback && <p role="status" className="memory-feedback">{feedback}</p>}
      {notes.length > 0 ? (
        <ul className="memory-list">
          {notes.map(({ id, text }) => (
            <li key={id}>
              <span>{text}</span>
              <button type="button" className="secondary icon-button" aria-label={`ลืม ${text}`}
                title="ลบความจำ" disabled={pending}
                onClick={() => void update(() => invoke("delete_memory", { id }), "ลบความจำแล้ว")}>
                <Trash2 aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="memory-hint">{pending ? "กำลังโหลด…" : "ยังไม่มีความจำที่บันทึกไว้"}</p>}
      <footer className="memory-footer">
        <p className="memory-hint">ไลล่าใช้ความจำและบทสนทนาล่าสุดกับ Ollama ที่เลือกไว้ในตั้งค่า</p>
        {confirmClear ? (
          <div className="memory-confirm">
            <button type="button" className="secondary" disabled={pending} onClick={() => setConfirmClear(false)}>ยกเลิก</button>
            <button type="button" className="primary" disabled={pending} onClick={() => void update(async () => {
              await invoke("clear_recent");
              onClearHistory();
              setConfirmClear(false);
            }, "ล้างแชตล่าสุดแล้ว")}>ยืนยันล้างแชต</button>
          </div>
        ) : (
          <button type="button" className="secondary" disabled={pending} onClick={() => setConfirmClear(true)}>
            <Trash2 aria-hidden="true" />ล้างแชตล่าสุด
          </button>
        )}
      </footer>
    </dialog>
  );
}
