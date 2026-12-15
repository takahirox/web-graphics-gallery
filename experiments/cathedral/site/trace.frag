#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D tree, history;
uniform vec2 size, jitter;
uniform vec3 eye, target, sun;
uniform float dispersion, samples;
out vec4 color;

const float farT = 80.;
const vec3 center = vec3(0., 2.96, 0.);
const vec3 gold = vec3(1., .59, .23);
const vec3 daylight = vec3(1., .79, .55);
struct Hit { float t; vec3 n; int id; };

vec3 inverseDir(vec3 d) {
    return 1. / mix(d, vec3(.000001), lessThan(abs(d), vec3(.000001)));
}
vec2 slabs(vec3 a, vec3 b, out vec3 n) {
    vec3 near = min(a,b), end = max(a,b);
    float t = max(max(near.x,near.y),near.z);
    n = step(vec3(t),near) * sign(a-b);
    return vec2(t, min(min(end.x,end.y),end.z));
}

// Intersect the vertical interval and radial quadratic of a finite cylinder.
vec2 drum(vec3 p, vec3 d, vec3 inv, vec2 halfSize, out vec3 n) {
    float a = max(.000001, dot(d.xz,d.xz)), b = dot(p.xz,d.xz);
    float det = b*b - a*(dot(p.xz,p.xz)-halfSize.x*halfSize.x);
    if (det < 0.) return vec2(1.,-1.);
    vec2 side = (-b + vec2(-1.,1.)*sqrt(det))/a;
    vec2 caps = (-p.y + vec2(-1.,1.)*halfSize.y)*inv.y;
    float cap = min(caps.x,caps.y);
    n = cap > side.x ? vec3(0.,-sign(d.y),0.)
                     : vec3((p.xz + side.x*d.xz)/halfSize.x,0.).xzy;
    return vec2(max(cap,side.x),min(side.y,max(caps.x,caps.y)));
}

Hit query(vec3 p, vec3 d, float limit, bool shadow) {
    Hit h = Hit(limit,vec3(0.),0);
    vec3 inv = inverseDir(d);
    int row = 0;
    for (int i=0; i<511; ++i) {
        if (row >= textureSize(tree,0).y) break;
        vec4 lo = texelFetch(tree,ivec2(0,row),0);
        vec4 hi = texelFetch(tree,ivec2(1,row),0);
        vec3 n;
        vec2 t = slabs((lo.xyz-p)*inv,(hi.xyz-p)*inv,n);
        if (t.x > t.y || t.x >= h.t || t.y < .001) {
            row = int(lo.w);
            continue;
        }
        ++row;
        int id = int(hi.w);
        if (id == 0) continue;
        vec4 shape = texelFetch(tree,ivec2(2,row-1),0);
        vec3 local = p - .5*(lo.xyz+hi.xyz);
        if (id >= 5) {
            t = drum(local,d,inv,shape.xy,n);
        } else if (shape.w != 0.) {
            mat2 rot = mat2(shape.z,-shape.w,shape.w,shape.z);
            vec3 dir = inverseDir(vec3(rot*d.xy,d.z));
            local.xy = rot*local.xy;
            vec3 ext = vec3(shape.xy,.5*(hi.z-lo.z));
            t = slabs((-ext-local)*dir,(ext-local)*dir,n);
            n.xy = n.xy*rot;
        }
        if (t.x > .001 && t.x <= t.y && t.x < h.t) {
            h = Hit(t.x,n,id);
            if (shadow) break;
        }
    }
    return h;
}

// Convex clipping. Keep both face normals so we can trace from inside too.
Hit jewel(vec3 origin, vec3 d, bool inside) {
    vec3 p = origin-center;
    float projection = dot(p,d);
    if (dot(p,p)-projection*projection > 5.3) return Hit(farT,vec3(0.),0);
    Hit near = Hit(-farT,vec3(0.),7), end = Hit(farT,vec3(0.),7);
    for (int i=0; i<24; ++i) {
        float angle = float(i)*.78539816 + (i<8 ? .20 : .59);
        vec3 n = vec3(cos(angle),i<8 ? .58 : i<16 ? -.65 : 0.,sin(angle));
        float dist = (i<16 ? 1.30 : 1.16)-dot(n,p);
        float slope = dot(n,d);
        if (abs(slope)<.000001) {
            if (dist < 0.) return Hit(farT,vec3(0.),0);
            continue;
        }
        float t = dist/slope;
        if (slope < 0. && t > near.t) near = Hit(t,normalize(n),7);
        if (slope >= 0. && t < end.t) end = Hit(t,normalize(n),7);
    }
    if (near.t > end.t || end.t < .001) return Hit(farT,vec3(0.),0);
    if (inside) return end;
    return near;
}

float hash(vec2 p) {
    vec3 v = fract(p.xyx*vec3(.1031,.1030,.0973));
    v += dot(v,v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float noise(vec2 p) {
    vec2 q = floor(p), u = smoothstep(0.,1.,fract(p));
    return mix(mix(hash(q),hash(q+vec2(1,0)),u.x),
               mix(hash(q+vec2(0,1)),hash(q+1.),u.x),u.y);
}
float stone(vec2 p) {
    return .72+.20*noise(p*2.)+.17*noise(p*21.)+.14*hash(floor(p*160.));
}
vec3 sky(vec3 d) {
    return mix(vec3(3.5,2.9,2.),vec3(.5,1.4,2.3),smoothstep(.0,.7,d.y))
         + daylight * 16.*pow(max(dot(d,sun),0.),20.);
}

vec3 spectrum(float x) {
    return exp(-pow(abs((x-vec3(.76,.50,.24))*4.6),vec3(2.)));
}

// Artistic projection along the outgoing light direction, with a curved focus.
vec3 caustic(vec3 p) {
    vec2 axis = normalize(-sun.xz);
    float along = dot(axis,p.xz);
    float across = dot(vec2(-axis.y,axis.x),p.xz);
    float focus = across + .53*p.y + .6*sin(along*1.2) - .5;
    float band = .5 + focus/(.24 + dispersion*.19*max(along,0.));
    float strength = smoothstep(.4,2.,along)*exp(-.17*abs(along-4.))*(1.-smoothstep(5.,8.,p.y));
    return strength*(.15+dispersion*1.75)*spectrum(band)
         * (.7+.3*sin(9.*focus+along));
}
float lace(vec2 p) {
    vec2 v = p*3.;
    for (int i=0;i<3;i++) v = mat2(.8,.6,-.6,.8)*v + sin(v.yx*1.7);
    return pow(max(0.,1.-abs(sin(v.x)+sin(v.y))),5.);
}
vec3 apse(vec3 p) {
    vec2 q = p.xy-vec2(0.,3.55);
    float r = length(q);
    float a = atan(q.y,q.x);
    float flutes = pow(abs(sin(p.x*6.)),.4);
    vec3 wall = vec3(.024,.061,.088)*(.48+.65*flutes)*stone(q);
    float ring = abs(r-4.64);
    wall += gold*(5.*exp(-65.*ring)+.66*exp(-3.*ring)
        + 2.*exp(-100.*abs(r-4.94)) + .85*exp(-155.*abs(r-4.39)));
    wall += gold*pow(abs(cos(a*96.)),32.)*smoothstep(4.64,4.75,r)*exp(-2.*ring);
    return wall;
}

vec3 surface(vec3 p, vec3 d, Hit h, bool detailed) {
    if (h.id==0) return sky(d);
    if (h.id==4) return apse(p);
    vec3 n = h.n;
    vec2 uv = vec2(dot(p.xz,vec2(n.z,-n.x)),p.y);
    if (abs(n.y)>.99) uv = p.xz;
    float light = max(dot(n,sun),0.);
    if (detailed && light>0.) {
        if (query(p+.003*n,sun,farT,true).id!=0) light = 0.;
        else if (jewel(p,sun,false).t<farT) light *= .36;
    }
    vec3 bounce = vec3(.044,.109,.15)*(.7+.42*n.y+.23*n.x);
    bounce += vec3(.10,.06,.03)*max(-n.x,0.);
    bounce += vec3(.02,.20,.20)*exp(-1.6*p.y)*(.3+lace(p.xy+p.zy));
    vec3 albedo = vec3(.99,.85,.68);
    if (h.id==2 || h.id==5) albedo = vec3(.16,.24,.29);
    if (h.id==3 || h.id==6) {
        float sheen = pow(1.-abs(dot(n,d)),3.);
        return gold*(.42+sheen+2.*light+.48*sin(3.*p.y));
    }
    vec3 rgb = albedo*(bounce+daylight*light*3.)*stone(uv);
    if (h.id==1) {
        float seam = min(fract(uv.y*.64),fract(uv.x*.26));
        rgb *= .79+.21*smoothstep(.0,.008,seam);
        if (abs(n.y)<.1 && p.y>1.) {
            float groove = .5+.5*cos(uv.x*42.);
            rgb *= .82+.18*groove+.12*pow(groove,6.);
        }
    }
    rgb *= .6 + .4*smoothstep(0.,1.8,p.y);
    return rgb + caustic(p);
}

vec3 environment(vec3 p, vec3 d) {
    Hit h = query(p,d,farT,false);
    if (d.y < 0. && -p.y/d.y < h.t)
        return vec3(.03,.26,.29)+gold*.48*lace((p-d*p.y/d.y).xz);
    return surface(p+d*h.t,d,h,false);
}
vec3 crystal(vec3 p, vec3 d, vec3 n) {
    vec3 result = vec3(0.);
    for (int i=0;i<3;i++) {
        float index = 1.48+(float(i)-1.)*.052*dispersion;
        vec3 ray = refract(d,n,1./index);
        vec3 q = p;
        // Up to two internal reflections before the final escape attempt.
        for (int j=0;j<3;j++) {
            Hit back = jewel(q,ray,true);
            q += ray*back.t;
            vec3 outDir = refract(ray,-back.n,index);
            if (dot(outDir,outDir)>.1) {
                result[i] = environment(q,outDir)[i];
                break;
            }
            ray = reflect(ray,back.n);
        }
    }
    vec3 reflection = environment(p,reflect(d,n));
    float fresnel = .12+.88*pow(1.-clamp(-dot(n,d),0.,1.),5.);
    float flash = pow(max(0.,dot(reflect(d,n),sun)),24.);
    return mix(result*vec3(.78,.95,1.04),reflection,fresnel)+vec3(.02,.066,.09)+6.*flash;
}

vec3 nave(vec3 p, vec3 d, inout float distanceToHit) {
    Hit h = query(p,d,distanceToHit,false);
    Hit glass = jewel(p,d,false);
    if (glass.t < h.t && glass.t>0.) {
        distanceToHit = glass.t;
        return crystal(p+glass.t*d,d,glass.n);
    }
    if (h.id!=0) distanceToHit = h.t;
    return surface(p+d*h.t,d,h,true);
}

vec3 pool(vec3 p, vec3 d) {
    vec2 uv = p.xz;
    vec2 wave = vec2(noise(uv*vec2(4.,13.)),noise(uv*vec2(2.,9.)))-.5;
    vec3 n = normalize(vec3(.045*wave.x,1.,.095*wave.y+.012*sin(22.*length(uv))));
    vec3 transmitted = refract(d,n,1./1.333);
    vec2 floorUV = uv-.42*transmitted.xz/transmitted.y;
    vec2 tile = abs(fract(floorUV*.65)-.5);
    vec3 bed = vec3(.022,.22,.235)*(.43+.64*noise(floorUV));
    bed *= 1.-.46*smoothstep(.488,.5,max(tile.x,tile.y));
    bed += vec3(.16,.47,.36)*lace(floorUV+wave*.1);
    float lengthToMirror = farT;
    vec3 mirror = nave(p,reflect(d,n),lengthToMirror);
    float fresnel = .22+.78*pow(1.-clamp(-dot(n,d),0.,1.),4.);
    return mix(bed,mirror,fresnel)+caustic(vec3(floorUV.x,0.,floorUV.y));
}

vec3 atmosphere(vec3 p, vec3 d, float distanceToHit) {
    float extent = min(distanceToHit,24.);
    float offset = hash(gl_FragCoord.xy+jitter*173.);
    float beam = 0.;
    for (int i=0;i<16;i++) {
        vec3 q = p+d*((float(i)+offset)*extent/16.);
        vec3 window = q+sun*((-8.-q.x)/sun.x);
        float height = smoothstep(3.2,3.32,window.y)*(1.-smoothstep(8.88,9.,window.y));
        float slit = abs(mod(window.z,4.)-2.);
        beam += height*(1.-smoothstep(.58,.8,slit))*exp(-.23*abs(q.x+3.));
    }
    return vec3(1.,.76,.43)*beam*extent*.0027;
}

void main() {
    vec2 xy = (gl_FragCoord.xy+jitter-size*.5)/min(size.y,size.x*1.12);
    vec3 f = normalize(target-eye);
    vec3 r = normalize(cross(f,vec3(0,1,0)));
    vec3 d = normalize(f + xy.x*r + xy.y*cross(r,f));
    float distanceToHit = d.y<0. ? min(farT,-eye.y/d.y) : farT;
    float waterT = distanceToHit;
    vec3 rgb = nave(eye,d,distanceToHit);
    if (distanceToHit==waterT && waterT<farT)
        rgb = pool(eye+d*waterT,d);
    float fog = 1.-exp(-.004*distanceToHit);
    rgb = mix(rgb,vec3(.11,.23,.29),fog)+atmosphere(eye,d,distanceToHit);
    // Bounded HDR encoding also fits an RGBA8 history on mobile.
    vec3 current = sqrt(clamp(rgb/(1.+rgb),0.,1.));
    vec3 previous = texelFetch(history,ivec2(gl_FragCoord.xy),0).rgb;
    color = vec4(mix(previous,current,1./samples),1.);
}
