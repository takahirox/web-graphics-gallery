// Regenerate the six picker photographs and gallery cover from the built site.
import { chromium } from 'playwright';
import { launchOptions } from './browser-config.js';
import { preview } from '../scripts/preview.js';
const { server, url } = await preview();
const browser = await chromium.launch(launchOptions);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', console.error);
  page.on('console', (msg) => {
    if (!msg.text().includes('404')) console.log(msg.text());
  });
  await page.goto(url + 'spatial-atelier/');
  await page.waitForSelector('nav button');
  await page.evaluate(async () => {
    document.querySelector('main').hidden = true;
    window.app = (await import('./main.js')).app;
    await app.device.queue.onSubmittedWorkDone();
  });
  const site = 'experiments/spatial-atelier/site/';
  await page.screenshot({ path: site + 'preview.jpg', quality: 94 });
  await page.setViewportSize({ width: 200, height: 146 });
  await page.waitForTimeout(200);
  for (let i = 0; i < 6; i++) {
    await page.evaluate(async (i) => {
      const { draw } = await import('./main.js');
      const { scene } = app;
      scene.edit('reset');
      scene.edit('add', i);
      scene.edit('select', -1);
      app.orbit = {
        az: 0.38,
        el: 0.26,
        r: [2.35, 1.62, 1.42, 2.64, 1.89, 1.17][i],
        target: [0, [0.42, 0.42, 0.22, 0.8, 0.36, 0.36][i], 0],
      };
      draw({ mode: 2 });
      await app.device.queue.onSubmittedWorkDone();
    }, i);
    await page.screenshot({ path: site + 'piece-' + i + '.jpg', quality: 93 });
  }
} finally {
  await browser.close();
  server.close();
}
