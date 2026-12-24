struct Object {
  pose: vec4f,
  state: vec4f, // key, opening seconds (-1 closed), tint, selected
}
struct Mapping {
  projection: mat4x4f,
  view: mat4x4f,
  sensorProjection: mat4x4f,
  sensorView: mat4x4f,
  alignment: mat4x4f,
}
struct Frame {
  mapping: Mapping,
  viewport: vec4f,
  eye: vec4f, // w = rays
  sun: vec4f, // w = raw depth scale, zero for preview or negotiated no-depth AR
  energy: vec4f, // w = ambient estimate
  hit: vec4f, // w = marker radius
  objects: array<Object, 6>,
  reproject: f32,
  padding: f32,
  hasHistory: f32,
  placing: f32, // 2 requires positive clearance of a known blocker
}
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var sensor: texture_2d<f32>;
@group(0) @binding(2) var<storage,read_write> health: array<u32,2>;
@group(0) @binding(3) var<storage,read_write> viewerDepth: array<atomic<u32>>;
struct History {
  mapping: Mapping,
  reproject: f32,
  limits: array<vec2f>, // nearest valid sensor and viewer depths, in their own grids
}
@group(0) @binding(4) var<storage,read_write> history: History;
// A single outstanding contact owns this buffer until cancellation or commit.
// A lost fragment stays lost across subsequent clear frames and CPU readbacks.
struct Contact {
  eye: vec4f,
  ray: vec4f,
  id: u32,
  depth: f32,
}
@group(0) @binding(5) var<storage,read_write> contact: Contact;
@group(0) @binding(6) var ids: texture_2d<u32>;
@compute @workgroup_size(1)
fn confirm(){
  if contact.id==0u {return;}
  let point=contact.eye.xyz+contact.ray.xyz*contact.depth;
  let clip=f.mapping.projection*(f.mapping.view*vec4f(point,1));
  let uv=clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;
  if clip.w>0. && all(uv>=vec2f(0)) && all(uv<vec2f(1)){
    let pixel=vec2i(f.viewport.xy+uv*f.viewport.zw);
    if textureLoad(ids,pixel,0).x==contact.id {return;}
  }
  contact.id=0u;
}

const unknown = 0xffffffffu;
const minDepth = 0.08;
const maxDepth = 12.;

// Solve a*x + b*y = v for the two coordinates on a fixed depth plane.
fn solve(a:vec2f, b:vec2f, v:vec2f) -> vec2f {
  return vec2f(b.y*v.x-b.x*v.y,a.x*v.y-a.y*v.x)/(a.x*b.y-a.y*b.x);
}
fn unproject(p:mat4x4f, uv:vec2f, d:f32) -> vec3f {
  let ndc=uv*vec2f(2.,-2.)+vec2f(-1.,1.);
  let xy=solve(p[0].xy,p[1].xy,(ndc+p[2].xy)*d);
  return vec3f(xy,-d);
}
fn viewerPoint(tex:vec2f, d:f32) -> vec3f {
  let a=f.mapping.alignment;
  let uv=solve(a[0].xy,a[1].xy,tex-a[3].xy);
  let point=unproject(f.mapping.sensorProjection,uv,d);
  // Invert the rigid sensor view before applying the current eye transform.
  let world=transpose(f.mapping.sensorView)*vec4f(point-f.mapping.sensorView[3].xyz,0.);
  return (f.mapping.view*vec4f(world.xyz,1.)).xyz;
}
// A blocker and a distant fragment on the same viewer ray can project to
// different sensor columns. Forward-project each measured texel's footprint
// into a viewer grid, covering even partially intersected cells.
@compute @workgroup_size(8,8)
fn project(@builtin(global_invocation_id) tid:vec3u) {
  let size=textureDimensions(sensor);
  if any(tid.xy>=size) {return;}
  let d=f32(textureLoad(sensor,tid.xy,0).r)*f.sun.w;
  let valid=d>minDepth && d<maxDepth;
  // An invalid texel could contain a blocker anywhere in the sensor range.
  // Bound its entire frustum with the corners of both end planes. Mark these
  // cells above every measured value so a background splat cannot fill them.
  var lo=vec2f(size);
  var hi=vec2f(-1);
  var nearest=20.;
  for(var i=0u;i<select(8u,4u,valid);i++){
    let tex=vec2f(tid.xy+vec2u(i%2u,(i/2u)%2u))/vec2f(size);
    let plane=select(minDepth,maxDepth,i>=4u);
    let v=viewerPoint(tex,select(plane,d,valid));
    let clip=f.mapping.projection*vec4f(v,1.);
    if !(clip.w>0.) {
      // An unknown frustum reaching the eye plane has no finite projected
      // bounds. Veto this view without a full-screen splat.
      if !valid {atomicStore(&viewerDepth[size.x*size.y],unknown);}
      return;
    }
    let cell=(clip.xy/clip.w*vec2f(0.5,-0.5)+0.5)*vec2f(size);
    lo=min(lo,cell);
    hi=max(hi,cell);
    nearest=min(nearest,-v.z);
  }
  if any(hi<vec2f(0)) || any(lo>=vec2f(size)) {return;}
  let end=min(vec2u(hi),size-1u);
  let start=vec2u(max(lo,vec2f(0)));
  // Invert positive float bits so zero denotes no coverage and nearest wins.
  let value=select(unknown,~bitcast<u32>(nearest),valid);
  for(var y=start.y;y<=end.y;y++){
    for(var x=start.x;x<=end.x;x++){
      atomicMax(&viewerDepth[y*size.x+x],value);
    }
  }
}

fn nearestDepth(p:vec2i) -> f32 {
  let size = vec2i(textureDimensions(sensor));
  var nearest = 20.;
  // Erode holes and background edges. Never average foreground with background.
  for(var y = -1; y<=1; y++){
    for(var x = -1; x<=1; x++){
      let q = p + vec2i(x,y);
      if any(q<vec2i(0)) || any(q>=size) {return 0;}
      let d = f32(textureLoad(sensor,q,0).r)*f.sun.w;
      if !(d>minDepth && d<maxDepth) {return 0;}
      nearest = min(nearest,d);
    }
  }
  return nearest;
}
fn sensorDepth(uv:vec2f, alignment:mat4x4f, previous:bool) -> f32 {
  let mapped = alignment * vec4f(uv,0,1);
  let tex = mapped.xy / mapped.w;
  if !all(tex >= vec2f(0)) || !all(tex < vec2f(1)) { return 0; }
  let size = textureDimensions(sensor);
  let p = vec2u(tex * vec2f(size));
  if previous {return history.limits[p.y*size.x+p.x].x;}
  return nearestDepth(vec2i(p));
}
fn viewerLimit(index:u32) -> f32 {
  let bits=atomicLoad(&viewerDepth[index]);
  if bits==0u || bits==unknown {return 0.;}
  return bitcast<f32>(~bits);
}
fn viewerDepthAt(uv:vec2f, previous:bool) -> f32 {
  let size=textureDimensions(sensor);
  let q=vec2u(uv*vec2f(size));
  let index=q.y*size.x+q.x;
  if previous {return history.limits[index].y;}
  return viewerLimit(index);
}
// Snapshot conservative limits after drawing. Never retain an XR texture or
// feed temporally filtered results back into the next frame.
@compute @workgroup_size(8,8)
fn remember(@builtin(global_invocation_id) tid:vec3u) {
  let size=textureDimensions(sensor);
  if any(tid.xy>=size) {return;}
  let index=tid.y*size.x+tid.x;
  if index==0u {
    history.mapping=f.mapping;
    history.reproject=f.reproject;
  }
  var viewer=0.;
  if f.reproject!=0. {viewer=viewerLimit(index);}
  history.limits[index]=vec2f(nearestDepth(vec2i(tid.xy)),viewer);
}
fn covered(uv:vec2f) -> bool {
  if !all(uv>=vec2f(0)) || !all(uv<vec2f(1)) {return false;}
  // Even co-located cameras can have different projections. A displaced
  // sensor also needs the measured distance to account for parallax.
  var point=unproject(f.mapping.projection,uv,1.);
  if f.reproject!=0. {
    let d=viewerDepthAt(uv,false);
    if !(d>0.) {return false;}
    let world=transpose(f.mapping.view)*vec4f(point*d-f.mapping.view[3].xyz,0.);
    point=(f.mapping.sensorView*vec4f(world.xyz,1.)).xyz;
  }
  let clip=f.mapping.sensorProjection*vec4f(point,1.);
  if !(clip.w>0.) {return false;}
  let sensorUV=clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;
  return all(sensorUV>=vec2f(0)) && all(sensorUV<vec2f(1)) && sensorDepth(sensorUV,f.mapping.alignment,false)>0.;
}
fn footprintPoint(j:i32) -> vec3f {
  return f.hit.xyz+vec3f(f32(j%3-1),0,f32(j/3-1))*f.hit.w*0.78;
}
// A runtime hit supplies support. Use raw, valid measurements for a
// foreground veto, without letting holes erode the entire footprint.
// -1 foreground, 0 unknown, 1 distant, 2 consistent with the hit.
fn supportEvidence(p:vec3f) -> i32 {
  var evidence=0;
  let sensorPoint=f.mapping.sensorView*vec4f(p,1.);
  let clip=f.mapping.sensorProjection*sensorPoint;
  if clip.w>0. {
    let uv=clip.xy/clip.w*vec2f(0.5,-0.5)+0.5;
    let mapped=f.mapping.alignment*vec4f(uv,0,1);
    let tex=mapped.xy/mapped.w;
    if all(tex>=vec2f(0)) && all(tex<vec2f(1)) {
      let q=vec2u(tex*vec2f(textureDimensions(sensor)));
      let d=f32(textureLoad(sensor,q,0).r)*f.sun.w;
      if d>minDepth && d<maxDepth {
        if d+0.10 < -sensorPoint.z {return -1;}
        evidence=select(2,1,d > -sensorPoint.z+0.30);
      }
    }
  }
  if f.reproject!=0. {
    let view=f.mapping.view*vec4f(p,1.);
    let screen=f.mapping.projection*view;
    let uv=screen.xy/screen.w*vec2f(0.5,-0.5)+0.5;
    if screen.w>0. && all(uv>=vec2f(0)) && all(uv<vec2f(1)) {
      let d=viewerDepthAt(uv,false);
      if d>0. && d+0.10 < -view.z {return -1;}
    }
  }
  return evidence;
}
fn agrees(real:f32, expected:f32, surface:bool) -> bool {
  let gap=real-expected;
  if surface {return real>0. && gap>=-0.023 && gap<=0.065;}
  return real>0. && gap>0.008+0.004*expected;
}
fn visible(p:vec3f, surface:bool, mapping:Mapping, reproject:f32, previous:bool) -> bool {
  let v = mapping.sensorView * vec4f(p,1);
  let clip = mapping.sensorProjection*v;
  if !(clip.w>0.) {return false;}
  let uv = clip.xy/clip.w * vec2f(0.5,-0.5) + 0.5;
  if !all(uv>=vec2f(0)) || !all(uv<=vec2f(1)) {return false;}
  if !agrees(sensorDepth(uv,mapping.alignment,previous),-v.z,surface) {return false;}
  if reproject==0. {return true;}
  let view=mapping.view*vec4f(p,1);
  let screen=mapping.projection*view;
  let at=screen.xy/screen.w*vec2f(0.5,-0.5)+0.5;
  if !(screen.w>0.) || !all(at>=vec2f(0)) || !all(at<vec2f(1)) {return false;}
  return agrees(viewerDepthAt(at,previous),-view.z,surface);
}
@compute @workgroup_size(1)
fn inspect(){
  if f.sun.w==0. {
    health[0]=1u;
    health[1]=u32(f.hit.w>0.);
    return;
  }
  // A frustum crossing the eye plane invalidates the entire view, even
  // when the raw sensor probes miss the hole. Latch it before rendering.
  if f.reproject!=0. {
    let size=textureDimensions(sensor);
    if atomicLoad(&viewerDepth[size.x*size.y])==unknown {
      health[0]=0u;
      health[1]=0u;
      return;
    }
  }
  var n = 0u;
  for(var i=0u; i<25u; i++){
    let uv=(vec2f(f32(i%5u),f32(i/5u))+0.5)/5.;
    // Finite uncertainty footprints can cover the viewer even when most
    // sensor texels are valid. Count only probes with usable coverage in both.
    if covered(uv) {n++;}
  }
  // Latch failures across hunt submissions until the CPU pauses play.
  let usable=u32(n>=6u);
  if f.placing!=0. {
    health[0]=usable;
  }
  else {health[0] &= usable;}
  if f.hit.w<=0. {
    health[1]=0u;
    return;
  }
  var clearCenter=false;
  var blocked=0;
  var distant=0;
  for(var j=0; j<9; j++){
    let evidence=supportEvidence(footprintPoint(j));
    if evidence==1 {distant++;}
    if j==4 {clearCenter=evidence==2;}
    if evidence<0 {
      if j==4 {health[1]=2u;return;}
      blocked++;
    }
  }
  // Distinguish a measured veto from a ring withheld for missing clearance.
  // 0 withheld, 1 hit alone, 2 measured veto, 3 clear center.
  var support=select(1u,3u,clearCenter);
  if f.placing==2. && (usable==0u || !clearCenter) {support=0u;}
  health[1]=select(support,2u,blocked>=3 || distant>=6);
}
fn rotate(v:vec2f,a:f32)->vec2f{
  let c=cos(a);let s=sin(a);
  return vec2f(c*v.x+s*v.y,c*v.y-s*v.x);
}
fn yaw(v:vec3f,a:f32)->vec3f{
  let r=rotate(v.xz,a);return vec3f(r.x,v.y,r.y);
}
fn hinge(t:f32)->f32 {return smoothstep(0.,0.72,t)*1.88;}
struct Surface{
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f,
  @location(1) normal:vec3f,
  @location(2) local:vec3f,
  @location(3) @interpolate(flat) material:u32,
  @location(4) @interpolate(flat) index:u32,
}
fn vertex(p:vec3f,n:vec3f,m:u32,i:u32)->Surface{
  let pose=select(f.objects[i].pose,vec4f(0),m>=6u && m<=9u);
  let w=pose.xyz+yaw(p,pose.w);
  return Surface(f.mapping.projection*f.mapping.view*vec4f(w,1),w,yaw(n,pose.w),p,m,i);
}
@vertex fn model(@location(0) pos:vec3f,@location(1) normal:vec3f,
                 @location(2) data:vec2f,@builtin(instance_index) i:u32)->Surface{
  var p=pos; var n=normal;
  let t=f.objects[i].state.y;
  if data.y==1.{
    let pivot=vec2f(0.095,-0.07);
    let q=rotate(p.yz-pivot,hinge(t))+pivot;
    p=vec3f(p.x,q);
    n=vec3f(n.x,rotate(n.yz,hinge(t)));
  }else if data.y==2.{
    p.y+=0.135*smoothstep(0.3,1.1,t);
    p=yaw(p,t*3.); n=yaw(n,t*3.);
  }else if data.y>=3.{
    let k=data.y*2.4;
    let u=clamp((t-0.29-fract(k)*0.45)*0.96,0.,1.);
    p=p*sin(u*3.14159)+vec3f(sin(k)*u*0.15,0.082+u*(0.51-fract(k*3.)*0.14-0.29*u),cos(k)*u*0.13);
    if u==0. || u==1. {p=vec3f(0);}
  }
  return vertex(p,n,u32(data.x),i);
}
@vertex fn plane(@builtin(vertex_index) k:u32,@builtin(instance_index) i:u32)->Surface{
  let corners=array(vec2f(-1,-1),vec2f(1,-1),vec2f(1,1),vec2f(-1,-1),vec2f(1,1),vec2f(-1,1));
  let q=corners[k]*select(0.39,f.hit.w,i==5u);
  var s=vertex(vec3f(q.x,0.001,q.y),vec3f(0,1,0),select(10u,11u,i==5u),i);
  // One-pixel startup draw. With no hit, inspect sets health[1] to zero
  // and shade discards the fragment.
  if i==5u && f.hit.w==0. {s.clip=vec4f(corners[k],0.,1.);}
  return s;
}

// Slab intersection in coffer coordinates. Rotate rays into the moving lid.
fn boxHit(o:vec3f,d:vec3f,h:vec3f)->bool{
  let inv=1./select(d,vec3f(0.00001),abs(d)<vec3f(0.00001));
  let a=(-h-o)*inv;let b=(h-o)*inv;
  let lo=min(a,b);let hi=max(a,b);
  return max(max(lo.x,lo.y),max(lo.z,0.0005)) < min(min(hi.x,hi.y),hi.z);
}
fn trace(o:vec3f,d:vec3f,t:f32)->bool{
  if boxHit(o-vec3f(0,0.046,0),d,vec3f(0.109,0.044,0.069)){return true;}
  let a= -hinge(t);
  let q=rotate(o.yz-vec2f(0.095,-0.07),a)-vec2f(0.018,0.07);
  return boxHit(vec3f(o.x,q),vec3f(d.x,rotate(d.yz,a)),vec3f(0.11,0.019,0.061));
}
fn shadow(p:vec3f,l:vec3f,t:f32)->f32{
  let k=length(max(abs(p.xz)-vec2f(0.107,0.067),vec2f(0)));
  var sum=0.;
  if f.eye.w>0. {
    for(var j=0.;j<f.eye.w;j+=1.){
      let a=j*2.4;let r=0.24*sqrt((j+0.5)/f.eye.w);
      let ray=normalize(l+vec3f(cos(a),0,sin(a))*r);
      if trace(p,ray,t){sum+=0.54/f.eye.w;}
    }
  }
  return (sum+0.36*exp(-k*49.))*(1.-smoothstep(0.15,0.26,k));
}
fn hash(p:vec2f)->f32{return fract(sin(dot(p,vec2f(41.32,73.71)))*4531.71);}
fn room(p:vec3f,n:vec3f,m:u32)->vec3f{
  var albedo=vec3f(0.71,0.57,0.42);
  let grain=hash(floor((p.xy+p.zz)*920.));
  if m==6u{
    let uv=vec2f(p.x+0.31*floor(p.z*6.),p.z*6.);
    let seed=hash(floor(uv));
    let seam=smoothstep(0.,0.009,min(fract(uv.y),fract(uv.x)*5.));
    let wood=sin(uv.y*133.+sin(uv.x*9.+seed)*3.);
    albedo=vec3f(0.52,0.26,0.105)*(0.72+seed*0.4+wood*0.046+grain*0.05)*mix(0.36,1.,seam);
    let edge=length(max(abs(p.xz-vec2f(-0.98,0.61))-vec2f(0.9,0.37),vec2f(0)));
    albedo*=1.-0.85*exp(-8.*edge);
  }
  if m==7u{albedo=vec3f(0.023,0.155,0.153)*(0.58+0.56*grain+0.21*n.y);}
  if m==9u{albedo=vec3f(0.2,0.084,0.038);}
  let w=p.x-0.52*p.z+0.85*p.y;
  let light=smoothstep(-0.43,-0.32,w)*(1.-smoothstep(0.64,0.79,w))*(0.35+0.65*smoothstep(0.,0.036,abs(fract(w*2.3)-0.5)));
  return albedo*(0.41+max(0.,dot(n,f.sun.xyz))*(0.33+light*1.24))*vec3f(1.,0.93,0.87);
}
fn env(d:vec3f)->vec3f{
  let sky=mix(vec3f(0.39,0.22,0.1),vec3f(0.64,0.83,1.),smoothstep(-0.16,0.12,d.y));
  let strip=smoothstep(0.72,0.81,abs(d.x))*(1.-smoothstep(0.29,0.32,abs(d.y-0.38)));
  return sky*(0.2+0.76*abs(d.y))+vec3f(strip*2.8+6.*pow(max(0.,dot(d,f.sun.xyz)),64.));
}
fn surface(s:Surface,n:vec3f,v:vec3f)->vec3f{
  let m=s.material;let o=f.objects[s.index];let p=s.local;
  let l=f.sun.xyz;
  let h=normalize(l+v);
  let nl=max(0.,dot(n,l));let nv=max(0.01,dot(n,v));
  let nh=max(0.,dot(n,h));let vh=max(0.,dot(v,h));
  let r=reflect(-v,n);
  if m==4u{return vec3f(6.,2.8,0.32);}
  if m==5u{return vec3f(0.012,0.003,0.021);}
  if m==2u || m==3u{
    let tint=select(mix(vec3f(0.008,0.95,0.86),vec3f(0.07,0.43,1.),o.state.z),vec3f(0.96,0.12,0.28),m==3u);
    let ray=refract(-v,n,0.61);
    var glow=0.36;
    if f.eye.w>0. && trace(p,yaw(ray,-o.pose.w),o.state.y){glow=1.25;}
    // Shorter wavelengths bend further. Sample a stylized studio environment.
    let red=refract(-v,n,0.62);
    let blue=refract(-v,n,0.60);
    let sky=vec3f(env(red).r,env(ray).g,env(blue).b);
    let fire=pow(abs(sin(14.*vec3f(red.x,ray.x,blue.x)+6.*ray.z)),vec3f(4.));
    return tint*(glow*(0.15+fire)+0.56*sky)+env(r)*(0.18+pow(1.-nv,4.));
  }
  let scroll=abs(sin(390.*p.x+2.*sin(290.*p.y))+cos(340.*p.y));
  let engraving=1.-smoothstep(0.03,0.21,scroll);
  let metal=m==0u;
  let base=select(vec3f(0.011,0.023,0.096)+engraving*vec3f(0.045,0.03,0.007),
                  vec3f(0.94,0.53,0.137)*(1.-engraving*0.39),metal);
  let f0=select(vec3f(0.047),base,metal);
  let rough=select(0.24,0.31,metal)+engraving*0.09;
  let a2=pow(rough,4.);
  let denom=nh*nh*(a2-1.)+1.;
  let distribution=a2/(3.14159*denom*denom);
  let visibility=0.5/max(0.001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  let fresnel=f0+(1.-f0)*pow(1.-vh,5.);
  let diffuse=select(base,vec3f(0.),metal);
  var spec=env(r);
  if f.eye.w>0. && trace(p+yaw(n,-o.pose.w)*0.002,yaw(r,-o.pose.w),o.state.y){spec=vec3f(0.37,0.18,0.054);}
  return nl*f.energy.rgb*(diffuse*0.318+distribution*visibility*fresnel)+
         f.energy.w*(diffuse*0.5+spec*(f0+(1.-f0)*pow(1.-nv,5.)));
}
struct Pixel{@location(0) color:vec4f,@location(1) id:vec2u}
@fragment fn shade(s:Surface)->Pixel{
  let m=s.material;
  if health[0]==0u && m!=11u {discard;}
  if f.sun.w>0. && m!=11u {
    if !visible(s.world,m>=10u,f.mapping,f.reproject,false) {discard;}
    // A single clear sample cannot reveal a treasure or its shadow. Test the
    // same world point in the prior view so motion doesn't shift the mask.
    if f.hasHistory==0. ||
        !visible(s.world,m>=10u,history.mapping,history.reproject,true) {discard;}
  }
  let o=f.objects[s.index];
  if m==11u{
    if health[1]==0u || health[1]==2u {discard;}
    let r=length(s.local.xz)/f.hit.w;
    if r>1. || (r<0.945 && r>0.06){discard;}
    // A thin foreground edge may cover only part of an otherwise usable ring.
    if f.sun.w>0. && supportEvidence(s.world)<0 {discard;}
    return Pixel(vec4f(0.38,1.,0.85,1.),vec2u(0));
  }
  if m==10u{
    let a=shadow(s.local,yaw(f.sun.xyz,-o.pose.w),o.state.y);
    if a<0.005{discard;}
    return Pixel(vec4f(0.,0.,0.,a),vec2u(0));
  }
  let v=normalize(f.eye.xyz-s.world);
  var n=normalize(s.normal);
  if dot(n,v)<0.{n= -n;}
  var c:vec3f;
  if m>=6u {c=room(s.world,n,m);}else{c=surface(s,n,v);}
  if m<6u && o.state.w>0. {c+=vec3f(0.03,0.55,0.38)*pow(1.-abs(dot(n,v)),2.);}
  let mapped=clamp((c*(2.51*c+0.03))/(c*(2.43*c+0.59)+0.14),vec3f(0),vec3f(1));
  let selectable=m<6u && o.state.y<0. && (f.placing!=0. || distance(f.eye.xyz,o.pose.xyz)<=1.85);
  return Pixel(vec4f(pow(mapped,vec3f(1./2.2)),1.),vec2u(select(0u,u32(o.state.x),selectable),bitcast<u32>(1./s.clip.w)));
}
