// Fake only WebXR. Drive production DOM, WASM, WGSL, projection array slices
// and asynchronous attachment readbacks on Playwright's WebGPU device.
export function installXR() {
  const f = (window.fixture = {
    calls: 0,
    depthReads: 0,
    rebuilds: 0,
    ends: 0,
    deletes: 0,
    cancels: 0,
    anchors: new Set(),
    now: 0,
    focus: [0, 0, 0],
    origin: [0, 0, 0, 0],
    depth: 'floor',
  });
  const gpu = navigator.gpu,
    request = gpu.requestAdapter.bind(gpu);
  Object.defineProperty(gpu, 'requestAdapter', {
    value: (options) => {
      f.compatible = options?.xrCompatible;
      return request();
    },
  });
  const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const local = ([x, y, z]) => {
    const [a, b, c, r] = f.origin;
    return [a + x * Math.cos(r) + z * Math.sin(r), b + y, c - x * Math.sin(r) + z * Math.cos(r)];
  };
  function transform(p, yaw = f.origin[3], el = 0, flipped = false) {
    const [x, y, z] = p,
      c = Math.cos(yaw),
      s = Math.sin(yaw),
      g = Math.cos(el),
      h = Math.sin(el);
    const m = [c, 0, -s, 0, -s * h, g, -c * h, 0, s * g, h, c * g, 0, x, y, z, 1];
    // A half turn around the optical axis reverses right and up only.
    if (flipped) for (let i = 0; i < 8; i++) m[i] = -m[i];
    const inv = identity();
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) inv[i * 4 + j] = m[j * 4 + i];
      inv[12 + i] = -(x * m[4 * i] + y * m[4 * i + 1] + z * m[4 * i + 2]);
    }
    return { position: { x, y, z }, matrix: m, inverse: { matrix: inv } };
  }
  class Session extends EventTarget {
    visibilityState = 'visible';
    environmentBlendMode = 'alpha-blend';
    domOverlayState = { type: 'screen' };
    depthUsage = f.gpu ? 'gpu-optimized' : 'cpu-optimized';
    depthDataFormat = f.format || 'float32';
    requestReferenceSpace(name) {
      const v = new EventTarget();
      if (name === 'local') f.space = v;
      return v;
    }
    requestHitTestSource() {
      return {
        cancel() {
          f.cancels++;
        },
      };
    }
    updateRenderState({ layers }) {
      f.layer = layers[0];
    }
    requestAnimationFrame(cb) {
      f.cb = cb;
    }
    async end() {
      f.ends++;
      this.dispatchEvent(new Event('end'));
      f.cb = null;
      f.color?.destroy();
      f.z?.destroy();
      f.texture?.destroy();
      f.texture = null;
    }
  }
  Object.defineProperty(navigator, 'xr', {
    value: {
      isSessionSupported: async (m) => m === 'immersive-ar',
      async requestSession(mode, options) {
        f.calls++;
        f.mode = mode;
        f.options = options;
        if (f.deny) throw new DOMException('denied', 'NotAllowedError');
        const s = (f.session = new Session());
        s.enabledFeatures = options.requiredFeatures.filter((x) => !f.missing || x !== 'hit-test');
        if (!f.ungranted) s.enabledFeatures.push('depth-sensing');
        if (f.unsupported) s.depthUsage = undefined;
        if (!f.noAnchors) s.enabledFeatures.push('anchors');
        return s;
      },
    },
  });
  const descriptor = () => ({ dimension: '2d', baseArrayLayer: 1, arrayLayerCount: 1 });
  window.XRGPUBinding = class {
    constructor(s, d) {
      if (s !== f.session) throw Error('Wrong session');
      f.device = d;
    }
    getPreferredColorFormat() {
      return 'rgba8unorm';
    }
    createProjectionLayer({ colorFormat, depthStencilFormat }) {
      const texture = (format) =>
        f.device.createTexture({
          size: [320, 256, 2],
          format,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });
      f.color = texture(colorFormat);
      f.z = texture(depthStencilFormat);
      return {};
    }
    getViewSubImage(layer) {
      if (layer !== f.layer || !layer.blendTextureSourceAlpha) throw Error('Invalid layer');
      return {
        viewport: { x: 24, y: 20, width: 256, height: 208 },
        colorTexture: f.color,
        depthStencilTexture: f.z,
        getViewDescriptor: descriptor,
      };
    }
    getDepthInformation() {
      f.depthReads++;
      return f.sensor;
    }
  };
  Object.defineProperty(window, 'XRRigidTransform', {
    value: class {
      constructor(position, orientation) {
        Object.assign(this, { position, orientation });
      }
    },
  });
  const frame = {
    async createAnchor({ position, orientation }, space) {
      f.rebuilds++;
      if (space !== f.space || f.noAnchors || f.rejectAnchors) throw Error('Cannot rebuild');
      if (f.anchorDelay) await f.anchorDelay;
      const a = {
        anchorSpace: {
          fixed: transform(
            [position.x, position.y, position.z],
            2 * Math.atan2(orientation.y, orientation.w),
          ),
        },
        delete() {
          if (f.anchors.delete(a)) f.deletes++;
        },
      };
      f.anchors.add(a);
      return a;
    },
    getViewerPose(space) {
      if (space !== f.space) throw Error('Space changed');
      return f.nullPose
        ? null
        : { views: [f.view], transform: f.view.transform, emulatedPosition: f.emulated };
    },
    getPose(a) {
      if (f.lostAnchor) return null;
      if (a.fixed) return { transform: a.fixed };
      return { transform: transform(local([a[0] + (f.drift ?? 0), a[1], a[2]])) };
    },
    get trackedAnchors() {
      return f.anchors;
    },
    getDepthInformation() {
      f.depthReads++;
      return f.sensor;
    },
    getHitTestResults() {
      if (f.noHit) return [];
      return [
        {
          getPose: () => ({
            transform: transform(local(f.focus), f.origin[3] + (f.hitYaw ?? 0), f.wall ? 1.57 : 0),
          }),
          createAnchor: async () => {
            if (f.noAnchors || f.rejectAnchors) throw Error('Cannot attach');
            const anchorSpace = f.focus.slice();
            if (f.anchorDelay) await f.anchorDelay;
            const a = {
              anchorSpace,
              delete() {
                if (f.anchors.delete(a)) f.deletes++;
              },
            };
            f.anchors.add(a);
            return a;
          },
        },
      ];
    },
  };
  f.reset = (origin, known) => {
    const [x, y, z, a] = origin;
    const d = transform([x, y, z], a).inverse.matrix;
    f.origin = origin;
    f.space.dispatchEvent(
      Object.assign(new Event('reset'), { transform: known ? { matrix: d } : null }),
    );
  };
  f.visibility = (visible) => {
    f.session.visibilityState = visible ? 'visible' : 'hidden';
    f.session.dispatchEvent(new Event('visibilitychange'));
  };
  f.step = async (n = 1, interval = 30) => {
    for (let i = 0; i < n; i++) {
      f.now += interval;
      const [x, y, z] = f.focus;
      const floor = f.depth === 'floor';
      const el = floor ? (f.elevation ?? 0.83) : 0;
      const distance = f.distance || 0.85;
      const eye = local([
        x,
        y + (floor ? distance * Math.sin(el) : 0.075),
        z + distance * Math.cos(el),
      ]);
      const projectionMatrix = [1.625, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1.001, -1, 0, 0, -0.035, 0];
      projectionMatrix[8] = f.viewShift ?? 0;
      f.view = {
        transform: transform(eye, f.origin[3] + (f.turn ?? 0), el, f.flipped),
        projectionMatrix,
      };
      const width = 128,
        height = 104;
      const integer = f.session.depthDataFormat !== 'float32';
      const data = integer ? new Uint16Array(width * height) : new Float32Array(width * height);
      for (let j = 0; j < height; j++)
        for (let k = 0; k < width; k++) {
          let d = floor
            ? (distance * Math.sin(el)) / (Math.sin(el) + Math.cos(el) * ((j + 0.5) / height - 0.5))
            : 3.2;
          if (f.blocked || f.depth === 'near' || (f.depth === 'partial' && k < (f.edge ?? 64)))
            d = 0.42;
          if ((f.depth === 'hole' && Math.abs(k - 64) < 7) || f.depth === 'invalid') d = 0;
          if (f.depth === 'stripes' && k % 60 === 0) d = 0;
          if (f.centerDepth != null && k >= 46 && k < 82 && j >= 38 && j < 66)
            d = f.centerDepth;
          if (f.patch != null && k >= f.patch && k < f.patch + 8 && j >= 48 && j < 56) d = 0;
          data[j * width + k] = integer ? Math.round(d * 1000) : d;
        }
      const alignment = identity();
      alignment[12] = f.shift || 0;
      f.sensor =
        f.depth === 'missing'
          ? null
          : {
              width,
              height,
              rawValueToMeters: integer ? 0.001 : 1,
              normDepthBufferFromNormView: { matrix: alignment },
              projectionMatrix: projectionMatrix.with(8, f.sensorShift ?? projectionMatrix[8]),
              transform: f.view.transform,
              timestamp: f.now - (f.age || 0),
            };
      if (f.sensor) {
        if (f.offset || f.behind)
          f.sensor.transform = transform(
            local([x + (f.offset || 0), y + 0.075, z + distance + (f.behind || 0)]),
          );
        if (f.session.depthUsage === 'gpu-optimized') {
          f.texture ??= f.device.createTexture({
            size: [width, height, 2],
            format: integer ? 'r16uint' : 'r32float',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
          f.device.queue.writeTexture(
            { texture: f.texture, origin: [0, 0, 1] },
            data,
            { bytesPerRow: data.byteLength / height },
            [width, height],
          );
          Object.assign(f.sensor, { texture: f.texture, getViewDescriptor: descriptor });
        } else f.sensor.data = data.buffer;
      }
      // Some compositors retain the previous image when there is no new view.
      if (!f.retainProjection) {
        const enc = f.device.createCommandEncoder();
        enc
          .beginRenderPass({
            colorAttachments: [
              { view: f.color.createView(descriptor()), loadOp: 'clear', storeOp: 'store' },
            ],
          })
          .end();
        f.device.queue.submit([enc.finish()]);
      }
      await f.cb(f.now, frame);
    }
  };
  f.read = async () => {
    const d = f.device,
      b = d.createBuffer({
        size: 320 * 256 * 4,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
    const enc = d.createCommandEncoder();
    enc.copyTextureToBuffer(
      { texture: f.color, origin: [0, 0, 1] },
      { buffer: b, bytesPerRow: 1280 },
      [320, 256],
    );
    d.queue.submit([enc.finish()]);
    await b.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(b.getMappedRange());
    let left = 0,
      right = 0,
      sum = 0;
    for (let j = 0; j < 256; j++)
      for (let i = 0; i < 320; i++) {
        const start = (j * 320 + i) * 4;
        if (bytes[start + 3]) {
          if (i < 152) left++;
          else right++;
          sum += bytes[start];
        }
      }
    b.unmap();
    b.destroy();
    return { left, right, sum };
  };
}

export async function exerciseXR(page) {
  return page.evaluate(async () => {
    const f = fixture,
      g = (await import('./main.js')).app,
      w = g.w;
    const check = (ok, message) => {
      if (!ok)
        throw Error(message + ' at ' + f.now + ' / ' + g.phase + ' / ' + document.body.innerText);
    };
    const click = async (id = 'action') => {
      const el = document.getElementById(id);
      check(el.offsetWidth >= 44 && el.offsetHeight >= 44 && !el.disabled, id + ' unavailable');
      el.click();
      await Promise.resolve();
    };
    const dark = async () => {
      const { left, right } = await f.read();
      check(!left && !right, 'leaked pixels ' + left + '/' + right);
    };
    const step = f.step;
    // Hold delivery of the real GPU results without delaying XR submissions.
    function holdReads() {
      const draw = g.renderer.draw;
      const reads = [];
      g.renderer.draw = (args) => {
        const result = draw.call(g.renderer, args);
        return new Promise((resolve) => reads.push(() => resolve(result)));
      };
      return {
        reads,
        restore() {
          g.renderer.draw = draw;
        },
      };
    }
    async function delayedTap(label, expected, beforeFrame = () => {}) {
      const { reads, restore } = holdReads();
      let previous = step();
      await click();
      // Keep one read outstanding for longer than the 250 ms stall limit.
      for (let i = 0; i < 12; i++) {
        beforeFrame(i);
        const next = step();
        reads[i]();
        await previous;
        // Successful anchored placement starts its own pose stability window.
        const settling = g.phase === 'hide' && g.xr.useAnchors && !g.pending && expected();
        check(g.ready || settling, label + ' stalled');
        previous = next;
      }
      check(g.ready && !g.pending && expected(), label + ' failed during continuous reads');
      restore();
      reads.at(-1)();
      await previous;
    }
    f.deny = true;
    await click('ar');
    await new Promise(requestAnimationFrame);
    check(g.error.includes('denied'), 'permission denial');
    f.deny = false;
    f.missing = true;
    await click('ar');
    await new Promise(requestAnimationFrame);
    check(g.error.includes('hit tests') && !g.xr.session, 'missing hit tests');
    const begin = async () => {
      await click('ar');
      await new Promise(requestAnimationFrame);
      check(
        f.compatible &&
          f.mode === 'immersive-ar' &&
          f.options.requiredFeatures.join() === 'webgpu,hit-test,dom-overlay' &&
          f.options.optionalFeatures.includes('depth-sensing'),
        'XR contract',
      );
      check(g.mode === 'ar', 'start');
    };
    f.missing = false;
    await begin();
    const session = f.session,
      space = f.space;
    async function overlay(phase) {
      check(g.phase === phase && g.ready, 'overlay ' + phase);
      await window.checkOverlay();
      check(g.xr.session === session && g.phase === phase, 'progress tap ended ' + phase);
    }
    const points = [
      [0, 0, 0],
      [1.8, 0, 0],
      [0.65, 0, 1],
    ];
    async function rejectStaleHit() {
      const start = f.focus;
      const marks = w.status(3),
        chests = g.count,
        anchors = f.anchors.size;
      for (const failure of ['patch', 'missing', 'moved']) {
        await click();
        const { reads, restore } = holdReads();
        const first = step();
        const second = step();
        reads[0]();
        await first;
        check(g.pending?.p && g.frames[0].batchSize === 2, 'waiting for surface confirmation');
        f.patch = failure === 'patch' ? 60 : undefined;
        f.noHit = failure === 'missing';
        if (failure === 'moved') f.focus = [start[0] + 0.06, start[1], start[2]];
        const third = step();
        restore();
        reads[2]();
        await third;
        check(g.frames[2].supported === (failure === 'moved'), 'surface fixture ' + failure);
        reads[1]();
        await second;
        check(g.ready && !g.pending && !g.target, 'stale surface accepted ' + failure);
        f.focus = start;
        f.patch = undefined;
        f.noHit = false;
        await step(2);
        check(
          g.target && w.status(3) === marks && g.count === chests && f.anchors.size === anchors,
          'changed marks, chests or anchors without a fresh tap ' + failure,
        );
      }
    }
    async function confirm(p, delayed = false) {
      f.focus = p;
      await step(9);
      if (delayed) {
        if (g.xr.depthMode === 'enabled') await rejectStaleHit();
        if (g.surveying) await delayedTap('mark A', () => w.status(3) === 1);
        else await delayedTap('place', () => g.count === 1);
        return;
      }
      await click();
      await step();
    }
    async function survey(ps = points, delayed = false) {
      f.depth = 'floor';
      for (const [i, p] of ps.entries()) await confirm(p, delayed && i === 0);
    }
    f.wall = true;
    await step(9);
    check(!g.target, 'vertical hit');
    await overlay('survey');
    f.wall = false;
    await survey(points, true);
    check(g.phase === 'hide', 'survey');
    // This crop covers the aim, picking aperture and landmark but clips the chest.
    // After negotiation, even a prolonged crop must never bypass occlusion.
    const croppedPlacement = { shift: 0.47, elevation: 1.4, distance: 1.6, depth: 'floor' };
    f.focus = points[0];
    Object.assign(f, croppedPlacement);
    await step(115);
    await dark();
    check(
      g.xr.depthMode === 'enabled' && g.ready && !g.target && document.getElementById('action').disabled,
      'clipped placement after depth negotiation',
    );
    f.shift = 0;
    await step(9);
    check(g.target && (await f.read()).sum > 0, 'restored placement coverage');
    // At this grazing angle the nearest depth in the 3×3 filter is
    // foreground relative to the hit. No reticle survives clipping.
    for (const blocked of [false, true]) {
      f.blocked = blocked;
      f.elevation = blocked ? 0.83 : 0.5;
      f.distance = blocked ? 0.85 : 2.2;
      await step(9);
      await dark();
      check(
        g.ready && !g.target && document.getElementById('action').disabled,
        blocked ? 'foreground blocker' : 'hidden grazing reticle',
      );
      g.action();
      await step();
      check(!g.count && !f.anchors.size, 'invisible placement');
    }
    f.blocked = false;
    f.elevation = f.distance = undefined;
    await step(9);
    const reticle = await f.read();
    check(g.target && reticle.left > 0 && reticle.right > 0, 'visible placement reticle');
    await confirm(points[0], true);
    await confirm([0.8, 0, 0]);
    check(g.count === 2 && f.anchors.size === 2, 'two anchors');
    await step(8);
    await overlay('hide');
    const root = f.options.domOverlay.root;
    function covered() {
      const style = getComputedStyle(root);
      const rect = root.getBoundingClientRect();
      return (
        style.backgroundColor.startsWith('rgb(') &&
        style.opacity === '1' &&
        style.visibility === 'visible' &&
        rect.left <= 0 &&
        rect.top <= 0 &&
        rect.right >= innerWidth &&
        rect.bottom >= innerHeight
      );
    }
    async function retainedLoss(reset) {
      const time = w.status(6);
      const found = w.status(5);
      const id = g.id;
      const chest = await f.read();
      check(id && chest.sum > 0 && !covered(), 'visible chest before tracking loss');
      f.retainProjection = true;
      if (reset) {
        f.reset(reset, false);
        check(g.manual && covered(), 'unknown reset exposed the previous projection');
      }
      f.nullPose = true;
      for (let i = 0; i < 3; i++) {
        await step();
        check((await f.read()).sum === chest.sum, 'fixture lost retained chest');
        check(!g.ready && !g.id && covered() && w.status(6) === time, 'exposed during pose loss');
      }
      g.action();
      check(!g.pending && w.status(5) === found, 'collection during pose loss');
      f.nullPose = false;
      const held = holdReads();
      const blank = step();
      held.restore();
      check(covered(), 'cover lifted before replacement readback');
      held.reads[0]();
      await blank;
      // The fifth stable frame completes the window but was drawn while paused.
      for (let i = 1; i <= 5; i++) {
        if (i > 1) await step();
        await dark();
        check(!g.id && w.status(6) === time && (i === 5 || !g.ready), 'early pose recovery');
      }
      for (let i = 0; i < 4; i++) {
        await step();
        if (reset) await dark();
      }
      f.retainProjection = false;
      check(g.ready && !covered(), 'safe view still covered');
      if (reset) check(g.manual && !g.id && w.status(6) === time, 'play during alignment');
      else check(g.id === id && w.status(6) > time, 'resume after pose loss');
    }
    f.retainProjection = true;
    const hideReads = holdReads();
    const lastHide = step();
    const hiding = await f.read();
    check(hiding.sum > 0 && !covered(), 'visible chest before handoff');
    await click();
    check(g.phase === 'pass' && covered(), 'immediate handoff cover');
    hideReads.restore();
    hideReads.reads[0]();
    await lastHide;
    check(covered(), 'late hiding readback removed cover');
    f.nullPose = true;
    for (let i = 0; i < 3; i++) {
      await step();
      check((await f.read()).sum === hiding.sum, 'fixture lost retained hiding image');
      check(!g.ready && covered(), 'retained hiding image exposed during handoff');
    }
    f.nullPose = false;
    await step(4);
    await dark();
    check(!g.ready, 'handoff resumed before tracking settled');
    await step(3);
    await dark();
    f.retainProjection = false;
    check(!g.objects().length && document.getElementById('edits').hidden, 'handoff');
    f.focus = points[2];
    await step(8);
    await click();
    check(
      session === g.xr.session && space === g.xr.space && g.phase === 'seek',
      'session continuity',
    );
    f.focus = points[0];
    f.depth = 'far';
    await step(9);
    const full = await f.read();
    check(getComputedStyle(root).backgroundColor === 'rgba(0, 0, 0, 0)', 'seek view covered');
    check(full.left > 300 && full.right > 300 && g.id === 1, 'visible geometry');
    await overlay('seek');
    // Alternate a local 36×28 sensor patch at 30 ms intervals. The rest of
    // the view remains healthy, so a global pause cannot mask a false reveal.
    for (const blocker of [0, 0.42]) {
      for (let i = 0; i < 10; i++) {
        f.centerDepth = i % 2 ? 3.2 : blocker;
        await step();
        await dark();
        check(g.ready && !g.id && !w.status(5), 'unstable local depth ' + blocker);
      }
      f.centerDepth = undefined;
      await step();
      const restored = await f.read();
      check(restored.left === full.left && restored.right === full.right, 'second clear sample');
      await step();
      check(g.id === 1, 'selection after sustained clear depth');
    }
    // Submit another XR callback before either real GPU readback is delivered.
    // Release in both orders, including the stale, visible pick arriving first.
    async function overlap(depth, reverse) {
      const time = w.status(6);
      await click();
      const { reads, restore } = holdReads();
      const first = step();
      f.depth = depth;
      const second = step();
      restore();
      if (depth !== 'far') await dark();
      const frames = [first, second];
      for (const [i, index] of (reverse ? [1, 0] : [0, 1]).entries()) {
        reads[index]();
        await frames[index];
        if (i === 1 && depth === 'far') {
          check(g.phase === 'open' && w.status(5) === 1 && w.status(6) === time + 60, 'valid pick');
          return;
        }
        check(g.phase === 'seek' && !w.status(5) && w.status(6) === time, 'stale pick ' + depth);
      }
      check(!g.pending && !g.id && g.ready === (depth === 'near'), 'overlap ' + depth);
      f.depth = 'far';
      await step(8);
      check(g.ready && g.id === 1, 'fresh pick after ' + depth);
    }
    for (const depth of ['invalid', 'near']) {
      await overlap(depth, false);
      await overlap(depth, true);
    }
    // The first read closes the tap window at two frames. A newer completed
    // read can still disprove visibility before the second one arrives.
    for (const depth of ['near', 'hole']) {
      await click();
      const { reads, restore } = holdReads();
      const first = step();
      const second = step();
      reads[0]();
      await first;
      check(g.pending?.id === 1, 'waiting for second read');
      f.depth = depth;
      const third = step();
      restore();
      reads[2]();
      await third;
      reads[1]();
      await second;
      check(
        g.ready && g.phase === 'seek' && !g.pending && !g.id && !w.status(5),
        'newer obstruction before commit ' + depth,
      );
      f.depth = 'far';
      await step(2);
      check(!g.id && (await f.read()).sum > 0, 'first visible sample after ' + depth);
      await step();
      check(g.id === 1, 'fresh selection after ' + depth);
    }
    await delayedTap(
      'intervening blocker',
      () => g.phase === 'seek' && !w.status(5) && g.id === 1,
      (i) => {
        f.depth = i === 1 ? 'near' : 'far';
      },
    );
    for (const reverse of [false, true]) {
      const time = w.status(6);
      const { reads, restore } = holdReads();
      f.depth = 'invalid';
      const invalid = step();
      await dark();
      f.depth = 'far';
      const valid = step();
      await dark();
      restore();
      for (const i of reverse ? [1, 0] : [0, 1]) {
        reads[i]();
        await [invalid, valid][i];
      }
      for (let i = 0; i < 4; i++) {
        await step();
        await dark();
        check(!g.ready && !g.id && w.status(6) === time, 'early depth recovery');
      }
      await step(3);
      check(g.ready && g.id === 1 && (await f.read()).sum > 0, 'settled depth');
    }
    f.depth = 'near';
    await click();
    await step(2);
    await dark();
    check(!w.status(5) && !g.id, 'through wall tap');
    f.depth = 'partial';
    await step(2);
    const partial = await f.read();
    check(!partial.left && partial.right > 200 && !g.id, 'partial edge ' + JSON.stringify(partial));
    for (const depth of ['far', 'partial', 'far', 'partial']) {
      f.depth = depth;
      await step();
      const edge = await f.read();
      check(!edge.left && edge.right === partial.right && !g.id, 'unstable silhouette ' + depth);
    }
    f.offset = 0.16;
    await step(2);
    const reprojection = await f.read();
    check(reprojection.right < partial.right * 0.3 && !g.id, 'depth camera reprojection');
    // Same physical edge at 0.42 m, focal length 104 px. Moving the sensor
    // right by this baseline shifts the edge 40 pixels in the sensor image.
    for (const edge of [80, 40]) {
      f.offset = ((80 - edge) * 0.42) / 104;
      f.depth = 'far';
      await step(3);
      check(g.id === 1, 'clear displaced view');
      await click();
      f.edge = edge;
      f.depth = 'partial';
      await step(3);
      await dark();
      check(!g.id && !w.status(5) && g.phase === 'seek', 'displaced blocker ' + edge);
    }
    // Background texels project behind the missing piece of the foreground.
    // Neither a pending tap nor a fresh one may collect through that hole.
    f.depth = 'far';
    await step(3);
    check(g.id === 1, 'displaced view before invalid patch');
    await click();
    f.depth = 'partial';
    f.patch = 20;
    for (let i = 0; i < 3; i++) {
      await step();
      await dark();
      g.action();
      check(!g.id && !g.pending && !w.status(5) && g.phase === 'seek', 'invalid foreground');
    }
    f.depth = 'far';
    await step(2);
    const uncertain = await f.read();
    check(uncertain.sum > 0 && !g.id, 'preserve visibility outside the invalid patch');
    f.patch = undefined;
    f.depth = 'partial';
    await step();
    await dark();
    f.depth = 'far';
    await step(3);
    check(g.id === 1 && (await f.read()).sum > 0, 'fresh displaced depth');
    f.depth = 'partial';
    f.edge = 24;
    await step(2);
    const displacedPartial = await f.read();
    check(
      !displacedPartial.left && displacedPartial.right > 200 && !g.id,
      'displaced partial silhouette',
    );
    f.edge = 64;
    f.offset = 0;
    f.shift = -0.17;
    await step(2);
    await dark();
    f.shift = 0;
    f.depth = 'hole';
    await step(2);
    check(!g.id, 'unknown center');
    f.depth = 'far';
    f.distance = 2.1;
    await step(9);
    check(!g.id, 'reach');
    f.distance = 0.85;
    await step(9);
    check(g.id === 1, 'first selection');
    await overlap('far', true);
    check(g.phase === 'open' && w.status(5) === 1, 'first collect');
    f.depth = 'near';
    await step(31);
    await dark();
    f.depth = 'far';
    await step(35);
    check(g.phase === 'seek' && !g.id, 'collected once');
    f.focus = [0.8, 0, 0];
    await step(9);
    async function interrupt(key, value, restore = false) {
      const time = w.status(6);
      f[key] = value;
      await step(key === 'lostAnchor' ? 180 : 2);
      await dark();
      check(!g.ready && !g.objects().length && !g.id && !g.pending, 'pause ' + key);
      g.action();
      check(w.status(5) === 1, 'paused collection');
      f[key] = restore;
      await step(4);
      await dark();
      check(w.status(6) === time && !g.ready, 'paused time ' + key);
      await step(4);
      check(g.ready && g.id === 2 && w.status(6) > time, 'resume ' + key);
    }
    await retainedLoss();
    for (const key of ['emulated', 'lostAnchor']) await interrupt(key, true);
    async function rollAndCadence() {
      const time = w.status(6),
        found = w.status(5),
        id = g.id;
      const paused = async (label) => {
        await dark();
        check(
          !g.ready && !g.id && !g.pending && w.status(6) === time && w.status(5) === found,
          label,
        );
      };
      await click();
      check(g.pending?.id === id, 'pending collection before roll');
      f.flipped = true;
      await step();
      await paused('abrupt roll');
      f.flipped = false;
      await step();
      await paused('return from roll');
      await step(4, 50);
      await paused('only four observations');
      await step(3);
      check(g.ready && g.id === id && w.status(5) === found, 'settled after roll');

      f.nullPose = true;
      await step();
      f.nullPose = false;
      const before = w.status(6);
      await step(1, 200);
      for (let i = 1; i <= 10; i++) {
        await step(1, 11);
        await dark();
        check(!g.ready && !g.id && w.status(6) === before, 'early recovery at ' + i * 11);
      }
      await step(1, 10);
      check(g.ready && w.status(6) === before, '120 ms of observed stability');
      await step(2);
      check(g.id === id && w.status(6) > before, 'fresh pick after variable cadence');
    }
    await rollAndCadence();
    async function viewerJitter() {
      const time = w.status(6),
        found = w.status(5),
        id = g.id;
      f.nullPose = true;
      await step();
      f.nullPose = false;
      async function paused(reason) {
        await step();
        await dark();
        g.action();
        check(
          !g.ready &&
            !g.id &&
            !g.pending &&
            !g.objects().length &&
            w.status(6) === time &&
            w.status(5) === found,
          reason,
        );
      }
      for (let i = 0; i < 12; i++) {
        f.distance = i % 2 ? 0.97 : 0.73;
        await paused('oscillating viewer');
      }
      f.distance = 0.85;
      // Three degrees per step is small, but the full window never settles.
      for (let i = 1; i <= 8; i++) {
        f.turn = (i * Math.PI) / 60;
        await paused('turning viewer');
      }
      f.turn = 0;
      await step(4);
      await dark();
      check(!g.ready && w.status(6) === time, 'premature viewer recovery');
      await step(4);
      check(g.ready && g.id === id && w.status(6) > time, 'settled viewer');
    }
    await viewerJitter();
    for (const value of ['missing', 'invalid']) await interrupt('depth', value, 'far');
    // Raw probes miss both the unbounded hole and the three narrow columns
    // whose finite uncertainty footprints together cover the entire viewer.
    for (const depth of ['veto', 'stripes']) {
      const frozen = w.status(6);
      await click();
      f.depth = depth;
      f.behind = depth === 'veto' ? 0.1 : 0;
      f.patch = depth === 'veto' ? 5 : undefined;
      f.offset = depth === 'stripes' ? 0.05 : 0;
      await step(12);
      await dark();
      check(
        g.xr.depthMode === 'enabled' &&
          !g.ready &&
          !g.pending &&
          !g.id &&
          w.status(5) === 1 &&
          w.status(6) === frozen,
        'unusable projection must pause the hunt ' + depth,
      );
      f.depth = 'far';
      f.patch = undefined;
      for (let i = 0; i < 4; i++) {
        await step();
        await dark();
        check(!g.ready && w.status(6) === frozen, 'early recovery after ' + depth);
      }
      await step(4);
      check(g.ready && g.id === 2 && w.status(6) > frozen, 'fresh depth after ' + depth);
      f.behind = f.offset = 0;
    }
    f.depth = 'missing';
    const frozen = w.status(6);
    await step(120);
    await dark();
    check(
      !g.ready && w.status(6) === frozen && g.xr.depthMode === 'enabled',
      'no downgrade during prolonged loss',
    );
    f.depth = 'far';
    await step(8);
    await interrupt('age', 250, 0);
    await interrupt('drift', 0.12, 0);
    const beforeJitter = w.status(6);
    f.lostAnchor = true;
    await step(2);
    f.lostAnchor = false;
    for (let i = 0; i < 12; i++) {
      f.drift = i % 2 ? -0.054 : 0.054;
      await step();
      await dark();
      g.action();
      check(
        !g.ready &&
          !g.id &&
          !g.pending &&
          !g.objects().length &&
          w.status(6) === beforeJitter &&
          w.status(5) === 1,
        'oscillating anchor',
      );
    }
    f.drift = 0;
    await step(4);
    await dark();
    check(!g.ready && w.status(6) === beforeJitter, 'premature anchor recovery');
    await step(4);
    check(g.ready && g.id === 2 && w.status(6) > beforeJitter, 'settled anchor');
    // An outstanding GPU pick cannot survive even a very short visibility loss.
    await click();
    const pending = step();
    f.visibility(false);
    await pending;
    check(w.status(5) === 1 && !g.pending && covered(), 'stale GPU read');
    f.visibility(true);
    await step(8);
    f.visibility(false);
    await step();
    await dark();
    f.visibility(true);
    await step(8);
    const first = [1, 0.2, -0.5, 0.81];
    f.reset(first, true);
    await step(3);
    await dark();
    await step(6);
    const expected = first[0] + 0.8 * Math.cos(first[3]);
    check(
      g.id === 2 &&
        Math.abs(w.item(1, 0) - expected) < 0.001 &&
        Math.abs(w.item(1, 3) - first[3]) < 0.001,
      'inverse reset without double applying anchors',
    );
    const next = [-1, 0.3, 0.7, -1.2];
    await retainedLoss(next);
    check(g.manual && !g.objects().length && f.anchors.size === 0, 'unknown reset');
    f.depth = 'floor';
    f.focus = points[0];
    await step(9);
    await rejectStaleHit();
    await survey([points[1], points[0], points[2]]);
    check(g.manual && g.notice.includes('fit'), 'wrong order');
    await confirm(points[0]);
    await click('retry');
    check(!w.status(3), 'retry');
    await survey([points[0], points[0], points[0]]);
    check(g.manual, 'degenerate marks');
    await confirm([0.005, 0, 0]);
    await confirm(points[1]);
    f.focus = points[2];
    await step(9);
    const fitTime = w.status(6);
    await click();
    // Freeze the tap batch at two reads, then queue more pre-fit observations
    // as the viewer leaves C. None can contribute to post-fit stability.
    const held = holdReads();
    const firstC = step();
    const secondC = step();
    held.reads[0]();
    await firstC;
    const outstanding = [secondC];
    for (let i = 1; i <= 5; i++) {
      f.focus = [0.65 + 0.03 * i, 0, 1 - 0.2 * i];
      outstanding.push(step());
    }
    held.restore();
    for (const [i, submitted] of outstanding.entries()) {
      held.reads[i + 1]();
      await submitted;
    }
    check(!g.ready && !g.manual && !g.objects().length, 'post-fit stability');
    let resolveAnchor;
    async function concealed(n, reason) {
      for (let i = 0; i < n; i++) {
        await step();
        await dark();
        check(!g.ready && !g.id && w.status(6) === fitTime && w.status(5) === 1, reason);
      }
    }
    f.rejectAnchors = true;
    const attempts = f.rebuilds;
    await concealed(9, 'rejected repair');
    const failed = f.rebuilds;
    check(failed > attempts && failed < attempts + 9, 'bounded repair requests');
    f.rejectAnchors = false;
    f.anchorDelay = new Promise((resolve) => (resolveAnchor = resolve));
    await concealed(20, 'waiting for anchor creation');
    await concealed(7, 'pending repair');
    check(f.rebuilds === failed + 1, 'one outstanding repair');
    f.lostAnchor = true;
    resolveAnchor();
    f.anchorDelay = null;
    await concealed(7, 'waiting for repaired pose');
    check(f.anchors.size === 1, 'repaired remaining anchor');
    f.lostAnchor = false;
    f.depth = 'far';
    await concealed(4, 'repaired pose settling');
    f.depth = 'missing';
    await concealed(1, 'missing depth after repair');
    f.depth = 'far';
    await concealed(4, 'fresh depth settling');
    await step(3);
    const error = Math.hypot(
      w.item(1, 0) - next[0] - 0.8 * Math.cos(next[3]),
      w.item(1, 2) - next[2] + 0.8 * Math.sin(next[3]),
    );
    check(
      error < 0.01 && g.id === 2 && w.status(5) === 1 && f.session === session,
      'manual repair ' + error,
    );
    await session.end();
    check(g.mode === 'home' && g.saved && f.cancels === 1, 'session cleanup');
    f.noAnchors = true;
    f.gpu = true;
    f.format = 'unsigned-short';
    await begin();
    await step(9);
    await dark();
    check(g.manual, 're-entry requires alignment');
    await survey();
    f.depth = 'far';
    f.focus = [0.8, 0, 0];
    await step(9);
    check(g.id === 2 && w.status(5) === 1, 'GPU depth');
    // Repeat the displaced blocker with integer GPU depth, a rotated
    // reference space and an eight-texel crop in the UV transform.
    f.offset = (40 * 0.42) / 104;
    f.shift = -8 / 128;
    f.edge = 32;
    f.depth = 'partial';
    await click();
    await step(2);
    await dark();
    check(!g.id && w.status(5) === 1 && g.phase === 'seek', 'GPU displaced blocker');
    // A single clear frame must respect the preceding viewer-space veto,
    // even though the sensor ray through the chest saw background.
    f.depth = 'far';
    await step();
    await dark();
    f.depth = 'partial';
    f.patch = 12;
    await step(2);
    await dark();
    check(!g.id && w.status(5) === 1, 'GPU invalid foreground with cropped UVs');
    f.patch = undefined;
    f.offset = f.shift = 0;
    f.edge = 64;
    f.depth = 'near';
    await step(2);
    await dark();
    f.depth = 'far';
    await step(3);
    await delayedTap('collect with depth', () => g.phase === 'open' && w.status(5) === 2);
    await step(67);
    check(g.phase === 'done', 'round over');
    await click();
    check(!g.count && g.phase === 'survey', 'replay');
    await survey();
    await confirm(points[0]);
    check(g.count === 1 && !f.anchors.size, 'reference-only play');
    f.reset(next, false);
    await click('restart');
    check(!g.count && !g.manual, 'cancel recovery');
    await f.session.end();
    const withoutDepth = [];
    document.querySelector('#count').value = '1';
    f.origin = [0, 0, 0, 0];
    f.gpu = false;
    f.noAnchors = false;
    await begin();
    await survey();
    async function waitForPose(label, frames) {
      await step(frames);
      await dark();
      g.action();
      check(
        !g.ready &&
          !g.objects().length &&
          !g.pending &&
          !g.id &&
          g.phase === 'hide' &&
          !w.status(5) &&
          !w.status(6),
        label,
      );
    }
    f.anchorDelay = new Promise((resolve) => (resolveAnchor = resolve));
    await confirm(points[0]);
    check(g.count === 1 && !f.anchors.size, 'initial anchor pending');
    await waitForPose('delayed hit anchor', 8);
    f.lostAnchor = true;
    resolveAnchor();
    f.anchorDelay = null;
    await waitForPose('missing initial pose', 8);
    f.lostAnchor = false;
    await waitForPose('initial pose settling', 4);
    await step(2);
    check(g.ready && f.anchors.size === 1, 'initial pose ready');
    await click('remove');
    f.reset(next, false);
    await survey();
    await step(8);
    check(g.ready && !g.count && !f.anchors.size && !g.manual, 'removed chest after fit');
    f.lostAnchor = true;
    await click('undo');
    f.focus = points[0];
    await waitForPose('undo requires repaired pose', 9);
    check(g.count === 1 && f.anchors.size === 1, 'repaired undo anchor');
    f.lostAnchor = false;
    await waitForPose('undo pose settling', 4);
    await step(2);
    check(g.ready && Math.abs(w.item(0, 3) - next[3]) < 0.001, 'restored orientation');
    await click();
    f.focus = points[2];
    await step(8);
    await click();
    f.depth = 'far';
    f.focus = points[0];
    await step(9);
    check(g.id === 1 && (await f.read()).sum > 0, 'restored chest visible');
    await click();
    await step(67);
    check(g.phase === 'done' && w.status(5) === 1, 'restored chest collected');
    await click();
    await survey();
    f.rejectAnchors = true;
    f.hitYaw = 0.6;
    await confirm(points[0]);
    await waitForPose('rejected hit anchor', 10);
    f.rejectAnchors = false;
    f.hitYaw = 0;
    await step(25);
    check(
      g.ready && f.anchors.size === 1 && Math.abs(w.item(0, 3) - next[3]) < 0.001,
      'retry hit anchor without rotating the chest',
    );
    f.rejectAnchors = true;
    await click('repair');
    check(g.manual && covered(), 'manual alignment exposed hiding frame');
    await survey();
    await waitForPose('rejected reconstruction after alignment', 10);
    f.rejectAnchors = false;
    await step(25);
    check(g.ready && !g.manual && f.anchors.size === 1 && g.count === 1, 'retry reconstruction');
    await click('repair');
    await click('restart');
    await survey();
    f.anchorDelay = new Promise((resolve) => (resolveAnchor = resolve));
    await confirm(points[0]);
    await waitForPose('unsettled creation', 99);
    await waitForPose('reference pose settling', 4);
    await step(3);
    check(g.ready && !f.anchors.size && g.objects().length === 1, 'creation timeout');
    const deleted = f.deletes;
    resolveAnchor();
    f.anchorDelay = null;
    await step(2);
    check(g.ready && !f.anchors.size && f.deletes === deleted + 1, 'discard late anchor');
    await f.session.end();
    f.origin = [0, 0, 0, 0];
    // The viewer's forward ray lands at column 56. With the opposite sensor
    // shift, placement and center picking land at sensor columns 72 and 80.
    const holes = { asymmetric: 52, sensorAim: 68, sensorPick: 76 };
    async function referenceFallback(attempts) {
      await step(10);
      await dark();
      check(!g.ready && !g.id && !g.objects().length, 'conceal during anchor retries');
      await step(35);
      const retries = f.rebuilds - attempts;
      check(g.ready && !f.anchors.size && retries > 0 && retries <= 4, 'bounded anchor fallback');
      await step(135);
      check(g.ready && f.rebuilds === attempts + retries, 'stopped retrying rejected anchors');
    }
    for (const reason of [
      'unsupported',
      'ungranted',
      'rejectedAnchors',
      'missing',
      'invalid',
      'stalledInvalid',
      'stalledHealthy',
      'veto',
      'stripes',
      'patch',
      'shift',
      'footprint',
      ...Object.keys(holes),
    ]) {
      f.unsupported = reason === 'unsupported';
      f.rejectAnchors = reason === 'rejectedAnchors';
      f.noAnchors = !f.rejectAnchors;
      f.ungranted = reason === 'ungranted' || f.rejectAnchors;
      f.behind = reason === 'veto' ? 0.1 : 0;
      f.offset = reason === 'stripes' ? 0.05 : 0;
      f.viewShift = holes[reason] ? 0.125 : 0;
      f.sensorShift = reason.startsWith('sensor') ? -0.125 : undefined;
      f.patch = reason === 'veto' ? 5 : reason === 'patch' ? 60 : holes[reason];
      f.shift = reason === 'shift' ? 0.52 : 0;
      f.depth = holes[reason] || ['patch', 'shift'].includes(reason) ? 'floor' : reason;
      if (reason === 'footprint') Object.assign(f, croppedPlacement);
      f.focus = points[0];
      const before = f.depthReads;
      f.noHit = reason === 'sensorAim';
      await begin();
      const original = f.session;
      if (f.unsupported || f.ungranted) {
        await step(9);
        check(f.depthReads === before, 'queried unavailable sensor');
      } else if (reason === 'stalledInvalid' || reason === 'stalledHealthy') {
        f.depth = reason === 'stalledInvalid' ? 'invalid' : 'far';
        const delayed = holdReads();
        const first = step();
        delayed.restore();
        f.depth = 'missing';
        await step(100);
        const atDeadline = f.depthReads;
        await step(7);
        check(g.xr.depthMode === 'probing' && !g.ready, 'short probe grace ' + reason);
        await step();
        check(
          g.xr.depthMode === 'off' && g.xr.pendingProbes === 0 && f.depthReads === atDeadline,
          'probe drain exceeded 3250 ms of tracked time ' + reason,
        );
        await step(9);
        check(g.ready && g.target, 'unresolved probe blocked survey ' + reason);
        delayed.reads[0]();
        await first;
        check(g.xr.depthMode === 'off' && g.xr.pendingProbes === 0, 'expired probe ' + reason);
      } else {
        await step(20);
        check(g.xr.depthMode === 'probing' && !g.ready, 'startup gate ' + reason);
        await step(95);
      }
      check(
        g.xr.depthMode === 'off' &&
          g.ready &&
          document.body.innerText.includes('Furniture cannot hide'),
        'no-depth explanation ' + reason,
      );
      const reads = f.depthReads;
      f.noHit = false;
      f.offset = 0;
      f.behind = 0;
      await survey(points, f.unsupported);
      const beforePlacement = f.rebuilds;
      await confirm(points[0], f.unsupported);
      check(g.count === 1, 'no-depth placement ' + reason);
      f.elevation = f.distance = undefined;
      if (f.rejectAnchors) await referenceFallback(beforePlacement);
      await click();
      await step(2);
      await dark();
      check(
        g.phase === 'pass' && !document.body.innerText.includes('Furniture cannot hide'),
        'private handoff',
      );
      f.focus = points[2];
      await step(8);
      await click();
      f.depth = 'near';
      f.focus = points[0];
      await step(9);
      check(g.id === 1 && (await f.read()).sum > 0, 'virtual visibility without depth');
      if (f.unsupported) {
        await rollAndCadence();
        await viewerJitter();
      }
      await retainedLoss();
      // With no public hit there should be no landmark reticle either.
      f.noHit = true;
      await retainedLoss(next);
      check(g.manual && !g.objects().length, 'manual recovery without depth');
      f.noHit = false;
      const beforeRepair = f.rebuilds;
      await survey();
      f.depth = 'near';
      f.focus = points[0];
      if (f.rejectAnchors) {
        await referenceFallback(beforeRepair);
        check(
          !g.manual && [0, 1, 2, 3].every((j) => Math.abs(w.item(0, j) - next[j]) < 0.001),
          'preserve registered pose without anchors',
        );
      }
      await step(9);
      check(g.id === 1 && original === g.xr.session, 'relocalized no-depth session');
      if (f.unsupported)
        await delayedTap('collect without depth', () => g.phase === 'open' && w.status(5) === 1);
      else await click();
      await step(67);
      check(g.phase === 'done', 'no-depth completion');
      await click();
      check(
        g.phase === 'survey' && !g.count && f.depthReads === reads,
        'no-depth replay and no sampling',
      );
      withoutDepth.push(reason);
      await original.end();
      f.patch = undefined;
      f.shift = 0;
      f.origin = [0, 0, 0, 0];
    }
    f.ungranted = f.unsupported = false;
    // Valid asymmetric coverage must still enable depth. A raw sensor hole
    // at the viewer's aim UV is harmless when the projections differ.
    for (const sensorShift of [0.125, -0.125]) {
      f.viewShift = 0.125;
      f.sensorShift = sensorShift;
      f.patch = sensorShift < 0 ? 52 : undefined;
      f.depth = 'floor';
      f.noHit = true;
      await begin();
      await step(2);
      check(g.xr.depthMode === 'enabled', 'asymmetric startup without a surface hit');
      f.noHit = false;
      await confirm(points[0]);
      check(g.xr.depthMode === 'enabled' && w.status(3) === 1, 'asymmetric calibration');
      await f.session.end();
    }
    f.viewShift = f.sensorShift = 0;
    f.patch = undefined;
    f.depth = 'missing';
    await begin();
    await step(99);
    check(g.xr.depthMode === 'probing', 'early probe timeout');
    const delayed = holdReads();
    f.depth = 'far';
    const healthy = step();
    delayed.restore();
    f.depth = 'missing';
    await step(3);
    await dark();
    check(g.xr.depthMode === 'probing' && !g.ready, 'deadline overtook a pending probe');
    delayed.reads[0]();
    await healthy;
    await step(8);
    await dark();
    check(g.xr.depthMode === 'enabled' && !g.ready, 'loss after delayed success');
    f.depth = 'floor';
    await step(9);
    check(g.ready && g.target, 'survey after delayed success');
    f.patch = 60;
    await step(110);
    await dark();
    check(!g.target && g.xr.depthMode === 'enabled', 'local loss cannot downgrade depth');
    f.patch = undefined;
    await step(9);
    check(g.target, 'fresh center coverage');
    f.depth = 'missing';
    await step();
    check(!g.ready && !g.target && g.xr.depthMode === 'enabled', 'loss during survey');
    await f.session.end();
    for (const format of ['unsigned-short', 'luminance-alpha', 'float32']) {
      f.format = format;
      f.gpu = format === 'float32';
      await begin();
      await survey();
      await confirm(points[0]);
      check(g.count === 1, 'format ' + format);
      f.depth = 'far';
      await step(9);
      check((await f.read()).sum > 0, 'visible ' + format);
      f.depth = 'near';
      await step(2);
      await dark();
      if (!f.gpu) {
        // Reset so each format starts a clean round rather than recovery.
        await click('repair');
        await click('restart');
        await f.session.end();
      }
    }
    g.device.destroy();
    await g.device.lost;
    await new Promise(requestAnimationFrame);
    check(g.lost && !g.xr.session && f.cancels === f.ends - 1, 'device loss');
    return {
      reticle,
      full,
      partial,
      reprojection,
      displacedPartial,
      error,
      withoutDepth,
      ends: f.ends,
      deletes: f.deletes,
    };
  });
}
