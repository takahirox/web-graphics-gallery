# Driving The Horizon Circuit · #19

These historical captures use the HUD from #19. See the [updated driving view and measurements](polish.md) for #21.

[Driving guide](../../experiments/horizon-circuit/README.md) ·
[New lap and ghost](arcade.mp4) · [Original run](lap.mp4) · [Same keyboard inputs before and after](slides.mp4) ·
[Portrait drift](thumbs.jpg) · [Landscape drift](wide.jpg)

Hold Gas through the countdown. Steer across the two arrows without lifting.
At speed, slide up to Drift for a tighter arc and back to Gas to settle the
car. The left half of the comparison movie shows the first release. Both
runs hold W, add D and Space for 550 ms, release those two keys and later
countersteer with A. The delayed correction deliberately tests the shoulder
and barrier. The movie shows 52 successive Fine frames at 50 ms intervals.

## Input diagnosis

The [Pointer Events capture rules](https://www.w3.org/TR/pointerevents3/#pointer-capture)
explain why crossing into the next button can keep delivering moves to the
first one. A Chromium trace at 390 × 780 showed the following results.
[Captured event traces](contacts.json) include the pointer IDs and visible buttons.
Masks are Gas 1, Brake 2, Left 4, Right 8 and drift 16. The old harness reads
the mask sent to WASM. The new harness reads it back from WASM telemetry
slot 23. Speed and lateral offset come from the simulation in both builds.

| Contact change | Old mask | New mask | Old / new m/s |
| --- | ---: | ---: | ---: |
| Hold Gas through countdown and two seconds of driving | 1 | 1 | 16.70 / 17.88 |
| Add left | 5 | 5 | 18.30 / 19.67 |
| Same finger slides to right | 5 | 9 | 19.73 / 21.38 |
| Lift steering only | 1 | 1 | 21.28 / 23.06 |
| Press right again | 9 | 9 | 22.78 / 24.63 |
| Lift Gas only | 8 | 8 | 16.70 / 23.94 |
| Lift last finger | 0 | 0 | 15.25 / 23.38 |

The old left highlight persisted after the slide. At the second right press
the old car was 5.32 m left of centre. It hit the rail on the next sample.
Gas remained set until the pedal contact ended in this trace. The precise
cause of the reported intermittent loss on the owner's phone remains
unknown. In particular a rail penalty or gravel drag can reduce speed even
while the pedal stays down.

The regression drives real Chromium CDP touches with separate IDs. It checks
each stepped frame for both mask and highlight through the countdown, slow
and fast slides, neutral, steering capture release, repeated contacts,
two Gas fingers, keyboard overlap, drift, independent pedal release and
braking. CDP cancels the entire gesture, so one additional cancellation is
injected as a PointerEvent. Visibility loss is simulated. The test checks
actual acceleration before the drift, lateral velocity during it and
deceleration under braking. It also exercises rotation, Settings, pause,
resume, retry, and scrolling. A browser-wide cancellation releases all
cancelled contacts. There is no timed throttle latch.

Playwright WebKit 27.2 reported an Apple adapter and ran the game with
synthetic pointer events (1, 5, 9, 25, 17, 0). Headless Firefox 162.0 showed
the no-adapter message. Neither run supplies native multi-finger evidence.
There was no physical iOS or Android device test.

## What changed on the road

[Marco Monster's treatment of slip](https://rsms.me/etc/car-physics/)
informed the use of distinct travel and body directions and rear-axle
motion. [Implementing Racing Games](https://www.gamedeveloper.com/design/implementing-racing-games-an-intro-to-different-approaches-and-their-game-design-trade-offs)
motivated directly limiting the turn radius and letting drift tighten it.
The original high-speed steering falloff, shared traction budget and
speed-dependent yaw damping combined to make a full-lock corner too wide.
At 40 m/s, the old lock target was 0.048 rad and the damping coefficient
was 4.7/s. Peak road curvature is 0.01014/m near 2,279 m, a radius of
98.6 m. Following it at 40 m/s needs 16.2 m/s² even before acceleration.
The original total budget was 15.5 m/s².

The probe starts on the grid at each speed and holds Gas and Right.
Each cell gives old / new. Turn rate is sampled at 150 ms and 500 ms.
The radius proxy divides the reported speed by the turn rate at 500 ms.
The original model reports forward speed and body yaw, the new one ground
speed and travel yaw. Release time measures the first return below 0.05
rad/s and 0.5 m/s lateral speed after releasing steering while holding Gas.

| Initial m/s | 150 ms rad/s | 500 ms rad/s | 500 ms speed m/s | Radius m | Release ms |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 15 | .484 / .381 | .681 / .585 | 18.12 / 18.66 | 26.6 / 31.9 | 391 / 208 |
| 30 | .229 / .341 | .429 / .529 | 32.20 / 32.31 | 75.0 / 61.1 | 433 / 200 |
| 40 | .142 / .316 | .273 / .491 | 41.46 / 41.34 | 151.7 / 84.2 | 483 / 200 |
| 50 | .094 / .291 | .182 / .454 | 50.59 / 50.31 | 277.6 / 110.9 | 500 / 191 |

The softer initial turn at 15 m/s buys time to correct after launch.
Adding Space at 40 m/s produces 1.14 / 12.91 m/s of lateral motion at half
a second, a 140.4 / 66.7 m radius proxy and 40.02 / 40.66 m/s of speed.
Release takes 466 / 441 ms. Drift changes the velocity path, grip cost,
wheel angle and projected width at the rail. The chase view follows most
of the travel direction so that the exit remains visible.

A second probe holds Gas for an entire lap and chooses Left, Right or
neutral every 200 ms from the same feedback rule. It crossed 24 gates
legally in 100.02 / 68.97 s. Contacts (new episodes separated by the
half-second impact indicator) fell from seven to one. Time on gravel fell
from 21.76 to 0.78 s. In 130 m windows centred on 450, 1,420 and 2,279 m,
peak absolute offset dropped from 1.38, 1.84 and 7.11 m to 0.43, 0.79
and 4.95 m. Only the old car hit the rail in the last window. The road
geometry is unchanged. These runs measure consistency under coarse input.
A player still has to choose the line and brake for the tightest bends.

## Tyres and lighting

[Connected skid sections](https://www.bonecrackergames.com/demos/RCCP/New6/Documentation/10_ground_materials.html)
informed the fixed queues. Every third simulation tick, project both rear
tyres (±0.91 m across, 1.38 m aft) to the local banked road. A rear lateral
speed estimate above 1.6 m/s starts smoke, reaching full intensity at
6.6 m/s. The gravel test is per wheel. Gravel emits ochre dust above 3 m/s
and breaks the mark strip. The road ribbons sit 19 mm above the sampled
surface and fade by 4.8 s. Each side starts a fresh strip after a break.
Only the live car emits. Pause freezes ages, and retry and recovery clear
the queues.

[GPU Gems on particles](https://developer.nvidia.com/gpugems/gpugems3/part-iv-image-effects/chapter-23-high-speed-screen-particles)
and [PowerVR overdraw guidance](https://blog.imaginationtech.com/improving-particle-systems-on-powervr/)
informed the translucent pass. A single instanced draw uses 48 bytes per
quad, ribbons first, then puffs in birth order. The vertex shader expands
and advects puffs with wheel velocity and wind. Two noise scales soften
the edges. Depth testing against opaque geometry, disabled particle depth
writes and a near-camera fade keep the chase view clear. This is an
approximation. Translucent intersections can clip, especially on reversing
through a plume. There is no depth copy or full-screen compositing pass.

At most 384 segments and 96 puffs occupy 23,040 bytes of GPU vertex
storage. Single-sample Eco and reduced Auto submit at most 192 segments
and every second puff, fading by 0.8 s instead of 1.2 s. The CPU keeps
bounded queues and packs live instances. This keeps the emission clock
independent of RAF, even when one frame spans many physics ticks. No
compute compaction or synchronous GPU readback is needed at this scale.

## Measurements

Chromium from Playwright 1.66.0 on macOS arm64 reported Google SwiftShader.
These are software measurements. The Auto viewport emulates a 390 × 780
phone. [Measurement data](measurements.json) includes sample counts, draw
counts, trajectory endpoints for the active laps and estimated GPU storage.

The first four runs use 640 × 360, single sampling, the chase camera,
45 warm-up frames and 90 measured frames at two simulation ticks per frame.
The sequence holds Gas throughout and goes straight, left, right, then
drifts right and left. Original uses both old modules. Matched runs the new
WASM trajectory with the original renderer. The harness checks all 90
vehicle samples against current and capacity. Current peaked at 52 ribbon
segments and 26 puffs. Capacity repeats visible contacts to force the full
384 + 96 draw budget during the slide, excluding the test data replication
from CPU timings. Before emission it submits empty instances. The test
does not write to the live game's storage.

The remaining runs drive the production HUD, WASM and renderer. They use
the same feedback rule at 12 simulation ticks per frame from race time
4.5 to 13.5 s, following 45 warm-up frames. Routes differ between handling
revisions. Auto sizes below are the **final** internal dimensions. Auto
changed sampling and size during the run. Compare the fixed views for cost.

All values are median / p90 / p95 milliseconds. Frame measures real RAF
spacing. Pass is the timestamped WebGPU render pass. Asynchronous profiling
skips busy readbacks. Sim includes WASM preparation and encode covers
command submission. Zeros are below the browser timer resolution.

| Run | Frame | Pass | Sim | Encode | Pass samples |
| --- | --- | --- | --- | --- | ---: |
| original | 16.70 / 16.70 / 16.80 | 13.61 / 14.36 / 14.51 | 0.00 / 0.00 / 0.10 | 0.10 / 0.10 / 0.10 | 90 |
| matched | 16.70 / 16.70 / 16.70 | 13.64 / 14.70 / 14.90 | 0.00 / 0.00 / 0.10 | 0.00 / 0.10 / 0.10 | 86 |
| current | 16.70 / 16.80 / 16.80 | 13.42 / 14.28 / 14.74 | 0.00 / 0.00 / 0.10 | 0.10 / 0.10 / 0.10 | 80 |
| capacity | 16.70 / 16.70 / 16.80 | 15.55 / 18.87 / 19.36 | 0.00 / 0.00 / 0.10 | 0.00 / 0.10 / 0.10 | 55 |
| original Eco 640×360 | 16.70 / 16.70 / 16.80 | 10.52 / 11.69 / 12.43 | 0.00 / 0.10 / 0.10 | 0.00 / 0.10 / 0.10 | 86 |
| original Eco 832×468 | 16.70 / 16.70 / 33.30 | 15.03 / 16.81 / 17.06 | 0.00 / 0.00 / 0.10 | 0.00 / 0.10 / 0.10 | 24 |
| original Auto 351×702 | 16.70 / 33.40 / 33.40 | 19.47 / 27.42 / 29.06 | 0.00 / 0.10 / 0.10 | 0.00 / 0.10 / 0.10 | 23 |
| current Eco 640×360 | 16.70 / 16.70 / 16.80 | 10.23 / 11.50 / 13.44 | 0.00 / 0.10 / 0.10 | 0.00 / 0.10 / 0.20 | 84 |
| current Eco 832×468 | 16.70 / 16.70 / 16.80 | 14.60 / 16.99 / 17.12 | 0.00 / 0.10 / 0.10 | 0.00 / 0.10 / 0.10 | 24 |
| current Auto 312×624 | 16.70 / 33.30 / 33.40 | 8.62 / 30.25 / 32.59 | 0.00 / 0.10 / 0.10 | 0.10 / 0.10 / 0.10 | 37 |

The matched and current pass medians were within 0.23 ms in this run.
The difference is small enough to avoid a speedup claim. Stacking effects
raised pass p95 to 19.36 ms. In the last 35 frames the capacity frame p95
reached 33.2 ms against 16.8 ms for current. This is why single-sample
quality cuts emission and expiry. Estimated 640 × 360 GPU allocations
increased from 42,154,192 to 42,177,232 bytes for meshes, render targets,
shadow map and trails, excluding driver overhead. Both WASM heaps reported
52,035,584 bytes. No phone frame rate follows from these figures.

## Game and release checks

The full local gallery suite passed with the pinned build. All 13 Horizon
Rust tests passed, including straight return, both steering directions,
controlled entry and regrip, rail separation, trail expiry, replay
reconstruction, invalid gates and equal fixed-step outcomes from 10 to
144 Hz. The browser driver finished in 10,205 ticks
([1:25.042](finish-v2.jpg), original 1:24.967). It brakes for corners,
unlike the full-throttle probe. Replay reload, ghost visibility, invalid
runs, untouched v1 storage, corrupt v2 input, camera, keyboard focus,
device destruction, missing WASM, unsupported WebGPU and gallery return
were exercised. The tests also accelerate and pause under ordinary RAF.

Frame inspection covered both thumb layouts, near and chase cameras,
high-speed bends, the paired slide, contact and return to asphalt, finish
and ghost. The rear steps out visibly while the horizon stays readable.
Two dark paths form under the tyres and the pale smoke separates from the
ochre shoulder dust. The impact cue clears as the car comes off the rail.
Fine smooths the road edges. Thin rails and distant foliage can still
shimmer in Eco. These were automated inputs with visual inspection.

## Reproduction

Use the [pinned toolchains](../../README.md#build-and-run) and a full clone
including the original main commit. From the repository root, build both
snapshots for local study. The normal clean build removes the comparison
route. Only the three gallery routes belong in a publication build.

```sh
npm ci
npx playwright install --only-shell chromium
npm run build
npm test
bash tests/horizon-handling.sh

mkdir -p evidence/original-src
git archive e8a85a0 experiments/horizon-circuit scripts/horizon-cargo.sh | tar -x -C evidence/original-src
bash evidence/original-src/scripts/horizon-cargo.sh build --release --locked --target wasm32-unknown-unknown
cp -R evidence/original-src/experiments/horizon-circuit/site dist/baseline
cp evidence/original-src/experiments/horizon-circuit/target/wasm32-unknown-unknown/release/horizon.wasm dist/baseline/
node tests/horizon-trace.js baseline
node tests/horizon-trace.js
node tests/horizon-study.js
npm run benchmark:horizon -- --baseline
npm run benchmark:horizon
node tests/horizon.js --demo
ffmpeg -framerate 10 -i evidence/horizon/frames/%04d.jpg -c:v libx264 -pix_fmt yuv420p \
  -crf 31 -movflags +faststart evidence/horizon/arcade.mp4
node tests/horizon.js --slides
ffmpeg -framerate 20 -i evidence/horizon/before/%03d.jpg -framerate 20 -i evidence/horizon/drift/%03d.jpg \
  -filter_complex hstack -c:v libx264 -pix_fmt yuv420p -crf 24 -movflags +faststart evidence/horizon/slides.mp4
npx playwright install webkit firefox
node tests/horizon-engines.js
npm run build
```

The harness writes screenshots, per-frame slide traces, study samples and
benchmark JSON to `evidence/horizon/`. The optional WebKit and Firefox
check permits an explicit unavailable-adapter result. The required
Chromium suite requires working WebGPU and a moving canvas.
