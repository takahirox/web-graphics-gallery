# The Hidden Treasure · validation for #25

Follow the [play guide](../../experiments/hidden-treasure/README.md) for controls,
safety, calibration, coordinate conventions, rendering and compatibility.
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
| ![Ring and coffer beside the sofa](placing.jpg) | ![Neutral handoff without placements](handoff.jpg) | ![Open chest and progress](discovery.jpg) | ![Completed round](complete.jpg) |

| Looking past the sofa | Opening the coffer |
| --- | --- |
| ![A sliver of brass at the simulated sofa edge](partial.jpg) | ![Raised jewel and gold sparks](opened.jpg) |

The live [Issue #25](https://github.com/takahirox/web-graphics-gallery/issues/25)
requires playable immersive AR when optional depth is unavailable.
The following observations are from local checks on 2026-12-20. See
[recorded measurements](results.json) for the browser, adapter, flags and
pixel counts.

| Criterion | Check and result |
| --- | --- |
| AC1 | Clean install, build and gallery suite passed. The fifth card's relative link and rendered thumbnail decode. Prior route tests still run. No external response is accepted by the new browser test. |
| AC2 | The 390 × 800 touch run placed two chests, moved, undid, removed, restored, handed off, orbited behind the sofa, collected both, replayed and placed by keyboard. The XR fixture retained the identical session and local space across handoff. Hidden controls and an empty draw list were checked. |
| AC3 | Actual WebGPU readback from array slice 1, viewport (24, 20) at 256 × 208, with a 128 × 104 depth image. The 0.85 m view against 3.2 m depth produced 1,093 nontransparent pixels in each half. A 0.42 m blocker on the left gave 0 left and 1,015 right. Moving the depth camera 16 cm right or shifting normalized UV hid the remaining sliver. Full near depth suppressed even the opening effect. A central hole, out-of-range chest at 2.1 m and a tap followed by an occluder all failed to collect. CPU float32, unsigned-short and luminance-alpha and GPU r16uint and r32float ran. |
| AC4 | Emulated and missing viewer poses, missing anchor, 12 cm drift, visibility, 250 ms stale depth, null depth and all-zero samples stopped play. A visibility change interrupted an outstanding GPU pick. Four healthy frames still rendered no chest and added no elapsed time. By eight frames the remaining chest was selectable. A reset with 0.81 rad yaw and (1, 0.2, −0.5) m translation restored the anchored X coordinate within 1 mm and yaw within 0.001 rad. |
| AC5 | Unknown reset entered landmark-only recovery with one collected item. Duplicate points and swapped marks were rejected. Retrying with 5 mm input noise after a −1.2 rad rotation and (−1, 0.3, 0.7) m translation restored the remaining chest with 1.91 mm horizontal error and recreated its anchor. Rust also checks collinearity, symmetry, height mismatch, offset composition and distance preservation. Re-entry required alignment. Replay, cancellation, reference-only play, deletion, hit-source cleanup and device destruction passed. |
| AC6 | Fixed-view ray comparison below. The partial view clips at the upholstery edge. Highlights change on the jewel and the projected shadow follows the virtual light. The 1.9 s reveal emits a finite burst. Low sample counts can show stepped shadow edges. Synthetic interval sequences drove the adaptive budget down to 2 and back up to 12. |
| AC7 | Covered missing WebGPU, unavailable binding, permission denial, missing required hit tests, unavailable optional anchors, depth and light probe, and at least 44 px targets on exercised XR buttons. Preview checks cover control size and overlap from 320 × 640 through 1200 × 760, including landscape. Physical-device limits are recorded below. |

### Depth availability and delayed confirmations

The XR harness exercised 15 startup cases that selected no-depth AR.
These included unsupported depth usage, a missing grant, missing frames,
all-zero samples, an invalid patch projecting across the eye plane and invalid columns 0, 60
and 120 with a 5 cm horizontal sensor offset. The three columns left most
raw samples valid but their projected uncertainty covered the viewer.
In all 15 cases the harness used an XR projection layer, marked three
points, placed a chest, switched players, recovered from a missing pose and
an unknown reset, collected against a synthetic foreground blocker and
replayed. It verified the setup warning and that sensor reads stopped.

In an established hunt, both projection failures paused the clock for
12 frames, canceled a pending collection and kept the layer clear through
four fresh frames. By eight fresh frames the chest was selectable again.
Removing depth for 120 frames (3.6 s) also froze the clock and preserved
depth-enabled mode.

For AC3, `npm run test:treasure` held the first GPU result in two runs,
one invalid and one healthy, then supplied missing depth every 30 ms.
Sensor reads stopped after the three-second sampling window. The game
was still waiting at 3,240 ms of fixture time and selected no-depth AR
at 3,270 ms, the first frame past the 250 ms grace period. The survey
was ready by 3,540 ms with the result still held. Releasing either result
left the mode unchanged and the pending count at zero.
The refreshed `xr` section of [results.json](results.json) includes these
runs as `stalledInvalid` and `stalledHealthy`. The preview measurements
come from the earlier run on the same adapter.

After 99 missing frames at 30 ms intervals, the harness delayed one healthy
GPU result until missing frames crossed the startup deadline. The session
enabled depth on receipt, stayed paused during loss and allowed surveying
once depth stabilized. For placement, initial calibration and manual recovery,
the harness delivered three results in order 1, 3, 2. An invalid depth patch,
a missing hit or a 6 cm shift on frame 3 canceled the tap in each case.
Chest, landmark and live anchor counts stayed unchanged until confirmation.

## Ray comparison and cost

| 12 shadow rays | Diagnostic rays off |
| --- | --- |
| ![Traced shadow and jewel highlights](rays-on.jpg) | ![Contact falloff only](rays-off.jpg) |

Chromium 160.0.8195.19 on macOS 27.2.1 arm64 used Google SwiftShader
with `--enable-unsafe-webgpu --use-angle=swiftshader --enable-unsafe-swiftshader`.
The 960 × 640 preview rendered one closed chest from the same camera.
The test rotates the draw order within each set of three budgets. It discards
six warmup sets and averages 24 draws per setting, awaiting animation frames
and readback. CPU measures scene submission in JS, GPU timestamps
cover the render pass, and interval includes scheduling and readback.

| Shadow rays | Interval (ms) | FPS | CPU (ms) | Software GPU pass (ms) | Median paired GPU difference (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 33.30 | 30.03 | 0.121 | 25.43 | +0.00 |
| 2 | 33.35 | 29.98 | 0.133 | 26.08 | +0.57 |
| 12 | 36.12 | 27.69 | 0.104 | 29.68 | +3.97 |

The last column gives the median difference from rays off within each
matched set. Individual draws include scheduling noise. These short
software-renderer samples do not predict the frame rate in AR.

## Connected Pixel 7a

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
capable browser, including a safe camera interruption and the landmark path.
