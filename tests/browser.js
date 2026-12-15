import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { preview } from '../scripts/preview.js';
import { resolution } from '../experiments/cathedral/site/quality.js';

const out = 'evidence/browser';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const { server, url } = process.env.GALLERY_URL ? { url: process.env.GALLERY_URL } : await preview();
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
    ctx.drawImage(source, 0, source.height * 0.25, source.width, source.height * 0.46, 0, 0, 96, 48);
    return [...ctx.getImageData(0, 0, 96, 48).data].filter((_, i) => i % 4 !== 3);
  }, screenshot.toString('base64'));
}
function difference(a, b) {
  return a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
}

async function exercise(mobile) {
  const name = mobile ? 'mobile' : 'desktop';
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1060, height: 720 };
  const deviceScaleFactor = mobile ? 3 : 1;
  const page = await open({ viewport, deviceScaleFactor, isMobile: mobile, hasTouch: mobile });
  const run = { name, viewport, deviceScaleFactor };
  results.runs.push(run);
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
  if (mobile) await link.tap();
  else await link.press('Enter');
  await page.waitForURL(url + 'cathedral/');
  await page.locator('#stats, #failure').filter({ visible: true }).first().waitFor();
  assert.ok(await page.locator('#failure').isHidden(), await page.locator('#failure').innerText());
  assert.ok(await page.getByRole('slider', { name: 'Sun direction' }).isVisible());
  assert.ok(await page.getByRole('slider', { name: 'Dispersion' }).isVisible());
  assert.ok(await fits());
  run.gpu = await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  });
  const stats = page.locator('#diagnostics');
  await page.locator('#stats').click();
  await page.evaluate(() => {
    window.resets = 0;
    const panel = document.querySelector('#diagnostics');
    new MutationObserver(() => {
      if (panel.textContent.includes('History 1 ·')) window.resets++;
    }).observe(panel, { childList: true });
  });
  async function settled(n = 4) {
    await page.waitForFunction((n) => {
      const text = document.querySelector('#diagnostics').textContent;
      return text.includes('FPS') && Number(text.match(/History (\d+)/)?.[1]) >= n;
    }, n);
  }
  await settled();
  run.auto = await stats.innerText();
  assert.match(run.auto, /WebGL 2\nWASM · 251 BVH nodes/);
  await shot(page, name + '-auto');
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
    assert.match(run[mode], /\d+\.\d FPS · \d+\.\d ms/);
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
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await change(
      async () => {
        await touch('touchStart', [{ x: 270, y: 390 }]);
        await touch('touchMove', [{ x: 140, y: 440 }]);
        await touch('touchEnd', []);
      },
      'touch',
      initial,
    );
    await page.locator('#reset').tap();
    await page.locator('#sun').tap({ position: { x: 18, y: 16 } });
    assert.notEqual(await page.inputValue('#sun'), '15');
  } else {
    const moved = await change(
      async () => {
        await page.locator('canvas').press('ArrowLeft');
        await page.keyboard.press('+');
      },
      'camera',
      initial,
    );
    await change(() => page.locator('#reset').click(), 'reset', moved);
    const sunset = await change(() => page.locator('#sun').press('Home'), 'sun', initial);
    await change(() => page.locator('#dispersion').press('End'), 'dispersion', sunset);
    await page.locator('#photo').click();
    await page.getByText(/Rendering \d+ \/ 16/).waitFor();
    const pending = page.waitForEvent('download');
    await page.getByText('Save PNG').click();
    const file = await pending;
    const data = await readFile(await file.path());
    assert.equal(data.toString('hex', 0, 8), '89504e470d0a1a0a');
    run.png = [data.readUInt32BE(16), data.readUInt32BE(20)];
    assert.deepEqual(run.png, [1590, 1080]);
    await page.locator('#cancel').click();
  }
  assert.equal(
    await page.evaluate(() => document.querySelector('canvas').getContext('webgl2').getError()),
    0,
  );
  const back = page.getByRole('link', { name: 'Gallery' });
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
  for (const failure of ['WebGL 2', 'WebAssembly']) {
    const page = await open();
    if (failure === 'WebGL 2')
      await page.addInitScript(() => {
        HTMLCanvasElement.prototype.getContext = () => null;
      });
    else await page.route('**/scene.wasm', (route) => route.fulfill({ status: 200, body: 'invalid' }));
    await page.goto(url + 'cathedral/');
    const alert = page.getByRole('alert');
    await alert.waitFor();
    assert.ok((await alert.innerText()).includes(failure));
    assert.ok(await alert.getByText('View a static preview').isVisible());
    await shot(page, 'failed-' + failure.replace(' ', ''));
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
