// Orthographic primary rays and secondary rays share analytic studio geometry.
const brass = vec3f(0.94, 0.42, 0.12);
const ivory = vec3f(0.79, 0.85, 0.81);
const ink = vec3f(0.027, 0.075, 0.085);

fn studio(d: vec3f) -> vec3f {
  let sky = mix(vec3f(0.035,0.075,0.11), vec3f(0.79,1.04,1.22), smoothstep(-0.1,0.9,d.y));
  let window = smoothstep(0.59,0.69,d.y)*(1.0-smoothstep(0.84,0.93,d.y));
  let panes = smoothstep(0.023,0.074,abs(fract(d.x*4.0)-0.5));
  let sun = max(0.0, dot(d,normalize(vec3f(-0.65,0.76,-0.48))));
  let strip = 1.0-smoothstep(0.015,0.052,abs(d.y-0.12));
  return sky + vec3f(2.8,3.4,3.9)*window*panes*smoothstep(0.18,0.28,-d.z)
    + vec3f(1,0.82,0.54)*(strip*2.7+pow(sun,110.0)*18.0);
}

struct Hit { t:f32, normal:vec3f, material:i32 }
fn drum(o:vec3f,d:vec3f,r:f32) -> vec2f {
  let a = max(0.000001,dot(d.xz,d.xz));
  let b = dot(o.xz,d.xz);
  let disc = b*b - a*(dot(o.xz,o.xz)-r*r);
  if disc < 0 { return vec2f(-1); }
  return (-b + vec2f(-1,1)*sqrt(disc))/a;
}

fn trace(o: vec3f,d: vec3f) -> Hit {
  var hit = Hit(100.,vec3f(0,1,0),0);
  if d.y < -0.0001 {
    hit.t = (-0.38-o.y)/d.y;
    hit.material = 1;
    let bed = -o.y/d.y;
    if bed > 0 && length(o.xz+d.xz*bed) <= 2.0 {
      hit.t = bed;
      hit.material = 2;
    }
    let t = (0.49-o.y)/d.y;
    let r = length(o.xz+d.xz*t);
    if t > 0 && r >= 2.0 && r <= 2.14 {
      let slope = 0.54*smoothstep(0.046,0.071,abs(r-2.07))*sign(r-2.07);
      let pos = o+d*t;
      hit = Hit(t,normalize(vec3f(slope*pos.x,1,slope*pos.z)),3);
    }
  }
  let inner = drum(o,d,2.0).y;
  let outer = drum(o,d,2.14).x;
  for (var i=0; i<2; i++) {
    let t = select(inner,outer,i==1);
    let p = o+d*t;
    if t>0.0001 && t<hit.t && p.y<=0.49 && p.y>=-0.38 {
      hit = Hit(t,normalize(vec3f(p.x,0,p.z))*select(-1.,1.,i==1),4);
    }
  }
  let b = o-u.ball.xyz;
  let k = dot(b,d);
  let disc = k*k-dot(b,b)+u.ball.w*u.ball.w;
  if disc>0 {
    let t = -k-sqrt(disc);
    if t>0 && t<hit.t { hit = Hit(t, normalize(b+t*d),5); }
  }
  return hit;
}

fn finish(p:vec3f, d:vec3f, h:Hit) -> vec3f {
  if h.material==0 { return studio(d); }
  let n = h.normal;
  let l = normalize(vec3f(-0.65,0.76,-0.48));
  let r = length(p.xz);
  let light = max(dot(n,l),0.);
  let reflected = reflect(d,n);
  let fresnel = pow(1.0-clamp(dot(-d,n),0.,1.),5.);
  if h.material==5 {
    let ground = mix(ink,vec3f(0.19,0.34,0.40),smoothstep(-0.6,0.,reflected.y));
    let env = mix(ground,studio(reflected),smoothstep(-0.12,0.05,reflected.y));
    return mix(brass,vec3f(1),fresnel)*(env*0.83+0.13*light+0.03)*smoothstep(-0.12,0.34,p.y);
  }
  if h.material==1 {
    let s = p.xz - l.xz*0.56;
    let ao = smoothstep(2.04,2.9,r);
    let shadow = smoothstep(2.,2.56,length(s));
    let wash = smoothstep(-3.4,2.4,-p.z-0.64*p.x);
    let bands = 0.5+0.5*cos(p.z*5.-p.x*2.8);
    return mix(vec3f(0.009,0.024,0.042),vec3f(0.064,0.13,0.16),wash)
           * (0.16+0.84*ao)*(0.25+shadow*(0.64+0.11*bands));
  }
  let delta = p-u.ball.xyz;
  let shadow = smoothstep(0.43,0.85,length(delta+l*max(0.,dot(-delta,l))));
  let contact = smoothstep(0.55,0.91,length(delta));
  var base = ivory;
  var metal = 0.0;
  if h.material==2 {
    let grooves = abs(fract(r*4.0+0.5)-0.5);
    base = mix(vec3f(0.28,0.35,0.32), vec3f(0.062,0.155,0.17), smoothstep(0.,0.057,grooves));
    base *= 0.56+0.44*smoothstep(0.,0.28,2.-r);
  } else if h.material==3 {
    metal = 1.-smoothstep(0.004,0.011,abs(r-2.082));
    if u.view.w>0. && r<2.058 {
      let tick = abs(fract(atan2(p.z,p.x)*22.91831)-0.5);
      metal = max(metal,1.-smoothstep(0.025,0.09,tick));
    }
  } else {
    base = select(ink,ivory,r<2.05);
    metal = 1.0-smoothstep(0.008,0.016,abs(p.y-0.38));
    if p.y < -0.23 { base *= 0.25; }
  }
  let spec = pow(max(dot(reflected,l),0.),64.);
  let ceramic = base*(0.19+0.84*light*shadow)*(.43+.57*contact)
              + (0.032+fresnel*0.25)*studio(reflected)+spec*0.5;
  return mix(ceramic,brass*(0.24+studio(reflected)),metal);
}

fn scene(o:vec3f,d:vec3f) -> vec3f {
  let h = trace(o,d);
  return finish(o+d*h.t,d,h);
}

fn slope(p:vec2i,a:vec2i,z:f32) -> f32 {
  let lo = z-textureLoad(field,p-a,0).x;
  let hi = textureLoad(field,p+a,0).x-z;
  let central = 0.5*(hi+lo);
  let one = select(lo,hi,abs(lo)>abs(hi));
  return select(central,one,abs(lo-hi)>u.grid.z*0.45);
}

@fragment
fn illuminate(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let p = vec2i(pixel.xy);
  let uv = (pixel.xy-0.5*u.view.xy)*u.view.z;
  let o = focus + u.right.xyz*uv.x - u.up.xyz*uv.y + u.eye.xyz*5.0;
  let d = -u.eye.xyz;
  let layer = textureLoad(field,p,0).xy;
  let t = 5.-layer.x;
  let h = trace(o,d);
  var color:vec3f;
  if layer.y>0. && t<h.t {
    let point = o+d*t;
    let k = i32(clamp(round(u.grid.z*0.43/u.view.z),1.,12.));
    let dx = slope(p,vec2i(k,0),layer.x);
    let dy = slope(p,vec2i(0,k),layer.x);
    let n = normalize(u.eye.xyz*(u.view.z*f32(k))-u.right.xyz*dx+u.up.xyz*dy);
    let transmission = refract(d,n,1./1.333);
    let back = trace(point,transmission);
    let leave = exitWater(point,transmission,back.t,layer.y,n);
    // Effective inverse metres, including suspended matter. Thin films
    // transmit almost white. Opaque objects terminate absorption.
    let absorb = exp(-vec3f(0.48,0.155,0.086)*leave.distance);
    var through: vec3f;
    if leave.distance < back.t {
      let out = refract(transmission,leave.inward,1.333);
      let tir = dot(out,out)<0.5;
      let ray = select(out,reflect(transmission,leave.inward),tir);
      let exitPoint = point+transmission*leave.distance;
      through = scene(exitPoint,ray);
    } else {
      let receiver = point+back.t*transmission;
      through = finish(receiver,transmission,back);
      if back.material==2 {
        let gain = textureSampleLevel(caustic,linear,receiver.xz*.25+.5,0).x;
        through *= 1.+clamp((gain-1.)*.46,-.26,1.3)*smoothstep(0.,.25,back.t);
      }
    }
    let reflected = scene(point,reflect(d,n));
    let fresnel = 0.0204 + 0.9796*pow(1.-clamp(dot(-d,n),0.,1.),5.);
    color = mix(through*absorb+vec3f(0.008,0.068,0.084)*(1.-absorb),reflected,fresnel);
  } else {
    color = finish(o+d*h.t,d,h);
  }
  let x = color*1.14;
  let film = clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),vec3f(0),vec3f(1));
  return vec4f(pow(film,vec3f(0.4545)),1);
}

// Current-frame contrast-sensitive resolve, with no history to trail moving sheets.
@fragment
fn resolve(@builtin(position) pos:vec4f) -> @location(0) vec4f {
  let p = clamp(vec2i(pos.xy),vec2i(1),vec2i(u.view.xy)-2);
  let c = textureLoad(field,p,0);
  let a = textureLoad(field,p+vec2i(1,0),0)+textureLoad(field,p-vec2i(1,0),0);
  let b = textureLoad(field,p+vec2i(0,1),0)+textureLoad(field,p-vec2i(0,1),0);
  let avg = (a+b)*0.25;
  return vec4f(mix(c,avg,0.49*smoothstep(0.04,0.45,length(c.rgb-avg.rgb))).rgb,1);
}
