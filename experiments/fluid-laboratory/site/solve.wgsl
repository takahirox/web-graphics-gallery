// Quadratic particle-grid transfer. Use the same 27 nodes in both directions.
// Signed fixed point makes atomic sums independent of workgroup scheduling.
struct Cell { mass: atomic<i32>, x: atomic<i32>, y: atomic<i32>, z: atomic<i32> }
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> cells: array<Cell>;

@group(0) @binding(3) var<storage, read_write> solid: array<vec2f>;

// Approximate the part of the quadratic kernel already occupied by a solid.
// Precompute once, including the joint between the bed and the sphere.
@compute @workgroup_size(64)
fn boundaries(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&solid) { return; }
  let n = u32(u.grid.x);
  let node = vec3u(id.x % n, (id.x/n) % n, id.x/(n*n));
  let p = (vec3f(node)-1.5)*u.grid.y - vec3f(2,0,2);
  solid[id.x] = vec2f(occupied(p),occupied(p-0.5*u.grid.y));
}
fn occupied(p: vec3f) -> f32 {
  let dist = vec3f(p.y, u.drive.z-length(p.xz), length(p-u.ball.xyz)-u.ball.w);
  let free = smoothstep(vec3f(-1.0),vec3f(1.0),dist/u.grid.y);
  return 1.0 - free.x*free.y*free.z;
}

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

fn gridPoint(p: vec3f, centered: bool) -> vec3f {
  return (p + vec3f(2, 0, 2)) / u.grid.y + select(2.,1.5,centered);
}

// Use a half-cell shift between prediction and the last projection to
// reduce alignment with grid planes. Render-time scatter needs mass only.
override centered: bool = true;
override transfer: bool = true;
@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  let particle = particles[id.x];
  let q = gridPoint(particle.p.xyz,centered);
  let base = vec3u(floor(q - 0.5));
  for (var i = 0u; i < 27; i++) {
    let node = base + vec3u(i % 3, (i / 3) % 3, i / 9);
    let j = index(node);
    let amount = 4096.0 * weight(vec3f(node) - q);
    atomicAdd(&cells[j].mass, i32(round(amount)));
    if transfer {
      let momentum = vec3i(round(amount * particle.v.xyz));
      atomicAdd(&cells[j].x, momentum.x);
      atomicAdd(&cells[j].y, momentum.y);
      atomicAdd(&cells[j].z, momentum.z);
    }
  }
}

fn bounce(v: vec3f, n: vec3f) -> vec3f {
  return 0.985 * (v - 1.12 * min(0.0, dot(v, n)) * n);
}

fn constrain(position: vec3f, velocity: vec3f, density: f32) -> Particle {
  var p = position;
  var v = velocity;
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
  return Particle(vec4f(p,1),vec4f(v,density));
}

@compute @workgroup_size(64)
fn predict(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  let particle = particles[id.x];
  let p = particle.p.xyz;
  let dt = u.grid.w;
  var v = particle.v.xyz - vec3f(0,9.81*dt,0);
  // A submerged angled pump recirculates existing water without creating mass.
  let nozzle = p.xz - vec2f(-1.05, -0.18);
  let feed = (1.0 - smoothstep(0.15, 0.46, length(nozzle))) *
             (1.0 - smoothstep(0.29, 0.61, p.y));
  v += dt * feed * u.drive.x * (vec3f(52, 92, 7) - 15.0 * v);
  let drag = project(p) - u.brush.xy;
  let force = u.brush.z * (1.0 - smoothstep(0.05, 0.64, length(drag)));
  v += dt * force * (vec3f(0, 62, 0) + u.right.xyz * (80.0*u.brush.w + 60.0*drag.x) - 7.0*v);

  v *= min(1.0, 6.5 / max(length(v), 0.0001));
  particles[id.x] = constrain(p + dt*v, v, particle.v.w);
}

// Jacobi density projection. Re-scatter predicted positions after every
// correction. Air has zero pressure. Only the last pass applies PIC damping.
override finalPass: bool = false;
@compute @workgroup_size(64)
fn advance(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  let particle = particles[id.x];
  let p = particle.p.xyz;
  let q = gridPoint(p,finalPass);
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
    if finalPass {
      let momentum = vec3f(f32(atomicLoad(&cells[j].x)), f32(atomicLoad(&cells[j].y)),
                           f32(atomicLoad(&cells[j].z)));
      pic += w * momentum / max(m, 1.0);
    }
    let ratio = m / 4096.0 * pow(u.grid.z / u.grid.y, 3.0);
    density += w * ratio;
    compression += w * d * max(0., ratio + select(solid[j].y,solid[j].x,finalPass) - 1.);
  }
  // Relaxed gradient step in world units. Restrict each particle to a
  // fifth of a cell per sweep, and feed the displacement back into velocity.
  let delta = -1.65 * u.grid.y * compression;
  let correction = delta * min(1., 0.2*u.grid.y/max(length(delta),0.00001));
  var v = mix(particle.v.xyz, pic, select(0.,u.drive.y,finalPass)) + correction/u.grid.w;
  v *= min(1., 6.5/max(length(v),0.0001));
  particles[id.x] = constrain(p+correction,v,density);
}

// Filterable, world-space occupancy for secondary rays. The alpha-free
// density range 0..1 is sufficient to detect a transition into air.
@group(0) @binding(4) var volume: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(64)
fn pack(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&cells) { return; }
  let n = u32(u.grid.x);
  let node = vec3u(id.x % n, (id.x/n) % n, id.x/(n*n));
  let density = f32(atomicLoad(&cells[id.x].mass))/4096. * pow(u.grid.z/u.grid.y,3.);
  textureStore(volume,node,vec4f(density));
}
