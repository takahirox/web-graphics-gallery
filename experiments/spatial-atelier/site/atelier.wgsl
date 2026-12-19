struct Frame {
  projection: mat4x4f,
  view: mat4x4f,
  sensor: mat4x4f,
  viewport: vec4f,
  eye: vec4f, // w = item count
  sun: vec4f, // w = exposure
  energy: vec4f, // w = studio (0), XR (1), catalogue (2)
  sh: array<vec4f,9>,
  options: vec4f, // rays, selection, raw depth scale, dusk
  hit: vec4f,
  probe: mat4x4f,
}
struct Item { p: vec3f, angle: f32, kind: f32, finish: f32, key: f32, root: f32 }
struct Node { lo: vec3f, end: u32, hi: vec3f, shape: u32, finish: vec4f }
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var<storage,read> objects: array<Item>;
@group(0) @binding(2) var<storage,read> tree: array<Node>;
@group(0) @binding(3) var depth: texture_2d<f32>;

fn yaw(p: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(c*p.x+s*p.z,p.y,c*p.z-s*p.x);
}
fn finish(m:vec4f, index:f32)->vec4f {
  if m.w==16 && index==4 {return vec4f(.46,.69,.63,7);}
  let colors = array(m.rgb,vec3f(.82,.37,.22),vec3f(.16,.37,.36),vec3f(.91,.79,.62),vec3f(.22,.215,.25));
  return vec4f(colors[select(0u,u32(index),m.w>=10)],m.w%10);
}
struct Surface {
  @builtin(position) clip: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) local: vec3f,
  @location(3) @interpolate(flat) m: vec4f,
  @location(4) @interpolate(flat) id: f32,
}
fn surface(p:vec3f,n:vec3f,local:vec3f,m:vec4f,id:f32)->Surface{
  return Surface(f.projection*f.view*vec4f(p,1),p,n,local,m,id);
}
@vertex fn furniture(@location(0) p:vec3f,@location(1) n:vec3f,@location(2) m:vec4f,
                     @builtin(instance_index) i:u32)->Surface {
  let o=objects[i];
  return surface(o.p+yaw(p,o.angle),yaw(n,o.angle),p,finish(m,o.finish),f32(i));
}

@vertex fn room(@builtin(vertex_index) v:u32,@builtin(instance_index) i:u32)->Surface {
  let uv=array(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[v];
  var p=vec3f(uv.x,0,uv.y)*60;
  var n=vec3f(0,1,0);
  var m=0.;
  if f.energy.w==1 {
    // Sweep this object's footprint along its projected shadow. A hit
    // supplies no surface boundary, so limit the reach at grazing angles.
    let o=objects[i];
    let root=tree[u32(o.root)];
    let sun=yaw(f.sun.xyz,-o.angle);
    let projected=-sun.xz*root.hi.y/max(sun.y,.001);
    let reach=projected*min(1.,1.5/max(length(projected),.001));
    let lo=root.lo.xz+min(reach,vec2f(0))-.5;
    let hi=root.hi.xz+max(reach,vec2f(0))+.5;
    let point=mix(lo,hi,uv*.5+.5);
    p=o.p+yaw(vec3f(point.x,0,point.y),o.angle);
    return surface(p,n,vec3f(uv,0),vec4f(f32(i),0,0,0),-2);
  } else if i>0u {
    let a=f32(i-1u)*1.5707963;
    n=yaw(vec3f(0,0,1),a);
    p=yaw(vec3f(uv.x*15,uv.y*10,-select(3.6,2.35,i==1u)),a);
    m=-1;
  }
  return surface(p,n,p,vec4f(0,0,0,m),-2);
}

fn noise(p:vec2f)->f32{
  let a=fract(p.xyx*vec3f(.1031,.103,.0973));
  let b=a+dot(a,a.yzx+33.33);
  return fract((b.x+b.y)*b.z);
}
fn cloud(p:vec2f)->f32{
  let i=floor(p);
  let a=smoothstep(vec2f(0),vec2f(1),fract(p));
  return mix(mix(noise(i),noise(i+vec2f(1,0)),a.x),mix(noise(i+vec2f(0,1)),noise(i+1),a.x),a.y);
}
fn vmax(v:vec3f)->f32{return max(v.x,max(v.y,v.z));}
fn vmin(v:vec3f)->f32{return min(v.x,min(v.y,v.z));}

// Trace a widening shadow ray or a thin reflection ray in each object's
// local BVH. Misses jump directly past the entire subtree. For soft shadows
// estimate penumbra coverage at the middle of the slab interval.
struct Trace { coverage:f32, color:vec3f, distance:f32 }
fn trace(p:vec3f,d:vec3f,cone:f32,source:f32,range:vec2u)->Trace {
  var result=Trace(0,vec3f(0),20);
  for(var i=range.x;i<range.y;i++){
    if cone<0 && f32(i)==source {continue;}
    let o=objects[i];
    let origin=yaw(p-o.p,-o.angle);
    let dir=yaw(d,-o.angle);
    let inv=1./select(dir,vec3f(.00001),abs(dir)<vec3f(.00001));
    var j=u32(o.root);
    let end=tree[j].end;
    let pad=clamp(length(origin)*cone,0.,.32);
    while j<end {
      let node=tree[j];
      let a=(node.lo-origin)*inv;
      let b=(node.hi-origin)*inv;
      let near=vmax(min(a,b));
      let far=vmin(max(a,b));
      if node.shape==0u {
        let spread=abs(inv)*pad;
        let entry=vmax(min(a,b)-spread);
        let exit=vmin(max(a,b)+spread);
        j=select(node.end,j+1,exit>=max(.001,entry) && entry<result.distance);
        continue;
      }
      j++;
      if far<.001 || near>result.distance || (source==f32(i) && near<.003) {continue;}
      let h=(node.hi-node.lo)*.5;
      let c=origin-(node.hi+node.lo)*.5;
      var t=max(0.,(near+far)*.5);
      if node.shape==2u {
        let axis=-dot(c.xz,dir.xz)/max(.00001,dot(dir.xz,dir.xz));
        t=clamp(axis,max(0.,min(a.y,b.y)),max(0.,max(a.y,b.y)));
      }
      let q=c+t*dir;
      var sd=vmax(abs(q)-h);
      if node.shape==2u {sd=max(length(q.xz)-h.x,abs(q.y)-h.y);}
      if cone>0 {
        let width=clamp(t*cone,select(.004,.028,source==f32(i)),.31);
        let weight=min(1.,vmin(h)*2./width);
        result.coverage=max(result.coverage,(1.-smoothstep(-width,width,sd))*weight);
        if result.coverage>.999 {return result;}
      } else if near>0 && near<=far && sd<=0 {
        result.distance=near;
        result.coverage=1;
        let m=finish(node.finish,o.finish);
        result.color=m.rgb*m.rgb*select(.7,3.,m.w==5);
      }
    }
  }
  return result;
}
fn ambient(n:vec3f)->vec3f{
  let local=(f.probe*vec4f(n,0)).xyz;
  let x=local.x;let y=local.y;let z=local.z;
  return max(vec3f(.025),f.sh[0].rgb*.282095 +
    .488603*(f.sh[1].rgb*y+f.sh[2].rgb*z+f.sh[3].rgb*x)+
    1.092548*(f.sh[4].rgb*x*y+f.sh[5].rgb*y*z+f.sh[7].rgb*x*z)+
    .315392*f.sh[6].rgb*(3*z*z-1)+.546274*f.sh[8].rgb*(x*x-y*y));
}
fn fresnel(c:vec3f,v:f32)->vec3f{return c+(1.-c)*pow(1.-clamp(v,0.,1.),5.);}
fn brdf(n:vec3f,v:vec3f,l:vec3f,base:vec3f,spec:vec3f,r:f32)->vec3f{
  let h=normalize(v+l);
  let nl=max(0.,dot(n,l));
  let nv=max(.001,dot(n,v));
  let nh=max(0.,dot(n,h));
  let a=r*r;
  let a2=a*a;
  let den=nh*nh*(a2-1.)+1.;
  let distribution=a2/(3.14159*den*den);
  let vis=.5/max(.001,nl*mix(nv,1.,a)+nv*mix(nl,1.,a));
  let fr=fresnel(spec,dot(h,v));
  return (base*(1.-fr)*.31831+distribution*vis*fr)*nl;
}
override packedDepth:bool=false;
fn visibility(clip:vec4f)->f32{
  if f.options.z==0 {return 1;}
  let uv=(clip.xy-f.viewport.xy)/f.viewport.zw;
  let q=f.sensor*vec4f(uv,0,1);
  let st=q.xy/q.w;
  if any(st<vec2f(0)) || any(st>=vec2f(1)){return 1;}
  let size=vec2i(textureDimensions(depth));
  let ij=vec2i(st*vec2f(size));
  let z=1./clip.w;
  var mask=0.;
  for(var i=0;i<5;i++){
    let offset=array(vec2i(0),vec2i(1,0),vec2i(0,1),vec2i(-1,0),vec2i(0,-1))[i];
    let channels=vec2f(textureLoad(depth,clamp(ij+offset,vec2i(0),size-1),0).rg);
    let raw=select(channels.x,dot(channels,vec2f(255,65280)),packedDepth);
    let meters=raw*f.options.z;
    if meters>.03 && meters<50.{
      mask+=smoothstep(.015,.035+z*.012,z-meters)*select(.125,.5,i==0);
    }
  }
  return 1.-mask;
}
fn grain(st:vec2f)->f32{
  let warp=cloud(st*vec2f(2,8))*.036+cloud(st*4)*.11;
  return .82+.26*cloud(vec2f(st.x*3,(st.y+warp)*150))+.14*cloud(st*vec2f(4,37));
}
fn wall(p:vec3f,n:vec3f)->vec3f{
  var base=vec3f(.90,.85,.756);
  if p.y<.117 {base=vec3f(.77,.69,.59)+.15*smoothstep(.1,.111,p.y);}
  // Framed two-colour screen print on the rear wall.
  let uv=p.xy-vec2f(-.45,1.66);
  let edge=vmax(vec3f(abs(uv)-vec2f(.68,.5),-1));
  if n.z>.99 && edge<.025{
    base=select(vec3f(.957,.913,.816),vec3f(.33,.216,.13),edge>0);
    if edge<-.07 {
      if length(uv-vec2f(-.22,.12))<.22 {base=vec3f(.8,.361,.192);}
      if uv.y<.19*sin(uv.x*4.)-.132 {base=vec3f(.4,.466,.396);}
      if uv.y<-.17*cos(uv.x*3.+1.8)-.23 {base=vec3f(.18,.263,.251);}
    }
  }
  return base;
}
fn windowLight(p:vec3f)->f32{
  let w=p+f.sun.xyz*((-3.6-p.x)/min(-.15,f.sun.x));
  let pane=abs(fract(w.zy/vec2f(.91,1.37))-.5);
  let inside=smoothstep(-.06,.06,min(3.22-w.y,2.25-abs(w.z)));
  return .16+.84*inside*(1.-smoothstep(.433,.517,max(pane.x,pane.y)));
}
fn output(color:vec3f,alpha:f32)->vec4f{
  let c=max(color*f.sun.w,vec3f(0));
  let film=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),vec3f(0),vec3f(1));
  return vec4f(pow(film,vec3f(.45455))*alpha,alpha);
}

@fragment fn shade(s:Surface)->@location(0) vec4f{
  let p=s.p;
  let footprint=length(fwidth(s.local));
  var n=normalize(s.n);
  let v=normalize(f.eye.xyz-p);
  let l=normalize(f.sun.xyz);
  let ar=f.energy.w==1;
  let floorPlane=s.m.w==0;
  let alpha=visibility(s.clip);
  if alpha<.01 {discard;}
  if s.m.w<0 && dot(v,n)<0 {discard;}
  var base=s.m.rgb;
  var rough=.57;
  var metal=0.;
  let q=s.local;
  let fiber=(noise(floor((q.xy+q.z*vec2f(.74,1.))*890.))-.5)*(1.-.68*smoothstep(.001,.008,footprint));
  if floorPlane {
    let plank=floor(p.z*5.);
    let uv=vec2f(p.x+noise(vec2f(plank)) * 9.,p.z);
    base=vec3f(.709,.545,.393)*grain(uv)*(.92+.14*noise(vec2f(plank,0)));
    let seam=min(abs(fract(uv.y*5)-.5),.5);
    base*=1.-.16*smoothstep(.488,.5,seam);
    rough=.39;
    let rug=length((p.xz-vec2f(-.19,.135))*vec2f(.79,1.));
    if rug<1.37 {
      base=vec3f(.833,.764,.631)*(.98+.12*fiber+.045*sin(rug*330));
      if abs(rug-1.24)<.013 || abs(rug-1.29)<.006 {base*=.66;}
      rough=.95;
    }
  } else if s.m.w<0 {
    base=wall(p,n)*(.955+.065*cloud(p.xy*6.));
  } else if s.m.w==1 {
    base*=grain(vec2f(q.x+q.y*.57,q.z+q.y*.23));
    rough=.365;
  } else if s.m.w==2 {
    base*=1.+.14*fiber+.04*cloud(q.xy*55);
    rough=.87;
    n=normalize(n+vec3f(fiber*.08,0,fiber*.065));
  } else if s.m.w==3 {
    metal=1.;rough=.235;
  } else if s.m.w==5 {
    let fold=.93+.07*cos(atan2(q.x,q.z)*86.);
    return output(vec3f(2.7,1.44,.56)*fold*(1.35-q.y*.39),alpha);
  } else if s.m.w==6 {
    base*=.94+.09*cloud(q.xz*18+q.y*9);
    rough=.205;
  } else if s.m.w==7 {rough=.14;
  }
  let albedo=base*base;
  let diffuse=albedo*(1.-metal);
  let spec=mix(vec3f(.042),albedo,metal);
  var shadow=0.;
  var contact=0.;
  var lamplight=vec3f(0);
  // Only the piece placed at this hit contributes to its XR receiver.
  var range=vec2u(0,u32(f.eye.w));
  if floorPlane && ar {
    let owner=u32(s.m.x);
    range=vec2u(owner,owner+1u);
  }
  for(var i=range.x;i<range.y;i++){
    let o=objects[i];
    if o.kind==3 && f32(i)!=s.id {
      let to=o.p+vec3f(0,1.36,0)-p;
      lamplight+=vec3f(1.,.51,.2)*brdf(n,v,normalize(to),diffuse,spec,rough)*1.6/(.12+dot(to,to));
    }
    if f32(i)!=s.id {
      let root=tree[u32(o.root)];
      let local=yaw(p-o.p,-o.angle);
      let dist=length(max(max(root.lo-local,local-root.hi),vec3f(0)));
      if dist<.34 && floorPlane {
        let halfSize=(root.hi-root.lo)*.5;
        let offset=abs(local.xz-(root.hi.xz+root.lo.xz)*.5);
        let spread=length(max(vec2f(0),offset-halfSize.xz*.8));
        contact=max(contact,.54*exp(-spread*6.-dist*5.));
        var j=u32(o.root);
        while j<root.end {
          let b=tree[j];
          let gap=max(max(b.lo-local,local-b.hi),vec3f(0));
          if vmax(gap)>.15 {j=b.end;continue;}
          if b.shape>0u {
            var reach=length(gap);
            if b.shape==2u {
              reach=length(vec2f(max(0.,length(local.xz-b.lo.xz-vec2f((b.hi.x-b.lo.x)*.5))-(b.hi.x-b.lo.x)*.5),gap.y));
            }
            contact=max(contact,.86*exp(-reach*22.));
          }
          j++;
        }
      }
      contact=max(contact,.34*exp(-dist*8.));
    }
  }
  if f.options.x>0 && dot(n,l)>0 {
    shadow=trace(p+n*.002,l,.088,s.id,range).coverage;
  }
  if floorPlane && ar {
    let strength=clamp(length(f.energy.rgb)/(length(f.energy.rgb)+length(ambient(n))*3.),.12,.76);
    let fade=1.-smoothstep(.82,1.,max(abs(q.x),abs(q.y)));
    let opacity=alpha*fade*(1.-(1.-shadow*strength)*(1.-contact));
    if opacity<.005 {discard;}
    return vec4f(0,0,0,opacity);
  }
  let key=select(windowLight(p),1.,ar || f.energy.w==2);
  let direct=f.energy.rgb*key*(1.-shadow*.995)*brdf(n,v,l,diffuse,spec,rough);
  let r=reflect(-v,n);
  var env=ambient(r)*(.64+.36*r.y);
  env+=f.energy.rgb*.38*smoothstep(.78,.89,-r.x);
  if rough<.42 && f.options.x>1 {
    let bounce=trace(p+n*.003,r,0.,s.id,range);
    env=mix(env,bounce.color,bounce.coverage*(1.-rough));
  }
  var ao=(1.-contact)*(1.-shadow*.31);
  if s.id>=0 {ao*=.69+.31*smoothstep(0.,.23,s.local.y);}
  if !ar {ao*=.7+.3*smoothstep(0.,.35,select(p.y,p.z+2.35,floorPlane));}
  let indirect=diffuse*ambient(n)+env*fresnel(spec,dot(n,v))*(1.-rough*.76);
  var color=direct+indirect*ao+lamplight;
  var opacity=alpha;
  if s.m.w==7 {
    // Single air/glass interface. Trace other furniture only. In AR a miss
    // transmits passthrough via alpha, never a sampled camera image.
    let transmission=refract(-v,n,1./1.48);
    var through=Trace(0,vec3f(0),20);
    if f.options.x>0 {through=trace(p,transmission,-1.,s.id,range);}
    var behind=ambient(transmission);
    if !ar && transmission.y<-.001 {
      let floorHit=p-transmission*p.y/transmission.y;
      behind*=vec3f(.72,.54,.36)*grain(floorHit.xz);
    }
    let tint=vec3f(.48,.82,.73);
    let fr=fresnel(spec,dot(n,v));
    color=env*fr+mix(behind,through.color,through.coverage)*tint*(1.-fr)+direct*.23;
    if ar && through.coverage==0 {opacity*=.33+.67*fr.x;}
  }
  if s.id==f.options.y && s.id>=0 {color+=vec3f(.34,.69,.56)*pow(1.-abs(dot(n,v)),3.);}
  return output(color,opacity);
}

@vertex fn marker(@builtin(vertex_index) i:u32)->Surface{
  let uv=array(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i];
  let local=vec3f(uv.x,0,uv.y);
  return surface(f.hit.xyz+local*.088+vec3f(0,.004,0),vec3f(0,1,0),local,vec4f(0),-1);
}
@fragment fn ring(s:Surface)->@location(0) vec4f{
  let d=length(s.local);
  if (abs(d-.81)>.056 && d>.09) || visibility(s.clip)<.5 {discard;}
  return vec4f(.69,.98,.85,1);
}
