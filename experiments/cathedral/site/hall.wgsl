struct Camera {
  eye: vec3f, dispersion: f32,
  forward: vec3f, sampleCount: f32,
  right: vec3f, focalX: f32,
  up: vec3f, focalY: f32,
  sun: vec3f, seed: f32,
  jitter: vec2f, size: vec2f,
  mode:f32, fixture:f32, capture:f32, waterStart:f32,
  motionFrames: f32, settling: f32,
}
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var shadow: texture_depth_2d;
@group(0) @binding(2) var compare: sampler_comparison;
@group(0) @binding(3) var linear: sampler;
@group(0) @binding(4) var probe: texture_cube<f32>;
@group(0) @binding(5) var<uniform> planes: array<vec4f,24>;
@group(0) @binding(6) var mirror: texture_2d<f32>;
@group(0) @binding(7) var current: texture_2d<f32>;
@group(0) @binding(8) var history: texture_2d<f32>;
@group(0) @binding(9) var depth: texture_depth_2d;

@group(0) @binding(10) var mineral: texture_2d<f32>;
@group(0) @binding(11) var repeatUV: sampler;

const center = vec3f(0,2.96,0);
const sunColor = vec3f(1,.77,.48);
@group(0) @binding(12) var<storage,read> charts: array<vec4u>;
@group(0) @binding(13) var cache: texture_2d<f32>;
@group(0) @binding(14) var floorLight: texture_2d<f32>;
@group(0) @binding(15) var<uniform> prior: Camera;
@group(0) @binding(25) var oldDepth: texture_depth_2d;
@group(0) @binding(26) var preview: texture_2d<f32>;
const near = .04;
struct Surface {
  @builtin(position) pos: vec4f,
  @location(0) p: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) id: u32,
  @location(3) shade: f32,
  @location(4) uv: vec2f,
  @location(5) @interpolate(flat) rect: vec4f,
}

@vertex fn project(@builtin(vertex_index) i:u32,@location(0) p: vec4f, @location(1) n: vec4f) -> Surface {
  let q = p.xyz-cam.eye;
  let z = dot(q,cam.forward);
  let xy = vec2f(dot(q,cam.right)*cam.focalX,dot(q,cam.up)*cam.focalY);
  let waterFace=u32(p.w)==9;
  let k=i%6;
  let corners=array<vec2f,6>(vec2f(0),vec2f(1,0),vec2f(1),vec2f(0),vec2f(1),vec2f(0,1));
  let last=arrayLength(&charts)-1;
  let index=select(min(i/6,last),last,waterFace);
  let uv=corners[select(k,i-(u32(cam.waterStart)),waterFace)];
  return Surface(vec4f(xy+cam.jitter*z,z-near,z),p.xyz,n.xyz,u32(p.w),n.w,uv,vec4f(charts[index]));
}

// Orthographic light space, centered on the building.
fn lightSpace(world: vec3f) -> vec3f {
  let x = normalize(cross(cam.sun,vec3f(0,1,0)));
  let y = cross(x,cam.sun);
  let q = world-vec3f(0,6,0);
  return vec3f(dot(q,x)/19,dot(q,y)/17,.5-dot(q,cam.sun)/44);
}
@vertex fn lightVertex(@location(0) p: vec4f) -> @builtin(position) vec4f {
  return vec4f(lightSpace(p.xyz),1);
}
fn visibility(p: vec3f) -> f32 {
  let t = lightSpace(p);
  return textureSampleCompareLevel(shadow,compare,t.xy*vec2f(.5,-.5)+.5,t.z-.00035);
}
fn hash(p: vec2f) -> f32 {
  var v = fract(p.xyx*vec3f(.1031,.11369,.13787));
  v += dot(v,v.yzx+19.19);
  return fract((v.x+v.y)*v.z);
}
fn noise(p: vec2f) -> f32 {
  let a = floor(p);
  let t = smoothstep(vec2f(0),vec2f(1),fract(p));
  return mix(mix(hash(a),hash(a+vec2f(1,0)),t.x),
             mix(hash(a+vec2f(0,1)),hash(a+1),t.x),t.y);
}
fn rose(uv: vec2f, width: f32) -> vec3f {
  let r = length(uv);
  let a = atan2(uv.y,uv.x+.000001);
  let spoke = abs(sin(20*a));
  let petals = abs(r-2.12-.98*cos(10*a));
  let rim = abs(r-3.83);
  let metal = min(abs(r-3.64),min(abs(r-.85),min(petals,r*spoke*.05)));
  var pane = mix(vec3f(.002,.018,.09),vec3f(.03,.56,.83),.5+.5*cos(r*11+spoke*2));
  pane = mix(pane,vec3f(.95,.2,.024),smoothstep(.45,.9,sin(10*a+r*2)));
  let frame = smoothstep(.022,.03+width,metal);
  return mix(vec3f(.045,.056,.06),pane*1.28,frame)*(1-smoothstep(3.55,3.66,r))
       + sunColor*(8*exp(-rim*34)+.38*exp(-rim*3)+2*exp(-abs(r-.8)*42));
}

// Emission is shared by the visible windows and the transport sources.
// A negative value marks an ordinary reflecting surface.
fn emission(id:u32,p:vec3f,width:f32) -> vec3f {
  if(cam.fixture>0) { return vec3f(-1); }
  let end=p.xy-vec2f(0,4.9);
  if(id==5 && length(end)<4.33) { return rose(end,width)*1.45; }
  if(id==6) {
    let uv=vec2f(p.z,p.y);
    let lattice=vec2f(uv.x+uv.y,uv.x-uv.y)*1.28;
    let edge=abs(fract(lattice)-.5);
    let lead=mix(smoothstep(.435,.49,max(edge.x,edge.y)),.14,smoothstep(.08,.48,width));
    let tint=mix(vec3f(.055,.34,.86),vec3f(1.55,1.19,.69),smoothstep(1.6,6.,p.y));
    let jewel=step(.77,hash(floor(lattice)));
    return mix(tint,vec3f(.72,.14,.04),jewel*.56)*(1-.94*lead);
  }
  if(id==7) { return sunColor*5; }
  return vec3f(-1);
}
fn diffuse(id:u32,p:vec3f) -> vec3f {
  if(cam.fixture>0) {
    if(id==1) { return vec3f(.78,.045,.022); }
    if(id==3) { return vec3f(.03,.66,.08); }
    return vec3f(.71);
  }
  switch id {
    case 1u: { return vec3f(.048,.095,.108); }
    case 2u: { return vec3f(0); }
    case 3u: {
      let k=floor(p.xz/1.25);
      return mix(vec3f(.058,.09,.107),vec3f(.38,.36,.29),step(.5,fract((k.x+k.y)*.5)));
    }
    case 4u: { return vec3f(.19,.32,.34); }
    case 9u: { return vec3f(.021,.17,.19); }
    default: { return vec3f(.61,.49,.34); }
  }
}
// Direct irradiance divided by pi. Normal bias and a small fixed disk PCF.
fn sunlight(p:vec3f,n:vec3f) -> vec3f {
  let nl=max(dot(n,cam.sun),0);
  if(nl<=0) { return vec3f(0); }
  let q=p+n*.037;
  let t=lightSpace(q);
  let uv=t.xy*vec2f(.5,-.5)+.5;
  let a=vec2f(.00066,.00031);
  let b=vec2f(-a.y,a.x);
  let z=t.z-.00039;
  let shadowing=.25*(textureSampleCompareLevel(shadow,compare,uv+a,z)
    +textureSampleCompareLevel(shadow,compare,uv-a,z)
    +textureSampleCompareLevel(shadow,compare,uv+b,z)
    +textureSampleCompareLevel(shadow,compare,uv-b,z));
  return sunColor*(2.6*shadowing*nl);
}
fn irradiance(s:Surface) -> vec3f {
  let side=select(s.rect.w,0.,dot(cam.eye-s.p,s.normal)>0);
  let xy=s.rect.xy+vec2f(0,side)+clamp(s.uv*s.rect.zw,vec2f(.5),s.rect.zw-.5);
  return textureSampleLevel(cache,linear,xy/512,0).rgb;
}
fn focus(p:vec3f) -> vec3f {
  let q=textureSampleLevel(floorLight,linear,p.xz/vec2f(18,32)+.5,0).rgb*(255./90.);
  return q*q*sunColor*2.6;
}
fn fresnel(f0:vec3f,c:f32) -> vec3f {
  return f0+(1-f0)*pow(1-saturate(c),5);
}

// Leave the linear color channels untouched. Half floats represent all these
// integer tags exactly. Zero is reserved for reactive surfaces and clear sky.
fn surfaceTag(id:u32,n:vec3f) -> f32 {
  let q=vec3u(round((n+1)*vec3f(3.5,1.5,3.5)));
  return f32((id<<8) | (q.x<<5) | (q.y<<3) | q.z);
}

// Area of a narrow stripe under a one-dimensional box footprint.
fn stripe(distance:f32, radius:f32, width:f32) -> f32 {
  let halfWidth=max(.0001,width*.5);
  return saturate((radius-distance+halfWidth)/(2*halfWidth))
       - saturate((-radius-distance+halfWidth)/(2*halfWidth));
}

@fragment fn stone(s: Surface) -> @location(0) vec4f {
  let p=s.p;
  let v=normalize(cam.eye-p);
  var n=normalize(select(-s.normal,s.normal,dot(v,s.normal)>0));
  let dx=dpdx(n);
  let dy=dpdy(n);
  let spread=max(dot(dx,dx),dot(dy,dy));
  let tag=surfaceTag(s.id,n);

  let footprint=max(length(dpdx(p)),length(dpdy(p)));
  let glow=emission(s.id,p,footprint);
  if(glow.x>=0) {
    let flash=select(0.,pow(max(dot(-v,cam.sun),0),48)*5,s.id==6);
    return vec4f(select(glow+sunColor*flash,vec3f(0),cam.mode==2),tag);
  }
  let indirect=irradiance(s);
  if(cam.fixture>0) {
    let direct=select(sunlight(p,n),vec3f(0),cam.mode==2);
    return vec4f(diffuse(s.id,p)*.96*(direct+indirect),tag);
  }
  if(s.id==9) { return vec4f(diffuse(9,p)*(indirect+sunlight(p,n)+focus(p)),1); }

  let horizontal=abs(n.y)>.72;
  let side=abs(n.x)>abs(n.z);
  var uv=select(vec2f(select(p.x,p.z,side),p.y),p.xz,horizontal);
  var u=select(vec3f(1,0,0),vec3f(0,0,1),side && !horizontal);
  var w=select(vec3f(0,1,0),vec3f(0,0,1),horizontal);
  if(s.id==4 && abs(p.x)<5.75) {
    uv=vec2f(6*atan2(p.x,p.y-6.35),p.z);
    w=vec3f(0,0,1);
    u=normalize(cross(w,n));
  }
  let scale=select(vec2f(1.35,.64),vec2f(1.25),s.id==3);
  var cell=uv/scale;
  if(s.id!=3) { cell.x+=fract(floor(cell.y)*.5); }
  let edge=(.5-abs(fract(cell)-.5))*scale;
  let joint=min(edge.x,edge.y);
  let width=min(.2,footprint);
  let seam=1-stripe(joint,.007,max(.01,width));
  let grain=textureSampleLevel(mineral,repeatUV,uv*.38,log2(max(.001,footprint*195)))-.5;
  let vein=1-smoothstep(.01,.14+footprint,abs(sin(dot(uv,vec2f(1.65,2.7))+grain.r*4)));
  var base=diffuse(s.id,p);
  var rough=.63;
  var metal=select(0.,1.,s.id==2);
  if(s.id==1 || s.id==3) {
    rough=select(.3,.24,s.id==3);
    base+=vec3f(.09,.084,.065)*vein;
  }
  if(s.id==3) {
    let border=min(abs(abs(p.x)-4.1),abs(abs(p.z)-7.5));
    let lozenge=abs(dot(abs(fract(cell)-.5),scale)-.53);
    metal=max(stripe(border,.035,width),stripe(abs(joint-.069),.009,width));
    metal=max(metal,stripe(lozenge,.015,width*1.414)*smoothstep(.09,.11,joint));
  }
  if(s.id==4) {
    base*=.4+.6*smoothstep(.04,.09,joint);
    metal=stripe(abs(joint-.07),.014,width);
  }
  let bevel=.21*(1-metal)*stripe(joint,.019,max(.022,width));
  let ridge=select(w,u,edge.x<edge.y)*sign(select(fract(cell.y),fract(cell.x),edge.x<edge.y)-.5);
  let bump=grain.g*u+grain.b*w;
  let slope=bump*mix(.16,.05,metal)+bevel*ridge;
  n=normalize(n+slope-n*dot(slope,n));
  let fleck=(.91+.16*hash(floor(cell))+.34*grain.r)*s.shade*(.57+.43*seam);
  let albedo=base*fleck*(1-metal);
  if(cam.mode==2) { return vec4f(albedo*.96*indirect,tag); }
  rough=clamp(mix(rough,.26,metal)+grain.a*.18,.19,.85);
  let f0=mix(vec3f(.04),vec3f(.91,.56,.21),metal);
  let h=(cam.sun+v)/max(.00001,length(cam.sun+v));
  let nv=max(.001,dot(n,v));
  let nl=max(.001,dot(n,cam.sun));
  let nh=saturate(dot(n,h));
  // Add the projected normal variance to squared GGX alpha. Bound the
  // broadening at grazing angles and on subpixel cylinders.
  let a2=rough*rough*rough*rough+min(.024,.16*(dot(dx,dx)+dot(dy,dy)));
  let denom=1+nh*nh*(a2-1);
  let distribution=a2/(denom*denom); // pi * GGX
  let smith=.5/(nl*sqrt(nv*nv*(1-a2)+a2)+nv*sqrt(nl*nl*(1-a2)+a2));
  let f=fresnel(f0,dot(v,h));
  let direct=sunlight(p,n)*((1-f)*albedo+f*distribution*smith);
  var spec=vec3f(0);
  if(cam.capture==0 && rough<.5) {
    // Integrate along the dominant curvature instead of blurring across
    // the entire flute. Each tap covers part of the reflection footprint.
    let moving=cam.motionFrames>0;
    let lod=max(rough*7,min(4.5,.5*log2(1+spread*select(512.,4800.,moving))));
    if(moving && spread>.0004) {
      let shift=pixelShift();
      let axis=n+clamp(dx*shift.x+dy*shift.y,vec3f(-.2),vec3f(.2));
      let stepN=select(dy,dx,dot(dx,dx)>dot(dy,dy))*.25;
      spec=.5*(environment(p,reflect(-v,normalize(axis+stepN)),lod)
              +environment(p,reflect(-v,normalize(axis-stepN)),lod));
    } else {
      spec=environment(p,reflect(-v,n),lod);
    }
    spec*=fresnel(f0,nv)*(1-rough*.55);
  }
  var caustic=vec3f(0);
  if(s.id==3) { caustic=focus(p); }
  // Paving and vault inlays share the brass class, keeping the normal bits.
  let material=select(tag,f32((2u<<8) | (u32(tag)&255)),metal>.5);
  return vec4f(direct+albedo*.96*(indirect+caustic)+spec,material);
}

// Intersect an escaping ray with the room boundary before looking up radiance
// from the center. The probe includes both end walls and the side aisles.
fn environment(p: vec3f,d: vec3f,lod:f32) -> vec3f {
  let wall = select(vec3f(-9,0,-16),vec3f(9,12.6,16),d>vec3f(0));
  let t = abs(wall-p)/max(abs(d),vec3f(.00001));
  return textureSampleLevel(probe,linear,p+d*min(t.x,min(t.y,t.z))-center,lod).rgb;
}
fn transmit(entry: vec3f,incident: vec3f,normal: vec3f,index: f32) -> vec3f {
  var p = entry-center;
  var ray = refract(incident,normal,1/index);
  for (var bounce=0; bounce<3; bounce++) {
    var distance = 100.;
    var exit = vec3f(0);
    for (var i=0; i<24; i++) {
      let plane = planes[i];
      let slope = dot(ray,plane.xyz);
      let t = (plane.w-dot(p,plane.xyz))/max(slope,.000001);
      if (slope>.000001 && t<distance) { distance=t; exit=plane.xyz; }
    }
    p += ray*distance;
    let out = refract(ray,-exit,index);
    if (dot(out,out)>.1) { return environment(p+center,out,0); }
    ray = reflect(ray,exit);
  }
  return vec3f(.03,.13,.15);
}
fn pixelShift() -> vec2f {
  return cam.jitter*cam.size*vec2f(.5,-.5);
}

// Keep current-frame optics centered inside the jittered silhouette.
fn opticalPoint(p:vec3f) -> vec3f {
  let shift=pixelShift();
  let offset=dpdx(p)*shift.x+dpdy(p)*shift.y;
  return select(p,p+offset,cam.motionFrames>0);
}

@fragment fn glass(s: Surface) -> @location(0) vec4f {
  let p=opticalPoint(s.p);
  if(cam.mode==2) { return vec4f(0); }
  let d = normalize(p-cam.eye);
  let n = s.normal;
  let ray = reflect(d,n);
  let fresnel = .1+.9*pow(1-clamp(-dot(n,d),0.,1.),5);
  let delta = .052*cam.dispersion;
  var rgb = transmit(p,d,n,1.48);
  if (delta>0) {
    rgb.r = transmit(p,d,n,1.48-delta).r;
    rgb.b = transmit(p,d,n,1.48+delta).b;
  }
  let flash = pow(max(0.,dot(ray,cam.sun)),24);
  return vec4f(mix(rgb*vec3f(.9,1.12,1.28),environment(p,ray,0),fresnel)+6*flash+vec3f(.025,.059,.073),0);
}
@fragment fn water(s: Surface) -> @location(0) vec4f {
  let p=opticalPoint(s.p);
  let d = normalize(p-cam.eye);
  let uv = p.xz;
  let wave = vec2f(noise(uv*vec2f(4,13)),noise(uv*vec2f(2,9)))-.5;
  let n = normalize(vec3f(.045*wave.x,1,.095*wave.y+.012*sin(22*length(uv))));
  let ray = refract(d,n,1/1.333);
  let bed = clamp(uv-.42*ray.xz/ray.y,vec2f(-3.5,-6.5),vec2f(3.5,6.5));
  let tile = abs(fract(bed*2)-.5);
  let indirect=irradiance(s);
  let diffuse = vec3f(.015,.21,.24)*(.7+.5*noise(bed))*(1-.46*smoothstep(.47,.5,max(tile.x,tile.y)));
  if(cam.mode==2) { return vec4f(diffuse*indirect,0); }
  let pixel=s.pos.xy+select(vec2f(0),pixelShift(),cam.motionFrames>0);
  let reflected=textureSampleLevel(mirror,linear,pixel/cam.size+wave*vec2f(.009,.032),0).rgb;
  let fresnel = .21+.79*pow(1-clamp(-dot(n,d),0.,1.),4);
  return vec4f(mix(diffuse*(indirect+sunlight(s.p,n)+focus(s.p)),reflected,fresnel),0);
}

@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.,3.,i==1),select(-1.,3.,i==2),0,1);
}
fn normalBins(tag:u32) -> vec3f {
  return vec3f(vec3u((tag>>5)&7,(tag>>3)&3,tag&7));
}

fn resolveMotion(pixel:vec2i,relative:vec3f,sample:vec4f,haze:vec3f) -> vec3f {
  let tag=u32(sample.a);

  let q=cam.eye-prior.eye+relative;
  let z=dot(q,prior.forward);
  if(z<=near) { return haze; }
  let projected=vec2f(dot(q,prior.right)*prior.focalX,dot(q,prior.up)*prior.focalY)/z;
  // History is reconstructed on a pixel-centered grid. The depth/tag
  // in each cell comes from its jittered raster sample.
  let uv=projected*vec2f(.5,-.5)+.5;
  if(any(uv<vec2f(0)) || any(uv>=vec2f(1))) { return haze; }
  let coord=uv*cam.size-.5;
  let base=vec2i(floor(coord));
  let fraction=fract(coord);
  var sum=vec3f(0);
  var weight=0.;
  let material=tag>>8;
  let bins=normalBins(tag);
  let tolerance=.002+z*min(.035,5./(cam.size.x*cam.focalX));
  // Skip primary-surface history for refraction and planar reflection.
  for(var i=0;tag!=0 && i<4;i++) {
    let corner=vec2i(i%2,i/2);
    let p=base+corner;
    if(any(p<vec2i(0)) || any(p>=vec2i(cam.size))) { continue; }
    let old=textureLoad(history,p,0);
    let id=u32(old.a);
    let depthZ=near/max(.0001,1-textureLoad(oldDepth,p,0));
    if(id==0 || (id>>8)!=material || abs(depthZ-z)>tolerance) { continue; }
    let diff=bins-normalBins(id);
    if(dot(diff,diff)>2) { continue; }
    let w=select(1-fraction,fraction,corner==vec2i(1));
    sum+=old.rgb*w.x*w.y;
    weight+=w.x*w.y;
  }

  // Recenter the jittered current sample and bound history by local HDR
  // contrast. Use the center's atmospheric contribution for the neighbors.
  let hi=vec2i(cam.size)-1;
  let l=textureLoad(current,max(pixel-vec2i(1,0),vec2i(0)),0).rgb;
  let r=textureLoad(current,min(pixel+vec2i(1,0),hi),0).rgb;
  let t=textureLoad(current,max(pixel-vec2i(0,1),vec2i(0)),0).rgb;
  let b=textureLoad(current,min(pixel+vec2i(0,1),hi),0).rgb;
  let shift=pixelShift();
  let offset=(select(l,r,shift.x>0)-sample.rgb)*abs(shift.x)
            +(select(t,b,shift.y>0)-sample.rgb)*abs(shift.y);
  let scale=select(.52,.12,material==2 || tag==0);
  let fresh=max(vec3f(0),haze+min(offset,.16+haze)*scale);
  if(weight<.1) { return fresh; }
  let low=min(sample.rgb,min(min(l,r),min(t,b)));
  let high=max(sample.rgb,max(max(l,r),max(t,b)));
  let margin=.012+.08*haze;
  let old=clamp(sum/weight,max(vec3f(0),haze+low-sample.rgb-margin),
                haze+min(high-sample.rgb,.2+haze)+margin);
  let speed=length(coord-vec2f(pixel));
  let trust=select(.68,.38,material==2 || material==3);
  return mix(fresh,old,trust*min(1.,weight*1.5)/(1+.012*speed));
}

struct Film { @location(0) display: vec4f, @location(1) mean: vec4f }
@fragment fn finish(@builtin(position) pos: vec4f) -> Film {
  let pixel = vec2i(pos.xy);
  let xy = (pos.xy/cam.size*2-1)*vec2f(1,-1)-cam.jitter;
  let d = cam.forward+cam.right*xy.x/cam.focalX+cam.up*xy.y/cam.focalY;
  let hitZ = near/max(.0001,1-textureLoad(depth,pixel,0));
  let z = min(35.,hitZ);
  let distance = length(d)*z;
  let start = fract(hash(pos.xy)+cam.seed*.618034);
  var beam = 0.;
  for (var i=0;i<12;i++) {
    let q = cam.eye+d*(z*(f32(i)+start)/12);
    beam += visibility(q)*(.5+.5*smoothstep(0.,7.,-q.x));
  }
  let sample = textureLoad(current,pixel,0);
  let scene = sample.rgb;
  let haze = mix(vec3f(.075,.12,.16),scene,exp(-.006*distance)) + sunColor*(beam*.0022*distance);
  var mean = select(haze,scene,cam.mode==2 || cam.fixture>0);
  if (cam.motionFrames>0) {
    // Use the depth at the jittered hit to estimate the pixel center.
    let ray=d+cam.right*cam.jitter.x/cam.focalX+cam.up*cam.jitter.y/cam.focalY;
    mean = resolveMotion(pixel,ray*hitZ,sample,mean);
  } else if (cam.sampleCount>1) {
    mean = mix(textureLoad(history,pixel,0).rgb,mean,1/cam.sampleCount);
  }
  let x = mean*(.88-.14*dot(xy,xy));
  let mapped = (x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
  var display = pow(max(mapped,vec3f(0)),vec3f(1/2.2));
  if (cam.settling>0) {
    // Fade in display space so a lone HDR outlier cannot dominate the handoff.
    display = mix(textureLoad(preview,pixel,0).rgb,display,smoothstep(0.,16.,cam.sampleCount));
  }
  return Film(vec4f(display,1),vec4f(mean,sample.a));
}
