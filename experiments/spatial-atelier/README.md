# The Spatial Atelier

[Gallery build](../../README.md#build-and-run) · [Validation notebook](../../docs/spatial-atelier/README.md)

A small collection for trying out scale, spacing and finishes. The furnished
studio and the empty AR room have independent histories. Switching back from
AR restores the studio. Nothing is saved across reloads.

## Try the studio

From the repository root follow the gallery setup for Node, Emscripten and
Rust 1.100.0 with the wasm32-unknown-unknown target. Run `npm ci`, `npm run build`
and `npm run preview`, then open
[the local studio](http://127.0.0.1:8080/web-graphics-gallery/spatial-atelier/).
The static export is `dist/spatial-atelier/`. Serve the gallery over HTTPS
or loopback HTTP with the correct WASM MIME type. No bundler, remote font,
third-party renderer or runtime service is involved.

- Drag to orbit, use the wheel or pinch to zoom, and Shift-drag or move two
  fingers together to reframe. The house restores the initial camera.
- Choose a thumbnail, then tap a floor point. **Place** uses the screen
  center. Try placing the vase on the cabinet or table. Objects remain
  independent when a support moves. Use **Move** to reposition the vase.
- Select a piece to see its dimensions and rim highlight. Tap a swatch,
  rotate in 15° steps, delete, or choose **Move** and tap a destination.
  Walking, dragging and changing the camera alone never commit a move.
  The last vase swatch is sea glass. Tap Daylight to change the environment.
- The eraser clears the arrangement. Undo and redo include reset and delete.
  The limit is 16 pieces and 64 edits. This is a layout tool without collision
  physics. Check intersections from several angles.
- Tab through controls. With the canvas focused, press N to select the next
  piece, use arrows and + / − to navigate, Enter for the center point, H
  for help, or Escape to cancel placement. The help button also works by touch.

### Original collection

All meshes, finishes, the wall print and the photographed thumbnails are
original work in this repository, distributed under the [MIT license](../../LICENSE).
Dimensions are approximate overall width × depth × height in meters.
The vase dimensions exclude foliage.

| Piece | m | Construction |
| --- | --- | --- |
| Fold sofa | 2.04 × 0.85 × 0.89 | Paired upholstered seats, piping, cushions, splayed oak legs with brass ferrules |
| Reed chair | 0.81 × 0.85 × 0.89 | Open timber arms and rails, tufted back and separate seat |
| Disc table | 1.00 × 1.00 × 0.37 | Turned pedestal, brass collar and inset stone |
| Flute lamp | 0.51 × 0.51 × 1.65 | Tapered brass stem, spun base, pleated diffuser and pull |
| Slat cabinet | 1.46 × 0.50 × 0.72 | Reeded painted doors, paired metal pulls, framed carcass |
| Bud vase | 0.27 × 0.27 × 0.31 | Hollow neck, glazed body, stems to 0.74 m, optional tinted glass |

The six designs total 50,260 raster triangles. Rust builds the mesh and
acceleration data locally from profiles and rounded panels. Run
`node tests/atelier-catalog.js` after building to refresh the source JPEGs
from the live renderer and rebuild to include them in the export. The entire
experiment including the gallery cover is about 372 kB uncompressed.

## Try immersive AR

Use an AR-capable Android device with Google Play Services for AR and a
Chrome build that exposes WebXR WebGPU composition. Use HTTPS. Check
`chrome://flags/#webxr-webgpu-binding` if the binding is unavailable. Enable
**WebXR/WebGPU Binding** and **WebXR Projection Layers** where offered,
then relaunch. Flag availability varies. A GPU test flag by itself does
not enable AR. Compare the [official WebGPU samples](https://immersive-web.github.io/webxr-samples/webgpu/)
on the same device. The [Chromium flag change](https://chromium.googlesource.com/chromium/src/+/1c22e8e0f1f14071f0eae28d3f7d48408c841398)
and the [Chrome XR setup notes](https://xrblocks.github.io/docs/manual/WebGPU/)
describe experimental configurations.

1. Choose **Enter AR** and allow immersive access. A browser can advertise
   sessions yet reject the combination of required features. A setup error
   returns to the studio. The app requires alpha-blended passthrough and a
   DOM overlay so all editing tools are available without a controller.
2. Choose any piece and aim at a flat floor or tabletop. Tap **Place** or
   use the primary select action when the ring appears. If tracking or the
   hit is lost, wait for the ring to return and confirm again.
3. Walk around to inspect. Tap a piece to select it via the input target
   ray. Use the overlay tools as in the studio. **Move** waits for a new
   hit. **Cancel** abandons a placement or move. Controller squeeze also
   cycles the catalog.
4. Use **Exit AR** or the system exit control. Re-entry starts a fresh room.

### Capabilities and limits

| Configuration | Studio | Immersive path |
| --- | --- | --- |
| Chromium 160.0.8195.19, macOS 27.2.1, M4 Max | Tested on Metal and SwiftShader | Deterministic session fixtures only |
| AR-capable Android Chrome with an experimental binding | Requires a usable WebGPU device | Primary target, unverified on hardware. Must pass every capability check below |
| Other phones including iOS, desktop browsers, headsets | Available if WebGPU, WASM and secure context work | No assumption based on OS, WebGPU or VR support. Opaque and additive sessions are rejected |
| Missing WebGPU or no adapter | Setup message and gallery link | Unavailable |

The [binding draft](https://immersive-web.github.io/webxr-webgpu-binding/)
requires the adapter to be requested with `xrCompatible: true`. The app
checks the binding, immersive session support and XR device creation before
offering entry. If XR initialization fails at startup, the studio tries a
standard WebGPU adapter with AR disabled. The user gesture requests
`immersive-ar` with required `webgpu`, `hit-test` and `dom-overlay`.
Anchors, light estimation and depth are optional. Each XR animation frame
gets a local viewer pose and per-view subimage, viewport, color and depth
views using the returned descriptor. The binding supplies projection matrices
with a zero-to-one depth range. The app submits each eye before overwriting
its uniforms. Projection color clears to transparent black and stores
premultiplied output. Solid pieces write depth. Rings and shadows depth
test without writing a fictitious floor into the compositor depth buffer.

The [viewer-space hit source](https://immersive-web.github.io/hit-test/hit-testing-explainer.html)
accepts upward normals within about 5.7° of vertical. Placement uses the hit
position and yaw, with gravity keeping furniture upright. One world unit
equals one meter. The anchor pose corrects both position and yaw, including
historical placements. Without anchors the last local transform can drift.
The same limitation applies during anchor tracking gaps. No placement is
allowed while tracking is lost, emulated or hidden. A reference-space
reset ends the session. Ending cancels hit testing, deletes anchors, drops
listeners and frees temporary depth resources. A lost device requires reload.

All processing is client-side. There is no camera acquisition, storage,
analytics or sensor upload. Only relative static resources are requested.
The compositor supplies passthrough separately. Depth and light estimates
remain local and are discarded when the session ends.

## Rendering and research notes

- **Geometry and rays.** WebGPU rasterizes smooth lathed profiles, tapered
  rods and beveled panels. Rust emits box and vertical-cylinder ray proxies
  alongside the mesh and partitions each local hierarchy by longest-axis
  median. Each node stores a preorder escape index. A missed slab interval
  skips a whole subtree. A rigid inverse transform moves the ray into each
  instance, avoiding a rebuild on edits. Picking shares these bounds.
  [GPU tree traversal](https://developer.nvidia.com/blog/thinking-parallel-part-ii-tree-traversal-gpu/)
  motivated the iterative walk. Fine reeds, seams and stems can be absent
  from rays, and the proxies can overestimate tilted or rounded corners.
- **Light transport.** A widening directional ray estimates penumbra
  coverage from signed distance at the blocker. Thin mirror rays on
  polished surfaces return the closest proxy material or an analytic sky
  and window. The sea-glass finish bends a transmitted ray at one interface
  (index 1.48) and skips the source vessel. A miss in AR passes part of
  the background through alpha. Real-room images are never sampled.
  The reviewed WebGPU binding exposes no portable reflection cube equivalent
  for this path. Real-room reflections and refraction remain approximations.
- **Materials.** Following [Filament's physical shading model](https://google.github.io/filament/),
  direct light uses a GGX distribution, correlated visibility approximation,
  Schlick Fresnel and energy-weighted diffuse. Local coordinates drive wood,
  stone and textile grain with a filtered fabric normal perturbation.
  Linear HDR shading goes through exposure and a fitted filmic curve.
  Hemispherical irradiance, distance-based ambient occlusion and reflected
  proxy colors approximate indirect light. The lamp adds warm, attenuated
  light to virtual surfaces only.
- **Room integration.** Following [ARCore lighting guidance](https://developers.google.com/ar/develop/lighting-estimation)
  and the [lighting estimation API](https://immersive-web.github.io/lighting-estimation/),
  a 360 ms exponential filter smooths the primary direction, RGB intensity,
  all nine RGB harmonic coefficients and bounded exposure. Probe axes
  transform to local space. Without estimates, the filter returns toward
  neutral diffuse light and a fixed warm key from above left. Horizontal
  patches at actual placement heights receive ray shadows and short-range
  contact occlusion. Away from those shadows alpha is zero. The patches
  have finite extent but no detected boundaries, so shadows may extend
  past a real tabletop edge. There is no synthetic room mesh in AR.
- **Depth.** The [WebGPU depth example](https://immersive-web.github.io/webxr-samples/webgpu/depth-sensing.html)
  supports aligned and reprojected data. This implementation requests
  browser alignment with `matchDepthView`. It prefers frame-scoped GPU
  views when the binding supports them, otherwise uploads CPU samples to
  R32Float. It handles unsigned short, luminance-alpha and float samples.
  The shader converts viewport-relative top-left coordinates with
  `normDepthBufferFromNormView`, scales raw depth to meters and compares
  to axial view depth. A weighted five-tap mask and distance-dependent bias
  soften edges. Missing frames, out-of-bounds UVs and invalid samples
  supply no occlusion. Real objects cannot hide furniture without depth.
- **Latency.** Static studio frames are drawn on demand. The studio caps
  pixel count at 1.75 M, 700 k or 340 k and drops 4× MSAA on the lowest
  tier. XR starts with a 0.8 projection scale, single-sample compositor
  depth and shadow rays. Five intervals over 26 ms lower a tier. Ninety
  below 19 ms raise one. Only high adds mirror rays. Contact, cast shadows
  and real-depth rejection remain available on low. The
  [WebXR quality discussion](https://github.com/immersive-web/webxr/blob/main/explainer.md)
  motivates resolution limits. Unlike a stochastic reconstruction such as
  [SVGF](https://research.nvidia.com/labs/rtr/publication/schied2017spatiotemporal/),
  the deterministic rays need no history buffer that could trail a moving
  piece. Thin highlights, texture detail and proxy boundaries can still alias.
