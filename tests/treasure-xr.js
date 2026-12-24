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
  Object.defineProperty(window, 'XRRay', {
    value: class {
      constructor(origin, direction) {
        this.origin = origin;
        this.direction = direction;
      }
    },
  });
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
    requestHitTestSourceForTransientInput(options) {
      if (options.profile !== 'generic-touchscreen') throw Error('Bad profile');
      f.subscriptions = (f.subscriptions ?? 0) + 1;
      return this.requestHitTestSource(options);
    }
    requestHitTestSource(options) {
      if (options.offsetRay) {
        if (f.transientOnly || options.space !== f.space) throw Error('Unexpected local source');
        f.ray = options.offsetRay;
      }
      f.types = options.entityTypes;
      if (f.planeOnly && f.types) throw new DOMException('planes only', 'NotSupportedError');
      f.sources = (f.sources ?? 0) + 1;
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
        if (f.noTransient) s.requestHitTestSourceForTransientInput = undefined;
        s.enabledFeatures = options.requiredFeatures.filter((x) => !f.missing || x !== 'hit-test');
        if (!f.ungranted) s.enabledFeatures.push('depth-sensing');
        if (f.unsupported) s.depthUsage = undefined;
        if (!f.noAnchors) s.enabledFeatures.push('anchors');
        return s;
      },
    },
  });
  const descriptor = () => ({ dimension: '2d', baseArrayLayer: 1, arrayLayerCount: 1 });
  function getDepthInformation(view) {
    f.depthReads++;
    return view.eye === 'right' && f.missingRight ? null : f.sensor;
  }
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
    getViewSubImage(layer, view) {
      if (layer !== f.layer || !layer.blendTextureSourceAlpha) throw Error('Invalid layer');
      return {
        viewport: f.viewport ?? { x: 24, y: 20, width: 256, height: 208 },
        colorTexture: f.color,
        depthStencilTexture: f.z,
        getViewDescriptor: () => ({
          ...descriptor(),
          baseArrayLayer: view.eye === 'right' ? 0 : 1,
        }),
      };
    }
    getDepthInformation(view) {
      return getDepthInformation(view);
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
      // Capture in physical coordinates so a reset updates anchor poses too.
      const [x, y, z, a0] = f.origin;
      const dx = position.x - x,
        dz = position.z - z;
      const anchorSpace = [
        dx * Math.cos(a0) - dz * Math.sin(a0),
        position.y - y,
        dz * Math.cos(a0) + dx * Math.sin(a0),
        2 * Math.atan2(orientation.y, orientation.w) - a0,
      ];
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
    getViewerPose(space) {
      if (space !== f.space) throw Error('Space changed');
      if (f.nullPose) return null;
      const views = f.stereo ? ['left', 'right'].map((eye) => ({ ...f.view, eye })) : [f.view];
      return { views, transform: f.view.transform, emulatedPosition: f.emulated };
    },
    getPose(a) {
      if (a === f.native?.targetRaySpace) return { transform: f.native.pose };
      if (f.lostAnchor) return null;
      return {
        transform: transform(local([a[0] + (f.drift ?? 0), a[1], a[2]]), f.origin[3] + a[3]),
      };
    },
    get trackedAnchors() {
      return f.anchors;
    },
    getDepthInformation,
    getHitTestResultsForTransientInput() {
      if (f.emptyTransient) return [];
      return [
        { inputSource: {}, results: [] },
        { inputSource: f.native, results: frame.getHitTestResults() },
      ];
    },
    getHitTestResults() {
      f.hitReads = (f.hitReads ?? 0) + 1;
      if (f.noHit) return [];
      const hit = (point, slope) => ({
        getPose: () => ({
          transform: transform(local(point), f.origin[3] + (f.hitYaw ?? 0), slope),
          emulatedPosition: f.fakeHit,
        }),
      });
      const hits = f.dropPrimary
        ? []
        : [hit(f.hitPoint ?? f.focus, f.wall ? 1.57 : (f.slope ?? 0))];
      if (f.extra) hits.unshift(hit(f.extra, f.extraSlope ?? 1.57));
      return hits;
    },
  };
  f.selectStart = (p) => {
    const { x, y, z } = f.view.transform.position;
    const yaw = Math.atan2(x - p[0], z - p[2]);
    const el = Math.atan2(y - p[1], Math.hypot(x - p[0], z - p[2]));
    const inputSource = (f.native = {
      targetRayMode: 'screen',
      targetRaySpace: {},
      pose: transform([x, y, z], yaw, el),
    });
    const dispatch = (name) =>
      f.session.dispatchEvent(Object.assign(new Event(name), { inputSource, frame }));
    dispatch('selectstart');
    return (cancelled = false) => {
      if (!cancelled) dispatch('select');
      dispatch('selectend');
      f.native = null;
    };
  };
  f.select = (p, cancelled) => f.selectStart(p)(cancelled);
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
  // The long-running #27 support stress traces sweep a held contact
  // through synthetic poses. Direct browser taps have their own suite.
  f.sweep = (game) => {
    f.feed = (eye) => {
      if (!game.aiming) return;
      const touch = (game.touch ??= {});
      touch.start = performance.now();
      const delta = local(f.focus).map((v, i) => v - eye[i]);
      const dir = delta.map((v) => v / Math.hypot(...delta));
      touch.ray = { eye, dir, at: (z) => eye.map((v, i) => v + dir[i] * z) };
      touch.sample = { poses: game.xr.poses(frame.getHitTestResults()), seen: performance.now() };
    };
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
          if ((f.depth === 'hole' && Math.abs(k - 64) < 7) || f.depth === 'invalid' || f.zeroDepth)
            d = 0;
          if (f.depth === 'stripes' && k % 60 === 0) d = 0;
          if (f.centerDepth != null && k >= 46 && k < 82 && j >= 38 && j < 66) d = f.centerDepth;
          if (f.patch != null && k >= f.patch && k < f.patch + 8 && j >= 48 && j < 56) d = 0;
          if (f.noise && floor) d = (j + k) % 7 ? d + 0.044 * Math.sin(j * k) : 0;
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
      f.feed?.(eye);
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
    f.sweep(g);
    // Probe a fixed test pixel to monitor visibility during recovery, even
    // without a tap. Production draws request an ID only for pending taps.
    const render = g.renderer.draw.bind(g.renderer);
    let probe = {};
    g.renderer.draw = async (args) => {
      const epoch = g.epoch;
      const result = await render({ ...args, pick: args.pick ?? [0.5, 0.5] });
      probe = { epoch, id: result.id };
      return result;
    };
    const visible = () => g.ready && probe.epoch === g.epoch && probe.id;
    const check = (ok, message) => {
      if (!ok)
        throw Error(message + ' at ' + f.now + ' / ' + g.phase + ' / ' + document.body.innerText);
    };
    const click = async (id = 'action') => {
      if (id === 'action' && (g.aiming || g.phase === 'seek'))
        return g.releaseTouch(g.aiming ? g.touch : g.beginTouch([0.5, 0.5]));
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
    async function expectBlocked(message) {
      check(!g.target, message);
      await click();
      await step(9);
      check(!g.target && !g.pending && !g.count, message);
    }
    // Hold delivery of the real GPU results without delaying XR submissions.
    function holdReads() {
      const draw = g.renderer.draw;
      const reads = [];
      const hits = [];
      g.renderer.draw = (args) => {
        hits.push(args.hit);
        const result = draw.call(g.renderer, args);
        return new Promise((resolve) => reads.push(() => resolve(result)));
      };
      return {
        reads,
        hits,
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
        check(g.ready, label + ' stalled');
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
    const floor = [0, 0, 0];
    const exchange = [1.4, 0, 1];
    async function confirm(p) {
      f.focus = p;
      await step(9);
      await click();
      await step();
    }
    async function delayedCenterVeto() {
      f.focus = floor;
      f.distance = 0.45;
      await step(9);
      for (const holeFirst of [false, true]) {
        const held = holdReads();
        f.centerDepth = 0.21;
        const veto = step();
        f.patch = 60;
        await click();
        const hole = step();
        held.restore();
        if (holeFirst) {
          held.reads[1]();
          await hole;
          check(!g.count && g.pending, 'footprint overrode pending center veto');
        }
        held.reads[0]();
        await veto;
        if (!holeFirst) {
          held.reads[1]();
          await hole;
        }
        await expectBlocked('placed through foreground with missing center');
        check(!f.anchors.size, 'retained anchor after center veto');
        f.patch = f.centerDepth = undefined;
        await step();
        check(g.target, 'center clearance after delayed veto');
      }
      f.centerDepth = 0.21;
      await step();
      check(!g.target, 'foreground at origin');
      f.focus = [0.16, 0, 0];
      f.centerDepth = undefined;
      await step();
      check(g.target, 'clear floor beside foreground');
      f.focus = floor;
      f.centerDepth = 0.21;
      f.patch = 60;
      await step();
      await expectBlocked('neighboring clearance erased foreground at origin');
      await dark();
      f.patch = f.centerDepth = undefined;
      await step();
      check(g.target && !f.anchors.size, 'clearance at origin');
      await interruptedVeto('wall');
      f.distance = undefined;
    }
    async function depthAcrossViewsAndReset() {
      f.distance = 0.45;
      f.stereo = true;
      await begin();
      await step(9);
      const attempts = f.rebuilds;
      check(g.target && g.xr.depthMode === 'enabled', 'initial stereo floor');
      f.centerDepth = 0.21;
      f.missingRight = true;
      await step();
      check(!g.target, 'left eye missed foreground');
      f.missingRight = false;
      f.patch = 60;
      await step(3);
      await expectBlocked('center holes erased left-eye veto');
      check(f.rebuilds === attempts && !f.anchors.size, 'anchor behind left-eye blocker');
      f.patch = f.centerDepth = undefined;
      await step();
      check(g.target, 'stereo clearance delayed');

      // A tap on an inconclusive frame must wait for the one eye with data.
      const held = holdReads();
      f.missingRight = true;
      f.centerDepth = 0.21;
      const veto = step();
      held.restore();
      f.missingRight = false;
      f.patch = 60;
      await click();
      await step();
      check(g.pending && !g.count, 'tap overtook pending left-eye veto');
      for (const release of held.reads) release();
      await veto;
      await expectBlocked('lost delayed left-eye veto');
      check(!f.anchors.size, 'retained provisional anchor after left-eye veto');
      f.patch = f.centerDepth = undefined;
      f.stereo = false;
      await step();
      check(g.target, 'clearance after left-eye veto');

      f.centerDepth = 0.21;
      await step();
      check(!g.target, 'missing foreground before reset');
      const beforeReset = f.rebuilds;
      f.reset([1, 0.2, -0.5, 0.81], true);
      f.patch = 60;
      await step(12);
      check(g.ready && g.xr.depthMode === 'enabled', 'did not recover after known reset');
      await expectBlocked('known reset erased foreground');
      check(f.rebuilds === beforeReset && !f.anchors.size, 'anchor behind reset blocker');
      f.patch = f.centerDepth = undefined;
      await step();
      await click();
      await step();
      check(g.count === 1 && f.anchors.size === 1, 'clear hit delayed after reset');
      await f.session.end();
      f.origin = [0, 0, 0, 0];
      f.distance = undefined;
    }
    async function interruptedVeto(interruption) {
      const count = g.count;
      const firstX = count && w.item(0, 0);
      const anchors = f.anchors.size;
      for (const tapEarly of [false, true]) {
        const held = holdReads();
        f.centerDepth = 0.21;
        const veto = step();
        held.restore();
        if (interruption === 'move') await click('move');
        else {
          f.wall = true;
          await step();
          f.wall = false;
        }
        f.patch = 60;
        await step();
        if (tapEarly) {
          await click();
          await step();
        }
        held.reads[0]();
        await veto;
        check(!g.target, 'lost pending veto after ' + interruption);
        await click();
        await step();
        check(
          !g.target &&
            !g.pending &&
            g.count === count &&
            f.anchors.size === anchors &&
            (!count || w.item(0, 0) === firstX),
          'placed through delayed foreground after ' + interruption,
        );
        f.patch = f.centerDepth = undefined;
        await step();
        check(g.target, 'clearance after interrupted veto');
        if (interruption === 'move') {
          await click('cancel');
          await step();
        }
      }
    }
    async function recoverAtBlocker() {
      const attempts = f.rebuilds;
      const mode = g.xr.depthMode;
      for (const event of ['repair', 'nullPose']) {
        const label = event + ' / ' + mode + ' / ' + f.session.depthDataFormat;
        if (mode === 'enabled') {
          check(g.target, 'initial floor before ' + label);
          f.centerDepth = 0.42;
          await step(2);
          f.centerDepth = 0;
          await expectBlocked('missing initial blocker ' + label);
          // A clear read from before the interruption must not clear the
          // measured veto when it finally arrives after recovery.
          f.centerDepth = undefined;
        }
        const held = holdReads();
        const stale = step();
        held.restore();
        f.centerDepth = 0;
        if (event === 'repair') await click('repair');
        else {
          f.nullPose = true;
          await step();
          f.nullPose = false;
        }
        check(!g.ready, 'did not pause ' + label);
        await step(9);
        check(g.ready && g.xr.depthMode === mode, 'did not recover ' + label);
        await expectBlocked('lost blocker after ' + label);
        held.reads[0]();
        await stale;
        await expectBlocked('stale clearance after ' + label);
        check(f.rebuilds === attempts && !f.anchors.size, 'anchor behind blocker ' + label);
        f.centerDepth = undefined;
        await step();
        if (mode === 'enabled') check(g.target, 'fresh clearance after ' + label);
        else await expectBlocked('hit-only clearance after ' + label);
      }
    }
    async function revisitBlockedFloor() {
      f.focus = floor;
      await step(9);
      check(g.target && g.xr.depthMode === 'enabled', 'floor before blocked sweep');
      await recoverAtBlocker();
      f.blocked = true;
      const sweep = [0, 0.03, 0.06, 0.09, 0.12, 0.15, 0.17, 0.179];
      for (const x of sweep) {
        f.focus = [x, 0, 0];
        await step(1, 1000 / 30);
        check(!g.target, 'foreground during sweep');
      }
      f.zeroDepth = true;
      f.focus = [0.181, 0, 0];
      await step(1, 1000 / 30);
      await expectBlocked('lost blocker after 2 mm at sweep boundary');
      f.zeroDepth = false;
      f.focus = [0.2, 0, 0];
      await step(1, 1000 / 30);
      check(!g.target, 'foreground at far edge');
      f.zeroDepth = true;
      for (const x of [0.15, 0.1, 0.05, 0]) {
        f.focus = [x, 0, 0];
        await step(1, 1000 / 30);
        check(!g.target, 'lost blocker at ' + x);
      }
      await expectBlocked('placed at a previously blocked spot during depth gap');
      await dark();
      f.blocked = f.zeroDepth = false;
      await step();
      check(g.target, 'clear floor after sweep');
      // Recheck each blocked spot before testing an unrelated sensor gap.
      for (const x of [...sweep, 0.2, 0]) {
        f.focus = [x, 0, 0];
        await step(3);
        check(g.target, 'clear floor at ' + x);
      }
    }
    async function editAtBlocker() {
      f.focus = [0.5, 0, 0];
      f.distance = 0.45;
      await step(9);
      await interruptedVeto('move');
      f.distance = undefined;
      await step(9);
      check(g.count === 1 && g.target, 'second spot before editing');
      const firstX = w.item(0, 0);
      f.blocked = true;
      await step();
      check(!g.target, 'foreground before editing');
      f.blocked = false;
      f.zeroDepth = true;
      for (const edit of [null, 'move', 'cancel']) {
        if (edit) await click(edit);
        await step();
        check(!g.target, 'lost obstruction during ' + edit);
        await click();
        await step();
        check(!g.pending && g.count === 1 && w.item(0, 0) === firstX, 'placed during ' + edit);
      }
      f.zeroDepth = false;
      await step();
      check(g.target, 'clear floor after editing');
    }
    f.wall = true;
    await step(9);
    check(!g.target && g.phase === 'hide', 'vertical hit');
    await overlay('hide');
    f.wall = false;
    f.elevation = 0.45;
    f.distance = 3.1;
    f.slope = 0.27;
    f.extra = floor;
    await step(9);
    check(g.target && (await f.read()).sum > 0, 'shallow second hit');
    f.extra = [0, 0.7 * Math.sin(0.45), 0.7 * Math.cos(0.45)];
    await step();
    check(!g.target, 'nearer wall');
    f.extra = null;
    f.elevation = f.distance = f.slope = undefined;
    f.blocked = true;
    await step(9);
    await dark();
    check(g.ready && !g.target, 'foreground blocker');
    f.blocked = false;
    await step(3);
    const reticle = await f.read();
    check(g.target && reticle.left > 0 && reticle.right > 0, 'visible placement reticle');
    await delayedCenterVeto();
    await revisitBlockedFloor();
    f.blocked = true;
    await step(2);
    f.blocked = false;
    f.zeroDepth = true;
    await step(2);
    await expectBlocked('zero depth cleared foreground blocker');
    await dark();
    f.zeroDepth = false;
    f.patch = 60;
    await step();
    check(!g.target, 'center hole cleared foreground blocker');
    f.patch = undefined;
    await step();
    check(g.target && !g.count, 'valid clearance after invalid depth');
    // An empty sensor buffer can arrive before a measured blocker too.
    f.blocked = true;
    const veto = holdReads();
    const blockedFrame = step();
    veto.restore();
    f.blocked = false;
    f.zeroDepth = true;
    await click();
    await step();
    check(!g.count && g.pending, 'invalid depth overtook pending blocker');
    veto.reads[0]();
    await blockedFrame;
    await expectBlocked('delayed blocker lost after invalid depth');
    f.zeroDepth = false;
    await step();
    for (const gapFirst of [false, true]) {
      f.blocked = true;
      const delayed = holdReads();
      const blocker = step();
      delayed.restore();
      await dark();
      await click();
      f.session.depthActive = false;
      if (gapFirst) await step();
      delayed.reads[0]();
      await blocker;
      await step(2);
      check(!g.count && !g.target && !g.pending && !f.anchors.size, 'delayed blocker during gap');
      f.session.depthActive = true;
      f.blocked = false;
      await step(3);
      check(g.target && !g.count, 'fresh support after blocker');
    }
    for (const failure of ['blocked', 'nullPose', 'reset', 'different']) {
      await click();
      if (failure === 'different') f.focus = [0, 0.13, 0];
      else if (failure === 'reset') f.reset(f.origin, true);
      else f[failure] = true;
      await step();
      check(!g.count && !g.pending, 'stale tap ' + failure);
      f.focus = floor;
      f.blocked = f.nullPose = false;
      await step(9);
    }
    f.depth = 'far';
    await step(9);
    check(!g.target, 'floating hit over distant depth');
    f.depth = 'floor';
    await step(9);
    for (const event of ['reset', 'nullPose', 'blocked']) {
      await click();
      const delayed = holdReads();
      const inFlight = step();
      delayed.restore();
      if (event === 'reset') f.reset(f.origin, true);
      else f[event] = true;
      await step();
      delayed.reads[0]();
      await inFlight;
      f.blocked = f.nullPose = false;
      await step(9);
      check(!g.pending && !g.count && !f.anchors.size, 'retired placement ' + event);
    }
    f.noise = true;
    f.patch = 60;
    await step(3);
    check(g.ready && g.target && (await f.read()).sum > 0, 'sparse noisy support');
    const held = holdReads();
    const older = step();
    const intended = g.target.p.slice();
    const start = performance.now();
    await click();
    check(document.querySelector('#tip').textContent.includes('Checking'), 'tap feedback');
    f.noHit = true;
    const tap = step();
    f.noHit = false;
    f.focus = [0.06, 0, 0];
    const newer = step();
    held.restore();
    held.reads[2]();
    await newer;
    await new Promise((resolve) => setTimeout(resolve, 40));
    held.reads[1]();
    await tap;
    held.reads[0]();
    await older;
    const latencyMs = performance.now() - start;
    check(
      g.count === 1 && intended.every((v, i) => Math.abs(w.item(0, i) - v) < 0.001),
      'frozen placement under reverse delivery',
    );
    f.noise = false;
    f.patch = undefined;
    await editAtBlocker();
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
    async function retainedLoss() {
      const time = w.status(6);
      const found = w.status(5);
      const id = visible();
      const chest = await f.read();
      check(id && chest.sum > 0 && !covered(), 'visible chest before tracking loss');
      f.retainProjection = true;
      f.nullPose = true;
      for (let i = 0; i < 3; i++) {
        await step();
        check((await f.read()).sum === chest.sum, 'fixture lost retained chest');
        check(
          !g.ready && !visible() && covered() && w.status(6) === time,
          'exposed during pose loss',
        );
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
        check(!visible() && w.status(6) === time && (i === 5 || !g.ready), 'early pose recovery');
      }
      for (let i = 0; i < 4; i++) {
        await step();
      }
      f.retainProjection = false;
      check(g.ready && !covered(), 'safe view still covered');
      check(visible() === id && w.status(6) > time, 'resume after pose loss');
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
    f.focus = exchange;
    await step(8);
    await click();
    check(
      session === g.xr.session && space === g.xr.space && g.phase === 'seek',
      'session continuity',
    );
    f.focus = floor;
    f.depth = 'far';
    await step(9);
    const full = await f.read();
    check(getComputedStyle(root).backgroundColor === 'rgba(0, 0, 0, 0)', 'seek view covered');
    check(full.left > 300 && full.right > 300 && visible() === 1, 'visible geometry');
    await overlay('seek');
    // Alternate a local 36×28 sensor patch at 30 ms intervals. The rest of
    // the view remains healthy, so a global pause cannot mask a false reveal.
    for (const blocker of [0, 0.42]) {
      for (let i = 0; i < 10; i++) {
        f.centerDepth = i % 2 ? 3.2 : blocker;
        await step();
        await dark();
        check(g.ready && !visible() && !w.status(5), 'unstable local depth ' + blocker);
      }
      f.centerDepth = undefined;
      await step();
      const restored = await f.read();
      check(restored.left === full.left && restored.right === full.right, 'second clear sample');
      await step();
      check(visible() === 1, 'selection after sustained clear depth');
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
      check(!g.pending && !visible() && g.ready === (depth === 'near'), 'overlap ' + depth);
      f.depth = 'far';
      await step(8);
      check(g.ready && visible() === 1, 'fresh pick after ' + depth);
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
        g.ready && g.phase === 'seek' && !g.pending && !visible() && !w.status(5),
        'newer obstruction before commit ' + depth,
      );
      f.depth = 'far';
      await step(2);
      check(visible() && (await f.read()).sum > 0, 'first visible sample after ' + depth);
      await step();
      check(visible() === 1, 'fresh selection after ' + depth);
    }
    await delayedTap(
      'intervening blocker',
      () => g.phase === 'seek' && !w.status(5) && visible() === 1,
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
        check(!g.ready && !visible() && w.status(6) === time, 'early depth recovery');
      }
      await step(3);
      check(g.ready && visible() === 1 && (await f.read()).sum > 0, 'settled depth');
    }
    f.depth = 'near';
    await click();
    await step(2);
    await dark();
    check(!w.status(5) && !visible(), 'through wall tap');
    f.depth = 'partial';
    await step(2);
    const partial = await f.read();
    check(
      !partial.left && partial.right > 200 && !visible(),
      'partial edge ' + JSON.stringify(partial),
    );
    for (const depth of ['far', 'partial', 'far', 'partial']) {
      f.depth = depth;
      await step();
      const edge = await f.read();
      check(
        !edge.left && edge.right === partial.right && !visible(),
        'unstable silhouette ' + depth,
      );
    }
    f.offset = 0.16;
    await step(2);
    const reprojection = await f.read();
    check(reprojection.right < partial.right * 0.3 && !visible(), 'depth camera reprojection');
    // Same physical edge at 0.42 m, focal length 104 px. Moving the sensor
    // right by this baseline shifts the edge 40 pixels in the sensor image.
    for (const edge of [80, 40]) {
      f.offset = ((80 - edge) * 0.42) / 104;
      f.depth = 'far';
      await step(3);
      check(visible() === 1, 'clear displaced view');
      await click();
      f.edge = edge;
      f.depth = 'partial';
      await step(3);
      await dark();
      check(!visible() && !w.status(5) && g.phase === 'seek', 'displaced blocker ' + edge);
    }
    // Background texels project behind the missing piece of the foreground.
    // Neither a pending tap nor a fresh one may collect through that hole.
    f.depth = 'far';
    await step(3);
    check(visible() === 1, 'displaced view before invalid patch');
    await click();
    f.depth = 'partial';
    f.patch = 20;
    for (let i = 0; i < 3; i++) {
      await step();
      await dark();
      g.action();
      check(!visible() && !g.pending && !w.status(5) && g.phase === 'seek', 'invalid foreground');
    }
    f.depth = 'far';
    await step(2);
    const uncertain = await f.read();
    check(uncertain.sum > 0 && !visible(), 'preserve visibility outside the invalid patch');
    f.patch = undefined;
    f.depth = 'partial';
    await step();
    await dark();
    f.depth = 'far';
    await step(3);
    check(visible() === 1 && (await f.read()).sum > 0, 'fresh displaced depth');
    f.depth = 'partial';
    f.edge = 24;
    await step(2);
    const displacedPartial = await f.read();
    check(
      !displacedPartial.left && displacedPartial.right > 200 && !visible(),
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
    check(!visible(), 'unknown center');
    f.depth = 'far';
    f.distance = 2.1;
    await step(9);
    check(!visible(), 'reach');
    f.distance = 0.85;
    await step(9);
    check(visible() === 1, 'first selection');
    await overlap('far', true);
    check(g.phase === 'open' && w.status(5) === 1, 'first collect');
    f.depth = 'near';
    await step(31);
    await dark();
    f.depth = 'far';
    await step(35);
    check(g.phase === 'seek' && !visible(), 'collected once');
    f.focus = [0.8, 0, 0];
    await step(9);
    async function interrupt(key, value, restore = false) {
      const time = w.status(6);
      f[key] = value;
      await step(key === 'lostAnchor' ? 180 : 2);
      await dark();
      check(!g.ready && !g.objects().length && !visible() && !g.pending, 'pause ' + key);
      g.action();
      check(w.status(5) === 1, 'paused collection');
      f[key] = restore;
      await step(4);
      await dark();
      check(w.status(6) === time && !g.ready, 'paused time ' + key);
      await step(4);
      check(g.ready && visible() === 2 && w.status(6) > time, 'resume ' + key);
    }
    await retainedLoss();
    for (const key of ['emulated', 'lostAnchor']) await interrupt(key, true);
    async function rollAndCadence() {
      const time = w.status(6),
        found = w.status(5),
        id = visible();
      const paused = async (label) => {
        await dark();
        check(
          !g.ready && !visible() && !g.pending && w.status(6) === time && w.status(5) === found,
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
      check(g.ready && visible() === id && w.status(5) === found, 'settled after roll');

      f.nullPose = true;
      await step();
      f.nullPose = false;
      const before = w.status(6);
      await step(1, 200);
      for (let i = 1; i <= 10; i++) {
        await step(1, 11);
        await dark();
        check(!g.ready && !visible() && w.status(6) === before, 'early recovery at ' + i * 11);
      }
      await step(1, 10);
      check(g.ready && w.status(6) === before, '120 ms of observed stability');
      await step(2);
      check(visible() === id && w.status(6) > before, 'fresh pick after variable cadence');
    }
    await rollAndCadence();
    async function viewerJitter() {
      const time = w.status(6),
        found = w.status(5),
        id = visible();
      f.nullPose = true;
      await step();
      f.nullPose = false;
      async function paused(reason) {
        await step();
        await dark();
        g.action();
        check(
          !g.ready &&
            !visible() &&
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
      check(g.ready && visible() === id && w.status(6) > time, 'settled viewer');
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
          !visible() &&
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
      check(g.ready && visible() === 2 && w.status(6) > frozen, 'fresh depth after ' + depth);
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
          !visible() &&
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
    check(g.ready && visible() === 2 && w.status(6) > beforeJitter, 'settled anchor');
    await click('repair');
    for (let i = 0; i < 12; i++) {
      f.drift = i % 2 ? -0.014 : 0.014;
      f.distance = i % 2 ? 0.83 : 0.87;
      await step();
      if (i >= 4) check(g.ready && w.status(5) === 1, 'ordinary handheld recovery');
    }
    f.drift = 0;
    f.distance = 0.85;
    await step(3);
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
      visible() === 2 &&
        Math.abs(w.item(1, 0) - expected) < 0.001 &&
        Math.abs(w.item(1, 3) - first[3]) < 0.001,
      'inverse reset without double applying anchors',
    );
    const next = [-1, 0.3, 0.7, -1.2];
    f.lostAnchor = true;
    const elapsed = w.status(6);
    f.reset(next, false);
    check(g.unmapped && covered(), 'unknown reset concealed');
    await step(8);
    await dark();
    await click('retry');
    check(g.unmapped && !g.ready && w.status(6) === elapsed, 'unknown without poses');
    f.lostAnchor = false;
    await step(4);
    await dark();
    await step(5);
    const error = Math.hypot(
      w.item(1, 0) - next[0] - 0.8 * Math.cos(next[3]),
      w.item(1, 2) - next[2] + 0.8 * Math.sin(next[3]),
    );
    check(
      error < 0.001 && visible() === 2 && w.status(5) === 1 && session === g.xr.session,
      'surviving anchor recovery',
    );
    await click('repair');
    check(!g.ready && covered(), 'manual recovery cover');
    await step(9);
    check(visible() === 2 && w.status(5) === 1, 'manual recovery');
    await click();
    await step(67);
    check(g.phase === 'done', 'anchored completion');
    await click();
    check(!g.count && g.phase === 'hide', 'immediate replay');
    await session.end();
    check(g.mode === 'home' && f.cancels === f.sources && !f.anchors.size, 'session cleanup');

    f.noAnchors = true;
    f.gpu = true;
    f.format = 'unsigned-short';
    f.depth = 'floor';
    await begin();
    await delayedCenterVeto();
    await revisitBlockedFloor();
    await confirm(floor);
    await editAtBlocker();
    await confirm([0.8, 0, 0]);
    await click();
    await step();
    await click();
    f.depth = 'far';
    f.focus = floor;
    await step(9);
    await click();
    await step(67);
    f.focus = [0.8, 0, 0];
    await step(9);
    check(visible() === 2 && w.status(5) === 1, 'GPU depth');
    // Repeat the displaced blocker with integer GPU depth, a rotated
    // reference space and an eight-texel crop in the UV transform.
    f.offset = (40 * 0.42) / 104;
    f.shift = -8 / 128;
    f.edge = 32;
    f.depth = 'partial';
    await click();
    await step(2);
    await dark();
    check(!visible() && w.status(5) === 1 && g.phase === 'seek', 'GPU displaced blocker');
    // A single clear frame must respect the preceding viewer-space veto,
    // even though the sensor ray through the chest saw background.
    f.depth = 'far';
    await step();
    await dark();
    f.depth = 'partial';
    f.patch = 12;
    await step(2);
    await dark();
    check(!visible() && w.status(5) === 1, 'GPU invalid foreground with cropped UVs');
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
    check(!g.count && g.phase === 'hide', 'replay');
    f.depth = 'floor';
    await confirm(floor);
    check(g.count === 1 && !f.anchors.size, 'reference-only play');
    async function unknown() {
      const found = w.status(5),
        elapsed = w.status(6);
      f.reset(next, false);
      await step(9);
      await click('retry');
      await step(9);
      await dark();
      check(
        g.unmapped &&
          !g.ready &&
          !visible() &&
          covered() &&
          !g.objects().length &&
          w.status(5) === found &&
          w.status(6) === elapsed,
        'unrecoverable origin',
      );
      await click('restart');
      f.depth = 'floor';
      await step(9);
      check(!g.count && !g.unmapped && g.target, 'direct restart');
    }
    await unknown();
    await f.session.end();
    document.querySelector('#count').value = '1';
    f.origin = [0, 0, 0, 0];
    for (const gpu of [false, true]) {
      f.gpu = gpu;
      f.format = gpu ? 'unsigned-short' : 'float32';
      f.focus = floor;
      f.depth = 'floor';
      f.noAnchors = false;
      f.patch = undefined;
      await depthAcrossViewsAndReset();
      // With no samples, a sensor behind the viewer can project across
      // the eye plane. Neither that nor aligned zero depth measures a wall.
      f.elevation = 0.09;
      f.zeroDepth = true;
      for (const behind of [0, 0.1]) {
        f.behind = behind;
        const label = f.format + ' behind ' + behind;
        await begin();
        await step(3);
        check(g.xr.depthMode === 'probing' && !g.obstructions.length, 'false veto ' + label);
        f.session.depthActive = false;
        await step(31, 100);
        check(g.xr.depthMode === 'off' && g.target, 'floor lost after fallback ' + label);
        await f.device.queue.onSubmittedWorkDone();
        await step();
        await click();
        await step();
        check(
          g.count === 1 && floor.every((v, i) => Math.abs(w.item(0, i) - v) < 0.001),
          'missed original floor hit ' + label,
        );
        await f.session.end();
      }
      f.behind = 0;
      f.elevation = undefined;
      f.zeroDepth = false;

      // A local hole must not disable occlusion across the whole view.
      f.patch = 55;
      f.blocked = true;
      const attempts = f.rebuilds;
      await begin();
      await step(99);
      check(
        g.xr.depthMode === 'enabled' && g.obstructions.length === 1 && !g.target,
        'missing foreground veto before fallback ' + f.format,
      );
      await step(3);
      check(g.xr.depthMode === 'enabled', 'lost depth to a local hole');
      await expectBlocked('fallback ignored foreground ' + f.format);
      check(f.rebuilds === attempts && !f.anchors.size, 'anchor behind foreground ' + f.format);
      f.blocked = false;
      await step(2);
      await recoverAtBlocker();
      f.focus = [0.24, 0, 0];
      await f.device.queue.onSubmittedWorkDone();
      await step();
      await click();
      await step();
      check(g.count === 1 && f.anchors.size === 1, 'clear spot after fallback ' + f.format);
      await f.session.end();

      f.noAnchors = true;
      f.focus = floor;
      await begin();
      await step(3);
      check(g.target && g.xr.depthMode === 'enabled', 'local hole blocked hiding or depth');
      await step(106);
      check(g.target && g.xr.depthMode === 'enabled', 'lost depth to a hole');
      await click();
      await step();
      await click();
      await step();
      await click();
      f.depth = 'far';
      await step(9);
      check(visible() === 1 && (await f.read()).sum > 0, 'local hole pick');
      await click();
      await step(67);
      check(g.phase === 'done', 'local hole completion');
      await f.session.end();
    }
    f.patch = undefined;
    f.depth = 'floor';
    f.gpu = false;
    f.noAnchors = false;
    async function tiltTap(depth, extra, offset = 0.005, slope = 0.16) {
      f.ungranted = !depth;
      f.focus = floor;
      f.distance = 3.1;
      f.elevation = 0.45;
      await begin();
      await step(8);
      await f.device.queue.onSubmittedWorkDone();
      await step();
      check(g.xr.depthMode === (depth ? 'enabled' : 'off'), 'depth mode before tilt');
      const eye = g.eye;
      const attempts = f.rebuilds;
      await click();
      // Pitch down around the same eye. The new ray hits the floor 15 cm closer.
      f.elevation += 0.022;
      f.distance = eye[1] / Math.sin(f.elevation);
      f.focus = [0, 0, eye[2] - f.distance * Math.cos(f.elevation)];
      if (extra) {
        f.extra = [0, offset * Math.sin(f.elevation), f.focus[2] + offset * Math.cos(f.elevation)];
        if (extra === 'floor') f.extraSlope = slope;
      }
      await step();
      f.extra = f.extraSlope = undefined;
      if (extra === 'wall') {
        check(
          !g.pending && !g.count && !f.anchors.size && f.rebuilds === attempts,
          'tilt ignored nearer wall with depth ' + depth + ' / offset ' + offset,
        );
        await f.session.end();
        return;
      }
      const [anchor] = f.anchors;
      check(
        g.count === 1 &&
          anchor &&
          floor.every((v, i) => Math.abs(w.item(0, i) - v) < 0.001) &&
          floor.every((v, i) => Math.abs(anchor.anchorSpace[i] - v) < 0.001),
        `tilt lost frozen floor pose with depth ${depth} / extra ${extra} / offset ${offset}`,
      );
      await f.session.end();
    }
    async function tabletopDropouts(depth) {
      f.ungranted = !depth;
      f.focus = [0, 0.74, 0];
      f.distance = 1.1;
      f.elevation = 0.45;
      const wall = (offset) => [
        0,
        f.focus[1] - offset * Math.sin(f.elevation),
        -offset * Math.cos(f.elevation),
      ];
      f.extra = wall(0.45);
      const dt = 1000 / 30;
      await begin();
      await step(8, dt);
      check(g.xr.depthMode === (depth ? 'enabled' : 'off'), 'depth mode before dropouts');
      let availability = '',
        ring = '';
      for (let i = 1; i <= 20; i++) {
        f.dropPrimary = i % 5 === 0;
        await step(1, dt);
        availability += g.target ? '1' : '0';
        ring += (await f.read()).sum > 0 ? '1' : '0';
      }
      check(
        availability === '1'.repeat(20) && ring === availability,
        `tabletop with depth ${depth}, Place ${availability}, ring ${ring}`,
      );
      // A wall in front of the same retained pose still vetoes the tap.
      await click();
      f.extra = wall(-0.45);
      await step(1, dt);
      check(!g.target && !g.pending && !g.count && !f.anchors.size, 'near wall');
      await dark();
      f.extra = wall(0.45);
      f.dropPrimary = false;
      await step(2, dt);
      const pose = g.aim.p.slice();
      await click();
      f.dropPrimary = true;
      await step(1, dt);
      const [anchor] = f.anchors;
      check(
        g.count === 1 &&
          anchor &&
          pose.every((v, i) => Math.abs(w.item(0, i) - v) < 0.001) &&
          pose.every((v, i) => Math.abs(anchor.anchorSpace[i] - v) < 0.001),
        'lost frozen tabletop tap with depth ' + depth,
      );
      f.extra = undefined;
      f.dropPrimary = false;
      await f.session.end();
    }
    for (const depth of [true, false]) {
      await tabletopDropouts(depth);
      await tiltTap(depth);
      await tiltTap(depth, 'wall');
      await tiltTap(depth, 'floor');
      // The flatter hit wins below ~29 mm. Both estimates support the same floor.
      for (const offset of [0.019, 0.021, 0.025, 0.03]) {
        await tiltTap(depth, 'floor', offset, 0.24);
        await tiltTap(depth, 'wall', offset);
      }
    }
    f.ungranted = false;
    f.focus = floor;
    f.distance = f.elevation = undefined;
    await begin();
    let resolveAnchor;
    f.anchorDelay = new Promise((resolve) => (resolveAnchor = resolve));
    await confirm(floor);
    await step(8);
    check(g.count === 1 && g.ready && !f.anchors.size, 'delayed optional anchor');
    resolveAnchor();
    f.anchorDelay = null;
    await step(3);
    check(g.ready && f.anchors.size === 1, 'anchor arrives');
    await click('remove');
    f.reset(next, true);
    await step(9);
    await click('undo');
    await step(9);
    check(g.ready && Math.abs(w.item(0, 3) - next[3]) < 0.001, 'undo after reset');
    await click('remove');
    f.anchorDelay = new Promise((resolve) => (resolveAnchor = resolve));
    await confirm(floor);
    await step(105);
    const deleted = f.deletes;
    resolveAnchor();
    f.anchorDelay = null;
    await step(3);
    check(g.ready && f.deletes === deleted + 1, 'late anchor discarded');
    await f.session.end();

    f.origin = [0, 0, 0, 0];
    f.focus = floor;
    await begin();
    await step(3);
    const motion = holdReads();
    const moving = [0.04, 0.08, 0.12].map((x) => {
      f.focus = [x, 0, 0];
      return step(1, 1000 / 30);
    });
    motion.restore();
    const ring = motion.hits.at(-1).slice(0, 3);
    check(ring[0] > 0.1 && (await f.read()).sum > 0, 'moving ring visible before readback');
    await click();
    for (const release of motion.reads.reverse()) release();
    await Promise.all(moving);
    await step();
    check(
      g.count === 1 && ring.every((v, i) => Math.abs(w.item(0, i) - v) < 0.001),
      'placement missed moving ring ' + ring[0] + ' at ' + w.item(0, 0),
    );
    const movingTap = { ringX: ring[0], chestX: w.item(0, 0) };
    await click('undo');
    await step(3);
    const clear = holdReads();
    const support = step();
    clear.restore();
    await click();
    f.session.depthActive = false;
    await step();
    check(!g.count && g.pending, 'gap overtook pending depth');
    clear.reads[0]();
    await support;
    await step();
    check(g.count === 1, 'clear tap lost during short depth gap');
    await f.session.end();

    document.querySelector('#count').value = '2';
    // A collected chest still provides evidence against a displaced active anchor.
    async function conflictingAnchors(depth, initialFrames) {
      f.origin = [0, 0, 0, 0];
      f.ungranted = !depth;
      f.depth = 'floor';
      await begin();
      const original = f.session;
      await confirm(floor);
      await confirm([0.8, 0, 0]);
      await step(9);
      await click();
      await step();
      await click();
      f.depth = 'far';
      await step(9);
      check(visible() === 2 && (g.xr.depthMode === 'enabled') === depth, 'second chest visible');
      await click();
      await step(67);
      f.focus = floor;
      await step(9);
      check(visible() === 1 && w.status(5) === 1 && f.anchors.size === 2, 'first chest remaining');
      const time = w.status(6);
      const [firstAnchor, collectedAnchor] = f.anchors;
      const x = firstAnchor.anchorSpace[0];
      f.reset([1, 0, 0, 0], false);
      firstAnchor.anchorSpace[0] = x + 0.15;
      for (const [tracked, frames] of [
        [true, initialFrames],
        [false, 9],
        [true, 9],
      ]) {
        if (tracked) f.anchors.add(collectedAnchor);
        else f.anchors.delete(collectedAnchor);
        for (let i = 0; i < frames; i++) {
          await step();
          check(
            !g.ready &&
              !visible() &&
              !g.objects().length &&
              w.status(5) === 1 &&
              w.status(6) === time,
            `anchor conflict, initialFrames=${initialFrames}, X=${w.item(0, 0)}, depth=${depth}`,
          );
          await dark();
        }
      }
      firstAnchor.anchorSpace[0] = x;
      await step(9);
      check(
        g.ready &&
          visible() === 1 &&
          Math.abs(w.item(0, 0) - 1) < 0.001 &&
          Math.abs(w.item(1, 0) - 1.8) < 0.001 &&
          w.status(5) === 1 &&
          w.status(6) > time &&
          g.xr.session === original &&
          (await f.read()).sum > 0,
        'failed to reacquire corrected anchors with depth ' + depth,
      );
      await original.end();
    }
    for (const depth of [true, false]) {
      // The witness disappears either before or after source selection.
      await conflictingAnchors(depth, 1);
      await conflictingAnchors(depth, 9);
    }

    // One verified anchor must keep the reference-only chest aligned even
    // after the anchor's own chest has been collected.
    const recovery = [];
    for (const depth of [true, false]) {
      f.origin = [0, 0, 0, 0];
      f.ungranted = !depth;
      f.depth = 'floor';
      await begin();
      const original = f.session;
      await confirm(floor);
      f.rejectAnchors = true;
      await confirm([0.8, 0, 0]);
      await step(30);
      f.rejectAnchors = false;
      check(f.anchors.size === 1 && g.xr.anchors.get(2)?.referenceOnly, 'mixed anchors');
      await click();
      await step();
      await click();
      f.depth = 'far';
      for (const [found, drift, origin] of [
        [0, 0.12, first],
        [1, 0.24, next],
      ]) {
        const x = found * 0.8;
        f.focus = [x, 0, 0];
        await step(9);
        check(visible() === found + 1 && (g.xr.depthMode === 'enabled') === depth, 'before drift');
        const time = w.status(6);
        f.reset(origin, false);
        f.drift = drift;
        await step(2);
        await dark();
        f.drift = 0;
        for (let i = 0; i < 4; i++) {
          await step();
          await dark();
          check(!g.ready && !visible() && w.status(6) === time, 'unstable map revealed');
        }
        await step(26);
        const [tx, ty, tz, a] = origin;
        const offset = Math.hypot(
          w.item(found, 0) - tx - x * Math.cos(a),
          w.item(found, 1) - ty,
          w.item(found, 2) - tz + x * Math.sin(a),
        );
        check(
          g.ready &&
            visible() === found + 1 &&
            offset < 0.001 &&
            Math.abs(w.item(found, 3) - a) < 0.001 &&
            (await f.read()).sum > 0 &&
            g.xr.session === original &&
            f.anchors.size === 1 &&
            w.status(5) === found &&
            w.status(6) > time,
          'failed to reacquire after drift ' + drift + ' with depth ' + depth,
        );
        recovery.push({ depth, found, drift, offset });
        await click();
        await step(67);
      }
      check(g.phase === 'done', 'mixed anchor completion');
      await original.end();
    }
    document.querySelector('#count').value = '1';
    const withoutDepth = [];
    for (const reason of [
      'unsupported',
      'ungranted',
      'missing',
      'invalid',
      'rejectedAnchors',
      'early',
    ]) {
      f.origin = [0, 0, 0, 0];
      f.unsupported = reason === 'unsupported';
      f.rejectAnchors = reason === 'rejectedAnchors';
      f.noAnchors = !f.rejectAnchors && reason !== 'ungranted';
      f.ungranted = reason === 'ungranted' || f.rejectAnchors;
      f.planeOnly = reason === 'unsupported';
      f.focus = floor;
      f.depth = reason === 'invalid' ? 'invalid' : 'missing';
      const before = f.depthReads;
      const attempts = f.rebuilds;
      await begin();
      const original = f.session,
        reference = f.space;
      await step(2);
      check(g.target && g.ready && g.phase === 'hide', 'immediate ' + reason);
      check(f.planeOnly ? !f.types : f.types.join() === 'plane,point', 'source types');
      if (reason === 'ungranted') {
        // The new floor passes the wall cutoff, but the frozen tap is behind both.
        f.depth = 'floor';
        f.distance = 2.5;
        f.elevation = 0.35;
        await step(9);
        const nearer = (d) => [0, d * Math.sin(f.elevation), d * Math.cos(f.elevation)];
        await click();
        f.hitPoint = nearer(0.2);
        f.extra = nearer(0.29);
        await step();
        check(
          !g.pending && !g.count && !f.anchors.size && f.rebuilds === attempts,
          'frozen tap behind nearer intersections',
        );
        f.hitPoint = f.extra = f.distance = f.elevation = undefined;
        await step(9);
      }
      if (f.unsupported) {
        // Keep the camera fixed. Only the intersection along its ray changes.
        f.depth = 'floor';
        await step(9);
        check(g.target, 'no-depth floor before nearer hit');
        f.hitPoint = [0, 0.42 * Math.sin(0.83), 0.42 * Math.cos(0.83)];
        f.slope = 0.55;
        await step();
        await expectBlocked('placed behind nearer sloped surface');
        f.hitPoint = f.slope = undefined;
        await step();
        f.noHit = true;
        await step(3);
        check(g.target, 'brief no-depth dropout');
        f.noHit = false;
      }
      await click();
      await step();
      check(g.count === 1, 'first placement ' + reason);
      if (f.unsupported || f.ungranted)
        check(f.depthReads === before, 'queried unavailable sensor');
      else check(g.xr.depthMode === 'probing', 'background probe');
      if (reason !== 'early') await step(105);
      if (f.rejectAnchors) check(f.rebuilds - attempts === 4 && g.ready, 'bounded retries');
      await click();
      await step(2);
      await dark();
      check(
        g.phase === 'pass' &&
          g.xr.depthMode === 'off' &&
          document.body.innerText.includes('Furniture'),
        'no-depth handoff',
      );
      const reads = f.depthReads;
      f.focus = exchange;
      await step(9);
      await click();
      f.depth = 'near';
      f.focus = floor;
      await step(9);
      check(
        visible() === 1 &&
          (await f.read()).sum > 0 &&
          original === g.xr.session &&
          reference === g.xr.space,
        'no-depth seek',
      );
      if (f.unsupported) {
        await rollAndCadence();
        await viewerJitter();
      }
      await retainedLoss();
      f.reset(first, true);
      await step(9);
      check(visible() === 1 && Math.abs(w.item(0, 0) - first[0]) < 0.001, 'known reset');
      if (!f.noAnchors && !f.rejectAnchors) {
        f.reset(next, false);
        await step(9);
        check(visible() === 1 && !g.unmapped, 'no-depth anchor recovery');
      }
      await delayedTap('collect without depth', () => g.phase === 'open' && w.status(5) === 1);
      await step(67);
      check(g.phase === 'done', 'no-depth completion');
      await click();
      check(g.phase === 'hide' && !g.count && f.depthReads === reads, 'no-depth replay');
      if (f.noAnchors) {
        f.depth = 'floor';
        await confirm(floor);
        await unknown();
      }
      withoutDepth.push(reason);
      await original.end();
    }
    f.planeOnly = f.ungranted = f.unsupported = f.rejectAnchors = false;
    f.origin = [0, 0, 0, 0];
    f.focus = floor;
    f.depth = 'floor';
    for (const timing of ['no tap', 'during probe', 'after fallback']) {
      const fallback = timing === 'after fallback';
      f.noAnchors = !fallback;
      const attempts = f.rebuilds;
      await begin();
      f.session.depthActive = false;
      // In the fallback case the last probe is still in flight at three seconds.
      await step(fallback ? 99 : 3);
      check(g.target && g.xr.depthMode === 'probing', 'hit before first sensor frame');
      f.session.depthActive = f.blocked = true;
      const firstDepth = holdReads();
      const firstBlocker = step();
      firstDepth.restore();
      f.session.depthActive = false;
      await step();
      if (fallback) {
        check(g.xr.depthMode === 'off', 'probe still active during tap');
        // The timeout frame requested depth. Submit a hit-only frame before tapping.
        await step();
      }
      if (timing !== 'no tap') {
        await click();
        await step();
        check(!g.count && g.pending && f.rebuilds === attempts, 'tap overtook depth ' + timing);
      }
      firstDepth.reads[0]();
      await firstBlocker;
      await expectBlocked('startup gap superseded first blocker');
      f.session.depthActive = true;
      f.blocked = false;
      await step();
      if (fallback) await expectBlocked('unmeasured floor cleared delayed veto');
      else check(g.target && !g.count, 'clear support after startup gap');
      await f.session.end();
    }
    // A stale startup result cannot change the negotiated hunt mode.
    f.noAnchors = true;
    f.depth = 'floor';
    await begin();
    const pendingProbe = holdReads();
    const probeFrame = step();
    pendingProbe.restore();
    f.session.depthActive = false;
    await step(4);
    check(g.target && g.xr.depthMode === 'probing', 'slow read must not block hiding');
    await click();
    await step(105);
    check(g.count === 1 && g.xr.depthMode === 'off', 'probe deadline');
    pendingProbe.reads[0]();
    await probeFrame;
    check(g.xr.depthMode === 'off', 'expired readback restored depth');
    await f.session.end();
    for (const format of ['unsigned-short', 'luminance-alpha', 'float32']) {
      f.format = format;
      f.focus = [0, 0.74, 0];
      f.gpu = format === 'float32';
      f.depth = 'missing';
      await begin();
      await step(8);
      check(g.target && g.xr.depthMode === 'probing', 'missing depth at startup');
      f.depth = 'floor';
      await step(9);
      check(g.xr.depthMode === 'enabled', 'late depth');
      f.session.depthActive = false;
      await step(3);
      check(g.ready && g.target, 'brief missing sensor');
      await step(6);
      check(g.ready && !g.target, 'bounded depth gap');
      f.session.depthActive = true;
      f.noise = true;
      await step(4);
      check(g.ready && g.target, 'noisy ' + format);
      f.noise = false;
      f.noHit = true;
      await step(5);
      check(g.target, '150 ms dropout');
      await step(3);
      check(!g.target, 'expired dropout');
      f.noHit = false;
      await step(2);
      await click();
      f.patch = 60;
      await step();
      f.patch = undefined;
      check(g.count === 1 && Math.abs(w.item(0, 1) - 0.74) < 0.001, 'sparse tabletop ' + format);
      f.depth = 'far';
      await step(9);
      check((await f.read()).sum > 0, 'visible ' + format);
      f.depth = 'near';
      await step(2);
      await dark();
      if (!f.gpu) await f.session.end();
    }
    g.device.destroy();
    await g.device.lost;
    await new Promise(requestAnimationFrame);
    check(g.lost && !g.xr.session && f.cancels === f.sources, 'device loss');
    return {
      latencyMs,
      movingTap,
      recovery,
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
