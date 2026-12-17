@group(0) @binding(1) var<storage, read> particles: array<Particle>;
struct Splat {
  @builtin(position) position: vec4f,
  @location(0) disk: vec2f,
  @location(1) height: f32,
  @location(2) radius: f32,
}
@vertex
fn drop(@builtin(vertex_index) i: u32, @builtin(instance_index) j: u32) -> Splat {
  let a = particles[j];
  let radius = u.grid.z * mix(0.60, 1.10, smoothstep(0.04, 0.62, a.v.w));
  let corner = vec2f(f32(i & 1), f32(i >> 1))*2.0 - 1.0;
  let ndc = (project(a.p.xyz) + corner * radius) * 2.0 / (u.view.xy*u.view.z);
  return Splat(vec4f(ndc,0,1), corner, 5.0 + dot(a.p.xyz-focus, u.eye.xyz), radius);
}
struct Layers { @location(0) front: f32, @location(1) path: f32 }
@fragment
fn sphere(a: Splat) -> Layers {
  let h = sqrt(max(0.0,1.0-dot(a.disk,a.disk)));
  if h <= 0.0 { discard; }
  // Volume-normalize the integrated chord so overlapping kernels don't darken the pool.
  return Layers(a.height + a.radius*h, 0.477465*h*pow(u.grid.z,3.0)/(a.radius*a.radius));
}
