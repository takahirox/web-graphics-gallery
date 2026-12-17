// The optical volume and the solver share the same padded world grid.
@group(0) @binding(3) var water: texture_3d<f32>;
@group(0) @binding(4) var linear: sampler;
@group(0) @binding(5) var caustic: texture_2d<f32>;
fn density(p: vec3f) -> f32 {
  let uvw = ((p+vec3f(2,0,2))/u.grid.y+2.)/u.grid.x;
  return textureSampleLevel(water,linear,uvw,0).r;
}

struct Exit { distance: f32, inward: vec3f }
fn exitWater(p: vec3f, d: vec3f, bound: f32, estimate: f32, n: vec3f) -> Exit {
  let h = u.grid.y;
  var t = 0.;
  let threshold = 0.29;
  var last = 0.;
  // The entrance is a filtered ellipsoid envelope. Probe just inside it,
  // then follow only the first connected interval, stopping at opaque hits.
  for (var i=1; i<=9+7*i32(u.view.w); i++) {
    // Take longer steps inside dense liquid. Never integrate air all the
    // way to a distant studio hit when the traversal budget runs out.
    let step = h*mix(.68,1.55,smoothstep(.58,.96,last));
    t += step;
    if t>=bound { return Exit(bound,n); }
    let rho = density(p+d*t);
    if rho<threshold && last>=threshold {
      let path = t-step*(threshold-rho)/(last-rho);
      let q = p+d*path;
      let x = vec3f(h*.65,0,0);
      let grad = vec3f(density(q+x)-density(q-x),
                       density(q+x.yxz)-density(q-x.yxz),
                       density(q+x.yzx)-density(q-x.yzx));
      if dot(grad,d)<-0.04 { return Exit(path,normalize(grad)); }
      return Exit(path,n);
    }
    // Spray below grid resolution uses its volume-normalized chord.
    if i==2 && max(last,rho)<threshold {
      return Exit(min(bound,clamp(estimate,0.12*h,1.45*h)),n);
    }
    last = rho;
  }
  return Exit(t,n);
}

// Trace a vertical light sheet down to the first surface. A world-space
// light map stays attached to the bed even when the camera moves.
@fragment
fn top(@builtin(position) pos: vec4f) -> @location(0) f32 {
  let xz = pos.xy/32.-2.;
  if dot(xz,xz)>4. { return 0.; }
  let h = u.grid.y;
  var above = 0.;
  for (var i=i32(3.25/h)+1; i>=0; i--) {
    let y = h*f32(i);
    let rho = density(vec3f(xz.x,y,xz.y));
    if rho>0.45 { return y+h*(rho-.45)/(rho-above); }
    above = rho;
  }
  return 0.;
}

struct Photon {
  @builtin(position) position: vec4f,
  @location(0) offset: vec2f,
}
@vertex
fn photon(@builtin(vertex_index) i: u32) -> Photon {
  let id = i/6;
  let p = vec2i(i32(id%128),i32(id/128));
  let y = textureLoad(field,p,0).x;
  let xz = (vec2f(p)+.5)/32.-2.;
  let stride = select(3,2,u.view.w>0.);
  let a = vec2i(stride,0);
  let dx = textureLoad(field,p+a,0).x-textureLoad(field,p-a,0).x;
  let dz = textureLoad(field,p+a.yx,0).x-textureLoad(field,p-a.yx,0).x;
  let normal = normalize(vec3f(-dx,f32(stride)/16.,-dz));
  let ray = refract(vec3f(0,-1,0),normal,1./1.333);
  let bed = xz-ray.xz*y/ray.y;
  let corner = array<vec2f,6>(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),
                              vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i%6];
  let uv = (bed+corner*0.075)*vec2f(.5,-.5);
  if y<=0. || length(bed-u.ball.xz)<u.ball.w {
    return Photon(vec4f(2,2,0,1),corner);
  }
  return Photon(vec4f(uv,0,1),corner);
}
@fragment
fn focusLight(p: Photon) -> @location(0) f32 {
  // Normalized quadratic disk with a 2.4 texel radius.
  return max(0.,1.-dot(p.offset,p.offset))*.11052;
}
