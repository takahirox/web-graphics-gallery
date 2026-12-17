# The Fluid Laboratory · water study

[Implementation and limits](../../experiments/fluid-laboratory/README.md) ·
[Release](release.jpg) · [Stir](stir.jpg) · [Orbit](turn.jpg) ·
[Touch](touch.jpg)

![Fine, step 30, captured from WebGPU](../../experiments/fluid-laboratory/site/preview.jpg)

## What broke up the water

On the #13 build at `37d0c6481374ced5bd80fd25dcf80dfd770f0cdf`, the
release already showed serrated reflections and a strongly cyan bank.
The side views exposed a second problem. As the pump ran, particles
collected in dense clusters. On stopping it, many came to rest in a layer
on the bed separated from a second layer above. The visible pool stayed
broken up even when the velocities were tiny.

These strips use the same seed, particle budgets, callbacks to the
solver, camera and 800 × 500 internal pixels. The upper row is the
original. The lower row is the upgrade. From left to right the release
advances six simulation steps per frame from 18 to 48.

![Eco release and impact](eco-motion.jpg)
![Fine release and impact](fine-motion.jpg)

The next strips continue the same run. They show a 12-step directed
stir at 60, orbit at 96, 1.6× zoom at 144, return to the initial view
with maximum jet at 225 and 360 pump-off steps ending at 585.

![Eco stir, orbit, zoom, strong jet and rest](eco-views.jpg)
![Fine stir, orbit, zoom, strong jet and rest](fine-views.jpg)

The window now moves in broad streaks across the release. The rim
remains separate from the crest. A thinner stream curls over the brass
and the bed rings bend under it. At rest the rings become continuous
again. The zoomed and turned frames still show sharp changes where
spray crosses the ball. Some glints shimmer on steep, fast sheets. Eco
has fewer distinct droplets and a coarser edge.

## Holding the particle positions fixed

[The study](../../tests/fluid-study.js) reads the original particle buffer,
uploads those exact bytes to the new renderer and renders with zero
simulation steps. Columns show the step 30 image, front depth, integrated
chord and screen normal. The last three come from the filtered RG16F
texture before solid occlusion. The normal diagnostic uses the same
one-pixel centered differences on both fields to expose sampling noise.
The shader uses a longer baseline and one-sided differences at jumps.

![Eco frozen particles, original above and new below](eco-snapshot.jpg)
![Fine frozen particles, original above and new below](fine-snapshot.jpg)

In a fixed patch right of the sphere (screen-plane x between 1 and 1.45 m,
absolute y below 0.22 m), average the length of the two axial second
differences in depth divided by metres per pixel. A plane scores zero.
This diagnostic responds to real edges as well as unwanted curvature.
All 3,363 patch centers were covered at step 30. Area sums the whole
projected fluid mask before occlusion, in m².

| Budget | Original noise | Same particles, new surface | Original → new area | Both changes |
| --- | ---: | ---: | ---: | ---: |
| Eco | 0.3325 | 0.0133 | 7.221 → 7.084 | 0.0181 |
| Fine | 0.2327 | 0.0161 | 7.672 → 7.573 | 0.0159 |

A separate mask probe places a stream one particle thick, spaced at 1.25
particle intervals, above the seed. Of 101 samples along the interior,
the old sphere renderer missed 4 in Eco and 6 in Fine. The new renderer
missed zero. Both preserved the isolated drop and an empty sample
between its center and the end of the stream.

A harder counterexample is the original settled state. In these comparisons
the first row is the baseline, the second changes only rendering, and the
third uses both upgrades. Switching reconstruction alone leaves distinct
clumps. The edge-sensitive score actually rises from 0.691 to 1.425 in
Eco and 0.334 to 0.652 in Fine on these old positions. Filling these gaps
in screen space would also bridge genuine air.

[Eco settled images and normals](eco-settled.jpg) ·
[Fine settled images and normals](fine-settled.jpg)

With both changes, settled scores are 0.032 and 0.031. Mean absolute
change per screen-normal x/y component from step 585 to 586 in that
patch was 0.00122 → 0.00050 in Eco and 0.00139 → 0.00140 in Fine.
This one-step check found little temporal difference in Fine. No previous
frame contributes to a new image.

## Dynamics in isolation

The first three columns below use the same side-on point renderer for
both solvers. They show speed at pump-off dam impact (45), local density
during the separate stirred run (60) and density at rest (585). Blue to
red spans 0–5 m/s or 0–1.3 times rest density. The last column shows
the corresponding settled water. Density in particle records is sampled
on each solver's own grid, so use the common measurement below to
compare compression.

![Eco particle cross-check](eco-solver.jpg)
![Fine particle cross-check](fine-solver.jpg)

Independently scatter each checkpoint in double precision to a grid
with pitch 1.5 particle spacings and origin offset 1.75 cells. Divide
the deposited particle volume by cell volume. Subtract free capacity
estimated from smoothed distances to the three solids. Take the
mass-weighted RMS of the positive part. This measures overpacking.
It cannot detect expansion, so also measure depth. Values below are
original → upgraded. Energy is mean squared speed in m²/s².

| Run and step | Eco RMS | Fine RMS | Eco energy | Fine energy |
| --- | ---: | ---: | ---: | ---: |
| Dam, pump off, 45 | .591 → .026 | .469 → .050 | 1.29 → 1.58 | 1.40 → 1.66 |
| Dam, pump off, 360 | .962 → .023 | .930 → .039 | .0006 → .0004 | .0006 → .0010 |
| Flat start, 360 | .791 → .024 | .721 → .039 | .0005 → .00007 | .0005 → <.0001 |
| Stir, 60 | .672 → .024 | .550 → .044 | 2.70 → 3.40 | 2.92 → 3.67 |
| Strong jet, 225 | .844 → .019 | .939 → .038 | .139 → 1.00 | .338 → 1.25 |
| Jet stopped, 585 | .983 → .023 | 1.029 → .039 | .00049 → .00012 | .00081 → .00016 |

The dam test uses the seeded bank with the pump off from release.
The still test arranges the same number of particles at rest in four
or seven layers around the sphere. It adjusts horizontal pitch to fit
each layer. The resting depth in that test was 0.250 → 0.399 m in Eco
and 0.289 → 0.408 m in Fine.

At rest, estimate depth as twice the mean y of particles at radial
distances 0.95–1.8 m. For an approximately uniform pool this estimates
the level away from solids. Integrate the basin up to that level, removing
the submerged portion of the sphere. Separately record the standard
deviation of column tops (highest center plus half a spacing in each
occupied 0.24 m square of the annulus).

| Step 585 | Nominal volume | Estimated depth | Estimated volume | Top deviation |
| --- | ---: | ---: | ---: | ---: |
| Eco | 4.859 m³ | .198 → .396 m | 2.37 → 4.67 m³ | .095 → .041 m |
| Fine | 5.090 m³ | .274 → .409 m | 3.26 → 4.81 m³ | .043 → .011 m |

These estimates still fall short by about 4–6%. The point views show
remaining grid layers. Neither a particle count nor this uniform-column
approximation certifies exact incompressibility.

The separate [regression and soak](../../tests/fluid.js) run checks a
repeatable reset hash, sphere contact, unit mass, finite state, speed
and collision bounds. Its initial stir starts at step 18. After turning
the camera it runs 270 steps at maximum jet and 270 off, then cycles the
pump and brush for another 2,700 steps. At 20 checks per budget through
step 3,306 (36.73 simulated seconds), no particles escaped or became
invalid. Minimum sphere contacts were 90 and 301. Maximum relative grid
mass error stayed below 0.008% in both. Peak local ratios were 1.150 and
1.266. Mean squared speed after the first stop at step 606 was 0.00032
and 0.00110. The regular test also compares the settled volume estimate
to the seed within one particle layer.

## Performance

All trials used Chromium 160.0.8195.19, Google SwiftShader on an Apple
M4 Max, seed 13, yaw 0.32, pitch 0.55, unit zoom and jet, 800 × 500 and
two 1/90 s steps per frame. Ten warmup frames precede 45 samples. Each
entry is nearest-rank median / p90 / p95 in milliseconds. Wall time
includes encoding and waiting for queue completion. Timestamp queries
span simulation, reconstruction through final depth cleanup, and
lighting through resolve. Reconstruction includes optical grid packing.
Lighting includes the overhead map. Initial clears precede their pass
timestamps. Readbacks follow measurement. Percentiles need not add.

| Trial | Eco · 4,859 | Fine · 20,849 |
| --- | ---: | ---: |
| Original wall | 80.8 / 82.6 / 83.0 | 291.0 / 301.6 / 302.4 |
| Original simulation | 2.24 / 2.49 / 2.53 | 5.72 / 6.22 / 6.55 |
| Original reconstruction | 68.60 / 70.04 / 70.40 | 274.77 / 282.64 / 287.38 |
| Original lighting | 9.37 / 9.86 / 9.90 | 9.63 / 10.96 / 11.31 |
| Original rendering | 77.84 / 79.80 / 80.02 | 284.63 / 292.29 / 296.49 |
| Original with batching alone, wall | 23.8 / 24.6 / 24.7 | 36.5 / 42.6 / 42.7 |
| New wall | 43.7 / 50.3 / 60.4 | 76.7 / 107.3 / 126.9 |
| New simulation | 3.15 / 3.95 / 4.22 | 14.86 / 19.37 / 24.20 |
| New reconstruction | 23.02 / 26.75 / 28.37 | 40.99 / 59.33 / 68.39 |
| New lighting | 16.08 / 21.02 / 24.36 | 19.67 / 28.54 / 36.77 |
| New rendering | 39.60 / 45.92 / 48.60 | 61.54 / 82.87 / 104.08 |

The old cost scaled unusually strongly with instance count. The batching
control changes just the old four-vertex instanced strips into one
triangle list with six vertices per particle. Both methods issue a single
draw. Median reconstruction dropped to 11.23 / 20.23 ms (Eco / Fine).
That saving on this adapter pays for neighborhood fitting, pressure
sweeps and secondary rays. The new version uses the same full resolution
for splats, filtering, shading and resolve. It costs more than batching
alone. The tail also varied substantially between trials. A repeat after
a clean build gave wall times of 45.6 / 51.8 / 54.0 ms in Eco and
74.8 / 84.4 / 89.2 ms in Fine. Neither preset held 60 fps in the
synchronized benchmark.

| Requested GPU bytes at 800 × 500 | Eco | Fine |
| --- | ---: | ---: |
| Original storage | 376,672 | 1,413,664 |
| New storage | 1,551,228 | 6,053,908 |
| Original textures | 6,400,000 | 6,400,000 |
| New textures | 6,652,160 | 7,168,000 |

Storage includes particles, padded grid, two boundary fractions per node,
linked bins and fitted kernels. The five screen attachments still consume
16 bytes/pixel. Two 128² half-float light maps and one RGBA8 voxel per
grid node account for the difference. Totals exclude presentation,
uniforms, optional timestamp buffers, driver allocation and WASM memory.

### Auto and controls

In a separate live run, Auto picked Eco for both fallback viewports.
Over 45 animation callback intervals after startup the 940 × 630 desktop
went from 588 × 394 to 470 × 315 (16.7 / 33.4 / 33.5 ms), and the emulated
390 × 780 touch viewport from 294 × 588 to 235 × 470 (16.7 / 33.4 / 33.4
ms). Callback intervals include browser scheduling and do not measure
GPU completion. The mean absolute channel changes during flow were
6.96 and 5.31 on a 0–255 scale, and 32.06 and 25.44 on paused orbit.
No physical GPU or phone was measured.

The controlled Auto test advances 90 simulation steps per second at
both 60 and 120 Hz. A 10 s pause followed by a camera redraw retained
width 588. Slow callbacks reduced it to 470 without a reset. One clock
input can advance at most five steps. The browser suite also checks
stirring, two-finger gestures, keyboard and focus cues, pause, reset,
quality and jet changes, Stats, hidden-tab idling, gallery navigation,
asset loads and alerts for missing WebGPU, corrupt WASM and device loss.

## Research and decisions

- [Yu and Turk](https://faculty.cc.gatech.edu/~turk/my_papers/particle_surfaces_tog.pdf)
  motivated weighted covariance and shifted centers. Applying a bounded
  affine map directly to the matrix preserves its principal directions
  without sorting eigenvalues. The ellipse test and chord normalization
  are analytic. A mesh or dense high-resolution isosurface would require
  another extraction stage or primary traversal and separate sub-voxel
  spray handling. The smaller grid suffices for secondary rays.
- [Truong and Yuksel](https://ttnghia.github.io/pdf/NarrowRangeFilter.pdf)
  motivated treating samples on opposite sides of a depth discontinuity
  differently. The implementation softens the range cutoff and follows
  the previous sample along each axis. I compared the final short filters
  with [curvature flow](https://doi.org/10.1145/1507149.1507164) using
  [two explicit graph updates](../../tests/fluid-curvature.wgsl) after
  the same narrow-range passes. Median reconstruction took 20.02 / 32.44
  ms. The fixed step 30 scores were .0207 / .0303 versus .0133 / .0161
  with contiguous cleanup. More iterations could converge further, at
  the cost of additional image passes. I kept the smoother pair.
- [Position Based Fluids](https://blog.mmacklin.com/project/pbf/) inspired
  iterative displacement and velocity feedback. [Bridson and Müller-Fischer](https://www.cs.ubc.ca/~rbridson/fluidsimulation/fluids_notes.pdf)
  explain pressure at free and solid boundaries. Here the moving particles
  use two grid phases and unilateral compression. The original pitch of
  twice particle spacing still left Eco in distinct layers after adding
  projection. Testing pitches near 1.25 and 1 spacing led to the intermediate
  grid with a shifted last sweep. It retains fixed 27-node work without a
  per-sweep neighbor search. [APIC](https://www.math.ucla.edu/~cffjiang/research/apic/tech-doc.pdf)
  could preserve angular detail with extra per-particle matrix state.
  Transfer alone would leave density drift unresolved. A staggered
  divergence solve remains an option for deeper pools.
- [WebGPU SPH and PIC/FLIP](https://github.com/jeantimex/fluid) illustrates
  spatial sorting. Here only the renderer searches neighbors and avoids
  sorting with one link per particle. Floating-point moment sums can vary
  slightly with list order. Dense bins are costlier. Grid scatter uses
  [WGSL atomics](https://www.w3.org/TR/WGSL/#atomic-builtin-functions).
  [GPU performance diagnostics](https://github.com/NVIDIA/elements/blob/main/.agents/skills/guidance-webgpu-performance/references/performance-diagnostics.md)
  and [WebGPU pass timestamps](https://www.w3.org/TR/webgpu/#timestamp-query)
  informed the isolated batching trial and synchronized measurements.
- [GPU Gems on water caustics](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-2-rendering-water-caustics)
  and [Ray Tracing Gems II on caustic mapping](https://developer.download.nvidia.com/ray-tracing-gems/rtg2-chapter30-preprint.pdf)
  motivated tracking refracted light on the receiver. The overhead map
  uses the simulated volume and ignores secondary focusing on walls.
  [Filament's material discussion](https://google.github.io/filament/main/filament.html)
  informed the separate metal and dielectric responses. A refracted pixel
  mixes motions from several depths, so reliable [temporal history validation](https://research.nvidia.com/labs/rtr/publication/yang2020survey/)
  would require more information. Spatial filtering leaves some edge
  shimmer. Sparse, fast particles can be either a clean jet or spray.
  Coloring them all as foam would hide the interface being tested.

These references informed the design. All implementation, geometry and
captures are original under the [MIT license](../../LICENSE). No third-party
demo code or assets ship in the gallery.

## Reproduce

Use the repository's [pinned setup](../../README.md#build-and-run) and
a checkout containing the original commit. All paths below start at
the repository root. The regular tests and benchmark require no old build.

```bash
npm ci
npm run build
npx playwright install --only-shell chromium
npm test
node tests/fluid.js --soak
npm run benchmark:fluid
```

To make the comparison, add the old fluid module to the local preview
after building. The current gallery supplies only the host page. The
comparison harness loads the original WASM, JS and WGSL from the extra
directory. The benchmark intercepts the old bridge to split timestamps.
The batch control also changes its primitive assembly.

```bash
mkdir -p evidence/reference
git archive 37d0c6481374ced5bd80fd25dcf80dfd770f0cdf experiments/fluid-laboratory scripts/fluid-cargo.sh | tar -x -C evidence/reference
bash evidence/reference/scripts/fluid-cargo.sh build --locked --release --target wasm32-unknown-unknown
ref=evidence/reference/experiments/fluid-laboratory
mkdir -p dist/before
cp -R "$ref/site/." dist/before/
cp "$ref/target/wasm32-unknown-unknown/release/fluid.wasm" dist/before/
node tests/fluid.js --benchmark --before
node tests/fluid.js --benchmark --batch
node tests/fluid-study.js
```

The regular test writes the preview source `evidence/fluid/crest.jpg`.
The benchmark writes `before.json`, `batch.json` and `benchmark.json`
under `evidence/fluid/`. The study writes full frames, debug views,
matched strips and the two JSON series under `evidence/study/`. For
the optional curvature trial, keep the first results and replace just
the cleanup functions in the disposable build.

```bash
cp -R evidence/study evidence/selected
cp evidence/fluid/benchmark.json evidence/selected/
sed '/^fn clean(/,$d' experiments/fluid-laboratory/site/screen.wgsl > dist/fluid-laboratory/screen.wgsl
cat tests/fluid-curvature.wgsl >> dist/fluid-laboratory/screen.wgsl
npm run benchmark:fluid
node tests/fluid-study.js
```

Run `npm run build` after comparisons to remove the old module and
restore the production shader before serving or packaging the gallery.
