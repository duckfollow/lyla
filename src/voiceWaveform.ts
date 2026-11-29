export function drawVoiceWaveform(canvas: HTMLCanvasElement | null, samples: Uint8Array | null) {
  const context = canvas?.getContext("2d");
  if (!canvas || !context) return;

  const { width, height } = canvas;
  const center = height / 2;
  const steps = 28;
  const points = Array.from({ length: steps + 1 }, (_, index) => {
    if (!samples || index === 0 || index === steps) return 0;
    const first = Math.floor((index - 1) * samples.length / steps);
    const last = Math.floor(index * samples.length / steps);
    let peak = 0;
    for (let sample = first; sample < last; sample++) {
      const amplitude = (samples[sample] - 128) / 128;
      if (Math.abs(amplitude) > Math.abs(peak)) peak = amplitude;
    }
    const taper = Math.sin(Math.PI * index / steps);
    const magnitude = Math.min(1, Math.max(0, Math.abs(peak) - 0.025) * 4);
    return Math.sign(peak) * magnitude * taper * (center - 5);
  });

  context.clearRect(0, 0, width, height);
  const inset = 8;
  const x = (index: number) => inset + index * (width - 2 * inset) / steps;
  const gradient = context.createLinearGradient(inset, 0, width - inset, 0);
  gradient.addColorStop(0, "#c8f48a22");
  gradient.addColorStop(0.5, "#d4f68b");
  gradient.addColorStop(1, "#c8f48a22");

  const y = (index: number) => center - points[index];
  context.beginPath();
  context.moveTo(x(0), center);
  for (let index = 1; index < steps; index++) {
    const next = index + 1;
    context.quadraticCurveTo(x(index), y(index), (x(index) + x(next)) / 2, (y(index) + y(next)) / 2);
  }
  context.lineTo(x(steps), center);
  context.strokeStyle = gradient;
  context.lineWidth = 2.5;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.stroke();
}
