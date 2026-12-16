// Run exactly the same procedural generator with the build-only tracer.
import { readFile, writeFile } from 'node:fs/promises';
import { graphName } from '../experiments/cathedral/site/graph.js';

const { instance } = await WebAssembly.instantiate(await readFile(process.argv[2]));
const w = instance.exports;
w._initialize();
for (const name of ['build', 'box']) {
  const vertices = w[name]();
  const count = w.cell_count();
  const rays = new Uint16Array(w.memory.buffer, w.bake(), count * 64);
  // Compact away misses and empty rows. Offsets and pairs share a buffer
  // in 32-bit words. Retain the original Monte Carlo denominator in WGSL.
  const table = new Uint32Array(count + 1 + rays.length / 2);
  const hits = new Uint16Array(table.buffer);
  let end = (count + 1) * 2;
  for (let i = 0; i < count; i++) {
    table[i] = end / 2;
    for (let j = 0; j < 64; j++) {
      const hit = rays[i * 64 + j];
      if (hit) hits[end++] = hit;
    }
    if (end % 2) end++;
  }
  table[count] = end / 2;
  const file = graphName(w, vertices);
  console.log(file, vertices / 3, 'triangles,', count, 'surface samples,', end * 2, 'bytes');
  await writeFile('dist/cathedral/' + file, table.subarray(0, end / 2));
}
