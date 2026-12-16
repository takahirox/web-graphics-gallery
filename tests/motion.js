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
  const brass = [300, 45, 84, 210];
  const flutes = [140, 66, 88, 196];
  for (const [name, crop, framesPerPose = 1] of [
    ['brass', brass],
    ['flutes', flutes],
    ['aisle', [155, 10, 135, 240]],
    ['floor', [50, 90, 380, 155]],
    ['optics', [115, 20, 250, 235]],
    ['brass-intermittent', brass, 2],
    ['flutes-intermittent', flutes, 2],
  ]) {
    const result = await page.evaluate(
      ([name, crop, framesPerPose]) => {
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
            yaw = 0.43 + t * 0.002 * framesPerPose,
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
        // One mouse pixel every other draw has the same mean speed as the continuous turn.
        const columns = framesPerPose === 2 ? [10, 11, 22, 23] : [2, 5, 8, 11];
        for (let i = -4; i < 12; i++) {
          for (let frame = 0; frame < framesPerPose; frame++) {
            const n = scene.draw(size, pose(i), frame === 0);
            history.push([n, scene.motionFrames || 0]);
            if (i >= 0) moving.push(capture(columns.indexOf(moving.length)));
          }
        }
        settle(pose(11), false);
        const stopped = capture(4);
        const image = strip.canvas.toDataURL('image/png');
        const still = ctx.canvas.toDataURL('image/jpeg', 0.97);
        const stats = [];
        let last, ref;
        for (let i = 0; i < moving.length; i++) {
          if (i % framesPerPose === 0) {
            scene.resetHistory?.();
            settle(pose(i / framesPerPose), true);
            ref = capture(-1);
          }
          if (i === moving.length - 1 && !ref.every((v, j) => stopped[j] === v))
            throw Error('Stale stop');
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
          const count = key === 'delta' ? stats.length - 1 : stats.length;
          summary[key] = key === 'white' ? total : total / count;
        }
        // Within a pair the reference cancels, leaving the actual change in brightness.
        if (framesPerPose === 2) {
          const repeats = stats.filter((_, i) => i % 2);
          summary.samePose = repeats.reduce((s, f) => s + f.delta, 0) / repeats.length;
        }
        return { summary, stats, history, image, still };
      },
      [name, crop, framesPerPose],
    );
    assert.deepEqual(errors, []);
    const { image, still, ...data } = result;
    console.log(name, result.summary);
    data.history.forEach((frame, i) => {
      const expected = process.env.BASELINE
        ? [1 + (i % framesPerPose), 0]
        : [1, Math.floor(i / framesPerPose) + 1];
      assert.deepEqual(frame, expected, `${name} history at draw ${i}`);
    });
    // SwiftShader at 7818f32. Apply the same 30% target to both cadences.
    const baseline = {
      brass: { delta: 10.72, white: 62, edges: 19.77 },
      flutes: { delta: 16.69, white: 159, edges: 19.25 },
      'brass-intermittent': { delta: 6.38, white: 58, edges: 19.74, samePose: 3.89 },
      'flutes-intermittent': { delta: 10.12, white: 169, edges: 19.08, samePose: 6.46 },
    }[name];
    if (!process.env.BASELINE && baseline) {
      const { delta, white, edges, samePose } = data.summary;
      assert.ok(delta < baseline.delta * 0.7, name + ' fluctuation');
      assert.ok(white < baseline.white * 0.7, name + ' bright outliers');
      assert.ok(edges > baseline.edges * 0.9, name + ' settled contrast');
      if (framesPerPose === 2)
        assert.ok(samePose < baseline.samePose * 0.7, name + ' change at identical pose');
    }
    await writeFile(out + '/' + name + '.png', Buffer.from(image.split(',')[1], 'base64'));
    await writeFile(out + '/' + name + '.jpg', Buffer.from(still.split(',')[1], 'base64'));
    await writeFile(out + '/' + name + '.json', JSON.stringify(data, null, 2));
  }
} finally {
  await browser.close();
  server.close();
}
