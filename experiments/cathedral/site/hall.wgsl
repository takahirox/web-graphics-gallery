struct Camera {
  eye: vec3f, dispersion: f32,
  forward: vec3f, sampleCount: f32,
  right: vec3f, focalX: f32,
  up: vec3f, focalY: f32,
  sun: vec3f, seed: f32,
  jitter: vec2f, size: vec2f,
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
const gold = vec3f(1,.57,.18);
const near = .04;
struct Surface {
  @builtin(position) pos: vec4f,
  @location(0) p: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) id: u32,
  @location(3) shade: f32,
}

@vertex fn project(@location(0) p: vec4f, @location(1) n: vec4f) -> Surface {
  let q = p.xyz-cam.eye;
  let z = dot(q,cam.forward);
  let xy = vec2f(dot(q,cam.right)*cam.focalX,dot(q,cam.up)*cam.focalY);
  return Surface(vec4f(xy+cam.jitter*z,z-near,z),p.xyz,n.xyz,u32(p.w),n.w);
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
fn spectrum(t: f32) -> vec3f {
  return clamp(vec3f(1.5)-abs(t*4-vec3f(.6,2,3.4)),vec3f(0),vec3f(1));
}
fn caustic(p: vec3f) -> vec3f {
  let axis = normalize(cam.sun.xz);
  let t = -dot(p.xz,axis);
  let offset = dot(p.xz,vec2f(-axis.y,axis.x));
  let arc = p.y-3.6+.19*offset*offset-.22*t;
  let k = arc/(.25+abs(t)*.12);
  let band = spectrum(.5+k/(.4+cam.dispersion*1.7));
  return mix(vec3f(dot(band,vec3f(.333))),band,min(1.,cam.dispersion))*smoothstep(0.,3.,t)*(1-smoothstep(3.,5.5,abs(offset)))*1.55;
}
fn rose(uv: vec2f, width: f32) -> vec3f {
  let r = length(uv);
  let a = atan2(uv.y,uv.x);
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

@fragment fn stone(s: Surface) -> @location(0) vec4f {
  let p = s.p;
  let v = normalize(cam.eye-p);
  var n = select(-s.normal,s.normal,dot(v,s.normal)>0);
  let footprint = max(length(dpdx(p)),length(dpdy(p)));
  let end = p.xy-vec2f(0,4.9);
  if (s.id == 5 && length(end)<4.33) { return vec4f(rose(end,footprint),1); }
  if (s.id == 6) {
    let uv = vec2f(p.z,p.y);
    let diamonds = abs(fract(vec2f(uv.x+uv.y,uv.x-uv.y)*1.6)-.5);
    let lead = smoothstep(.44,.49,max(diamonds.x,diamonds.y));
    let tint = mix(vec3f(.08,.53,1.3),vec3f(2.9,2.2,1.35),smoothstep(1.,5.,p.y));
    return vec4f(tint*(1-.93*lead)+sunColor*pow(max(dot(-v,cam.sun),0),48)*6,1);
  }
  if (s.id == 7) { return vec4f(sunColor*5,1); }
  if (s.id == 9) { return vec4f(.04,.36,.41,1); } // water in the glass probe

  let horizontal = abs(n.y)>.72;
  var uv = select(vec2f(select(p.x,p.z,abs(n.x)>.7),p.y),p.xz,horizontal);
  if (s.id == 4) { uv = vec2f(select(p.x,6*atan2(p.x,p.y-6.35),abs(p.x)<5.75),p.z); }
  let scale = select(vec2f(1.35,.64),vec2f(1.25),s.id==3);
  var cell = uv/scale;
  if (s.id!=3) { cell.x += .5*fract(floor(cell.y)*.5)*2; }
  let edge = (.5-abs(fract(cell)-.5))*scale;
  let joint = min(edge.x,edge.y);
  let seam = smoothstep(.002,.012+min(.025,footprint*.5),joint);
  let grain = textureSampleLevel(mineral,repeatUV,uv*.38,log2(max(.001,footprint*150))).rgb-.5;
  let vein = sin(uv.y*17+grain.r*6);
  let fleck = .91+.16*hash(floor(cell))+.32*grain.r+.04*vein;
  var base = vec3f(.65,.53,.38);
  var rough = .62;
  var f0 = vec3f(.045);
  switch s.id {
    case 1u: { base=vec3f(.054,.105,.13); rough=.27; }
    case 2u: { base=gold*.18; f0=gold; rough=.23; }
    case 3u: {
      base=mix(vec3f(.066,.115,.13),vec3f(.34,.36,.32),step(.5,fract((floor(cell.x)+floor(cell.y))*.5)));
      rough=.32;
      let border = min(abs(abs(p.x)-4.1),abs(abs(p.z)-7.5));
      if (border<.032 || abs(joint-.067)<.009) { base=gold*.68; f0=gold; }
    }
    case 4u: {
      base=mix(vec3f(.045,.14,.19),vec3f(.21,.35,.37),smoothstep(.04,.09,joint));
      if (abs(joint-.07)<.014) { base=gold; }
    }
    default: {}
  }
  let bevel = select(0.,1.-smoothstep(.008,.03,joint),s.id!=2);
  let bump = grain.g*.095+.012*vein+bevel*.19*sign(fract(cell.y)-.5);
  n = normalize(n+vec3f(.7,.4,.6)*bump+vec3f(-.5,.6,.2)*grain.b*.09);
  let pier = length(vec2f(abs(p.x)-5.55,fract(p.z/5)*5-2.5));
  let contact = smoothstep(.8,1.65,pier)*smoothstep(0.,1.,min(9-abs(p.x),16-abs(p.z)));
  let ao = mix(.39,1.,max(contact,smoothstep(.14,1.6,p.y)))
         * (.64+.36*smoothstep(0.,.54,abs(p.y-5.62)))
         * (.63+.37*smoothstep(0.,.42,abs(p.y-.75)));
  let direct = visibility(p+n*.034)*max(dot(n,cam.sun),0);
  let sky = .5+.5*n.y;
  let fill = .65*mix(vec3f(.17,.19,.20),vec3f(.36,.52,.62),sky)*ao
           + vec3f(.12,.084,.05)*max(0.,-n.y)
           + vec3f(.035,.077,.085)*exp(-.27*abs(p.y-1.));
  let h = normalize(cam.sun+v);
  let gloss = pow(max(dot(n,h),0),2/(rough*rough));
  let fresnel = f0+(1-f0)*pow(1-clamp(dot(n,v),0.,1.),5);
  let reflected = reflect(-v,n);
  let strip = pow(abs(reflected.x),6)*(.65+.35*sin(reflected.z*16+p.z*1.2));
  let albedo = base*fleck*s.shade*select(.58+.42*seam,1.,s.id==2);
  let lit = albedo*(fill+sunColor*direct*2.6+caustic(p))
          + fresnel*(direct*gloss*sunColor*7+strip*2.1+.095);
  return vec4f(lit,1);
}

// Intersect an escaping ray with the room boundary before looking up radiance
// from the center. The probe includes both end walls and the side aisles.
fn environment(p: vec3f,d: vec3f) -> vec3f {
  let wall = select(vec3f(-9,0,-16),vec3f(9,12.6,16),d>vec3f(0));
  let t = abs(wall-p)/max(abs(d),vec3f(.00001));
  return textureSampleLevel(probe,linear,p+d*min(t.x,min(t.y,t.z))-center,0).rgb;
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
    if (dot(out,out)>.1) { return environment(p+center,out); }
    ray = reflect(ray,exit);
  }
  return vec3f(.03,.13,.15);
}
@fragment fn glass(s: Surface) -> @location(0) vec4f {
  let d = normalize(s.p-cam.eye);
  let n = s.normal;
  let ray = reflect(d,n);
  let fresnel = .1+.9*pow(1-clamp(-dot(n,d),0.,1.),5);
  let delta = .052*cam.dispersion;
  var rgb = transmit(s.p,d,n,1.48);
  if (delta>0) {
    rgb.r = transmit(s.p,d,n,1.48-delta).r;
    rgb.b = transmit(s.p,d,n,1.48+delta).b;
  }
  let flash = pow(max(0.,dot(ray,cam.sun)),24);
  return vec4f(mix(rgb*vec3f(.9,1.12,1.28),environment(s.p,ray),fresnel)+6*flash+vec3f(.025,.059,.073),1);
}
@fragment fn water(s: Surface) -> @location(0) vec4f {
  let d = normalize(s.p-cam.eye);
  let uv = s.p.xz;
  let wave = vec2f(noise(uv*vec2f(4,13)),noise(uv*vec2f(2,9)))-.5;
  let n = normalize(vec3f(.045*wave.x,1,.095*wave.y+.012*sin(22*length(uv))));
  let ray = refract(d,n,1/1.333);
  let bed = clamp(uv-.42*ray.xz/ray.y,vec2f(-3.5,-6.5),vec2f(3.5,6.5));
  let tile = abs(fract(bed*2)-.5);
  let lace = pow(1-abs(sin(bed.x*8+wave.y*3)+cos(bed.y*9+wave.x*3))*.5,16);
  let diffuse = vec3f(.015,.21,.24)*(.7+.5*noise(bed))*(1-.46*smoothstep(.47,.5,max(tile.x,tile.y)));
  let reflected = textureSampleLevel(mirror,linear,s.pos.xy/cam.size+wave*vec2f(.009,.032),0).rgb;
  let fresnel = .21+.79*pow(1-clamp(-dot(n,d),0.,1.),4);
  return vec4f(mix(diffuse+vec3f(.14,.55,.42)*lace,reflected,fresnel)+caustic(s.p),1);
}

@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.,3.,i==1),select(-1.,3.,i==2),0,1);
}
struct Film { @location(0) display: vec4f, @location(1) mean: vec4f }
@fragment fn finish(@builtin(position) pos: vec4f) -> Film {
  let pixel = vec2i(pos.xy);
  let xy = (pos.xy/cam.size*2-1)*vec2f(1,-1)-cam.jitter;
  let d = cam.forward+cam.right*xy.x/cam.focalX+cam.up*xy.y/cam.focalY;
  let z = min(35.,near/max(.0001,1-textureLoad(depth,pixel,0)));
  let distance = length(d)*z;
  let start = fract(hash(pos.xy)+cam.seed*.618034);
  var beam = 0.;
  for (var i=0;i<12;i++) {
    let q = cam.eye+d*(z*(f32(i)+start)/12);
    beam += visibility(q)*(.5+.5*smoothstep(0.,7.,-q.x));
  }
  let scene = textureLoad(current,pixel,0).rgb;
  let haze = mix(vec3f(.075,.12,.16),scene,exp(-.006*distance)) + sunColor*(beam*.0022*distance);
  var mean = haze;
  if (cam.sampleCount>1) {
    mean = mix(textureLoad(history,pixel,0).rgb,haze,1/cam.sampleCount);
  }
  let x = mean*(.88-.14*dot(xy,xy));
  let mapped = (x*(2.51*x+.03))/(x*(2.43*x+.59)+.14);
  return Film(vec4f(pow(max(mapped,vec3f(0)),vec3f(1/2.2)),1),vec4f(mean,1));
}
