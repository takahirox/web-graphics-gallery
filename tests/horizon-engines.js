// Optional cross-engine check. Playwright exposes raw multitouch only on
// Chromium, so exercise the standard PointerEvent path explicitly here.
import assert from 'node:assert/strict';
import { firefox, webkit } from 'playwright';
import { preview } from '../scripts/preview.js';

const { server, url } = await preview();
try {
  for (const engine of [webkit, firefox]) {
    const browser = await engine.launch();
    try {
      const p = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 780 } });
      const errors = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(url + 'horizon-circuit/');
      await p.waitForSelector('main:visible,#failure:visible');
      const message = await p.locator('#failure').textContent();
      console.log(engine.name(), browser.version(), message);
      if (message) {
        assert.match(message, /WebGPU is unavailable|No WebGPU adapter/);
        continue;
      }
      const trace = await p.evaluate(async () => {
        const { race } = await import('./main.js');
        const frame = () => new Promise(requestAnimationFrame);
        const flags = [];
        const send = async (name, pointerId, bit) => {
          const b = document.querySelector('[data-bit="' + bit + '"]');
          const r = b.getBoundingClientRect();
          b.dispatchEvent(
            new PointerEvent('pointer' + name, {
              pointerId,
              pointerType: 'touch',
              bubbles: true,
              clientX: r.left + r.width / 2,
              clientY: r.top + r.height / 2,
            }),
          );
          await frame();
          flags.push(race.state[23]);
        };
        await send('down', 1, 1);
        const deadline = performance.now() + 15000;
        while (race.state[5] < 12 && performance.now() < deadline) await frame();
        await send('down', 2, 4);
        await send('move', 2, 8);
        await send('move', 1, 17);
        await send('cancel', 2, 8);
        await send('up', 1, 1);
        return { flags, speed: race.state[5], adapter: race.info.architecture };
      });
      console.log(trace);
      assert.deepEqual(trace.flags, [1, 5, 9, 25, 17, 0]);
      assert.ok(trace.speed > 10);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
