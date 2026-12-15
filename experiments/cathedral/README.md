# The Light Cathedral

An original vaulted hall for walking around a suspended prism. The axis of the
pool links two rose windows. Twelve fluted piers separate the nave from side
aisles, with cross passages at either end of the water. See the
[walkthrough and performance report](../../docs/cathedral/README.md).

## Scene and visibility

The pinned Emscripten build compiles [scene.cpp](scene.cpp) into a standalone
reactor. After initialization, `build()` constructs 15,927 triangles, including
elliptical arch extrusions, stepped column profiles and the faceted double
pyramid. Each glass face starts as a square in its plane. Clipping against the
other 23 half spaces guarantees that the raster surface matches the equations
used inside the glass.

[The renderer](site/renderer.js) uploads the WASM arrays once. Each 32-byte
vertex stores position and material ID followed by face normal and tint.
`opaque()`, `room()` and `glass()` are exclusive vertex offsets. The final six
vertices span the water. The 24 normalized plane equations occupy a separate
384-byte uniform buffer. All rendering runs locally in [WGSL](site/hall.wgsl).

1. A directional light camera writes opaque depth at 1536² on sun changes.
   The glazed openings transmit light. A comparison sampler filters shadows.
2. Six 256² HDR views from the prism center capture the building, including
   surfaces behind the visitor. These refresh on light or dispersion changes
   because the projected spectrum affects stone. Camera motion reuses both caches.
3. A reflected camera rasterizes the room and prism across the water plane at
   half width and height. The main camera draws masonry, glass and water into
   HDR color and depth. Each material has a distinct fragment entry point.
4. The finish pass reconstructs each view segment from depth and samples
   shadow visibility at twelve jittered locations. It averages linear HDR
   into alternating half-float textures and writes a filmic, gamma-encoded
   display image in the same pass. All geometry arithmetic uses f32.

## Light and approximations

Glass rays refract at indices 1.48 and 1.48 ± 0.052 times the dispersion
control. Each ray takes the nearest outward plane crossing, with up to two
internal reflections before its last exit attempt. At zero dispersion all
channels share one trace. Escaping and front-reflected rays intersect a room
box and sample the captured scene in the corrected direction. This supplies
off-screen geometry but approximates parallax at nearby columns. The probe
uses a simple water tint and omits recursive effects.

Water uses a rippled normal, Fresnel weighting and a refracted ray to a tiled
bed 0.42 units below the surface. The mirror view is exact for a flat plane
before ripple distortion. Its lower resolution softens details and extreme
ripples can stretch the image at the edges. The bright folds, spectral arc,
contact darkening and warm and cool bounce colors are artistic approximations.
There is no photon simulation. The stone and brass use a roughness-dependent
specular lobe, grazing reflectance and approximate window highlights.
[A seeded mineral map](site/mineral.js) packs grain and two height differences
into ten filtered mip levels. The rose windows emit a procedural radial pattern.

## Navigation and sampling

[Walking](site/walk.js) maintains an eye height of 1.71 above paving. It projects
motion onto the horizontal plane and takes steps of at most 0.08 units.
Separate axis checks allow sliding at the expanded pool rectangle, column
circles and interior bounds. Pitch stops at ±1.5 radians. Yaw is unrestricted.

[Quality](site/quality.js) caps the base budget at 2.1 megapixels or 0.96 on
narrow or coarse-pointer displays. Low, Standard and High use 40%, 70% and
100% of base dimensions. Auto starts at 65% and adjusts between 28% and 100%
using groups of twelve active frame intervals. It stops adjusting late in
convergence. The diagnostics distinguish recent animation intervals, optional
GPU pass measurements and idle state.

The first frame uses the pixel center. Subsequent frames jitter on a base
2/3 Halton sequence. Camera, lighting, size or mode changes restart history.
After 16 samples the app stops requesting frames. Hidden documents suspend
rendering. Photo freezes movement, uses 1.5 times base dimensions with a
4096-pixel edge cap, and exports 16 samples without interface overlays.
Fine lines can shimmer during movement and the first haze sample is noisier
than the settled result.
