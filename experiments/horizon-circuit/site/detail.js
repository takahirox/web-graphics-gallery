// Periodic stone aggregate and its two slopes, plus a coarser four-octave
// field. One deterministic tile serves road, rock, foliage, cloud and water.
export function detailTexture(device) {
  const size = 256;
  const texture = device.createTexture({
    size: [size, size],
    format: 'rgba8unorm',
    mipLevelCount: 9,
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  });
  let seed = 712;
  const random = Float32Array.from({ length: size * size }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  const at = (x, y, mask = size - 1) => random[(y & mask) * size + (x & mask)];
  function octave(x, y, step) {
    const i = Math.floor(x / step);
    const j = Math.floor(y / step);
    const mask = size / step - 1;
    const smooth = (t) => t * t * (3 - 2 * t);
    const u = smooth(x / step - i);
    const v = smooth(y / step - j);
    const row = (k) => at(i, k, mask) * (1 - u) + at(i + 1, k, mask) * u;
    return row(j) * (1 - v) + row(j + 1) * v;
  }
  let data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      data[k] = 255 * at(x, y);
      data[k + 1] = 128 + 127 * (at(x + 1, y) - at(x - 1, y));
      data[k + 2] = 128 + 127 * (at(x, y + 1) - at(x, y - 1));
      data[k + 3] = 136 * octave(x, y, 32) + 68 * octave(x, y, 16) +
        34 * octave(x, y, 8) + 17 * octave(x, y, 4);
    }
  }
  let bytes = 0;
  for (let n = size, mipLevel = 0; n >= 1; n /= 2, mipLevel++) {
    bytes += data.length;
    device.queue.writeTexture({ texture, mipLevel }, data, { bytesPerRow: 4 * n }, [n, n]);
    if (n === 1) break;
    const next = new Uint8Array(n * n);
    for (let i = 0; i < next.length; i++) {
      const j = Math.floor(i / (2 * n)) * 8 * n + Math.floor((i % (2 * n)) / 4) * 8 + i % 4;
      next[i] = Math.round((data[j] + data[j + 4] + data[j + n * 4] + data[j + n * 4 + 4]) / 4);
    }
    data = next;
  }
  return { texture, bytes };
}
