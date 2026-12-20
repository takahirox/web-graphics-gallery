import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';
import { installXR, exerciseXR } from './atelier-xr.js';
import { Budget } from '../experiments/spatial-atelier/site/scene.js';

const budget = new Budget();
for (let i = 0; i < 10; i++) budget.sample(41);
assert.equal(budget.tier, 0);
assert.equal(budget.rays, 1);
for (let i = 0; i < 180; i++) budget.sample(16);
assert.equal(budget.tier, 2);
const output = 'evidence/atelier/';
await mkdir(output, { recursive: true });
const { url, server } = process.env.GALLERY_URL
  ? { url: process.env.GALLERY_URL }
  : await preview();
const route = url + 'spatial-atelier/';
const native = process.argv.includes('--native');
const browser = await chromium.launch(native ? { channel: 'chromium' } : launchOptions);
const errors = [];
async function open(width, height, touch = false) {
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: touch,
    hasTouch: touch,
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400 || !r.url().startsWith(url)) errors.push(r.url());
  });
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (name, ...args) {
      if (name !== 'webgpu' && name !== '2d') throw Error('Unexpected renderer ' + name);
      return get.call(this, name, ...args);
    };
  });
  return page;
}
async function ready(page) {
  await page.waitForSelector('nav button:visible,#error:visible');
  assert.equal(await page.textContent('#error'), '');
  await page.evaluate(async () => {
    const main = await import('./main.js');
    window.app = main.app;
    window.draw = main.draw;
    await app.device.queue.onSubmittedWorkDone();
  });
}
async function capture(page, name) {
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await app.device.queue.onSubmittedWorkDone();
    await new Promise(requestAnimationFrame);
  });
  assert.equal(await page.textContent('#error'), '');
  return page.screenshot({ path: output + name + '.jpg', quality: 94 });
}
async function images(page) {
  await page.evaluate(() => (document.querySelector('main').hidden = true));
  let traced;
  for (const name of ['rays-on', 'rays-off', 'dusk', 'detail']) {
    await page.evaluate((name) => {
      if (name === 'detail')
        app.orbit = { az: -0.47, el: 0.27, r: 2.12, target: [-0.64, 0.53, -0.54] };
      if (name === 'dusk') app.orbit = { az: -0.43, el: 0.38, r: 4.4, target: [0, 0.65, -0.44] };
      app.dusk = name === 'dusk';
      draw({ rays: name === 'rays-off' ? 0 : 2 });
    }, name);
    const pixels = await capture(page, name);
    if (name === 'rays-on') traced = pixels;
    if (name === 'rays-off') assert.ok(!pixels.equals(traced));
  }
  await page.evaluate(() => {
    app.scene.edit('select', 5);
    app.scene.edit('finish', 4);
    app.scene.edit('select', -1);
    app.orbit = { az: 0.42, el: 0.22, r: 1.23, target: [1.91, 0.99, -1.84] };
    draw();
  });
  await capture(page, 'sea-glass');
  await page.evaluate(() => {
    app.scene.edit('undo');
    app.scene.edit('select', -1);
  });
  await page.evaluate(() => {
    document.querySelector('main').hidden = false;
    document.querySelector('#home').click();
  });
}
async function interaction(touch) {
  const page = await open(...(touch ? [390, 800, true] : [1060, 710, false]));
  await page.addInitScript(() =>
    Object.defineProperty(window, 'XRGPUBinding', { value: undefined }),
  );
  await page.goto(url);
  const card = page.getByRole('link', { name: /Spatial Atelier/ });
  await card.locator('img').evaluate((img) => img.decode());
  assert.equal(await page.locator('a.experiment').count(), 5);
  await card.click();
  await page.waitForURL(route);
  await ready(page);
  const tap = (selector) => (touch ? page.locator(selector).tap() : page.locator(selector).click());
  const point = (x, y) => (touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
  const state = () =>
    page.evaluate(() => ({
      items: [...app.scene.items],
      selected: app.scene.selected,
      orbit: app.orbit,
    }));
  assert.equal(await page.locator('nav button').count(), 6);
  assert.equal((await state()).items.length, 48);
  assert.ok(await page.isDisabled('#ar'));
  await tap('#help');
  assert.match(await page.innerText('aside'), /Immersive AR needs/);
  await tap('#close');
  await page.evaluate(() => document.activeElement.blur());
  await capture(page, touch ? 'touch' : 'studio');
  if (!touch) {
    await images(page);
    const furnished = (await state()).items;
    await tap('nav button:last-child');
    for (const [x, y] of [[770, 300], [445, 460]]) {
      await point(x, y); // Cabinet front, then table pedestal.
      assert.deepEqual((await state()).items, furnished);
      assert.equal(await page.evaluate(() => app.pending), 5);
    }
    await point(445, 400); // Disc top.
    assert.equal((await state()).items.length, 56);
    const nudgeVase = async (x, y, height) => {
      const before = (await state()).items;
      assert.ok(Math.abs(before[49] - height) < 0.001);
      await tap('#move');
      await point(x, y);
      const after = (await state()).items;
      assert.equal(after[49], before[49]);
      const distance = Math.hypot(after[48] - before[48], after[50] - before[50]);
      assert.ok(distance > 0 && distance < 0.1, 'small move on the same support');
    };
    await nudgeVase(453, 400, 0.373);
    await tap('#move');
    await point(770, 272); // Cabinet top.
    await nudgeVase(778, 272, 0.716);
    await tap('#delete');
    await point(770, 300);
    assert.equal((await state()).selected, 4);
    for (let i = 0; i < 3; i++) await tap('#right');
    await tap('nav button:last-child');
    await point(885, 275); // On the rotated front, inside the unrotated bounds.
    assert.equal((await state()).items.length, 48);
    await point(760, 280); // Inside the rotated top, outside its unrotated bounds.
    assert.ok(Math.abs((await state()).items[49] - 0.716) < 0.001);
  }
  await tap('#reset');
  assert.equal((await state()).items.length, 0);
  const [x, y] = touch ? [170, 422] : [452, 392];
  for (let i = 1; i <= 3; i++) {
    await tap('nav button:nth-child(' + i + ')');
    await point(x + (i - 1) * (touch ? 38 : 104), y);
    assert.equal((await state()).items.length, 8 * i);
  }
  await tap('#delete');
  await tap('#undo');
  assert.equal((await state()).items.length, 24);
  await tap('#redo');
  assert.equal((await state()).items.length, 16);
  await point(x, y - 16);
  assert.equal((await state()).selected, 0);
  const original = (await state()).items;
  await tap('#move');
  await point(x - 42, y + 25);
  assert.notEqual((await state()).items[0], original[0]);
  await tap('#right');
  await tap('#colors button:nth-child(2)');
  const changed = (await state()).items;
  assert.ok(changed[3] > 0.26 && changed[5] === 1);
  const first = await capture(page, touch ? 'touch-edit' : 'edit');
  await tap('#colors button:nth-child(3)');
  assert.equal((await state()).items[5], 2);
  assert.ok(!first.equals(await capture(page, touch ? 'touch-finish' : 'finish')));
  assert.ok(
    await page.evaluate(() =>
      [...document.querySelectorAll('button:not([hidden])')].every((b) => {
        const r = b.getBoundingClientRect();
        return (
          !r.width ||
          (r.left >= 0 &&
            r.top >= 0 &&
            r.right <= innerWidth + 1 &&
            r.bottom <= innerHeight + 1 &&
            (b.ariaLabel || b.innerText))
        );
      }),
    ),
  );
  await tap('#light');
  assert.ok(await page.evaluate(() => app.dusk));
  if (!touch) {
    const before = (await state()).orbit;
    await page.mouse.move(450, 290);
    await page.mouse.down();
    await page.mouse.move(570, 338, { steps: 4 });
    await page.mouse.up();
    await page.mouse.wheel(0, 160);
    await page.locator('canvas').focus();
    await page.keyboard.press('ArrowLeft');
    assert.notEqual((await state()).orbit.az, before.az);
    assert.equal((await state()).items[0], changed[0]);
    await tap('#home');
    assert.deepEqual((await state()).orbit, before);
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !!document.activeElement.ariaLabel));
    await navigationBudget(page);
  } else {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, pts) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: pts.map((x, id) => ({ x, y: 310, id })),
      });
    await send('touchStart', [120, 210]);
    await send('touchMove', [100, 235]);
    await send('touchEnd', []);
    assert.ok((await state()).orbit.r < 5.12);
    assert.equal((await state()).items[0], changed[0]);
  }
  await page.close();
}
async function navigationBudget(page) {
  const result = await page.evaluate(async () => {
    // Drive the production keyboard and redraw loop with deterministic RAF times.
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const canvas = document.querySelector('canvas');
    const callbacks = [];
    let time = performance.now();
    window.requestAnimationFrame = (fn) => callbacks.push(fn);
    const frame = (ms, navigate = true) => {
      if (navigate)
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      time += ms;
      for (const fn of callbacks.splice(0)) fn(time);
    };
    const draws = [];
    app.renderer.studio = (_, format, options) =>
      draws.push([app.budget.tier, options.rays, options.samples]);
    Object.assign(app.budget, { tier: 2, slow: 0, fast: 0 });
    for (let i = 0; i < 6; i++) {
      frame(350);
      frame(16, false);
    }
    const idle = [draws.length, app.budget.slow, app.budget.tier];
    for (let i = 0; i < 11; i++) frame(350);
    const slow = draws.at(-1);
    for (let i = 0; i < 180; i++) frame(16);
    return { idle, slow, recovered: draws.at(-1) };
  });
  assert.deepEqual(result, { idle: [6, 0, 2], slow: [0, 1, 1], recovered: [2, 2, 4] });
}
async function xrDeviceFailure() {
  const page = await open(460, 620);
  await page.addInitScript(installXR, { rejectDevice: true });
  await page.goto(route);
  await ready(page);
  assert.ok(await page.evaluate(() => fixture.deviceRejected && !fixture.compatible));
  assert.ok(await page.isDisabled('#ar'));
  assert.equal(await page.locator('nav button').count(), 6);
  const studio = async () => {
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await app.device.queue.onSubmittedWorkDone();
    });
    return page.screenshot({ style: 'main { visibility: hidden; }' });
  };
  const furnished = await studio();
  await page.locator('#reset').click();
  assert.equal(await page.evaluate(() => app.scene.items.length), 0);
  assert.ok(!furnished.equals(await studio()));
  assert.equal(await page.textContent('#error'), '');
  await page.close();
}
async function touchOverlay(page) {
  const tap = (selector) => page.locator(selector).tap();
  const tick = () => page.evaluate(() => fixture.tick());
  await page.evaluate(() => {
    fixture.x = 0;
    fixture.yaw = 0;
  });
  await tap('#ar');
  await page.waitForSelector('main.xr');
  await tap('nav button:first-child');
  await tick();
  await tap('#cancel');
  await tap('nav button:last-child');
  await tick();
  await tap('#place');
  await tick();
  assert.deepEqual(
    await page.evaluate(() => [app.scene.items.length, app.scene.current[4]]),
    [8, 5],
  );
  await tap('#right');
  await tap('#colors button:nth-child(3)');
  await tap('#move');
  await page.evaluate(() => (fixture.x = -0.7));
  await tick();
  await tap('#place');
  await tick();
  const piece = await page.evaluate(() => [...app.scene.current]);
  assert.ok(Math.abs(piece[0] + 0.7) < 0.001 && piece[3] > 0.25 && piece[5] === 2);
  await tap('#delete');
  assert.equal(await page.evaluate(() => app.scene.items.length), 0);
  await tap('#undo');
  assert.deepEqual(await page.evaluate(() => [...app.scene.current]), piece);
  await tap('#reset');
  assert.equal(await page.evaluate(() => app.scene.items.length), 0);
  await tap('#ar');
  await page.waitForSelector('main:not(.xr)');
}
async function xr() {
  const page = await open(390, 800, true);
  await page.addInitScript(installXR);
  await page.goto(route);
  await ready(page);
  const { composite, ...result } = await page.evaluate(exerciseXR);
  await writeFile(output + 'synthetic.png', Buffer.from(composite.split(',')[1], 'base64'));
  await writeFile(output + 'xr.json', JSON.stringify(result, null, 2));
  console.log('XR fixture', result);
  await touchOverlay(page);
  const arrangement = () =>
    page.evaluate(() => ({
      items: [...app.scene.items],
      selected: app.scene.selected,
      pending: app.pending,
      history: app.scene.w.history(),
      orbit: app.orbit,
    }));
  const before = await arrangement();
  const ends = await page.evaluate(() => {
    fixture.defer = true;
    fixture.layer = null;
    return fixture.ends;
  });
  await page.locator('#ar').tap();
  await page.evaluate(async () => {
    if (!fixture.resume || !app.xr.starting) throw Error('Expected a pending XR request');
    app.device.destroy();
    await app.device.lost;
  });
  await page.waitForSelector('#error:visible');
  const warning = await page.innerText('#error');
  assert.match(warning, /device lost.*Reload/);
  await page.evaluate(() => fixture.resume());
  await page.waitForFunction(() => !app.xr.starting);
  assert.equal(await page.evaluate(() => fixture.ends), ends + 1, 'end late XR session');
  assert.ok(await page.evaluate(() => app.lost && !app.ar && !app.xr.session));
  assert.ok(await page.evaluate(() => !fixture.layer && !fixture.callback));
  for (const selector of ['#reset', '#undo', '#ar', 'nav button:first-child', '#delete']) {
    assert.ok(await page.isDisabled(selector));
    await page.locator(selector).evaluate((button) => button.click());
  }
  await page.touchscreen.tap(180, 395);
  await page.locator('canvas').press('n');
  await page.locator('canvas').press('ArrowRight');
  assert.deepEqual(await arrangement(), before);
  assert.ok(await page.isVisible('#error'));
  assert.equal(await page.innerText('#error'), warning);
  await page.close();
  const unavailable = await open(400, 700);
  await unavailable.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', { value: undefined }),
  );
  await unavailable.goto(route);
  await unavailable.waitForSelector('#error:visible');
  assert.match(await unavailable.innerText('#error'), /WebGPU is required/);
  await unavailable.close();
}
async function benchmark() {
  const page = await open(640, 416);
  await page.goto(route);
  await ready(page);
  const data = await page.evaluate(async () => {
    const { device, scene, budget, renderer, info } = app;
    const results = [];
    scene.edit('select', 1);
    const tick = () => new Promise(requestAnimationFrame);
    for (const rays of [0, 2, 1]) {
      budget.tier = rays === 1 ? 0 : 2;
      const rows = [];
      let last = await tick();
      for (let i = 0; i < 15; i++) {
        const start = performance.now();
        app.orbit.az = 0.24 + 0.012 * i;
        scene.edit('rotate', i % 2 ? 1 : -1);
        draw({ rays, profile: true });
        const cpu = performance.now() - start;
        const gpu = await renderer.gpuTime;
        await device.queue.onSubmittedWorkDone();
        const next = await tick();
        if (i >= 3) rows.push({ interval: next - last, cpu, gpu });
        last = next;
      }
      const mean = (k) => rows.reduce((s, r) => s + r[k], 0) / rows.length;
      const canvas = document.querySelector('canvas');
      results.push({
        rays,
        tier: budget.tier,
        size: [canvas.width, canvas.height],
        fps: 1000 / mean('interval'),
        interval: mean('interval'),
        cpu: mean('cpu'),
        gpu: mean('gpu'),
        rows,
      });
    }
    const counts = [];
    for (let i = 0; i < 80; i++) {
      scene.edit('reset');
      scene.edit('undo');
      counts.push(scene.w.memory.buffer.byteLength);
    }
    return {
      userAgent: navigator.userAgent,
      gpu: [info.vendor, info.architecture, info.device, info.description],
      results,
      memory: [Math.min(...counts), Math.max(...counts)],
      pipelines: renderer.pipelines.size,
      triangles: scene.bytes(1).length / 12,
    };
  });
  assert.equal(data.memory[0], data.memory[1]);
  assert.ok(data.pipelines <= 2);
  assert.equal(await page.textContent('#error'), '');
  data.browser = browser.version();
  data.native = native;
  await writeFile(output + 'benchmark.json', JSON.stringify(data, null, 2));
  console.log(data.gpu, data.browser, data.memory, data.triangles);
  console.table(data.results.map(({ rows, ...r }) => r));
  await page.close();
}
try {
  if (process.argv.includes('--benchmark')) await benchmark();
  else {
    await interaction(false);
    await interaction(true);
    await xrDeviceFailure();
    await xr();
    for (const file of ['gpu.js', 'scene.js', 'main.js', 'xr.js', 'atelier.wgsl'])
      assert.doesNotMatch(
        await readFile('experiments/spatial-atelier/site/' + file, 'utf8'),
        /webgl/i,
      );
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server?.close();
}
