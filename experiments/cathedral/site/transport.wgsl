// Each receiver owns 64 cosine-weighted first hits, two per uint.
// Zero terminates a path. Gather from a complete previous iteration only.
struct Cell {
  p: vec3f, id: f32,
  n: vec3f, shade: f32,
  pixel: vec2i, area: f32, chart: f32,
}
struct Source { outgoing: vec3f, pad: f32, reflectance: vec3f, pad2: f32, indirect: vec4f }
@group(0) @binding(16) var<storage,read> cells: array<Cell>;
@group(0) @binding(17) var<storage,read> links: array<u32>;
@group(0) @binding(18) var<storage,read_write> source: array<Source>;
@group(0) @binding(19) var<storage,read> previous: array<vec4f>;
@group(0) @binding(20) var<storage,read_write> next: array<vec4f>;
@group(0) @binding(21) var atlas: texture_storage_2d<rgba16float, write>;
@group(0) @binding(22) var<storage,read> photons: array<vec4f>;

@compute @workgroup_size(64)
fn illuminate(@builtin(global_invocation_id) gid: vec3u) {
  let i=gid.x;
  if (i>=arrayLength(&cells)) { return; }
  let c=cells[i];
  let id=u32(c.id);
  var rho=diffuse(id,c.p)*c.shade*.96;
  let glow=emission(id,c.p,.02);
  if (glow.x>=0 || id==2 || i==0) { rho=vec3f(0); }
  let incoming=sunlight(c.p,c.n)+sunColor*2.6*photons[i].rgb;
  let outgoing=max(vec3f(0),glow)+incoming*rho;
  source[i]=Source(outgoing,0,rho,0,vec4f(0));
  next[i]=vec4f(outgoing,1);
}

@compute @workgroup_size(64)
fn propagate(@builtin(global_invocation_id) gid: vec3u) {
  let i=gid.x;
  if (i>=arrayLength(&cells)) { return; }
  var sum=vec3f(0);
  for(var j=links[i];j<links[i+1];j++) {
    let pair=links[j];
    sum+=previous[pair & 65535].rgb+previous[pair >> 16].rgb;
  }
  let indirect=select(sum/64,vec3f(0),cam.mode==1);
  let s=source[i];
  next[i]=vec4f(s.outgoing+s.reflectance*indirect,1);
  source[i].indirect=vec4f(indirect,1);
}

// Separable tent weights, confined to one side of one chart. Filter only
// the display estimate. No smoothed energy re-enters the transfer graph.
@compute @workgroup_size(64)
fn resolveLight(@builtin(global_invocation_id) gid: vec3u) {
  let i=gid.x;
  if(i==0 || i>=arrayLength(&cells)) { return; }
  let c=cells[i];
  let rect=vec4i(charts[u32(c.chart)]);
  let local=(c.pixel-rect.xy)%rect.zw;
  var total=vec4f(0);
  for(var y=max(-1,-local.y); y<=min(1,rect.w-1-local.y); y++) {
    for(var x=max(-1,-local.x); x<=min(1,rect.z-1-local.x); x++) {
      let j=u32(i32(i)+y*rect.z+x);
      total+=source[j].indirect*f32((2-abs(x))*(2-abs(y)));
    }
  }
  var light=total.rgb/total.w;
  if(c.id!=3 && c.id!=9 && cam.mode!=2) { light+=sunColor*2.6*photons[i].rgb; }
  textureStore(atlas,c.pixel,vec4f(light,1));
}

// Restrict read/write views to distinct mip levels of the HDR cube.
@group(0) @binding(23) var level: texture_2d_array<f32>;
@group(0) @binding(24) var mip: texture_storage_2d_array<rgba16float,write>;
@compute @workgroup_size(8,8)
fn reduce(@builtin(global_invocation_id) gid: vec3u) {
  if(any(gid.xy>=textureDimensions(mip))) { return; }
  let p=vec2i(gid.xy)*2;
  let f=i32(gid.z);
  textureStore(mip,vec2i(gid.xy),f,.25*(textureLoad(level,p,f,0)
    +textureLoad(level,p+vec2i(1,0),f,0)+textureLoad(level,p+vec2i(0,1),f,0)
    +textureLoad(level,p+1,f,0)));
}
