import { graphName } from './graph.js';
import { lighting } from './lighting.js';
import { mineral } from './mineral.js';
async function resource(name) {
  const response = await fetch(name);
  if (!response.ok) throw Error(`Could not load ${name}`);
  return response;
}

async function geometry(fixture) {
  let visibility = false;
  try {
    const name = fixture ? 'box' : 'build';
    const bytes = await (await resource('scene.wasm')).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes);
    const w = instance.exports;
    w._initialize();
    const count = w[name]();
    const opaque = w.opaque(),
      room = w.room(),
      glass = w.glass();
    const countCells = w.cell_count();
    visibility = true;
    const links = new Uint32Array(await (await resource(graphName(w, count))).arrayBuffer());
    if (
      links[0] !== w.cell_count() + 1 ||
      links[w.cell_count()] !== links.length ||
      !(fixture
        ? count === room && count === opaque
        : 0 < opaque && opaque < room && room < glass && glass + 6 === count)
    )
      throw Error('Invalid scene ranges');
    for (let i = 0; i < countCells; i++) {
      const pairs = links[i + 1] - links[i];
      if (pairs < 0 || pairs > 32) throw Error('Invalid visibility row');
    }
    return {
      wasm: w,
      fixture,
      links,
      cells: new Uint8Array(w.memory.buffer, w.surfels(), w.cell_count() * 48),
      charts: new Uint32Array(w.memory.buffer, w.layout(), (room / 6 + (fixture ? 0 : 1)) * 4),
      count,
      opaque,
      room,
      glass,
      vertices: new Float32Array(w.memory.buffer, w.vertices(), count * 8),
      planes: new Float32Array(w.memory.buffer, w.planes(), 96),
    };
  } catch (cause) {
    if (visibility)
      throw Error('Could not load the lighting data. Reload to try again.', { cause });
    throw Error(
      'The WebAssembly scene could not be built. Check your connection and WebAssembly support.',
      { cause },
    );
  }
}

function halton(i, base) {
  let value = 0,
    f = 1;
  while (i) {
    f /= base;
    value += f * (i % base);
    i = Math.floor(i / base);
  }
  return value - 0.5;
}

// One outstanding asynchronous read at most. Frames never wait on profiling.
function profiler(device) {
  if (!device.features.has('timestamp-query')) return;
  const querySet = device.createQuerySet({ type: 'timestamp', count: 8 });
  const resolve = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const read = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  let busy = false;
  return {
    writes(i) {
      if (!busy) return { querySet, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 };
    },
    resolve(encoder) {
      if (busy) return;
      encoder.resolveQuerySet(querySet, 0, 8, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 64);
    },
    collect(updating) {
      if (busy) return;
      busy = true;
      this.pending = read
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const data = new BigUint64Array(read.getMappedRange());
          this.ms = [0, 2, 4].map((i) => Number(data[i + 1] - data[i]) / 1e6);
          if (updating) this.giMs = Number(data[7] - data[6]) / 1e6;
          read.unmap();
        })
        .catch(() => {
          this.ms = undefined;
        })
        .finally(() => {
          busy = false;
        });
    },
  };
}

const center = [0, 2.96, 0];
const cube = [
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  [
    [-1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, -1],
  ],
  [
    [0, -1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, -1],
    [-1, 0, 0],
    [0, 1, 0],
  ],
];

export async function renderer(canvas, fail, fixture = false) {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (!adapter)
    throw Error(
      'WebGPU is unavailable. A WebGPU-capable browser and graphics device are required.',
    );
  const requiredFeatures = adapter.features.has('timestamp-query') ? ['timestamp-query'] : [];
  const device = await adapter.requestDevice({ requiredFeatures }).catch(() => {
    throw Error('Could not start the WebGPU device. Reload to try again.');
  });
  device.lost.then(() => fail(Error('WebGPU device lost. Reload to try again.')));
  device.onuncapturederror = (event) =>
    fail(Error('WebGPU rendering failed. ' + event.error.message));
  const context = canvas.getContext('webgpu');
  if (
    !context ||
    device.limits.maxTextureDimension2D < 4096 ||
    device.limits.maxColorAttachments < 2
  )
    throw Error('The WebGPU device does not support the required render targets.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({
    device,
    format,
    alphaMode: 'opaque',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const [mesh, hall, transport] = await Promise.all([
    geometry(fixture),
    resource('hall.wgsl').then((r) => r.text()),
    resource('transport.wgsl').then((r) => r.text()),
  ]);
  const code = hall + '\n' + transport;
  const module = device.createShaderModule({ code });
  const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (errors.length) throw Error(errors.map((m) => m.lineNum + ' ' + m.message).join('\n'));
  const timer = profiler(device);
  const hdr = 'rgba16float',
    depth = 'depth24plus';
  const layout = {
    arrayStride: 32,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x4' },
      { shaderLocation: 1, offset: 16, format: 'float32x4' },
    ],
  };
  function pipeline(vertex, fragment, colors = [hdr]) {
    const screen = vertex === 'fullscreen';
    return device.createRenderPipelineAsync({
      label: fragment || vertex,
      layout: 'auto',
      vertex: { module, entryPoint: vertex, buffers: screen ? [] : [layout] },
      fragment: fragment && {
        module,
        entryPoint: fragment,
        targets: colors.map((format) => ({ format })),
      },
      depthStencil: screen
        ? undefined
        : { format: depth, depthCompare: 'less', depthWriteEnabled: true },
    });
  }
  const [light, stone, glass, water, film] = await Promise.all([
    pipeline('lightVertex'),
    pipeline('project', 'stone'),
    pipeline('project', 'glass'),
    pipeline('project', 'water'),
    pipeline('fullscreen', 'finish', [format, hdr]),
  ]);
  const { queue } = device;
  function buffer(size, usage = GPUBufferUsage.UNIFORM, data) {
    const b = device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    if (data) queue.writeBuffer(b, 0, data);
    return b;
  }
  const vertices = buffer(mesh.vertices.byteLength, GPUBufferUsage.VERTEX, mesh.vertices);
  const planes = { buffer: buffer(384, GPUBufferUsage.UNIFORM, mesh.planes) };
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'nearest',
  });
  const compare = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    compare: 'less-equal',
  });
  function texture(size, format = hdr) {
    return device.createTexture({
      size,
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
  }
  const rock = mineral(device);
  const repeat = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const shadow = texture([1536, 1536], depth).createView();
  const probe = device.createTexture({
    size: [256, 256, 6],
    format: hdr,
    mipLevelCount: 7,
    usage:
      GPUTextureUsage.RENDER_ATTACHMENT |
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.STORAGE_BINDING,
  });
  const empty = texture([1, 1, 6]).createView({ dimension: 'cube' });
  const environment = probe.createView({ dimension: 'cube' });
  const faces = cube.map((_, baseArrayLayer) =>
    probe.createView({ dimension: '2d', mipLevelCount: 1, baseArrayLayer, arrayLayerCount: 1 }),
  );
  const faceDepth = texture([256, 256], depth).createView();
  function group(pipe, bindings) {
    return device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: Object.entries(bindings).map(([binding, resource]) => ({
        binding: Number(binding),
        resource,
      })),
    });
  }
  const cameraBuffer = () => ({ buffer: buffer(128) });
  const prior = cameraBuffer();
  const primary = cameraBuffer();
  const gi = await lighting(device, module, mesh, primary, shadow, compare, probe, group, buffer);
  const surfaces = { 12: gi.charts, 13: gi.atlas, 14: gi.floor };
  function camera(uniform = cameraBuffer(), capture = false) {
    return {
      uniform,
      room: group(stone, {
        0: uniform,
        1: shadow,
        2: compare,
        3: sampler,
        4: capture ? empty : environment,
        10: rock,
        11: repeat,
        ...surfaces,
      }),
      gem: group(glass, { 0: uniform, 3: sampler, 4: environment, 5: planes, 12: gi.charts }),
    };
  }
  const main = camera(primary),
    reflection = camera(),
    probes = cube.map(() => camera(undefined, true));
  const lightGroup = group(light, { 0: main.uniform });
  let width,
    height,
    samples = 0,
    cachedSun,
    cachedDispersion,
    cachedMode,
    cachedLimit,
    builds = 0;
  // Image validity is independent of both the GI cache and stationary sample count.
  const pauseFrames = 2;
  let lastCamera,
    motionFrames = 0,
    stillFrames = 0,
    target = 0;
  function resetHistory() {
    lastCamera = undefined;
    stillFrames = motionFrames = samples = 0;
  }
  let color, mirrored, mirrorDepth, poolGroup, filmGroups, bindFilm, preview;
  const targets = [];
  function resize(size) {
    for (const tex of targets) tex.destroy();
    targets.length = 0;
    preview = undefined;
    [width, height] = size;
    canvas.width = width;
    canvas.height = height;
    function allocate(dim, format) {
      const tex = texture(dim, format);
      targets.push(tex);
      return tex.createView();
    }
    const half = size.map((x) => Math.ceil(x / 2));
    color = allocate(size);
    const depths = [allocate(size, depth), allocate(size, depth)];
    mirrored = allocate(half);
    mirrorDepth = allocate(half, depth);
    poolGroup = group(water, {
      0: main.uniform,
      1: shadow,
      2: compare,
      3: sampler,
      6: mirrored,
      ...surfaces,
    });
    const history = [allocate(size), allocate(size)];
    // The preview is allocated only after motion. Until then the shader skips this binding.
    bindFilm = (snapshot = color) =>
      history.map((output, i) => ({
        output,
        depth: depths[i],
        bind: group(film, {
          0: main.uniform,
          1: shadow,
          2: compare,
          7: color,
          8: history[1 - i],
          9: depths[i],
          15: prior,
          25: depths[1 - i],
          26: snapshot,
        }),
      }));
    filmGroups = bindFilm();
    resetHistory();
  }
  function draw(size, view, changed, profile = false) {
    if (size[0] !== width || size[1] !== height) resize(size);
    const mode = view.gi || 0;
    const limit = mode === 1 ? 1 : Math.max(1, Math.min(8, view.bounces || 4));
    const update =
      cachedSun !== view.sun ||
      cachedDispersion !== view.dispersion ||
      cachedMode !== mode ||
      (cachedLimit !== limit && gi.bounces > limit);
    const advancing = update || gi.bounces < limit;
    const timing = profile || advancing ? timer : undefined;
    const capture =
      update ||
      (advancing && gi.bounces + 1 === limit) ||
      (cachedLimit !== limit && gi.bounces === limit);
    cachedLimit = limit;
    if (advancing || capture) resetHistory();
    const old = lastCamera;
    const distance = old ? Math.hypot(...view.eye.map((x, i) => x - old.eye[i])) : 0;
    const turn = old ? Math.hypot(view.yaw - old.yaw, view.pitch - old.pitch) : 0;
    const moving = distance > 0 || turn > 0;
    // The first draw leaving reprojection starts a fresh stationary exposure.
    samples = changed || moving || motionFrames ? 1 : samples + 1;
    // Pointer updates can skip draws. Hold the Halton phase during short pauses
    // so the next camera step still visits the next point in the sequence.
    if (moving) {
      stillFrames = 0;
      motionFrames = distance <= 0.5 && turn <= 0.22 ? motionFrames + 1 : 0;
    } else if (motionFrames) {
      stillFrames++;
      if (stillFrames > pauseFrames) motionFrames = 0;
    } else if (changed || samples >= 16) {
      stillFrames = 0;
    }
    const reuse = motionFrames > 0;
    // Save the centered, filtered display once per stop. Keep the HDR films
    // independent so even an interrupted exposure never accumulates the fade.
    const savePreview = reuse && stillFrames === pauseFrames;
    if (savePreview && !preview) {
      preview = device.createTexture({
        size,
        format,
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
      });
      targets.push(preview);
      filmGroups = bindFilm(preview.createView());
    }
    target = 1 - target;
    const { output, bind, depth: z } = filmGroups[target];
    if (reuse) queue.writeBuffer(prior.buffer, 0, old.uniform);
    const angle = (view.sun * Math.PI) / 180;
    const sun = [-0.84 * Math.cos(angle), 0.542586, 0.84 * Math.sin(angle)];
    const yaw = view.yaw,
      pitch = view.pitch;
    const sy = Math.sin(yaw),
      cy = Math.cos(yaw),
      sp = Math.sin(pitch),
      cp = Math.cos(pitch);
    const basis = [
      [sy * cp, sp, -cy * cp],
      [cy, 0, sy],
      [-sy * sp, cp, cy * sp],
    ];
    const focal = 2 * Math.min(height, width * 1.12);
    const phase = reuse ? ((motionFrames - 1) % 16) + 1 : samples;
    // Ease the raster sample back to pixel center while filtering stays active.
    const amplitude = reuse ? 1.4 * (1 - stillFrames / pauseFrames) : 2;
    const jitter =
      !reuse && samples === 1
        ? [0, 0]
        : [(amplitude * halton(phase, 2)) / width, (amplitude * halton(phase, 3)) / height];
    function write(cam, eye, [forward, right, up], fixed = false) {
      const data = new Float32Array([
        ...eye,
        view.dispersion,
        ...forward,
        samples,
        ...right,
        fixed ? 1 : focal / width,
        ...up,
        fixed ? 1 : focal / height,
        ...sun,
        phase,
        ...(fixed ? [0, 0] : jitter),
        width,
        height,
        mode,
        Number(fixture),
        Number(fixed),
        mesh.glass,
        motionFrames,
        Number(stillFrames > pauseFrames),
        0,
        0,
      ]);
      queue.writeBuffer(cam.uniform.buffer, 0, data);
      if (cam === main) lastCamera = { eye: [...eye], yaw, pitch, uniform: data };
    }
    const flip = ([x, y, z]) => [x, -y, z];
    write(main, view.eye, basis);
    write(reflection, flip(view.eye), basis.map(flip));
    const encoder = device.createCommandEncoder();
    const attachment = (view) => ({
      view,
      loadOp: 'clear',
      clearValue: mode === 2 || fixture ? [0, 0, 0, 0] : [0.12, 0.21, 0.26, 0],
      storeOp: 'store',
    });
    function begin(output, depthView, index) {
      const pass = encoder.beginRenderPass({
        colorAttachments: output ? [attachment(output)] : [],
        depthStencilAttachment: {
          view: depthView,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: depthView === z || depthView === shadow ? 'store' : 'discard',
        },
        timestampWrites: index === undefined ? undefined : timing?.writes(index),
      });
      pass.setVertexBuffer(0, vertices);
      return pass;
    }
    function batch(pass, pipe, bind, start, end) {
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bind);
      pass.draw(end - start, 1, start);
    }
    if (cachedSun !== view.sun) {
      const pass = begin(null, shadow);
      batch(pass, light, lightGroup, 0, mesh.opaque);
      if (!fixture) pass.draw(mesh.glass - mesh.room, 1, mesh.room);
      pass.end();
    }
    if (advancing) gi.advance(encoder, update, sun, view.dispersion, timing?.writes(6));
    if (capture) {
      cachedMode = mode;
      cachedSun = view.sun;
      cachedDispersion = view.dispersion;
    }
    if (capture && !fixture) {
      builds++;
      probes.forEach((cam, i) => {
        write(cam, center, cube[i], true);
        const pass = begin(faces[i], faceDepth);
        batch(pass, stone, cam.room, 0, mesh.room);
        pass.draw(6, 1, mesh.glass);
        pass.end();
      });
      gi.filter(encoder);
    }
    // Project the pool's four corners. If it crosses the near plane,
    // keep the conservative full mirror. Allow for ripples and jitter.
    function mirrorBounds() {
      const w = Math.ceil(width / 2),
        h = Math.ceil(height / 2);
      let left = w,
        top = h,
        right = 0,
        bottom = 0;
      for (const x of [-3.5, 3.5])
        for (const z of [-6.5, 6.5]) {
          const project = ([a, b, c]) =>
            a * (x - view.eye[0]) - b * view.eye[1] + c * (z - view.eye[2]);
          const d = project(basis[0]);
          if (d <= 0.04) return [0, 0, w, h];
          const u = w * 0.5 * (1 + (project(basis[1]) * focal) / (width * d));
          const v = h * 0.5 * (1 - (project(basis[2]) * focal) / (height * d));
          left = Math.min(left, Math.floor(u - w * 0.006 - 2));
          right = Math.max(right, Math.ceil(u + w * 0.006 + 2));
          top = Math.min(top, Math.floor(v - h * 0.017 - 2));
          bottom = Math.max(bottom, Math.ceil(v + h * 0.017 + 2));
        }
      left = Math.max(0, left);
      top = Math.max(0, top);
      return [left, top, Math.min(w, right) - left, Math.min(h, bottom) - top];
    }
    function hall(cam, output, depthView, index) {
      const pass = begin(output, depthView, index);
      if (cam === reflection) {
        const bounds = mirrorBounds();
        if (bounds[2] <= 0 || bounds[3] <= 0) {
          pass.end();
          return;
        }
        pass.setScissorRect(...bounds);
      }
      batch(pass, stone, cam.room, 0, mesh.room);
      if (!fixture) batch(pass, glass, cam.gem, mesh.room, mesh.glass);
      if (!fixture && cam === main) batch(pass, water, poolGroup, mesh.glass, mesh.count);
      pass.end();
    }
    if (!fixture) hall(reflection, mirrored, mirrorDepth, 0);
    hall(main, color, z, 2);
    const display = context.getCurrentTexture();
    const pass = encoder.beginRenderPass({
      colorAttachments: [attachment(display.createView()), attachment(output)],
      timestampWrites: timing?.writes(4),
    });
    batch(pass, film, bind, 0, 3);
    pass.end();
    if (savePreview) encoder.copyTextureToTexture({ texture: display }, { texture: preview }, size);
    timing?.resolve(encoder);
    queue.submit([encoder.finish()]);
    timing?.collect(advancing);
    return samples;
  }
  return {
    draw,
    resetHistory,
    get motionFrames() {
      return motionFrames;
    },
    gi,
    async readLighting() {
      const data = device.createBuffer({
        size: gi.field.size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(gi.field, 0, data, 0, data.size);
      queue.submit([encoder.finish()]);
      await data.mapAsync(GPUMapMode.READ);
      const values = new Float32Array(data.getMappedRange()).slice();
      data.destroy();
      return {
        values,
        cells: new Float32Array(mesh.cells.buffer, mesh.cells.byteOffset, mesh.cells.length / 4),
      };
    },
    timer,
    queue,
    adapter: adapter.info,
    triangles: mesh.count / 3,
    get builds() {
      return builds;
    },
  };
}
