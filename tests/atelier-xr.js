// Installed before main.js in a dedicated Playwright tab. The session, sensor
// readings and poses are synthetic. Textures, pipelines, shaders and input
// handlers belong to the same device and application as the studio.
export function installXR({ rejectDevice = false } = {}) {
  const state = (window.fixture = {
    ends: 0,
    cancels: 0,
    deletes: 0,
    descriptors: 0,
    views: 0,
    frames: 0,
  });
  const gpu = navigator.gpu;
  const request = gpu.requestAdapter.bind(gpu);
  Object.defineProperty(gpu, 'requestAdapter', {
    value: async (opts) => {
      state.compatible = opts?.xrCompatible;
      const adapter = await request();
      if (rejectDevice && opts?.xrCompatible) {
        adapter.requestDevice = async () => {
          state.deviceRejected = true;
          throw new Error('XR device unavailable');
        };
      }
      return adapter;
    },
  });
  const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  class Session extends EventTarget {
    domOverlayState = state.noOverlay ? null : { type: 'screen' };
    visibilityState = 'visible';
    environmentBlendMode = state.blend ?? 'alpha-blend';
    depthUsage = 'cpu-optimized';
    requestReferenceSpace(name) {
      return Object.assign(new EventTarget(), { name });
    }
    requestHitTestSource({ space }) {
      state.viewer = space.name;
      return {
        cancel() {
          state.cancels++;
        },
      };
    }
    requestLightProbe() {
      return state.missing
        ? Promise.reject(new Error('Unavailable'))
        : Promise.resolve({ probeSpace: {} });
    }
    updateRenderState({ layers }) {
      state.layer = layers[0];
    }
    requestAnimationFrame(callback) {
      state.callback = callback;
    }
    async end() {
      this.dispatchEvent(new Event('end'));
      state.ends++;
      state.callback = null;
      state.color?.destroy();
      state.z?.destroy();
    }
  }
  Object.defineProperty(navigator, 'xr', {
    value: {
      async isSessionSupported(mode) {
        return mode === 'immersive-ar';
      },
      async requestSession(mode, opts) {
        state.mode = mode;
        state.required = opts.requiredFeatures;
        state.optional = opts.optionalFeatures;
        state.overlay = opts.domOverlay?.root;
        state.depthOptions = opts.depthSensing;
        if (state.deny) throw new DOMException('denied', 'NotAllowedError');
        if (state.unsupported) throw new DOMException('unsupported', 'NotSupportedError');
        if (state.defer) await new Promise((resolve) => (state.resume = resolve));
        return (state.session = new Session());
      },
    },
  });
  window.XRGPUBinding = class {
    constructor(session, device) {
      if (session !== state.session) throw Error('wrong session');
      state.device = device;
    }
    getPreferredColorFormat() {
      return 'rgba8unorm';
    }
    createProjectionLayer(options) {
      if (state.fail) throw Error('No layer');
      state.config = options;
      const make = (format) =>
        state.device.createTexture({
          size: [192, 128, 2],
          format,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });
      state.color = make(options.colorFormat);
      state.z = make(options.depthStencilFormat);
      return {};
    }
    getDepthInformation() {
      return state.depth;
    }
    getViewSubImage(layer, view) {
      if (layer !== state.layer) throw Error('wrong layer');
      state.views++;
      return {
        colorTexture: state.color,
        depthStencilTexture: state.z,
        viewport: { x: 8, y: 4, width: 176, height: 120 },
        getViewDescriptor() {
          state.descriptors++;
          return { dimension: '2d', baseArrayLayer: view.index, arrayLayerCount: 1 };
        },
      };
    }
  };
  state.x = -0.48;
  state.frame = {
    getViewerPose(space) {
      if (space.name !== 'local') throw Error('wrong reference space');
      if (state.lost) return null;
      return { views: state.eyes, emulatedPosition: state.emulated };
    },
    getDepthInformation() {
      return state.depth;
    },
    getLightEstimate() {
      return state.estimate;
    },
    getPose(space) {
      const matrix = identity();
      matrix[12] = state.x;
      matrix[13] = 0.4;
      matrix[14] = 1;
      return {
        transform: {
          matrix,
          position: { x: state.adjusted ?? state.x, y: 0, z: 0 },
          inverse: { matrix: identity() },
        },
      };
    },
    getHitTestResults() {
      if (state.noHit) return [];
      const matrix = identity();
      if (state.wall) matrix[5] = 0;
      if (state.yaw) {
        matrix[0] = matrix[10] = Math.cos(state.yaw);
        matrix[8] = Math.sin(state.yaw);
        matrix[2] = -matrix[8];
      }
      return [
        {
          getPose: () => ({ transform: { matrix, position: { x: state.x, y: 0, z: 0 } } }),
          createAnchor: async () => {
            state.anchor = {
              anchorSpace: {},
              delete() {
                state.deletes++;
              },
            };
            return state.anchor;
          },
        },
      ];
    },
  };
  state.tick = () => {
    state.callback(++state.frames * 16, state.frame);
    return window.app.xr.checking;
  };
  state.select = () =>
    state.session.dispatchEvent(
      Object.assign(new Event('select'), {
        frame: state.frame,
        inputSource: { targetRaySpace: {} },
      }),
    );
  state.read = async (layer = 0) => {
    const device = state.device;
    const size = 192 * 128 * 4;
    const buffer = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer(
      { texture: state.color, origin: [0, 0, layer] },
      { buffer, bytesPerRow: 192 * 4 },
      [192, 128],
    );
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const pixels = new Uint8ClampedArray(buffer.getMappedRange()).slice();
    buffer.unmap();
    buffer.destroy();
    let solid = 0,
      shadow = 0,
      empty = 0,
      x = 0,
      tint = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3];
      if (a === 255) {
        solid++;
        tint += pixels[i] - pixels[i + 2];
      } else if (a > 0) {
        shadow++;
        x += (i / 4) % 192;
      } else empty++;
    }
    state.pixels = pixels;
    return { solid, shadow, empty, x: x / shadow, tint };
  };
  state.sensor = (mm, flip = false) => {
    const matrix = identity();
    if (flip) {
      matrix[0] = -1;
      matrix[12] = 1;
    }
    state.depth = {
      width: 16,
      height: 8,
      rawValueToMeters: 0.001,
      normDepthBufferFromNormView: { matrix },
      data: Uint16Array.from({ length: 128 }, (_, i) =>
        Array.isArray(mm) ? mm[Number(i % 16 >= 8)] : mm,
      ).buffer,
    };
  };
}

export async function exerciseXR() {
  const f = window.fixture;
  const { camera } = await import('./scene.js');
  const { app } = await import('./main.js');
  const check = (value, why) => {
    if (!value) throw Error(why);
  };
  const button = (name) => document.querySelector(name).click();
  const start = async () => {
    button('#ar');
    while (document.querySelector('#ar').disabled)
      await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const eye = (index, az, orbit = { el: 0.36, r: 3.2, target: [0, 0.38, 0] }) => {
    const {
      view,
      eye: [x, y, z],
      projection,
    } = camera({ az, ...orbit }, 176, 120);
    return {
      index,
      projectionMatrix: projection,
      transform: { position: { x, y, z }, inverse: { matrix: view } },
    };
  };
  f.eyes = [eye(0, 0), eye(1, 0.28)];
  const message = () => document.querySelector('#error').textContent;
  check(f.compatible, 'XR adapter');
  f.deny = true;
  await start();
  check(!app.ar && message().includes('denied'), 'permission denial');
  f.deny = false;
  f.unsupported = true;
  await start();
  check(!app.ar && message().includes('overlay'), 'required features unavailable');
  f.unsupported = false;
  f.blend = 'opaque';
  await start();
  check(!app.ar && message().includes('alpha'), 'opaque rejected');
  f.blend = null;
  f.noOverlay = true;
  await start();
  check(!app.xr.session && app.scene === app.studio && message().includes('overlay'), 'no overlay');
  f.noOverlay = false;
  f.fail = true;
  await start();
  check(!app.ar && message().includes('layer'), 'binding failure');
  f.fail = false;
  await start();
  check(app.ar && f.mode === 'immersive-ar' && f.viewer === 'viewer', 'session setup');
  check(
    ['webgpu', 'hit-test', 'dom-overlay'].every((k) => f.required.includes(k)) &&
      f.overlay === document.querySelector('main') &&
      ['depth-sensing', 'light-estimation', 'anchors'].every((k) => f.optional.includes(k)),
    'features',
  );
  check(
    f.depthOptions.matchDepthView &&
      f.layer.blendTextureSourceAlpha &&
      f.config.depthStencilFormat === 'depth24plus',
    'composition',
  );
  check(app.pending == null, 'choose the first piece explicitly');
  button('nav button:last-child');
  await f.tick();
  f.select();
  const checking = f.tick();
  button('#cancel');
  await checking;
  check(f.deletes === 1, 'release provisional anchor after cancellation');
  button('nav button:last-child');
  await f.tick();
  f.select();
  button('#cancel');
  button('nav button:nth-child(2)');
  await f.tick();
  check(!app.scene.items.length && app.pending === 1, 'cancel and change piece before placement');
  f.wall = true;
  await f.tick();
  f.select();
  await f.tick();
  check(!app.scene.items.length, 'reject vertical');
  f.wall = false;
  f.noHit = true;
  await f.tick();
  f.select();
  await f.tick();
  check(!app.scene.items.length, 'require hit');
  f.noHit = false;
  await f.tick();
  const place = document.querySelector('#place');
  check((await f.read()).solid > 0 && !place.disabled, 'reticle');
  f.select();
  f.x = 0.9;
  await f.tick();
  await f.tick();
  check(!app.scene.items.length && app.pending === 1, 'jump requires fresh confirmation');
  f.x = -0.48;
  await f.tick();
  button('#place');
  f.sensor(300);
  await f.tick();
  check(place.disabled && !(await f.read()).solid && !app.scene.items.length, 'occluded hit');
  f.select();
  await f.tick();
  check(place.disabled && !app.scene.items.length, 'ignore select through foreground depth');
  f.depth = null;
  await f.tick();
  check(!place.disabled && !app.scene.items.length, 'visible again requires confirmation');
  f.frame.createAnchor = async (transform, space) => {
    f.anchorPosition = transform.position.x;
    f.anchorSpace = space.name;
    return f.frame.getHitTestResults()[0].createAnchor();
  };
  f.select();
  f.x += 0.01;
  await f.tick();
  check(f.anchorPosition === -0.48 && f.anchorSpace === 'local', 'anchor at confirmed pose');
  delete f.frame.createAnchor;
  f.x = -0.48;
  await f.tick();
  const right = await f.read(1),
    left = await f.read();
  check(
    left.solid > 200 && left.shadow > 50 && left.empty > 14000 && left.solid !== right.solid,
    'tracked stereo pixels ' + JSON.stringify([left, right]),
  );
  check(
    app.scene.current[4] === 1 && Math.abs(app.scene.current[0] + 0.48) < 0.001,
    'chair placement',
  );
  // Each hit supplies only its own receiver. Neither patch may cast the
  // other piece's shadow or replace furniture where the projections overlap.
  const chair = f.pixels;
  for (const position of [[1.1, 0.71, 0], [-0.48, 0.71, 0.65]]) {
    app.scene.edit('add', 5, position);
    f.tick();
    await f.read();
    const mixed = f.pixels;
    app.scene.edit('select', 0);
    app.scene.edit('delete');
    f.tick();
    const vase = await f.read();
    check(vase.solid > 0 && vase.shadow > 0, 'elevated vase and shadow');
    let lost = 0,
      wrongShadow = 0;
    for (let i = 3; i < mixed.length; i += 4) {
      const expected = Math.max(chair[i], f.pixels[i]);
      if (expected === 255 && mixed[i] !== 255) lost++;
      if (expected < 255 && Math.abs(mixed[i] - expected) > 1) wrongShadow++;
    }
    check(
      !lost && !wrongShadow,
      `mixed heights lost ${lost} opaque pixels, changed ${wrongShadow} shadow pixels`,
    );
    app.scene.edit('undo');
    app.scene.edit('undo');
  }
  f.adjusted = -0.52;
  f.frame.trackedAnchors = new Set([f.anchor]);
  f.tick();
  check(Math.abs(app.scene.current[0] + 0.52) < 0.001, 'anchor update');
  f.frame.trackedAnchors.clear();
  f.session.visibilityState = 'hidden';
  f.session.dispatchEvent(new Event('visibilitychange'));
  const before = f.views;
  f.tick();
  f.session.visibilityState = 'visible';
  f.lost = true;
  f.tick();
  check(f.views === before, 'no views without tracking');
  f.lost = false;
  f.emulated = true;
  f.tick();
  check((await f.read()).empty === 192 * 128, 'blank emulated pose');
  f.emulated = false;
  f.tick();
  app.scene.edit('select', -1);
  f.select();
  check(app.scene.selected === 0, 'target ray picking');
  button('#move');
  f.x = 0.53;
  const originalX = app.scene.current[0];
  f.noHit = true;
  await f.tick();
  check(document.querySelector('#place').disabled, 'no placement target');
  f.select();
  f.noHit = false;
  await f.tick();
  check(app.scene.current[0] === originalX && app.pending === -1, 'ignore select without a hit');
  for (const loss of ['noHit', 'lost', 'emulated']) {
    f.select();
    f[loss] = true;
    await f.tick();
    f[loss] = false;
    await f.tick();
    check(app.scene.current[0] === originalX && app.pending === -1, 'discard select on ' + loss);
  }
  f.select();
  await f.tick();
  await f.tick();
  const moved = await f.read();
  check(
    moved.x > left.x + 20 && Math.abs(app.scene.current[0] - 0.53) < 0.001,
    'shadow follows the hit',
  );
  button('#right');
  button('#colors button:nth-child(2)');
  check(app.scene.current[3] > 0.25 && app.scene.current[5] === 1, 'AR finish and yaw');
  button('#delete');
  button('#undo');
  check(app.scene.items.length === 8, 'AR recovery');
  f.tick();
  const normal = await f.read();
  f.sensor(300);
  f.tick();
  const near = await f.read();
  check(!near.solid && !near.shadow, 'near depth hides pixels');
  f.sensor(9000);
  f.tick();
  check((await f.read()).solid === normal.solid, 'far');
  f.sensor(0);
  f.tick();
  check((await f.read()).solid === normal.solid, 'invalid');
  f.sensor([0, 300]);
  f.tick();
  const partial = await f.read();
  f.sensor([0, 300], true);
  f.tick();
  check((await f.read()).solid > partial.solid + 100, 'aligned transformed UV');
  f.session.depthUsage = 'gpu-optimized';
  button('#move');
  f.x = -0.48;
  for (const format of ['r16uint', 'r32float', 'rg8unorm']) {
    f.sensor(300);
    const texture = f.device.createTexture({
      size: [16, 8],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    f.depth.texture = texture;
    f.depth.getViewDescriptor = () => ({});
    const floats = format === 'r32float';
    f.device.queue.writeTexture(
      { texture },
      floats ? new Float32Array(128).fill(300) : f.depth.data,
      { bytesPerRow: floats ? 64 : 32 },
      [16, 8],
    );
    await f.tick();
    check(place.disabled && !(await f.read()).solid, 'GPU depth ' + format);
    texture.destroy();
  }
  f.depth = null;
  await f.tick();
  check(!place.disabled, 'GPU depth cleared');
  button('#cancel');
  f.tick();
  check((await f.read()).solid === normal.solid, 'no stale depth');
  f.estimate = {
    primaryLightDirection: { x: 1, y: 0.6, z: 0.5 },
    primaryLightIntensity: { x: 7, y: 2, z: 1 },
    sphericalHarmonicsCoefficients: [3, 0.3, 0.3, ...Array(24).fill(0)],
  };
  f.tick();
  check(app.xr.light.energy[0] > 2.5 && app.xr.light.energy[0] < 3, 'filtered transition');
  for (let i = 0; i < 25; i++) f.tick();
  const lit = await f.read();
  check(
    lit.tint > normal.tint && app.xr.light.sh[0] > 2 && app.xr.light.sun[0] > 0,
    'lighting and SH response',
  );
  check(f.views === f.descriptors, 'per-view descriptors');
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(f.pixels, 192, 128), 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  for (let i = 0; i < 128; i += 12) {
    ctx.fillStyle = i < 48 ? '#cecac1' : i % 24 ? '#b88f6c' : '#b98f70';
    ctx.fillRect(0, i, 192, 12);
  }
  const composite = canvas.toDataURL();
  const composited = ctx.getImageData(0, 0, 192, 128).data;
  check(composited[0] === 206 && composited[3] === 255, 'clear background transmitted');
  const shadowIndex = f.pixels.findIndex((a, i) => i % 4 === 3 && a > 30 && a < 200);
  check(shadowIndex > 0 && composited[shadowIndex - 3] < 184, 'shadow attenuates background');
  button('#reset');
  f.tick();
  check(!app.scene.items.length, 'reset');
  const stereo = f.eyes;
  f.eyes = [eye(0, 0, { el: 0.63, r: 2.6, target: [0.1, 0, 0] })];
  for (const kind of [0, 2, 3, 4]) {
    f.x = 0;
    button(`nav button:nth-child(${kind + 1})`);
    await f.tick();
    button('#place');
    await f.tick();
    const original = app.scene.current;
    check(original[0] === 0 && original[4] === kind, 'place at the origin');
    f.x = 0.1;
    button('#move');
    await f.tick();
    const ring = await f.read();
    check(!place.disabled && ring.solid > 0, 'reticle inside original footprint for kind ' + kind);
    button('#cancel');
    await f.tick();
    const restored = app.scene.current;
    check(
      app.pending == null && original.every((v, i) => v === restored[i]),
      'cancel preserves original pose and anchor key',
    );
    check((await f.read()).solid > ring.solid, 'cancel restores the visible piece');
    button('#move');
    await f.tick();
    button('#place');
    await f.tick();
    check(
      app.pending == null && Math.abs(app.scene.current[0] - f.x) < 0.001,
      'commit 10 cm move for kind ' + kind,
    );
    if (kind === 0) {
      app.scene.edit('add', 2, [2, 0, 0]);
      button('#move');
      await f.tick();
      check(place.disabled, 'sofa still blocks the destination when moving the table');
    }
    button('#reset');
  }
  f.eyes = stereo;
  f.x = -0.48;
  await f.session.end();
  check(!app.ar && app.scene.items.length === 48 && !app.renderer.sensor, 'restore studio');
  f.missing = true;
  for (let i = 0; i < 4; i++) {
    await start();
    f.yaw = 0.35;
    Object.defineProperty(f.session, 'depthUsage', {
      get() {
        throw Error('No depth');
      },
    });
    button('nav button:nth-child(4)');
    await f.tick();
    button('#place');
    await f.tick();
    await f.read();
    check(app.scene.current[4] === 3, 'place a lamp first using the overlay');
    check(Math.abs(app.scene.current[3] - 0.35) < 0.001, 'hit orientation');
    check(!app.xr.probe && app.scene.items.length === 8, 'optional features unavailable');
    if (i === 0) {
      f.session.dispatchEvent(new Event('squeeze'));
      check(app.pending === 4, 'controller cycles catalogue');
    }
    await start();
    check(
      !app.xr.session && !app.xr.source && !app.xr.anchors.size && !app.room.items.length,
      'session cleanup',
    );
  }
  check(f.cancels === 5 && f.deletes === 16, 'resource counts ' + f.cancels + ' ' + f.deletes);
  check(!message(), message());
  return {
    left,
    right,
    moved,
    near,
    normal,
    lit,
    composite,
    frames: f.frames,
    ends: f.ends,
    deletes: f.deletes,
  };
}
