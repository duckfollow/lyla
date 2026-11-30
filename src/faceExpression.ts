export function faceExpression(phase: string, answer: string) {
  switch (phase) {
    case "requesting":
    case "recording":
      return "curious";
    case "searching":
      return "curious";
    case "thinking":
    case "transcribing":
    case "preparingVoice":
      return "focused";
    case "error":
      return "concerned";
    case "speaking":
    case "ready": {
      const opening = answer.trimStart();
      if (/^(?:ดีใจด้วย|ยินดีด้วย|เยี่ยมเลย|สำเร็จแล้ว|เก่งมาก)/u.test(opening)) return "happy";
      if (/^(?:เสียใจด้วย|น่าเสียดาย|เสียใจที่ได้ยิน|ฉันเสียใจ)/u.test(opening)) return "empathetic";
      if (/^(?:หยุดก่อน|ถอยออกมา|ปิดเครื่องก่อน|ใจเย็น ๆ ก่อน)/u.test(opening)) return "focused";
      return "neutral";
    }
    default:
      return "neutral";
  }
}
