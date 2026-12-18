// Run after building the two snapshots described in docs/horizon-circuit.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';

const { url, server } = await preview();
const browser = await chromium.launch(launchOptions);
const folder = 'evidence/horizon/';
await mkdir(folder, { recursive: true });
const results = [];
try {
  for (const [mode, renderer, physics] of [
    ['original', 'baseline', 'baseline'],
    ['matched', 'baseline', 'horizon-circuit'],
    ['current', 'horizon-circuit', 'horizon-circuit'],
    ['capacity', 'horizon-circuit', 'horizon-circuit'],
  ]) {
    const p = await browser.newPage({ viewport: { width: 640, height: 360 } });
    // Load the actual renderer with a single WASM instance. Leave the
    // normal page out of the measurement by replacing the entry document.
    await p.route('**/study.html', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<style>body{margin:0}</style><canvas></canvas>',
      }),
    );
    await p.goto(url + renderer + '/study.html');
    const row = await p.evaluate(
      async ({ mode, physics }) => {
        const { renderer } = await import('./gpu.js');
        const { instance } = await WebAssembly.instantiateStreaming(
          fetch('../' + physics + '/horizon.wasm'),
        );
        const wasm = instance.exports;
        wasm.init();
        const { memory, buffer } = wasm;
        const proxy = { memory, buffer };
        // Deliberately stack the maximum instance count at visible contacts.
        // Use the exported replay scratch area only in this isolated workload.
        const full = mode === 'capacity';
        if (full)
          proxy.buffer = (id) => {
            if (id === 14) return buffer(13);
            if (id === 15) return 384;
            if (id === 16) return 96;
            return buffer(id);
          };
        let error;
        const gpu = await renderer(
          document.querySelector('canvas'),
          proxy,
          (e) => (error = e),
          true,
        );
        gpu.resize(640, 360, 1);
        const { info } = gpu;
        const raf = () => new Promise(requestAnimationFrame);
        const rows = [];
        let filled = false;
        const samples = [];
        for (let i = 0; i < 20; i++) wasm.frame(0.25, 1, 16 / 9, 2);
        let last = await raf();
        for (let i = -45; i < 90; i++) {
          if (!i) info.gpu.length = 0;
          const flags = i < 15 ? 1 : i < 30 ? 5 : i < 45 ? 9 : i < 75 ? 25 : 21;
          const start = performance.now();
          wasm.frame(1 / 60, flags, 16 / 9, 2);
          const state = new Float32Array(memory.buffer, buffer(11), 24);
          const sim = performance.now() - start;
          if (full) {
            const marks = buffer(15),
              puffs = buffer(16);
            const items = new Float32Array(memory.buffer, buffer(14), (marks + puffs) * 12);
            const scratch = new Float32Array(memory.buffer, buffer(13), 480 * 12);
            if (marks && puffs) {
              filled = true;
              for (let j = 0; j < 480; j++) {
                const k = j < 384 ? j % marks : marks + ((j - 384) % puffs);
                scratch.set(items.subarray(k * 12, k * 12 + 12), j * 12);
              }
            }
          }
          const begin = performance.now();
          gpu.draw(false);
          const encode = performance.now() - begin;
          const now = await raf();
          if (error) throw Error(error);
          if (full && i >= 55 && !filled) throw Error('No visible contacts to replicate');
          if (i >= 0) {
            rows.push([now - last, sim, encode, info.marks || 0, info.puffs || 0]);
            samples.push([...state.slice(0, 11)]);
          }
          last = now;
        }
        const stats = (a) =>
          [0.5, 0.9, 0.95].map((q) => a.slice().sort((a, b) => a - b)[Math.ceil(q * a.length) - 1]);
        const { gpu: queries, ...metrics } = info;
        return {
          mode,
          ...metrics,
          wasmBytes: memory.buffer.byteLength,
          frame: stats(rows.map((r) => r[0])),
          sim: stats(rows.map((r) => r[1])),
          encode: stats(rows.map((r) => r[2])),
          peak: [3, 4].map((k) => Math.max(...rows.map((r) => r[k]))),
          driftFrame: stats(rows.slice(55).map((r) => r[0])),
          pass: queries.length ? stats(queries) : null,
          gpuSamples: queries.length,
          samples,
        };
      },
      { mode, physics },
    );
    await p.close();
    if (results.length > 1) assert.deepEqual(row.samples, results[1].samples);
    results.push(row);
    const { samples, ...summary } = row;
    console.log(summary);
  }
  await writeFile(folder + 'study.json', JSON.stringify(results));
} finally {
  await browser.close();
  server.close();
}
