@vertex
fn screen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32(i & 1), f32(i >> 1))*4.0 - 1.0, 0, 1);
}
@group(0) @binding(1) var field: texture_2d<f32>;
@group(0) @binding(2) var thickness: texture_2d<f32>;

fn readDepth(p: vec2i, axis: vec2i) -> vec2f {
  let c = textureLoad(field,p,0).xy;
  if axis.x == 1 { return vec2f(c.x-5.0,textureLoad(thickness,p,0).x); }
  return c;
}

fn filterAxis(p: vec2i, axis: vec2i) -> vec2f {
  let center = readDepth(p,axis);
  if center.y == 0.0 { return center; }
  var sum = center;
  var total = 1.0;
  let taps = 6 + i32(u.view.w)*4;
  let stepSize = clamp(2.15*u.grid.z/u.view.z/f32(taps), 1.0, 4.0);
  for (var i = 1; i <= taps; i++) {
    let k = f32(i) / f32(taps);
    let offset = axis * i32(round(f32(i)*stepSize));
    for (var sign = -1; sign <= 1; sign += 2) {
      let c = readDepth(p+offset*sign,axis);
      let dz = (center.x-c.x)/(u.grid.z*1.85);
      let w = select(0.,exp(-2.8*k*k-1.2*dz*dz),c.y > 0.);
      sum += w*c;
      total += w;
    }
  }
  return sum/total;
}
@fragment
fn horizontal(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return filterAxis(vec2i(p.xy),vec2i(1,0));
}
@fragment
fn vertical(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return filterAxis(vec2i(p.xy),vec2i(0,1));
}
