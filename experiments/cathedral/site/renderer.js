import { mineral } from './mineral.js';
async function resource(name) {
  const response = await fetch(name);
  if (!response.ok) throw Error(`Could not load ${name}`);
  return response;
}

async function geometry() {
  try {
    const bytes = await (await resource('scene.wasm')).arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes);
    const w = instance.exports;
    w._initialize();
    const count = w.build();
    const opaque = w.opaque(),
      room = w.room(),
      glass = w.glass();
    if (!(0 < opaque && opaque < room && room < glass && glass + 6 === count))
      throw Error('Invalid scene ranges');
    return {
      count,
      opaque,
      room,
      glass,
      vertices: new Float32Array(w.memory.buffer, w.vertices(), count * 8),
      planes: new Float32Array(w.memory.buffer, w.planes(), 96),
    };
  } catch (cause) {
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
  const querySet = device.createQuerySet({ type: 'timestamp', count: 6 });
  const resolve = device.createBuffer({
    size: 48,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  });
  const read = device.createBuffer({
    size: 48,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  let busy = false;
  return {
    writes(i) {
      if (!busy) return { querySet, beginningOfPassWriteIndex: i, endOfPassWriteIndex: i + 1 };
    },
    resolve(encoder) {
      if (busy) return;
      encoder.resolveQuerySet(querySet, 0, 6, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 48);
    },
    collect() {
      if (busy) return;
      busy = true;
      this.pending = read
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const data = new BigUint64Array(read.getMappedRange());
          this.ms = [0, 2, 4].map((i) => Number(data[i + 1] - data[i]) / 1e6);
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

export async function renderer(canvas, fail) {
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
  context.configure({ device, format, alphaMode: 'opaque' });
  const [mesh, code] = await Promise.all([geometry(), resource('hall.wgsl').then((r) => r.text())]);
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
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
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
  const probe = texture([256, 256, 6]);
  const environment = probe.createView({ dimension: 'cube' });
  const faces = cube.map((_, baseArrayLayer) =>
    probe.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 }),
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
  function camera() {
    const uniform = { buffer: buffer(96) };
    return {
      uniform,
      room: group(stone, { 0: uniform, 1: shadow, 2: compare, 10: rock, 11: repeat }),
      gem: group(glass, { 0: uniform, 3: sampler, 4: environment, 5: planes }),
    };
  }
  const main = camera(),
    reflection = camera(),
    probes = cube.map(camera);
  const lightGroup = group(light, { 0: main.uniform });
  let width,
    height,
    samples = 0,
    cachedSun,
    cachedDispersion,
    builds = 0;
  let color, z, mirrored, mirrorDepth, poolGroup, filmGroups;
  const targets = [];
  function resize(size) {
    for (const tex of targets) tex.destroy();
    targets.length = 0;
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
    z = allocate(size, depth);
    mirrored = allocate(half);
    mirrorDepth = allocate(half, depth);
    poolGroup = group(water, { 0: main.uniform, 3: sampler, 6: mirrored });
    const history = [allocate(size), allocate(size)];
    filmGroups = history.map((output, i) => ({
      output,
      bind: group(film, {
        0: main.uniform,
        1: shadow,
        2: compare,
        7: color,
        8: history[1 - i],
        9: z,
      }),
    }));
    samples = 0;
  }
  function draw(size, view, changed, profile = false) {
    const timing = profile ? timer : undefined;
    if (size[0] !== width || size[1] !== height) resize(size);
    const update = cachedSun !== view.sun || cachedDispersion !== view.dispersion;
    samples = changed || update ? 1 : samples + 1;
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
    const jitter =
      samples === 1
        ? [0, 0]
        : [(2 * halton(samples, 2)) / width, (2 * halton(samples, 3)) / height];
    function write(cam, eye, [forward, right, up], fixed = false) {
      queue.writeBuffer(
        cam.uniform.buffer,
        0,
        new Float32Array([
          ...eye,
          view.dispersion,
          ...forward,
          samples,
          ...right,
          fixed ? 1 : focal / width,
          ...up,
          fixed ? 1 : focal / height,
          ...sun,
          samples,
          ...(fixed ? [0, 0] : jitter),
          width,
          height,
        ]),
      );
    }
    const flip = ([x, y, z]) => [x, -y, z];
    write(main, view.eye, basis);
    write(reflection, flip(view.eye), basis.map(flip));
    const encoder = device.createCommandEncoder();
    const attachment = (view) => ({
      view,
      loadOp: 'clear',
      clearValue: [0.12, 0.21, 0.26, 1],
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
      pass.end();
    }
    if (update) {
      cachedSun = view.sun;
      cachedDispersion = view.dispersion;
      builds++;
      probes.forEach((cam, i) => {
        write(cam, center, cube[i], true);
        const pass = begin(faces[i], faceDepth);
        batch(pass, stone, cam.room, 0, mesh.room);
        pass.draw(6, 1, mesh.glass);
        pass.end();
      });
    }
    function hall(cam, output, depthView, index) {
      const pass = begin(output, depthView, index);
      batch(pass, stone, cam.room, 0, mesh.room);
      batch(pass, glass, cam.gem, mesh.room, mesh.glass);
      if (cam === main) batch(pass, water, poolGroup, mesh.glass, mesh.count);
      pass.end();
    }
    hall(reflection, mirrored, mirrorDepth, 0);
    hall(main, color, z, 2);
    const { output, bind } = filmGroups[samples % 2];
    const pass = encoder.beginRenderPass({
      colorAttachments: [attachment(context.getCurrentTexture().createView()), attachment(output)],
      timestampWrites: timing?.writes(4),
    });
    batch(pass, film, bind, 0, 3);
    pass.end();
    timing?.resolve(encoder);
    queue.submit([encoder.finish()]);
    timing?.collect();
    return samples;
  }
  return {
    draw,
    timer,
    queue,
    adapter: adapter.info,
    triangles: mesh.count / 3,
    get builds() {
      return builds;
    },
  };
}
