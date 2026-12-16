// Surface coordinates use the two triangles of each quad, including skew
// arch segments. Each side owns its own samples. Index zero absorbs escapes.
#include <algorithm>
#include <cstdint>
namespace {
constexpr int maxCells=65536, atlasSize=512;
struct Chart { int x,y,w,h; };
struct Cell { V p; float material; V n; float shade; int x,y; float area, chart; };
static_assert(sizeof(Cell)==48 && sizeof(Chart)==16);
Chart charts[30000];
Cell cells[maxCells];
int cellCount, firstCell[30000];
int indices[60000];
struct Node {
    V lo,hi;
    int begin, end; // negative begin denotes children at -begin and end
};
Node nodes[60000];
int nodeCount;
float axis(V v,int i) { return i==0?v.x:i==1?v.y:v.z; }
V centroid(int i) {
    Vertex *v=mesh+i*3;
    return (v[0].p+v[1].p+v[2].p)*(1.f/3);
}
int split(int begin,int end) {
    int id=nodeCount++;
    Node &b=nodes[id];
    b={{100,100,100},{-100,-100,-100},begin,end};
    for(int i=begin;i<end;++i) for(int k=0;k<3;++k) {
        V p=mesh[indices[i]*3+k].p;
        b.lo={std::min(b.lo.x,p.x),std::min(b.lo.y,p.y),std::min(b.lo.z,p.z)};
        b.hi={std::max(b.hi.x,p.x),std::max(b.hi.y,p.y),std::max(b.hi.z,p.z)};
    }
    if(end-begin>6) {
        V d=b.hi-b.lo;
        int a=d.x>d.y?0:1;
        if(d.z>axis(d,a)) a=2;
        int mid=(begin+end)/2;
        std::nth_element(indices+begin,indices+mid,indices+end,[a](int i,int j) {
            return axis(centroid(i),a)<axis(centroid(j),a);
        });
        b.begin=-split(begin,mid);
        b.end=split(mid,end);
    }
    return id;
}
struct Ray {
    V p,d,inv;
    float t=80;
    int cell=0;
    Ray(V origin,V dir):p(origin),d(dir),inv{inverse(d.x),inverse(d.y),inverse(d.z)} {}
    static float inverse(float x) { return fabsf(x)<1e-8f?1e8f:1/x; }
    void trace(int id=0) {
        const Node &b=nodes[id];
        float near=0, far=t;
        for(int k=0;k<3;++k) {
            float l=(axis(b.lo,k)-axis(p,k))*axis(inv,k);
            float h=(axis(b.hi,k)-axis(p,k))*axis(inv,k);
            near=std::max(near,std::min(l,h));
            far=std::min(far,std::max(l,h));
        }
        if(near>far+.00001f) return;
        if(b.begin<0) { trace(-b.begin); trace(b.end); return; }
        for(int k=b.begin;k<b.end;++k) {
            int i=indices[k];
            Vertex *v=mesh+3*i;
            V e=v[1].p-v[0].p,f=v[2].p-v[0].p,q=d.cross(f);
            float det=e.dot(q);
            if(fabsf(det)<1e-8f) continue;
            V r=p-v[0].p;
            float u=r.dot(q)/det;
            if(u<0 || u>1) continue;
            V s=r.cross(e);
            float w=d.dot(s)/det;
            if(w<0 || u+w>1) continue;
            float dist=f.dot(s)/det;
            if(dist<.0001f || dist>=t) continue;
            t=dist;
            // Water follows the independently triangulated crystal.
            int local=i*3>=glassEnd ? i-glassEnd/3+roomEnd/3 : i;
            int chart=local/2;
            Chart c=charts[chart];
            int x=std::min(c.w-1,int((local%2?u:u+w)*c.w));
            int y=std::min(c.h-1,int((local%2?u+w:w)*c.h));
            cell=firstCell[chart]+x+c.w*(y+(det<0?c.h:0));
        }
    }
};
float length(V a) { return sqrtf(a.dot(a)); }
void prepare(int end,bool fixture) {
    cellCount=1;
    nodeCount=0;
    int n=0;
    // Pack rows by height. The second chart sits directly below the first.
    int row[128]={}, col[128]={}, bottom=0;
    for(int i=0;i<end;i+=6) {
        int start=i==roomEnd?glassEnd:i;
        Vertex *v=mesh+start;
        V a=v[0].p,b=v[1].p,c=v[2].p,d=v[5].p;
        V normal=(b-a).cross(c-a).unit();
        float density=fixture?5.f:1.45f;
        int w=std::max(1,int(.5f+density*std::max(length(b-a),length(c-d))));
        int h=std::max(1,int(.5f+density*std::max(length(c-b),length(d-a))));
        if(h>=128 || cellCount+2*w*h>maxCells) __builtin_trap();
        if(!col[h] || col[h]+w>atlasSize) {
            row[h]=bottom;
            col[h]=0;
            bottom+=2*h;
            if(bottom>atlasSize) __builtin_trap();
        }
        Chart chart={col[h],row[h],w,h};
        col[h]+=w;
        charts[i/6]=chart;
        firstCell[i/6]=cellCount;
        float area=.5f*(length((b-a).cross(c-a))+length((c-a).cross(d-a)))/(w*h);
        for(int side=0;side<2;side++) for(int y=0;y<h;y++) for(int x=0;x<w;x++) {
            float u=(x+.5f)/w, t=(y+.5f)/h;
            V p=u>t?a+(b-a)*u+(c-b)*t:a+(d-a)*t+(c-d)*u;
            cells[cellCount++]={p,v->material,normal*(side?-1.f:1.f),v->shade,
                x+chart.x,y+chart.y+side*h,area,float(i/6)};
        }
        // Transparent crystal is handled separately by analytic refraction.
        if(v->material!=Glass) {
            indices[n++]=start/3;
            indices[n++]=start/3+1;
        }
    }
    split(0,n);
}
}
extern "C" int cell_count() { return cellCount; }
extern "C" const Cell* surfels() { return cells; }
extern "C" const Chart* layout() { return charts; }

#ifdef BAKE
// Build only. No camera, emission, albedo, light direction or baked RGB.
constexpr int samples=64;
uint16_t links[maxCells][samples];
extern "C" const uint16_t* bake() {
    for(int i=1;i<cellCount;i++) {
        const Cell &c=cells[i];
        V n=c.n,u=n.cross(fabsf(n.y)>.95f?X:Y).unit(),v=n.cross(u);
        if(c.material==Gold || c.material==Window || c.material==Glow) continue;
        for(int j=0;j<samples;j++) {
            float r2=(j+.5f)/samples;
            float theta=j*2.39996323f+float((i*2654435761u)>>16)*(2*pi/65536);
            V dir=n*sqrtf(1-r2)+(u*cosf(theta)+v*sinf(theta))*sqrtf(r2);
            Ray ray(c.p+n*.002f,dir);
            ray.trace();
            links[i][j]=ray.cell;
        }
    }
    return links[0];
}
#endif

#ifndef BAKE
// Project a regular grid perpendicular to the sun through the same convex
// half-spaces as the eye rays. Trace to the first opaque receiver or water.
namespace {
struct Flux { float rgb[3], pad; };
Flux photons[maxCells];
constexpr int resolution=256;
Flux floorFlux[resolution*resolution];
uint8_t floorImage[resolution*resolution][4];
V bend(V d,V n,float ratio) {
    float c=-d.dot(n), k=1-ratio*ratio*(1-c*c);
    if(k<=0) return {};
    return d*ratio+n*(ratio*c-sqrtf(k));
}
void deposit(V p,V d,float index,int channel,float energy) {
    V center{0,2.96f,0};
    for(int bounce=0;bounce<3;++bounce) {
        float t=80;
        V exit{};
        for(auto f : facets) {
            float slope=d.dot(f.n);
            if(slope<.00001f) continue;
            float dist=(f.h-p.dot(f.n))/slope;
            if(dist<t) { t=dist; exit=f.n; }
        }
        p=p+d*t;
        V out=bend(d,exit*(-1),index);
        if(out.dot(out)<.5f) { d=d-exit*(2*d.dot(exit)); continue; }
        Ray ray(p+center,out);
        ray.trace();
        if(!ray.cell) return;
        Cell c=cells[ray.cell];
        photons[ray.cell].rgb[channel]+=energy/std::max(.025f,c.area);
        if(c.material==Paving || c.material==Water) {
            V hit=ray.p+out*ray.t;
            float x=(hit.x+9)*resolution/18, y=(hit.z+16)*resolution/32;
            for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++) {
                int u=int(x)+i,v=int(y)+j;
                if(u<0 || u>=resolution || v<0 || v>=resolution) continue;
                float dx=u+.5f-x,dy=v+.5f-y;
                float weight=std::max(0.f,1-dx*dx*.16f-dy*dy*.25f);
                floorFlux[u+resolution*v].rgb[channel]+=energy*weight*(resolution*resolution/(18*32*7.85f));
            }
        }
        return;
    }
}
}
extern "C" const Flux* focus(float x,float y,float z,float dispersion) {
    std::fill_n(photons,cellCount,Flux{});
    std::fill_n(floorFlux,resolution*resolution,Flux{});
    V sun{x,y,z}, u=sun.cross(Y).unit(),v=sun.cross(u);
    constexpr float step=.065f;
    for(int i=-22;i<=22;i++) for(int j=-34;j<=34;j++) {
        V q=u*(i*step)+v*(j*step);
        V normal{};
        float enter=10,leave=-10;
        for(auto f : facets) {
            float s=sun.dot(f.n);
            float h=f.h-q.dot(f.n);
            if(s>.000001f && h/s<enter) { enter=h/s; normal=f.n; }
            else if(s<-.000001f) leave=std::max(leave,h/s);
            else if(fabsf(s)<=.000001f && h<0) leave=20;
        }
        if(leave>=enter) continue;
        V p=q+sun*enter;
        Ray shadow(p+V{0,2.96f,0},sun);
        shadow.trace();
        if(shadow.cell && cells[shadow.cell].material!=Window) continue;
        for(int k=0;k<3;k++) {
            float eta=1.48f+(k-1)*.052f*dispersion;
            deposit(p,bend(sun*(-1),normal,1/eta),eta,k,step*step*.88f);
        }
    }
    for(int i=0;i<resolution*resolution;i++) for(int k=0;k<3;k++)
        floorImage[i][k]=uint8_t(std::min(255.f,sqrtf(floorFlux[i].rgb[k])*90));
    return photons;
}
extern "C" const uint8_t* floor_image() { return floorImage[0]; }
#endif
