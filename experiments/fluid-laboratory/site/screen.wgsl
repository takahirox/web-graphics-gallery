@vertex
fn screen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32(i & 1), f32(i >> 1))*4.0 - 1.0, 0, 1);
}
@group(0) @binding(1) var field: texture_2d<f32>;
@group(0) @binding(2) var thickness: texture_2d<f32>;

fn readDepth(p: vec2i, raw: bool) -> vec2f {
  let c = textureLoad(field,p,0).xy;
  if raw { return vec2f(c.x-2.5,textureLoad(thickness,p,0).x); }
  return c;
}

// Walk outwards from the center. Follow sloping sheets, stop each side
// independently at a jump. Reject foreground occluders. Cap the contribution
// of the distant background to roll the visible edge toward the silhouette.
fn narrow(p: vec2i, axis: vec2i, raw: bool) -> vec2f {
  let center = readDepth(p,raw);
  if center.y <= 0. { return vec2f(0); }
  let s = u.grid.z;
  let taps = 10 + 2*i32(u.view.w);
  let stride = max(1.,2.45*s/(u.view.z*f32(taps)));
  var sum = center;
  var total = 1.;
  var prev = vec2f(center.x);
  var live = vec2f(1);
  for (var i=1; i<=taps; i++) {
    let offset = axis*i32(round(f32(i)*stride));
    let a = readDepth(p-offset,raw);
    let b = readDepth(p+offset,raw);
    let z = vec2f(a.x,b.x);
    let dz = (z-prev)/s;
    let valid = vec2f(a.y,b.y)>vec2f(0);
    let keep = select(vec2f(0),1.-smoothstep(vec2f(.72),vec2f(1.65),abs(dz)),valid);
    let edge = select(1.-keep,vec2f(0),valid & (dz>vec2f(0)));
    let k = f32(i)/f32(taps);
    let w = live*exp(-2.8*k*k);
    let depth = keep*z+edge*(prev-0.36*s);
    let path = keep*vec2f(a.y,b.y)+edge*center.y;
    sum += vec2f(dot(w,depth),dot(w,path));
    total += dot(w,keep+edge);
    live *= keep;
    prev = z;
  }
  return sum/total;
}
@fragment
fn horizontal(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return narrow(vec2i(p.xy),vec2i(1,0),true);
}
@fragment
fn vertical(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return narrow(vec2i(p.xy),vec2i(0,1),false);
}

// Remove striding artifacts without diffusing a depth edge or extending a mask.
fn clean(p: vec2i, axis: vec2i) -> vec2f {
  let z = textureLoad(field,p,0).xy;
  if z.y<=0. { return vec2f(0); }
  var sum = z;
  var total = 1.;
  let radius = clamp(i32(round(0.64*u.grid.z/u.view.z)),2,10);
  for (var i=1; i<=radius; i++) {
    let a = textureLoad(field,p-axis*i,0).xy;
    let b = textureLoad(field,p+axis*i,0).xy;
    let dz = abs(vec2f(a.x,b.x)-z.x)/u.grid.z;
    let k = f32(i)/f32(radius);
    let w = select(vec2f(0),1.-smoothstep(vec2f(0.42),vec2f(1.55),dz),
                   vec2f(a.y,b.y)>vec2f(0)) * exp(-2.*k*k);
    sum += w.x*a+w.y*b;
    total += w.x+w.y;
  }
  return sum/total;
}
@fragment
fn cleanX(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return clean(vec2i(p.xy),vec2i(1,0));
}
@fragment
fn cleanY(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return clean(vec2i(p.xy),vec2i(0,1));
}
