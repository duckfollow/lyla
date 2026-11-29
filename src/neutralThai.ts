// Keep quoted dialogue and code verbatim. Keep the preferred greeting and remove other gendered particles at sentence boundaries.
export function neutralThai(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]+`|“[^”]*”|"[^"\n]*"|‘[^’]*’)/u)
    .map((part, index) => index % 2 ? part : part.replace(
      /^สวัสดี[ \t]*(?:เธอ[ \t]*)?(?:ค่ะ|คะ)(?=$|[\s.!?…]|มีอะไร)|[ \t]*(?:นะ(?:ครับ|ค่ะ|คะ)|ครับผม|ครับ|ค่ะ|คะ)(?=[ \t]*(?:$|[.!?…\n]|\p{Extended_Pictographic}))/gu,
      (phrase) => {
        if (phrase.startsWith("สวัสดี")) return "สวัสดีค่ะ";
        return phrase.trimStart().startsWith("นะ") ? "นะ" : "";
      },
    ))
    .join("");
}
