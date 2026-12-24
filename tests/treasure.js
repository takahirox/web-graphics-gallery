import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';
import { installXR, exerciseXR } from './treasure-xr.js';
import { directTouch, landscapeTouch } from './treasure-touch.js';
import { motion } from './treasure-motion.js';
import { camera, project } from '../experiments/hidden-treasure/site/camera.js';
import { Budget } from '../experiments/hidden-treasure/site/gpu.js';
const budget = new Budget();
for (let i = 0; i < 15; i++) budget.sample(38);
assert.equal(budget.rays, 2);
for (let i = 0; i < 270; i++) budget.sample(16);
assert.equal(budget.rays, 12);
const out = 'evidence/treasure/';
await mkdir(out, { recursive: true });
const { server, url } = process.env.GALLERY_URL
  ? { url: process.env.GALLERY_URL }
  : await preview();
const browser = await chromium.launch(launchOptions);
const route = url + 'hidden-treasure/';
const results = {
  browser: browser.version(),
  platform: process.platform,
  flags: launchOptions.args,
};
const errors = [];
async function tab(deviceScaleFactor = 1) {
  const p = await browser.newPage({
    viewport: { width: 390, height: 800 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor,
  });
  p.on('console', (m) => {
    if (m.type() === 'error') {
      console.log(m.text().slice(0, 400));
      errors.push(m.text());
    }
  });
  p.on('pageerror', (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  p.on('response', (r) => {
    if (r.status() >= 400 || !r.url().startsWith(url)) errors.push(r.url());
  });
  return p;
}
async function checkLayout(p) {
  const { width, height } = p.viewportSize();
  const issues = await p.evaluate(() => {
    const list = [...document.querySelectorAll('button, strong, #mode, #tip, #aim')].filter(
      (el) => el.offsetHeight > 0,
    );
    const issues = [];
    for (const [index, a] of list.entries()) {
      const box = a.getBoundingClientRect();
      if (
        box.bottom > innerHeight ||
        box.right > innerWidth ||
        box.left < 0 ||
        box.top < 0 ||
        (a.tagName === 'BUTTON' && (box.width < 44 || box.height < 44))
      )
        issues.push(a.id);
      for (const b of list.slice(index + 1)) {
        const other = b.getBoundingClientRect();
        if (
          other.bottom > box.top &&
          other.left < box.right &&
          other.top < box.bottom &&
          other.right > box.left
        )
          issues.push(a.id + ' overlaps ' + b.id);
      }
    }
    return issues;
  });
  assert.deepEqual(issues, [], 'layout at ' + width + ' × ' + height + ' ' + issues.join());
}
async function play(landscape = false) {
  const p = await tab();
  if (landscape) await p.setViewportSize({ width: 800, height: 390 });
  await p.addInitScript(() => Object.defineProperty(window, 'XRGPUBinding', { value: undefined }));
  await p.goto(url);
  const link = p.getByRole('link', { name: /Hidden Treasure/ });
  await link.locator('img').evaluate((i) => i.decode());
  await link.tap();
  await p.waitForURL(route);
  await p.waitForSelector('#preview:enabled');
  assert.ok(await p.isDisabled('#ar'));
  assert.match(await p.textContent('#error'), /unavailable/);
  await p.evaluate(async () => (window.g = (await import('./main.js')).app));
  const shot = async (name) =>
    p.screenshot({ path: out + (landscape ? 'landscape-' : '') + name + '.jpg', quality: 95 });
  const tap = async (id = 'action') => {
    const el = p.locator('#' + id);
    await el.tap({ timeout: 6000 });
  };
  const stage = (phase, timeout = 8000) =>
    p.waitForFunction((phase) => g.phase === phase, phase, { timeout });
  const move = async (x) => {
    const cd = await p.context().newCDPSession(p);
    const touch = (type, pos) =>
      cd.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: pos ? [{ x: pos, y: landscape ? 184 : 520 }] : [],
      });
    await touch('touchStart', 345);
    await touch('touchMove', 345 - x * (landscape ? 390 / 800 : 1));
    await touch('touchEnd');
    await cd.detach();
    await p.waitForTimeout(200);
  };
  await shot('portrait');
  await tap('preview');
  await p.waitForFunction(() => g.screen && !g.covered);
  assert.ok(await p.isHidden('#action'));
  assert.equal(await p.locator('#aim').count(), 0);
  const { width, height } = p.viewportSize();
  const point = async ([x, y, z], seek = false) => {
    const cam = camera(
      { az: 0, el: 0.43, r: 0.88, target: [0.08, seek ? 0.075 : 0, 0] },
      width,
      height,
    );
    const [u, v] = project(cam, [x, y, z]);
    await p.touchscreen.tap(Math.round(width * u), Math.round(height * v));
  };
  const first = [-0.14, 0, -0.16],
    second = [0.3, 0, 0.02];
  const placed = async (index, expected) => {
    await p.waitForFunction(
      ([i, x]) => g.count > i && Math.abs(g.w.item(i, 0) - x) < 0.01,
      [index, expected[0]],
      { timeout: 5000 },
    );
    const actual = await p.evaluate((i) => [0, 1, 2].map((j) => g.w.item(i, j)), index);
    actual.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 0.01));
    await p.waitForFunction(() => g.screen);
    return actual;
  };
  await point(first);
  const left = await placed(0, first);
  await shot('placing');
  await tap('move');
  await p.waitForFunction(() => g.screen);
  await point([0.245, 0, -0.18]);
  await placed(0, [0.245, 0, -0.18]);
  await tap('undo');
  await tap('remove');
  await p.waitForFunction(() => g.count === 0);
  await tap('undo');
  await p.waitForFunction(() => g.screen);
  await point(second);
  const right = await placed(1, second);
  results[landscape ? 'landscape' : 'portrait'] = { left, right };
  await point([first[0], 0.075, first[2]]);
  await p.waitForFunction(() => g.index === 0);
  await tap('cycle');
  // Leave a real hiding draw on the canvas while its readback blocks the
  // preview loop. Move the chest away from the center of the handoff dialog.
  for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowRight');
  await p.evaluate(() => {
    const draw = g.renderer.draw;
    g.renderer.draw = async function (args) {
      const result = await draw.call(this, args);
      await new Promise((release) => {
        if (args.objects.length) window.finishHide = release;
        else {
          this.draw = draw;
          window.finishPass = release;
        }
      });
      return result;
    };
  });
  await p.waitForFunction(() => !!window.finishHide);
  await tap();
  await stage('pass');
  const cover = p.locator('main');
  const opaque = () =>
    cover.evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        style.backgroundColor.startsWith('rgb(') &&
        style.opacity === '1' &&
        style.visibility === 'visible'
      );
    });
  assert.deepEqual(await cover.boundingBox(), { x: 0, y: 0, ...p.viewportSize() });
  assert.ok(await opaque(), 'last hiding frame exposed during preview handoff');
  await shot('handoff-pending');
  await p.evaluate(() => window.finishHide());
  await p.waitForFunction(() => !!window.finishPass);
  assert.ok(await opaque(), 'late hiding readback removed the cover');
  await p.evaluate(() => window.finishPass());
  await p.waitForFunction(
    () => getComputedStyle(document.querySelector('main')).backgroundColor === 'rgba(0, 0, 0, 0)',
  );
  await shot('handoff');
  assert.ok(await p.isHidden('#tools'));
  assert.equal(await p.evaluate(() => g.objects().length), 0);
  await tap();
  await stage('seek');
  await p.waitForFunction(() => g.screen && !g.covered);
  assert.ok(await p.isHidden('#edits'));
  assert.ok(await p.isHidden('#action'));
  await point([0.08, 0.075, 0], true);
  await p.waitForFunction(() => !g.pending && !g.touch);
  assert.equal(await p.evaluate(() => g.w.status(5)), 0);
  await shot('hunt');
  const discoveries = [];
  for (const [i, [x, , z]] of [first, second].entries()) {
    const start = performance.now();
    await point([x, 0.075, z], true);
    await stage('open');
    const opened = performance.now();
    const found = await p.evaluate(() => [g.w.status(5), g.w.item(0, 5), g.w.item(1, 5)]);
    assert.deepEqual(found, [i + 1, 1, i]);
    if (!i) {
      await p.waitForFunction(() => g.w.status(9) > 700);
      await shot('discovery');
    }
    // Animation advances at most 150 ms per preview draw. Allow SwiftShader
    // time for all 13+ frames independently of the tap-to-open deadline.
    await stage(i ? 'done' : 'seek', 30000);
    discoveries.push({
      found: found[0],
      openMs: Math.round(opened - start),
      animationMs: Math.round(performance.now() - opened),
    });
    if (!i) await p.waitForFunction(() => g.screen);
  }
  results[landscape ? 'landscape' : 'portrait'].discoveries = discoveries;
  console.log(landscape ? 'landscape' : 'portrait', discoveries);
  await shot('complete');
  await tap();
  await stage('hide');
  assert.equal(await p.evaluate(() => g.count), 0);
  await p.keyboard.press('ArrowRight');
  await p.waitForFunction(() => !g.covered && g.screen?.camera.eye[0] > 0.16);
  await p.focus('canvas');
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => g.count === 1);
  await move(130);
  assert.equal(await p.evaluate(() => g.count), 1);
  for (const [width, height] of [
    [320, 640],
    [360, 740],
    [760, 370],
    [915, 412],
    [1200, 760],
  ]) {
    await p.setViewportSize({ width, height });
    await checkLayout(p);
  }
  await tap('exit');
  await p.close();
}
async function measure() {
  const p = await tab();
  await p.setViewportSize({ width: 960, height: 640 });
  await p.goto(route);
  await p.waitForSelector('#preview:enabled');
  results.adapter = await p.evaluate(async () => {
    const main = await import('./main.js');
    window.g = main.app;
    window.parlor = main.parlor;
    document.querySelector('main').hidden = true;
    const { architecture, vendor, description } = g.info;
    return { architecture, vendor, description };
  });
  const images = {};
  for (const [name, az, t, r] of [
    ['cover', 0.45, 1.07, 0.54],
    ['partial', -0.175, -1, 1.25],
    ['rays-on', 0.24, -1, 0.6],
    ['rays-off', 0.24, -1, 0.6],
    ['opened', 0.21, 0.88, 0.58],
  ]) {
    await p.evaluate(
      async ([az, t, r, rays]) => {
        await new Promise(requestAnimationFrame);
        await g.renderer.draw(
          parlor(
            { az, el: 0.35, r, target: [0.08, t > 0 ? 0.106 : 0.07, 0] },
            [[0.08, 0, 0, 0, 1, t, 0, 0]],
            rays,
          ),
        );
        await new Promise(requestAnimationFrame);
      },
      [az, t, r, name === 'rays-off' ? 0 : 12],
    );
    images[name] = await p.screenshot({ path: out + name + '.jpg', quality: 96 });
  }
  assert.ok(!images['rays-on'].equals(images['rays-off']));
  results.measurements = await p.evaluate(async () => {
    // Rotate the order within matched triples so the diagnostic pass
    // doesn't always pay the first-use cost or run on a cooler CPU.
    const tiers = [0, 2, 12];
    const samples = tiers.map(() => ({ gpu: [], cpu: [], interval: [] }));
    let start = await new Promise(requestAnimationFrame);
    for (let group = 0; group < 30; group++) {
      for (let j = 0; j < tiers.length; j++) {
        const index = (group + j) % tiers.length;
        const t = performance.now();
        const result = g.renderer.draw(
          parlor(
            { az: 0.24, el: 0.35, r: 0.6, target: [0.08, 0.07, 0] },
            [[0.08, 0, 0, 0, 1, -1, 0, 0]],
            tiers[index],
            true,
          ),
        );
        const ms = performance.now() - t;
        const read = await result;
        const end = await new Promise(requestAnimationFrame);
        if (group >= 6) {
          const sample = samples[index];
          sample.interval.push(end - start);
          sample.cpu.push(ms);
          if (read.gpu != null) sample.gpu.push(read.gpu);
        }
        start = end;
      }
    }
    const mean = (a) => (a.length ? a.reduce((a, b) => a + b, 0) / a.length : null);
    const reference = samples[0].gpu;
    return samples.map((s, i) => {
      const interval = mean(s.interval);
      const delta = s.gpu.map((time, j) => time - reference[j]).sort((a, b) => a - b);
      return {
        rays: tiers[i],
        interval,
        fps: 1000 / interval,
        cpu: mean(s.cpu),
        gpu: mean(s.gpu),
        medianDeltaMs: delta.length ? mean(delta.slice(11, 13)) : null,
      };
    });
  });
  console.log(results.measurements);
  await p.close();
}

try {
  const unsupported = await tab();
  await unsupported.addInitScript(() =>
    Object.defineProperty(navigator, 'gpu', { value: undefined }),
  );
  await unsupported.goto(route);
  await unsupported.waitForFunction(() =>
    document.querySelector('#error').textContent.includes('unavailable'),
  );
  assert.ok((await unsupported.isDisabled('#preview')) && (await unsupported.isDisabled('#ar')));
  await unsupported.close();
  const landscape = await tab();
  await landscape.setViewportSize({ width: 800, height: 390 });
  await landscape.addInitScript(installXR);
  await landscape.goto(route);
  await landscape.waitForSelector('#ar:enabled');
  results.landscapeTouch = await landscapeTouch(landscape);
  console.log(results.landscapeTouch);
  await landscape.close();
  await measure();
  await play();
  await play(true);
  const touch = await tab(2.5);
  await touch.addInitScript(installXR);
  await touch.goto(route);
  await touch.waitForSelector('#ar:enabled');
  results.touch = await directTouch(touch);
  console.log(results.touch);
  await touch.close();
  const aim = await tab();
  await aim.addInitScript(installXR);
  await aim.goto(route);
  await aim.waitForSelector('#ar:enabled');
  const report = await motion(aim);
  results.motion = report.map(({ trace, ...summary }) => summary);
  for (const sample of report) {
    assert.equal(sample.transitions, 1);
    assert.ok(sample.readyMs !== null && sample.readyMs < 70);
    assert.ok(sample.rms < 15);
    assert.equal(sample.taps, 4);
    assert.ok(Math.abs(sample.trace.at(-1)[2] - 520) < 90);
  }
  await writeFile(out + 'motion.json', JSON.stringify(report));
  await aim.close();
  const xr = await tab();
  await xr.addInitScript(installXR);
  await xr.goto(route);
  await xr.waitForSelector('#ar:enabled');
  await xr.exposeFunction('checkOverlay', async () => {
    for (const [width, height] of [
      [320, 640],
      [760, 370],
      [390, 800],
    ]) {
      await xr.setViewportSize({ width, height });
      await checkLayout(xr);
      const box = await xr.locator('#progress').boundingBox();
      assert.ok(
        box && box.x < 55 && box.x + box.width > 55 && box.y < 32 && box.y + box.height > 32,
      );
      await xr.touchscreen.tap(55, 32);
    }
  });
  results.xr = await exerciseXR(xr);
  console.log(results.xr);
  await xr.close();
  assert.deepEqual(errors, []);
  await writeFile(out + 'results.json', JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  server?.close();
}
