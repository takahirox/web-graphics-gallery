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
