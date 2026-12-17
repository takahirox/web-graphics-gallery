# The Fluid Laboratory · research and validation

The design uses an instrument dial as a scale reference. A bank of water
rolls into a brass sphere from the left. The submerged jet keeps feeding
the crest. The [implementation notes](../../experiments/fluid-laboratory/README.md)
describe the data layout, equations, passes and optical limits.

## Captures

These are Chromium WebGPU frames with the UI omitted by the test harness.
The first two show the release at steps 18 and 30. The second row shows
a different path from the same seed, with 12 steps of stirring and then
36 more steps and a camera turn.

| Release | Crest and gallery preview |
| --- | --- |
| ![Water rises to the left of the sphere](release.jpg) | ![The crest reaches the sphere](../../experiments/fluid-laboratory/site/preview.jpg) |
| **Push across the jet** | **Orbit above the splash** |
| ![The disturbed sheet folds around the sphere](stir.jpg) | ![Refracted brass seen from above](turn.jpg) |

[Emulated touch view with controls](touch.jpg)

The bright window changes shape across the crest. At the higher angle
the sphere remains visible through the thin water, and the deeper bank
takes on the stronger blue tint. Fine retained a smoother edge than Eco.
The smallest ripples can still sparkle at the edge of a sheet.
The sharp water boundary against the brass is particularly sensitive to
depth filtering. I kept the range cutoff and spatial resolve modest so
the splash stays separate from the far rim.

## Method choices

- [Macklin and Müller on PBF](https://blog.mmacklin.com/project/pbf/)
  describe a robust way to enforce local density iteratively. PBF and
  [weakly compressible SPH](https://learn.physics-simulation.org/examples/wcsph.html)
  can preserve local particle detail. Both require finding neighbours,
  with extra work for dense cells and repeated constraint passes in PBF.
  The [SPH and PIC/FLIP browser experiments](https://github.com/jeantimex/fluid)
  illustrate spatial ordering and grid projection alternatives.
- A staggered FLIP solve can preserve more swirl, at the cost of pressure
  iterations, velocity history and free-surface handling. APIC or
  [MLS-MPM in WebGPU](https://github.com/pratikv/webgpu-ocean) could retain
  more local deformation with extra matrix data per particle. Here the pump
  continually replenishes motion. A weakly compressible particle-grid
  method with partial PIC smoothing gives fixed work per particle and
  a small state. Pressure responds to excess mass on the grid. No global
  incompressibility solve or convergence to a prescribed volume is assumed.
- [WGSL atomic operations](https://www.w3.org/TR/WGSL/#atomic-builtin-functions)
  informed the fixed-point representation. Scatter and gather are separate
  dispatches because a workgroup barrier cannot synchronize the entire
  grid. The [WebGPU specification](https://www.w3.org/TR/webgpu/) defines
  pass timestamps and the optional feature used for measurements.
- [Curvature flow](https://doi.org/10.1145/1507149.1507164) and
  [Truong and Yuksel's narrow-range filtering](https://ttnghia.github.io/posts/narrow-range-filter/)
  both address the lumpy surface of sphere splats. I chose a separable
  bilateral approximation with projected support and one-sided normals
  at jumps. Iterative flow adds full-image passes. Anisotropic kernels
  need neighbourhood covariance. A 3D isosurface would better handle
  layered transmission but adds extraction or ray traversal and loses
  spray below the grid scale.
- [Filament's material reference](https://google.github.io/filament/main/filament.html)
  guided the separation of dielectric Fresnel and coloured metallic
  reflection. I used analytic studio rays to retain off-screen detail.
  The [TAA survey](https://research.nvidia.com/labs/rtr/publication/yang2020survey/)
  discusses validation of accumulated history. A single water pixel may
  combine a moving surface and several refracted paths. I chose current-frame
  spatial filtering to avoid dragging old highlights behind those paths.
  A curvature proxy adds limited focusing in Fine. Real spray already
  separates from the flow. Density alone was too ambiguous a criterion
  for foam because it would whiten the entire free surface.

The references informed design decisions only. No source, assets or
libraries from these projects ship in this experiment. Original work is
under [MIT](../../LICENSE). Rust and Playwright are build and test tools.

## Reproduce

From the root with the [pinned SDKs](../../README.md#build-and-run) active,
run the following commands.

```bash
npm ci
npm run build
npx playwright install --only-shell chromium
npm test
node tests/fluid.js --soak
npm run benchmark:fluid
```

The regular suite includes `npm run test:rust` and `node tests/fluid.js`.
The latter saves captures and results under `evidence/fluid/`.
Compare the release, crest, stir and turn before replacing the thumbnail
with `cp evidence/fluid/crest.jpg experiments/fluid-laboratory/site/preview.jpg`.
Rebuild after changing it. The extended run writes `soak.json`.
The benchmark writes `benchmark.json`.

## Solver evidence

Chromium 160.0.8195.19 reported the Google SwiftShader fallback adapter on
an Apple M4 Max. The test reads storage buffers at selected checkpoints.
With seed 13, a reset reproduced the same rounded particle hash at step
18 for both budgets. At step 30 a directed brush changed both states and
the Fine render relative to the undisturbed branch. The regular run then
turns the camera, applies maximum jet for 270 steps and zero jet for 270,
ending at step 606. Mean squared speed fell below 0.002 in both budgets.
The extended run adds 2,700 compute steps with repeated starts, stops
and pushes, reaching 36.73 simulated seconds.

| Sampled quantity across 20 checks per budget | Eco | Fine |
| --- | ---: | ---: |
| Invalid or escaped particles | 0 | 0 |
| Minimum number touching sphere within 0.002 | 74 | 403 |
| Largest relative grid mass error | 0.0094% | 0.0105% |
| Mean local density ratio range | 0.755–0.827 | 0.822–0.928 |
| Highest local density ratio | 1.357 | 1.431 |

Every record must be finite and retain unit mass. The geometric tolerance
is 0.0001 after allowing for particle radius. The test limits speed to
6.501, mean density to 0.35–1.8 and peak density to below 5. These are
collapse and explosion checks. The mean includes the under-supported
surface. Grid mass must agree with particle count within 0.3% to allow
for rounding across 27 weights. A one-second clock input must produce
only five bounded steps. The batched GPU checks use the same fixed dt.

The browser suite checks live pixel changes, pointer and emulated touch
input, keyboard focus, pause and hidden-tab idling, camera motion while
paused, reset, budget changes, return navigation and alert paths for
missing WebGPU, corrupt WASM and device loss. In the regular run the mean
absolute channel difference in the central strip was 6.50 on desktop
and 8.38 with emulated touch during flow. Orbit while paused yielded
38.33 and 52.12 respectively. The threshold is 0.4 on a 0–255 scale.

## Active benchmark

Both presets use seed 13, yaw 0.32 and pitch 0.55 radians, unit zoom and
jet, 800×500 internal pixels, and two 1/90 s steps per rendered frame.
Ten warmup frames precede 45 timed frames, reaching 110 steps (1.22 s).
The table gives nearest-rank median, p90 and p95 milliseconds.
Wall time includes encoding, submission and waiting for queue completion.
WebGPU timestamps span the first compute pass through the last compute
pass and the splat through the final resolve. The initial grid clear
precedes the first timestamp. Readback occurs outside the measured frame.
If timestamps are unavailable the script reruns isolated workloads and
reports synchronized wall times with `timing: false`.

| Work | Eco · 4,859 particles · 24³ | Fine · 20,849 particles · 36³ |
| --- | ---: | ---: |
| Wall | 80.3 / 81.6 / 81.9 | 289.9 / 304.2 / 313.4 |
| Simulation timestamps | 2.24 / 2.47 / 2.49 | 7.10 / 7.72 / 7.94 |
| Rendering timestamps | 77.56 / 78.71 / 78.94 | 283.70 / 297.09 / 305.10 |
| Particle and grid bytes | 376,672 | 1,413,664 |

Five intermediate images add 16 bytes per pixel, or 6.4 MB at this size.
The estimate excludes presentation, driver allocations and WASM memory.
Rendering dominates both measurements. Eco reduces splat count, uses
13 taps per axis instead of 21, and omits secondary exit correction,
graduations and light focusing. This combined change cut median wall time
by about 72% at fixed resolution. The comparison does not isolate each
shader's contribution.

Live Eco and Fine cap the long edge at 840 and 1,440 pixels respectively.
Auto starts with Eco for coarse pointers, narrow windows and fallback
adapters. Software fallback starts at 70% of the Eco limit. Every 30
frames, if the smoothed interval exceeds 25 ms and scale is above 0.6,
Auto cuts the cap by 20%. This leaves the simulation state intact.
The software measurements fall short of 60 fps. Hardware GPUs and physical
phones were not measured. The touch captures demonstrate layout and input
behaviour only.
