import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

type MicrophonePhase = "idle" | "requesting" | "recording" | "transcribing";

export function useMicrophone(onTranscript: (text: string) => void) {
  const [phase, setPhase] = useState<MicrophonePhase>("idle");
  const [error, setError] = useState("");
  const active = useRef(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const limit = useRef<number | undefined>(undefined);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      window.clearTimeout(limit.current);
      const current = recorder.current;
      if (current) {
        current.onstop = null;
        if (current.state !== "inactive") current.stop();
        current.stream.getTracks().forEach((track) => track.stop());
        recorder.current = null;
      }
    };
  }, []);

  async function toggle() {
    if (phase === "recording") {
      if (recorder.current?.state === "recording") recorder.current.stop();
      return;
    }
    if (phase !== "idle") return;

    setError("");
    setPhase("requesting");
    let stream: MediaStream | undefined;
    try {
      if (!navigator.mediaDevices || !globalThis.MediaRecorder?.isTypeSupported("audio/mp4")) {
        throw new Error("หน้าต่างนี้ไม่รองรับการบันทึกเสียง เปิด LYLA.app บน Mac");
      }
      if (!await invoke<boolean>("microphone_permission")) {
        throw new DOMException("ไม่ได้รับสิทธิ์ไมโครโฟน", "NotAllowedError");
      }
      if (!active.current) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
      if (!active.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const current = new MediaRecorder(stream, { mimeType: "audio/mp4" });
      const chunks: Blob[] = [];
      let recordingFailed = false;

      current.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      current.onerror = () => {
        recordingFailed = true;
        setError("บันทึกเสียงไม่ได้ ลองตรวจไมโครโฟนแล้วกดอีกครั้ง");
      };
      current.onstop = async () => {
        window.clearTimeout(limit.current);
        current.stream.getTracks().forEach((track) => track.stop());
        recorder.current = null;
        if (!active.current) return;
        if (recordingFailed) {
          setPhase("idle");
          return;
        }
        setPhase("transcribing");
        try {
          const audio = await new Blob(chunks, { type: current.mimeType }).arrayBuffer();
          const transcript = await invoke<string>("transcribe", audio);
          if (active.current) onTranscript(transcript);
        } catch (cause) {
          if (active.current) setError(String(cause));
        } finally {
          if (active.current) setPhase("idle");
        }
      };

      current.start();
      recorder.current = current;
      limit.current = window.setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, 30_000);
      setPhase("recording");
    } catch (cause) {
      stream?.getTracks().forEach((track) => track.stop());
      if (!active.current) return;
      setError(cause instanceof DOMException && cause.name === "NotAllowedError"
        ? "อนุญาตไมโครโฟนให้ LYLA ใน System Settings → Privacy & Security → Microphone"
        : String(cause));
      setPhase("idle");
    }
  }

  return { phase, error, toggle };
}
