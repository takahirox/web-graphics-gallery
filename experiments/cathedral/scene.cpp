// The same triangles feed the visitor, mirror, light and six probe cameras.
#include <initializer_list>
#include <cmath>

namespace {
constexpr float pi = 3.14159265f;
struct V {
    float x, y, z;
    V operator+(V b) const { return {x+b.x, y+b.y, z+b.z}; }
    V operator-(V b) const { return {x-b.x, y-b.y, z-b.z}; }
    V operator*(float s) const { return {x*s, y*s, z*s}; }
    float dot(V b) const { return x*b.x + y*b.y + z*b.z; }
    V cross(V b) const { return {y*b.z-z*b.y, z*b.x-x*b.z, x*b.y-y*b.x}; }
    V unit() const { return *this * (1.f / sqrtf(dot(*this))); }
};
constexpr V X{1,0,0}, Y{0,1,0}, Z{0,0,1};
enum Material { Stone, Dark, Gold, Paving, Vault, Apse, Window, Glow, Glass, Water };
struct Vertex { V p; float material; V n; float shade; };
static_assert(sizeof(Vertex) == 32);
Vertex mesh[180000];
int count, opaqueEnd, roomEnd, glassEnd;
struct Plane { V n; float h; };
Plane facets[24];

void triangle(Material m, V a, V b, V c, V n, float shade=1) {
    if (count+3 > int(sizeof mesh / sizeof *mesh)) __builtin_trap();
    mesh[count++] = {a,float(m),n,shade};
    mesh[count++] = {b,float(m),n,shade};
    mesh[count++] = {c,float(m),n,shade};
}
[[gnu::noinline]] void quad(Material m, V a, V b, V c, V d, float shade=1) {
    V n = (b-a).cross(c-a).unit();
    triangle(m,a,b,c,n,shade);
    triangle(m,a,c,d,n,shade);
}
void panel(Material m, V p, V a, V b) {
    quad(m,p-a-b,p+a-b,p+a+b,p-a+b);
}
void block(Material m, V p, V a, V b, V c) {
    for (float s : {-1.f,1.f}) {
        panel(m,p+a*s,b,c);
        panel(m,p+b*s,c,a);
        panel(m,p+c*s,a,b);
    }
}

// Profile of revolution with chamfered shoulders, reused for the font and piers.
void course(Material m, V p, float y, float top, float r, float end, int sides=16) {
    V u = X;
    for (int i=1; i<=sides; ++i) {
        float t = i*2*pi/sides;
        V v{cosf(t),0,sinf(t)};
        quad(m,p+Y*y+u*r,p+Y*y+v*r,p+Y*top+v*end,p+Y*top+u*end);
        // Continuous radial normals within a turned course, hard at shoulders.
        V slope=Y*(r-end);
        V left=(u*(top-y)+slope).unit(), right=(v*(top-y)+slope).unit();
        for(int k : {0,3,5}) mesh[count-6+k].n=left*(-1);
        for(int k : {1,2,4}) mesh[count-6+k].n=right*(-1);
        u = v;
    }
}
void pier(V p) {
    course(Dark,p,0,.34f,.84f,.84f);
    course(Gold,p,.34f,.4f,.85f,.85f);
    course(Stone,p,.4f,.65f,.85f,.61f);
    course(Dark,p,.65f,.76f,.61f,.61f);
    course(Dark,p,.76f,.76f,.61f,.45f);
    course(Stone,p,.76f,.88f,.61f,.54f);
    course(Stone,p,.88f,5.48f,.54f,.47f,24);
    course(Stone,p,5.48f,5.56f,.47f,.59f);
    course(Dark,p,5.56f,5.65f,.59f,.63f);
    for (int i=0; i<8; ++i) {
        V q = p+V{cosf(i*pi/4),0,sinf(i*pi/4)}*.48f;
        course(i%2 ? Stone : Gold,q,.76f,5.65f,.105f,.08f,8);
        course(Stone,q,5.81f,6.12f,.14f,.26f,8);
    }
    course(Dark,p,5.65f,5.65f,.63f,.44f);
    course(Gold,p,5.65f,5.8f,.63f,.63f);
    course(Stone,p,5.8f,6.12f,.63f,.87f);
    course(Stone,p,6.12f,6.18f,.87f,.95f);
    course(Gold,p,6.18f,6.25f,.95f,.88f);
    block(Dark,p+Y*6.24f,X*.83f,Y*.1f,Z*.83f);
    block(Gold,p+Y*6.36f,X*.85f,Y*.025f,Z*.85f);
}

// Extrude an elliptical arch in either the transverse or longitudinal plane.
void arch(Material m,V p,V axis,float r,float h,float thick,float depth,int steps=20) {
    V side = axis.cross(Y)*depth;
    for (int i=0; i<steps; ++i) {
        float a=i*pi/steps, b=(i+1)*pi/steps;
        auto point = [&](float t,float k) {
            return p + axis*((r+k)*cosf(t)) + Y*((h+k)*sinf(t));
        };
        V l=point(a,0), u=point(b,0), v=point(b,thick), w=point(a,thick);
        quad(m,l-side,l+side,u+side,u-side,.91f);
        float tint=1-.035f*((i*7)%4);
        if(m==Stone && steps>=32) {
            // A cut arris on both edges of the intrados.
            V li=point(a,.085f),ui=point(b,.085f);
            for(float sign : {-1.f,1.f}) {
                V f=side*sign;
                quad(m,l+f,u+f,ui+f*1.22f,li+f*1.22f,tint);
                quad(m,li+f*1.22f,ui+f*1.22f,v+f,w+f,tint);
            }
        } else {
            quad(m,l-side,u-side,v-side,w-side,tint);
            quad(m,l+side,u+side,v+side,w+side,tint);
        }
        quad(m,w-side,w+side,v+side,v-side);
    }
}
void hall() {
    // A coffered barrel vault with transverse ribs and a gilt ridge.
    for (int i=0; i<32; ++i) {
        auto edge=[](float a) { return V{5.85f*cosf(a),6.35f+6.25f*sinf(a),0}; };
        V a=edge(i*pi/32), b=edge((i+1)*pi/32);
        quad(Vault,a-Z*16,b-Z*16,b+Z*16,a+Z*16);
    }
    block(Gold,{0,12.38f,0},X*.09f,Y*.08f,Z*16);
    for (float z=-12.5f; z<=12.5f; z+=5) {
        arch(Stone,{0,6.35f,z},X,5.1f,5.52f,.83f,.29f,32);
        arch(Gold,{0,6.35f,z},X,5.03f,5.45f,.08f,.075f,32);
        for(float sign : {-1.f,1.f})
            arch(Dark,{0,6.35f,z+sign*.36f},X,5.48f,5.84f,.18f,.065f,24);
        for (float s : {-1.f,1.f}) pier({5.55f*s,0,z});
    }
    for (float s : {-1.f,1.f}) {
        float x=s*9;
        panel(Paving,{s*6.25f,.14f,0},X*2.75f,Z*16);
        panel(Paving,{0,.14f,s*11.25f},X*3.5f,Z*4.75f);
        block(Gold,{s*3.5f,.065f,0},X*.045f,Y*.095f,Z*6.54f);
        block(Gold,{0,.065f,s*6.5f},X*3.46f,Y*.095f,Z*.045f);
        panel(Dark,{x,.59f,0},Y*.6f,Z*16);
        block(Gold,{x-s*.11f,1.2f,0},X*.14f,Y*.045f,Z*16);
        panel(Stone,{x,10,0},Y*.95f,Z*16);
        panel(Vault,{s*7.35f,9.35f,0},X*1.72f,Z*16);
        panel(Stone,{s*5.55f,9.8f,0},Y*1.42f,Z*16);
        for (float a : {-1.f,1.f})
            block(Stone,{s*5.55f,4.8f,a*15.8f},X*.46f,Y*4.8f,Z*.24f);
        for (float z=-15; z<=15; z+=5) {
            arch(Stone,{s*5.55f,6.35f,z},Z,2.08f,2.22f,.44f,.39f,16);
            arch(Gold,{s*5.55f,6.35f,z},Z,2.02f,2.16f,.07f,.09f,16);
            for(float side : {-1.f,1.f})
                block(Stone,{x,5,z+side*1.99f},X*.23f,Y*4.9f,Z*.51f);
            block(Dark,{x,5.1f,z},X*.12f,Y*4,Z*.05f);
            block(Gold,{x,6.3f,z},X*.1f,Y*.05f,Z*1.5f);
            arch(Stone,{x,6.3f,z},Z,1.38f,2.05f,.24f,.24f,14);
        }
        for(float z=-12.5f; z<=12.5f; z+=5)
            arch(Stone,{s*7.29f,7.31f,z},X,1.57f,1.75f,.3f,.16f,12);
        block(Dark,{s*8.87f,8.97f,0},X*.19f,Y*.14f,Z*16);
        // End walls, deep archivolts and stepped reveals.
        // Turn the arch profile over for the lower half of the rose reveal.
        for(int k=0;k<64;++k) {
            auto ring=[&](int j,float r,float inset) {
                float t=2*pi*j/64;
                return V{r*cosf(t),4.9f+r*sinf(t),s*(16-inset)};
            };
            quad(Stone,ring(k,4,.04f),ring(k+1,4,.04f),ring(k+1,4.22f,.27f),ring(k,4.22f,.27f));
            quad(Gold,ring(k,4.22f,.27f),ring(k+1,4.22f,.27f),ring(k+1,4.3f,.2f),ring(k,4.3f,.2f));
            quad(Stone,ring(k,4.3f,.2f),ring(k+1,4.3f,.2f),ring(k+1,4.42f,0),ring(k,4.42f,0));
        }
        panel(Apse,{0,6.5f,s*16},X*9,Y*6.5f);
        arch(Stone,{0,5,s*15.78f},X,4.53f,5.4f,.46f,.23f,32);
        arch(Gold,{0,5,s*15.74f},X,4.45f,5.32f,.08f,.26f,32);
        for (float a : {-1.f,1.f}) {
            block(Stone,{a*4.76f,2.5f,s*15.78f},X*.23f,Y*2.5f,Z*.23f);
            block(Gold,{a*4.49f,2.5f,s*15.74f},X*.04f,Y*2.5f,Z*.26f);
        }
    }
    course(Dark,{},0,.21f,2.5f,2.5f,64);
    course(Gold,{},.21f,.27f,2.5f,2.5f,64);
    course(Dark,{},.27f,.47f,2.5f,2.12f,64);
    course(Gold,{},.47f,.47f,2.12f,2.02f,64);
    course(Dark,{},.47f,.47f,2.02f,.9f,64);
    opaqueEnd=count;
    for(float s : {-1.f,1.f}) panel(Window,{s*9.01f,5.1f,0},Y*4,Z*16.01f);
    for(int i=0; i<48; i+=2) {
        auto rim=[](float a){ return V{.9f*cosf(a),.47f,.9f*sinf(a)}; };
        quad(Glow,Y*.47f,rim(i*pi/24),rim((i+1)*pi/24),rim((i+2)*pi/24));
    }
    roomEnd=count;
}

// Clip a square in each face plane against every other half space. The raster
// entry points and analytic internal rays therefore use identical facets.
void gem() {
    for(int i=0;i<24;++i) {
        float t=i*pi/4+(i<8 ? .20f : .59f);
        V n{cosf(t),i<8 ? .58f : i<16 ? -.65f : 0.f,sinf(t)};
        facets[i]={n.unit(),(i<16 ? 1.30f : 1.16f)/sqrtf(n.dot(n))};
    }
    for(auto face : facets) {
        V p=face.n*face.h, u=face.n.cross(Y).unit()*4, v=face.n.cross(u);
        V polygon[32]={p-u-v,p+u-v,p+u+v,p-u+v};
        int n=4;
        for(auto clip : facets) {
            if(clip.n.dot(face.n)>.99999f) continue;
            V result[32];
            int k=0;
            for(int i=0;i<n;++i) {
                V a=polygon[i], b=polygon[(i+1)%n];
                float da=clip.n.dot(a)-clip.h, db=clip.n.dot(b)-clip.h;
                if(da<=0) result[k++]=a;
                if((da<=0)!=(db<=0)) result[k++]=a+(b-a)*(da/(da-db));
            }
            n=k;
            for(int i=0;i<n;++i) polygon[i]=result[i];
        }
        V center{0,2.96f,0};
        for(int i=2;i<n;++i)
            triangle(Glass,center+polygon[0],center+polygon[i-1],center+polygon[i],face.n);
    }
    glassEnd=count;
}
}
#include "transport.h"
extern "C" int build() {
    count=0;
    hall();
    gem();
    panel(Water,{},X*3.5f,Z*6.5f);
    prepare(roomEnd+6,false);
    return count;
}
// Open-front test box. Only the left chamber has a clerestory.
// Split the receivers at the partition to keep their charts independent.
extern "C" int box() {
    count=0;
    for(float x : {-1.5f,1.5f}) {
        panel(Stone,{x,0,0},X*1.5f,Z*3);
        panel(Stone,{x,2,-3},X*1.5f,Y*2);
        panel(Stone,{x,4,0},X*1.5f,Z*3);
    }
    panel(Dark,{0,2,0},Y*2,Z*3);
    panel(Stone,{-3,.5f,0},Y*.5f,Z*3);
    panel(Paving,{3,2,0},Y*2,Z*3);
    glassEnd=roomEnd=opaqueEnd=count;
    prepare(count,true);
    return count;
}
extern "C" const Vertex* vertices() { return mesh; }
extern "C" const Plane* planes() { return facets; }
extern "C" int opaque() { return opaqueEnd; }
extern "C" int room() { return roomEnd; }
extern "C" int glass() { return glassEnd; }
