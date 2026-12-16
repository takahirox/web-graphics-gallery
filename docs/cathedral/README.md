# The Light Cathedral

See the [moving-camera study for #9](motion.md) for current image history,
specular filtering, interaction tests and timings. The lighting study below
records the earlier renderer.

## Lighting study for #7

[Rendering design](../../experiments/cathedral/README.md) ·
[Previous study](previous.md) · [Issue](https://github.com/takahirox/web-graphics-gallery/issues/7)

| Main at c7f2f35 | Four diffuse gathers |
| --- | --- |
| ![Original entrance](gi/before.jpg) | ![New entrance](../../experiments/cathedral/site/preview.jpg) |

The starting tree matched `c7f2f3567c4bb76a967e148d6fda435e95d60ed2`.
I checked the WASM ranges and the renderer before editing. Chromium consumed
15,927 triangles. Rasterized room views shared a directional shadow map.
A six-face local HDR capture fed the convex glass tracer. A separate camera
rendered the water reflection. The stone fill depended on position, height
and normal. The rose shader returned color directly to the camera. Neither
traced light between diffuse surfaces.

## Reproduction

Use the [pinned setup](../../README.md#build-and-run). Run from the current
checkout root. The archived build uses its own source. The same Playwright
driver serves both under `/web-graphics-gallery/` and intercepts only the
archived renderer and its dependencies for the reference run.

```bash
npm ci
npx playwright install --only-shell chromium
npm run build
npm test
base=$(mktemp -d)
git archive c7f2f3567c4bb76a967e148d6fda435e95d60ed2 | tar -x -C "$base"
(cd "$base" && npm run build)
for width in 480 960; do
  WIDTH=$width BASELINE="$base/dist" PREFIX=archive npm run benchmark -- center
  WIDTH=$width PREFIX=final npm run benchmark -- center
done
npm run benchmark -- center pool aisle
STAGE=unbounded npm run benchmark -- center
STAGE=rebuild npm run benchmark -- center
STILLS=1 BASELINE="$base/dist" PREFIX=archiveViews npm run benchmark -- entrance center aisle detail vault reverse far pool
STILLS=1 PREFIX=views npm run benchmark -- entrance center aisle detail vault reverse far pool focus
STILLS=1 STAGE=nofocus npm run benchmark -- focus
```

The [transport test](../../tests/transport.js) writes linear readback summaries
and diagnostic JPEGs under `evidence/transport/`. The [browser suite](../../tests/browser.js)
records interaction screenshots and results in `evidence/browser/`. The
[benchmark](../../tests/measure.js) saves raw samples, timestamps, convergence,
change sequences and clean JPEGs under `evidence/*measure*/`. STILLS records
draws and accumulated samples for each 960 × 540 capture. It stops when
`draw()` reports eight samples and fails if it cannot reach eight in 11 draws.
The baseline and views with cached lighting took eight draws. The upgraded
entrance and 0° focus views took 11 because the GI updates reset history.
`STAGE=rebuild` runs only the moving timing and RAF tests. It writes
`evidence/measurerebuild480/center.json` for the command above. It skips
convergence, still capture and sun changes because every draw resets the
lighting and image history. It cannot be combined with `STILLS`.
Only the tests request a software adapter with browser flags.

## What the light transports

| View | Direct | One gather | Four gathers | Indirect only |
| --- | --- | --- | --- | --- |
| Partition | [Direct](gi/box-direct.jpg) | [One](gi/box-one.jpg) | [Four](gi/box-multi.jpg) | [Indirect](gi/box-indirect.jpg) |
| Entrance | [Direct](gi/hall-direct.jpg) | [One](gi/hall-one.jpg) | [Four](gi/hall-multi.jpg) | [Indirect](gi/hall-indirect.jpg) |
| Aisle | [Direct](gi/hall-aisle-direct.jpg) | [One](gi/hall-aisle-one.jpg) | [Four](gi/hall-aisle-multi.jpg) | [Indirect](gi/hall-aisle-indirect.jpg) |

The same WASM sampler, graph builder, WGSL iterations, atlas and film curve
run in both rooms. The fixture has 18 triangles, a red partition, a green
outer wall and a lateral opening high on the left. Sunlight reaches the
partition and floor. The rear wall is parallel to the sun. A full-height
divider separates the right chamber. No window emission or environment
light is used in this fixture.

Mean linear outgoing RGB on the left rear wall was **(0, 0, 0)** under
direct light, **(0.22775, 0.05552, 0.03227)** after one gather and
**(0.37152, 0.07177, 0.04098)** after four. The corresponding right wall
stayed at **(0, 0, 0)**. These measurements use the central wall area
specified in the test. A thin direct shadow-filter fringe can appear along
the outer silhouette. It does not light the shielded receiver.

The test reconstructs every first-iteration channel independently from the
direct buffer, graph and reflectances with 0.00001 absolute tolerance.
This checks the source term, missing rays and bounce ordering. The second
through fourth gathers add 0.14377 red on the unlit receiver. In the cathedral,
mean outgoing red over the negative-x samples progresses from 0.09420 to
0.12608 to 0.13643. This broader statistic includes both sides and emitters.
The indirect view suppresses directly visible emitters, glass, specular light
and haze. Switching to it preserves the four-gather solution exactly.

Twelve turns through disocclusions preserved every radiance value and the
capture count. Returning to the first view reproduced the initial frame
exactly after discarding history. Sun changes to 0°, −36° and back to 15°
reset the iteration, changed the solution and recovered the original field.
Changing dispersion at 0° changed the readback. Tests reject negative,
non-finite and excessive radiance, overlapping texels and invalid links.

## Architectural review

Matched views use 960 × 540, the same camera and film exposure, 15° sun,
dispersion 1 and eight accumulated image samples. The six existing #5 JPEGs
below matched regenerated baseline captures byte for byte. For the new
`far` pair, I verified the walk from the entrance along the aisle at x = 7
to z = −14, then across to (2.5, 1.85, −14) in both revisions. The camera
looks back toward the entrance along positive z.

| Baseline | Current | Inspection |
| --- | --- | --- |
| [Center](center.jpg) | [Center](gi/center.jpg) | The rose stays behind the crystal. Curved brass highlights and shadowed ribs frame the brighter sunlit bays. |
| [Aisle](aisle.jpg) | [Aisle](gi/aisle.jpg) | Window colors appear in polished paving. The alternating light levels continue past the pier bases. |
| [Column](detail.jpg) | [Column](gi/detail.jpg) | Rounded shafts, narrow flutes, layered capitals and stone joints remain distinct. Deep recesses are dark and small metal highlights can shimmer in motion. |
| [Vault](vault.jpg) | [Vault](gi/vault.jpg) | The darker ceiling shows paired ribs, cut edges and reflected gold along the ridge. Independent charts can leave small tonal changes across the curved shell. |
| [Entrance rose](reverse.jpg) | [Entrance rose](gi/reverse.jpg) | The segmented reveal gives the rose a visible depth and casts a rim shadow. The radial lead pattern remains procedural. |
| [Far end](far.jpg) | [Far end](gi/far.jpg) | The crystal overlaps the right side of the entrance rose. Sunlit bays on the right reflect across the paving and pool. Brass highlights trace the darker fluted piers on the left, where the baseline showed broad rainbow bands. |
| [Pool](pool.jpg) | [Pool](gi/pool.jpg) | The pool reflects off-screen windows and crystal above a shadowed tile bed. The former painted folds are gone. |

At 0° compare [focused light disabled](gi/no-focus.jpg) with
[facet paths enabled](gi/focus.jpg). The right pier and floor pick up
separated spectral contributions. A test-only route omits the photon upload
for the control. Both images retain diffuse transport. Unit checks find equal
floor RGB at zero dispersion, separated channels at unit dispersion and an
exact repeat after a sun change. Much less sun reaches the prism at 15°.
The old rainbow crossed surfaces even when blocked. The new three-channel
estimate can form conspicuous individual colored patches, especially on narrow
receivers. See [optical limits](../../experiments/cathedral/README.md#optics-and-materials).

## Performance

Darwin arm64, Node 26.12.1, Emscripten 6.0.13-git, Playwright 1.66.0,
Chromium 160.0.8195.19, WebGPU google/swiftshader. All numbers below are
software rendering on loopback. No physical GPU or phone was measured.

The center path uses x = 0.25 sin(0.3 i), y = 2.65, z = √(11.5² − x²)
looking at (0, 3.16, 0). Sun and dispersion match the captures. After
static convergence, 36 moving draws reset history each frame. Discard six,
then record 30 CPU wall times through queue completion. Percentiles use
nearest rank. GPU columns are median timestamp pairs in ms for the mirror,
main view and finish. Separately, the moving path submits once per animation
callback with no per-frame fence. RAF/s counts 30 intervals after six
warm-ups. It measures submission cadence, which may exceed presentation
throughput. Idle time and Auto scaling are excluded.

| Revision and dimensions | Median ms | p90 | p95 | GPU ms | RAF/s |
| --- | ---: | ---: | ---: | --- | ---: |
| Main 480 × 270 | 9.40 | 10.0 | 10.6 | 1.32 / 5.39 / 2.34 | 60.0 |
| Current 480 × 270 | 14.85 | 15.9 | 15.9 | 2.18 / 9.89 / 2.20 | 60.0 |
| [Main 960 × 540](gi/archive-960.json) | 29.05 | 30.6 | 31.2 | 3.01 / 17.30 / 7.72 | 34.6 |
| [Current 960 × 540](gi/final-960.json) | 45.15 | 49.9 | 58.4 | 4.90 / 31.51 / 7.71 | 22.8 |

At 960 × 540 the cost rose 16.10 ms, mostly in main shading. The earlier
unmodified harness measured 29.6 ms on main. Another paired run under
heavier load measured 45.5 and 68.9 ms respectively. Short software tests
are sensitive to host load. At the same 480 × 270 resolution, an additional
scissor comparison measured 16.95 ms with pool bounds versus 19.50 ms
without, including 2.45 versus 2.75 ms in the mirror itself.

The [forced rebuild run](gi/rebuild-480.json) at 480 × 270 measured
42.15 ms median, 42.7 ms p90 and 43.0 ms p95 over 30 moving center frames
after six warm-ups. The [cached run](gi/cached-480.json) immediately
afterward measured 13.40 ms median on the same path. Forced invalidation
rebuilds the shadow map and reflection cube and restarts GI every frame.
The benchmark checks that each warm-up and timed draw adds one cube
capture and ends at one gather.

| Center at 960 × 540 | Main | Current |
| --- | ---: | ---: |
| Renderer creation including local requests and pipeline setup | 1336 ms | 1475 ms |
| First draw through queue completion | 717 ms | 941 ms |
| Total draw time through 16 stationary samples, including first | 1151 ms | 1773 ms |
| First completed draw after switching to −36° | 62.2 ms | 98.0 ms |

The four updated frames took 98.0, 53.0, 73.3 and 97.3 ms, totaling
321.6 ms through the new field. The GPU compute portions were 2.88, 2.08,
6.55 and 1.97 ms. These exclude the WASM photon pass, uploads, shadow
rendering and cube capture. The first and last draws refresh the cube.
The GI timestamp retained after convergence in the raw log describes the
last batch. Settled camera motion issues zero GI dispatches. It still pays
for the richer geometry, atlas lookup, PCF, material and reflection work.

The original 15,927 triangles occupied about 1.46 MiB in the vertex buffer.
The 25,231 triangles now use 2.31 MiB. At 57,945 sample slots including the
escape sentinel, the 64-hit table would occupy 7,416,960 bytes. Compact rows
use 4,991,480 bytes. The separate 472,204-byte test graph is fetched only
for the box. The graph, charts, cells, source, photon and ping-pong buffers,
HDR atlas and floor map total roughly 15.2 MiB of GPU allocations. The
seven-level cube is about 4 MiB, the directional depth about 9 MiB assuming
four bytes per sample. Screen targets add about 31 bytes per internal pixel.
These estimates exclude browser, driver, canvas, staging and alignment costs.
WASM reserves 32 MiB. The build-only tracer is excluded from the site.

## Browser checks

The suite passed on the built Pages subpath with the real WASM and both
WGSL modules. No unexpected HTTP, console, shader or device errors occurred.
Unsupported WebGPU, rejected device creation, forced loss, corrupt WASM and corrupt transfer data
each showed an error and working return link. The keyboard walk stopped at
z = 6.84, entered the aisle and turned around. Camera, sun and dispersion
changed central image channels by 61.56, 25.19 and 1.12 levels on average
out of 255. Simultaneous touch movement and look changed them by 59.57.
Reset, hidden state, resizing, idle, gallery navigation and 1590 × 1080
PNG export passed. The download test took 2.83 s including automation.

Auto settled at 689 × 468 with four gathers on the 1060 × 720 viewport
and 427 × 924 with two gathers on the 390 × 844 DPR 3 coarse-pointer
viewport. Low used two gathers on both. The mobile run disabled timestamp
queries. These are layout and fallback tests. They do not establish mobile
frame rates. An earlier run under heavier load settled at 537 × 365 on desktop.
The final CI benchmark command measured median active frame times of
15.1, 11.3 and 17.1 ms for center, pool and aisle at 480 × 270.

## Research and design choices

All geometry, shaders, test fixtures and software here were independently
written for this MIT-licensed repository. The captures come from its own
renderer. No source, pretrained models, third-party scenes or textures
were incorporated.

- The [WebGPU Cornell sample](https://webgpu.github.io/webgpu-samples/?sample=cornell)
  and its [radiosity shader](https://github.com/webgpu/webgpu-samples/blob/main/sample/cornell/radiosity.wgsl)
  accumulate photon deposits and convert them to a lightmap. Keep raster
  visibility and reusable HDR lighting. A dedicated layer per stone would
  waste texels on thin trim. Shared charts and deterministic gather avoid
  atomic contention and repeating the same traversal on every edit.
- [Majercik et al., DDGI](https://jcgt.org/published/0008/02/01/) interpolate
  directional probe data with visibility moments. This makes sense for
  changing geometry and moving receivers. Here a regular grid also samples
  empty air and needs relocation around thin walls. Surface ownership handles
  both sides directly. The trade is a static graph and a coarser estimate
  across large patches. [PlayCanvas lightmapping](https://developer.playcanvas.com/user-manual/editor/interface/settings/lightmapping/)
  illustrates filtering and occlusion controls. A stored direct shadow
  alone cannot pass the unlit-receiver test. Adding AO over the visibility
  integral would darken contacts twice.
- The [Poimandres examples](https://pmndrs.github.io/pathtracer/examples/),
  [Classroom](https://pmndrs.github.io/pathtracer/examples/showcase/classroom/)
  and [implementation](https://github.com/pmndrs/pathtracer) separate BVH
  queries from the reconstruction and radiance cache. This room can reuse
  first hits across all lighting conditions. A small binary tree following
  [PBRT's BVH design discussion](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies)
  suffices at build time and for the targeted prism grid. No per-pixel
  traversal queues, neural training or hardware ray-tracing extensions.
- [Filament's shading model](https://google.github.io/filament/main/filament.html)
  and [material conventions](https://google.github.io/filament/main/materials.html)
  informed the roughness mapping, correlated visibility and conductor response.
  [Blender's bevel notes](https://docs.blender.org/manual/en/4.5/render/shader_nodes/input/bevel.html)
  explain why rounded edges catch highlights. Mesh chamfers give the same
  edges to light, mirror and visitor cameras. One parallax-corrected cube and
  a planar reflection cover the dominant subjects. Extra local captures
  would increase already expensive lighting edits. The current box projection
  is least accurate near the side walls.
- [Photon splatting for caustics](https://www.sciencedirect.com/science/article/pii/S0097849321001230)
  motivates estimating flux density from footprints. A fixed kernel and
  three indices keep this small prism tractable. It does not model
  anisotropic photon differentials.
- [SVGF](https://research.nvidia.com/labs/rtr/publication/schied2017spatiotemporal/)
  filters noisy signals across time and space. Deterministic surface samples
  permit local filtering without camera reprojection. Depth alone would
  accept stale reflected subjects across glass and water disocclusions.
  The exact return-frame test supports resetting film history on motion.
  Auto uses spatial resolution changes without temporal upscaling.
- [Arm's mobile performance guide](https://developer.arm.com/community/arm-community-blogs/b/mobile-graphics-and-gaming-blog/posts/finding-and-fixing-hidden-performance-problems-in-mobile-games-with-arm-performance-studio)
  and [Apple's shader guidance](https://developer.apple.com/videos/play/tech-talks/111373/)
  informed bounded targets, transient depth discard and half-float HDR
  attachments. Portable f32 arithmetic avoids depending on optional subgroups
  or shader-f16. The 64-thread batches and 8 × 8 mip groups fit core WebGPU.
  Measurements do not establish an optimal group size for every adapter.
