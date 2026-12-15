import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Adaptive, resolution } from '../experiments/cathedral/site/quality.js';

test('compiled scene encloses every child and skips exactly one subtree', async () => {
  const { instance } = await WebAssembly.instantiate(await readFile('dist/cathedral/scene.wasm'));
  const wasm = instance.exports;
  wasm._initialize();
  assert.equal(wasm.build(), 251);
  const tree = new Float32Array(wasm.memory.buffer, wasm.nodes(), 251 * 12);
  const row = (i) => tree.slice(12 * i, 12 * (i + 1));
  assert.deepEqual([...row(0).slice(0, 8)], [-10, -1, -15, 251, 10, 15, 15, 0]);
  let leaves = 0;
  function visit(i, parent) {
    const n = row(i);
    assert.ok(n.length === 12 && n.every(Number.isFinite));
    for (const axis of [0, 1, 2]) {
      assert.ok(n[axis] < n[axis + 4]);
      assert.ok(parent[axis] <= n[axis] && parent[axis + 4] >= n[axis + 4]);
    }
    let end = i + 1;
    if (n[7] === 0) {
      end = visit(end, n);
      end = visit(end, n);
    } else {
      leaves++;
      assert.ok(n[7] >= 1 && n[7] <= 6);
      assert.ok(Math.abs(Math.hypot(n[10], n[11]) - 1) < 1e-6);
    }
    assert.equal(n[3], end);
    return end;
  }
  assert.equal(visit(0, row(0)), 251);
  assert.equal(leaves, 126);
  // Downward ray from (0,1,0) hits the central brass disc before the stone.
  let y = -Infinity,
    material;
  for (let i = 0; i < 251; i++) {
    const n = row(i);
    if (n[7] && n[0] <= 0 && n[4] >= 0 && n[2] <= 0 && n[6] >= 0 && n[5] <= 1 && n[5] > y) {
      y = n[5];
      material = n[7];
    }
  }
  assert.equal(material, 6);
  assert.ok(Math.abs(y - 0.465) < 1e-5);
  const before = tree.slice();
  wasm.build();
  assert.deepEqual(tree, before);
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
