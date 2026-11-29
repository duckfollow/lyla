export function speechSegments(text: string) {
  const englishRun = /([\p{Script=Latin}][\p{Script=Latin}\p{M}\d'’+./:@#&_-]*(?:[ \t,!?;:]+[\p{Script=Latin}\d][\p{Script=Latin}\p{M}\d'’+./:@#&_-]*)*)/gu;
  const segments: { voice: "phonon_audio" | "vachana_audio"; text: string }[] = [];

  for (const [index, part] of text.split(englishRun).entries()) {
    const value = part.trim();
    if (!value) continue;

    const previous = segments.at(-1);
    if (previous && !/[\p{L}\p{N}]/u.test(value)) {
      previous.text += value;
    } else {
      segments.push({ voice: index % 2 ? "phonon_audio" : "vachana_audio", text: value });
    }
  }
  return segments;
}
