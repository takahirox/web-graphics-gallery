// Give only the test device copy access to film targets. Inspect linear HDR,
// including the surface tags, before tone mapping can hide invalid values.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';

const { server, url } = await preview();
const browser = await chromium.launch(launchOptions);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/main.js', (r) => r.fulfill({ body: '', contentType: 'text/javascript' }));
  await page.goto(url + 'cathedral/');
  const stats = await page.evaluate(async () => {
    const check = (ok, reason) => {
      if (!ok) throw Error(reason);
    };
    const textures = new WeakMap();
    let device, film;
    const create = GPUDevice.prototype.createTexture;
    GPUDevice.prototype.createTexture = function (descriptor) {
      if (descriptor.format === 'rgba16float') descriptor.usage |= GPUTextureUsage.COPY_SRC;
      device = this;
      return create.call(this, descriptor);
    };
    const view = GPUTexture.prototype.createView;
    GPUTexture.prototype.createView = function (descriptor) {
      const v = view.call(this, descriptor);
      textures.set(v, this);
      return v;
    };
    const begin = GPUCommandEncoder.prototype.beginRenderPass;
    GPUCommandEncoder.prototype.beginRenderPass = function (descriptor) {
      if (descriptor.colorAttachments.length === 2)
        film = textures.get(descriptor.colorAttachments[1].view);
      return begin.call(this, descriptor);
    };
    const { renderer } = await import('./renderer.js');
    const scene = await renderer(document.querySelector('canvas'), (e) => console.error(e.message));
    const size = [320, 180];
    const camera = { eye: [0, 1.85, 8], yaw: 0, pitch: 0, sun: 15, dispersion: 1 };
    async function read() {
      const bytesPerRow = film.width * 8;
      const output = device.createBuffer({
        size: bytesPerRow * film.height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture: film }, { buffer: output, bytesPerRow }, size);
      device.queue.submit([encoder.finish()]);
      await output.mapAsync(GPUMapMode.READ);
      const rgba = new Float16Array(output.getMappedRange()).slice();
      output.destroy();
      check(
        rgba.every((v) => Number.isFinite(v) && v >= 0),
        'invalid HDR history',
      );
      return rgba;
    }
    function draw(frames, changed = true) {
      const n = scene.draw(size, camera, changed);
      check(scene.motionFrames === frames, 'unexpected motion history length');
      return n;
    }
    for (let i = 0; i < 4; i++) {
      camera.yaw += 0.003;
      check(draw(0) === 1 && scene.gi.bounces === i + 1, 'history during GI update');
    }
    const builds = scene.builds;
    async function move(warm) {
      scene.resetHistory();
      camera.eye[0] = 0;
      draw(0);
      for (let i = 2; i <= warm; i++) check(draw(0, false) === i, 'still exposure');
      // Mutate in place, as walk() does. Only the previous frame differs between runs.
      camera.eye[0] += 0.05;
      draw(1);
      return read();
    }
    const cold = await move(1);
    const warm = await move(16);
    let reused = 0,
      reactive = 0;
    for (let i = 0; i < cold.length; i += 4) {
      const changed = [0, 1, 2].some((k) => cold[i + k] !== warm[i + k]);
      if (cold[i + 3] === 0) {
        check(!changed, 'secondary rays inherited stale radiance');
        reactive++;
      } else if (changed) reused++;
    }
    check(reactive > 500 && reused > 5000, 'missing optics or no history contribution');
    camera.yaw += 0.01;
    draw(2);
    check(draw(2, false) === 1, 'lost history between pointer updates');
    camera.yaw += 0.004;
    draw(3);
    check(draw(3, false) === 1 && draw(3, false) === 1, 'lost history during a brief pause');
    check(draw(0, false) === 1, 'motion leaked into stationary exposure');
    for (let i = 2; i <= 16; i++) check(draw(0, false) === i, 'stalled convergence');
    const stop = await read();
    scene.resetHistory();
    for (let i = 1; i <= 16; i++) draw(0, false);
    check(
      (await read()).every((v, i) => v === stop[i]),
      'stop differs from fresh pose',
    );
    async function checkCut() {
      draw(0);
      const cut = await read();
      scene.resetHistory();
      draw(0);
      check(
        (await read()).every((v, i) => v === cut[i]),
        'cut retained stale pixels',
      );
    }
    camera.yaw += 1;
    await checkCut();
    camera.eye[0] += 4;
    await checkCut();
    camera.eye[0] += 0.1;
    draw(1);
    size[0] = 256;
    camera.yaw += 0.01;
    await checkCut();
    check(scene.builds === builds, 'camera invalidated GI');
    for (const change of [{ sun: 0 }, { dispersion: 0 }, { bounces: 2 }, { gi: 1 }]) {
      Object.assign(camera, change);
      camera.yaw += 0.02;
      check(draw(0) === 1 && scene.gi.bounces === 1, 'light edit reused history');
      for (let i = 1; i < (camera.gi ? 1 : camera.bounces || 4); i++) draw(0, false);
      camera.yaw -= 0.02;
      draw(1);
      await read();
    }
    return { reused, reactive };
  });
  assert.deepEqual(errors, []);
  console.log('Motion history', stats);
} finally {
  await browser.close();
  server.close();
}
