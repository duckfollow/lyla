import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export type BatteryReading = [percent: number | null, pluggedIn: boolean, charging: boolean];
type Reading = { cpu: number | null; ram: [used: number, total: number] | null; battery: BatteryReading | null };
const idle = { cpu: false, ram: false, battery: null as BatteryReading | null };

function isHigh(percent: number | null, wasHigh: boolean) {
  return percent !== null && percent >= (wasHigh ? 75 : 85);
}

export function useSystemLoad() {
  const [load, setLoad] = useState(idle);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;

    async function sample() {
      try {
        const { cpu, ram, battery } = await invoke<Reading>("system_snapshot", { loadOnly: true });
        if (!active) return;
        const ramPercent = ram && ram[1] > 0 ? (100 * ram[0]) / ram[1] : null;
        setLoad((previous) => ({
          cpu: isHigh(cpu, previous.cpu),
          ram: isHigh(ramPercent, previous.ram),
          battery,
        }));
      } catch {
        if (active) setLoad(idle);
      } finally {
        if (active) timer = window.setTimeout(sample, 10000);
      }
    }

    void sample();
    return () => { active = false; window.clearTimeout(timer); };
  }, []);

  return load;
}
