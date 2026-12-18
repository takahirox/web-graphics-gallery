struct Pose { p: vec4f, x: vec4f, y: vec4f, z: vec4f }
struct Camera {
  eye: vec4f, right: vec4f, up: vec4f, dir: vec4f,
  car: Pose, ghost: Pose, drive: vec4f, fx: vec4f
}
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var shadows: texture_depth_2d;
@group(0) @binding(2) var pcf: sampler_comparison;

const sun = vec3f(0.60,0.158,0.784);
const gold = vec3f(1,0.49,0.21);
const mist = vec3f(0.79,0.51,0.57);
fn hash(p:vec2f) -> f32 {
  var a=fract(p.xyx*vec3f(0.1031,0.1030,0.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f) -> f32 {
  let i=floor(p);
  let f=fract(p);
  let t=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2f(1,0)),t.x),
             mix(hash(i+vec2f(0,1)),hash(i+1.),t.x),t.y);
}
fn display(x:vec3f) -> vec4f {
  let v=max(x,vec3f(0.));
  return vec4f(pow(clamp(v*(2.51*v+0.03)/(v*(2.43*v+0.59)+0.14),vec3f(0),vec3f(1)),vec3f(0.4545)),1);
}
fn sky(d:vec3f) -> vec3f {
  let h=max(d.y,0.);
  let a=max(dot(d,sun),0.);
  let glow=gold*(0.31*pow(a,6.)+1.6*pow(a,110.)+9.*smoothstep(0.99952,0.99968,a));
  let dusk=mix(vec3f(1.45,0.55,0.32),vec3f(0.52,0.30,0.51),smoothstep(0.,0.32,h));
  return mix(dusk,vec3f(0.056,0.144,0.34),smoothstep(0.05,0.65,h))+glow;
}
struct Screen { @builtin(position) clip:vec4f, @location(0) d:vec3f }
@vertex fn fullscreen(@builtin(vertex_index) i:u32)->Screen {
  let q=array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i];
  return Screen(vec4f(q,1,1),cam.dir.xyz*cam.right.w+q.x*cam.eye.w*cam.right.xyz+q.y*cam.up.xyz);
}
@fragment fn ocean(v:Screen)->@location(0) vec4f {
  let d=normalize(v.d);
  let cloud=d.xz/(0.08+abs(d.y))*vec2f(1.2,3.1);
  let veil=noise(cloud)*0.58+noise(cloud*2.3)*0.29+noise(cloud*5.9)*0.13;
  var c=sky(d)+vec3f(0.63,0.29,0.22)*smoothstep(0.46,0.78,veil)*smoothstep(0.,0.18,d.y);
  // Layered headlands behind the playable island.
  let q=normalize(d.xz+vec2f(0.00001));
  let ridge=noise(q*8.)*0.105+noise(q*33.)*0.032+noise(q*106.)*0.012;
  c=mix(c,mist*0.73+gold*0.24*max(dot(d,sun),0.),smoothstep(-0.003,0.003,ridge-0.026-d.y));
  c=mix(c,vec3f(0.26,0.2,0.33),smoothstep(-0.002,0.002,ridge*0.66-0.038-d.y));
  if d.y< -0.004 {
    let distance=cam.eye.y/(-d.y);
    let p=cam.eye.xz+distance*d.xz;
    let t=cam.up.w;
    let wave=noise(p*vec2f(0.086,0.38)+t*0.37)*0.64+noise(p*vec2f(0.29,0.75)-t*0.4)*0.36;
    let n=normalize(vec3f(0.07*(noise(p*0.075)-0.5),1.,0.29*(wave-0.5)));
    let r=reflect(d,n);
    let streak=pow(max(0.,dot(r,sun)),235.);
    let water=mix(vec3f(0.015,0.108,0.16),sky(r)*0.49,pow(1.-abs(d.y),4.));
    c=mix(water*(0.64+wave*0.66)+gold*streak*1.8,mist,smoothstep(370.,3400.,distance));
  }
  return display(c);
}

struct Vertex {
  @location(0) p:vec3f, @location(1) n:vec3f, @location(2) color:vec3f,
  @location(3) kind:f32, @location(4) uv:vec2f
}
struct Surface {
  @builtin(position) clip:vec4f, @location(0) p:vec3f, @location(1) n:vec3f,
  @location(2) color:vec3f, @location(3) @interpolate(flat) kind:f32, @location(4) uv:vec2f
}
fn light(p:vec3f)->vec4f {
  let r=normalize(vec3f(sun.z,0.,-sun.x));
  return vec4f(dot(p,r)/800.,dot(p,cross(sun,r))/460.,0.5-dot(p,sun)/1650.,1.);
}
@vertex fn shadow(@location(0) p:vec3f)->@builtin(position) vec4f {return light(p);}
fn visibility(p:vec3f)->f32 {
  let q=light(p);
  let uv=q.xy*vec2f(0.5,-0.5)+0.5;
  return textureSampleCompareLevel(shadows,pcf,uv,q.z-0.00065);
}
fn rot(a:f32)->mat2x2f {
  return mat2x2f(cos(a),sin(a),-sin(a),cos(a));
}
@vertex fn scene(v:Vertex,@builtin(instance_index) inst:u32)->Surface {
  var p=v.p;
  var n=v.n;
  if v.uv.x < -90. {
    p.y-=3.5*smoothstep(125.,178.,distance(cam.eye.xyz,p));
  }
  if v.kind>=4. {
    var car=cam.car;
    if inst==1u {car=cam.ghost;}
    if v.kind>=10. {
      let front=v.kind>=12.;
      let pivot=vec3f(select(-0.91,0.91,v.kind%2.==1.),0.35,select(-1.38,1.38,front));
      let wheel=rot(car.p.w);
      let steer=rot(select(0.,-car.x.w,front));
      p-=pivot;
      p=vec3f(p.x,wheel*p.yz);
      let xz=steer*p.xz;
      p=vec3f(xz.x,p.y,xz.y)+pivot;
      n=vec3f(n.x,wheel*n.yz);
      let nxz=steer*n.xz;
      n=vec3f(nxz.x,n.y,nxz.y);
    }else{
      p.y+=car.y.w*p.x+car.z.w*p.z;
    }
    let basis=mat3x3f(car.x.xyz,car.y.xyz,car.z.xyz);
    p=car.p.xyz+basis*p;
    n=basis*n;
  }
  let delta=p-cam.eye.xyz;
  let z=dot(delta,cam.dir.xyz);
  let clip=vec4f(dot(delta,cam.right.xyz)*cam.right.w/cam.eye.w,
                 dot(delta,cam.up.xyz)*cam.right.w,z*1.00008-0.16,z);
  return Surface(clip,p,n,v.color,v.kind,v.uv);
}
fn stripe(x:f32,width:f32,aa:f32)->f32 {
  return (1.-smoothstep(width-aa,width+aa,abs(x)))*min(1.,width/aa);
}
fn environment(p:vec3f,r:vec3f,rough:f32)->vec3f {
  // Moving reflection ray against the mountain envelope and guard rails.
  let inland=max(0.,dot(normalize(-p.xz),r.xz));
  let edge=0.32*inland+0.09*noise(p.xz*0.014+r.xz*5.);
  let horizon=smoothstep(edge-rough,edge+rough,r.y);
  let ground=mix(vec3f(0.078,0.068,0.09),vec3f(0.035,0.076,0.11),inland);
  let lateral=dot(r,cam.car.x.xyz);
  let toward=select(-8.5,8.5,lateral>0.);
  let offset=cam.drive.z+dot(p-cam.car.p.xyz,cam.car.x.xyz);
  let hit=max(0.,(toward-offset)*sign(lateral)/max(0.01,abs(lateral)));
  let railHeight=dot(p-cam.car.p.xyz+r*hit,cam.car.y.xyz);
  let band=stripe(railHeight-0.5,0.31,rough*hit+0.01);
  return mix(ground,sky(r),horizon)+vec3f(0.46)*band*(1.-smoothstep(14.,36.,hit));
}
@fragment fn shade(v:Surface)->@location(0) vec4f {
  let diff=cam.eye.xyz-v.p;
  let dist=length(diff);
  let eye=normalize(diff);
  var n=normalize(v.n+vec3f(0.0000001));
  if dot(n,eye)<0. {n=-n;}
  let k=v.kind;
  let aa=clamp(fwidth(v.uv)*0.55,vec2f(0.002),vec2f(3.));
  var base=v.color;
  var rough=0.75;
  var occlusion=1.;
  let shadowing=visibility(v.p+n*0.41);
  if k==1. {
    let x=abs(v.uv.x);
    let s=v.uv.y;
    let near=1.-smoothstep(12.,78.,dist);
    let grain=(noise(v.uv*38.)-0.5)*near*(1.-smoothstep(0.012,0.045,aa.y));
    let wear=noise(v.uv*vec2f(2.4,0.21));
    let tire=stripe(x-2.06,0.36,0.27)+stripe(x-3.78,0.36,0.27);
    base=vec3f(0.092,0.091,0.107)*(0.84+0.21*wear+0.32*grain-0.18*tire);
    rough=0.51+0.08*grain+0.14*wear-0.08*tire;
    if x>6. {
      base=vec3f(0.35,0.25,0.19)*(0.73+wear*0.45+grain*0.62);
      rough=0.91;
    }
    let curb=mix(vec3f(0.85,0.089,0.016),vec3f(0.92),smoothstep(-aa.y,aa.y,sin(s*1.45)));
    base=mix(base,curb,stripe(x-6.07,0.28,aa.x));
    let line=stripe(x-5.54,0.086,aa.x);
    let dash=stripe(x,0.077,aa.x)*smoothstep(-aa.y,aa.y,cos(s*0.56)-0.42);
    base=mix(base,vec3f(0.95,0.88,0.67),max(line,dash));
    if min(s,cam.dir.w-s)<0.75 && x<5.55 {
      base=vec3f(select(0.04,0.95,(floor(v.uv.x*2.)+floor((s-round(s/cam.dir.w)*cam.dir.w)*2.))%2.==0.));
    }
    let local=transpose(mat3x3f(cam.car.x.xyz,cam.car.y.xyz,cam.car.z.xyz))*(v.p-cam.car.p.xyz);
    let contact=length(max(abs(local.xz)-vec2f(0.69,1.68),vec2f(0.)));
    let spread=length(max(abs(local.xz+vec2f(dot(cam.car.x.xyz,sun),dot(cam.car.z.xyz,sun))*1.42)-vec2f(0.89,2.15),vec2f(0.)));
    occlusion=(0.18+0.82*smoothstep(0.,0.69,contact))*(0.54+0.46*smoothstep(0.,0.67,spread));
  }else if k<0. {
    let q=vec2f(v.p.x+0.8*v.p.z,v.p.y+0.12*v.p.z);
    let vein=noise(q*vec2f(0.18,1.35));
    let strata=noise(q*vec2f(0.61,0.32)+vein*0.45);
    let moss=smoothstep(0.52,0.82,strata+0.28*n.y);
    base=mix(base,vec3f(0.116,0.154,0.066),0.58*moss)*(0.58+vein*0.44+strata*0.33);
  }else if k==0. {
    base*=0.78+0.33*noise(v.p.xz*0.7+v.p.y*0.9);
  }else if k==4. || k==5. || k==8. {
    rough=select(0.24,0.17,k==5.);
  }
  let h=normalize(eye+sun);
  let nv=max(dot(n,eye),0.001);
  let nl=max(dot(n,sun),0.);
  let nh=max(dot(n,h),0.);
  let a2=rough*rough*rough*rough;
  let d=nh*nh*(a2-1.)+1.;
  let ggx=a2/(3.14159*d*d);
  let f0=select(vec3f(0.043),base*0.41+0.065,k==4. || k==8.);
  let fresnel=f0+(1.-f0)*pow(1.-max(0.,dot(h,eye)),5.);
  let smith=0.5/max(0.01,mix(2.*nl*nv,nl+nv,rough*rough));
  let ambient=mix(vec3f(0.23,0.17,0.23),vec3f(0.58,0.67,0.94),n.y*0.5+0.5);
  var c=ambient*base+gold*nl*shadowing*(base*2.6+min(vec3f(4.),ggx*smith*fresnel*6.));
  if k==4. || k==5. || k==8. {
    let r=reflect(-eye,n);
    let coat=0.065+0.935*pow(1.-nv,5.);
    c+=environment(v.p,r,rough*0.48)*(f0+coat+select(0.,0.31,k==5.));
  }
  if k==7. { c=base*(2.2+cam.drive.x*6.); }
  if k==2. || k==9. { c+=base*1.6; } // Track lights and coupe headlights.
  let haze=1.-exp(-0.0022*dist);
  return display(mix(c*occlusion,mist+gold*0.4*pow(max(0.,dot(-eye,sun)),5.),haze));
}
@fragment fn phantom(v:Surface)->@location(0) vec4f {
  let d=distance(cam.ghost.p.xyz,cam.car.p.xyz);
  let rim=1.-abs(dot(normalize(v.n),normalize(cam.eye.xyz-v.p)));
  return vec4f(0.43,0.97,1.,(0.18+0.46*rim)*smoothstep(0.38,2.6,d));
}

// Contact ribbons first, then translucent plumes. No particle writes depth.
struct Trail {
  @builtin(position) clip:vec4f,
  @location(0) q:vec2f,
  @location(1) params:vec4f,
}
@vertex fn trail(@builtin(vertex_index) i:u32, @location(0) a:vec4f,
                 @location(1) b:vec4f, @location(2) c:vec4f)->Trail {
  let q=array(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),
              vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i];
  let age=max(0.,cam.up.w-a.w);
  var p:vec3f;
  var opacity=b.w;
  let seed=hash(a.xz);
  if c.w==0. {
    p=mix(a.xyz,b.xyz,0.5+0.5*q.y)+c.xyz*q.x*0.15;
    opacity*=0.72*(1.-smoothstep(3.,4.8,age));
  } else {
    let r=(0.29+age*2.45)*(0.84+0.34*seed);
    p=a.xyz+b.xyz*age+vec3f(0.4*age,0.12+age*(1.1+seed),0.);
    p+=r*(cam.right.xyz*q.x+cam.up.xyz*q.y*0.82);
    opacity*=(1.-smoothstep(0.05,cam.fx.x,age))*0.43;
  }
  let d=p-cam.eye.xyz;
  let z=dot(d,cam.dir.xyz);
  if c.w>0. { opacity*=smoothstep(0.8,2.8,z); }
  let clip=vec4f(dot(d,cam.right.xyz)*cam.right.w/cam.eye.w,
                 dot(d,cam.up.xyz)*cam.right.w,z*1.00008-0.16,z);
  return Trail(clip,q,vec4f(c.w,opacity,age,seed));
}
@fragment fn plume(v:Trail)->@location(0) vec4f {
  let q=v.q;
  if v.params.x==0. {
    let tread=(1.-smoothstep(0.72,1.,abs(q.x)))*(0.88+0.12*cos(q.x*17.));
    return vec4f(0.045,0.034,0.055,tread*v.params.y);
  }
  let uv=q*2.7+v.params.w*47.+vec2f(0.,-v.params.z*1.4);
  let swirl=noise(uv)*0.68+noise(uv*2.5)*0.32;
  let density=1.-smoothstep(0.,1.,dot(q,q)+0.34*(0.5-swirl));
  let tint=select(vec3f(0.88,0.84,0.86),vec3f(0.88,0.58,0.34),v.params.x>1.5);
  return vec4f(tint*(0.92+0.16*swirl),density*v.params.y*(0.43+swirl));
}
