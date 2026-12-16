// A complete Jacobi iteration per frame. Editing light overwrites the
// outgoing field before gathering, so no read can see the previous sun.
export async function lighting(
  device,
  module,
  mesh,
  camera,
  shadow,
  compare,
  probe,
  group,
  buffer,
) {
  const storage = GPUBufferUsage.STORAGE;
  const bind = (data) => ({ buffer: buffer(data.byteLength, storage, data) });
  const count = mesh.wasm.cell_count();
  const bytes = count * 16; // one float4 per sample
  const fields = [0, 1].map(() => ({
    buffer: buffer(bytes, storage | GPUBufferUsage.COPY_SRC),
  }));
  const flux = { buffer: buffer(bytes, storage) };
  const atlas = device
    .createTexture({
      size: [512, 512],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    })
    .createView();
  const floor = device.createTexture({
    size: [256, 256],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  });
  const pipeline = (entryPoint) =>
    device.createComputePipelineAsync({
      label: entryPoint,
      layout: 'auto',
      compute: { module, entryPoint },
    });
  const [init, step, resolve, reduce] = await Promise.all(
    ['illuminate', 'propagate', 'resolveLight', 'reduce'].map(pipeline),
  );
  const common = {
    0: camera,
    16: bind(mesh.cells),
    18: { buffer: buffer(bytes * 3, storage) },
  };
  const initial = group(init, { ...common, 1: shadow, 2: compare, 20: fields[0], 22: flux });
  const links = bind(mesh.links);
  const gather = fields.map((field, i) =>
    group(step, {
      ...common,
      17: links,
      19: field,
      20: fields[1 - i],
    }),
  );
  const charts = bind(mesh.charts);
  const finish = group(resolve, { ...common, 12: charts, 21: atlas, 22: flux });
  const levels = Array.from({ length: probe.mipLevelCount }, (_, baseMipLevel) =>
    probe.createView({ dimension: '2d-array', baseMipLevel, mipLevelCount: 1 }),
  );
  const mips = levels.slice(1).map((view, i) => group(reduce, { 23: levels[i], 24: view }));
  const groups = Math.ceil(count / 64);
  let bounces = 0;
  return {
    atlas,
    floor: floor.createView(),
    charts,
    get bounces() {
      return bounces;
    },
    get field() {
      return fields[bounces % 2].buffer;
    },
    advance(encoder, reset, sun, dispersion, timestampWrites) {
      const pass = encoder.beginComputePass({ timestampWrites });
      if (reset) {
        bounces = 0;
        if (!mesh.fixture) {
          const w = mesh.wasm;
          const offset = w.focus(...sun, dispersion);
          device.queue.writeBuffer(flux.buffer, 0, w.memory.buffer, offset, bytes);
          device.queue.writeTexture(
            { texture: floor },
            new Uint8Array(w.memory.buffer, w.floor_image(), 256 * 256 * 4),
            { bytesPerRow: 1024 },
            [256, 256],
          );
        }
        pass.setPipeline(init);
        pass.setBindGroup(0, initial);
        pass.dispatchWorkgroups(groups);
      }
      pass.setPipeline(step);
      pass.setBindGroup(0, gather[bounces % 2]);
      pass.dispatchWorkgroups(groups);
      pass.setPipeline(resolve);
      pass.setBindGroup(0, finish);
      pass.dispatchWorkgroups(groups);
      pass.end();
      bounces++;
    },
    filter(encoder) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(reduce);
      mips.forEach((bind, i) => {
        pass.setBindGroup(0, bind);
        const n = Math.ceil((128 >> i) / 8);
        pass.dispatchWorkgroups(n, n, 6);
      });
      pass.end();
    },
  };
}
