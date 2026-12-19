export const catalog = [
  ['Fold sofa', '2.04 × 0.85 × 0.89 m', '#e0c79b'],
  ['Reed chair', '0.81 × 0.85 × 0.89 m', '#5c7357'],
  ['Disc table', '1.00 × 1.00 × 0.37 m', '#784226'],
  ['Flute lamp', '0.51 × 0.51 × 1.65 m', '#364742'],
  ['Slat cabinet', '1.46 × 0.50 × 0.72 m', '#364742'],
  ['Bud vase', '0.27 × 0.27 × 0.31 m · 0.74 m with stems', '#ba5739'],
];
export const edits = [
  'undo',
  'redo',
  'reset',
  'add',
  'select',
  'move',
  'rotate',
  'finish',
  'delete',
];
export async function scene() {
  const {
    instance: { exports: w },
  } = await WebAssembly.instantiateStreaming(fetch('./atelier.wasm'));
  w.init();
  const bytes = (id) => new Uint8Array(w.memory.buffer, w.buffer(id, false), w.buffer(id, true));
  return {
    w,
    bytes,
    get items() {
      const b = bytes(4);
      return new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    },
    get selected() {
      return w.selected();
    },
    edit(name, arg = 0, p = [0, 0, 0]) {
      return !!w.edit(edits.indexOf(name), arg, ...p);
    },
    get current() {
      return this.items.slice(this.selected * 8, this.selected * 8 + 8);
    },
    furnish() {
      this.edit('add', 0, [-0.46, 0, -0.89]);
      this.edit('add', 1, [1.18, 0, 0.21]);
      this.edit('rotate', -3);
      this.edit('add', 2, [-0.34, 0, 0.26]);
      this.edit('add', 3, [-1.79, 0, -0.99]);
      this.edit('add', 4, [1.58, 0, -1.85]);
      this.edit('add', 5, [1.91, 0.716, -1.84]);
      w.clear_history();
    },
  };
}

export const unit = (a) => a.map((v) => v / Math.hypot(...a));
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
export function camera({ az, el, r, target }, width, height) {
  const c = Math.cos(az),
    s = Math.sin(az),
    h = Math.sin(el),
    g = Math.cos(el);
  const right = [c, 0, -s],
    up = [-s * h, g, -c * h],
    back = [g * s, h, g * c];
  const eye = target.map((v, i) => v + r * back[i]);
  const view = [
    ...back.flatMap((b, i) => [right[i], up[i], b, 0]),
    -dot(eye, right),
    -dot(eye, up),
    -dot(eye, back),
    1,
  ];
  const fy = Math.min(2.48, (1.83 * width) / height),
    fx = (fy * height) / width;
  const projection = [fx, 0, 0, 0, 0, fy, 0, 0, 0, 0, -100 / 99.97, -1, 0, 0, -3 / 99.97, 0];
  const ray = (u, v) =>
    unit(back.map((b, i) => (right[i] * (u * 2 - 1)) / fx + (up[i] * (1 - v * 2)) / fy - b));
  return { eye, view, projection, ray };
}

export function lighting(dusk = false) {
  return dusk
    ? {
        sun: [-0.42, 0.55, -0.72, 1.02],
        energy: [1.6, 0.66, 0.28],
        sh: [0.46, 0.58, 0.94],
        dusk: 1,
      }
    : {
        sun: [-0.78, 0.55, 0.31, 0.84],
        energy: [4.3, 3.76, 3.12],
        sh: [1.18, 1.23, 1.34, 0.36, 0.38, 0.42],
      };
}
export class Budget {
  constructor(xr = false) {
    this.tier = xr ? 1 : 2;
    this.slow = 0;
    this.fast = 0;
  }
  sample(ms) {
    if (ms > 1500 || ms <= 0) return;
    this.slow = ms > 26 ? this.slow + 1 : 0;
    this.fast = ms < 19 ? this.fast + 1 : 0;
    if (this.slow >= 5) {
      this.tier = Math.max(0, this.tier - 1);
      this.slow = 0;
    }
    if (this.fast >= 90) {
      this.tier = Math.min(2, this.tier + 1);
      this.fast = 0;
    }
  }
  get rays() {
    return this.tier === 2 ? 2 : 1;
  }
  get pixels() {
    return [340000, 700000, 1750000][this.tier];
  }
}
