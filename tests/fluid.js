import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { cpus } from 'node:os';

const benchmark = process.argv.includes('--benchmark');
const batch = benchmark && process.argv.includes('--batch');
const baseline = batch || (benchmark && process.argv.includes('--before'));
const soak = process.argv.includes('--soak');
const out = 'evidence/fluid';
await mkdir(out, { recursive: true });
const { url, server } = process.env.GALLERY_URL
  ? { url: process.env.GALLERY_URL }
  : await preview();
const browser = await chromium.launch(launchOptions);
const errors = [];
const report = { browser: browser.version(), cpu: cpus()[0].model, url, runs: [] };
const route = url + (baseline ? 'before/' : 'fluid-laboratory/');

async function open(options = {}) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' || /validation error|invalid (command|bind)/i.test(m.text()))
      errors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  page.on('requestfailed', (r) => errors.push(r.url()));
  return page;
}

async function shot(page, name) {
  return page.screenshot({ path: out + '/' + name + '.jpg', quality: 93, scale: 'css' });
}

async function controlled() {
  const page = await open({ viewport: { width: 1280, height: 800 } });
  // Instrument the original build only in the offline comparison. A second
  // control changes just the primitive batch, keeping the old sphere equations.
  if (baseline) {
    await page.route('**/before/gpu.js', async (request) => {
      const response = await request.fetch();
      let body = (await response.text())
        .replace('count: 4', 'count: 6')
        .replace('buffer(32, B.QUERY', 'buffer(48, B.QUERY')
        .replace('queries, 0, 4', 'queries, 0, 6')
        .replace(
          'view ? undefined : stamp',
          'pipeline === vertical ? stamp(undefined, 4) : pipeline === shade ? stamp(5) : view ? undefined : stamp',
        );
      if (batch)
        body = body
          .replace('triangle-strip', 'triangle-list')
          .replace('passes.layers, 4, count', 'passes.layers, 6 * count, 1');
      await request.fulfill({ response, body });
    });
    if (batch)
      await page.route('**/before/surface.wgsl', async (request) => {
        const response = await request.fetch();
        const body = (await response.text())
          .replace('let a = particles[j];', 'let a = particles[i/6];')
          .replace(
            'let corner = vec2f(f32(i & 1), f32(i >> 1))',
            'let k = array<u32,6>(0,1,2,2,1,3)[i%6]; let corner = vec2f(f32(k & 1), f32(k >> 1))',
          );
        await request.fulfill({ response, body });
      });
  }
  // Own the clock and use the production module without the UI animation loop.
  await page.goto(url);
  await page.evaluate(
    async ({ route, benchmark }) => {
      const { laboratory } = await import(route + 'gpu.js');
      document.querySelectorAll('link').forEach((el) => el.remove());
      const canvas = document.createElement('canvas');
      document.body.replaceChildren(canvas);
      document.body.style.margin = '0';
      globalThis.lab = await laboratory(canvas, (message) => console.error(message), benchmark);
      globalThis.read = async (source) => {
        const { device } = lab;
        const buffer = device.createBuffer({
          size: source.size,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        const cmd = device.createCommandEncoder();
        cmd.copyBufferToBuffer(source, 0, buffer, 0, source.size);
        device.queue.submit([cmd.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const result = buffer.getMappedRange().slice(0);
        buffer.destroy();
        return result;
      };
    },
    { route, benchmark },
  );
  return page;
}

async function state(page) {
  const sample = await page.evaluate(async () => {
    const a = new Float32Array(await read(lab.particles));
    const grid = new Int32Array(await read(lab.grid));
    let mass = 0,
      escaped = 0,
      peak = 0,
      contacts = 0,
      annulus = 0,
      moment = 0,
      density = 0,
      height = 0,
      energy = 0,
      hash = 0;
    for (let i = 0; i < grid.length; i += 4) mass += grid[i] / 4096;
    const r = 0.46 * (lab.info.detail ? 0.0625 : 0.1);
    for (let i = 0; i < a.length; i += 8) {
      const [x, y, z, m, vx, vy, vz, rho] = a.subarray(i, i + 8);
      const d = Math.hypot(x - 0.23, y - 0.49, z);
      if (
        m !== 1 ||
        Math.hypot(x, z) > 2 - r + 0.0001 ||
        y < r - 0.0001 ||
        y > 3.2501 ||
        d < 0.59 + r - 0.0001 ||
        Math.hypot(vx, vy, vz) > 6.501
      )
        escaped++;
      if (Math.hypot(x, z) > 0.95 && Math.hypot(x, z) < 1.8) {
        moment += y;
        annulus++;
      }
      if (d < 0.59 + r + 0.002) contacts++;
      peak = Math.max(peak, rho);
      density += rho;
      height = Math.max(height, y);
      energy += vx * vx + vy * vy + vz * vz;
      for (let j = i; j < i + 8; j++) hash = (Math.imul(hash, 31) + Math.round(a[j] * 1e5)) | 0;
    }
    const count = a.length / 8;
    return {
      ...lab.info,
      hash,
      finite: a.every(Number.isFinite),
      escaped,
      contacts,
      crest: height,
      columnDepth: (2 * moment) / annulus,
      energy: energy / count,
      peak,
      density: density / count,
      massError: Math.abs(mass / count - 1),
    };
  });
  console.log(JSON.stringify(sample));
  assert.ok(sample.finite && !sample.escaped);
  assert.ok(sample.massError < 0.003);
  assert.ok(sample.density > 0.35 && sample.density < 1.8 && sample.peak < 5);
  assert.ok(sample.contacts > 0);
  report.runs.push(sample);
  return sample;
}

async function stability(page, detail) {
  const reset = () =>
    page.evaluate((detail) => {
      lab.reset(detail);
      lab.resize(1280, 800);
      if (lab.steps(1) !== 5 || lab.steps(0) !== 0) throw Error('clock');
      lab.frame(18);
      return lab.device.queue.onSubmittedWorkDone();
    }, detail);
  await reset();
  const first = await state(page);
  if (detail) await shot(page, 'release');
  await reset();
  assert.equal((await state(page)).hash, first.hash);
  const advance = async (steps, opts = {}) => {
    await page.evaluate(
      async ({ steps, opts }) => {
        lab.frame(steps, opts);
        await lab.device.queue.onSubmittedWorkDone();
      },
      { steps, opts },
    );
  };
  await advance(12);
  const baseline = await state(page);
  assert.notEqual(baseline.hash, first.hash);
  const crest = detail && (await pixels(page, 'crest'));
  await reset();
  await advance(12, { push: 1, x: 0.34, y: 0.45, side: 1 });
  const perturbed = await state(page);
  assert.notEqual(perturbed.hash, baseline.hash);
  if (detail) change(crest, await pixels(page, 'stir'));
  await advance(36, { dx: 106, dy: 40 });
  if (detail) await shot(page, 'turn');
  for (const jet of [1.5, 0]) {
    for (let i = 0; i < 6; i++) {
      await advance(45, { jet });
      if (i === 2 || i === 5) await state(page);
    }
  }
  const resting = report.runs.at(-1);
  assert.ok(resting.crest < first.crest && resting.energy < first.energy);
  // At rest twice the mean particle height in an unobstructed column
  // estimates its depth. Compare with seed volume minus submerged brass,
  // allowing one particle spacing for the discrete top and bottom layers.
  const spacing = detail ? 0.0625 : 0.1;
  const depth = resting.columnDepth;
  const cap = (h) => Math.PI * (0.59 ** 2 * h - h ** 3 / 3);
  const filled = Math.PI * 4 * depth - (cap(depth - 0.49) - cap(-0.49));
  assert.ok(Math.abs(filled - resting.count * spacing ** 3) < Math.PI * 4 * spacing);
  if (soak) {
    // Stress repeated restarts of the pump over 30 more simulated seconds.
    for (let i = 0; i < 60; i++) {
      await page.evaluate(async (i) => {
        lab.frame(
          45,
          { jet: i % 10 < 8 ? 1.5 : 0, push: Number(i % 10 === 0), x: 0.45, y: 0.52, side: -1 },
          false,
        );
        await lab.device.queue.onSubmittedWorkDone();
      }, i);
      if (i % 5 === 4) await state(page);
    }
  }
}

async function measure(page, detail) {
  const result = await page.evaluate(async (detail) => {
    const { device, info } = lab;
    const times = [],
      physics = [],
      reconstruction = [],
      lighting = [],
      rendering = [];
    const iterations = 45,
      warmup = 10;
    const reset = () => {
      lab.reset(detail);
      lab.resize(800, 500);
    };
    reset();
    for (let i = -warmup; i < iterations; i++) {
      const start = performance.now();
      lab.frame(2);
      await device.queue.onSubmittedWorkDone();
      if (i < 0) continue;
      times.push(performance.now() - start);
      if (info.timing) {
        const stamps = new BigUint64Array(await read(lab.stamps));
        physics.push(Number(stamps[1] - stamps[0]) / 1e6);
        if (stamps.length >= 6) {
          reconstruction.push(Number(stamps[4] - stamps[2]) / 1e6);
          lighting.push(Number(stamps[3] - stamps[5]) / 1e6);
        }
        rendering.push(Number(stamps[3] - stamps[2]) / 1e6);
      }
    }
    const run = { ...info };
    if (!info.timing) {
      for (const render of [false, true]) {
        reset();
        for (let i = -warmup; i < iterations; i++) {
          if (render) {
            lab.frame(2, {}, false);
            await device.queue.onSubmittedWorkDone();
          }
          const start = performance.now();
          lab.frame(render ? 0 : 2, {}, render);
          await device.queue.onSubmittedWorkDone();
          if (i >= 0) (render ? rendering : physics).push(performance.now() - start);
        }
      }
    }
    function percentiles(samples) {
      samples.sort((a, b) => a - b);
      return [0.5, 0.9, 0.95].map((p) => samples[Math.ceil(samples.length * p) - 1]);
    }
    return {
      ...run,
      times: percentiles(times),
      physics: percentiles(physics),
      render: percentiles(rendering),
      reconstruction: percentiles(reconstruction),
      lighting: percentiles(lighting),
    };
  }, detail);
  console.log(result);
  assert.ok(result.times[0] > 0 && result.physics[0] > 0 && result.render[0] > 0);
  report.runs.push(result);
}

try {
  const page = await controlled();
  for (const detail of [false, true]) {
    if (benchmark) await measure(page, detail);
    else await stability(page, detail);
  }
  await page.close();
  if (!benchmark) {
    report.cadence = await autoCadence();
    for (const mobile of [false, true]) await interaction(mobile);
    for (const kind of ['unsupported', 'wasm', 'loss']) await failure(kind);
  }
  assert.deepEqual(errors, []);
  const measurement = batch ? '/batch.json' : baseline ? '/before.json' : '/benchmark.json';
  await writeFile(
    out + (benchmark ? measurement : soak ? '/soak.json' : '/results.json'),
    JSON.stringify(report, null, 2),
  );
} finally {
  await browser.close();
  server?.close();
}

// Compare only the central rendered region, independent of controls and text.
async function pixels(page, name) {
  const image = await shot(page, name);
  return page.evaluate(async (jpeg) => {
    const img = new Image();
    img.src = 'data:image/jpeg;base64,' + jpeg;
    await img.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(img, 0, img.height * 0.33, img.width, img.height * 0.34, 0, 0, 120, 48);
    return [...ctx.getImageData(0, 0, 120, 48).data];
  }, image.toString('base64'));
}

function change(a, b) {
  const diff = a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  assert.ok(diff > 0.4, `No visible change (${diff})`);
  return diff;
}

async function autoCadence() {
  // Keep Auto on the smaller grid with enough pixels to hit its resolution cap.
  const page = await open({ viewport: { width: 720, height: 360 }, deviceScaleFactor: 2 });
  await page.addInitScript(() => {
    let id = 0;
    const pending = new Map();
    window.requestAnimationFrame = (callback) => {
      pending.set(++id, callback);
      return id;
    };
    window.cancelAnimationFrame = (id) => pending.delete(id);
    window.tick = (now) => {
      const callbacks = [...pending.values()];
      pending.clear();
      for (const callback of callbacks) callback(now);
      return pending.size;
    };
  });
  await page.goto(route);
  const result = await page.evaluate(async () => {
    const { lab } = await import('./main.js');
    const { info } = lab;
    const initial = info.width;
    let now = 0,
      queued = 0;
    async function advance(frames, hz) {
      const start = info.steps;
      for (let i = 1; i <= frames; i++) {
        queued = Math.max(queued, tick(now + (i * 1000) / hz));
        if (i % 30 === 0) await lab.device.queue.onSubmittedWorkDone();
      }
      now += (frames * 1000) / hz;
      return info.steps - start;
    }
    // An idle camera redraw must not make Auto downscale at frame 30.
    await advance(20, 60);
    const pause = document.querySelector('#pause');
    pause.click();
    await advance(1, 60);
    const pausedFrames = info.frames;
    now += 10_000;
    const canvas = document.querySelector('canvas');
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await advance(1, 60);
    const redraws = info.frames - pausedFrames;
    pause.click();
    await advance(10, 60);
    const resumed = info.width;

    await advance(30, 25);
    const reduced = info.width;
    const steps60 = await advance(60, 60);
    const steps120 = await advance(120, 120);
    return { initial, redraws, resumed, reduced, queued, steps60, steps120 };
  });
  console.log('Auto cadence', result);
  assert.equal(result.redraws, 1);
  assert.equal(result.resumed, result.initial);
  assert.ok(result.reduced < result.initial);
  assert.equal(result.queued, 1);
  assert.ok(Math.abs(result.steps60 - 90) <= 1);
  assert.ok(Math.abs(result.steps120 - 90) <= 1);
  assert.equal(await page.textContent('#failure'), '');
  await page.close();
  return result;
}

async function interaction(mobile) {
  const name = mobile ? 'touch' : 'desktop';
  const viewport = mobile ? { width: 390, height: 780 } : { width: 940, height: 630 };
  const page = await open({ viewport, hasTouch: mobile, isMobile: mobile });
  const tap = (locator) => (mobile ? locator.tap() : locator.click());
  await page.goto(url);
  await page.locator('a.experiment').nth(1).waitFor();
  assert.equal(await page.locator('a.experiment').count(), 2);
  const card = page.getByRole('link', { name: /The Fluid Laboratory/ });
  assert.ok(
    await card.locator('img').evaluate(async (img) => {
      await img.decode();
      return img.naturalWidth === 1280;
    }),
  );
  await tap(card);
  await page.waitForURL(route);
  await page.locator('footer:visible, #failure:visible').waitFor();
  assert.equal(await page.textContent('#failure'), '');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const info = () => page.evaluate(async () => ({ ...(await import('./main.js')).lab.info }));
  const waitSteps = (steps) =>
    page.waitForFunction(async (n) => (await import('./main.js')).lab.info.steps >= n, steps);
  await waitSteps(3);
  const auto = await info();
  if (mobile) assert.equal(auto.detail, false);
  const cadence = await page.evaluate(async () => {
    const { info } = (await import('./main.js')).lab;
    const intervals = [];
    let last;
    for (let i = 0; i <= 45; i++) {
      const now = await new Promise(requestAnimationFrame);
      if (last !== undefined) intervals.push(now - last);
      last = now;
    }
    intervals.sort((a, b) => a - b);
    return {
      width: info.width,
      height: info.height,
      intervals: [0.5, 0.9, 0.95].map((p) => intervals[Math.ceil(p * intervals.length) - 1]),
    };
  });
  const first = await pixels(page, name + '-live');
  await waitSteps((await info()).steps + 12);
  const evolution = change(first, await pixels(page, name + '-flow'));
  // Observe the camera and brush uniforms while the solver is running.
  await page.evaluate(async () => {
    const { lab } = await import('./main.js');
    const queue = lab.device.queue;
    const write = queue.writeBuffer.bind(queue);
    window.stirred = false;
    queue.writeBuffer = (...args) => {
      const params = args[2];
      if (params instanceof Float32Array) {
        window.eyeX = params[20];
        if (params[30] !== 0) window.stirred = true;
      }
      write(...args);
    };
  });
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const x = viewport.width * 0.36,
    y = viewport.height * 0.48;
  if (mobile) {
    // Chromium can deliver a coalesced move after the next simulation step.
    const waitForOrbit = async (before) => {
      await page.waitForFunction((x) => window.eyeX !== x || window.stirred, before);
      assert.equal(await page.evaluate(() => window.stirred), false);
    };
    await page.waitForFunction(() => Number.isFinite(window.eyeX));
    const eye = await page.evaluate(() => window.eyeX);
    // A pinch can start several solver steps before the second finger lands.
    const firstFinger = { x: 120, y: 350, id: 1 };
    await touch('touchStart', firstFinger);
    await waitSteps((await info()).steps + 2);
    assert.equal(await page.evaluate(() => window.stirred), false);
    await touch('touchStart', firstFinger, { x: 230, y: 350, id: 2 });
    await touch('touchMove', { x: 148, y: 380, id: 1 }, { x: 320, y: 380, id: 2 });
    await waitForOrbit(eye);
    const afterPinch = await page.evaluate(() => window.eyeX);
    await touch('touchEnd', { x: 320, y: 380, id: 2 });
    await touch('touchMove', { x: 156, y: 380, id: 1 });
    await waitForOrbit(afterPinch);
    await waitSteps((await info()).steps + 3);
    await touch('touchEnd');
    await waitSteps((await info()).steps + 1);
    assert.equal(await page.evaluate(() => window.stirred), false);

    await touch('touchStart', { x, y, id: 1 });
    await touch('touchMove', { x: x + 45, y, id: 1 });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 50, y);
  }
  await page.waitForFunction(() => window.stirred);
  if (mobile) await touch('touchEnd');
  else await page.mouse.up();
  await tap(page.locator('#pause'));
  await page.getByText('Resume', { exact: true }).waitFor();
  // Pause queues one last redraw. Let it run before sampling the idle frame count.
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const paused = await info();
  const before = await pixels(page, name + '-paused');
  await page.waitForTimeout(300);
  assert.equal((await info()).frames, paused.frames);
  if (mobile) {
    await touch('touchStart', { x: 120, y: 350, id: 1 }, { x: 230, y: 350, id: 2 });
    await touch('touchMove', { x: 148, y: 380, id: 1 }, { x: 320, y: 380, id: 2 });
    await touch('touchEnd');
  } else {
    await page.keyboard.down('Shift');
    await page.mouse.move(360, 310);
    await page.mouse.down();
    await page.mouse.move(500, 355, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await page.mouse.wheel(0, -80);
  }
  const canvas = page.locator('canvas');
  assert.equal(await canvas.evaluate((c) => getComputedStyle(c).outlineStyle), 'none');
  assert.equal(
    await page.locator('#hint').evaluate((h) => getComputedStyle(h).outlineStyle),
    'none',
  );
  await page.waitForFunction(
    async (frames) => (await import('./main.js')).lab.info.frames > frames,
    paused.frames,
  );
  const orbit = change(before, await pixels(page, name + '-orbit'));
  assert.equal((await info()).steps, paused.steps);
  await page.getByRole('link', { name: 'Gallery' }).focus();
  await page.keyboard.press('Shift+Tab');
  assert.ok(await canvas.evaluate((c) => document.activeElement === c));
  assert.equal(
    await page.locator('#hint').evaluate((h) => getComputedStyle(h).outlineStyle),
    'solid',
  );
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await page.keyboard.press('-');
  await page.keyboard.press('Tab');
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle),
    'solid',
  );
  await tap(page.locator('#reset'));
  assert.equal((await info()).steps, 0);
  await page.locator('#quality').selectOption('Fine');
  const fine = await info();
  await page.locator('#quality').selectOption('Eco');
  assert.ok((await info()).count < fine.count);
  await page.locator('#jet').press('End');
  assert.equal(await page.inputValue('#jet'), '1.5');
  await tap(page.locator('#pause'));
  await waitSteps(4);
  await canvas.focus();
  await page.evaluate(() => {
    window.stirred = false;
  });
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.stirred);
  // Emulate a visibility transition without depending on the headless window manager.
  const hidden = await page.evaluate(async () => {
    const { lab } = await import('./main.js');
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    return lab.info.frames;
  });
  await page.waitForTimeout(200);
  assert.equal((await info()).frames, hidden);
  const steps = (await info()).steps;
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitSteps(steps + 1);
  await tap(page.locator('#meter'));
  assert.match(await page.innerText('#stats'), /drops .* steps/);
  assert.equal(await page.textContent('#failure'), '');
  report.runs.push({ name, auto, cadence, paused, evolution, orbit });
  await tap(page.getByRole('link', { name: 'Gallery' }));
  await page.waitForURL(url);
  await page.close();
}

async function failure(kind) {
  const page = await open();
  if (kind === 'unsupported')
    await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: null }));
  if (kind === 'wasm')
    await page.route('**/fluid.wasm', (route) => route.fulfill({ status: 200, body: 'invalid' }));
  await page.goto(route);
  if (kind === 'loss') {
    await page.locator('footer').waitFor();
    await page.evaluate(async () => (await import('./main.js')).lab.device.destroy());
  }
  await page.getByRole('alert').waitFor();
  assert.match(
    await page.textContent('#failure'),
    { unsupported: /required/, wasm: /WebAssembly/i, loss: /device lost/ }[kind],
  );
  await page.getByRole('link', { name: 'Gallery' }).click();
  await page.waitForURL(url);
  await page.close();
}
