// Use the same inputs on the built baseline and on the candidate. Start the
// comparison clock in Hide, giving the baseline its setup for free.
export async function motion(page, baseline = false) {
  return page.evaluate(async (baseline) => {
    const f = fixture,
      g = (await import('./main.js')).app;
    const action = document.querySelector('#action');
    const results = [];
    if (!baseline) f.sweep(g);
    f.noAnchors = f.ungranted = true;
    document.querySelector('#count').value = '1';
    for (const fps of [30, 60]) {
      const dt = 1000 / fps;
      const step = () => f.step(1, dt);
      if (baseline) g.saved = false;
      document.querySelector('#ar').click();
      await new Promise(requestAnimationFrame);
      if (baseline) {
        for (const p of [
          [1.8, 0, 0],
          [0.65, 0, 1],
          [0, 0, 0],
        ]) {
          f.focus = p;
          await f.step(12, dt);
          action.click();
          await step();
        }
      }
      if (g.phase !== 'hide') throw Error('Expected immediate hiding');
      const trace = [];
      let transitions = 0,
        enabled = false,
        readyMs = null;
      const errors = [];
      for (let i = 0; i < 2 * fps; i++) {
        const x = Math.max(0, (i / fps - 1) * 0.52);
        f.focus = [x + 0.026 * Math.sin(i * 1.25), 0.008 * Math.cos(i), 0.014 * Math.sin(i * 2)];
        f.extra = i % 9 === 4 ? [...f.focus] : null;
        f.noHit = i % 17 === 6;
        f.slope = 0.16 * Math.sin(i * 0.45);
        await step();
        const available = baseline ? !action.hidden && !action.disabled : !!g.target;
        if (enabled !== available) transitions++;
        enabled = available;
        if (enabled) {
          readyMs ??= Math.round(i * dt);
          if (i < fps) errors.push((g.target.p[0] - x) ** 2);
        }
        trace.push([
          Math.round(i * dt),
          Math.round(f.focus[0] * 1000),
          enabled ? Math.round(g.target.p[0] * 1000) : null,
        ]);
      }
      const rms = Math.sqrt(errors.reduce((s, x) => s + x, 0) / errors.length) * 1000;
      Object.assign(f, { extra: null, noHit: false, slope: 0, focus: [0.52, 0, 0] });
      await f.step(5, dt);
      // No-depth placement can submit without waiting for the GPU. The
      // fixture compresses two seconds into a tight loop. Drain that
      // artificial backlog before starting the individual tap trials.
      await f.device.queue.onSubmittedWorkDone();
      let taps = 0;
      for (const dx of [0.02, 0.06, null, 0.08]) {
        if (g.count) document.querySelector('#undo').click();
        f.noHit = false;
        f.focus = [0.52, 0, 0];
        await f.step(5, dt);
        if (baseline) action.click();
        else await g.releaseTouch(g.touch);
        f.noHit = dx === null;
        f.focus = [0.52 + dx, 0, 0];
        await step();
        if (g.count) taps++;
      }
      results.push({ fps, readyMs, transitions, rms, taps, trace });
      await f.session.end();
      Object.assign(f, { focus: [0, 0, 0], noHit: false });
    }
    return results;
  }, baseline);
}
