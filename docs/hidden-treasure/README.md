# The Hidden Treasure · direct touch

See the [direct touch report](touch.md) for #29. The following #27
captures and measurements document the earlier interaction.

## Placement and recovery evidence for #27

Follow the [play guide](../../experiments/hidden-treasure/README.md) for controls,
safety, placement thresholds, coordinate conventions, rendering and compatibility.
All pictures below are rendered WebGPU **preview** frames from Chromium.
The parlor, furniture and light are simulated.

## Reproduce from the checkout

Run `npm ci`, `npm run build` and `npm test` with the gallery's pinned
toolchains. For the dedicated checks after building, use `npm run test:treasure`.
[Playwright](../../tests/treasure.js) writes screenshots and a timing report
to `evidence/treasure/`. The [XR harness](../../tests/treasure-xr.js) supplies
deterministic poses, hit tests, synthetic depth, reset events and texture
descriptors. It runs the built route's actual WebAssembly, UI, GPU pipelines
and picking on an isolated browser device. CI includes it via `npm test`
and uploads evidence against the tested SHA. Preserve the SHA alongside
these results when reporting the checked commit.

## Play and capture checks

| Place | Pass | Discover | Complete |
| --- | --- | --- | --- |
| ![Coffer and edit controls beside the sofa](placing.jpg) | ![Neutral handoff without placements](handoff.jpg) | ![Open chest and progress](discovery.jpg) | ![Completed round](complete.jpg) |

| Looking past the sofa | Opening the coffer |
| --- | --- |
| ![A sliver of brass at the simulated sofa edge](partial.jpg) | ![Raised jewel and gold sparks](opened.jpg) |

[Landscape controls after placement](landscape-placing.jpg) show the same
editing tools at 800 × 390. The 390 × 800 and 800 × 390 touch runs both
placed two chests, moved, undid, removed, restored, handed off, orbited
behind the sofa, collected both, replayed and placed by keyboard. The
button checks also cover 320 × 640, 360 × 740, 760 × 370, 915 × 412 and
1200 × 760. Controls exercised by the layout check had at least 44 px
touch targets. The harness checked permission denial, missing hit tests,
device loss, cleanup and the opaque cover over retained projections.

## Placement comparison

On 2026-12-21 the [motion fixture](../../tests/treasure-motion.js) drove
Chromium with the built experiment at `8f81c02` and the revised build.
The baseline was already in Hide before measurement. Its extra setup
time is excluded. To repeat on a baseline build, load its route with
`installXR` from the current harness, then call `motion(page, true)`.
The normal suite calls `motion(page)` on the current build.

| Fixture FPS | Version | First enabled (ms) | Place state changes | Horizontal RMS (mm) | Successful taps |
| ---: | --- | ---: | ---: | ---: | ---: |
| 30 | Baseline | 33 | 8 | 18.74 | 1/4 |
| 30 | Revised | 33 | 1 | 11.37 | 4/4 |
| 60 | Baseline | 17 | 25 | 18.56 | 1/4 |
| 60 | Revised | 0 | 1 | 6.38 | 4/4 |

[Baseline trace](baseline.json) and [revised trace](motion.json) rows give
fixture milliseconds since the first observation, hit X in mm and enabled
reticle X in mm (null when unavailable). The first second holds aim with
26 mm lateral, 8 mm vertical and 14 mm longitudinal oscillations. The second
sweeps at 0.52 m/s. The normal varies by 0.16 radians, every ninth frame
includes a rejected first hit and every seventeenth drops out. RMS uses
enabled samples in the stationary second. State changes include first
acquisition. The four separate trials move 2 cm, 6 cm, lose one hit or
move 8 cm on the confirmation frame. These use the no-depth path without
anchors. The fixture drains queued graphics work before the tap trials
because its virtual frame clock can run ahead of the GPU. First-enabled
times exclude browser permission, real tracking startup and wall-clock
shader compilation. Cold starts can vary by a frame.

## Depth, timing and recovery

[Recorded results](results.json) use synthetic poses and sensor data with
the production DOM, WASM, WGSL, projection array slice and readbacks.

* **AC1.** Place was the first action after entry and replay. The hunt
  kept the same session and local space through handoff. Missing or slow
  depth permitted placement while probing. The harness held a successful
  probe past the deadline and confirmed no later change of mode. A second
  path finished hiding early. Unsupported usage, absent grants, missing
  frames and all-zero frames produced playable no-depth hunts.
* **AC2–3.** The ring survived a 3.1 m hit viewed at 0.45 radians with
  0.27 radians of normal tilt and a wall result first. A nearer wall,
  foreground depth and a floating hit over distant depth were rejected.
  Valid placement survived ±44 mm depth variation, every seventh texel
  invalid and a central 8 × 8 hole. With three real reads released in
  reverse order, one missing hit, 6 cm movement and an extra 40 ms delay,
  the tap committed within 1 mm of the frozen ring in 45.5 ms of browser
  time. A changed surface, blocker, lost viewer or reset canceled pending
  placement. The test checks 150 ms hit retention and expiry by 240 ms,
  plus placement on a simulated tabletop 74 cm above the floor.
* **AC3.** CPU float32, unsigned-short and luminance-alpha, GPU r16uint
  and r32float ran. At 256 × 208 in a 320 × 256 texture with 128 × 104
  depth, the chest had 1,093 visible pixels in each half. With a 0.42 m blocker
  the counts fell to 0 on the left and 1,015 on the right. Displacing the
  depth camera by 16 cm hid the remainder. Local holes, moving blockers and disordered readbacks
  could not collect through a real-depth veto. Overall depth loss during
  a hunt froze time without downgrading occlusion.
* **AC4.** Missing or emulated viewers, 12 cm anchor drift, oscillating
  poses and interruptions paused play. Recovery with alternating ±14 mm anchor error and
  ±20 mm viewer motion retained progress.
  A known reset with translation (1, 0.2, −0.5) m and yaw 0.81 rad restored
  X within 1 mm and yaw within 0.001 rad. After an unknown reset to
  (−1, 0.3, 0.7) m and −1.2 rad, previously tracked anchors restored the
  remaining chest within 1 mm. Manual relocalization retained the score.
  Without anchors or a reset transform, retry kept positions concealed
  and New round returned to placement. Tests include late and rejected
  anchors, undo across reset, and recovery with depth disabled.
* **AC5–6.** See the touch runs above and the build instructions. The
  evidence is from local Chromium. No Android device appeared in ADB
  for #27. Physical floor and tabletop use, handoff and room recovery
  remain unverified. CI and publication require separate checks.

## Ray comparison and cost

| 12 shadow rays | Diagnostic rays off |
| --- | --- |
| ![Traced shadow and jewel highlights](rays-on.jpg) | ![Contact falloff only](rays-off.jpg) |

Chromium 160.0.8195.19 on macOS used Google SwiftShader
with `--enable-unsafe-webgpu --use-angle=swiftshader --enable-unsafe-swiftshader`.
The 960 × 640 preview rendered one closed chest from the same camera.
The test rotates the draw order within each set of three budgets. It discards
six warmup sets and averages 24 draws per setting, awaiting animation frames
and readback. CPU measures scene submission in JS, GPU timestamps
cover the render pass, and interval includes scheduling and readback.

| Shadow rays | Interval (ms) | FPS | CPU (ms) | Software GPU pass (ms) | Median paired GPU difference (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 49.99 | 20.00 | 0.075 | 36.40 | +0.00 |
| 2 | 50.02 | 19.99 | 0.092 | 37.14 | +0.74 |
| 12 | 49.98 | 20.01 | 0.079 | 39.52 | +3.04 |

The last column gives the median difference from rays off within each
matched set. Individual draws include scheduling noise. These short
software-renderer samples do not predict the frame rate in AR.

## Earlier Pixel 7a observations for #25

Android 17, Chrome 159.0.8154.107, WebGPU adapter architecture `valhall`.
The local build ran over loopback through temporary ADB reverse forwarding.
No Chrome flags or permissions were changed. Existing experimental flag
settings were not independently established. No camera captures or maps
were saved.

* The initial checks reported WebGPU, immersive AR, XRGPUBinding and
  XRFrame CPU depth support. The binding had no GPU depth getter.
* One **Start AR** attempt on an earlier build that required depth reached
  the live session. Enabled features were
  viewer, local, webgpu, dom-overlay, hit-test, depth-sensing, anchors
  and light-estimation. Chrome selected cpu-optimized unsigned-short.
  The game had not reached stable tracking at the 4.5 s observation.
  A later check on that build stayed on the start screen with zero XR frame callbacks
  over nine seconds. The cause was not established.
* A separate phone **preview** sample at 767 × 1368 with one chest and
  six rays averaged 16.65 ms interval (60.1 FPS), 0.67 ms CPU submission
  and 10.21 ms GPU render pass over 26 intervals after warmup. This was
  an implementation-time sample before final material refinements.
* The final optional-depth negotiation was exercised with fixtures.
  No physical room was traversed. Real furniture clipping, sensor quality,
  physical handoff and recovery on the phone remain unverified. Synthetic
  results establish the application contract only.

After merge and Issue closure, follow the [publication checks](../../README.md#validation-and-publication)
against the deployed HTTPS route. Repeat physical play with an available
capable browser, including direct floor and tabletop placement and a safe camera interruption.
