# The Light Cathedral

A study of a faceted glass double pyramid over a dark stone plinth. Repeating
gables frame the prism, and a luminous ring in the far wall makes the change
of viewpoint and the distortion through the facets easier to see.

## Scene data

[scene.cpp](scene.cpp) is compiled to a standalone WebAssembly reactor.
The browser calls `_initialize()`, then `build()` once. The latter generates 126
shapes, computes world bounds and recursively splits at the median along the
longest axis. The fixed arrays hold at most 256 shapes and 511 nodes. The small
startup sort uses insertion sort, with no per-frame rebuild or network service.

`nodes()` returns a byte offset into exported memory. [renderer.js](site/renderer.js)
views the resulting 251 rows directly as floats and uploads a three-column
RGBA32F texture once. Each row stores the following data.

| Texel | RGB or XY | A or ZW |
| --- | --- | --- |
| 0 | lower world bounds | row after the subtree |
| 1 | upper world bounds | material ID, zero for a branch |
| 2 | local half width and height | cosine and sine of the Z rotation |

The preorder layout lets GLSL skip a missed subtree with one index change.
A ray visits at most 511 rows. Box slabs reject bounds, then leaves refine
rotated boxes in local space or solve a capped cylinder quadratic. Shadow
queries exit at the first occluder. The pool plane and the moving view of the
24-plane convex crystal use separate analytic tests.

## Rays and light

[trace.frag](site/trace.frag) generates a perspective ray per sample. The
primary and mirrored views query the same scene. A directional sun casts
hard shadows. The pool uses a procedural ripple normal, a Fresnel-weighted
reflection ray, and refraction to a tiled shallow bed. Glass rays enter and
exit through clipped facets with three refractive indices. Dispersion varies
their separation. Each channel can reflect internally twice before a final
exit attempt. An escaping ray samples the architecture or simplified water.
The outer surface also queries a reflection ray.

This is a bounded real-time model. Secondary shading omits further shadow
queries and recursive glass or water bounces. Ambient color and pool bounce
are analytic fills. A curved spectrum projected along the sun direction and
procedural bright folds suggest focused light. They do not conserve energy
or solve photon transport. The halo is an emissive wall pattern. Sixteen
jittered samples estimate haze in shafts through idealized window openings.
The shafts ignore intervening objects. The water is still, and grain or
aliasing may remain in motion and at low resolution.

## Sampling and cost

The canvas fills the viewport in CSS. Internal dimensions cap device pixel
ratio at 1.5 on narrow or coarse-pointer devices and 2 elsewhere, with base
budgets of 0.96 and 2.1 megapixels respectively. Low, Standard and High use
40%, 70% and 100% of each base dimension. Auto starts at 65%. Every twelve
animation intervals, a median above 42 ms reduces scale by 22%, and a median
below 24 ms adds eight percentage points, bounded to 28–100%. Diagnostics
show the actual drawing buffer, its width relative to CSS width times device
pixel ratio, and recent animation frame intervals. These include CPU and
presentation delays and are not GPU timer queries.

Halton jitter and two alternating history textures filter stable frames.
History weight caps at 32 samples and restarts on camera, lighting or size
changes. Compressed radiance fits RGBA8 where renderable half floats are
unavailable. [film.frag](site/film.frag) decodes the filtered image, adds
limited highlight bloom and vignetting, and applies a filmic curve and gamma.
Photo mode freezes controls, uses 1.5 times the base dimensions and exports
the canvas without overlays. The long edge is limited to 4096 pixels.
High quality and PNG capture can be slow on software or mobile GPUs.
