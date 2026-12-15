export const photoSamples = 16;

export function resolution(width, height, dpr, mobile, mode, autoScale) {
  const scale = { auto: autoScale, low: 0.4, standard: 0.7, high: 1, photo: 1.5 }[mode];
  const budget = mobile ? 960000 : 2100000;
  const base = Math.min(dpr, mobile ? 1.5 : 2, Math.sqrt(budget / (width * height)));
  const ratio = Math.min(base * scale, 4096 / Math.max(width, height));
  return [width, height].map((n) => Math.max(1, Math.round(n * ratio)));
}

// Ignore isolated stalls and require sustained headroom before spending more pixels.
export class Adaptive {
  scale = 0.65;
  intervals = [];
  update(ms) {
    this.intervals.push(ms);
    if (this.intervals.length < 12) return;
    const sorted = this.intervals.sort((a, b) => a - b);
    this.intervals = [];
    const median = sorted[6];
    if (median > 42) this.scale = Math.max(0.28, this.scale * 0.78);
    if (median < 24) this.scale = Math.min(1, this.scale + 0.08);
  }
}
