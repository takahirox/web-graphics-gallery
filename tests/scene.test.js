import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { graphName } from '../experiments/cathedral/site/graph.js';
import { Adaptive, resolution } from '../experiments/cathedral/site/quality.js';

import { reset, walk } from '../experiments/cathedral/site/walk.js';

test('WASM exports finite triangles and consistent convex glass planes', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('dist/cathedral/scene.wasm'));
  const w = instance.exports;
  w._initialize();
  const count = w.build();
  const vertices = new Float32Array(w.memory.buffer, w.vertices(), count * 8);
  const planes = new Float32Array(w.memory.buffer, w.planes(), 24 * 4);
  assert.ok(vertices.every(Number.isFinite));
  assert.ok(count > 30000 && count === w.glass() + 6);
  const faces = new Set();
  for (let i = 0; i < count; i++) {
    const [x, y, z, m, nx, ny, nz] = vertices.subarray(i * 8, i * 8 + 7);
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 0.0001);
    if (i < w.opaque()) assert.ok(m <= 5);
    else if (i < w.room()) assert.ok(m === 6 || m === 7);
    else if (i >= w.glass()) assert.equal(m, 9);
    else {
      assert.equal(m, 8);
      for (let j = 0; j < planes.length; j += 4) {
        const [a, b, c, h] = planes.subarray(j, j + 4);
        const error = x * a + (y - 2.96) * b + z * c - h;
        assert.ok(error < 0.0001);
        if (a * nx + b * ny + c * nz > 0.9999) {
          assert.ok(Math.abs(error) < 0.0001);
          faces.add(j);
        }
      }
    }
  }
  assert.equal(faces.size, 24);
  const snapshot = vertices.slice();
  assert.equal(w.build(), count);
  assert.deepEqual(vertices, snapshot);
});

test('walk all the way around the pool, slide and stop at masonry', () => {
  const v = {};
  reset(v);
  walk(v, 0, 1, 10);
  assert.ok(v.eye[2] >= 6.8 && v.eye[2] < 6.9);
  walk(v, 0, -1, 0.8);
  walk(v, 1, 0, 2);
  walk(v, 0, 1, 10);
  assert.ok(v.eye[2] < -15 && v.eye[2] >= -15.15);
  walk(v, -1, 0, 10);
  assert.ok(v.eye[0] < -8.3 && v.eye[0] >= -8.42);
  walk(v, 0, -1, 12);
  assert.ok(v.eye[2] > 15 && v.eye[2] <= 15.15);
  reset(v);
  walk(v, 1, 0, 5.55 / 3.6);
  walk(v, 0, 1, 1);
  assert.ok(v.eye[2] >= 8.62 && v.eye[2] < 8.71);
  assert.equal(v.eye[1], 1.85);
  reset(v);
  v.yaw = Math.PI / 2;
  for (let i = 0; i < 60; i++) walk(v, 0, 1, 1 / 60);
  assert.ok(Math.abs(v.eye[0] - 3.6) < 0.00001);
});

test('adaptive scale responds to sustained slow and fast frames within bounds', () => {
  const controller = new Adaptive();
  const feed = (ms) => {
    for (let i = 0; i < 12; i++) controller.update(ms);
  };
  feed(33);
  assert.equal(controller.scale, 0.65);
  feed(80);
  assert.ok(controller.scale < 0.65);
  for (let i = 0; i < 12; i++) feed(80);
  assert.equal(controller.scale, 0.28);
  feed(16);
  assert.ok(controller.scale > 0.28);
  for (let i = 0; i < 12; i++) feed(16);
  assert.equal(controller.scale, 1);
  assert.deepEqual(resolution(390, 844, 3, true, 'high'), [585, 1266]);
  assert.deepEqual(resolution(1000, 600, 1, false, 'low'), [400, 240]);
  assert.deepEqual(resolution(1000, 600, 1, false, 'photo'), [1500, 900]);
});

test('two-sided chart texels are disjoint and sparse form factors conserve energy', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('dist/cathedral/scene.wasm'));
  const w = instance.exports;
  w._initialize();
  for (const name of ['build', 'box']) {
    const vertices = w[name]();
    const count = w.cell_count();
    assert.ok(count <= 65536);
    const buffer = w.memory.buffer;
    const rows = new Int32Array(buffer, w.surfels(), count * 12);
    const cells = new Float32Array(buffer, w.surfels(), rows.length);
    const used = new Set();
    const graph = await readFile('dist/cathedral/' + graphName(w, vertices));
    const offsets = new Uint32Array(graph.buffer, graph.byteOffset, count + 1);
    const indices = new Uint16Array(graph.buffer, graph.byteOffset, graph.length / 2);
    assert.equal(offsets[0], count + 1);
    assert.equal(offsets[count] * 4, graph.length);
    assert.ok(indices.subarray(offsets[0] * 2).every((i) => i < count));
    let rose = 0,
      side = 0;
    for (let i = 1; i < count; i++) {
      const k = i * 12;
      const x = rows[k + 8],
        y = rows[k + 9];
      assert.ok(x >= 0 && x < 512 && y >= 0 && y < 512);
      used.add(x + y * 512);
      assert.ok(cells[k + 10] > 0);
      assert.ok(offsets[i + 1] >= offsets[i] && offsets[i + 1] - offsets[i] <= 32);
      if (cells[k + 3] !== 0) continue;
      for (let j = offsets[i] * 2; j < offsets[i + 1] * 2; j++) {
        const target = indices[j] * 12;
        if (cells[target + 3] === 6) side++;
        if (cells[target + 3] === 5 && Math.hypot(cells[target], cells[target + 1] - 4.9) < 3.6)
          rose++;
      }
    }
    assert.equal(used.size, count - 1);
    if (name === 'build') assert.ok(rose > 0 && side > 0);
  }
});

test('sun through the prism produces finite dispersive floor flux and resets', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('dist/cathedral/scene.wasm'));
  const w = instance.exports;
  w._initialize();
  w.build();
  function sample(angle, dispersion) {
    const start = w.focus(-0.84 * Math.cos(angle), 0.542586, 0.84 * Math.sin(angle), dispersion);
    const flux = new Float32Array(w.memory.buffer, start, 4 * w.cell_count());
    assert.ok(flux.every((x) => Number.isFinite(x) && x >= 0));
    return new Uint8Array(w.memory.buffer, w.floor_image(), 256 * 256 * 4).slice();
  }
  const white = sample(0, 0);
  const split = sample(0, 1);
  assert.ok(white.some((x) => x > 0));
  assert.ok(white.every((x, i) => i % 4 || (x === white[i + 1] && x === white[i + 2])));
  assert.ok(split.some((x, i) => i % 4 === 0 && x !== split[i + 2]));
  assert.notDeepEqual(sample(Math.PI / 3, 1), split);
  assert.deepEqual(sample(0, 1), split);
});

test('the built site uses local WebGPU assets and the intended shader entry points', async () => {
  for (const root of ['experiments/cathedral/site/', 'dist/cathedral/']) {
    const files = await Promise.all(
      ['index.html', 'main.js', 'renderer.js', 'lighting.js', 'hall.wgsl', 'transport.wgsl'].map(
        (file) => readFile(root + file, 'utf8'),
      ),
    );
    const code = files.join('\n');
    assert.doesNotMatch(code, /webgl|\.glsl|https?:\/\//i);
    assert.match(code, /getContext\('webgpu'\)/);
    assert.match(code, /@compute @workgroup_size\(64\)\s+fn propagate/);
  }
});
