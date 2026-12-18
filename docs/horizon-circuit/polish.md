# The Horizon Circuit · #21

[Driving guide](../../experiments/horizon-circuit/README.md) · [Previous handling study](handling.md)

## Matched driving views

These are Chromium screenshots of the playable WebGPU builds. Both sides use
1152 × 648, Fine, 4× MSAA, the same sun direction and identical inputs.
The baseline is main at `a6084c6` (#20). Open a frame for full resolution.

| View | Before | After |
| --- | --- | --- |
| Chase, 2.00 s | [![Old rear and grid exit](polish/old-grid.jpg)](polish/old-grid.jpg) | [![New rear, contact and sunlight](polish/new-grid.jpg)](polish/new-grid.jpg) |
| Slide, 2.55 s | [![Old drift and status banner](polish/old-slide.jpg)](polish/old-slide.jpg) | [![New quarter view, rims and rear lights](polish/new-slide.jpg)](polish/new-slide.jpg) |
| Near, 17.50 s | [![Old glazing and headlands](polish/old-175.jpg)](polish/old-175.jpg) | [![Rear glazing, pines and ridge lighting](polish/new-175.jpg)](polish/new-175.jpg) |
| Coast, 45.90 s | [![Old lighthouse bend](polish/old-459.jpg)](polish/old-459.jpg) | [![Road surface, rails and lighthouse](polish/new-459.jpg)](polish/new-459.jpg) |
| Return, 79.30 s | [![Old final sector](polish/old-793.jpg)](polish/old-793.jpg) | [![Rock, foliage and inland shadows](polish/new-793.jpg)](polish/new-793.jpg) |

[Fast turn and countersteer](polish/turn.mp4) · [Before and after sliding onto gravel](polish/slide.mp4) ·
[Portrait](polish/portrait.jpg) · [Landscape](polish/landscape-drift.jpg) ·
[Brake lights and invalid lap](polish/invalid.jpg) · [Finish](polish/finish.jpg)

## Decisions and limits

- **Driving view.** The timer and distance bar share one corner. A saved
  best appears below them. At a new best the result takes over. Drifting,
  braking, loose gravel, impact and launch have no visible status banners.
  The live region still announces changes. Controls retain names, focus
  indicators and independent capture. The steering and throttle pads own
  their gaps. The space between pads passes input through. Settings contains
  the instructions, pauses the run and releases the driving contacts.
- **Coupé.** Close cross sections form arch lips, shoulders and a rounded
  fastback. Normalized tangents keep short bevels visible. Separate paint,
  glazing, trim, tyre and alloy surfaces share the articulated transforms.
  Following [Filament's layered material model](https://google.github.io/filament/main/filament.html),
  the solar highlight includes a second, sharper GGX lobe with dielectric
  Fresnel attenuation over the base paint. Brake lamps brighten and tint
  the road. A soft projected footprint blocks direct sun, with separate
  chassis and tyre contact darkening. It cannot reproduce the exact shadow
  silhouette on changing grades.
- **Reflections.** Rust bakes the maximum inland slope at each track sample
  from three terrain rings and nearby treetops. Four smoothed samples around
  the car and the road right vector fit in the existing 256-byte uniform.
  Reflected directions see the local rail and road planes, inland profile,
  sky and a filtered cloud layer. This saves six probe views and works
  outside the camera frustum. Tight curves, individual branches, vehicles
  and occluded light paths are approximate or absent. There is no ray
  tracing or global illumination solver.
- **Pavement.** A deterministic 256² RGBA8 tile packs aggregate, two
  slopes and four octaves of noise. Nine levels total 349,524 bytes.
  One texel spans about 39 mm on the road. A longer, stretched sample
  varies the tyre paths and repairs. A pixel footprint selects the mip
  level, and analytic coverage filters lines, kerb joints and seams.
  [WGSL texture sampling](https://www.w3.org/TR/WGSL/#texturesamplelevel)
  allows explicit levels in material branches with derivatives computed
  before divergence. The painted kerbs stay flush with the collision
  surface. Folded rails meet the posts and the chevrons have supports.
- **Land.** The fixed circuit lets us spend samples on the road cut and
  coarsen toward the summit without the moving cache of
  [GPU geometry clipmaps](https://hhoppe.com/proj/gpugcm/).
  Shared normals, gully displacement, strata and root darkening join the
  island to the verge. Two independent world-space ranges have warped
  spurs, lit slopes and distance haze. Following the grouping principle in
  [GPU Gems vegetation](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-7-rendering-countless-blades-waving-grass),
  forked pines use irregular solid crowns with darker undersides. This
  avoids alpha overdraw and sorting. The silhouette remains stylized.
  Only low verge detail sinks away from 125 to 178 m before sector culling.
- **Light and stability.** [Bruneton's atmosphere](https://ebruneton.github.io/precomputed_atmospheric_scattering/)
  separates scattering and transmission. For one sunset we use a fitted
  exponential sky gradient, forward glow and view-dependent haze. Two
  moving cloud frequencies use a sunward density sample to shade edges.
  Filtered swell and ripples reflect the same sky. These approximations
  skip a scattering lookup-table bake. The static 2048² depth map uses
  filtered comparisons. Four-sample modes add a second nearby tap, fading
  back to one by 42 m. We kept spatial AA to avoid motion-vector and
  history-validation costs around smoke, camera cuts and two moving cars
  discussed in the [TAA survey](https://research.nvidia.com/labs/rtr/publication/yang2020survey/).

All geometry, procedural textures and captures are original and covered by
the [repository license](../../LICENSE). The visual changes add no external
assets or runtime dependencies.

## Frame timing

Apple M4 Max, macOS 27.2.1, Playwright 1.66.0, Chromium 160.0.8195.19,
headless at device scale 1. Each run uses the feedback driver from
`tests/horizon.js` at 100 ms of simulation per presented frame, with
45 warm-up frames followed by 90 measurements. Runs end at tick 1620 on
the same trajectory. Frame intervals are real animation callback deltas.
The fixed game clock makes shots comparable even when rendering slows.
Pass times use WebGPU timestamp queries when the previous readback is
free. They exclude startup, the static shadow bake, simulation and DOM work.
The small samples and display synchronization limit precision.

### Apple Metal

Full Chromium reported `apple / metal-3`. All modes held a 16.7 ms
median frame interval (about 60 Hz). The portrait viewport stayed at
390 × 780 with 4× MSAA. Each cell gives median / p95 in ms. All passes
had 90 samples. The small pass differences are close to the timestamp
quantization, so these results do not establish a speedup.

| Mode and pixels | Frame before | Frame after | Pass before | Pass after |
| --- | ---: | ---: | ---: | ---: |
| Eco 640 × 360 | 16.7 / 16.8 | 16.7 / 16.7 | 0.33 / 0.39 | 0.26 / 0.33 |
| Eco 832 × 468 | 16.7 / 16.7 | 16.7 / 16.7 | 0.33 / 0.39 | 0.26 / 0.33 |
| Auto 390 × 780 | 16.7 / 16.7 | 16.7 / 16.7 | 0.33 / 0.39 | 0.26 / 0.33 |
| Fine 640 × 360 | 16.7 / 16.7 | 16.7 / 16.7 | 0.33 / 0.39 | 0.26 / 0.33 |
| Fine 1280 × 720 | 16.7 / 16.8 | 16.7 / 16.8 | 0.52 / 0.59 | 0.46 / 0.52 |

[Metal baseline](polish/native-baseline.json) · [Metal update](polish/native-benchmark.json)

### SwiftShader

These use the CI software adapter. Pass times measure software rendering.
The Auto viewport is 390 × 780. Both runs finish at 312 × 624, 1× after
starting at 4×. The measurements include the transition. Each timing cell
gives median / p95 in ms with the number of pass samples in parentheses.

| Mode and final pixels | Frame before | Frame after | Pass before | Pass after |
| --- | ---: | ---: | ---: | ---: |
| Eco 640 × 360 | 16.7 / 16.8 | 16.7 / 33.3 | 10.40 / 12.86 (85) | 16.28 / 20.92 (24) |
| Eco 832 × 468 | 16.7 / 33.4 | 16.7 / 33.4 | 15.87 / 20.01 (23) | 22.71 / 30.83 (24) |
| Auto portrait | 16.7 / 33.4 | 33.3 / 50.1 | 13.91 / 31.89 (35) | 28.08 / 55.96 (23) |
| Fine 640 × 360 | 33.3 / 33.4 | 50.0 / 50.0 | 25.00 / 31.34 (24) | 41.87 / 51.50 (27) |

Eco keeps a roughly 60 Hz median interval here, with more late frames at
640 × 360. Auto spends much of this short test still scaling down. Fine
drops from about 30 to 20 Hz on this adapter. An initial four-tap shadow
filter and four crowns per tree cost 47.03 ms median in Fine. The two-tap
near filter, three crowns, simpler diffuse lighting on rough surfaces and
a distance bound on the car shadow reduced that cost. At Eco 640 × 360
the median submitted world count rises from 49,064 to 74,824 triangles,
out of 201,304 and 268,188 respectively. Sharing vertices reduces uploaded
mesh buffers from 23,533,776 to 17,438,544 bytes. The WASM heap in the
benchmark changes from 52,035,584 to 52,232,192 bytes.

[SwiftShader baseline](polish/baseline.json) · [SwiftShader update](polish/benchmark.json)

The timing arrays give p50, p90 and p95. The tables use normal sector
culling (`all: false`). The extra Eco runs with culling bypassed measure
the cost of submitting the entire island.

## Driving checks

The Horizon suite passed on SwiftShader and Metal. The full lap crossed 24 gates in 10,205 ticks (1:25.042). The browser
test reloads the personal best and checks that toggling the ghost changes
pixels. It exercises a reverse crossing, recovery, corrupt storage, start
and resume, retry, camera switching, keyboard focus, settings, WebGPU
unavailability, WASM failure and device loss. CDP touch input in Chromium
covered 390 × 780 and 780 × 390, independent fingers, cancellation and
steering while holding throttle and drift. Layout assertions cover those
sizes, 1280 × 720 and the invalid state at 800 × 450. These are browser
tests on a Mac. No phone or physical touchscreen was measured.

The 36-frame Fine sequence shows 139 km/h in the first frame, slides right
and countersteers. The paired 52-frame slide has identical input, speed,
offset, slip, contact, skid and particle traces in both builds. The centre
crosses onto gravel at frame 28 and the car contacts the rail at frame 30
(zero based). Frame inspection shows continuous skid paths, softening
shadows, dust and clear road edges through recovery. There was no obvious
large pop, ghost trail or highlight flash in the inspected sequences.
Thin posts, spokes and leaf edges can still alias, particularly in Eco.
The close view exposes some angular canopy edges and stretched cliff
texture. The test clips replay simulated time and cannot establish FPS.

## Reproduction

Use the [pinned toolchains](../../README.md#build-and-run) and a checkout
containing `a6084c6`. The local comparison route is temporary. The last build
removes it. The optional native measurements need the full Chromium download
and a working default WebGPU adapter. Check the vendor and architecture
in the JSON before treating a result as hardware timing.

```sh
npm ci
npx playwright install chromium
npm run build
npm test
bash scripts/horizon-cargo.sh fmt --check
bash scripts/horizon-cargo.sh clippy --all-targets --locked -- -D warnings
npm run benchmark:fluid
npm run benchmark -- center pool aisle
STAGE=rebuild npm run benchmark -- center

mkdir -p evidence/source
git archive a6084c6 experiments/horizon-circuit scripts/horizon-cargo.sh | tar -x -C evidence/source
bash evidence/source/scripts/horizon-cargo.sh build --release --locked --target wasm32-unknown-unknown
cp -R evidence/source/experiments/horizon-circuit/site dist/baseline
cp evidence/source/experiments/horizon-circuit/target/wasm32-unknown-unknown/release/horizon.wasm dist/baseline/
npm run benchmark:horizon -- --baseline
npm run benchmark:horizon
npm run benchmark:horizon -- --native --baseline
npm run benchmark:horizon -- --native
node tests/horizon.js --native
node tests/horizon.js --views --baseline
node tests/horizon.js --views
node tests/horizon.js --turn
node tests/horizon.js --slides
ffmpeg -framerate 30 -i evidence/horizon/turn/%03d.jpg -c:v libx264 -pix_fmt yuv420p \
  -crf 21 -movflags +faststart evidence/horizon/turn.mp4
ffmpeg -framerate 20 -i evidence/horizon/before/%03d.jpg -framerate 20 -i evidence/horizon/drift/%03d.jpg \
  -filter_complex hstack -c:v libx264 -pix_fmt yuv420p -crf 24 -movflags +faststart evidence/horizon/slide.mp4
npm run build
```

The clean build, full gallery suite, Rust formatting and strict Horizon
Clippy checks passed, as did the Fluid and Cathedral benchmarks. The
baseline used for this study was built in the assigned worktree before
editing. The archive commands recreate its identical source tree.
The harness writes images, traces and benchmark summaries under `evidence/horizon/`. The gallery preview is the
unobstructed `drift-preview.jpg` from the paired slide. The clips only
encode browser frames. The split view places #20 on the left.
