// Rebuild a linked grid only for rendered frames. A zero link ends a bin.
// Cell width equals the support radius, so a 3x3x3 search is sufficient.
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read_write> heads: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> links: array<u32>;
struct Kernel {
  center: vec4f, // view position, central half chord
  ellipse: vec4f, // half extents, correlation, volume weight
  slope: vec2f,
}
@group(0) @binding(4) var<storage, read_write> kernels: array<Kernel>;
const support = 2.5;

fn bin(p: vec3f) -> vec3u {
  return vec3u((p + vec3f(2,0,2)) / (support*u.grid.z)) + 1;
}

fn key(b: vec3u) -> u32 {
  let n = u32(ceil(4./(support*u.grid.z))) + 2;
  return b.x + n*(b.y + n*b.z);
}

@compute @workgroup_size(64)
fn insert(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  links[id.x] = atomicExchange(&heads[key(bin(particles[id.x].p.xyz))],id.x+1);
}

// Weighted PCA without diagonalization. An affine function of covariance
// shares its eigenvectors. The identity term keeps sheets invertible and
// the trace bound limits the largest eigenvalue even for collinear jets.
@compute @workgroup_size(64)
fn fit(@builtin(global_invocation_id) id: vec3u) {
  if id.x >= arrayLength(&particles) { return; }
  let p = particles[id.x].p.xyz;
  let s = u.grid.z;
  let base = bin(p)-1;
  var mean = vec3f(0);
  var second = mat3x3f();
  var mass = 0.;
  var core = 0.;
  for (var i=0u; i<27; i++) {
    let cell = base + vec3u(i%3, (i/3)%3, i/9);
    var link = atomicLoad(&heads[key(cell)]);
    while link != 0 {
      let j = link-1;
      let d = (particles[j].p.xyz-p)/s;
      let r2 = dot(d,d);
      let k = max(0.,1.-r2/(support*support));
      core += max(0.,1.-2.*r2);
      let w = k*k;
      mean += w*d;
      second += mat3x3f(d*d.x,d*d.y,d*d.z)*w;
      mass += w;
      link = links[j];
    }
  }
  mean /= mass;
  let cov = second*(1./mass)-mat3x3f(mean*mean.x,mean*mean.y,mean*mean.z);
  let trace = cov[0].x+cov[1].y+cov[2].z;
  let connected = smoothstep(1.,4.,mass);
  // Coincident samples can have nearly zero covariance despite substantial
  // mass. Fall back toward a volume-equivalent sphere for such clusters.
  let crowded = smoothstep(1.5,4.,core);
  let radius2 = mix(mix(0.36,0.21,connected),1.02,crowded);
  let shape = mat3x3f(radius2,0,0, 0,radius2,0, 0,0,radius2)
            + cov*min(2.12,(3.0-radius2)/max(trace,0.001));
  // Limit inward movement and leave the contact line attached to the solids.
  let clearance = min(min(p.y,2.-length(p.xz)),length(p-u.ball.xyz)-u.ball.w);
  let shift = min(0.66,0.55/max(length(mean),0.001))*smoothstep(.4,1.5,clearance/s);
  let center = p + shift*s*mean;
  let basis = mat3x3f(u.right.xyz,u.up.xyz,u.eye.xyz);
  let a = transpose(basis)*shape*basis;
  // Schur complement gives the depth interval conditional on screen xy.
  let extent = sqrt(vec2f(a[0].x,a[1].y));
  let correlation = a[0].y/(extent.x*extent.y);
  let det = a[0].x*a[1].y-a[0].y*a[0].y;
  let slope = mat2x2f(a[1].y,-a[0].y,-a[0].y,a[0].x)*a[2].xy/det;
  let halfChord = s*sqrt(max(0.,a[2].z-dot(slope,a[2].xy)));
  kernels[id.x] = Kernel(vec4f(transpose(basis)*(center-focus),halfChord),
    vec4f(s*extent,correlation,0.477465*s/sqrt(det)),slope);
}

@group(0) @binding(5) var<storage, read> shapes: array<Kernel>;
struct Splat {
  @builtin(position) position: vec4f,
  @location(0) disk: vec2f,
  @location(1) height: f32,
  @location(2) @interpolate(flat) params: vec3f,
}

// One triangle list for the entire batch, without per-instance setup.
@vertex
fn drop(@builtin(vertex_index) i: u32) -> Splat {
  let a = shapes[i/6];
  let corner = array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),
                              vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i%6];
  let offset = corner*a.ellipse.xy;
  let ndc = (a.center.xy+offset)*2./(u.view.xy*u.view.z);
  let height = 2.5+a.center.z+dot(a.slope,offset);
  return Splat(vec4f(ndc,0,1),corner,height,vec3f(a.ellipse.zw,a.center.w));
}
struct Layers { @location(0) front: f32, @location(1) path: f32 }
@fragment
fn ellipsoid(a: Splat) -> Layers {
  let r = a.params.x;
  let q = (dot(a.disk,a.disk)-2.*r*a.disk.x*a.disk.y)/(1.-r*r);
  if q>=1. { discard; }
  let h = sqrt(1.-q);
  return Layers(a.height+a.params.z*h,a.params.y*h);
}
