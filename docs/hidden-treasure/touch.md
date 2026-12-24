# Direct touch in The Hidden Treasure · #29

[Play guide](../../experiments/hidden-treasure/README.md) ·
[Recorded XR fixture taps](touch-trace.json) ·
[Prior placement and recovery checks](README.md)

## Browser evidence

Chromium 160.0.8195.19 on macOS ran WebGPU through SwiftShader. The images
show the simulated preview. The XR checks used the production overlay,
WebAssembly, rendering, picking and anchors code with synthetic XR inputs,
poses, textures and sensor data. ADB listed no connected device. There was
no physical-room, Android Chrome or Pixel 7a run.

![Landscape preview with two off-center chests and no targeting UI](touch-hunt.jpg)

[Portrait preview during the first discovery](touch-discovery.jpg)

Run `npm ci`, `npm run build`, `npm run test:treasure` and `npm test`.
[Preview tests](../../tests/treasure.js) write captures, actual coordinates,
GPU timings and the tap trace under `evidence/treasure/`. Record the tested
Git SHA alongside the run. The checked-in trace is a sample from the
[direct input test](../../tests/treasure-touch.js). Times include Playwright
touch delivery and the following synthetic frame, after shader warmup.
These measurements vary with host load.

| Check | Observed result |
| --- | --- |
| AC1 · Floor | At 390 × 800 CSS pixels, DPR 2.5, taps at (68, 400), (179, 400) and (290, 400) committed X = −0.42, 0 and +0.42 m at floor height. A short native input ended before the next frame. Its first candidate was steep. The second supplied support. Select, move, undo, remove and restore preserved three anchors. |
| AC1 · Table | At 800 × 390 without transient subscriptions or depth, (624, 234) used the local offset ray. A delayed subscription expired, a wall failed and a later valid hit after an empty frame committed (0.45, 0.74, 0.20) m. The test independently intersects the requested ray with the tabletop. |
| AC2 · Hunt | No hit-test reads during the three-chest hunt. The right chest opened first, then the left after 4.5 cm of camera motion during readback. The middle chest remained for last. Background, repeat and out-of-range taps scored nothing. The no-depth tabletop chest opened at (656, 195). |
| AC3 · Depth | With a partial blocker, color readback had 0 nontransparent pixels on the left and 389 on the right. (315, 400) was blocked and (318, 400) scored once. Those taps sample columns 230 and 232 in a 256 × 208 viewport starting at (24, 20). A second viewport starting at (48, 4) tested a displaced depth camera. |
| AC4 · Timing and routing | The three placements took 20, 120 and 180 ms. The exposed edge took 184 ms including an injected 45 ms wait. AR confirmation expires 250 ms after release. Native cancellation, pointer cancellation, drag, pinch and overlay controls produced no extra action. |
| AC5 · Continuity | Both preview orientations exercised edits, private handoff, two discoveries, completion, replay and keyboard placement. The XR suite also covers automatic tracking recovery, stale depth, reference resets, late GPU results and session cleanup. |

The [longer regression harness](../../tests/treasure-xr.js) separately feeds
a synthetic continuous contact for the earlier noisy support traces and
samples a fixed diagnostic pixel to monitor concealment during recovery.
These probes are confined to tests. The 30 and 60 Hz sweeps retained all
four releases each, with horizontal RMS errors of 11.4 and 6.4 mm.

## Runtime assumptions

[MDN compatibility data for XRSession](https://github.com/mdn/browser-compat-data/blob/main/api/XRSession.json)
lists transient hit tests for Chrome with Android mirroring desktop.
[The WebGPU binding entry](https://github.com/mdn/browser-compat-data/blob/main/api/XRGPUBinding.json)
lists a flag for Chrome. The game checks binding and session support at
runtime. Per the [overlay event model](https://immersive-web.github.io/dom-overlays/)
pointer and XR events can arrive independently. The pointer owns completion
even when native input provides the hit. See the [hit test API](https://immersive-web.github.io/hit-test/)
and [WebGPU projection layer](https://immersive-web.github.io/webxr-webgpu-binding/)
for subscription and view lifetimes.
