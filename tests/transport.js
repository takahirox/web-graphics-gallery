// Run the same source injection, gather, atlas and material passes in both rooms.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';

const out = 'evidence/transport';
await mkdir(out, { recursive: true });
const { server, url } = await preview();
const browser = await chromium.launch(launchOptions);
try {
  for (const fixture of [true, false]) {
    const page = await browser.newPage();
    const errors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/main.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
    await page.goto(url + 'cathedral/');
    const result = await page.evaluate(async (fixture) => {
      const canvas = document.querySelector('canvas');
      const { renderer } = await import('./renderer.js');
      const scene = await renderer(canvas, (e) => console.error(e.message), fixture);
      const check = (ok, reason) => {
        if (!ok) throw Error(reason);
      };
      const view = fixture
        ? { eye: [0, 2, 8], yaw: 0, pitch: 0, sun: 0, dispersion: 1 }
        : { eye: [0, 1.85, 10.5], yaw: 0, pitch: 0.11, sun: 15, dispersion: 1 };
      const images = {},
        metrics = {};
      const draw = (v, reset = true) => scene.draw([960, 540], v, reset);
      const read = async () => {
        const { values, cells } = await scene.readLighting();
        check(
          values.every((x) => Number.isFinite(x) && x >= 0 && x < 32),
          'invalid HDR value',
        );
        return { values, cells };
      };
      const equal = (a, b) => a.every((x, i) => x === b[i]);
      let settled, direct;
      const graph = fixture
        ? new Uint32Array(
            await (
              await fetch(
                performance.getEntriesByType('resource').find((e) => e.name.endsWith('.bin')).name,
              )
            ).arrayBuffer(),
          )
        : null;
      for (const [name, gi, bounces] of [
        ['direct', 1, 1],
        ['one', 0, 1],
        ['multi', 0, 4],
        ['indirect', 2, 4],
      ]) {
        const v = { ...view, gi, bounces };
        draw(v);
        for (let i = 1; i < bounces; i++) draw(v, false);
        check(scene.gi.bounces === bounces, 'wrong iteration count');
        const { values, cells } = await read();
        if (name === 'direct') direct = values;
        if (fixture && name === 'one') {
          // Reconstruct one iteration independently. This detects applying
          // direct light twice, normalizing by hit count or reading new values.
          for (let i = 1; i < values.length / 4; i++) {
            const id = cells[i * 12 + 3];
            const color =
              id === 1 ? [0.78, 0.045, 0.022] : id === 3 ? [0.03, 0.66, 0.08] : [0.71, 0.71, 0.71];
            for (let c = 0; c < 3; c++) {
              let sum = 0;
              for (let j = graph[i]; j < graph[i + 1]; j++) {
                sum += direct[4 * (graph[j] & 65535) + c] + direct[4 * (graph[j] >>> 16) + c];
              }
              const expected = direct[4 * i + c] + (color[c] * 0.96 * sum) / 64;
              check(Math.abs(values[4 * i + c] - expected) < 0.00001, 'one-bounce energy mismatch');
            }
          }
        }
        if (name === 'multi') settled = values;
        if (name === 'indirect') check(equal(values, settled), 'diagnostic changed transport');
        // Interior wall faces away from the sun. Measure the middle of each
        // chamber independently, excluding the shadow bias region at edges.
        const left = [0, 0, 0],
          right = [0, 0, 0];
        const counts = [0, 0];
        for (let i = 1; i < values.length / 4; i++) {
          const [x, y, z] = cells.subarray(i * 12, i * 12 + 3);
          if (
            fixture &&
            !(
              z === -3 &&
              cells[i * 12 + 6] > 0.99 &&
              Math.abs(x) > 0.3 &&
              Math.abs(x) < 2.7 &&
              y > 0.5 &&
              y < 3.5
            )
          )
            continue;
          for (let j = 0; j < 3; j++) (x < 0 ? left : right)[j] += values[i * 4 + j];
          counts[x < 0 ? 0 : 1]++;
        }
        metrics[name] = [left, right].map((a, k) => a.map((v) => v / counts[k]));
        for (let i = 0; i < 4; i++) draw(v, false);
        images[name] = canvas.toDataURL('image/jpeg', 0.94);
        if (!fixture) {
          for (let i = 0; i < 4; i++) draw({ ...v, eye: [7.1, 1.85, 9], yaw: -0.12 }, i === 0);
          images['aisle-' + name] = canvas.toDataURL('image/jpeg', 0.94);
        }
      }
      if (!fixture) {
        const builds = scene.builds;
        draw({ ...view, gi: 2 });
        const reference = canvas.toDataURL();
        for (let i = 0; i < 12; i++) draw({ ...view, gi: 2, yaw: i * 0.52 });
        check(
          builds === scene.builds && equal(settled, (await read()).values),
          'view-dependent GI',
        );
        check(
          draw({ ...view, gi: 2 }) === 1 && canvas.toDataURL() === reference,
          'disocclusion left stale history',
        );
        for (const sun of [0, -36, 15]) {
          const v = { ...view, sun };
          check(draw(v) === 1 && scene.gi.bounces === 1, 'stale lighting');
          for (let i = 1; i < 4; i++) draw(v, false);
          const updated = (await read()).values;
          check(equal(updated, settled) === (sun === 15), 'sun reset mismatch');
          if (sun === 0) {
            draw({ ...v, dispersion: 0 });
            check(scene.gi.bounces === 1, 'dispersion failed to invalidate');
            for (let i = 1; i < 4; i++) draw({ ...v, dispersion: 0 }, false);
            check(!equal(updated, (await read()).values), 'prism did not transport light');
          }
        }
      }
      return { images, metrics };
    }, fixture);
    const prefix = out + (fixture ? '/box-' : '/hall-');
    console.log(prefix, result.metrics);
    for (const [name, image] of Object.entries(result.images))
      await writeFile(prefix + name + '.jpg', Buffer.from(image.split(',')[1], 'base64'));
    await writeFile(prefix + 'energy.json', JSON.stringify(result.metrics));
    assert.deepEqual(errors, []);
    const { direct, one, multi } = result.metrics;
    assert.ok(multi[0][0] > one[0][0] && one[0][0] > direct[0][0]);
    if (fixture) {
      assert.ok(direct[0].every((x) => x === 0));
      assert.ok(multi[0][0] > 1.5 * multi[0][1]);
      assert.ok(multi[1].every((x) => x < 0.00001));
    }
    assert.equal(new Set(Object.values(result.images)).size, Object.keys(result.images).length);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
