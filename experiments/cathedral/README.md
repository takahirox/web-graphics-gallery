# The Light Cathedral

An original vaulted hall for walking around a suspended prism. The pool links
two rose windows. Twelve fluted piers separate the nave from the side aisles.
See the [inspection, research and benchmarks](../../docs/cathedral/README.md)
and the [build and controls](../../README.md#build-and-run).

## Visibility and diffuse transport

```text
C++ mesh → triangles → BVH → cosine rays → sparse visibility graph (build)
   ↓                    ↓                          ↓
raster shadow map   prism photons → direct sources → WGSL gather ↔ HDR fields
                                                    ↓
                              two-sided surface atlas → local cube + mips
                                                    ↓          ↓
                                     planar reflection → primary view → film
```

[The build](../../scripts/build.sh) compiles two standalone WASM reactors
with the pinned Emscripten compiler. Both run [the same generator](scene.cpp).
Only the build version traces the diffuse visibility rays. Node
[compacts the hits](../../scripts/bake.js) into a static file. Its name hashes
the vertex and sample bytes. Rebuild both assets together after any scene
change. The visitor independently constructs 25,231 triangles and their
surface samples in WASM, then loads the matching graph. No baked colors,
camera data, server rendering or native ray tracing are needed.

Each 32-byte vertex contains position, material, normal and tint. The ranges
end at `opaque()`, `room()` and `glass()`, followed by six water vertices.
Paired triangles share a chart. The crystal has independent clipped triangles
and 24 plane equations. Radial normals smooth the turned courses. Separate
faces preserve cut edges, stepped shoulders and the beveled arch profiles.

[Surface sampling and traversal](transport.h) use a median-split triangle BVH
with six primitives or fewer per leaf. The floor, water, vault and walls get
about 1.45 samples per world unit along each edge. Narrow elements get at
least one. Triangle barycentrics map a hit to the corresponding side of its
chart. The two sides have separate rectangular allocations in one 512²
atlas. Clamping bilinear taps to the outer texel centers acts as replicated
padding. A 3 × 3 tent filter respects chart and side boundaries. Positions
and normals come from the actual facets, including the skew arch stones.
There is no cross-wall interpolation. Independent edge samples can still
leave small brightness steps where separate stones meet.

For each diffuse receiver, a rotated spiral samples 64 cosine-weighted
hemisphere directions. The first hit becomes a 16-bit surface index.
The first N+1 words of the graph are row offsets. Following words pack
two hits each. Index zero absorbs a missing partner. Escapes contribute
zero and still count toward the denominator. The glass is transparent
to these rays. The direct sun uses a separate depth map including the prism.

[Compute passes](site/transport.wgsl) use 64 threads per workgroup. All
radiance is linear RGB. D is emitted radiance plus the diffuse reflection
of direct sun and focused light. R is diffuse reflectance including a
dielectric loss, zero on brass and emitters. F averages visible neighbors
over the 64 directions, already incorporating the Lambert cosine and π.
The two f32 buffers implement Jacobi iteration.

```text
L[0] = D
H[k] = F L[k-1]
L[k] = D + R H[k]
```

For example, the second gather adds F R F D. The raster materials receive
H, never L. This keeps direct light and emission out of the extra diffuse
term. Stained glass is an area emitter, so its first gather includes direct
window illumination. The test box has only a directional source, isolating
reflected diffuse light. There is no additional ambient gradient or AO.
The transport uses representative albedos at cell centers. Fine grout,
inlays and mineral variations are resolved at raster frequency.

[Scheduling](site/lighting.js) runs one whole iteration per active frame,
starting with the same frame as a lighting change. All surfaces update
together so off-screen emitters and reflectors participate immediately.
Sun, dispersion and diagnostic changes replace the initial field before
gathering. Higher budgets can continue a valid solution. A reduced budget
restarts if already exceeded. Materials and emission are static shader inputs,
recreated with the renderer. Walking and resizing keep the graph and field.
The cube refreshes on invalidation and at the final bounce. No GI dispatches
or cube draws recur during a settled walk.

## Optics and materials

- [The renderer](site/renderer.js) draws opaque directional depth at 1536².
  Four hardware-filtered comparisons soften the shadow edge. The finish pass
  integrates twelve jittered shaft samples up to the reconstructed scene depth.
  The fixed filter radius approximates a small angular source.
- [The material shader](site/hall.wgsl) uses GGX, height-correlated Smith
  visibility, Schlick Fresnel and Lambert diffuse weighted by the remaining
  energy. Procedural colors are linear. Brass has colored F0 and no diffuse
  lobe. Stone, polished paving and vaults have distinct albedos and roughness.
  The [periodic mineral map](site/mineral.js) stores grain, two height slopes
  and roughness in ten mip levels. Slopes follow the surface projection and
  are projected into the tangent plane. The existing filmic curve and display
  gamma are applied only after HDR averaging.
- Six 256² HDR faces at the crystal capture the room with GI and a simplified
  pool. Box projection corrects parallax. Six reductions give rough metals
  and polished stone a filtered reflection. This box filter approximates
  roughness convolution. The capture skips its own specular environment to
  prevent feedback. Local occlusion and parallax near pillars remain approximate.
- Eye rays enter glass at 1.48 and 1.48 ± 0.052 times dispersion, intersect
  the nearest outward facet and allow two internal reflections. A zero split
  shares the trace. In the opposite direction, WASM launches a 45 × 69 grid
  normal to the sun, rejects occluded paths, refracts the surviving rays by
  channel and traces to the first receiver. A fixed transmission factor of
  0.88 and finite splat kernels approximate flux. Focused light enters the
  GI source once. Direct shading uses the receiving chart or a finer 256²
  square-root-encoded footprint on paving and water. The RGB approximation
  can show discrete bands and coarse patches. It omits wave optics, spectral
  absorption, water focusing and further specular paths.
- The planar mirror uses half dimensions with a conservative scissor around
  the pool. The main camera samples this view with a rippled normal and
  refracts toward a tiled bed 0.42 units below the water. Ripples can stretch
  edge pixels. The mirror still includes surfaces outside the primary view.

## Moving-camera reconstruction

The scene is static. At a fixed internal size the renderer retains two
depth views and two linear HDR films. They swap on **every** draw, even
when the stationary sample count stays at one. A snapshot of the previous
camera includes a copy of the eye because walking mutates that array.
The 16-position base-2/3 Halton sequence spans 0.7 pixel during motion.
Its reduced extent limits jitter at newly exposed surfaces.

The film shader uses the current jittered depth to estimate a world point
on the unjittered pixel-center ray. Projecting it into the previous
camera gives a coordinate on the resolved pixel grid. Each bilinear tap
must be in bounds, near the expected linear depth and consistent with
the material and geometric normal. The HDR alpha stores an exact integer
with three material bits and three, two and three bits for the normal
components. The filter tolerates small changes across a curved face.
Thin, nearly coplanar surfaces of the same class can still match.

A five-pixel cross recenters current shading and bounds previous color.
The bound allows small changes in shaft lighting and limits contributions
from exceptionally bright neighbors. Motion in pixels and valid coverage
reduce trust. Brass and paving retain at most 38% history, other opaque
surfaces at most 68%. The prism and water carry tag zero and never reuse
primary-hit history. Their optical rays use the local surface derivatives
to estimate the center hit. Coverage still jitters at their silhouettes.
The stationary optics use the original subpixel rays. Floor caustics stay
in world space and are refreshed with the lighting solution.

[Material filtering](site/hall.wgsl) adds bounded normal variance to
squared GGX alpha. The dominant screen derivative of the geometric normal
sets the direction of two reflection samples on curved glossy surfaces
during motion. The center correction avoids sending a narrow reflection
back and forth with jitter. Roughness and curvature set the cube mip for bilinear
lookup. At rest, the 16 samples already integrate over the pixel,
so a narrower footprint and one cube lookup suffice. Box integration
gives thin inlays, mortar and bevels fractional coverage while the mineral
mips filter slopes and roughness.

A translation over 0.5 units or an angular step over 0.22 radians cuts
history. Reset, visibility return, resize, changes of internal resolution
or preset, photo transitions and lighting updates also discard it.
Pointer updates can arrive less often than draws. After a small camera
step, the next two unchanged draws keep reprojection and the moving
reflection filter active. They hold the Halton phase and reduce the
jitter offset to half, then zero. The renderer saves that centered
display in a GPU texture. A third unchanged draw starts a separate
16-sample linear exposure. The film pass fades from the saved display
to the tone-mapped exposure with a smoothstep over the sample count.
This limits the influence of early bright samples. The fade never
enters HDR history and ends at sample 16. Moving again or resetting
history cancels it immediately, including on entry to photo mode.
The [motion study](../../docs/cathedral/motion.md)
covers costs, validation and residual aliasing.

## Walking and diagnostics

[Walking](site/walk.js) fixes the eye 1.71 above paving, limits movement
steps to 0.08 units, and slides along the pool, columns and boundaries.
[Quality](site/quality.js) caps the base at 2.1 MP or 0.96 MP on narrow or
coarse-pointer devices. Low, Standard and High use 40%, 70% and 100% of
base dimensions. Auto adjusts from 65% within 28–100% using groups of twelve
active intervals. Low and mobile Auto gather twice, other modes four times.

Use `?gi=off` for direct lighting and optics, `?gi=indirect` for diffuse
transport alone, or `?bounces=1` through `?bounces=8` for a fixed budget.
The pulse button shows the iteration, history, capture count, optional GPU
timings and pose. Completion means the selected finite budget has been
reached. History counts stationary samples. The reprojection line counts
camera steps and holds its value during short pauses. After 16 stationary
samples the renderer sleeps. Photo freezes motion and exports
16 samples at 1.5 times base dimensions with a 4096-pixel edge limit.
