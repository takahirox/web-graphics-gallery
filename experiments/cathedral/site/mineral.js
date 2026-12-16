// Bake a periodic height field once. The red channel stores broad mineral
// bands and pores, green and blue encode tangent-space height differences.
export function mineral(device) {
  let seed = 321;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const size = 512;
  const height = new Float32Array(size * size);
  for (let cells = 4; cells <= size; cells *= 2) {
    const lattice = Float32Array.from({ length: cells * cells }, random);
    const at = (x, y) => lattice[(y % cells) * cells + (x % cells)] - 0.5;
    const weight = 0.32 * Math.pow(4 / cells, 0.23);
    for (let i = 0; i < height.length; i++) {
      const x = ((i % size) * cells) / size,
        y = (Math.floor(i / size) * cells) / size;
      const u = Math.floor(x),
        v = Math.floor(y);
      const a = at(u, v) * (1 - x + u) + at(u + 1, v) * (x - u);
      const b = at(u, v + 1) * (1 - x + u) + at(u + 1, v + 1) * (x - u);
      height[i] += weight * (a * (1 - y + v) + b * (y - v));
    }
  }
  const texture = device.createTexture({
    size: [size, size],
    format: 'rgba8unorm',
    mipLevelCount: 10,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  let data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < height.length; i++) {
    const h = height[i];
    data[4 * i] = 128 + h * 390;
    data[4 * i + 1] = 128 + 640 * (height[i % size === size - 1 ? i + 1 - size : i + 1] - h);
    data[4 * i + 2] = 128 + 640 * (height[(i + size) % height.length] - h);
    // Roughness follows local relief. Average it along with the slopes.
    data[4 * i + 3] = 86 + 430 * Math.abs(h) + 0.3 * Math.abs(data[4 * i + 1] - data[4 * i + 2]);
  }
  for (let w = size, mipLevel = 0; w >= 1; w /= 2, mipLevel++) {
    device.queue.writeTexture({ texture, mipLevel }, data, { bytesPerRow: w * 4 }, [w, w]);
    if (w === 1) break;
    const reduced = new Uint8ClampedArray(w * w);
    for (let i = 0; i < reduced.length; i++) {
      const j = Math.floor(i / (2 * w)) * 8 * w + Math.floor((i % (2 * w)) / 4) * 8 + (i % 4);
      reduced[i] = (data[j] + data[j + 4] + data[j + 4 * w] + data[j + 4 * w + 4]) * 0.25;
    }
    data = reduced;
  }
  return texture.createView();
}
