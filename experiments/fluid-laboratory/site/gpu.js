async function asset(file) {
  const response = await fetch(new URL(file, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${file}`);
  return response;
}

export async function laboratory(canvas, fail, benchmark = false) {
  if (!navigator.gpu || !globalThis.WebAssembly)
    throw new Error('WebGPU and WebAssembly are required.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('No WebGPU adapter available.');
  const timing = benchmark && adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({
    requiredFeatures: timing ? ['timestamp-query'] : [],
  });
  device.lost.then(({ message }) => fail('WebGPU device lost. ' + message));
  device.onuncapturederror = (event) => fail(event.error.message);
  const context = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  const {
    instance: { exports: wasm },
  } = await WebAssembly.instantiate(await (await asset('fluid.wasm')).arrayBuffer());
  const [common, solve, surface, screen, light] = await Promise.all(
    ['common', 'solve', 'surface', 'screen', 'light'].map(async (name) =>
      (await asset(name + '.wgsl')).text(),
    ),
  );
  const module = (code) => device.createShaderModule({ code: common + code });
  const solver = module(solve);
  const drops = module(surface);
  const image = module(screen + light);
  const compute = (entryPoint) =>
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: solver, entryPoint },
    });
  const plane = (entryPoint, format) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: image, entryPoint: 'screen' },
      fragment: { module: image, entryPoint, targets: [{ format }] },
    });
  const layer = (operation) => {
    const blend = { operation, srcFactor: 'one', dstFactor: 'one' };
    return { format: 'r16float', blend: { color: blend, alpha: blend } };
  };
  const [scatter, advance, splat, horizontal, vertical, shade, resolve] = await Promise.all([
    compute('scatter'),
    compute('advance'),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: drops, entryPoint: 'drop' },
      primitive: { topology: 'triangle-strip' },
      fragment: { module: drops, entryPoint: 'sphere', targets: [layer('max'), layer('add')] },
    }),
    plane('horizontal', 'rg16float'),
    plane('vertical', 'rg16float'),
    plane('illuminate', 'rgba8unorm'),
    plane('resolve', format),
  ]);

  const buffer = (size, usage) => device.createBuffer({ size, usage });
  const B = GPUBufferUsage;
  const uniform = buffer(128, B.UNIFORM | B.COPY_DST);
  const queries = timing && device.createQuerySet({ type: 'timestamp', count: 4 });
  const stamps = timing && buffer(32, B.QUERY_RESOLVE | B.COPY_SRC);
  function group(pipeline, ...bindings) {
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [uniform, ...bindings].map((item, binding) => ({
        binding,
        resource: item instanceof GPUBuffer ? { buffer: item } : item,
      })),
    });
  }

  let count, grid, particles, solvers, draw, passes, params;
  const textures = [];
  const { vendor, architecture, description, isFallbackAdapter } = adapter.info ?? {};
  const info = {
    adapter: [vendor, architecture, description].filter(Boolean).join(' '),
    fallback: isFallbackAdapter,
    timing,
    steps: 0,
    frames: 0,
  };
  function reset(detail, seed = 13) {
    count = wasm.reset(Number(detail), seed);
    params = new Float32Array(wasm.memory.buffer, wasm.frame(1, 1, 0, 0, 1, 1, 0, 0, 0, 0), 32);
    const side = params[0];
    grid?.destroy();
    particles?.destroy();
    grid = buffer(side ** 3 * 16, B.STORAGE | B.COPY_DST | B.COPY_SRC);
    particles = buffer(count * 32, B.STORAGE | B.COPY_DST | B.COPY_SRC);
    device.queue.writeBuffer(particles, 0, wasm.memory.buffer, wasm.particles(), particles.size);
    solvers = [scatter, advance].map((pipe) => [pipe, group(pipe, particles, grid)]);
    draw = group(splat, particles);
    Object.assign(info, { count, side, steps: 0, frames: 0, bytes: grid.size + particles.size, detail });
  }

  function resize(width, height) {
    canvas.width = width;
    canvas.height = height;
    textures.splice(0).forEach((t) => t.destroy());
    function target(format) {
      const t = device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      });
      textures.push(t);
      return t.createView();
    }
    const depth = target('r16float');
    const path = target('r16float');
    const temp = target('rg16float');
    const surface = target('rg16float');
    const rgb = target('rgba8unorm');
    passes = [
      [horizontal, group(horizontal, depth, path), temp],
      [vertical, group(vertical, temp, path), surface],
      [shade, group(shade, surface), rgb],
      [resolve, group(resolve, rgb)],
    ];
    passes.layers = [depth, path];
    Object.assign(info, { width, height });
  }

  function frame(
    steps,
    { dx = 0, dy = 0, zoom = 1, jet = 1, x = 0, y = 0, push = 0, side = 0 } = {},
    render = true,
  ) {
    wasm.frame(canvas.width, canvas.height, dx, dy, zoom, jet, x, y, push, side);
    device.queue.writeBuffer(uniform, 0, params);
    const cmd = device.createCommandEncoder();
    function stamp(beginningOfPassWriteIndex, endOfPassWriteIndex) {
      return timing && (beginningOfPassWriteIndex != null || endOfPassWriteIndex != null)
        ? { querySet: queries, beginningOfPassWriteIndex, endOfPassWriteIndex }
        : undefined;
    }
    for (let i = 0; i < steps; ++i) {
      cmd.clearBuffer(grid);
      const pass = cmd.beginComputePass({
        timestampWrites: stamp(i === 0 ? 0 : undefined, i === steps - 1 ? 1 : undefined),
      });
      for (const [pipeline, bindings] of solvers) {
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bindings);
        pass.dispatchWorkgroups(Math.ceil(count / 64));
      }
      pass.end();
    }
    info.steps += steps;
    if (!render) {
      device.queue.submit([cmd.finish()]);
      return;
    }
    function paint(pipeline, bindings, views, vertices, instances, timestampWrites) {
      const pass = cmd.beginRenderPass({
        colorAttachments: views.map((view) => ({
          view,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 0],
        })),
        timestampWrites,
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindings);
      pass.draw(vertices, instances);
      pass.end();
    }
    paint(splat, draw, passes.layers, 4, count, stamp(2));
    for (const [pipeline, bindings, view] of passes) {
      paint(
        pipeline,
        bindings,
        [view ?? context.getCurrentTexture().createView()],
        3,
        1,
        view ? undefined : stamp(undefined, 3),
      );
    }
    if (timing) cmd.resolveQuerySet(queries, 0, 4, stamps, 0);
    device.queue.submit([cmd.finish()]);
    info.frames++;
  }
  return {
    device,
    info,
    reset,
    resize,
    frame,
    steps: wasm.steps,
    get particles() {
      return particles;
    },
    get grid() {
      return grid;
    },
    stamps,
  };
}
