// One immutable geometry upload for both modes. Each view is submitted before
// the next uniform write, including when the compositor supplies array layers.
const binding = (binding, resource) => ({ binding, resource });
export class Renderer {
  constructor(device, scene, code) {
    this.device = device;
    this.scene = scene;
    this.code = code;
    this.pipelines = new Map();
    const upload = (id, usage) => {
      const bytes = scene.bytes(id);
      const b = device.createBuffer({ size: bytes.length, usage, mappedAtCreation: true });
      new Uint8Array(b.getMappedRange()).set(bytes);
      b.unmap();
      return b;
    };
    this.vertices = upload(0, GPUBufferUsage.VERTEX);
    this.indices = upload(1, GPUBufferUsage.INDEX);
    this.nodes = upload(2, GPUBufferUsage.STORAGE);
    this.ranges = new Uint32Array(scene.bytes(3).slice().buffer);
    const dynamic = (size, usage) =>
      device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST });
    this.uniform = dynamic(496, GPUBufferUsage.UNIFORM);
    this.objects = dynamic(16 * 32, GPUBufferUsage.STORAGE);
    this.empty = this.sensorTexture(1, 1);
    this.markerQuery = device.createQuerySet({ type: 'occlusion', count: 1 });
    this.markerResolve = device.createBuffer({
      size: 8,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    this.markerReads = [];
    if (device.features.has('timestamp-query')) {
      this.querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
      this.resolve = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      this.times = dynamic(16, GPUBufferUsage.MAP_READ);
    }
  }
  sensorTexture(width, height) {
    return this.device.createTexture({
      size: [width, height],
      format: 'r32float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }
  clear() {
    for (const name of ['sensor', 'color', 'z']) {
      this[name]?.destroy();
      this[name] = null;
    }
  }
  prepare(format, count = 1, type = 'float', ar = false) {
    const key = [format, count, type, ar].join('/');
    if (this.pipelines.has(key)) return this.pipelines.get(key);
    const device = this.device;
    const stages = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const group = device.createBindGroupLayout({
      entries: [
        ...['uniform', 'read-only-storage', 'read-only-storage'].map((type, binding) => ({
          binding,
          visibility: stages,
          buffer: { type },
        })),
        {
          binding: 3,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: type === 'uint' ? 'uint' : 'unfilterable-float' },
        },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [group] });
    let code = this.code;
    if (type === 'uint') code = code.replace('texture_2d<f32>', 'texture_2d<u32>');

    const module = device.createShaderModule({ code });
    // Overlapping black shadow patches keep the stronger attenuation.
    const shadowBlend = {
      color: {},
      alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
    };
    const pipeline = (entryPoint, fragment = 'shade') =>
      device.createRenderPipeline({
        layout,
        vertex: {
          module,
          entryPoint,
          buffers:
            entryPoint === 'furniture'
              ? [
                  {
                    arrayStride: 40,
                    attributes: [
                      { shaderLocation: 0, offset: 0, format: 'float32x3' },
                      { shaderLocation: 1, offset: 12, format: 'float32x3' },
                      { shaderLocation: 2, offset: 24, format: 'float32x4' },
                    ],
                  },
                ]
              : [],
        },
        fragment: {
          module,
          entryPoint: fragment,
          constants: { packedDepth: type === 'rg' },
          targets: [{ format, blend: ar && entryPoint === 'room' ? shadowBlend : undefined }],
        },
        multisample: { count },
        depthStencil: {
          format: 'depth24plus',
          depthWriteEnabled: entryPoint === 'furniture' || !ar,
          depthCompare: 'less',
        },
      });
    const result = {
      group,
      furniture: pipeline('furniture'),
      room: pipeline('room'),
      marker: pipeline('marker', 'ring'),
    };
    this.pipelines.set(key, result);
    return result;
  }
  studio(context, format, params) {
    const { width, height } = context.canvas;
    const count = params.samples ?? 4;
    const current = context.getCurrentTexture().createView();
    if (this.z?.width !== width || this.z.height !== height || this.z.sampleCount !== count) {
      this.clear();
      const texture = (format) =>
        this.device.createTexture({
          format,
          size: [width, height],
          sampleCount: count,
          usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
      this.z = texture('depth24plus');
      if (count > 1) this.color = texture(format);
    }
    this.draw({
      ...params,
      format,
      count,
      viewport: { x: 0, y: 0, width, height },
      color: this.color?.createView() ?? current,
      resolve: this.color ? current : undefined,
      z: this.z.createView(),
    });
  }
  depthView(info) {
    if (!info?.rawValueToMeters || !info.normDepthBufferFromNormView) return;
    if (info.texture) {
      if (!info.getViewDescriptor) return;
      const type = { r16uint: 'uint', r32float: 'float', rg8unorm: 'rg' }[info.texture.format];
      if (type) return { type, view: info.texture.createView(info.getViewDescriptor()) };
      return;
    }
    const { width, height, data } = info;
    if (!data || !width || !height) return;
    if (width !== this.sensor?.width || height !== this.sensor?.height) {
      this.sensor?.destroy();
      this.sensor = this.sensorTexture(width, height);
    }
    const values =
      data.byteLength === width * height * 2
        ? Float32Array.from(new Uint16Array(data))
        : new Float32Array(data);
    if (values.length !== width * height) return;
    this.device.queue.writeTexture({ texture: this.sensor }, values, { bytesPerRow: width * 4 }, [
      width,
      height,
    ]);
    return { type: 'float', view: this.sensor.createView() };
  }
  draw({
    format,
    count = 1,
    viewport,
    color,
    resolve,
    z,
    light,
    camera,
    mode = 0,
    rays = 2,
    moving = false,
    hit,
    checkMarker = false,
    depth,
    profile = false,
    blank = false,
  }) {
    const { device, scene } = this;
    const selected = scene.selected;
    // Lift the moving piece out of both raster and ray passes. Keep its pose
    // and anchor intact in the scene until placement is confirmed.
    const items = moving
      ? scene.items.filter((_, i) => Math.floor(i / 8) !== selected)
      : scene.items;
    const { x, y, width, height } = viewport;
    const sensed = this.depthView(depth);
    const pipe = this.prepare(format, count, sensed?.type, mode === 1);
    const u = new Float32Array(124);
    u.set(camera.projection);
    u.set(camera.view, 16);
    if (sensed) u.set(depth.normDepthBufferFromNormView.matrix, 32);
    u.set(
      [x, y, width, height, ...camera.eye, items.length / 8, ...light.sun, ...light.energy, mode],
      48,
    );
    light.sh.forEach((v, i) => (u[64 + Math.floor(i / 3) * 4 + (i % 3)] = v));
    u.set([rays, moving ? -1 : selected, sensed ? depth.rawValueToMeters : 0, light.dusk ?? 0], 100);
    if (hit) u.set(hit, 104);
    u.set(light.probe ?? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 108);
    device.queue.writeBuffer(this.uniform, 0, u);
    if (items.length) device.queue.writeBuffer(this.objects, 0, items);
    const group = device.createBindGroup({
      layout: pipe.group,
      entries: [
        binding(0, { buffer: this.uniform }),
        binding(1, { buffer: this.objects }),
        binding(2, { buffer: this.nodes }),
        binding(3, sensed?.view ?? this.empty.createView()),
      ],
    });
    const encoder = device.createCommandEncoder();
    const timing = profile && this.querySet && this.times.mapState === 'unmapped';
    const pass = encoder.beginRenderPass({
      occlusionQuerySet: checkMarker ? this.markerQuery : undefined,
      timestampWrites: timing
        ? { querySet: this.querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 }
        : undefined,
      colorAttachments: [
        {
          view: color,
          resolveTarget: resolve,
          loadOp: 'clear',
          clearValue: mode === 2 ? [0.93, 0.91, 0.87, 1] : [0, 0, 0, 0],
          storeOp: 'store',
        },
      ],
      depthStencilAttachment: {
        view: z,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    pass.setViewport(x, y, width, height, 0, 1);
    pass.setBindGroup(0, group);
    if (!blank) {
      // XR receivers have no known physical boundaries. Draw them underneath
      // furniture without writing depth, even when a hit is above the floor.
      if (mode === 1 && items.length) {
        pass.setPipeline(pipe.room);
        pass.draw(6, items.length / 8);
      }
      pass.setPipeline(pipe.furniture);
      pass.setVertexBuffer(0, this.vertices);
      pass.setIndexBuffer(this.indices, 'uint32');
      for (let i = 0; i < items.length; i += 8) {
        const k = items[i + 4] * 2;
        pass.drawIndexed(this.ranges[k + 1], 1, this.ranges[k], 0, i / 8);
      }
      if (mode === 0) {
        pass.setPipeline(pipe.room);
        pass.draw(6, 5);
      }
      if (hit) {
        pass.setPipeline(pipe.marker);
        if (checkMarker) pass.beginOcclusionQuery(0);
        pass.draw(6);
        if (checkMarker) pass.endOcclusionQuery();
      }
    }
    pass.end();
    // Count only ring samples that survived both real and virtual depth tests.
    // Reuse the query across ordered submissions, with one readback per eye.
    let read;
    if (checkMarker) {
      read =
        this.markerReads.pop() ??
        device.createBuffer({
          size: 8,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        });
      encoder.resolveQuerySet(this.markerQuery, 0, 1, this.markerResolve, 0);
      encoder.copyBufferToBuffer(this.markerResolve, 0, read, 0, 8);
    }
    if (timing) {
      encoder.resolveQuerySet(this.querySet, 0, 2, this.resolve, 0);
      encoder.copyBufferToBuffer(this.resolve, 0, this.times, 0, 16);
    }
    device.queue.submit([encoder.finish()]);
    if (read)
      return read.mapAsync(GPUMapMode.READ).then(() => {
        const visible = new BigUint64Array(read.getMappedRange())[0] > 0n;
        read.unmap();
        this.markerReads.push(read);
        return visible;
      });
    if (timing)
      this.gpuTime = this.times.mapAsync(GPUMapMode.READ).then(() => {
        const a = new BigUint64Array(this.times.getMappedRange());
        const duration = Number(a[1] - a[0]) / 1e6;
        this.times.unmap();
        return duration;
      });
  }
}
