// Use real browser pointer events and WebGPU attachments. Only the XR
// compositor, native input source, physical poses and sensor are fixtures.
export async function landscapeTouch(page) {
  const cd = await page.context().newCDPSession(page);
  await page.exposeFunction('press', () =>
    cd.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 172, y: 195 }] }),
  );
  await page.exposeFunction('release', () =>
    cd.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  );
  await page.exposeFunction('tapAt', (x, y) => page.touchscreen.tap(x, y));
  return page.evaluate(async () => {
    const g = (await import('./main.js')).app;
    const f = fixture;
    const click = (id) => document.getElementById(id).click();
    const check = (ok, label) => {
      if (!ok) throw Error(label + ' / ' + document.body.innerText);
    };
    Object.assign(f, {
      ungranted: true,
      noTransient: true,
      distance: 1.2,
      hitPoint: [-0.42, 0, 0],
    });
    document.getElementById('count').value = 2;
    click('ar');
    await new Promise(requestAnimationFrame);
    await f.step(3);
    // Render a valid marker while the very first contact is still down.
    await press();
    await f.step(2);
    const contact = g.touch;
    check(g.aim && !contact.released && !g.count, 'held floor contact');
    await new Promise((resolve) => setTimeout(resolve, 100));
    await release();
    await f.step();
    const ms = Math.round(performance.now() - contact.released);
    check(
      g.count === 1 && ms <= 250 && Math.abs(g.w.item(0, 0) + 0.42) < 0.001,
      'first placement after ' + ms + ' ms',
    );
    await f.step();
    await f.device.queue.onSubmittedWorkDone();
    await f.step();
    check(g.count === 1 && !g.pending && !g.touch, 'single placement');
    f.hitPoint = [0.42, 0, 0];
    await tapAt(628, 195);
    await g.touch.pick;
    await f.step(2);
    check(g.count === 2, 'second placement');
    click('action');
    await f.step(2);
    f.noHit = true;
    f.depth = 'far';
    click('action');
    const edges = [];
    for (const [i, y] of [35, 350].entries()) {
      // Frame each chest in an empty part of the header or footer.
      f.focus = [
        g.w.item(i, 0) + (0.5 * f.distance) / 1.625,
        (y / innerHeight - 0.5) * f.distance,
        0,
      ];
      await f.step(9);
      const id = (await g.renderer.pick(g.screen, [200 / innerWidth, y / innerHeight]))?.id;
      check(id === g.w.item(i, 4), 'visible edge chest at ' + y);
      await tapAt(200, y);
      await g.touch?.pick;
      await f.step(67);
      const found = g.w.status(5);
      check(g.w.item(i, 5) && found === i + 1, 'edge collection at ' + y);
      edges.push({ x: 200, y, id, found });
    }
    await f.session.end();
    return { contactMs: Math.round(contact.released - contact.start), ms, edges };
  });
}

export async function directTouch(page) {
  await page.exposeFunction('tapAt', (x, y) => page.touchscreen.tap(x, y));
  await page.exposeFunction('rotatePhone', () => page.setViewportSize({ width: 800, height: 390 }));
  return page.evaluate(async () => {
    const g = (await import('./main.js')).app,
      f = fixture;
    const trace = [];
    const check = (ok, label) => {
      if (!ok) throw Error(label + ' / ' + document.body.innerText + ' / ' + JSON.stringify(trace));
    };
    const root = document.querySelector('main');
    const click = (id) => document.getElementById(id).click();
    const settle = () => new Promise(requestAnimationFrame);
    const start = async (count) => {
      document.getElementById('count').value = count;
      click('ar');
      await settle();
      await f.step(3);
      check(g.ready && g.phase === 'hide' && !g.count && !g.target, 'immediate hiding');
      check(
        !(await f.read()).sum && document.getElementById('action').hidden,
        'idle marker or button',
      );
    };
    const tap = async (u, v, delay = 0, beforeTap) => {
      await f.step();
      await f.device.queue.onSubmittedWorkDone();
      await f.step();
      const x = Math.round(u * innerWidth),
        y = Math.round(v * innerHeight);
      check(document.elementFromPoint(x, y) === root, 'obstructed screen ' + x + ',' + y);
      const start = performance.now();
      beforeTap?.();
      await tapAt(x, y);
      await g.touch?.pick;
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      await f.step();
      trace.push({
        x,
        y,
        phase: g.phase,
        count: g.count,
        found: g.w.status(5),
        ms: Math.round(performance.now() - start),
      });
    };
    const item = (i) => [0, 1, 2].map((j) => g.w.item(i, j));
    const surface = async ([x, y, z], native = false) => {
      const el = f.elevation ?? 0.83;
      const dy = y - f.focus[1];
      const depth = f.distance - dy * Math.sin(el) - z * Math.cos(el);
      const u = (1 - f.viewShift + (1.625 * x) / depth) / 2;
      const v = 0.5 - (dy * Math.cos(el) - z * Math.sin(el)) / depth;
      f.hitPoint = [x, y, z];
      if (native) {
        f.extra = f.hitPoint; // steep first pose, followed by the valid floor
        root.addEventListener('pointerdown', () => f.select(f.hitPoint), { once: true });
      }
      await tap(u, v);
      f.extra = null;
      if (!native) {
        const { origin: o, direction: d } = f.ray;
        const t = (y - o.y) / d.y;
        check(Math.hypot(o.x + t * d.x - x, o.z + t * d.z - z) < 0.01, 'wrong local ray');
      }
    };
    const beginHunt = async () => {
      const session = f.session;
      click('action');
      await f.step(2);
      check(g.phase === 'pass' && !(await f.read()).sum && f.sources === f.cancels, 'handoff');
      f.noHit = true;
      f.viewShift = f.ungranted ? -0.12 : 0;
      f.depth = 'far';
      click('action');
      await f.step(9);
      check(g.phase === 'seek' && session === f.session && g.ready, 'same session');
    };
    Object.assign(f, { distance: 1.2, viewShift: 0.08, transientOnly: true });
    const left = [-0.42, 0, 0],
      right = [0.42, 0, 0];
    const nativeOrder = async () => {
      // The first deliberate tap follows a completed, short-lived select.
      // No earlier marker draw from a gesture can hide cold pipeline costs.
      f.hitPoint = left;
      await tap(68 / 390, 0.5, 0, () => f.select(left));
      await f.step();
      check(g.count === 1 && Math.abs(item(0)[0] + 0.42) < 0.001, 'first native tap');
      f.hitPoint = right;
      let end;
      await tap(290 / 390, 0.5, 0, () => {
        end = f.selectStart(right);
      });
      check(g.count === 1 && g.pending, 'unfinished native selection placed');
      end(true);
      await f.step(2);
      check(g.count === 1 && !g.pending && !g.touch, 'late native cancellation');
    };
    await start(3);
    await nativeOrder();
    const routes = (node) =>
      node.dispatchEvent(new Event('beforexrselect', { bubbles: true, cancelable: true }));
    check(routes(root), 'free camera routing');
    for (const id of ['exit', 'progress', 'tip', 'repair']) {
      const el = document.getElementById(id);
      const { x, y, width, height } = el.getBoundingClientRect();
      const target = document.elementFromPoint(x + width / 2, y + height / 2);
      check(target === el && !routes(target), 'overlay routing for ' + id);
    }
    // Reject cancellation, drags, two contacts and a control tap.
    const send = (name, id, x) =>
      root.dispatchEvent(
        new PointerEvent(name, {
          pointerId: id,
          clientX: x,
          clientY: 400,
          isPrimary: id === 1,
          bubbles: true,
        }),
      );
    for (const mode of ['cancel', 'drag', 'pinch']) {
      send('pointerdown', 1, 150);
      if (mode === 'drag') send('pointermove', 1, 190);
      if (mode === 'pinch') {
        send('pointerdown', 2, 250);
        send('pointerup', 2, 240);
      }
      send(mode === 'cancel' ? 'pointercancel' : 'pointerup', 1, 150);
      check(!g.touch && !g.pending, mode);
    }
    await tapAt(45, 32);
    check(!g.touch && !g.pending, 'control tap');
    await f.step();
    send('pointerdown', 1, 179);
    f.select([0, 0, 0], true);
    send('pointerup', 1, 179);
    await f.step();
    check(g.count === 1 && !g.pending && !g.touch, 'cancelled XR selection');
    check(f.subscriptions === 1, 'short transient input');
    await surface([0, 0, 0], true);
    await surface(right, true);
    check(g.count === 3 && f.anchors.size === 3, 'three anchored taps');
    trace.push({ poses: [item(0), item(1), item(2)] });
    check(
      Math.abs(item(0)[0] + 0.42) < 0.001 && Math.abs(item(2)[0] - 0.42) < 0.001,
      'off-center positions',
    );
    await tap(0.16, 0.455);
    check(g.index === 0 && g.count === 3, 'tap select');
    click('move');
    await surface([-0.39, 0, -0.26], true);
    check(!g.moving && Math.abs(item(0)[2] + 0.26) < 0.001, 'direct move');
    click('undo');
    await f.step(8);
    click('remove');
    check(g.count === 2, 'remove');
    click('undo');
    await f.step(8);
    await beginHunt();
    const reads = f.hitReads;
    // Delay the CPU result through a fully hidden frame and two clear frames.
    // The original tap must still fail even though the chest is visible again.
    const initialPick = g.renderer.pick.bind(g.renderer);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let evidence;
    g.renderer.pick = (...args) => {
      evidence = initialPick(...args);
      return held;
    };
    await tapAt(82, 400);
    check(g.touch?.released && (await evidence)?.id === g.w.item(0, 4), 'initial left pixel');
    f.depth = 'near';
    await f.step();
    check(!(await f.read()).sum, 'intervening blocker did not hide the chests');
    f.depth = 'far';
    await f.step(2);
    check((await f.read()).sum > 0, 'visibility did not recover');
    g.renderer.pick = initialPick;
    release(await evidence);
    await g.touch.pick;
    check(g.pending?.id === g.w.item(0, 4), 'initial pick expired before confirmation');
    await f.step(2);
    check(g.ready && g.phase === 'seek' && !g.pending && !g.w.status(5), 'blocked during pick');
    trace.push({ x: 82, y: 400, interveningBlocker: true, found: g.w.status(5) });
    await tap(0.7, 0.25);
    f.distance = 2.1;
    await f.step(8);
    await tap(0.66, 0.5);
    check(g.ready && !g.w.status(5), 'outside collection range');
    f.distance = 1.2;
    await f.step(8);
    f.depth = 'near';
    await tap(0.78, 0.5);
    check(!g.w.status(5) && !(await f.read()).sum, 'hidden chest');
    f.depth = 'partial';
    f.edge = 103;
    await f.step(3);
    const partial = await f.read();
    check(!partial.left && partial.right > 0, 'exposed edge');
    await tap(0.77, 0.5);
    check(!g.w.status(5), 'occluded part');
    // At this edge a pixel just two columns to the left is still hidden.
    await tap(0.807, 0.5);
    check(!g.w.status(5), 'adjacent blocked pixel');
    await tap(0.815, 0.5, 45);
    check(g.w.item(2, 5) && g.w.status(5) === 1, 'visible sliver');
    trace.push({ partial });
    f.depth = 'far';
    await f.step(67);
    await tap(0.84, 0.5);
    check(g.w.status(5) === 1, 'repeat');
    f.viewport = { x: 48, y: 4, width: 256, height: 208 };
    f.offset = 0.03;
    await f.step(3);
    f.depth = 'partial';
    f.edge = 42;
    await tap(0.21, 0.5);
    check(g.w.status(5) === 1, 'reprojected foreground');
    f.depth = 'far';
    await f.step(3);
    const pick = g.renderer.pick.bind(g.renderer);
    g.renderer.pick = async (...args) => {
      const evidence = pick(...args);
      f.focus = [0.045, 0, 0];
      await f.step(2);
      return evidence;
    };
    await tap(0.21, 0.5);
    g.renderer.pick = pick;
    check(g.w.item(0, 5) && !g.w.item(1, 5) && g.w.status(5) === 2, 'moved after tap');
    f.focus = [0, 0, 0];
    await f.step(67);
    await tap(0.5, 0.5);
    await f.step(67);
    check(g.phase === 'done' && f.hitReads === reads, 'hunt without hit tests');
    await f.session.end();

    Object.assign(f, {
      ungranted: true,
      noHit: false,
      depth: 'floor',
      offset: 0,
      viewShift: 0.08,
    });
    await start(3);
    await nativeOrder();
    await f.session.end();

    // A foreground wall must survive a later floor hit on the same contact,
    // even when only one of the two hit-test APIs is available.
    for (const route of ['transient', 'local', 'both']) {
      f.transientOnly = route === 'transient';
      f.noTransient = route === 'local';
      await start(1);
      const attempts = f.rebuilds;
      f.hitPoint = left.map((v, i) => (v + g.eye[i]) / 2);
      f.wall = true;
      send('pointerdown', 1, 68);
      const finish = f.noTransient ? null : f.selectStart(left);
      check(!!g.touch?.native === !!finish, 'wrong wall input via ' + route);
      await Promise.resolve();
      const before = f.hitReads;
      await f.step(2);
      check(f.hitReads === before + (route === 'both' ? 4 : 2), 'missing wall hit via ' + route);
      f.wall = false;
      f.hitPoint = left;
      await f.step();
      send('pointerup', 1, 68);
      finish?.();
      await f.step(2);
      check(
        !g.count && !g.pending && !g.touch && !f.anchors.size && f.rebuilds === attempts,
        'placed behind held wall via ' + route,
      );
      await f.session.end();
    }

    // A matching select can arrive before the local frame or while its
    // placement readback is outstanding. Both orders must honor a nearer wall.
    Object.assign(f, { transientOnly: false, noTransient: false });
    for (const timing of ['before', 'during', 'clear']) {
      await start(1);
      f.hitPoint = left;
      await tapAt(68, 400);
      const select = () => {
        f.wall = timing !== 'clear';
        if (f.wall) f.hitPoint = left.map((v, i) => (v + g.eye[i]) / 2);
        f.select(left);
        check(g.touch?.native?.selected, 'unmatched select ' + timing);
        f.wall = false;
        f.hitPoint = left;
      };
      if (timing === 'before') select();
      else {
        const draw = g.renderer.draw;
        g.renderer.draw = async (args) => {
          const result = draw.call(g.renderer, args);
          check(args.hit && g.pending?.submitted, 'missing local placement read');
          await new Promise((resolve) => setTimeout(resolve, 18));
          select();
          return result;
        };
        await f.step();
        g.renderer.draw = draw;
      }
      await f.step(2);
      check(!g.pending && !g.touch, 'unfinished select ' + timing);
      if (timing === 'clear')
        check(
          g.count === 1 && f.anchors.size === 1 && Math.abs(item(0)[0] - left[0]) < 0.001,
          'lost valid late select',
        );
      else check(!g.count && !f.anchors.size, 'placed behind wall ' + timing + ' readback');
      await f.session.end();
    }

    // Only the local ray reports hits while the matched screen input is held.
    await start(1);
    for (const mode of ['cancel', 'wall', 'expired', 'floor']) {
      f.hitPoint = left;
      f.noHit = false;
      f.emptyTransient = mode !== 'wall';
      send('pointerdown', 1, 68);
      const finish = f.selectStart(left);
      check(g.touch?.native, 'matched held input');
      f.emptyTransient = true;
      if (mode === 'wall') {
        // Halfway to the floor pose sampled at selectstart.
        f.hitPoint = left.map((v, i) => (v + g.eye[i]) / 2);
        f.wall = true;
      }
      await Promise.resolve();
      const before = f.hitReads;
      await f.step(2);
      // A later background hit cannot clear the nearer wall.
      f.wall = false;
      f.hitPoint = left;
      await f.step();
      check(f.hitReads === before + 3, 'local hit sampling during ' + mode);
      f.noHit = true;
      if (mode === 'expired') await f.step(3, 75);
      send('pointerup', 1, 68);
      await f.step();
      check(!g.count && g.pending && !f.anchors.size, 'placed before select');
      finish(mode === 'cancel');
      await f.step(mode === 'expired' ? 8 : 2);
      check(!g.pending && !g.touch, 'unfinished held ' + mode);
      if (mode === 'floor')
        check(g.count === 1 && Math.abs(item(0)[0] - left[0]) < 0.001, 'lost held floor');
      else check(!g.count && !f.anchors.size, 'unexpected held placement ' + mode);
    }
    await f.session.end();

    Object.assign(f, { ungranted: false, emptyTransient: false, noHit: false });
    // The sole support observation is at pointerdown. Selecting at 150 ms
    // must not restart its 200 ms lifetime while waiting for sensor clearance.
    for (const route of ['transient', 'both']) {
      f.transientOnly = route === 'transient';
      await start(1);
      check(g.xr.depthMode === 'enabled', 'depth before held select');
      for (const age of [330, 210, 180]) {
        const attempts = f.rebuilds;
        f.session.depthActive = false;
        f.hitPoint = left;
        send('pointerdown', 1, 68);
        const finish = f.selectStart(left);
        check(g.touch?.native?.hits.length, 'missing initial hit via ' + route);
        f.noHit = true;
        await f.step(1, 150);
        send('pointerup', 1, 68);
        finish();
        await Promise.resolve();
        await f.step(1, 15);
        check(g.pending?.needsClearance && !g.count, 'missing held pose via ' + route);
        f.session.depthActive = true;
        await f.step(1, age - 165);
        await f.step();
        check(!g.pending && !g.touch, 'unfinished held select via ' + route);
        if (age > 200)
          check(
            !g.count && !f.anchors.size && f.rebuilds === attempts,
            'expired ' + age + ' ms hit via ' + route,
          );
        else
          check(
            g.count === 1 &&
              f.anchors.size === 1 &&
              f.rebuilds === attempts + 1 &&
              Math.abs(item(0)[0] - left[0]) < 0.001,
            'lost fresh hit via ' + route,
          );
        f.noHit = false;
      }
      await f.session.end();
    }

    for (const native of [true, false]) {
      f.transientOnly = native;
      await start(1);
      check(g.xr.depthMode === 'enabled', 'depth before tap');
      for (const outcome of ['expired', 'blocked', 'clear']) {
        root.addEventListener('pointerup', () => (f.session.depthActive = false), { once: true });
        // Keep the remembered obstruction away from the subsequent clear tap.
        await surface(outcome === 'blocked' ? right : left, native);
        check(g.pending?.p && !g.count && !f.anchors.size, 'first frame depth gap');
        if (outcome === 'expired') await f.step(3, 100);
        f.session.depthActive = true;
        f.blocked = outcome === 'blocked';
        await f.step();
        check(!g.pending && !g.touch, 'unfinished depth recovery ' + outcome);
        f.blocked = false;
        await f.step();
        if (outcome === 'clear')
          check(g.count === 1 && Math.abs(item(0)[0] - left[0]) < 0.001, 'lost tap after gap');
        else check(!g.count && !f.anchors.size, 'placed after ' + outcome);
      }
      await f.session.end();
    }

    // A single local hit precedes release. Only depth returns afterwards.
    f.noTransient = true;
    await start(1);
    check(g.xr.depthMode === 'enabled', 'depth before held tap');
    for (const outcome of ['cancelled', 'expired', 'blocked', 'clear']) {
      const attempts = f.rebuilds;
      const blocked = outcome === 'blocked';
      const x = blocked ? 290 : 68;
      f.hitPoint = blocked ? right : left;
      f.noHit = false;
      f.session.depthActive = false;
      send('pointerdown', 1, x);
      await Promise.resolve();
      await f.step();
      check(g.aim && !g.target && !g.pending, 'missing unconfirmed floor ' + outcome);
      f.noHit = true;
      send(outcome === 'cancelled' ? 'pointercancel' : 'pointerup', 1, x);
      await Promise.resolve();
      check(!g.count && f.rebuilds === attempts, 'placed before depth recovery');
      if (outcome === 'expired') await f.step(3, 100);
      f.blocked = blocked;
      f.session.depthActive = true;
      await f.step(2);
      check(!g.pending && !g.touch, 'unfinished held depth recovery ' + outcome);
      if (outcome === 'clear')
        check(
          g.count === 1 &&
            f.rebuilds === attempts + 1 &&
            f.anchors.size === 1 &&
            Math.abs(item(0)[0] - left[0]) < 0.001,
          'lost held floor after depth gap',
        );
      else
        check(!g.count && !f.anchors.size && f.rebuilds === attempts, 'placed after held ' + outcome);
      f.blocked = false;
      await f.step();
    }
    await f.session.end();

    Object.assign(f, {
      noTransient: true,
      transientOnly: false,
      ungranted: true,
      noHit: false,
      offset: 0,
      focus: [0, 0.74, 0],
      depth: 'floor',
      distance: 1.6,
      viewShift: -0.06,
    });
    await rotatePhone();
    await settle();
    await start(1);
    const request = f.session.requestHitTestSource.bind(f.session);
    let resolve;
    f.session.requestHitTestSource = (options) =>
      new Promise((done) => {
        resolve = () => done(request(options));
      });
    await tap(0.78, 0.6);
    await f.step(8);
    resolve();
    await f.step(2);
    check(!g.count && !g.pending && f.sources === f.cancels, 'late source leaked');
    f.session.requestHitTestSource = request;
    f.wall = true;
    await surface([0.45, 0.74, 0.2]);
    await f.step(9);
    check(!g.count && !g.pending, 'wall');
    f.wall = false;
    f.noHit = true;
    await surface([0.45, 0.74, 0.2]);
    f.noHit = false;
    await f.step();
    check(g.count === 1 && Math.abs(item(0)[2] - 0.2) < 0.001, 'late local hit');
    trace.push({ table: item(0) });
    check(Math.abs(item(0)[1] - 0.74) < 0.001, 'table height');
    await beginHunt();
    await tap(0.82, 0.5);
    check(g.w.status(5) === 1, 'no depth direct collection');
    await f.session.end();
    check(f.sources === f.cancels, 'leaked sources');
    return trace;
  });
}
