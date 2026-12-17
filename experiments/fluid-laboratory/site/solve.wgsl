// Quadratic particle-grid transfer. Use the same 27 nodes in both directions.
// Signed fixed point makes atomic sums independent of workgroup scheduling.
struct Cell { mass: atomic<i32>, x: atomic<i32>, y: atomic<i32>, z: atomic<i32> }
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> cells: array<Cell>;

fn index(p: vec3u) -> u32 {
  let n = u32(u.grid.x);
  return p.x + n * (p.y + n * p.z);
}

fn weight(d: vec3f) -> f32 {
  let a = abs(d);
  let b = 1.5 - a;
  let w = select(0.5 * b * b, 0.75 - a * a, a < vec3f(0.5));
  return w.x * w.y * w.z;
}

fn gridPoint(p: vec3f) -> vec3f {
  return (p + vec3f(2, 0, 2)) / u.grid.y + 1.5;
}

@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  let particle = particles[id.x];
  let q = gridPoint(particle.p.xyz);
  let base = vec3u(floor(q - 0.5));
  for (var i = 0u; i < 27; i++) {
    let node = base + vec3u(i % 3, (i / 3) % 3, i / 9);
    let j = index(node);
    let amount = 4096.0 * weight(vec3f(node) - q);
    let momentum = vec3i(round(amount * particle.v.xyz));
    atomicAdd(&cells[j].mass, i32(round(amount)));
    atomicAdd(&cells[j].x, momentum.x);
    atomicAdd(&cells[j].y, momentum.y);
    atomicAdd(&cells[j].z, momentum.z);
  }
}

fn bounce(v: vec3f, n: vec3f) -> vec3f {
  return 0.985 * (v - 1.12 * min(0.0, dot(v, n)) * n);
}

@compute @workgroup_size(64)
fn advance(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  let particle = particles[id.x];
  var p = particle.p.xyz;
  let q = gridPoint(p);
  let base = vec3u(floor(q - 0.5));
  var pic = vec3f(0);
  var compression = vec3f(0);
  var density = 0.0;
  for (var i = 0u; i < 27; i++) {
    let node = base + vec3u(i % 3, (i / 3) % 3, i / 9);
    let j = index(node);
    let d = vec3f(node) - q;
    let w = weight(d);
    let m = f32(atomicLoad(&cells[j].mass));
    let momentum = vec3f(f32(atomicLoad(&cells[j].x)), f32(atomicLoad(&cells[j].y)),
                         f32(atomicLoad(&cells[j].z)));
    pic += w * momentum / max(m, 1.0);
    // Eight particles per cell at rest. No tensile forces across a free surface.
    let ratio = m / 32768.0;
    density += w * ratio;
    compression += w * d * clamp(ratio - 1.0, 0.0, 2.0);
  }
  let dt = u.grid.w;
  var v = mix(particle.v.xyz, pic, u.drive.y);
  v += dt * (vec3f(0, -9.81, 0) - (4.0 * 32.0 / u.grid.y) * compression);

  // A submerged angled pump recirculates existing water without creating mass.
  let nozzle = p.xz - vec2f(-1.05, -0.18);
  let feed = (1.0 - smoothstep(0.18, 0.52, length(nozzle))) *
             (1.0 - smoothstep(0.23, 0.55, p.y));
  v += dt * feed * u.drive.x * (vec3f(49, 164, 10) - 16.0 * v);
  let drag = project(p) - u.brush.xy;
  let force = u.brush.z * (1.0 - smoothstep(0.05, 0.64, length(drag)));
  v += dt * force * (vec3f(0, 62, 0) + u.right.xyz * (80.0*u.brush.w + 60.0*drag.x) - 7.0*v);

  v *= min(1.0, 6.5 / max(length(v), 0.0001));
  p += dt * v;
  let r = 0.46 * u.grid.z;
  let radial = length(p.xz);
  if radial > u.drive.z - r {
    let n = vec3f(-p.x, 0, -p.z) / radial;
    p += n * (radial - u.drive.z + r);
    v = bounce(v, n);
  }
  p.y = clamp(p.y, r, u.drive.w);
  if p.y == r { v = bounce(v, vec3f(0,1,0)); }
  if p.y == u.drive.w { v = bounce(v, vec3f(0,-1,0)); }
  let offset = p - u.ball.xyz;
  let radius = u.ball.w + r;
  if length(offset) < radius {
    var n = offset / max(length(offset), 0.0001);
    if length(offset) < 0.0001 { n = vec3f(0,1,0); }
    p = u.ball.xyz + radius * n;
    v = bounce(v, n);
    // Resolve the circle of intersection with the floor as a second constraint.
    if p.y < r {
      let rim = sqrt(radius*radius - pow(u.ball.y-r, 2.0));
      let out = normalize(vec2f(n.x + 0.00001, n.z));
      p = vec3f(u.ball.x + out.x*rim, r, u.ball.z + out.y*rim);
      v = bounce(v, vec3f(0,1,0));
    }
  }
  if !(all(abs(p) < vec3f(5)) && all(abs(v) < vec3f(8))) {
    p = vec3f(-1, 0.3, 0);
    v = vec3f(0);
  }
  particles[id.x] = Particle(vec4f(p, particle.p.w), vec4f(v, density));
}
