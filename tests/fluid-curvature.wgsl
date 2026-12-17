// Offline control. Two explicit curvature-flow steps on the orthographic
// depth graph in pixel units, with zero flux across large jumps.
fn diff(p: vec2i, center: f32) -> f32 {
  let q = textureLoad(field,p,0).xy;
  let d = q.x-center;
  return select(0.,d/u.view.z,q.y>0. && abs(d)<1.5*u.grid.z);
}

fn flow(p: vec2i) -> vec2f {
  let z = textureLoad(field,p,0).xy;
  if z.y<=0. { return z; }
  let a = vec2i(1,0);
  let b = vec2i(0,1);
  let l = diff(p-a,z.x);
  let r = diff(p+a,z.x);
  let t = diff(p-b,z.x);
  let d = diff(p+b,z.x);
  let x = (r-l)*.5;
  let y = (d-t)*.5;
  let xy = (diff(p+a+b,z.x)+diff(p-a-b,z.x)-diff(p+a-b,z.x)-diff(p-a+b,z.x))*.25;
  let speed = ((1.+y*y)*(l+r)+(1.+x*x)*(t+d)-2.*x*y*xy)/(1.+x*x+y*y);
  return vec2f(z.x+.2*u.view.z*speed,z.y);
}
@fragment
fn cleanX(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return flow(vec2i(p.xy));
}
@fragment
fn cleanY(@builtin(position) p: vec4f) -> @location(0) vec2f {
  return flow(vec2i(p.xy));
}
