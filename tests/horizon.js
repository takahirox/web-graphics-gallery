import { fingers } from './horizon-touch.js';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';

const demo = process.argv.includes('--demo');
const benchmark = process.argv.includes('--benchmark');
const folder = 'evidence/horizon/';
await mkdir(folder, { recursive: true });
const { url, server } = process.env.GALLERY_URL
  ? { url: process.env.GALLERY_URL }
  : await preview();
const route = url + 'horizon-circuit/';
// The full Chromium build can also expose native WebGPU without test flags.
const native = process.argv.includes('--native');
const browser = await chromium.launch(native ? { channel: 'chromium' } : launchOptions);
const errors = [];

async function open(width, height, touch = false, expectedFailure = false) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
  });
  page.on('pageerror', (e) => errors.push(e.message));
  if (!expectedFailure) {
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    page.on('response', (r) => {
      if (!r.ok() && r.status() >= 400) errors.push(r.url());
    });
    page.on('requestfailed', (r) => errors.push(r.url()));
  }
  // Drive the production RAF callback with a repeatable clock. Keep the
  // browser's real RAF for presentation and active frame time measurements.
  await page.addInitScript(() => {
    const raf = requestAnimationFrame.bind(window);
    let callback,
      time = 1000;
    window.requestAnimationFrame = (fn) => {
      callback = fn;
      return 1;
    };
    window.present = () => new Promise(raf);
    window.advance = (dt = 100) => {
      time += dt;
      callback(time);
    };
  });
  return page;
}
async function ready(page) {
  await page.waitForSelector('main:visible,#failure:visible');
  assert.equal(await page.locator('#failure').textContent(), '');
  const info = await page.evaluate(async () => {
    window.game = (await import('./main.js')).race;
    advance();
    return [game.info, game.wasmBytes];
  });
  assert.ok(info[0].triangles > 1000 && info[1] > 1000000);
  assert.ok(info[0].architecture);
  return info;
}
const state = (p) => p.evaluate(() => Array.from(game.state));
const step = (p, n = 1, dt = 100) =>
  p.evaluate(
    ([n, dt]) => {
      for (let i = 0; i < n; i++) advance(dt);
    },
    [n, dt],
  );
async function shot(p, name) {
  await p.evaluate(async () => {
    await present();
    await present();
  });
  assert.equal(await p.locator('#failure').textContent(), '');
  return p.screenshot({ path: folder + name + '.jpg', quality: 91 });
}

// Feedback controller sees the same live vehicle and upcoming road as
// the HUD. No writes to positions, clocks, gates, finish or record data.
async function drive(page, frames, profile = false) {
  return page.evaluate(
    async ({ frames, profile }) => {
      const rows = [];
      const keys = ['KeyW', 'KeyS', 'KeyA', 'KeyD'];
      let last = await present();
      for (let i = 0; i < frames && !game.state[15]; i++) {
        const s = game.state;
        const error = s[11] * 15 - s[7] - s[6] * 0.045 - s[8] * 0.018 - s[9] * 0.12 - s[10] * 0.9;
        const target = Math.min(49, Math.sqrt(10 / s[12]));
        const flags = [s[5] < target, s[5] > target + 2, error < -0.01, error > 0.01];
        keys.forEach((code, j) =>
          window.dispatchEvent(
            new KeyboardEvent(flags[j] ? 'keydown' : 'keyup', { code, bubbles: true }),
          ),
        );
        advance(100);
        const now = await present();
        if (profile) rows.push([now - last, ...game.cpu, game.info.triangles]);
        last = now;
      }
      return rows;
    },
    { frames, profile },
  );
}
async function quality(page, name) {
  await page.evaluate((name) => {
    const q = document.querySelector('#quality');
    q.value = name;
    q.dispatchEvent(new Event('change'));
  }, name);
}
async function handbrake(page) {
  const before = await state(page);
  assert.ok(before[0] > 0 && before[5] > 0);
  await page.keyboard.down('Space');
  await step(page);
  const held = await page.evaluate(() => game.input);
  await page.keyboard.up('Space');
  await step(page);
  const after = await state(page);
  assert.equal(held & 16, 16);
  assert.equal(await page.evaluate(() => game.input & 16), 0);
  assert.equal(await page.locator('#options').isHidden(), true);
  assert.equal(after[16], 0);
  assert.equal(after[0], before[0] + 24);
}
async function checkLayout(page) {
  const problems = await page.evaluate(() => {
    const targets = 'header a,header button,#speed,#times,#notice,#touch button,output';
    const controls = [...document.querySelectorAll(targets)].filter((el) => el.getClientRects().length);
    const problems = [];
    for (const [i, el] of controls.entries()) {
      const a = el.getBoundingClientRect();
      if (a.left < 0 || a.right > innerWidth || a.top < 0 || a.bottom > innerHeight)
        problems.push(el.outerHTML);
      for (const other of controls.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
          problems.push([el.outerHTML, other.outerHTML]);
      }
    }
    return problems;
  });
  assert.deepEqual(problems, []);
  assert.equal(await page.getByRole('timer', { name: 'Lap time' }).count(), 1);
  assert.equal(await page.getByRole('progressbar', { name: 'Lap progress' }).count(), 1);
}
async function desktop() {
  const page = await open(1280, 720);
  // Allow the same navigation budget as the other SwiftShader suites.
  page.setDefaultNavigationTimeout(60000);
  await page.goto(url);
  const card = page.getByRole('link', { name: /Horizon Circuit/ });
  await card.waitFor();
  assert.equal(await page.locator('a.experiment').count(), 5);
  await card.locator('img').evaluate((img) => img.decode());
  await card.press('Enter');
  await page.waitForURL(route);
  const adapter = await ready(page);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'A');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pause');
  await checkLayout(page);
  await shot(page, 'start');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'quality');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'menu');
  const clean = () =>
    page.screenshot({ type: 'jpeg', quality: 91, style: 'main,header{visibility:hidden}' });
  await writeFile(folder + 'preview.jpg', await clean());
  await page.keyboard.down('ArrowUp');
  await step(page, 6);
  assert.equal((await state(page))[1], 300);
  assert.equal(await page.locator('#notice').textContent(), '3');
  await page.keyboard.press('p');
  await step(page, 3);
  assert.equal((await state(page))[1], 300);
  await page.keyboard.press('p');
  await page.keyboard.up('ArrowUp');
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.keyboard.down('w');
  await step(page, 17, 250);
  await page.keyboard.up('w');
  await handbrake(page);
  // Space still activates a button the player explicitly tabs to.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pause');
  await page.keyboard.press('Space');
  await step(page);
  assert.equal((await state(page))[16], 1);
  // Keep using the focused keyboard control. A pointer click waits for
  // stable presentation frames behind the simulated SwiftShader ticks.
  const resume = page.getByRole('button', { name: 'Resume' });
  assert.ok(await resume.evaluate((button) => button === document.activeElement));
  await page.keyboard.press('Enter');
  await step(page);
  assert.equal((await state(page))[16], 0);
  await handbrake(page);
  await page.keyboard.press('r');
  await step(page, 13, 250);
  assert.equal((await state(page))[1], 0);
  await page.setViewportSize({ width: 800, height: 450 });
  await quality(page, 'Eco');
  const sequence = [];
  let before;
  let frame = 0;
  for (const at of [60, 103, 104, 105, 175, 304, 459, 586, 692, 793, 910]) {
    await drive(page, at - frame);
    frame = at;
    const s = await state(page);
    assert.equal(s[14], 0, JSON.stringify(s));
    if (!s[15]) assert.equal(await page.locator('#notice').textContent(), '');
    sequence.push([s[0], s[3], s[4], s[5], s[6]]);
    if (at === 175 || at === 304) await page.keyboard.press('c');
    await shot(page, s[15] ? 'finish' : 'lap-' + frame);
    if (at >= 103 && at <= 105) {
      const pixels = await clean();
      if (before) assert.ok(!before.equals(pixels), 'Frozen WebGPU canvas');
      before = pixels;
    }
    if (s[15]) break;
  }
  const end = await state(page);
  assert.equal(end[3], 24);
  assert.ok(
    end[15] && end[17] && end[0] === end[2] && end[0] > 7200 && end[0] < 14400,
    JSON.stringify(end),
  );
  assert.match(await page.locator('#notice').textContent(), /New best/);
  await page.reload();
  await ready(page);
  assert.equal((await state(page))[2], end[2]);
  await page.keyboard.press('r');
  await step(page, 13, 250);
  await step(page, 13);
  assert.ok(await page.evaluate(() => game.ghost));
  assert.ok(Math.abs((await state(page))[5]) < 0.1);
  assert.equal((await state(page))[14], 0);
  await shot(page, 'ghost');
  const withGhost = await clean();
  await page.evaluate(() => {
    document.querySelector('#ghost').click();
    advance(0);
  });
  assert.equal(await page.evaluate(() => game.ghost), false);
  assert.ok(!(await clean()).equals(withGhost), 'Ghost did not affect the canvas');
  assert.equal((await state(page))[0], 156);
  await page.keyboard.down('s');
  await step(page, 5);
  await page.keyboard.up('s');
  assert.equal((await state(page))[14], 1);
  assert.ok(await page.locator('#invalid').isVisible());
  assert.equal(await page.locator('#notice').textContent(), '');
  await checkLayout(page);
  await shot(page, 'invalid');
  await page.keyboard.press('r');
  await step(page, 13, 250);
  await page.keyboard.down('w');
  await step(page, 20);
  await page.keyboard.down('d');
  await step(page, 3);
  assert.ok((await state(page))[10] > 0);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await step(page);
  const paused = await state(page);
  assert.equal(paused[16], 1);
  assert.equal(await page.evaluate(() => game.input), 0);
  await page.keyboard.up('w');
  await page.keyboard.up('d');
  await page.keyboard.press('p');
  await page.keyboard.press('x');
  await step(page);
  const recovery = await state(page);
  assert.ok(recovery[14] && recovery[6] === 0 && recovery[2] === end[2]);
  await page.keyboard.press('r');
  await step(page, 13, 250);
  await drive(page, 68);
  assert.equal((await state(page))[3], 1);
  await page.evaluate(() =>
    ['KeyW', 'KeyS', 'KeyA', 'KeyD'].forEach((code) =>
      window.dispatchEvent(new KeyboardEvent('keyup', { code })),
    ),
  );
  await page.keyboard.down('s');
  // Pace the reverse crossing like drive() so the reload doesn't have to
  // wait for up to 120 queued SwiftShader frames.
  for (let i = 0; i < 24 && !(await state(page))[14]; i++) {
    await page.evaluate(async () => {
      for (let frame = 0; frame < 5; frame++) {
        advance(200);
        await present();
      }
    });
  }
  await page.keyboard.up('s');
  assert.equal((await state(page))[14], 1);
  assert.equal((await state(page))[2], end[2]);
  // Even a valid current record under the obsolete handling key is ignored.
  const legacy = await page.evaluate(() => {
    const data = localStorage.getItem('horizon.inputs.v2');
    localStorage.setItem('horizon.inputs.v1', data);
    localStorage.setItem('horizon.inputs.v2', btoa('fake lap'));
    return data;
  });
  await page.reload();
  await ready(page);
  assert.equal((await state(page))[2], 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('horizon.inputs.v1')), legacy);
  // Start directly from Settings without passing through Retry or Resume.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.selectOption('#quality', 'Eco');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.down('w');
  await step(page, 17, 250);
  await handbrake(page);
  await page.keyboard.up('w');
  await page.locator('header a').click();
  await page.waitForURL(url);
  await page.close();
  return { adapter, sequence, end };
}
async function mobile() {
  const page = await open(390, 780, true);
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw Error('blocked');
      },
    }),
  );
  await page.goto(route);
  await ready(page);
  const touch = await fingers(page);
  const check = async (mask, n = 1, dt = 32) => {
    const rows = await page.evaluate(
      ([n, dt]) =>
        Array.from({ length: n }, () => {
          advance(dt);
          const held = [...document.querySelectorAll('.down')].reduce(
            (a, b) => a | Number(b.dataset.bit),
            0,
          );
          return [
            game.state[23],
            held,
            game.state[5],
            game.state[8],
            game.info.puffs,
            game.info.marks,
            document.querySelector('[data-bit="1"]').classList.contains('down'),
          ];
        }),
      [n, dt],
    );
    for (const [input, visible, , , , , gas] of rows) {
      assert.deepEqual([input, visible, gas], [mask, mask, !!(mask & 1)]);
    }
    return rows;
  };
  await page.evaluate(() => {
    window.addEventListener('pointerdown', (e) => (window.lastFinger = e.pointerId));
  });
  await touch('Start', [1, 1]);
  const launch = await check(1, 21, 250);
  assert.ok(launch.at(-1)[2] > 16 && launch.every((r) => !r[4] && !r[5]));
  assert.ok(await page.evaluate(() => document.activeElement !== document.querySelector('canvas')));
  await touch('Start', [2, 4]);
  await check(5, 3);
  await touch('End', [2, 4]);
  await check(1);
  await touch('Start', [2, 8]);
  await check(9, 3);
  for (const dt of [16, 65]) {
    await touch('Move', [2, 4]);
    await check(5, 2, dt);
    const neutral = await page.locator('[data-bit="4"]').evaluate((b) => b.offsetWidth / 2 + 5);
    await touch('Move', [2, 4, neutral]);
    await check(1, 2, dt);
    await touch('Move', [2, 8]);
    await check(9, 2, dt);
  }
  // Force a real loss of capture on one pointer, then deliver its late up.
  await page.locator('[data-bit="8"]').evaluate((b) => b.releasePointerCapture(lastFinger));
  await touch('Move', [2, 8, 18]);
  await check(1);
  await touch('End', [2, 8]);
  await touch('Start', [2, 4]);
  await check(5);
  // CDP touchCancel cancels the entire gesture. Inject just the single
  // pointer cancellation here and exercise the OS-wide case below.
  await page
    .locator('[data-bit="4"]')
    .evaluate((b) =>
      b.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: lastFinger })),
    );
  await check(1);
  await touch('End', [2, 4]);
  await touch('Start', [3, 1, 12]);
  await check(1);
  await touch('End', [3, 1, 12]);
  await page.keyboard.down('a');
  await check(5);
  await page.keyboard.up('a');
  assert.ok((await check(1))[0][2] > launch.at(-1)[2] + 3);
  await touch('Start', [2, 8]);
  await touch('Move', [1, 17]);
  const drift = (await check(25, 8, 50)).at(-1);
  assert.ok(drift[3] < -4 && drift[4] > 0 && drift[5] > 0);
  await checkLayout(page);
  await shot(page, 'portrait');
  await touch('Move', [1, 1]);
  await check(9);
  await touch('End', [1, 1]);
  await check(8);
  await touch('Start', [1, 2]);
  await check(10);
  await touch('Cancel');
  await check(0);
  await page.locator('#retry').tap();
  await touch('Start', [1, 1]);
  await check(1, 19, 250);
  await page.setViewportSize({ width: 780, height: 390 });
  await check(1);
  await touch('Start', [2, 4]);
  await check(5);
  await touch('Move', [1, 17]);
  await check(21, 7, 50);
  await checkLayout(page);
  await shot(page, 'landscape-drift');
  await touch('Cancel');
  await check(0);
  const run = await state(page);
  await touch('Start', [1, 1]);
  await check(1);
  await page.evaluate(() => document.querySelector('#menu').click());
  await check(0);
  await touch('End');
  await touch('Start', [1, 1]);
  await check(0);
  await touch('End');
  await page.selectOption('#quality', 'Fine');
  await page.locator('#close').tap();
  await page.locator('#pause').tap();
  await touch('Start', [1, 2], [2, 4]);
  await step(page, 3);
  assert.equal(await page.evaluate(() => game.input), 6);
  assert.ok((await state(page))[5] < run[5]);
  assert.equal(await page.evaluate(() => game.info.samples), 4);
  await shot(page, 'landscape');
  await touch('End');
  await step(page);
  assert.equal(await page.evaluate(() => game.input), 0);
  assert.ok(
    await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth && scrollY === 0),
  );
  await page.locator('#retry').tap();
  await step(page);
  assert.equal((await state(page))[1], 360);
  await touch('Start', [1, 1]);
  await check(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await check(0);
  assert.equal((await state(page))[16], 1);
  await touch('End');
  await page.locator('#pause').tap();
  await check(0);
  await page.close();
}
async function slides(base, movie = false) {
  const p = await open(800, 450);
  await p.goto(base);
  await ready(p);
  await quality(p, 'Fine');
  const name = base === route ? 'drift' : 'before';
  const trace = [];
  await p.keyboard.down('w');
  await step(p, 13, 250);
  await step(p, 8, 250);
  const frames = folder + name + '/';
  if (movie) await mkdir(frames, { recursive: true });
  for (let i = 0; i < 52; i++) {
    if (i === 3) {
      await p.keyboard.down('d');
      await p.keyboard.down('Space');
    }
    if (i === 14) {
      await p.keyboard.up('Space');
      await p.keyboard.up('d');
    }
    if (i === 29) await p.keyboard.down('a');
    await step(p, 1, 50);
    const row = await p.evaluate(() => {
      const s = game.state;
      return [game.input, s[5], s[6], s[8], s[13], game.info.marks, game.info.puffs];
    });
    if (base === route) assert.equal(await p.locator('#notice').textContent(), '');
    trace.push(row);
    if (movie && i === 13 && name === 'drift') {
      await p.evaluate(() => present());
      await p.screenshot({
        path: folder + 'drift-preview.jpg',
        quality: 94,
        style: 'main,header{visibility:hidden}',
      });
    }
    if (movie || [2, 6, 10, 13, 16, 21, 30, 37, 42, 49].includes(i))
      await shot(p, movie ? name + '/' + String(i).padStart(3, '0') : name + '-' + i);
  }
  if (base === route) {
    assert.equal(trace[2][6], 0);
    assert.ok(trace[13][0] === 25 && trace[13][3] < -4 && trace[13][5] > 0);
    assert.ok(trace.some((r) => Math.abs(r[2]) > 6 && r[6]));
    assert.ok(trace.some((r) => r[4] && r[6]));
    assert.equal(
      await p.locator('#events').evaluate((el) => getComputedStyle(el).clipPath),
      'inset(50%)',
    );
    await p.keyboard.press('r');
    await step(p);
    assert.deepEqual(await p.evaluate(() => [game.info.marks, game.info.puffs]), [0, 0]);
  }
  await writeFile(folder + name + '.json', JSON.stringify(trace));
  await p.close();
}
async function realtime() {
  // Also exercise ordinary RAF scheduling without the replay clock.
  const p = await browser.newPage({ viewport: { width: 640, height: 360 } });
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(route);
  await p.locator('main').waitFor();
  await p.keyboard.down('w');
  await p.waitForFunction(() => Number(document.querySelector('#km').textContent) > 12);
  await p.keyboard.up('w');
  await p.keyboard.press('p');
  await p.waitForFunction(() => document.querySelector('#notice').textContent.includes('Paused'));
  await p.close();
}
async function movie() {
  const p = await open(800, 450);
  await p.goto(route);
  await ready(p);
  await quality(p, 'Eco');
  let number = 0;
  const frames = folder + 'frames/';
  await mkdir(frames, { recursive: true });
  const capture = async () => {
    await p.screenshot({ path: frames + String(number++).padStart(4, '0') + '.jpg', quality: 90 });
  };
  await p.keyboard.press('r');
  for (let i = 0; i <= 30; i++) {
    await step(p);
    await capture();
  }
  for (let i = 0; i < 1200 && !(await state(p))[15]; i++) {
    if (i === 175 || i === 298) await p.keyboard.press('c');
    await drive(p, 1);
    await capture();
  }
  assert.ok((await state(p))[17]);
  for (let i = 0; i < 20; i++) await capture();
  await p.keyboard.press('r');
  for (let i = 0; i < 44; i++) {
    await step(p);
    await capture();
  }
  await p.keyboard.down('w');
  for (let i = 0; i < 50; i++) {
    await step(p);
    await capture();
  }
  assert.ok(await p.evaluate(() => game.ghost && game.state[5] > 10));
  console.log(number, 'frames');
  await p.close();
}
async function failures() {
  for (const scenario of ['unsupported', 'wasm', 'lost']) {
    const p = await open(620, 400, false, true);
    if (scenario === 'unsupported')
      await p.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: null }));
    if (scenario === 'wasm') await p.route('**/horizon.wasm', (r) => r.fulfill({ body: 'broken' }));
    if (scenario === 'lost')
      await p.addInitScript(() => {
        const request = GPUAdapter.prototype.requestDevice;
        GPUAdapter.prototype.requestDevice = async function (...args) {
          window.device = await request.apply(this, args);
          return device;
        };
      });
    await p.goto(route);
    if (scenario === 'lost') {
      await ready(p);
      await p.evaluate(() => device.destroy());
    }
    await p.getByRole('alert').waitFor();
    assert.match(
      await p.locator('#failure').textContent(),
      { unsupported: /WebGPU/, wasm: /WebAssembly/, lost: /lost/ }[scenario],
    );
    assert.equal(await p.getByRole('link', { name: 'Gallery' }).getAttribute('href'), '../');
    await p.close();
  }
}
function percentiles(a) {
  a.sort((a, b) => a - b);
  return [0.5, 0.9, 0.95].map((q) => a[Math.ceil(a.length * q) - 1]);
}
async function measure(w, h, qualityName, all) {
  const page = await open(w, h, qualityName === 'Auto');
  const base = process.argv.includes('--baseline') ? url + 'baseline/' : route;
  await page.goto(base + '?benchmark');
  const [, wasmBytes] = await ready(page);
  await quality(page, qualityName);
  await page.evaluate((all) => {
    game.all = all;
  }, all);
  await page.keyboard.press('r');
  await step(page, 13, 250);
  await drive(page, 45);
  await page.evaluate(() => {
    game.info.gpu.length = 0;
  });
  const rows = await drive(page, 90, true);
  const { gpu, ...info } = await page.evaluate(() => game.info);
  const s = await state(page);
  assert.equal(rows.length, 90);
  assert.ok(s[0] === 1620 && !s[14]);
  if (qualityName !== 'Auto') assert.deepEqual([info.w, info.h], [w, h]);
  await page.close();
  return {
    qualityName,
    all,
    ...info,
    wasmBytes,
    trajectory: s.slice(0, 11),
    frame: percentiles(rows.map((r) => r[0])),
    sim: percentiles(rows.map((r) => r[1])),
    encode: percentiles(rows.map((r) => r[2])),
    submitted: percentiles(rows.map((r) => r[3])),
    pass: gpu.length ? percentiles(gpu) : null,
    gpuSamples: gpu.length,
  };
}
try {
  if (process.argv.includes('--turn')) {
    const p = await open(800, 450);
    await p.goto(route);
    await ready(p);
    await quality(p, 'Fine');
    await p.keyboard.press('r');
    await step(p, 13, 250);
    await drive(p, 103);
    const entry = await state(p);
    assert.ok(entry[5] > 35);
    await mkdir(folder + 'turn', { recursive: true });
    for (const key of ['a', 's', 'd']) await p.keyboard.up(key);
    await p.keyboard.down('w');
    await p.keyboard.down('d');
    await p.keyboard.down('Space');
    for (let i = 0; i < 36; i++) {
      if (i === 17) {
        await p.keyboard.up('Space');
        await p.keyboard.up('d');
        await p.keyboard.down('a');
      }
      await step(p, 1, 1000 / 30);
      if (i === 16) assert.ok(Math.abs((await state(p))[8]) > 4);
      await shot(p, 'turn/' + String(i).padStart(3, '0'));
    }
    await p.close();
  } else if (process.argv.includes('--views')) {
    const baseline = process.argv.includes('--baseline');
    const p = await open(1152, 648);
    await p.goto(baseline ? url + 'baseline/' : route);
    await ready(p);
    await quality(p, 'Fine');
    const capture = (name) => shot(p, (baseline ? 'old-' : 'new-') + name);
    await p.keyboard.down('w');
    await step(p, 21, 250);
    await capture('grid');
    await p.keyboard.down('d');
    await p.keyboard.down('Space');
    await step(p, 11, 50);
    await capture('slide');
    await p.keyboard.up('Space');
    await p.keyboard.up('d');
    await p.keyboard.up('w');
    await p.keyboard.press('r');
    await step(p, 13, 250);
    let frame = 0;
    for (const at of [103, 175, 304, 459, 586, 692, 793]) {
      await drive(p, at - frame);
      frame = at;
      assert.equal((await state(p))[14], 0);
      if (at === 175 || at === 304) await p.keyboard.press('c');
      await step(p, 1, 0);
      await capture(at);
    }
    await p.close();
  } else if (process.argv.includes('--slides')) {
    await slides(url + 'baseline/', true);
    await slides(route, true);
  } else if (process.argv.includes('--mobile')) await mobile();
  else if (demo) await movie();
  else if (benchmark) {
    const results = [];
    for (const [w, h, tier] of [
      [640, 360, 'Eco'],
      [832, 468, 'Eco'],
      [390, 780, 'Auto'],
      [640, 360, 'Fine'],
      ...(native ? [[1280, 720, 'Fine']] : []),
    ]) {
      for (const all of tier === 'Eco' ? [true, false] : [false]) {
        const result = await measure(w, h, tier, all);
        if (results.length) assert.deepEqual(result.trajectory, results[0].trajectory);
        results.push(result);
        console.log(JSON.stringify(result));
      }
    }
    console.log('Chromium', browser.version());
    await writeFile(
      folder + (native ? 'native-' : '') + (process.argv.includes('--baseline') ? 'baseline.json' : 'benchmark.json'),
      JSON.stringify(results, null, 2),
    );
  } else {
    const result = await desktop();
    console.log(JSON.stringify(result));
    await mobile();
    await slides(route);
    await realtime();
    await failures();
    await writeFile(folder + 'results.json', JSON.stringify(result, null, 2));
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server?.close();
}
