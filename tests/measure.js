import { launchOptions } from './browser-config.js';
import { chromium } from 'playwright';
import { preview } from '../scripts/preview.js';
import { mkdir, writeFile } from 'node:fs/promises';

const width = Number(process.env.WIDTH || 480);
if (![480, 960].includes(width)) throw Error('Use WIDTH=480 or 960');
const rebuild = process.env.STAGE === 'rebuild';
if (rebuild && process.env.STILLS) throw Error('Forced rebuilds cannot accumulate still samples');
const out =
  'evidence/' + (process.env.PREFIX || '') + 'measure' + (process.env.STAGE || '') + width;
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
  await page.route('**/main.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  // Measure individual costs without exposing switches to visitors.
  if (process.env.STAGE === 'nofocus') {
    await page.route('**/lighting.js', async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      if (!source.includes('if (!mesh.fixture)')) throw Error('Focus source changed');
      await route.fulfill({ response, body: source.replace('if (!mesh.fixture)', 'if (false)') });
    });
  } else if (process.env.STAGE) {
    await page.route('**/renderer.js', async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      const variants = {
        rebuild: ['const update =', 'cachedSun = undefined; const update ='],
        unbounded: ['if (cam === reflection)', 'if (false)'],
        full: ['Math.ceil(x / 2)', 'Math.ceil(x)'],
      };
      const [from, to] = variants[process.env.STAGE];
      if (!source.includes(from)) throw Error('Stage source changed');
      let body = source.replace(from, to);
      if (process.env.STAGE === 'full')
        body = body.replace('if (cam === reflection)', 'if (false)');
      await route.fulfill({ response, body });
    });
  }
  if (process.env.BASELINE) {
    const { readFile } = await import('node:fs/promises');
    await page.route(/\/(renderer.js|hall.wgsl|scene.wasm|mineral.js)$/, async (route) => {
      const file = new URL(route.request().url()).pathname.split('/').pop();
      await route.fulfill({
        body: await readFile(process.env.BASELINE + '/cathedral/' + file),
        contentType: file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
      });
    });
  }
  await page.goto(url + 'cathedral/');
  const started = performance.now();
  console.log(
    browser.version(),
    await page.evaluate(async () => {
      window.canvas = document.querySelector('canvas');
      window.scene = await (
        await import('./renderer.js')
      ).renderer(canvas, (e) => console.error(e.message));
      return [scene.adapter.vendor, scene.adapter.architecture, scene.triangles];
    }),
  );
  const loadMs = performance.now() - started;
  for (const name of process.argv.slice(2).length
    ? process.argv.slice(2)
    : ['center', 'offset', 'aisle', 'reverse', 'sun', 'detail', 'pool', 'entrance', 'far', 'vault']) {
    const result = await page.evaluate(
      async ([name, width, still, rebuild]) => {
        function view(i) {
          const x = (name === 'offset' ? 3 : 0) + 0.25 * Math.sin(i * 0.3);
          const views = {
            aisle: [[7.1, 1.85, 9], -0.12, 0.14],
            reverse: [[2, 1.85, 8], Math.PI + 0.27, 0.32],
            detail: [[4.5, 1.85, 4], 0.43, 0.4],
            pool: [[0, 1.85, 6.9], 0, -0.71],
            focus: [[4.05, 1.85, 3.3], 0.25, -0.58],
            vault: [[1, 1.85, 4], -0.35, 1.39],
            entrance: [[0, 1.85, 10.5], 0, 0.11],
            far: [[2.5, 1.85, -14], Math.PI + 0.14, 0.11],
          };
          const [eye, yaw, pitch] = views[name] || [
            [x, 2.65, Math.sqrt(11.5 ** 2 - x * x)],
            -Math.asin(x / 11.5),
            Math.atan(0.51 / 11.5),
          ];
          return {
            eye,
            yaw: yaw + (views[name] ? x * 0.1 : 0),
            pitch,
            sun: name === 'sun' ? -36 : name === 'focus' ? 0 : 15,
            dispersion: 1,
          };
        }
        function drawStill() {
          scene.resetHistory?.();
          const camera = view(0);
          const target = 8;
          // Four GI gathers can reset history three times after the first draw.
          let samples = 0;
          for (let draws = 1; draws <= target + 3; draws++) {
            samples = scene.draw([960, 540], camera, draws === 1);
            if (samples === target) return { draws, samples };
          }
          throw Error(`${name}: expected ${target} accumulated samples, got ${samples}`);
        }
        if (still) {
          const summary = { name, ...drawStill() };
          return { summary, image: canvas.toDataURL('image/jpeg', 0.95) };
        }
        const convergence = [];
        const size = [width, (width * 9) / 16];
        // Forced invalidation has no stationary convergence or settled lighting.
        for (let i = 0; !rebuild && i < 19; i++) {
          const start = performance.now();
          const n = scene.draw(size, view(0), i === 0, true);
          await scene.queue.onSubmittedWorkDone();
          const ms = performance.now() - start;
          await scene.timer?.pending;
          convergence.push({ ms, n, bounce: scene.gi?.bounces, gi: scene.timer?.giMs });
          if (n === 16) break;
        }
        const times = [],
          passes = [];
        const initialBuilds = scene.builds;
        for (let i = 0; i < 36; i++) {
          const camera = view(i);
          const start = performance.now();
          scene.draw([width, (width * 9) / 16], camera, true, true);
          await scene.queue.onSubmittedWorkDone();
          const elapsed = performance.now() - start;
          await scene.timer?.pending;
          if (rebuild && (scene.builds !== initialBuilds + i + 1 || scene.gi.bounces !== 1))
            throw Error(`${name}: expected a fresh cube and first GI gather on every draw`);
          if (i >= 6) {
            times.push(elapsed);
            if (scene.timer?.ms) passes.push(scene.timer.ms);
          }
        }
        const sorted = times.toSorted((a, b) => a - b);
        const median = (values) => {
          const sorted = values.toSorted((a, b) => a - b);
          const mid = Math.floor(sorted.length / 2);
          return (sorted[mid] + sorted[sorted.length - 1 - mid]) / 2;
        };
        const summary = {
          name,
          width,
          median: median(times),
          p90: sorted[26],
          p95: sorted[28],
          fps: 30000 / times.reduce((a, b) => a + b),
          gpuMedian: passes.length ? [0, 1, 2].map((j) => median(passes.map((p) => p[j]))) : null,
        };
        // Time presented animation callbacks separately from serialized throughput.
        const ticks = [];
        for (let i = 0; i < 37; i++) {
          ticks.push(await new Promise(requestAnimationFrame));
          scene.draw(size, view(i), true);
        }
        await scene.queue.onSubmittedWorkDone();
        summary.rafFps = 30000 / (ticks[36] - ticks[6]);
        if (rebuild) {
          summary.stage = 'rebuild';
          return { summary, times, passes, ticks };
        }
        summary.settleMs = convergence.reduce((a, b) => a + b.ms, 0);
        summary.firstMs = convergence[0].ms;
        const start = performance.now();
        Object.assign(summary, drawStill());
        await scene.queue.onSubmittedWorkDone();
        summary.stillMs = performance.now() - start;
        const image = canvas.toDataURL('image/jpeg', 0.95);
        const changes = [];
        for (const sun of [-36, 15]) {
          for (let i = 0; i < 4; i++) {
            const start = performance.now();
            scene.draw(size, { ...view(0), sun }, i === 0, true);
            await scene.queue.onSubmittedWorkDone();
            const ms = performance.now() - start;
            await scene.timer?.pending;
            changes.push({ ms, gi: scene.timer?.giMs });
          }
        }
        return { summary, times, passes, image, changes, convergence, ticks };
      },
      [name, width, !!process.env.STILLS, rebuild],
    );
    if (errors.length) throw Error(errors.join('\n'));
    result.summary.loadMs = loadMs;
    console.log(result.summary);
    const { image, ...data } = result;
    if (!rebuild)
      await writeFile(out + '/' + name + '.jpg', Buffer.from(image.split(',')[1], 'base64'));
    await writeFile(out + '/' + name + '.json', JSON.stringify(data, null, 2));
  }
} finally {
  await browser.close();
  server.close();
}
