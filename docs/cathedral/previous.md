# The Light Cathedral · measurements and inspection for #5

The [original rendering notes](https://github.com/takahirox/web-graphics-gallery/blob/c7f2f3567c4bb76a967e148d6fda435e95d60ed2/experiments/cathedral/README.md) explain the scene
format, passes and approximations. All code, surfaces and geometry are original.
The references below informed the design. No external assets or code were imported.

## Reproduce

For these historical results use the files at `c7f2f3567c4bb76a967e148d6fda435e95d60ed2`.
See [the current study](README.md) for the new benchmark.

Follow the [pinned build instructions](../../README.md#build-and-run), then run
these from the checkout root. Each benchmark writes raw wall and pass times,
a summary and a clean canvas capture under `evidence/measure*`. The stage runs
alter the requested script only inside Playwright.

```sh
npm test
npm run benchmark
WIDTH=960 npm run benchmark -- center offset entrance
STAGE=rebuild npm run benchmark -- center
STAGE=full npm run benchmark -- center
```

Local setup used macOS arm64 on M4 Max, Node 26.12.1, Emscripten 6.0.13,
Playwright 1.66.0 and Chromium headless shell 160.0.8195.19. Both revisions
ran on the same SwiftShader software device (Vulkan via ANGLE for the
reference, WebGPU reporting google/swiftshader for the new build). No physical
GPU or phone was benchmarked. Test-only browser options are in
[browser-config.js](../../tests/browser-config.js).

The reference was built from a separate archive of the starting revision.

```sh
baseline=$(mktemp -d)
git archive 4cc17ad6d243bca556dd0d8508c5ec32cb744523 | tar -x -C "$baseline"
(cd "$baseline" && npm ci && npm run build && npm run preview)
```

For the reference use the archived page's context creation and renderer
factory in place of its animation loop. Drive its `draw(size, view, true)`
with the center and offset paths from [measure.js](../../tests/measure.js).
For frame i = 0…35, x = 0.25 sin(0.3 i) plus 0 or 3, eye =
(x, 2.65, √(11.5² − x²)), target = (0, 3.16, 0), sun = 15 degrees and
dispersion = 1. Use a single RGBA byte-pixel read at (0,0) after drawing
to force completion before stopping the wall timer. Capture the still at
i = 0 with eight samples and reset only on the first. The archived source
and harness stay outside the site.

Both runs discarded six warm-up frames, measured 30 moving frames at fixed
size with history reset each time, and excluded stills and idle time. The
current harness waits for submitted work completion. These different fences
include synchronization overhead. FPS is 1000 divided by mean completion
time, independent of display refresh, browser presentation and Auto. The
results compare the full revisions with matched framing, optics controls and
pixel counts. Geometry and shading changed, so they cannot isolate API cost.

## Local results

Times are milliseconds. The last column contains median GPU timestamps for
mirror, main scene and finish. Reference pass timing was unavailable. The
90th and 95th percentiles use nearest rank.

| View and buffer | Median | p90 | p95 | FPS | GPU passes |
|---|---:|---:|---:|---:|---|
| Reference center 480 × 270 | 26.2 | 27.5 | 27.8 | 37.8 | — |
| Center 480 × 270 | 9.20 | 9.5 | 9.6 | 109.2 | 1.27 / 5.09 / 2.04 |
| Reference offset 480 × 270 | 25.3 | 27.0 | 27.1 | 38.8 | — |
| Offset 480 × 270 | 9.30 | 9.6 | 10.0 | 107.1 | 1.24 / 5.35 / 1.94 |
| Reference center 960 × 540 | 114.2 | 133.4 | 142.2 | 8.5 | — |
| Center 960 × 540 | 27.40 | 29.6 | 30.1 | 36.0 | 2.85 / 15.94 / 7.64 |
| Reference offset 960 × 540 | 107.25 | 111.6 | 114.5 | 9.4 | — |
| Offset 960 × 540 | 28.05 | 30.5 | 31.4 | 35.1 | 2.86 / 16.45 / 7.67 |
| Entrance 960 × 540 | 31.70 | 42.6 | 46.5 | 30.0 | 2.83 / 19.09 / 8.40 |
| Entrance 480 × 270 | 9.50 | 10.6 | 10.7 | 103.4 | 1.24 / 5.65 / 1.98 |
| Aisle 480 × 270 | 9.90 | 10.5 | 10.5 | 100.6 | 1.05 / 6.28 / 1.89 |
| Facing back 480 × 270 | 6.70 | 7.3 | 7.3 | 149.9 | 0.70 / 3.11 / 1.92 |
| Pool 480 × 270 | 7.15 | 8.1 | 8.3 | 136.7 | 2.51 / 1.96 / 1.86 |
| Rebuild every frame, center 480 × 270 | 24.80 | 25.7 | 26.1 | 40.1 | 1.35 / 5.56 / 2.03 |
| Full-size mirror, center 480 × 270 | 10.60 | 11.4 | 11.8 | 94.0 | 2.60 / 5.13 / 2.02 |

Matched median time fell by 63–76%. Even the full-size mirror beats the
reference at 480 × 270. Rebuilding the shadow map and six probe faces
increased median time by 15.6 ms. Those passes are included in wall time
and excluded from the three recurring timestamp pairs. Rapid lighting edits
therefore cost more than walking. Main visibility and shading dominate the
center view. The downward pool view shifts more cost to the mirror.

Separately, an eight-sample 960 × 540 center still took 208 ms including
resize from 480 × 270. The browser suite measured 2.37 s from **Take photo**
to the 1590 × 1080 PNG download including 16 frames, encoding and automation.
These short local samples are sensitive to scheduling and load.

## Research and choices

- [Laine, Karras and Aila, HPG 2013](https://research.nvidia.com/publication/2013-07_megakernels-considered-harmful-wavefront-path-tracing-gpus)
  describe divergence and register pressure from combining unlike work.
  The reference did traversal, surface evaluation, atmosphere and up to
  nine internal glass intersections in one shader. Raster coverage now
  schedules specialized glass and water fragments directly. Compacted ray
  queues, compute workgroup tuning and indirect dispatch would add passes
  without a large unstructured ray workload.
- [PBRT on SAH](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies)
  weighs traversal cost against intersection cost. The reference split 126
  shapes into 251 nodes. Raster depth now handles 15,927 triangles and the
  remaining exact convex query is bounded by 24 planes. A wider tree or a
  second triangle traversal implementation would duplicate visibility work.
- [Arm's local cubemap technique](https://developer.arm.com/community/arm-community-blogs/b/mobile-graphics-and-gaming-blog/posts/reflections-based-on-local-cubemaps-in-unity)
  corrects a reflected ray using the enclosing volume. The prism is compact
  enough for one local probe. For the long pool a
  [mirrored camera](https://developer.playcanvas.com/user-manual/graphics/physical-rendering/environment-lighting/)
  preserves moving parallax. Ripples tolerate a softer reflection, saving
  about 1.3 ms of mirror time at 480 × 270.
- The [WebGPU shadow example](https://github.com/webgpu/webgpu-samples/tree/main/sample/shadowMapping)
  separates light depth and camera shading. Static masonry permits reusing
  that map across frames, including for shaft visibility. Following
  [Wronski's volumetric fog presentation](https://bartwronski.com/publications/),
  consider scattering separately from material shading. Here depth-limited
  sampling during finish avoids another volume or low-resolution halo at
  column edges. Six samples showed visible grain. Twelve raised an early
  center finish pass from about 1.57 to 1.98 ms and reduced that grain.
- [Hero wavelength sampling](https://cgg.mff.cuni.cz/publications/hero-wavelength-spectral-sampling/)
  shares paths across wavelengths. Three deterministic channels keep
  dispersion visible while walking. Sharing the zero-dispersion result is
  exact. [SVGF](https://research.nvidia.com/labs/rtr/publication/schied2017spatiotemporal/)
  combines history with variance-guided filtering. Here a facet or pool
  pixel can change its reflected subject despite a matching surface depth.
  Resetting history on motion avoids that ghosting without velocity and
  rejection buffers.
- [Apple's shader performance talk](https://developer.apple.com/videos/play/tech-talks/111373/)
  relates narrower storage to bandwidth and occupancy. Use half-float HDR
  attachments, discard transient depth, and keep arithmetic portable at
  f32. The test adapter lacked shader-f16. In an intermediate center run
  the mipmapped mineral field measured 9.3 ms versus 9.1 ms with arithmetic
  noise. Keep it for smoother distant grain and better close-ups.
- The [WebGPU specification](https://www.w3.org/TR/webgpu/),
  [WGSL language reference](https://www.w3.org/TR/WGSL/) and
  [WebGPU timing example](https://webgpufundamentals.org/webgpu/lessons/webgpu-timing.html)
  informed resource layouts, explicit-level sampling and optional queries.
  Diagnostics skip profiling while a mapping is pending. Benchmark-only
  synchronization keeps separate frames comparable.

## Full-frame inspection and browser checks

| Capture | Observations |
|---|---|
| [Reference](reference.jpg) and [matched camera](center.jpg) | At the same framing the simple gables and long plain walls give way to arched bays, stepped capitals, detailed windows and paving. The crystal still splits the rear halo into colored facets. |
| [Entrance](desktop-initial.jpg) and [alternate light](sun.jpg) | The lower walking view shows the vault and pool. At −36° from the matched camera the spectrum shifts across the water and the left facet catches a bright highlight. |
| [Side aisle](aisle.jpg) and [close column](detail.jpg) | The continuous floor passes between the window sill and stone bases. Brass trim, mortar, contact shading and surface grain remain distinct. Some joints break at changes of projection. |
| [Reverse](reverse.jpg) and [vault](vault.jpg) | The opposite rose window fills its arch and transverse ribs cross the ceiling. Inspection prompted a full-height end support and angular texture coordinates at the crown. |
| [Pool edge](pool.jpg) | Looking down hides the crystal and upper architecture directly. The water still shows distorted windows, ceiling and glass above the refracted tile grid. Bright folds are procedural. |
| [Desktop turn](desktop-camera.jpg), [sun](desktop-sun.jpg), [dispersion](desktop-dispersion.jpg), [touch](mobile-touch.jpg) | Moving into the aisle and turning around changed the central image by 49.4 mean channel levels out of 255. Sun and dispersion changes measured 21.5 and 2.8. Simultaneous touch translation and look changed it by 52.3. |

The browser suite served the built gallery at `/web-graphics-gallery/`.
Desktop stopped at the pool at z = 6.84, backed up, strafed to x = 7.08,
then turned 3.14 radians without changing position. Tests also covered
pitch, reset, two-finger cancellation without scrolling, hidden state,
resize, stable idle, history reset, cache reuse and forced device loss.
Missing WebGPU, rejected device and corrupt WASM each displayed an alert
and working gallery link. The emulated phone ran without timestamp queries.
No unexpected console, HTTP or device validation errors occurred.

| Viewport | Low | Standard | High |
|---|---|---|---|
| Desktop 1060 × 720, DPR 1 | 424 × 288 | 742 × 504 | 1060 × 720 |
| Touch 390 × 844, DPR 3 | 234 × 506 | 409 × 886 | 585 × 1266 |

Auto varies with frame intervals. Unit tests exercised both scale bounds,
walkable routes and obstacle clearance, and checked the exported triangle
normals, deterministic build and containment against all glass planes.
