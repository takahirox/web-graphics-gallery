struct Params {
  grid: vec4f, ball: vec4f, view: vec4f, right: vec4f, up: vec4f,
  eye: vec4f, drive: vec4f, brush: vec4f,
}
struct Particle { p: vec4f, v: vec4f }
@group(0) @binding(0) var<uniform> u: Params;
const focus = vec3f(0, 0.21, 0);

fn project(p: vec3f) -> vec2f {
  return vec2f(dot(p - focus, u.right.xyz), dot(p - focus, u.up.xyz));
}
