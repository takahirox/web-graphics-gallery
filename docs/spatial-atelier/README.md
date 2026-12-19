# The Spatial Atelier · validation for #23

[Controls and implementation notes](../../experiments/spatial-atelier/README.md) ·
[Touch layout](touch.jpg) · [Editing on touch](touch-edit.jpg)

![Studio with the six-piece collection and picker](studio.jpg)

## Reproduce

Use the [gallery setup](../../README.md#build-and-run). Local validation used
Node 26.12.1, Rust 1.100.0, Emscripten 6.0.13-git, Playwright 1.66.0 and
Chromium 160.0.8195.19 on an Apple M4 Max running macOS 27.2.1. The build
has the same relative paths as Pages under `/web-graphics-gallery/`.

```sh
git rev-parse HEAD
npm ci
npm run build
npx playwright install --only-shell chromium
npm test
npm run benchmark:atelier
# Optional local measurement with full Chromium and the platform GPU
npx playwright install chromium
npm run benchmark:atelier -- --native
```

The implementation run used the assigned worktree on upstream
`3fe6cb1ff45bf586dbf2d623e51c4ef78558ffc8`. The node result identifies
the local commit. No PR or deployment existed for this run. Record the
actual PR head when rerunning the checks for review. CI retains the
generated `evidence/` directory in the artifact named for that head.

The clean install, build and full `npm test` passed locally. This included
20 Rust tests, six Node tests, the existing browser suites and the new
atelier suite. `bash scripts/atelier-cargo.sh clippy --locked -- -D warnings`
also passed. The local counterparts of the CI benchmark commands passed
for Fluid Laboratory, Horizon Circuit, the atelier and both the normal
and forced-rebuild cathedral cases.

- **Build and gallery.** Clean install and build succeeded. The fourth
  gallery card loaded its rendered cover and opened the studio. The browser
  suite checks same-base requests and HTTP errors. The Rust tests cover
  geometry, bounds, picking, capacity, history and anchor correction.
- **Interaction.** `npm run test:atelier` runs in the repository's
  SwiftShader Chromium configuration. It visits the gallery at 1060 × 710
  and a touch-emulated 390 × 800. The suite edits multiple pieces, checks
  movement, rotation, finish, deletion, undo, redo, reset, orbit, zoom,
  keyboard focus, help, control bounds and visible changes. The software
  adapter flags are confined to testing.
- **API contract.** [The fixture](../../tests/atelier-xr.js) substitutes
  XR session, binding, hit, anchor and sensor inputs before loading
  [the production bridge](../../experiments/spatial-atelier/site/xr.js).
  It records the adapter request, supplies the test adapter and exercises
  the production frame loop and per-eye WebGPU render passes with real
  texture arrays and readback. This proves behavior under the supplied
  contract. A browser's native XR compositor and device drivers remain
  untested.

## Light and material comparison

These images are captures of the running WebGPU application with controls
hidden. The matched pair keeps camera, environment, contact occlusion,
geometry and exposure fixed. Compare the floor behind the table, the
sofa seat under the pillows and the recess beneath the cabinet. The
diagonal window pattern remains in both images.

| Traced cast shadows and reflections | Tracing disabled |
| --- | --- |
| [![Rays on](rays-on.jpg)](rays-on.jpg) | [![Rays off](rays-off.jpg)](rays-off.jpg) |

![Dusk environment with the warm lamp lighting nearby upholstery](dusk.jpg)

[Upholstery and joints up close](detail.jpg) ·
[Sea-glass transmission and reflection approximation](sea-glass.jpg)

The low grazing highlights and thin cabinet ribs can shimmer. Approximate
blockers can square off a shadow near a rounded edge. The glass approximation
can return broad patches of proxy color. No temporal history is reused.

## Synthetic XR and sensor checks

![Synthetic chair and shadow over an artificial two-tone wall and floor](synthetic.png)

**Synthetic composite only.** The harness composites the transparent
192 × 128 XR test layer over a generated wall and floor. [Readback counts](xr.json)
include the clear margin outside the 176 × 120 viewport.

- The two views produced 1,517 and 1,407 solid pixels. In the first view
  20,740 pixels remained fully transparent. Moving the chair shifted the
  mean x of the shadow from 75.79 to 123.37 pixels. Readback checks both
  unmodified background and attenuation beneath the chair.
- A 0.30 m foreground removed every solid and shadow pixel. A 9 m surface,
  zeros and a subsequent missing depth frame preserved the object. Flipping
  the normalized mapping of a half-depth mask moved the occluded region.
  GPU fixtures exercise R16Uint, R32Float and RG8Unorm, alongside CPU upload.
- Changing the primary light and harmonics moved the filtered light toward
  the new direction and changed the sum of red minus blue over solid pixels
  from 151,427 to 214,185. The first step stayed below the target intensity.
- A select without a hit left the chair in place when the hit returned.
  A missing hit, lost tracking or an emulated pose after confirmation also
  required a fresh select. In a separate touch-emulated session, taps on
  the overlay canceled the sofa, placed a vase first, changed its rotation,
  finish and position, deleted it, restored it and cleared the room.
- The lifecycle fixture rejected opaque passthrough, a missing DOM overlay
  and layer creation failure before entry. Five successful sessions canceled
  five hit sources and deleted six anchors. Tests also cover permission and
  feature rejection, a vertical surface, visibility changes, missing light
  and depth, a missing binding, unavailable WebGPU and device destruction.
  Rejecting XR device creation left AR disabled and the studio editable.
  Clearing its furniture changed the rendered canvas with controls hidden.

There was no physical AR phone or headset available. Camera alignment,
real light units, physical placement accuracy, drift, native permissions,
real depth edges, headset presentation and mobile frame rates are unverified.

## Measured moving scene

The benchmark draws six pieces at 640 × 416. It orbits and alternates chair
rotation each frame. Each row averages 12 frames after three warmups.
Intervals include RAF scheduling and queue completion. CPU time covers
host-side edits and submission. GPU times come from render-pass timestamp
queries. See [Metal samples](metal.json) and [SwiftShader samples](swiftshader.json).
These are short desktop runs. The software measurements include emulation.

| Adapter | Configuration | Interval ms | FPS | CPU ms | GPU ms |
| --- | --- | ---: | ---: | ---: | ---: |
| Metal 3 | High, rays disabled | 16.67 | 60.0 | 0.16 | 1.57 |
| Metal 3 | High, shadows and reflections | 16.66 | 60.0 | 0.13 | 6.83 |
| Metal 3 | Low, shadows | 16.67 | 60.0 | 0.12 | 6.93 |
| SwiftShader | High, rays disabled | 101.38 | 9.9 | 0.12 | 91.78 |
| SwiftShader | High, shadows and reflections | 208.32 | 4.8 | 0.11 | 198.08 |
| SwiftShader | Low, shadows | 84.72 | 11.8 | 0.11 | 73.56 |

High uses four coverage samples. Low uses one and keeps directional and
contact shadows. This viewport fits under all resolution caps. Low helped
software rendering considerably, with no measured improvement on Metal
in this run. The budget test drives ten slow frames down two tiers and
180 fast frames back up. Across 80 clear/undo pairs the measured WASM
memory remained 7,536,640 bytes. The benchmark retained two pipeline sets.
These checks measure retained application resources. Driver memory was not profiled.
