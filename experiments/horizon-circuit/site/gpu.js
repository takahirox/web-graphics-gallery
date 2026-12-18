import { detailTexture } from './detail.js';
// One immutable upload per mesh. Stream poses and a bounded batch of tyre contacts.
export async function renderer(canvas, wasm, fail, measure) {
  if (!navigator.gpu)
    throw Error('WebGPU is unavailable. Use a compatible browser on HTTPS or localhost.');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw Error('No WebGPU adapter is available.');
  const timed = measure && adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({
    requiredFeatures: timed ? ['timestamp-query'] : [],
  });
  device.lost.then(() => fail('WebGPU device lost. Reload to drive again.'));
  device.addEventListener('uncapturederror', (e) => fail(e.error.message));
  const ctx = canvas.getContext('webgpu');
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const source = await fetch('./coast.wgsl');
  if (!source.ok) throw Error('Could not load the coastal shaders.');
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ code: await source.text() });
  const errors = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
  if (errors.length) throw Error(errors.map((m) => m.lineNum + ' ' + m.message).join('\n'));
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
    ],
  });
  const shared = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const buffers = [
    {
      arrayStride: 48,
      attributes: ['float32x3', 'float32x3', 'float32x3', 'float32', 'float32x2'].map(
        (format, shaderLocation) => ({
          format,
          shaderLocation,
          offset: [0, 12, 24, 36, 40][shaderLocation],
        }),
      ),
    },
  ];
  const depthStencil = {
    format: 'depth24plus',
    depthWriteEnabled: true,
    depthCompare: 'less-equal',
  };
  const shadow = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'shadow', buffers },
    depthStencil,
  });
  const pipelines = new Map();
  async function setup(count) {
    const make = (entryPoint, sky = false) => {
      const target = { format };
      const fx = entryPoint === 'plume';
      if (entryPoint === 'phantom' || fx)
        target.blend = {
          color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
          alpha: { srcFactor: 'zero', dstFactor: 'one' },
        };
      return device.createRenderPipelineAsync({
        layout: shared,
        vertex: fx
          ? {
              module,
              entryPoint: 'trail',
              buffers: [
                {
                  arrayStride: 48,
                  stepMode: 'instance',
                  attributes: [0, 1, 2].map((shaderLocation) => ({
                    format: 'float32x4',
                    shaderLocation,
                    offset: shaderLocation * 16,
                  })),
                },
              ],
            }
          : { module, entryPoint: sky ? 'fullscreen' : 'scene', buffers: sky ? [] : buffers },
        fragment: { module, entryPoint, targets: [target] },
        multisample: { count },
        depthStencil: fx ? { ...depthStencil, depthWriteEnabled: false } : depthStencil,
      });
    };
    pipelines.set(
      count,
      await Promise.all([make('shade'), make('ocean', true), make('phantom'), make('plume')]),
    );
  }
  await Promise.all([setup(1), setup(4)]);
  const { buffer, memory } = wasm;
  let meshBytes = 0;
  function upload(i, stride, usage) {
    const size = buffer(i + 1) * stride;
    meshBytes += size;
    const gpu = device.createBuffer({ size, usage, mappedAtCreation: true });
    new Uint8Array(gpu.getMappedRange()).set(new Uint8Array(memory.buffer, buffer(i), size));
    gpu.unmap();
    return gpu;
  }
  const world = upload(0, 48, GPUBufferUsage.VERTEX),
    indices = upload(2, 4, GPUBufferUsage.INDEX);
  const coupe = upload(4, 48, GPUBufferUsage.VERTEX),
    carIndices = upload(6, 4, GPUBufferUsage.INDEX);
  const chunks = new Float32Array(memory.buffer, buffer(8), buffer(9) * 8).slice();
  const fxBytes = buffer(17);
  const trails = device.createBuffer({
    size: fxBytes,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  const uniform = device.createBuffer({
    size: 256,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const texture = (size, format, sampleCount = 1, usage = 0) =>
    device.createTexture({
      size,
      format,
      sampleCount,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | usage,
    });
  const map = texture([2048, 2048], 'depth24plus', 1, GPUTextureUsage.TEXTURE_BINDING);
  const detail = detailTexture(device);
  const group = device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: map.createView() },
      { binding: 3, resource: detail.texture.createView() },
      {
        binding: 4,
        resource: device.createSampler({
          addressModeU: 'repeat',
          addressModeV: 'repeat',
          minFilter: 'linear',
          magFilter: 'linear',
          mipmapFilter: 'linear',
        }),
      },
      {
        binding: 2,
        resource: device.createSampler({
          compare: 'less-equal',
          minFilter: 'linear',
          magFilter: 'linear',
        }),
      },
    ],
  });
  const depthAttachment = (view) => ({
    view,
    depthLoadOp: 'clear',
    depthClearValue: 1,
    depthStoreOp: 'store',
  });
  const encoder = device.createCommandEncoder();
  const bake = encoder.beginRenderPass({
    colorAttachments: [],
    depthStencilAttachment: depthAttachment(map.createView()),
  });
  bake.setPipeline(shadow);
  bake.setVertexBuffer(0, world);
  bake.setIndexBuffer(indices, 'uint32');
  bake.drawIndexed(buffer(3));
  bake.end();
  device.queue.submit([encoder.finish()]);
  const problem = await device.popErrorScope();
  if (problem) throw Error(problem.message);
  let query, resolve, read;
  if (timed) {
    query = device.createQuerySet({ type: 'timestamp', count: 2 });
    resolve = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    read = device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
  }
  let depth, color, samples;
  const info = {
    vendor: adapter.info.vendor,
    architecture: adapter.info.architecture,
    meshBytes,
    fxBytes,
    gpu: [],
  };
  function resize(w, h, count) {
    if (samples === count && canvas.width === w && canvas.height === h) return;
    depth?.destroy();
    color?.destroy();
    canvas.width = w;
    canvas.height = h;
    samples = count;
    depth = texture([w, h], 'depth24plus', count);
    color = count > 1 ? texture([w, h], format, count) : null;
    info.bytes =
      meshBytes + fxBytes + detail.bytes + 2048 ** 2 * 4 + 4 * w * h * (1 + count + (color ? count : 0));
    Object.assign(info, { w, h, samples });
  }
  function draw(ghost, all = false) {
    const data = new Float32Array(memory.buffer, buffer(10), 64);
    device.queue.writeBuffer(uniform, 0, data);
    info.marks = buffer(15);
    info.puffs = buffer(16);
    const count = info.marks + info.puffs;
    if (count) device.queue.writeBuffer(trails, 0, memory.buffer, buffer(14), count * 48);
    const encoder = device.createCommandEncoder();
    const view = ctx.getCurrentTexture().createView();
    const timing = timed && read.mapState === 'unmapped';
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: color ? color.createView() : view,
          resolveTarget: color ? view : undefined,
          loadOp: 'clear',
          clearValue: [0, 0, 0, 1],
          storeOp: color ? 'discard' : 'store',
        },
      ],
      depthStencilAttachment: { ...depthAttachment(depth.createView()), depthStoreOp: 'discard' },
      timestampWrites: timing
        ? { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 }
        : undefined,
    });
    const [solid, sky, phantom, plume] = pipelines.get(samples);
    pass.setBindGroup(0, group);
    pass.setPipeline(solid);
    pass.setVertexBuffer(0, coupe);
    pass.setIndexBuffer(carIndices, 'uint32');
    pass.drawIndexed(buffer(7));
    pass.setVertexBuffer(0, world);
    pass.setIndexBuffer(indices, 'uint32');
    let submitted = 0;
    for (let i = 0; i < chunks.length; i += 8) {
      const x = chunks[i + 3] - data[0],
        y = chunks[i + 4] - data[1],
        z = chunks[i + 5] - data[2];
      const distance = Math.hypot(x, y, z);
      const forward = x * data[12] + y * data[13] + z * data[14];
      const side = Math.abs(x * data[4] + y * data[5] + z * data[6]);
      const slope = data[3] / data[7];
      const radius = chunks[i + 2];
      const vertical = Math.abs(x * data[8] + y * data[9] + z * data[10]);
      const outside =
        forward < -radius ||
        side > forward * slope + radius * Math.hypot(1, slope) ||
        vertical > forward / data[7] + radius * Math.hypot(1, 1 / data[7]);
      if (!all && (outside || (chunks[i + 6] && distance - radius > 180))) continue;
      const count = chunks[i + 1] - chunks[i];
      pass.drawIndexed(count, 1, chunks[i]);
      submitted += count;
    }
    info.triangles = submitted / 3;
    pass.setPipeline(sky);
    pass.draw(3);
    if (ghost) {
      pass.setPipeline(phantom);
      pass.setVertexBuffer(0, coupe);
      pass.setIndexBuffer(carIndices, 'uint32');
      pass.drawIndexed(buffer(7), 1, 0, 0, 1);
    }
    if (count) {
      pass.setPipeline(plume);
      pass.setVertexBuffer(0, trails);
      pass.draw(6, count);
    }
    pass.end();
    if (timing) {
      encoder.resolveQuerySet(query, 0, 2, resolve, 0);
      encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
    }
    device.queue.submit([encoder.finish()]);
    if (timing)
      read
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          const t = new BigUint64Array(read.getMappedRange());
          if (info.gpu.length < 4096) info.gpu.push(Number(t[1] - t[0]) / 1e6);
          read.unmap();
        })
        .catch((e) => fail(e.message));
  }
  return { resize, draw, info };
}
