import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';
import { fingers } from './horizon-touch.js';

const { url, server } = await preview();
const browser = await chromium.launch(launchOptions);
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 780 },
    hasTouch: true,
    isMobile: true,
  });
  await p.addInitScript(() => {
    const raf = requestAnimationFrame.bind(window);
    window.present = () => new Promise(raf);
    window.requestAnimationFrame = (fn) => (window.frame = fn);
    window.events = [];
    for (const name of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
    ])
      addEventListener(name, (e) => events.push([name, e.pointerId, Math.round(e.clientX)]));
  });
  await p.goto(url + (process.argv[2] || 'horizon-circuit') + '/');
  await p.locator('main').waitFor();
  const touch = await fingers(p);
  await p.evaluate(async () => {
    window.game = (await import('./main.js')).race;
    window.time = 1000;
    frame(time);
  });
  for (const [type, count, ...points] of [
    ['Start', 21, [1, 1]],
    ['Start', 1, [2, 4]],
    ['Move', 1, [2, 8]],
    ['End', 1, [2, 8]],
    ['Start', 1, [2, 8]],
    ['End', 1, [1, 1]],
    ['End', 1],
  ]) {
    await touch(type, ...points);
    console.log(
      await p.evaluate((n) => {
        for (let i = 0; i < n; i++) frame((time += 250));
        return JSON.stringify({
          events: events.splice(0),
          flags: game.input,
          held: [...document.querySelectorAll('.down')].map((b) => b.dataset.bit),
          speed: game.state[5],
          offset: game.state[6],
          hit: game.state[13],
        });
      }, count),
    );
  }
} finally {
  await browser.close();
  server.close();
}
