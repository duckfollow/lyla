import { invoke } from "@tauri-apps/api/core";

const englishRun = /([\p{Script=Latin}][\p{Script=Latin}\p{M}\d'’+/@#&_-]*(?:[ \t]+[\p{Script=Latin}\d][\p{Script=Latin}\p{M}\d'’+/@#&_-]*)*)/gu;

const known: Readonly<Record<string, string>> = {
  lyla: "ไลล่า",
  ollama: "โอลามะ",
  macbook: "แมคบุ๊ก",
  macos: "แมคโอเอส",
  rust: "รัสต์",
  tauri: "ทอรี",
  wifi: "ไวไฟ",
  "wi-fi": "ไวไฟ",
  ai: "เอไอ",
  api: "เอพีไอ",
  usb: "ยูเอสบี",
  "ready when you are": "เรดดี เว็น ยู อาร์",
};

export async function thaiSpeech(text: string, address: string, model: string) {
  const parts = text.split(englishRun);
  const unknown = new Map<string, number>();
  for (let index = 1; index < parts.length; index += 2) {
    const key = parts[index].toLowerCase();
    const pronunciation = Object.hasOwn(known, key) ? known[key] : undefined;
    if (pronunciation) {
      parts[index] = pronunciation;
    } else if (!unknown.has(parts[index])) {
      unknown.set(parts[index], unknown.size);
    }
  }
  if (!unknown.size) return parts.join("");

  const readings = await invoke<string[]>("thai_pronunciations", {
    address, model, phrases: [...unknown.keys()],
  });
  return parts.map((part, index) => {
    const reading = index % 2 ? unknown.get(part) : undefined;
    return reading === undefined ? part : readings[reading];
  }).join("");
}
