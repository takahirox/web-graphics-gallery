const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
export function camera({ az, el, r, target }, width, height) {
  const c = Math.cos(az),
    s = Math.sin(az),
    h = Math.sin(el),
    g = Math.cos(el);
  const right = [c, 0, -s],
    up = [-s * h, g, -c * h],
    back = [g * s, h, g * c];
  const eye = target.map((v, i) => v + r * back[i]);
  const view = [
    ...back.flatMap((b, i) => [right[i], up[i], b, 0]),
    -dot(eye, right),
    -dot(eye, up),
    -dot(eye, back),
    1,
  ];
  const fy = Math.min(2.48, (1.83 * width) / height),
    fx = (fy * height) / width;
  const projection = [fx, 0, 0, 0, 0, fy, 0, 0, 0, 0, -100 / 99.97, -1, 0, 0, -3 / 99.97, 0];
  return { eye, view, projection };
}

// WebGPU NDC has +Y up. Touch UVs and subimage texels have +Y down.
// Solve both projection rows at view Z = -1, including lens shift and skew.
export function screenRay({ eye, view: v, projection: p }, [u, t]) {
  const a = 2 * u - 1 + p[8],
    b = 1 - 2 * t + p[9];
  const det = p[0] * p[5] - p[1] * p[4];
  const x = (a * p[5] - b * p[4]) / det;
  const y = (b * p[0] - a * p[1]) / det;
  const dir = [0, 4, 8].map((i) => v[i] * x + v[i + 1] * y - v[i + 2]);
  return { eye, dir, at: (z) => eye.map((q, i) => q + z * dir[i]) };
}

export function project({ view, projection }, point) {
  const transform = (m, [x, y, z]) =>
    [0, 1, 2, 3].map((i) => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12]);
  const [x, y, , w] = transform(projection, transform(view, point));
  return w > 0 ? [0.5 + x / (2 * w), 0.5 - y / (2 * w)] : null;
}
