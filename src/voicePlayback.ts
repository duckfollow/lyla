import { invoke } from "@tauri-apps/api/core";
import { thaiSpeech } from "./thaiSpeech";
import { smoothVoiceLevel } from "./voiceWaveform";

type Playback = {
  context: AudioContext | null;
  address: string;
  model: string;
  onPlaying: (playing: boolean) => void;
  onBlink: () => void;
  onSpeechLevel: (level: number | null) => void;
};

export async function playVoice(text: string, playback: Playback, clips?: Map<string, ArrayBuffer>) {
  const key = JSON.stringify([playback.address, playback.model, text]);
  let wav = clips?.get(key);
  if (!wav) {
    const spoken = await thaiSpeech(text, playback.address, playback.model);
    wav = await invoke<ArrayBuffer>("vachana_audio", { text: spoken });
    clips?.set(key, wav);
  }
  await playAudio(wav, playback);
}

async function playAudio(wav: ArrayBuffer, { context, onPlaying, onBlink, onSpeechLevel }: Playback) {
  const url = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
  const audio = new Audio();
  let source: MediaElementAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let frame: number | undefined;
  let quietSince: number | undefined;
  let lastBlink = 0;

  function stopMeter() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    quietSince = undefined;
    onPlaying(false);
    onSpeechLevel(null);
  }

  function startMeter() {
    onPlaying(true);
    if (!analyser || frame !== undefined) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const meter = analyser;
    const data = new Uint8Array(meter.fftSize);

    let level = 0;
    let lastFrame = performance.now();
    let soundStarted = false;

    function sample(timestamp: number) {
      meter.getByteTimeDomainData(data);
      level = smoothVoiceLevel(data, level, Math.min(50, timestamp - lastFrame));
      lastFrame = timestamp;
      const now = audio.currentTime;
      const audible = data.some((value) => Math.abs(value - 128) > 5);
      soundStarted ||= audible;
      if (soundStarted) {
        onSpeechLevel(reducedMotion ? 0 : level);
        if (reducedMotion) {
          frame = undefined;
          return;
        }
      }

      if (audible) {
        quietSince = undefined;
      } else {
        quietSince ??= now;
        if (now - quietSince >= 0.15 && now - lastBlink >= 2.8 && audio.duration - now > 0.2) {
          lastBlink = now;
          quietSince = Infinity; // Blink only once until speech resumes.
          if (!reducedMotion) onBlink();
        }
      }
      frame = requestAnimationFrame(sample);
    }
    frame = requestAnimationFrame(sample);
  }

  try {
    // Direct playback remains available if the WebView has not started its audio context.
    if (context?.state === "running") {
      analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      source = context.createMediaElementSource(audio);
      source.connect(analyser).connect(context.destination);
    }

    await new Promise<void>((resolve, reject) => {
      audio.addEventListener("playing", startMeter);
      audio.addEventListener("waiting", stopMeter);
      audio.addEventListener("pause", stopMeter);
      audio.addEventListener("ended", () => resolve(), { once: true });
      audio.addEventListener("error", () => reject(new Error("เล่นเสียงไม่ได้")), { once: true });
      audio.src = url;
      void audio.play().catch(reject);
    });
  } finally {
    audio.removeEventListener("playing", startMeter);
    audio.removeEventListener("waiting", stopMeter);
    audio.removeEventListener("pause", stopMeter);
    stopMeter();
    audio.pause();
    source?.disconnect();
    analyser?.disconnect();
    URL.revokeObjectURL(url);
  }
}
