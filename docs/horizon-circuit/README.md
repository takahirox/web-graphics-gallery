# The Horizon Circuit • validation notebook

[Current HUD, in-game comparisons and performance for #21](polish.md) ·
[Handling, touch controls and measurements for #19](handling.md)

## Original release (#17)

The captures, timing and measurements below describe the original handling.
Use revision `e8a85a0` to reproduce these historical results.

[Watch the original time trial and ghost attempt](lap.mp4) · [Driving guide and implementation](../../experiments/horizon-circuit/README.md)

![The grid above the sea at dusk](start.jpg)

## Reproduction

Use the [pinned gallery build](../../README.md#build-and-run) from the repository root.
The workload is local and runs under the Pages path. No browser flags are
needed by visitors. The test runner opts into Chromium's software WebGPU adapter.

```sh
npm ci
npm run build
npx playwright install --only-shell chromium
npm test
npm run benchmark:horizon
```

For just the race use `bash scripts/horizon-cargo.sh test --locked`
and `npm run test:horizon`. The latter writes actual screenshots and
`results.json` under `evidence/horizon/`. Its preview hides the DOM overlays.
The separate optional movie command uses FFmpeg (8.0.1 for this recording)
only to encode browser captures. In a fresh evidence directory run

```sh
node tests/horizon.js --demo
ffmpeg -framerate 10 -i evidence/horizon/frames/%04d.jpg -c:v libx264 \
  -pix_fmt yuv420p -crf 30 -movflags +faststart evidence/horizon/lap.mp4
```

The 995 captured frames cover countdown, lap, results, retry and a late
start against the saved run. The replay advances 100 ms per image, so this
is a 10 Hz record of game time. Use the benchmark for rendering speed.

## Local checks for #17

| Criterion | Check and observed result |
| --- | --- |
| AC1 | Emscripten 6.0.13, Rust 1.100.0 and Node 26.12.1 built three independent routes. Playwright loads the gallery, thumbnail, WASM and WGSL. The WebGPU test checks canvas changes with HUD hidden. Simulated missing WebGPU, bad WASM and a destroyed device give an alert and return link. |
| AC2 | The feedback driver issues keyboard events using lateral error, heading, steering and road curvature. It drives through 24 gates in 1:24.967 in the recording. Reload restores the best from inputs. The next attempt checks a stationary player, visible ghost and changed pixels when hidden. Reverse, recovery and corrupt storage cannot create a record. A separate run accelerates and pauses on real browser animation frames. |
| AC3 | Eight Rust tests cover the surface, vehicle, clock and replay. The same controls at 10, 24, 30, 60, 120 and 144 Hz give identical end states. Track wrapping must agree within 2 mm and 0.0001 radians. A replay interpolated at tick times must stay within 2 cm per track coordinate. Seed 47 drives 72,000 extreme-input steps. The impact test approaches both walls sideways at 62 m/s. |
| AC4 | Inspected the start, successive high-speed frames, near camera, bends, finish, ghost and emulated touch views below. Tests exercise keyboard focus, simultaneous pedals and steering, pointer cancellation, blur, orientation change, quality and retry. |
| AC5 | The matched active runs below compare the same inputs and shader at two resolutions. [Source selection and tradeoffs](../../experiments/horizon-circuit/README.md#research-and-credits) accompany the measurements. |
| AC6 | The local workflow runs the established suites and the new Rust and browser checks. The workflow packages the whole built tree on main. Remote PR head review, Actions status and post-merge publication are separate release steps. |

## Driving sequence

![Sunlit coast](lap-104.jpg)
![Near view of the coupé](detail.jpg)
![Second lighthouse](lap-459.jpg)
![Climbing to the summit bend](lap-692.jpg)
![Lap result](finish.jpg)
![Ghost pulling away](ghost.jpg)

At 100 ms spacing, [before](lap-103.jpg), [middle](lap-104.jpg) and
[after](lap-105.jpg) show motion of the road and verge past the chase
camera. The centre stripe, reflected light and car stay distinct. No
history trails or major geometry breaks were apparent in these samples.
Narrow rail edges and tree silhouettes can alias at Eco resolution. Fine
softens those edges. The cliff faces and pines are deliberately faceted,
and distant headlands are a procedural backdrop. The car shadow approximates
contact and cast direction. It cannot reproduce the detailed wheel outline.

[Portrait steering](portrait.jpg) · [Landscape braking](landscape.jpg)

## Active replay measurements

Chromium from Playwright 1.66.0 on macOS arm64 reported vendor Google,
architecture **SwiftShader**. These are software results. Touch and the
390 × 780 viewport are emulated. There are no hardware GPU or phone
measurements here. [Raw results](benchmark.json) include the common
trajectory and resource estimates.

The comparison uses seed 17, the same fixed car, a standing start and the
same feedback controller in every run. After countdown the harness advances
12 physics ticks per submitted frame, warms up for 45 frames, then samples
90 active frames (race time 4.5–13.5 seconds). Presentation runs on the
browser's actual animation scheduler. The final tick, gates, progress,
speed, offset, heading, lateral velocity, yaw rate and steering agree
exactly across all five runs. The final speed is 44.30 m/s at gate 3.
The full submission path bypasses frustum and distance rejection with
the same mesh, lighting and shader as the culled path.

All timings are milliseconds, shown as median / p90 / p95.
The GPU column measures the single active render pass using optional
timestamp queries. The static light map is built at startup. Asynchronous
query collection skips busy readbacks, so the sample counts differ.
The CPU columns measure the WASM call plus state copy and command
encoding through submission. Zero denotes an interval below clock precision.

| Eco resolution and workload | Frame interval | CPU simulation | CPU encoding | GPU pass | GPU samples | Median world triangles | GPU MiB |
| --- | --- | --- | --- | --- | ---: | ---: | ---: |
| 640 × 360 full | 16.7 / 33.3 / 33.4 | 0 / .1 / .1 | .1 / .1 / .2 | 17.29 / 18.50 / 18.62 | 26 | 201,304 | 40.2 |
| 640 × 360 culled | 16.7 / 16.7 / 16.7 | 0 / .1 / .1 | .1 / .1 / .2 | 10.38 / 12.99 / 13.58 | 87 | 49,624 | 40.2 |
| 832 × 468 full | 16.7 / 33.4 / 33.4 | 0 / .1 / .1 | .1 / .1 / .2 | 22.12 / 23.93 / 24.66 | 23 | 201,304 | 41.4 |
| 832 × 468 culled | 16.7 / 16.7 / 16.8 | 0 / .1 / .1 | .1 / .1 / .1 | 14.59 / 16.47 / 17.74 | 30 | 49,624 | 41.4 |

Culling removed about 75% of submitted triangles at the median. The
median pass cost fell by about 40% and 34% respectively. Median frame
interval stayed at 16.7 ms while the long tail shortened. Browser
scheduling, queued work and software rasterization affect these numbers.

**Mobile Auto** finished at 351 × 702 with 4× MSAA. The mixed-resolution
sample had 16.7 / 33.4 / 33.4 ms frame intervals, 0 / .1 / .1 ms simulation,
.1 / .1 / .1 ms encoding and 19.24 / 31.08 / 32.08 ms GPU time (23 samples).
Median world submission was 33,688 triangles. The final GPU estimate was
46.9 MiB. Auto trades resolution for responsiveness under sustained load.

GPU estimates count indexed meshes, one 2048² depth map and current
render targets including multisampling at four bytes per colour or depth
sample. WASM linear memory at initialization was another 49.6 MiB. Driver
overhead, additional swap images and browser allocations are excluded.
