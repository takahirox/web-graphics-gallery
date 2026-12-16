// Compare every moving frame with an independent 16-sample reference at its exact pose.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';

const out = 'evidence/' + (process.env.PREFIX || '') + 'motion';
await mkdir(out, { recursive: true });
const { server, url } = await preview();
const browser = await chromium.launch(launchOptions);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/main.js', (route) =>
    route.fulfill({ body: '', contentType: 'text/javascript' }),
  );
  await page.goto(url + 'cathedral/');
  const device = await page.evaluate(async () => {
    window.canvas = document.querySelector('canvas');
    const { renderer } = await import('./renderer.js');
    window.scene = await renderer(canvas, (e) => console.error(e.message));
    return [scene.adapter.vendor, scene.adapter.architecture, scene.triangles];
  });
  console.log(browser.version(), device);
  assert.ok(device[2] > 25000);
  for (const [name, crop] of Object.entries({
    brass: [300, 45, 84, 210],
    flutes: [140, 66, 88, 196],
    aisle: [155, 10, 135, 240],
    floor: [50, 90, 380, 155],
    optics: [115, 20, 250, 235],
  })) {
    const result = await page.evaluate(
      ([name, crop]) => {
        const size = [480, 270];
        const [x, y, width, height] = crop;
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        [ctx.canvas.width, ctx.canvas.height] = size;
        const strip = document.createElement('canvas').getContext('2d');
        strip.canvas.width = width * 5;
        strip.canvas.height = height;
        function capture(column) {
          ctx.drawImage(canvas, 0, 0);
          if (column >= 0)
            strip.drawImage(ctx.canvas, x, y, width, height, width * column, 0, width, height);
          const pixels = ctx.getImageData(x, y, width, height).data;
          return Float32Array.from(
            { length: width * height },
            (_, i) => (pixels[4 * i] + 2 * pixels[4 * i + 1] + pixels[4 * i + 2]) / 4,
          );
        }
        function pose(i) {
          const t = i - 6;
          let eye = [4.5, 1.85, 4],
            yaw = 0.43 + t * 0.002,
            pitch = 0.4;
          if (name === 'aisle') {
            eye = [7.1 + 0.05 * t, 1.85, 9 - 0.04 * t];
            yaw = -0.12;
            pitch = 0.14;
          } else if (name === 'floor') {
            eye = [4.05, 1.85, 3.3 - t * 0.05];
            yaw = 0.25;
            pitch = -0.58;
          } else if (name === 'optics') {
            eye = [t * 0.06, 1.85, 8];
            yaw = 0;
            pitch = 0;
          }
          return { eye, yaw, pitch, sun: name === 'floor' ? 0 : 15, dispersion: 1 };
        }
        function settle(view, reset) {
          for (let i = 0; i < 20; i++) if (scene.draw(size, view, reset && i === 0) === 16) return;
          throw Error('Did not settle');
        }
        settle(pose(-5), true);
        const builds = scene.builds;
        const moving = [],
          history = [];
        for (let i = -4; i < 12; i++) {
          const n = scene.draw(size, pose(i), true);
          history.push([n, scene.motionFrames || 0]);
          if (i >= 0) moving.push(capture([2, 5, 8, 11].indexOf(i)));
        }
        settle(pose(11), false);
        const stopped = capture(4);
        const image = strip.canvas.toDataURL('image/png');
        const still = ctx.canvas.toDataURL('image/jpeg', 0.97);
        const stats = [];
        let last;
        for (let i = 0; i < moving.length; i++) {
          scene.resetHistory?.();
          settle(pose(i), true);
          const ref = capture(-1);
          if (i === 11 && !ref.every((v, j) => stopped[j] === v)) throw Error('Stale stop');
          let error = 0,
            white = 0,
            delta = 0,
            edges = 0,
            sharp = 0;
          const residual = moving[i].map((v, j) => v - ref[j]);
          residual.forEach((v, j) => {
            error += Math.abs(v);
            if (moving[i][j] > 200 && v > 40) white++;
            if (last) delta += Math.abs(v - last[j]);
            if (j % width) {
              edges += Math.abs(ref[j] - ref[j - 1]);
              sharp += Math.abs(moving[i][j] - moving[i][j - 1]);
            }
          });
          const n = residual.length;
          stats.push({
            error: error / n,
            white,
            delta: delta / n,
            edges: edges / n,
            sharp: sharp / n,
          });
          last = residual;
        }
        if (builds !== scene.builds) throw Error('Unexpected probe rebuild');
        const summary = {};
        for (const key of Object.keys(stats[0])) {
          const total = stats.reduce((s, frame) => s + frame[key], 0);
          summary[key] = total / (key === 'white' ? 1 : key === 'delta' ? 11 : 12);
        }
        return { summary, stats, history, image, still };
      },
      [name, crop],
    );
    assert.deepEqual(errors, []);
    const { image, still, ...data } = result;
    assert.ok(
      data.history.every(
        ([n, count], i) => n === 1 && count === (process.env.BASELINE ? 0 : i + 1),
      ),
    );
    if (!process.env.BASELINE && (name === 'brass' || name === 'flutes')) {
      // SwiftShader baseline at 86916be. Require 30% less fluctuation and
      // fewer bright excursions without losing settled edge contrast.
      const [delta, white, edges] = name === 'brass' ? [10.72, 62, 19.77] : [16.69, 159, 19.25];
      assert.ok(data.summary.delta < delta * 0.7 && data.summary.white < white * 0.7);
      assert.ok(data.summary.edges > edges * 0.9);
    }
    console.log(name, result.summary);
    await writeFile(out + '/' + name + '.png', Buffer.from(image.split(',')[1], 'base64'));
    await writeFile(out + '/' + name + '.jpg', Buffer.from(still.split(',')[1], 'base64'));
    await writeFile(out + '/' + name + '.json', JSON.stringify(data, null, 2));
  }
} finally {
  await browser.close();
  server.close();
}
