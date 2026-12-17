// Offline comparison only. Keep the old distribution in dist/before (see research notes).
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const out = 'evidence/study';
await mkdir(out, { recursive: true });
const { url, server } = await preview();
const browser = await chromium.launch(launchOptions);
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' || /validation error/i.test(m.text())) errors.push(m.text());
});
await page.goto(url);
await page.exposeFunction('save', (name, data) =>
  writeFile(out + '/' + name + '.jpg', Buffer.from(data.split(',')[1], 'base64')),
);
try {
  for (const detail of [false, true]) {
    const budget = detail ? 'fine' : 'eco';
    const result = await page.evaluate(
      async ({ url, budget, detail, runs }) => {
        const width = 800,
          height = 500;
        const s = detail ? 0.0625 : 0.1;
        const snapshots = {},
          patches = {},
          records = [];
        // Observe the final RG16F attachment without adding readback to the app.
        let field;
        const create = GPUDevice.prototype.createTexture;
        GPUDevice.prototype.createTexture = function (desc) {
          if (desc.format !== 'rg16float') return create.call(this, desc);
          field = create.call(this, { ...desc, usage: desc.usage | GPUTextureUsage.COPY_SRC });
          return field;
        };
        const make = () => Object.assign(document.createElement('canvas'), { width, height });
        const image = (canvas, name) =>
          save(budget + '-' + name, canvas.toDataURL('image/jpeg', 0.94));
        async function read(device, size, copy) {
          const dst = device.createBuffer({
            size,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          });
          const cmd = device.createCommandEncoder();
          copy(cmd, dst);
          device.queue.submit([cmd.finish()]);
          await dst.mapAsync(GPUMapMode.READ);
          const data = dst.getMappedRange().slice(0);
          dst.destroy();
          return data;
        }
        async function debug(device, name) {
          const w = field.width,
            h = field.height,
            row = Math.ceil(w / 64) * 256;
          const data = new Float16Array(
            await read(device, row * h, (cmd, buffer) =>
              cmd.copyTextureToBuffer({ texture: field }, { buffer, bytesPerRow: row }, [w, h]),
            ),
          );
          const dz = (x, y, c = 0) => data[(y * row) / 2 + 2 * x + c];
          const canvas = make();
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          const maps = ['depth', 'path', 'normal'].map(() => ctx.createImageData(w, h));
          const pixel = 3.85 / h;
          let noise = 0,
            count = 0,
            area = 0;
          const patch = [];
          for (let y = 1; y < h - 1; y++)
            for (let x = 1; x < w - 1; x++) {
              if (!(dz(x, y, 1) > 0)) continue;
              const z = dz(x, y);
              const a = dz(x + 1, y) - z,
                b = z - dz(x - 1, y),
                c = dz(x, y + 1) - z,
                d = z - dz(x, y - 1);
              const length = Math.hypot(a + b, c + d, 2 * pixel);
              const i = (x + y * w) * 4;
              const gray = 125 + 55 * z;
              maps[0].data.set([gray, gray, gray, 255], i);
              maps[1].data.set([190 * dz(x, y, 1), 110 * dz(x, y, 1), 45 * dz(x, y, 1), 255], i);
              maps[2].data.set(
                [
                  128 - (127 * (a + b)) / length,
                  128 + (127 * (c + d)) / length,
                  (255 * 2 * pixel) / length,
                  255,
                ],
                i,
              );
              area++;
              // Fixed world-space pool patch on the right, away from the crest, ball and rim.
              const u = (x - w / 2) * pixel,
                v = (y - h / 2) * pixel;
              if (u > 1 && u < 1.45 && Math.abs(v) < 0.22) {
                noise += Math.hypot(a - b, c - d) / pixel;
                patch.push((a + b) / length, (c + d) / length);
                count++;
              }
            }
          for (const [i, type] of ['depth', 'path', 'normal'].entries()) {
            ctx.putImageData(maps[i], 0, 0);
            await image(canvas, name + '-' + type);
          }
          const prior = patches[name.replace('586', '585')];
          patches[name] = patch;
          const drift =
            prior && patch.length === prior.length
              ? patch.reduce((sum, x, i) => sum + Math.abs(x - prior[i]), 0) / patch.length
              : undefined;
          return { drift, noise: noise / count, area: area * pixel * pixel, count };
        }
        // Deposit both solvers onto an independent 1.5-spacing grid. Include
        // boundary support and weight the unilateral residual by deposited mass.
        function compression(data) {
          const h = 1.5 * s,
            n = Math.ceil(4 / h) + 5;
          const grid = new Float64Array(n ** 3);
          const weight = (d) => (Math.abs(d) < 0.5 ? 0.75 - d * d : 0.5 * (1.5 - Math.abs(d)) ** 2);
          for (let i = 0; i < data.length; i += 8) {
            const x = (data[i] + 2) / h + 1.75,
              y = data[i + 1] / h + 1.75,
              z = (data[i + 2] + 2) / h + 1.75;
            for (let j = 0; j < 27; j++) {
              const a = Math.round(x) + (j % 3) - 1,
                b = Math.round(y) + (Math.floor(j / 3) % 3) - 1,
                c = Math.round(z) + Math.floor(j / 9) - 1;
              grid[a + n * (b + n * c)] += weight(x - a) * weight(y - b) * weight(z - c);
            }
          }
          function free(d) {
            const f = Math.min(1, Math.max(0, 0.5 + (0.5 * d) / h));
            return f * f * (3 - 2 * f);
          }
          let error = 0;
          for (let i = 0; i < grid.length; i++) {
            if (!grid[i]) continue;
            const x = ((i % n) - 1.75) * h - 2,
              y = ((Math.floor(i / n) % n) - 1.75) * h,
              z = (Math.floor(i / n / n) - 1.75) * h - 2;
            const capacity =
              free(y) * free(2 - Math.hypot(x, z)) * free(Math.hypot(x - 0.23, y - 0.49, z) - 0.59);
            error += grid[i] * Math.max(0, grid[i] / 1.5 ** 3 - capacity) ** 2;
          }
          return Math.sqrt((error * 8) / data.length);
        }

        // Identical motionless initial condition at each budget. Vary horizontal
        // spacing to fill complete layers around the sphere with the same count.
        function flat(count) {
          const layers = detail ? 7 : 4;
          const points = [];
          for (let j = 0; j < layers; j++) {
            const y = (j + 0.5) * s;
            const size = Math.floor(((j + 1) * count) / layers) - points.length;
            let spacing = s;
            let slice;
            do {
              slice = [];
              for (let i = -40; i < 40; i++)
                for (let k = -40; k < 40; k++) {
                  const x = (i + 0.5) * spacing,
                    z = (k + 0.5) * spacing;
                  if (
                    Math.hypot(x, z) < 2 - 0.46 * s &&
                    Math.hypot(x - 0.23, y - 0.49, z) > 0.59 + 0.46 * s
                  )
                    slice.push([x, y, z, 1, 0, 0, 0, 1]);
                }
              spacing *= 0.999;
            } while (slice.length < size);
            for (let i = 0; i < size; i++)
              points.push(slice[Math.floor((i * slice.length) / size)]);
          }
          return new Float32Array(points.flat());
        }
        async function particles(data, name, draw) {
          const canvas = make(),
            ctx = canvas.getContext('2d');
          const top = new Map();
          let peak = 0,
            power = 0,
            ySum = 0,
            n = 0;
          const points = [];
          for (let i = 0; i < data.length; i += 8) {
            const [x, y, z, , vx, vy, vz, rho] = data.subarray(i, i + 8);
            const speed = Math.hypot(vx, vy, vz);
            const r = Math.hypot(x, z);
            if (r > 0.95 && r < 1.8) {
              const key = Math.floor(x / 0.24) + 100 * Math.floor(z / 0.24);
              top.set(key, Math.max(top.get(key) || 0, y + 0.5 * s));
              n++;
              ySum += y;
            }
            peak = Math.max(peak, y);
            power += speed * speed;
            if (draw) points.push({ x, y, z, rho, speed });
          }
          if (draw) {
            points.sort((a, b) => a.z - b.z);
            for (const type of ['density', 'speed']) {
              ctx.fillStyle = '#071822';
              ctx.fillRect(0, 0, width, height);
              for (const { x, y, rho, speed } of points) {
                const value = type === 'speed' ? speed / 5 : rho / 1.3;
                ctx.fillStyle = 'hsl(' + Math.max(0, 220 - 220 * value) + ' 90% 65%)';
                ctx.beginPath();
                ctx.arc(400 + 185 * x, 454 - 185 * y, 45 * s, 0, Math.PI * 2);
                ctx.fill();
              }
              await image(canvas, name + '-' + type);
            }
          }
          const values = [...top.values()];
          const mean = values.reduce((sum, x) => sum + x, 0) / values.length;
          return {
            compression: compression(data),
            peak,
            energy: (power * 8) / data.length,
            height: mean,
            columnDepth: (2 * ySum) / n,
            spread: Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / values.length),
          };
        }
        // Place a one-particle-thick stream and an isolated drop above the
        // seed, in the camera's image plane. Check the final filtered mask.
        async function probe(lab, state) {
          lab.reset(detail);
          lab.resize(width, height);
          const data = new Float32Array(await state());
          const up = [
            -Math.sin(0.32) * Math.sin(0.55),
            Math.cos(0.55),
            -Math.cos(0.32) * Math.sin(0.55),
          ];
          const right = [Math.cos(0.32), 0, -Math.sin(0.32)];
          const v = 1.68;
          const at = (i, u) =>
            data.set(
              [u * right[0] + v * up[0], 0.21 + v * up[1], u * right[2] + v * up[2], 1, 0, 0, 0, 0],
              i * 8,
            );
          for (let i = 0; i <= 10; i++) at(i, (i - 5) * 1.25 * s);
          at(11, 11 * s);
          lab.device.queue.writeBuffer(lab.particles, 0, data);
          lab.frame(0);
          const row = Math.round(height * 0.5 - (v * height) / 3.85 - 0.5);
          const pixels = new Float16Array(
            await read(lab.device, 4 * width, (cmd, buffer) =>
              cmd.copyTextureToBuffer({ texture: field, origin: [0, row, 0] }, { buffer }, [
                width,
                1,
              ]),
            ),
          );
          const present = (u) =>
            pixels[Math.floor(width * 0.5 + (u * s * height) / 3.85) * 2 + 1] > 0;
          let holes = 0;
          for (let u = -5; u <= 5; u += 0.1) if (!present(u)) holes++;
          return { holes, air: !present(8.5), drop: present(11) };
        }
        for (const run of runs) {
          const canvas = make();
          const { laboratory } = await import(
            url + (run === 'before' ? 'before' : 'fluid-laboratory') + '/gpu.js'
          );
          const lab = await laboratory(canvas, (message) => console.error(message));
          lab.reset(detail);
          lab.resize(width, height);
          const { device } = lab;
          const state = () =>
            read(device, lab.particles.size, (cmd, dst) =>
              cmd.copyBufferToBuffer(lab.particles, 0, dst, 0, lab.particles.size),
            );
          for (const [step, opts] of [
            [18, {}],
            [24, {}],
            [30, {}],
            [36, {}],
            [42, {}],
            [48, {}],
            [60, { push: 1, x: 0.34, y: 0.45, side: 1 }],
            [96, { dx: 106, dy: 40 }],
            [144, { zoom: 1.6 }],
            [225, { zoom: 0.625, dx: -106, dy: -40, jet: 1.5 }],
            [360, { jet: 0 }],
            [585, { jet: 0 }],
            [586, { jet: 0 }],
          ]) {
            const name = run + '-' + step;
            let remaining = step - lab.info.steps;
            while (remaining > 45) {
              lab.frame(45, { jet: opts.jet }, false);
              remaining -= 45;
              await device.queue.onSubmittedWorkDone();
            }
            lab.frame(remaining, opts);
            await image(canvas, name);
            const data = await state();
            if (run === 'before' && [30, 60, 225, 585].includes(step)) snapshots[step] = data;
            const metrics = await particles(
              new Float32Array(data),
              name,
              [30, 60, 585].includes(step),
            );
            const surface = [30, 60, 585, 586].includes(step) ? await debug(device, name) : {};
            records.push({ name, ...metrics, ...surface });
          }
          if (run === 'after')
            for (const [step, data] of Object.entries(snapshots)) {
              const name = 'fixed-' + step;
              device.queue.writeBuffer(lab.particles, 0, data);
              lab.frame(0);
              await image(canvas, name);
              records.push({ name, ...(await debug(device, name)) });
            }
          for (const scenario of ['dam', 'flat']) {
            lab.reset(detail);
            lab.resize(width, height);
            if (scenario === 'flat')
              device.queue.writeBuffer(lab.particles, 0, flat(lab.info.count));
            for (let i = 1; i <= 8; i++) {
              lab.frame(45, { jet: 0 }, i === 1 || i === 8);
              const name = run + '-' + scenario + '-' + i * 45;
              if (i === 1 || i === 8) await image(canvas, name);
              const metrics = await particles(
                new Float32Array(await state()),
                name,
                i === 1 || i === 8,
              );
              records.push({ name, ...metrics });
            }
          }
          records.push({ name: run + '-probe', ...(await probe(lab, state)) });
        }
        GPUDevice.prototype.createTexture = create;
        return records;
      },
      { url, budget, detail, runs: ['before', 'after'] },
    );
    assert.deepEqual(errors, []);
    const get = (name) => result.find((r) => r.name === name);
    console.log(budget, get('before-probe'), get('after-probe'));
    assert.deepEqual(get('after-probe'), { name: 'after-probe', holes: 0, air: true, drop: true });
    assert.ok(get('fixed-30').noise < get('before-30').noise);
    for (const test of ['dam-45', 'flat-360', '585'])
      assert.ok(get('after-' + test).compression < get('before-' + test).compression);
    // Compose unretouched renderer and diagnostic frames into matched rows.
    for (const [name, rows, columns, w] of [
      ['motion', ['before', 'after'], [18, 24, 30, 36, 42, 48], 320],
      ['views', ['before', 'after'], [60, 96, 144, 225, 585], 400],
      ['snapshot', ['before', 'fixed'], ['30', '30-depth', '30-path', '30-normal'], 480],
      ['solver', ['before', 'after'], ['dam-45-speed', '60-density', '585-density', '585'], 440],
      ['settled', ['before', 'fixed', 'after'], ['585', '585-normal'], 640],
    ]) {
      const files = rows.flatMap((row) =>
        columns.map((col) => budget + '-' + row + '-' + col + '.jpg'),
      );
      const frames = await Promise.all(
        files.map(async (file) => (await readFile(out + '/' + file)).toString('base64')),
      );
      await page.evaluate(
        async ({ frames, name, w, n }) => {
          const c = document.createElement('canvas'),
            h = (w * 5) / 8;
          c.width = w * n;
          c.height = (h * frames.length) / n;
          const ctx = c.getContext('2d');
          for (const [i, data] of frames.entries()) {
            const img = new Image();
            img.src = 'data:image/jpeg;base64,' + data;
            await img.decode();
            ctx.drawImage(img, (i % n) * w, Math.floor(i / n) * h, w, h);
          }
          await save(name, c.toDataURL('image/jpeg', 0.95));
        },
        { frames, name: budget + '-' + name, w, n: columns.length },
      );
    }

    await writeFile(out + '/' + budget + '.json', JSON.stringify(result, null, 2));
  }
} finally {
  await browser.close();
  server.close();
}
