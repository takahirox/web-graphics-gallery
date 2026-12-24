import { screenRay } from './camera.js';

function pixel({ x, y, width, height }, uv) {
  if (!uv?.every((v) => v >= 0 && v < 1)) return null;
  return [x + Math.floor(width * uv[0]), y + Math.floor(height * uv[1])];
}
// Per-view submissions order uploads before use. No XR texture or view is cached.
const attachment = (view) => ({ view, loadOp: 'clear', storeOp: 'store' });
const matrix = (m) => m?.length === 16 && m.every(Number.isFinite);
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// Five transforms, a reprojection flag and padding, then two limits per cell.
const historyBytes = (cells) => 328 + 8 * cells;

export function depthFrame(info, format, time, camera) {
  if (!info || !(info.rawValueToMeters > 0 && Number.isFinite(info.rawValueToMeters))) return;
  const { width, height, texture, rawValueToMeters: scale } = info;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) return;
  if (info.timestamp != null && !(Math.abs(time - info.timestamp) <= 80)) return;
  const alignment = info.normDepthBufferFromNormView?.matrix;
  const projection = info.projectionMatrix ?? camera.projection;
  const view = info.transform?.inverse.matrix ?? camera.view;
  if (!matrix(alignment) || !matrix(projection) || !matrix(view)) return;
  if (
    Math.abs(alignment[0] * alignment[5] - alignment[1] * alignment[4]) < 1e-6 ||
    Math.abs(projection[0] * projection[5]) < 1e-6
  )
    return;
  const gpuFormat = {
    float32: 'r32float',
    'unsigned-short': 'r16uint',
    'luminance-alpha': 'r16uint',
  }[format];
  if (!gpuFormat) return;
  const frame = { width, height, scale, alignment, view, projection, format: gpuFormat };
  if (texture) {
    if (
      texture.format !== gpuFormat ||
      texture.width !== width ||
      texture.height !== height ||
      format === 'luminance-alpha'
    )
      return;
    frame.texture = texture.createView(info.getViewDescriptor());
  } else {
    const stride = width * (gpuFormat === 'r16uint' ? 2 : 4);
    if (info.data?.byteLength !== stride * height) return;
    frame.data = info.data;
    frame.stride = stride;
  }
  return frame;
}

export class Budget {
  rays = 6;
  slow = 0;
  fast = 0;
  sample(dt) {
    this.slow = dt > 26 ? this.slow + 1 : 0;
    this.fast = dt < 19 ? this.fast + 1 : 0;
    if (this.slow >= 5) {
      this.rays = Math.max(2, (this.rays / 2) | 0);
      this.slow = 0;
    }
    if (this.fast >= 90) {
      this.rays = Math.min(12, this.rays * 2);
      this.fast = 0;
    }
  }
}
export class Renderer {
  constructor(device, w, code) {
    Object.assign(this, { device, w, code });
    this.cache = new Map();
    const buffer = (size, usage) => device.createBuffer({ size, usage });
    const B = GPUBufferUsage;
    const offset = w.geometry(0);
    this.split = w.geometry(1);
    this.end = w.geometry(2);
    this.vertices = buffer(this.end * 32, B.VERTEX | B.COPY_DST);
    device.queue.writeBuffer(
      this.vertices,
      0,
      new Uint8Array(w.memory.buffer, offset, this.end * 32),
    );
    this.uniform = buffer(608, B.UNIFORM | B.COPY_DST);
    this.contact = buffer(48, B.STORAGE | B.COPY_SRC | B.COPY_DST);
    this.health = buffer(8, B.STORAGE | B.COPY_SRC | B.COPY_DST);
    this.histories = new Map();
    this.emptyHistory = buffer(historyBytes(1), B.STORAGE);
    this.empty = device.createTexture({
      size: [1, 1],
      format: 'r32float',
      usage: GPUTextureUsage.TEXTURE_BINDING,
    });
    this.pool = [];
    this.markerQuery = device.createQuerySet({ type: 'occlusion', count: 1 });
    this.resolve = buffer(16, B.QUERY_RESOLVE | B.COPY_SRC);
    if (device.features.has('timestamp-query')) {
      this.query = device.createQuerySet({ type: 'timestamp', count: 2 });
    }
  }
  pipelines(format, uint) {
    const key = format + uint;
    if (this.cache.has(key)) return this.cache.get(key);
    const d = this.device;
    const bind = d.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: 7, buffer: {} },
        {
          binding: 1,
          visibility: 6,
          texture: { sampleType: uint ? 'uint' : 'unfilterable-float' },
        },
        { binding: 2, visibility: 6, buffer: { type: 'storage' } },
        { binding: 3, visibility: 6, buffer: { type: 'storage' } },
        { binding: 4, visibility: 6, buffer: { type: 'storage' } },
      ],
    });
    const layout = d.createPipelineLayout({ bindGroupLayouts: [bind] });
    let code = uint ? this.code.replace('texture_2d<f32>', 'texture_2d<u32>') : this.code;
    if (format.endsWith('-srgb')) code = code.replace('pow(mapped,vec3f(1./2.2))', 'mapped');
    const module = d.createShaderModule({ code });
    const inspect = d.createComputePipeline({ layout, compute: { module, entryPoint: 'inspect' } });
    const project = d.createComputePipeline({ layout, compute: { module, entryPoint: 'project' } });
    const remember = d.createComputePipeline({
      layout,
      compute: { module, entryPoint: 'remember' },
    });
    const blend = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    };
    const pipeline = (patch) =>
      d.createRenderPipeline({
        layout,
        vertex: {
          module,
          entryPoint: patch ? 'plane' : 'model',
          buffers: patch
            ? []
            : [
                {
                  arrayStride: 32,
                  attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x3' },
                    { shaderLocation: 1, offset: 12, format: 'float32x3' },
                    { shaderLocation: 2, offset: 24, format: 'float32x2' },
                  ],
                },
              ],
        },
        fragment: {
          module,
          entryPoint: 'shade',
          targets: [{ format, blend: patch ? blend : undefined }, { format: 'rg32uint' }],
        },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: !patch, depthCompare: 'less' },
      });
    const result = {
      bind,
      confirm: d.createComputePipeline({
        layout: 'auto',
        compute: { module, entryPoint: 'confirm' },
      }),
      inspect,
      project,
      remember,
      patch: pipeline(true),
      model: pipeline(false),
    };
    this.cache.set(key, result);
    return result;
  }
  clear() {
    for (const history of this.histories.values()) history.buffer.destroy();
    this.histories.clear();
    for (const key of ['ids', 'z', 'sensor', 'viewerDepth']) {
      this[key]?.destroy();
      this[key] = null;
    }
  }
  resetVisibility() {
    for (const history of this.histories.values()) history.time = null;
  }
  resetHealth() {
    this.device.queue.writeBuffer(this.health, 0, new Uint32Array([1]));
  }
  depthTexture(depth) {
    if (!depth) return this.empty.createView();
    if (depth.texture) return depth.texture;
    const { width, height, format, data, stride } = depth;
    if (
      this.sensor?.width !== width ||
      this.sensor.height !== height ||
      this.sensor.format !== format
    ) {
      this.sensor?.destroy();
      this.sensor = this.device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
    }
    this.device.queue.writeTexture({ texture: this.sensor }, data, { bytesPerRow: stride }, [
      width,
      height,
    ]);
    return this.sensor.createView();
  }
  // Only our own ID texture survives the XR callback. Enqueue the copy
  // synchronously on contact, before another view can overwrite it.
  async pick({ viewport, camera }, uv) {
    const origin = pixel(viewport, uv);
    if (!origin || !this.ids) return null;
    const d = this.device;
    const b = d.createBuffer({ size: 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    try {
      const center = [
        (origin[0] - viewport.x + 0.5) / viewport.width,
        (origin[1] - viewport.y + 0.5) / viewport.height,
      ];
      const { eye, dir } = screenRay(camera, center);
      d.queue.writeBuffer(this.contact, 0, new Float32Array([...eye, 0, ...dir]));
      // The GPU can reproject this exact fragment while mapAsync is pending.
      const enc = d.createCommandEncoder();
      enc.copyTextureToBuffer(
        { texture: this.ids, origin },
        { buffer: this.contact, offset: 32 },
        [1, 1],
      );
      enc.copyBufferToBuffer(this.contact, 32, b, 0, 4);
      d.queue.submit([enc.finish()]);
      await b.mapAsync(GPUMapMode.READ);
      const id = new Uint32Array(b.getMappedRange())[0];
      return id ? { id } : null;
    } finally {
      b.destroy();
    }
  }
  draw({
    pick,
    confirm,
    color,
    z,
    size,
    viewport,
    format,
    camera,
    depth,
    eyeKey,
    time,
    previousTime,
    room = false,
    noDepth = false,
    objects = [],
    hit,
    light,
    rays,
    blank = false,
    placing = false,
    requireClearance = false,
    read = true,
    profile = false,
  }) {
    const d = this.device,
      [width, height] = size;
    const { x, y, width: vw, height: vh } = viewport;
    if (this.ids?.width !== width || this.ids.height !== height) {
      this.clear();
      this.ids = d.createTexture({
        size,
        format: 'rg32uint',
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.COPY_SRC |
          GPUTextureUsage.TEXTURE_BINDING,
      });
      if (room)
        this.z = d.createTexture({
          size,
          format: 'depth24plus',
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
    }
    const passDesc = {
      colorAttachments: [attachment(color), attachment(this.ids.createView())],
      depthStencilAttachment: {
        view: z ?? this.z.createView(),
        depthLoadOp: 'clear',
        depthClearValue: 1,
        depthStoreOp: 'store',
      },
    };
    const enc = d.createCommandEncoder();
    if (!room && !noDepth && !depth) {
      enc.beginRenderPass(passDesc).end();
      d.queue.submit([enc.finish()]);
      return Promise.resolve({ healthy: false });
    }
    const pipe = this.pipelines(format, depth?.format === 'r16uint');
    // Drivers can compile separate fragment shaders with and without an
    // active query. Warm both held contact and release with an invisible pixel.
    const prepare = placing && !room && !pipe.prepared && !hit;
    if (prepare) {
      pipe.prepared = true;
      read = true;
    }
    const reproject = depth && depth.view.some((v, i) => v !== camera.view[i]);
    // One extra word flags unbounded projections for this view.
    const bytes = reproject ? (depth.width * depth.height + 1) * 4 : 4;
    if (!this.viewerDepth || this.viewerDepth.size < bytes) {
      this.viewerDepth?.destroy();
      this.viewerDepth = d.createBuffer({
        size: bytes,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
    }
    if (reproject) enc.clearBuffer(this.viewerDepth);
    const u = new Float32Array(152);
    u[148] = reproject ? 1 : 0;
    let history;
    if (depth && (objects.length || blank)) {
      history = this.histories.get(eyeKey);
      if (history?.width !== depth.width || history.height !== depth.height) {
        history?.buffer.destroy();
        history = {
          width: depth.width,
          height: depth.height,
          buffer: d.createBuffer({
            size: historyBytes(depth.width * depth.height),
            usage: GPUBufferUsage.STORAGE,
          }),
        };
        this.histories.set(eyeKey, history);
      }
      // Require consecutive tracked views. XR already interrupts on stalls
      // and pose jumps, and fresh observations can accrue while settling.
      if (history.time != null && history.time === previousTime) u[150] = 1;
      history.time = time;
    }
    u[151] = requireClearance ? 2 : Number(placing);
    u.set(camera.projection);
    u.set(camera.view, 16);
    u.set(depth?.projection ?? camera.projection, 32);
    u.set(depth?.view ?? camera.view, 48);
    u.set(depth?.alignment ?? identity, 64);
    u.set(
      [x, y, vw, vh, ...camera.eye, rays, ...light.sun, depth?.scale ?? 0, ...light.energy],
      80,
    );
    const list = blank ? [] : objects;
    for (const [i, item] of list.entries()) u.set(item, 100 + i * 8);
    const marker = hit && !blank;
    if (hit) u.set(hit, 96);
    if ((marker || prepare) && read) passDesc.occlusionQuerySet = this.markerQuery;
    if (marker) u.set(hit.slice(0, 3), 140);
    d.queue.writeBuffer(this.uniform, 0, u);
    const group = d.createBindGroup({
      layout: pipe.bind,
      entries: [
        { binding: 0, resource: { buffer: this.uniform } },
        { binding: 1, resource: this.depthTexture(depth) },
        { binding: 2, resource: { buffer: this.health } },
        { binding: 3, resource: { buffer: this.viewerDepth } },
        { binding: 4, resource: { buffer: history?.buffer ?? this.emptyHistory } },
      ],
    });
    const compute = enc.beginComputePass();
    compute.setBindGroup(0, group);
    if (reproject) {
      compute.setPipeline(pipe.project);
      compute.dispatchWorkgroups(Math.ceil(depth.width / 8), Math.ceil(depth.height / 8));
    }
    compute.setPipeline(pipe.inspect);
    compute.dispatchWorkgroups(1);
    compute.end();
    const timed = profile && this.query;
    if (timed)
      passDesc.timestampWrites = {
        querySet: this.query,
        beginningOfPassWriteIndex: 0,
        endOfPassWriteIndex: 1,
      };
    const pass = enc.beginRenderPass(passDesc);
    pass.setViewport(x, y, vw, vh, 0, 1);
    pass.setBindGroup(0, group);
    pass.setVertexBuffer(0, this.vertices);
    if (room) {
      pass.setPipeline(pipe.model);
      pass.draw(this.end - this.split, 1, this.split, 5);
    }
    pass.setPipeline(pipe.patch);
    if (list.length) pass.draw(6, list.length);
    pass.setPipeline(pipe.model);
    if (list.length) pass.draw(this.split, list.length);
    if (marker || prepare) {
      if (prepare) pass.setViewport(x, y, 1, 1, 0, 1);
      pass.setPipeline(pipe.patch);
      if (prepare) pass.draw(6, 1, 0, 5);
      if (read) pass.beginOcclusionQuery(0);
      pass.draw(6, 1, 0, 5);
      if (read) pass.endOcclusionQuery();
    }
    pass.end();
    if (confirm) {
      const check = enc.beginComputePass();
      check.setPipeline(pipe.confirm);
      check.setBindGroup(
        0,
        d.createBindGroup({
          layout: pipe.confirm.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.uniform } },
            { binding: 5, resource: { buffer: this.contact } },
            { binding: 6, resource: this.ids.createView() },
          ],
        }),
      );
      check.dispatchWorkgroups(1);
      check.end();
    }
    // Replace this eye's limits in submission order, independent of mapAsync.
    if (history) {
      const save = enc.beginComputePass();
      save.setPipeline(pipe.remember);
      save.setBindGroup(0, group);
      save.dispatchWorkgroups(Math.ceil(depth.width / 8), Math.ceil(depth.height / 8));
      save.end();
    }
    if (!read) {
      d.queue.submit([enc.finish()]);
      return Promise.resolve({ healthy: true, supported: !!marker });
    }
    const b =
      this.pool.pop() ??
      d.createBuffer({ size: 48, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const origin = pixel(viewport, pick);
    if (confirm) enc.copyBufferToBuffer(this.contact, 32, b, 0, 4);
    else if (origin) enc.copyTextureToBuffer({ texture: this.ids, origin }, { buffer: b }, [1, 1]);
    enc.copyBufferToBuffer(this.health, 0, b, 8, 8);
    if (marker) {
      enc.resolveQuerySet(this.markerQuery, 0, 1, this.resolve, 0);
      enc.copyBufferToBuffer(this.resolve, 0, b, 16, 8);
    }
    if (timed) {
      enc.resolveQuerySet(this.query, 0, 2, this.resolve, 0);
      enc.copyBufferToBuffer(this.resolve, 0, b, 24, 16);
    }
    d.queue.submit([enc.finish()]);
    return b.mapAsync(GPUMapMode.READ).then(() => {
      const bytes = b.getMappedRange(),
        a = new Uint32Array(bytes);
      const times = new BigUint64Array(bytes, 24, 2);
      const result = {
        id: confirm || origin ? a[0] : 0,
        healthy: !!(a[2] & 1),
        veto: a[3] === 2,
        clearCenter: a[3] === 3,
        supported: (a[3] === 1 || a[3] === 3) && new BigUint64Array(bytes, 16, 1)[0] !== 0n,
        gpu: timed ? Number(times[1] - times[0]) / 1e6 : null,
      };
      b.unmap();
      this.pool.push(b);
      return result;
    });
  }
}
