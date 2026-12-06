import { invoke } from "@tauri-apps/api/core";
import { Activity, BatteryMedium, Clock3, Cpu, HardDrive, MemoryStick, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { BatteryReading } from "./useSystemLoad";

type Snapshot = {
  cpu: number | null;
  ram: [used: number, total: number] | null;
  disk: [free: number, total: number] | null;
  battery: BatteryReading | null;
  uptime: string | null;
};

function Metric({ label, icon, value, percent, detail }: {
  label: string;
  icon: ReactNode;
  value: string;
  percent?: number | null;
  detail: string;
}) {
  return <article className="system-metric">
    <h3>{icon}{label}</h3>
    <strong>{value}</strong>
    {percent != null && <meter aria-label={label} min={0} max={100} value={Math.max(0, Math.min(percent, 100))} />}
    <p>{detail}</p>
  </article>;
}

export function SystemDashboard({ dialog, open, onClose }: {
  dialog: RefObject<HTMLDialogElement | null>;
  open: boolean;
  onClose: () => void;
}) {
  const [metrics, setMetrics] = useState<Snapshot | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [error, setError] = useState(false);
  const pending = useRef<Promise<Snapshot> | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let timer: number;
    async function sample() {
      try {
        const request = pending.current ??= invoke<Snapshot>("system_snapshot");
        const result = await request.finally(() => {
          if (pending.current === request) pending.current = null;
        });
        if (!active) return;
        setMetrics(result);
        setUpdated(new Date());
        setError(false);
        if (result.cpu != null) {
          const cpu = result.cpu;
          setHistory((previous) => [...previous.slice(-29), cpu]);
        }
      } catch {
        if (active) setError(true);
      } finally {
        if (active) timer = window.setTimeout(sample, 3000);
      }
    }
    setHistory([]);
    void sample();
    return () => { active = false; window.clearTimeout(timer); };
  }, [open]);

  const cpu = metrics?.cpu;
  const ram = metrics?.ram;
  const disk = metrics?.disk;
  const battery = metrics?.battery;
  return <dialog className="settings-panel system-dashboard" ref={dialog} onClose={onClose} aria-labelledby="system-title">
    <header className="settings-header">
      <h2 id="system-title"><Activity aria-hidden="true" /> สถานะเครื่อง</h2>
      <button type="button" className="secondary icon-button" aria-label="ปิดสถานะเครื่อง"
        onClick={() => dialog.current?.close()}><X aria-hidden="true" /></button>
    </header>
    <div className="system-metrics">
      <Metric label="CPU" icon={<Cpu />} value={cpu != null ? `${cpu.toFixed(1)}%` : "—"}
        percent={cpu} detail="การใช้งานรวม" />
      <Metric label="RAM" icon={<MemoryStick />} value={ram ? `${ram[0].toFixed(1)} GiB` : "—"}
        percent={ram && ram[1] > 0 ? 100 * ram[0] / ram[1] : null}
        detail={ram ? `จาก ${ram[1].toFixed(1)} GiB` : "หน่วยความจำที่ใช้อยู่"} />
      <Metric label="ดิสก์" icon={<HardDrive />} value={disk ? `${disk[0].toFixed(1)} GiB` : "—"}
        percent={disk && disk[1] > 0 ? 100 * disk[0] / disk[1] : null}
        detail={disk ? `ว่างจาก ${disk[1].toFixed(1)} GiB` : "พื้นที่ว่าง"} />
      <Metric label="แบตเตอรี่" icon={<BatteryMedium />} value={battery?.[0] != null ? `${battery[0]}%` : "—"}
        percent={battery?.[0]} detail={battery ? (battery[2] ? "กำลังชาร์จ" : battery[1] ? "เสียบไฟอยู่" : "ใช้ไฟจากแบตเตอรี่") : "สถานะแหล่งจ่ายไฟ"} />
    </div>
    <section className="system-trend">
      <h3>การใช้งาน CPU ย้อนหลัง</h3>
      {history.length ? <div className="system-chart" role="img" aria-label={`กราฟการใช้งาน CPU ${history.length} ค่าล่าสุด`}>
        {history.map((value, index) => <span key={index} title={`${value.toFixed(1)}%`}
          style={{ height: `${Math.max(2, value)}%` }} />)}
      </div> : <p>รอข้อมูล CPU</p>}
    </section>
    <footer className="system-footer">
      <span><Clock3 aria-hidden="true" /> {metrics?.uptime ?? "—"}</span>
      <span role="status">{error ? "อัปเดตข้อมูลไม่ได้" : updated ? `อัปเดต ${updated.toLocaleTimeString("th-TH")}` : "กำลังอ่านข้อมูล…"}</span>
    </footer>
  </dialog>;
}
