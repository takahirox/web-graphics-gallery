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
  const [common, solve, surface, screen, optics, light] = await Promise.all(
    ['common', 'solve', 'surface', 'screen', 'optics', 'light'].map(async (name) =>
      (await asset(name + '.wgsl')).text(),
    ),
  );
  const module = (code) => device.createShaderModule({ code: common + code });
  const solver = module(solve);
  const drops = module(surface);
  const image = module(screen + optics + light);
  const compute = (entryPoint, constants = {}, module = solver) =>
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint, constants },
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
  const [
    boundary,
    predict,
    mass,
    project,
    scatter,
    advance,
    opticalMass,
    insert,
    fit,
    splat,
    horizontal,
    vertical,
    cleanX,
    cleanY,
    pack,
    top,
    photons,
    shade,
    resolve,
  ] = await Promise.all([
    compute('boundaries'),
    compute('predict'),
    compute('scatter', { transfer: false, centered: false }),
    compute('advance'),
    compute('scatter'),
    compute('advance', { finalPass: true }),
    compute('scatter', { transfer: false }),
    compute('insert', {}, drops),
    compute('fit', {}, drops),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: drops, entryPoint: 'drop' },
      fragment: { module: drops, entryPoint: 'ellipsoid', targets: [layer('max'), layer('add')] },
    }),
    plane('horizontal', 'rg16float'),
    plane('vertical', 'rg16float'),
    plane('cleanX', 'rg16float'),
    plane('cleanY', 'rg16float'),
    compute('pack'),
    plane('top', 'r16float'),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: image, entryPoint: 'photon' },
      fragment: { module: image, entryPoint: 'focusLight', targets: [layer('add')] },
    }),
    plane('illuminate', 'rgba8unorm'),
    plane('resolve', format),
  ]);

  const buffer = (size, usage) => device.createBuffer({ size, usage });
  const B = GPUBufferUsage;
  const uniform = buffer(128, B.UNIFORM | B.COPY_DST);
  const queries = timing && device.createQuerySet({ type: 'timestamp', count: 6 });
  const stamps = timing && buffer(48, B.QUERY_RESOLVE | B.COPY_SRC);
  function group(pipeline, ...bindings) {
    return device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [uniform, ...bindings]
        .map((item, binding) => ({
          binding,
          resource: item instanceof GPUBuffer ? { buffer: item } : item,
        }))
        .filter((entry) => entry.resource),
    });
  }

  let count, grid, solid, particles, solvers, draw, passes, params;
  let heads, links, kernels, reconstruction, volume;
  const linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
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
    solid?.destroy();
    solid = buffer(side ** 3 * 8, B.STORAGE);
    particles?.destroy();
    grid = buffer(side ** 3 * 16, B.STORAGE | B.COPY_DST | B.COPY_SRC);
    particles = buffer(count * 32, B.STORAGE | B.COPY_DST | B.COPY_SRC);
    device.queue.writeBuffer(particles, 0, wasm.memory.buffer, wasm.particles(), particles.size);
    device.queue.writeBuffer(uniform, 0, params);
    const cmd = device.createCommandEncoder();
    const pass = cmd.beginComputePass();
    pass.setPipeline(boundary);
    pass.setBindGroup(0, group(boundary, null, null, solid));
    pass.dispatchWorkgroups(Math.ceil(side ** 3 / 64));
    pass.end();
    device.queue.submit([cmd.finish()]);
    solvers = {
      predict: [predict, group(predict, particles)],
      relax: [
        [mass, group(mass, particles, grid)],
        [project, group(project, particles, grid, solid)],
      ],
      finish: [
        [scatter, group(scatter, particles, grid)],
        [advance, group(advance, particles, grid, solid)],
      ],
    };
    heads?.destroy();
    links?.destroy();
    kernels?.destroy();
    const bins = Math.ceil(4 / (2.5 * params[2])) + 2;
    heads = buffer(bins ** 3 * 4, B.STORAGE | B.COPY_DST);
    links = buffer(count * 4, B.STORAGE);
    kernels = buffer(count * 48, B.STORAGE);
    volume?.destroy();
    volume = device.createTexture({
      size: [side, side, side],
      dimension: '3d',
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    reconstruction = [
      [opticalMass, group(opticalMass, particles, grid)],
      [pack, group(pack, null, grid, null, volume.createView()), side ** 3],
      [insert, group(insert, particles, heads, links)],
      [fit, group(fit, particles, heads, links, kernels)],
    ];
    draw = group(splat, null, null, null, null, kernels);
    Object.assign(info, {
      count,
      side,
      steps: 0,
      frames: 0,
      bytes: grid.size + particles.size + solid.size + heads.size + links.size + kernels.size,
      detail,
    });
  }

  function resize(width, height) {
    canvas.width = width;
    canvas.height = height;
    textures.splice(0).forEach((t) => t.destroy());
    function target(format, size = [width, height]) {
      const t = device.createTexture({
        size,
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
    const heights = target('r16float', [128, 128]);
    const caustic = target('r16float', [128, 128]);
    const rgb = target('rgba8unorm');
    passes = [
      [horizontal, group(horizontal, depth, path), temp],
      [vertical, group(vertical, temp, path), surface],
      [cleanX, group(cleanX, surface), temp],
      [cleanY, group(cleanY, temp), surface],
      [top, group(top, null, null, volume.createView(), linear), heights],
      [photons, group(photons, heights), caustic, 6 * 128 ** 2],
      [shade, group(shade, surface, null, volume.createView(), linear, caustic), rgb],
      [resolve, group(resolve, rgb)],
    ];
    passes.layers = [depth, path];
    const textureBytes = 16 * width * height + 4 * 128 ** 2 + 4 * info.side ** 3;
    Object.assign(info, { width, height, textureBytes });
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
      const iterations = info.detail ? 3 : 2;
      for (let j = 0; j < iterations; j++) {
        const last = j === iterations - 1;
        cmd.clearBuffer(grid);
        const pass = cmd.beginComputePass({
          timestampWrites: stamp(
            i === 0 && !j ? 0 : undefined,
            i === steps - 1 && last ? 1 : undefined,
          ),
        });
        function dispatch([pipeline, bindings]) {
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, bindings);
          pass.dispatchWorkgroups(Math.ceil(count / 64));
        }
        if (!j) dispatch(solvers.predict);
        for (const stage of last ? solvers.finish : solvers.relax) dispatch(stage);
        pass.end();
      }
    }
    info.steps += steps;
    if (!render) {
      device.queue.submit([cmd.finish()]);
      return;
    }
    function paint(pipeline, bindings, views, vertices, timestampWrites) {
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
      pass.draw(vertices);
      pass.end();
    }
    cmd.clearBuffer(heads);
    cmd.clearBuffer(grid);
    const build = cmd.beginComputePass({ timestampWrites: stamp(2) });
    for (const [pipeline, bindings, size = count] of reconstruction) {
      build.setPipeline(pipeline);
      build.setBindGroup(0, bindings);
      build.dispatchWorkgroups(Math.ceil(size / 64));
    }
    build.end();
    paint(splat, draw, passes.layers, 6 * count);
    for (const [pipeline, bindings, view, vertices = 3] of passes) {
      let timestamps;
      if (pipeline === cleanY) timestamps = stamp(undefined, 4);
      if (pipeline === top) timestamps = stamp(5);
      if (pipeline === resolve) timestamps = stamp(undefined, 3);
      paint(
        pipeline,
        bindings,
        [view ?? context.getCurrentTexture().createView()],
        vertices,
        timestamps,
      );
    }
    if (timing) cmd.resolveQuerySet(queries, 0, 6, stamps, 0);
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
