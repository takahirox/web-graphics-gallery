struct Pose { p: vec4f, x: vec4f, y: vec4f, z: vec4f }
struct Camera {
  eye: vec4f, right: vec4f, up: vec4f, dir: vec4f,
  car: Pose, ghost: Pose, drive: vec4f, fx: vec4f, road: vec4f, ridge: vec4f
}
@group(0) @binding(0) var<uniform> cam: Camera;
@group(0) @binding(1) var shadows: texture_depth_2d;
@group(0) @binding(2) var pcf: sampler_comparison;

@group(0) @binding(3) var detail: texture_2d<f32>;
@group(0) @binding(4) var tile: sampler;

const sun = vec3f(0.60,0.158,0.784);
const gold = vec3f(1,0.49,0.21);
const mist = vec3f(0.582,0.425,0.456);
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
  let air=exp(-5.2*h);
  let horizon=mix(vec3f(0.72,0.425,0.40),vec3f(1.41,0.58,0.235),a*a);
  let glow=gold*(0.28*pow(a,8.)+1.45*pow(a,125.)+8.*smoothstep(0.99956,0.99969,a));
  return mix(vec3f(0.049,0.155,0.358),horizon,air)+glow;
}
struct Screen { @builtin(position) clip:vec4f, @location(0) d:vec3f }
@vertex fn fullscreen(@builtin(vertex_index) i:u32)->Screen {
  let q=array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i];
  return Screen(vec4f(q,1,1),cam.dir.xyz*cam.right.w+q.x*cam.eye.w*cam.right.xyz+q.y*cam.up.xyz);
}
@fragment fn ocean(v:Screen)->@location(0) vec4f {
  let d=normalize(v.d);
  let t=cam.up.w;
  if d.y<0. {
    let range=cam.eye.y/max(0.001,-d.y);
    let p=cam.eye.xz+range*d.xz;
    let uv=p*vec2f(0.016,0.058);
    let wave=textureSampleLevel(detail,tile,uv+t*0.022,clamp(log2(range*0.004),0.,5.)).a;
    let swell=textureSampleLevel(detail,tile,uv*0.27-t*0.009,0.).a;
    let n=normalize(vec3f(0.105*(swell-0.5),1.,0.22*(wave-0.5)));
    let r=reflect(d,n);
    let streak=pow(max(0.,dot(r,sun)),192.);
    let water=mix(vec3f(0.012,0.102,0.127),sky(r)*0.45,pow(1.-abs(d.y),5.));
    let sea=water*(0.51+wave*0.59+swell*0.32)+gold*streak*(0.6+2.3*wave);
    return display(mix(sea,mist,smoothstep(280.,1830.,range)));
  }
  let cloud=(d.xz/(0.092+d.y)+cam.eye.xz*0.0006)*vec2f(0.12,0.26)+t*0.001;
  let bank=textureSampleLevel(detail,tile,cloud,0.).a;
  let fold=textureSampleLevel(detail,tile,cloud*2.91,0.).a;
  let density=bank*0.74+fold*0.26;
  let lit=textureSampleLevel(detail,tile,cloud+sun.xz*0.023,0.).a;
  let edge=clamp(0.5+2.8*(bank-lit),0.,1.);
  let cloudColor=mix(vec3f(0.32,0.28,0.39),vec3f(1.45,0.754,0.41),edge);
  let cover=smoothstep(0.455,0.73,density)*smoothstep(0.015,0.22,d.y);
  let c=mix(sky(d),cloudColor+gold*pow(max(0.,dot(d,sun)),12.),cover*0.83);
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
  let depth=q.z-0.00063;
  let fade=1.-smoothstep(22.,42.,distance(cam.eye.xyz,p));
  if cam.road.w==0. || fade==0. { return textureSampleCompareLevel(shadows,pcf,uv,depth); }
  let d=vec2f(0.00022,0.000147)*fade;
  return (textureSampleCompareLevel(shadows,pcf,uv+d,depth)+
          textureSampleCompareLevel(shadows,pcf,uv-d,depth))*0.5;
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
                 dot(delta,cam.up.xyz)*cam.right.w,z*1.000045-0.16,z);
  return Surface(clip,p,n,v.color,v.kind,v.uv);
}
fn stripe(x:f32,width:f32,aa:f32)->f32 {
  return (1.-smoothstep(width-aa,width+aa,abs(x)))*min(1.,width/aa);
}
fn environment(p:vec3f,r:vec3f,rough:f32)->vec3f {
  // Intersect local road and rail planes in the track basis (even mid-slide).
  let up=cam.car.y.xyz;
  let right=cam.road.xyz;
  let along=cross(right,up);
  let delta=p-cam.car.p.xyz;
  let offset=cam.drive.z+dot(delta,right);
  let lateral=dot(r,right);
  let hit=(8.5-sign(lateral)*offset)/max(0.01,abs(lateral));
  let band=stripe(dot(delta+r*hit,up)-0.51,0.24,rough*hit+0.008);
  let ground=dot(delta,up)/max(0.01,-dot(r,up));
  let x=abs(offset+ground*lateral);
  let line=stripe(x-5.54,0.086,0.015+rough*ground);
  let asphalt=mix(vec3f(0.07,0.063,0.072),vec3f(0.24,0.17,0.115),smoothstep(5.8,6.4,x));
  let range=clamp(1.5+dot(delta+r*hit*2.,along)*0.095,0.,3.);
  let a=mix(cam.ridge.x,cam.ridge.y,min(1.,range));
  let b=mix(cam.ridge.z,cam.ridge.w,max(0.,range-2.));
  let slope=mix(a,b,clamp(range-1.,0.,1.));
  let edge=max(0.066,slope*lateral);
  let horizon=smoothstep(edge-rough,edge+rough,r.y);
  let land=mix(vec3f(0.22,0.21,0.28),vec3f(0.048,0.084,0.049),smoothstep(0.,0.35,lateral));
  let coast=mix(asphalt+line*0.4,land,smoothstep(-0.18,-0.06,r.y));
  let uv=(r.xz/(0.092+max(0.,r.y))+cam.eye.xz*0.0006)*vec2f(0.12,0.26)+cam.up.w*0.001;
  let cloud=textureSampleLevel(detail,tile,uv,rough*18.).a;
  let zenith=mix(sky(r),vec3f(0.85,0.53,0.37),smoothstep(0.4,0.79,cloud)*0.81);
  return mix(coast,zenith,horizon)+vec3f(0.52,0.48,0.435)*band*(1.-smoothstep(14.,36.,hit));
}
fn distribution(nh:f32,rough:f32)->f32 {
  let a2=rough*rough*rough*rough;
  let d=nh*nh*(a2-1.)+1.;
  return a2/(3.14159*d*d);
}
@fragment fn shade(v:Surface)->@location(0) vec4f {
  let diff=cam.eye.xyz-v.p;
  let dist=length(diff);
  let eye=normalize(diff);
  var n=normalize(v.n+vec3f(0.0000001));
  let k=v.kind;
  if k>=0. && dot(n,eye)<0. {n=-n;}
  let aa=clamp(fwidth(v.uv)*0.55,vec2f(0.002),vec2f(3.));
  let footprint=max(0.001,length(fwidth(v.p))*0.5);
  let forwardSun=pow(max(0.,dot(-eye,sun)),5.);
  let air=mist+gold*0.41*forwardSun;
  if k<= -2. {
    let fold=textureSampleLevel(detail,tile,v.p.xz*0.002+v.p.y*0.003,1.).a;
    let face=clamp(0.24+dot(n,sun)*0.84+0.57*(fold-0.5),0.,1.);
    let crag=v.color*(0.51+0.34*fold)+gold*face*0.38;
    let haze=clamp(0.14+0.00023*dist+0.16*(-2.-k)-0.00055*v.p.y,0.18,0.89);
    return display(mix(crag,air,haze));
  }
  var base=v.color;
  var rough=0.78;
  var occlusion=1.;
  var shadowing=visibility(v.p+n*0.41);
  if k==1. {
    let x=abs(v.uv.x);
    let s=v.uv.y;
    // Four centimetre aggregate, metre-scale wear and longer repair patches.
    let lod=log2(max(aa.x,aa.y)*32.);
    let stone=textureSampleLevel(detail,tile,v.uv*0.1,lod);
    let repairs=textureSampleLevel(detail,tile,v.uv*vec2f(0.041,0.012),lod-1.4).a;
    let grain=stone.r-0.5;
    let wear=stone.a-0.5;
    let path=x+0.22*(repairs-0.5);
    let tire=stripe(path-2.06,0.34,0.29+aa.x)+stripe(path-3.78,0.34,0.29+aa.x);
    let seam=stripe(path-4.86,0.018,aa.x);
    base=vec3f(0.076,0.081,0.092)*(0.79+0.41*repairs+0.34*wear+0.43*grain-0.16*tire-0.37*seam);
    rough=0.604+0.14*grain+0.14*wear-0.074*tire;
    let gravel=smoothstep(6.04,6.53,x+wear*0.44);
    base=mix(base,vec3f(0.314,0.221,0.142)*(0.89+wear*0.8+grain*0.94),gravel);
    rough=mix(rough,0.92,gravel);
    n=normalize(n+vec3f(stone.g-0.5,0.,stone.b-0.5)*(0.051+0.15*gravel));
    let phase=sin(s*1.45);
    let joint=stripe(phase,0.043,aa.y*1.45);
    let curb=mix(vec3f(0.74,0.074,0.009),vec3f(0.79),smoothstep(-aa.y,aa.y,phase));
    let pigment=0.84+grain*0.38+0.41*wear;
    let lip=stripe(x-6.07,0.28,aa.x);
    base=mix(base,curb*pigment*(1.-0.66*joint),lip);
    base*=1.-0.58*stripe(abs(x-6.07)-0.3,0.026,aa.x);
    let line=stripe(x-5.54+grain*0.024,0.086,aa.x);
    let dash=stripe(x,0.077,aa.x)*smoothstep(-aa.y,aa.y,cos(s*0.56)-0.42);
    base=mix(base,vec3f(0.95,0.88,0.67)*pigment,max(line,dash));
    if min(s,cam.dir.w-s)<0.75 && x<5.55 {
      base=vec3f(pigment*select(0.04,0.95,(floor(v.uv.x*2.)+floor((s-round(s/cam.dir.w)*cam.dir.w)*2.))%2.==0.));
    }
    if dist<18. {
      let local=transpose(mat3x3f(cam.car.x.xyz,cam.car.y.xyz,cam.car.z.xyz))*(v.p-cam.car.p.xyz);
      let contact=length(max(abs(local.xz)-vec2f(0.79,1.84),vec2f(0.)));
      let wheel=length((abs(local.xz)-vec2f(0.91,1.38))*vec2f(1.,0.68));
      let light=vec2f(dot(cam.car.x.xyz,sun),dot(cam.car.z.xyz,sun));
      let projection=clamp(-dot(local.xz,light),0.54,5.3);
      let spread=length(max(abs(local.xz+light*projection)-vec2f(0.94,2.07),vec2f(0.)));
      shadowing*=smoothstep(0.,0.16+projection*0.074,spread);
      occlusion=(0.092+0.908*smoothstep(0.,0.54,contact))*(0.14+0.86*smoothstep(0.08,0.31,wheel));
      base+=vec3f(0.29,0.007,0.001)*cam.drive.x*exp(-3.*length(vec2f(abs(local.x)-0.68,local.z+2.35)));
    }
    occlusion*=1.-0.58*smoothstep(7.77,8.56,x);
  }else if k<0. {
    let q=vec2f(v.p.x+0.77*v.p.z,v.p.y+0.105*v.p.z);
    let level=log2(footprint*14.);
    let crag=textureSampleLevel(detail,tile,q*vec2f(0.026,0.084),level);
    let strata=textureSampleLevel(detail,tile,q*vec2f(0.097,0.31)+crag.a*0.13,level+1.65);
    let moss=smoothstep(0.37,0.76,crag.a+0.44*(n.y-0.58));
    let vein=smoothstep(0.21,0.49,strata.a);
    base=mix(base,vec3f(0.069,0.116,0.036),moss*0.84)*(0.28+0.69*crag.a+0.51*vein+0.26*(strata.r-0.5));
    n=normalize(n+vec3f(strata.a-0.5,crag.a-0.5,strata.a-0.5)*0.54);
  }else if k==3. {
    let leaves=textureSampleLevel(detail,tile,v.p.xz*0.26+v.p.y*0.18,log2(footprint*56.));
    base*=0.33+leaves.a*1.34+0.49*(leaves.r-0.5);
  }else if k==0.5 {
    rough=0.44;
    base*=0.68;
  }else if k==4. || k==5. || k==8. {
    rough=select(0.29,0.165,k==5.);
  }
  let haze=1.-exp(-0.00185*dist);
  let ambient=mix(vec3f(0.156,0.112,0.115),vec3f(0.48,0.59,0.81),n.y*0.5+0.5);
  let nl=max(dot(n,sun),0.);
  if k==3. || k<=0. {
    let back=select(0.,forwardSun*0.83,k==3.);
    return display(mix(base*(ambient+gold*(nl*shadowing*2.37+back)),air,haze));
  }
  let alloy=k==8. || (k>=10. && base.r>0.08);
  if alloy {rough=0.31;}
  let h=normalize(eye+sun);
  let nv=clamp(dot(n,eye),0.001,1.);
  let nh=max(dot(n,h),0.);
  let ggx=distribution(nh,rough);
  let f0=select(select(vec3f(0.04),base*0.59+0.045,k==4.),base*1.4,alloy);
  let fresnel=f0+(1.-f0)*pow(1.-max(0.,dot(h,eye)),5.);
  let smith=0.5/max(0.01,mix(2.*nl*nv,nl+nv,rough*rough));
  var c=ambient*base+gold*nl*shadowing*(base*2.37+min(vec3f(4.),ggx*smith*fresnel*5.));
  if k==4. || k==5. || alloy {
    let r=reflect(-eye,n);
    let grazing=pow(1.-nv,5.);
    let env=environment(v.p,r,rough*0.36);
    let coat=0.046+0.954*grazing;
    if k==4. {
      let direct=distribution(nh,0.175)*0.054/max(0.12,4.*dot(h,eye)*dot(h,eye));
      c=(c+env*f0)*(1.-coat)+env*coat+gold*nl*shadowing*min(4.,direct);
    }else{
      c=c*select(0.26,0.69,k==5.)+env*mix(select(f0,vec3f(0.214),k==5.),vec3f(1.),grazing);
    }
  }
  if k==7. {
    c=base*2.3+vec3f(5.2,0.091,0.044)*cam.drive.x;
  }
  if k==2. || k==9. { c+=base*1.6; }
  if k==5. {
    let height=dot(v.p-cam.car.p.xyz,cam.car.y.xyz);
    c*=0.48+0.75*smoothstep(0.89,1.38,height);
  }
  return display(mix(c*occlusion,air,haze));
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
                 dot(d,cam.up.xyz)*cam.right.w,z*1.000045-0.16,z);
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
