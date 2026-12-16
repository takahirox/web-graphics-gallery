import { launchOptions } from './browser-config.js';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { preview } from '../scripts/preview.js';
import { resolution } from '../experiments/cathedral/site/quality.js';

const out = 'evidence/browser';
await mkdir(out, { recursive: true });
const browser = await chromium.launch(launchOptions);
const { server, url } = process.env.GALLERY_URL
  ? { url: process.env.GALLERY_URL }
  : await preview();
const errors = [];
const results = { chromium: browser.version(), url, runs: [] };

async function open(options) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(60000);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`);
  });
  return page;
}

async function shot(page, name) {
  return page.screenshot({ path: `${out}/${name}.jpg`, quality: 90, scale: 'css' });
}

// Downsample the central image, excluding controls. Compare mean channel changes
// across the same region to distinguish real scene changes from slider updates.
async function pixels(page, screenshot) {
  return page.evaluate(async (encoded) => {
    const source = new Image();
    source.src = 'data:image/jpeg;base64,' + encoded;
    await source.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(
      source,
      0,
      source.height * 0.25,
      source.width,
      source.height * 0.46,
      0,
      0,
      96,
      48,
    );
    return [...ctx.getImageData(0, 0, 96, 48).data].filter((_, i) => i % 4 !== 3);
  }, screenshot.toString('base64'));
}
function difference(a, b) {
  return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
}

async function checkControlFocus(control, key) {
  if (key) await control.page().keyboard.press(key);
  assert.ok(
    await control.evaluate((el) => {
      const style = getComputedStyle(el);
      return (
        el === document.activeElement &&
        el.checkVisibility() &&
        style.outlineStyle === 'solid' &&
        parseFloat(style.outlineWidth) > 0
      );
    }),
    `Expected visible focus on ${control}`,
  );
}

async function canvasFocus(page, keyboard) {
  const canvas = page.getByLabel('Interactive view of The Light Cathedral');
  const state = await canvas.evaluate((c) => {
    const hint = document.querySelector('#hint');
    const style = getComputedStyle(c);
    return {
      focused: document.activeElement === c,
      outline: style.outlineStyle,
      border: style.borderStyle,
      shadow: style.boxShadow,
      cue: getComputedStyle(hint).outlineStyle,
    };
  });
  assert.deepEqual(state, {
    focused: true,
    outline: 'none',
    border: 'none',
    shadow: 'none',
    cue: keyboard ? 'solid' : 'none',
  });
  if (keyboard) assert.ok(await page.locator('#hint .keys').isVisible());
}

async function checkFocus(page, name, touch) {
  const canvas = page.getByLabel('Interactive view of The Light Cathedral');
  assert.equal(await canvas.getAttribute('aria-describedby'), 'hint');

  const controls = [
    page.getByRole('link', { name: 'Gallery' }),
    page.getByRole('button', { name: 'Reset view' }),
    page.getByRole('button', { name: 'Diagnostics' }),
    page.getByRole('button', { name: 'Take photo' }),
    page.getByRole('slider', { name: 'Sun direction' }),
    page.getByRole('slider', { name: 'Dispersion' }),
    page.getByRole('combobox', { name: 'Quality' }),
  ];
  // Gallery held focus while the scene was loading.
  await page.keyboard.press('Shift+Tab');
  await canvasFocus(page, true);
  await shot(page, name + '-keyboard');
  for (const control of controls) await checkControlFocus(control, 'Tab');
  for (const control of controls.slice(0, -1).reverse()) await checkControlFocus(control, 'Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await canvasFocus(page, true);

  // Leave the canvas focused across input changes. Chromium can retain
  // :focus-visible even when the next interaction is a mouse or touch drag.
  if (touch) await touch('touchStart', [{ x: 180, y: 350, id: 1 }]);
  else {
    await page.mouse.move(180, 350);
    await page.mouse.down();
  }
  await canvasFocus(page, false);
  if (touch) await touch('touchMove', [{ x: 280, y: 350, id: 1 }]);
  else await page.mouse.move(280, 350);
  await canvasFocus(page, false);
  await shot(page, name + '-drag');
  if (touch) await touch('touchEnd', []);
  else await page.mouse.up();
  await canvasFocus(page, false);
  const waitForCamera = (text) =>
    page.waitForFunction(
      (text) => document.querySelector('#diagnostics').textContent.includes(text),
      text,
    );
  await waitForCamera(touch ? 'Yaw 0.70' : 'Yaw 0.40');
  await page.keyboard.down('ArrowLeft');
  await waitForCamera('Yaw -');
  await page.keyboard.up('ArrowLeft');
  await canvasFocus(page, true);
  await page.keyboard.down('a');
  await waitForCamera('Eye -');
  await page.keyboard.up('a');
  await page.keyboard.press('r');
  await waitForCamera('Yaw 0.00');
  if (touch) await page.touchscreen.tap(180, 350);
  else await page.mouse.click(180, 350);
  await canvasFocus(page, false);
}

async function watchIdleWake(page, event) {
  await page.evaluate((event) => {
    const panel = document.querySelector('#diagnostics');
    const canvas = document.querySelector('canvas');
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    ctx.canvas.width = canvas.width;
    ctx.canvas.height = canvas.height;
    function read() {
      ctx.drawImage(canvas, 0, 0);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    }
    const settled = read();
    // Run after the app's callback even when it leaves the canvas untouched.
    window.wakeFrames = [];
    window.addEventListener(event, () => {
      function capture() {
        const pixels = read();
        window.wakeFrames.push({
          same: pixels.every((v, i) => v === settled[i]),
          stats: panel.textContent,
        });
        if (window.wakeFrames.length < 2) requestAnimationFrame(capture);
      }
      requestAnimationFrame(capture);
    }, { once: true });
  }, event);
}

async function checkWakeFrames(page) {
  await page.waitForFunction(() => window.wakeFrames.length === 2);
  const [wake, move] = await page.evaluate(() => window.wakeFrames);
  assert.match(wake.stats, /History 16 ·/);
  assert.ok(wake.same, 'idle wake changed the settled image');
  assert.match(move.stats, /Reprojection · frame 1\n/);
  assert.ok(!move.same, 'first step did not update the image');
  return { wake, move };
}

async function checkIdleWake(page, touch) {
  await watchIdleWake(page, touch ? 'pointerdown' : 'keydown');
  if (touch) {
    const box = await page.locator('#stick').boundingBox();
    await touch('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2 - 40, id: 1 }]);
  } else await page.keyboard.down('w');
  const { wake, move } = await checkWakeFrames(page);
  if (touch) await touch('touchEnd', []);
  else await page.keyboard.up('w');
  assert.match(wake.stats, /Eye 0\.00 1\.85 10\.50/);
  assert.doesNotMatch(move.stats, /Eye 0\.00 1\.85 10\.50/);
  return { wake, move };
}

async function exercise(mobile) {
  const name = mobile ? 'mobile' : 'desktop';
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1060, height: 720 };
  const deviceScaleFactor = mobile ? 3 : 1;
  const page = await open({ viewport, deviceScaleFactor, isMobile: mobile, hasTouch: mobile });
  const run = { name, viewport, deviceScaleFactor };
  results.runs.push(run);
  if (mobile)
    await page.addInitScript(() => {
      const request = GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice = function () {
        return request.call(this);
      };
    });
  await page.goto(url);
  const link = page.getByRole('link', { name: /The Light Cathedral/ });
  await link.waitFor();
  assert.ok(
    await link.locator('img').evaluate(async (img) => {
      await img.decode();
      return img.naturalWidth > 0;
    }),
  );
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fits());
  await shot(page, name + '-gallery');
  const sceneLoad = Promise.withResolvers();
  await page.route('**/scene.wasm', async (route) => {
    await sceneLoad.promise;
    await route.continue();
  });
  if (mobile) await link.tap();
  else await link.press('Enter');
  await page.waitForURL(url + 'cathedral/');
  const back = page.getByRole('link', { name: 'Gallery' });
  await page.locator('#status').waitFor();
  await checkControlFocus(back, 'Tab');
  sceneLoad.resolve();
  await page.locator('#stats, #failure').filter({ visible: true }).first().waitFor();
  assert.ok(await page.locator('#failure').isHidden(), await page.locator('#failure').innerText());
  assert.ok(await fits());
  let touch;
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  }
  await checkFocus(page, name, touch);
  run.gpu = await page.evaluate(async () => {
    const { info } = await navigator.gpu.requestAdapter();
    return [info.vendor, info.architecture];
  });
  const position = () =>
    page.evaluate(() => {
      const text = document.querySelector('#diagnostics').textContent;
      return text
        .slice(text.indexOf('Eye'))
        .match(/-?[0-9.]+/g)
        .map(Number);
    });
  const stats = page.locator('#diagnostics');
  await page.locator('#stats').click();
  await page.evaluate(() => {
    window.resets = 0;
    window.reprojected = 0;
    const panel = document.querySelector('#diagnostics');
    new MutationObserver(() => {
      if (panel.textContent.includes('History 1 ·')) window.resets++;
      if (panel.textContent.includes('Reprojection')) window.reprojected++;
    }).observe(panel, { childList: true });
  });
  async function settled(n = 4) {
    await page.waitForFunction((n) => {
      const text = document.querySelector('#diagnostics').textContent;
      return text.includes('idle') && Number(text.match(/History (\d+)/)?.[1]) >= n;
    }, n);
  }
  async function poolEdge() {
    await page.waitForFunction(() =>
      document.querySelector('#diagnostics').textContent.includes('Eye 0.00 1.85 6.8'),
    );
    await settled(16);
    const edge = await position();
    assert.ok(edge[2] >= 6.8 && edge[3] === 0);
    return edge;
  }
  async function checkReversal(edge, event, releaseForward) {
    // Let the opposing inputs cancel and the input clock stop before releasing forward.
    await page.keyboard.down('s');
    await page.evaluate(async () => {
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    });
    assert.deepEqual(await position(), edge);
    await watchIdleWake(page, event);
    await releaseForward();
    const reversal = await checkWakeFrames(page);
    const z = Number(reversal.move.stats.match(/Eye 0\.00 1\.85 (\S+)/)[1]);
    assert.ok(z > edge[2], `held S did not move backward after ${event}`);
    return reversal;
  }
  await settled();
  run.auto = await stats.innerText();
  run.start = await position();
  assert.deepEqual(run.start, [0, 1.85, 10.5, 0, 0.11]);
  const mutations = await page.evaluate(async () => {
    let changes = 0;
    const watcher = new MutationObserver(() => changes++);
    watcher.observe(document.querySelector('#diagnostics'), { childList: true });
    await new Promise((r) => setTimeout(r, 250));
    watcher.disconnect();
    return changes;
  });
  assert.equal(mutations, 0);
  assert.match(run.auto, /WebGPU\nWASM · \d+ triangles/);
  await shot(page, name + '-auto');
  async function touchWalk() {
    const box = await page.locator('#stick').boundingBox();
    const stick = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    await touch('touchStart', [stick, { x: 270, y: 390, id: 2 }]);
    await touch('touchMove', [
      { ...stick, y: stick.y - 40 },
      { x: 140, y: 440, id: 2 },
    ]);
    await page.waitForFunction(
      () => !document.querySelector('#diagnostics').textContent.includes('Eye 0.00 1.85 10.50'),
    );
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    await touch('touchCancel', []);
  }
  // Time real Auto draws, including changes of internal size. A held key
  // supplies a continuous path independent of pointer event coalescing.
  if (mobile) await touchWalk();
  else {
    await page.mouse.move(220, 325);
    await page.mouse.down();
    await page.mouse.move(270, 335, { steps: 5 });
    await page.mouse.up();
  }
  await settled();
  await page.evaluate(() => {
    window.autoFrames = [];
    const canvas = document.querySelector('canvas');
    const panel = document.querySelector('#diagnostics');
    const observer = new MutationObserver(() => {
      window.autoFrames.push({
        ms: performance.now(),
        size: [canvas.width, canvas.height],
        moving: panel.textContent.includes('Reprojection'),
        first: panel.textContent.includes('History 1 ·'),
      });
      if (window.autoFrames.length === 37) observer.disconnect();
    });
    observer.observe(panel, { childList: true });
  });
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => window.autoFrames.length === 37);
  await page.keyboard.up('ArrowRight');
  const frames = await page.evaluate(() => window.autoFrames);
  await writeFile(out + '/' + name + '-auto.json', JSON.stringify(frames));
  const times = frames
    .slice(7)
    .map((f, i) => f.ms - frames[i + 6].ms)
    .sort((a, b) => a - b);
  run.activeAuto = {
    median: (times[14] + times[15]) / 2,
    p90: times[26],
    p95: times[28],
    sizes: [...new Set(frames.map((f) => f.size.join('x')))],
  };
  if (!process.env.BASELINE) assert.ok(frames.some((f) => f.moving));
  for (let i = 1; i < frames.length; i++)
    if (frames[i].size.join() !== frames[i - 1].size.join())
      assert.ok(frames[i].first && !frames[i].moving, 'Auto kept mismatched history');
  await page.locator('#reset').click();
  await page.waitForFunction(() =>
    document.querySelector('#diagnostics').textContent.includes('Yaw 0.00 · Pitch 0.11'),
  );
  await settled();
  assert.deepEqual(await position(), run.start);
  await page.evaluate(() => {
    window.reprojected = 0;
  });
  for (const mode of ['low', 'standard', 'high']) {
    await page.selectOption('#quality', mode);
    const size = resolution(viewport.width, viewport.height, deviceScaleFactor, mobile, mode);
    await page.waitForFunction(([w, h]) => {
      const canvas = document.querySelector('canvas');
      return canvas.width === w && canvas.height === h;
    }, size);
    await settled(7);
    run[mode] = await stats.innerText();
    assert.ok(run[mode].includes(size.join(' × ')));
    assert.match(run[mode], /Converged · idle/);
  }
  assert.match(run.auto, /GI [24] bounces · 64 rays/);
  assert.match(run.low, /GI 2 bounces · 64 rays/);
  assert.match(run.high, /GI 4 bounces · 64 rays/);
  const builds = (text) => Number(text.match(/Probe updates (\d+)/)[1]);
  assert.equal(builds(run.high), mobile ? 3 : 5);
  if (!process.env.BASELINE) {
    run.navigation = await checkIdleWake(page, touch);
    await page.locator('#reset').click();
    await settled(16);
    assert.deepEqual(await position(), run.start);
  }
  await shot(page, name + '-high');
  await page.locator('#stats').click();
  const initial = await pixels(page, await shot(page, name + '-initial'));
  assert.ok(Math.max(...initial) - Math.min(...initial) > 120);
  await page.locator('#stats').click();
  await settled();

  async function change(action, label, before) {
    await page.evaluate(() => {
      window.resets = 0;
    });
    await action();
    await page.waitForFunction(() => window.resets > 0);
    await settled();
    await page.locator('#stats').click();
    const current = await pixels(page, await shot(page, name + '-' + label));
    run[label + 'Delta'] = difference(before, current);
    assert.ok(run[label + 'Delta'] > 1, `${label} failed to change the scene`);
    await page.locator('#stats').click();
    await settled();
    return current;
  }
  if (mobile) {
    assert.match(run.high, /GPU timing unavailable/);
    await change(touchWalk, 'touch', initial);
    run.touch = await position();
    assert.ok(run.touch[2] < 10.5 && run.touch[3] < -0.5 && run.touch[4] < 0);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.locator('#reset').tap();
    await page.waitForFunction(() =>
      document.querySelector('#diagnostics').textContent.includes('Eye 0.00 1.85 10.50'),
    );
    await settled();
    assert.deepEqual(await position(), run.start);
    await page.locator('#sun').tap({ position: { x: 18, y: 16 } });
    assert.notEqual(await page.inputValue('#sun'), '15');
  } else {
    const moved = await change(
      async () => {
        await page.keyboard.down('w');
        run.edge = await poolEdge();
        if (process.env.BASELINE) {
          await page.keyboard.up('w');
          await page.keyboard.down('s');
        } else {
          run.reversal = await checkReversal(run.edge, 'keyup', () => page.keyboard.up('w'));
        }
        await page.waitForFunction(() =>
          document.querySelector('#diagnostics').textContent.includes('Eye 0.00 1.85 9.'),
        );
        await page.keyboard.up('s');
        await page.keyboard.down('d');
        await page.waitForFunction(() =>
          document.querySelector('#diagnostics').textContent.includes('Eye 7.'),
        );
        await page.keyboard.up('d');
        run.aisle = await position();
        await page.mouse.move(100, 410);
        await page.mouse.down();
        await page.mouse.move(885, 325);
        await page.mouse.up();
      },
      'camera',
      initial,
    );
    run.turned = await position();
    assert.deepEqual(run.turned.slice(0, 3), run.aisle.slice(0, 3));
    assert.ok(run.turned[3] > 3 && run.turned[4] > 0.3);
    await page.mouse.move(885, 325);
    await page.mouse.down();
    await page.mouse.move(100, 530);
    await page.mouse.up();
    await page.waitForFunction(() =>
      document.querySelector('#diagnostics').textContent.includes('Pitch -'),
    );
    await settled();
    assert.ok((await position())[4] < 0);
    await change(() => page.locator('#reset').click(), 'reset', moved);
    assert.deepEqual(await position(), run.start);
    assert.equal(builds(await stats.innerText()), builds(run.high));
    const sunset = await change(() => page.locator('#sun').press('Home'), 'sun', initial);
    await change(() => page.locator('#dispersion').press('End'), 'dispersion', sunset);
    assert.equal(builds(await stats.innerText()), builds(run.high) + 4);
    const photoStart = Date.now();
    const photo = page.getByRole('button', { name: 'Take photo' });
    await photo.press('Enter');
    await page.getByText(/Rendering \d+ \/ 16/).waitFor();
    await checkControlFocus(page.locator('#cancel'));
    assert.ok(await page.locator('canvas').evaluate((c) => c.inert));
    await page.getByText('Photo ready').waitFor();
    const done = page.getByRole('button', { name: 'Done' });
    const save = page.getByRole('link', { name: 'Save PNG' });
    await checkControlFocus(done);
    await checkControlFocus(save, 'Shift+Tab');
    await checkControlFocus(back, 'Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.locator('canvas:focus').count(), 0);
    await checkControlFocus(back, 'Tab');
    await checkControlFocus(save, 'Tab');
    const pending = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    const file = await pending;
    run.photoMs = Date.now() - photoStart;
    const data = await readFile(await file.path());
    assert.equal(data.toString('hex', 0, 8), '89504e470d0a1a0a');
    run.png = [data.readUInt32BE(16), data.readUInt32BE(20)];
    assert.deepEqual(run.png, [1590, 1080]);
    const content = await page.evaluate(async () => {
      const img = new Image();
      img.src = document.querySelector('[download]').href;
      await img.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(img, 0, 0, 64, 64);
      const pixels = ctx.getImageData(0, 0, 64, 64).data.filter((_, i) => i % 4 !== 3);
      return Math.max(...pixels) - Math.min(...pixels);
    });
    assert.ok(content > 120);
    await checkControlFocus(done, 'Tab');
    await page.keyboard.press('Enter');
    await checkControlFocus(photo);
    await checkControlFocus(page.locator('#stats'), 'Shift+Tab');
    await checkControlFocus(page.locator('#reset'), 'Shift+Tab');
    await checkControlFocus(back, 'Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await canvasFocus(page, true);
  }
  if (!mobile) {
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.setViewportSize({ width: 640, height: 410 });
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    assert.notEqual(await page.locator('canvas').evaluate((c) => c.width), 640);
    await page.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => document.querySelector('canvas').width === 640);
    await settled();
    assert.ok(await fits());
  }
  if (!process.env.BASELINE) {
    assert.ok(await page.evaluate(() => window.reprojected > 0));
    await page.locator('canvas').focus();
    const box = await page.locator('#stick').boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2 - 40;
    for (const event of touch ? ['pointerup', 'pointercancel'] : ['pointerup']) {
      if (touch) await touch('touchStart', [{ x, y, id: 1 }]);
      else {
        await page.mouse.move(x, y);
        await page.mouse.down();
      }
      const edge = await poolEdge();
      run[event] = await checkReversal(edge, event, () =>
        touch ? touch(event === 'pointerup' ? 'touchEnd' : 'touchCancel', []) : page.mouse.up(),
      );
      await page.keyboard.up('s');
    }
  }
  if (mobile) await back.tap();
  else await back.press('Enter');
  await page.waitForURL(url);
  await link.waitFor();
  await page.close();
  console.log(run);
}

try {
  await exercise(false);
  await exercise(true);
  for (const failure of ['unsupported', 'device', 'loss', 'WebAssembly', 'lighting']) {
    const page = await open();
    if (failure === 'lighting')
      await page.route('**/transfer-*.bin', (r) => r.fulfill({ status: 200, body: 'invalid' }));
    else if (failure === 'WebAssembly')
      await page.route('**/scene.wasm', (r) => r.fulfill({ status: 200, body: 'invalid' }));
    else
      await page.addInitScript((failure) => {
        if (failure === 'unsupported')
          Object.defineProperty(navigator, 'gpu', { value: undefined });
        else if (failure === 'device')
          GPUAdapter.prototype.requestDevice = () => Promise.reject(Error('test'));
        else {
          const request = GPUAdapter.prototype.requestDevice;
          GPUAdapter.prototype.requestDevice = async function (...args) {
            const device = await request.apply(this, args);
            window.lose = () => device.destroy();
            return device;
          };
        }
      }, failure);
    await page.goto(url + 'cathedral/');
    if (failure === 'loss') {
      await page.locator('#stats').waitFor();
      await page.evaluate(() => window.lose());
    }
    const alert = page.getByRole('alert');
    await alert.waitFor();
    assert.match(
      await alert.innerText(),
      {
        unsupported: /WebGPU is unavailable/,
        device: /start the WebGPU device/,
        loss: /device lost/,
        WebAssembly: /WebAssembly/,
        lighting: /lighting data/,
      }[failure],
    );
    assert.ok(await page.locator('canvas').isHidden());
    assert.ok(await page.locator('.tools').isHidden());
    await shot(page, 'failed-' + failure);
    await alert.getByRole('link').click();
    await page.waitForURL(url);
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('Navigation, optical changes, PNG, error states and console checks passed.');
} finally {
  if (errors.length) console.error(errors);
  await writeFile(out + '/results.json', JSON.stringify({ ...results, errors }, null, 2));
  await browser.close();
  server?.close();
}
