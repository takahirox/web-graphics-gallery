import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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
