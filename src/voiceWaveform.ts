export function smoothVoiceLevel(samples: Uint8Array, current: number, elapsed: number) {
  let energy = 0;
  for (const sample of samples) {
    energy += ((sample - 128) / 128) ** 2;
  }

  const rms = samples.length ? Math.sqrt(energy / samples.length) : 0;
  const target = Math.min(1, Math.max(0, rms - 0.02) * 4.5);
  const responseTime = target > current ? 55 : 140;
  const blend = 1 - Math.exp(-elapsed / responseTime);
  return current + (target - current) * blend;
}

export function drawVoiceWaveform(canvas: HTMLCanvasElement | null, level: number) {
  const context = canvas?.getContext("2d");
  if (!canvas || !context) return;

  const { width, height } = canvas;
  const center = height / 2;
  const halfLength = width * (0.19 + 0.19 * level);

  context.clearRect(0, 0, width, height);
  context.strokeStyle = "#d4f68b";
  context.lineWidth = 10;
  context.lineCap = "round";
  context.beginPath();
  context.moveTo(width / 2 - halfLength, center);
  context.lineTo(width / 2 + halfLength, center);
  context.stroke();
}
