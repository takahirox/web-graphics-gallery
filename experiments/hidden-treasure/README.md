# The Hidden Treasure

A two-player, one-phone hunt. [Build the gallery](../../README.md#build-and-run)
and open [the local experiment](http://127.0.0.1:8080/web-graphics-gallery/hidden-treasure/).
Use HTTPS on a phone. The only assets loaded at runtime are static files beside
the page. Camera composition belongs to the XR runtime. The app never records
video, uploads sensor data, saves a spatial map or transmits player state.
The current round lives in memory in this tab.

## Play

1. Pick a small, clear, well-lit indoor area with textured surfaces. Agree on
   boundaries and a neutral place to exchange the phone. Walk slowly, watch
   your surroundings and stay away from stairs and hazards. No running,
   climbing or reaching under furniture. Looking around a corner is enough.
2. Choose 1–5 treasures and tap **Start AR**. Allow the browser's XR prompt.
   The seeker looks away. Tap a clear floor or stable tabletop where you
   want the 23 cm chest to sit. If the surface cannot be confirmed, try
   a better lit patch. A mint ring may briefly mark the touched spot.
3. Keep chests at least 32 cm apart and within 6 m horizontally of where
   tracking started. Check the fit from the side. Tap a chest to select
   it, or cycle the numbered button. Choose **Move** and tap a clear new
   spot, or choose **Remove**. **Undo** reverses the last edit.
4. Tap **Finish hiding** before moving to a neutral spot. The screen hides
   all placements. Keep the camera uncovered and hand over the same phone.
   The seeker taps **Start hunt** when ready. No return to an exact position
   is needed. The session, local space and live anchors stay in use.
5. Look around the furniture. From within 1.85 m, tap any visible part
   of a chest. Stay clear of obstacles. The lid opens, a gem rises and
   the phone may vibrate. Each chest scores once. The clock counts active
   search time and stops for reveals and interruptions. **Swap & replay**
   clears the old round and lets the seeker hide next.

**Play preview** is a separate WebGPU simulation. It opens directly in Hide and
returns to a neutral view at handoff. Tap the simulated floor to place
or move, and tap a chest to select or collect. Drag or use arrow keys
to pan. Use the curved arrows to orbit and +/− to change distance.
Tab to the canvas and press Enter or Space to act at the view center.
The sofa participates in virtual
depth testing. There is no sensor input in preview.

## Compatibility and interruption handling

The page checks immersive AR support, the WebGPU binding and creation of an
XR-compatible adapter and device. The gesture then requests the required
`webgpu`, `hit-test` and `dom-overlay` features together. Depth sensing,
anchors and lighting are optional. Denied session access, a missing required
feature or missing alpha passthrough stops entry. Browser builds and experimental flags vary. Check the
[WebGPU samples](https://immersive-web.github.io/webxr-samples/webgpu/) and
[actual device observations](../../docs/hidden-treasure/README.md) before
inferring browser support from [ARCore hardware support](https://developers.google.com/ar/devices/).

**AR without depth.** If the handoff says “No depth”, furniture cannot
hide a treasure or prevent collection. Choose spots that reward looking
in different directions. Tracking, surface hits, virtual occlusion and
collection distance still apply. AR always uses camera passthrough.

**Interrupted play.** Stop walking and face a familiar, well-lit textured
area. The game conceals placements and pauses the clock on tracking loss.
Recovery is automatic. **Relocalize** pauses play to recheck tracking.
**Retry** restarts those checks while keeping progress. If the runtime has
lost both its origin and all known anchors, it cannot reconstruct the room.
Use **New round** as a last resort. Neither retry nor restarting requires
a player to identify a hidden object.

**Exit** ends the session and discards the round. Session end releases
hit testing, anchors, transient textures and listeners. A new session has
no trustworthy connection to that room. Device loss requires reloading.

## Coordinates and placement

[Rust](src/lib.rs) keeps world-space chest poses, home, progress and undo
separate from the world-to-local mapping M. Units are meters with +Y up
and positive yaw from +Z toward +X. M starts at identity. The first valid
viewer pose defines home automatically on each round. The 6 m radius
allows a few steps plus a full placement ray while keeping play indoors
in one area. It is no substitute for checking real surroundings.

* The [DOM overlay](https://immersive-web.github.io/dom-overlays/#beforexrselect-event)
  delivers pointer events independently of XR input. Only a single primary
  pointer ending on the free view within 9 CSS pixels and 500 ms can commit.
  Controls suppress XR selection. A drag, second finger, cancellation,
  lost capture or resize cancels the gesture. The [input handler](site/main.js)
  normalizes coordinates against the entire canvas or overlay. Insets move
  controls, never the ray. Texture coordinates use the actual subimage
  viewport, including its offset. The phone uses its unpaired view.
* The [XR driver](site/xr.js) pre-registers a
  [generic-touchscreen subscription](https://developer.mozilla.org/en-US/docs/Web/API/XRSession/requestHitTestSourceForTransientInput)
  while hiding. Match a [screen input](https://www.w3.org/TR/webxr/#transient-input)
  by start time, origin and direction, then use source identity to snapshot
  transient poses during the event or animation frame. An XR select supplies
  evidence for the pointer gesture. It cannot commit a second action.
  Availability varies. In parallel, request a [local-space hit test](https://immersive-web.github.io/hit-test/)
  through the original touch using the frozen eye and inverse screen
  projection. This covers unsupported transient subscriptions and contacts
  that end between animation frames. Cancel late sources and release the
  subscription at handoff. Hunting needs no physical hit results.
* Request planes and points with a plane-only retry. Ignore hits more
  than 5.5 cm off the requested ray. Rank rigid, tracked results by range,
  upward normal and continuity after checking spacing and room limits.
  Exclude results over 10 cm behind the nearest reliable intersection,
  including a surface too steep for placement. The preview alone intersects
  the ray with a simulated floor and checks for the sofa.
* Acquire at 0.20–3.60 m with normal Y ≥ 0.94 (about 20° from up). Retain
  the same surface down to 0.90 and out to 0.16–3.90 m within 18 cm of
  the prior hit and 8.5 cm vertically. This accommodates oblique views,
  noisy normals and range boundaries while excluding walls. The chest
  stays upright. The [motion traces](../../docs/hidden-treasure/README.md)
  exercise centimeter-scale jitter, shallow views and deliberate sweeps.
* [Game](site/game.js) smooths in local space with a 55 ms exponential
  time constant decreasing linearly to zero at 10 cm displacement. This
  damps alternating errors without dragging the ring between distant hits.
  Keep the last pose through at most 200 ms of dropout (six 30 Hz frames)
  within 14 cm and about 9° of the camera observation. Rejected hits more
  than 10 cm behind that pose leave this grace period intact. A clear
  blocker, viewer loss or reference change cancels it immediately.
* An AR tap requires a displayed frame at most 220 ms old. Freeze the
  filtered support pose at release or take the first valid hit within
  220 ms of XR time. Request an anchor during a live XR callback. A later
  frame can reject a position change over 22 cm, height change over
  8.5 cm, or camera movement over 18 cm or 15°. The tapped pose expires
  after 300 ms in XR time. Commit within 250 ms of release in browser
  time. An outstanding obstruction check takes priority over a depth gap.
  During startup a stalled probe ages out after 200 ms. The simulated
  preview has no sensor expiry.
* Optional depth negotiation uses at least six of 25 distributed probes
  per view. A gap near screen center does not disable occlusion elsewhere.
  Latch the result by three seconds of tracked time or **Finish hiding**,
  whichever comes first. If no usable frame arrives, continue without
  depth. The decision persists through replay. Once enabled, a missing
  frame hides chests and allows up to 200 ms on a recently supported spot.
  Losing whole-view coverage during the hunt pauses play. Local gaps
  affect only the relevant fragments.
* For placement, nine footprint probes use valid depth as evidence.
  Reject a center or three probes more than 10 cm closer than expected,
  including reprojected blockers. Six probes more than 30 cm farther
  suggest a floating hit. These margins tolerate noise and sparse samples
  at grazing angles. Only healthy depth with a consistent center can
  clear a pending or known blocker. With a center hole, a tap waits for
  earlier reads within its original deadline. Each measured veto covers
  an 18 cm radius. Samples within 2 cm of a stored point expand its
  radius to cover the new observation. Clear depth within the same 2 cm
  tolerance retires older evidence there. Clear depth farther away can
  support a separate hit without erasing the blocker. Pending measurements
  survive lost hits and chest edits while tracking stays valid. Treasure,
  shadow and collection visibility retain the stricter per-pixel checks below.
* Append `?treasureDebug` to the route for console-only rejection reasons,
  first support time, consecutive hit displacement, placement latency
  and dropped inputs. Timings are milliseconds, displacement is millimeters.
  The game sends no logs or coordinates over the network.

## Reference changes and trust

* Anchor creation is optional and asynchronous. Keep local tracking while
  waiting. Retry failed creation after 100, 200 and 400 ms, stop after
  three retries or three seconds and delete obsolete results. Once a pose
  is established, a missing active anchor or disagreement over 55 mm or
  about 8° with M times the original pose pauses play. Tracked poses must
  agree within 35 mm and about 2.6° across recovery, then between frames.
  This permits a ±14 mm oscillation while rejecting a 42 mm shift.
  The absolute bound is roughly a quarter chest width. This prevents a
  drifting anchor from moving a chest into another hiding spot.
* A rigid, gravity-preserving [reset transform](https://www.w3.org/TR/webxr/#xrreferencespaceevent-interface)
  D describes the new origin in old coordinates. Replace M with D⁻¹ M once.
  Compare anchor poses directly in the new space. For an unknown change,
  a previously verified anchor can supply the mapping from its stored
  world pose and current pose. Require two observations within 100 ms,
  3 cm and about 2.6°, then keep checking that anchor throughout recovery,
  even if its chest was collected. Check the mapping against every other
  available verified anchor, including collected and undo-only chests.
  A disagreement discards the tentative mapping and restarts acquisition
  before creating replacement anchors. Both anchors involved in the
  disagreement must remain visible and agree throughout the next settling
  window, even if a different anchor supplies the new mapping.
  Without a correspondence keep the old round concealed. Unreported
  coherent drift remains possible.
* Null or emulated viewer poses, hidden sessions, frame gaps over 250 ms
  and jumps over 28 cm or about 35° interrupt play. Clear pending input,
  visibility history and stale GPU results. Require five good observations
  spanning at least 120 ms, within 5 cm and 6° of the first viewer pose,
  before resuming. Stable tracking starts a new round immediately.

## Rendering and selection

The standalone implementation adapts the camera math and XR setup patterns
from [The Spatial Atelier](../spatial-atelier/README.md). [WebGPU XR](https://immersive-web.github.io/webxr-webgpu-binding/)
uses a projection layer at 0.85 scale, alpha passthrough and the browser's
zero-to-one projections. For each view, use the supplied texture descriptors,
viewport and depth attachment. Submit before writing the next view's uniforms.

[Depth sensing](https://immersive-web.github.io/depth-sensing/) requests
browser alignment as in the [occlusion sample](https://immersive-web.github.io/webxr-samples/webgpu/depth-sensing.html).
Prefer GPU r32float or r16uint. CPU float32 and little-endian unsigned-short
or luminance-alpha pairs upload without resampling. Reject a timestamp skew
over 80 ms when supplied. Standard depth
information has no independent sensor timestamp, so the browser controls
capture freshness. XR textures and views stay within their frame.

[WGSL](site/treasure.wgsl) projects each interpolated world position through
the depth view and projection if supplied, otherwise the aligned camera.
Apply the normalized depth UV transform and compare scaled meters with
negative depth-camera Z. With a displaced sensor, a foreground edge can
project to a different sensor pixel than a chest on the same viewer ray.
A compute pass unprojects each valid sensor texel's four corners at its
measured depth and projects them into the viewer. A fresh sensor-resolution
grid stores the nearest viewer depth over each projected bounding rectangle.
Require both depth tests to pass and reject uncovered cells. This conservative
coverage may hide extra pixels at edges. Neither test depends on the viewport
starting at the framebuffer origin.
In depth-enabled AR at least six of 25 distributed probes must pass. A local 3×3 neighborhood
must be entirely valid (0.08–12 m). The nearest sample wins. Geometry,
gems and particles need 8 mm plus 0.4% of depth in clearance. This erodes
silhouette edges and can hide thin slivers or the bottom of the chest.
Shadows require surface agreement within −23 to +65 mm.

Blockers and invalid samples hide affected fragments immediately. To reveal
a treasure, particle or shadow, the same world point must also pass the
preceding frame's tests for that eye. The GPU keeps one frame of filtered
sensor and viewer depth limits with their projection transforms. These can
only veto a reveal. Tracking interruptions and reference changes invalidate
the history. The placement ring uses current support evidence.

The renderer writes the ID and view depth of the nearest surviving chest
fragment into an app-owned RG32Uint attachment alongside the color pass.
On pointer down, copy exactly one texel (8 bytes) before another draw can
replace it. Background and hidden pixels have ID zero. A visible chest
consumes a hiding tap, taking priority over the surface behind it.
For a hunt, reconstruct the touched world point at the pixel center
and reproject it into the same eye on subsequent frames. Confirm the
original ID at that location using the current depth-tested rendering.
The first completed confirmation fixes the batch of overlapping frames
to check. Later submissions cannot extend the wait. A blocker, changed
ID, tracking loss, role change or expired tap cancels collection.
Unhealthy depth or more than 250 ms of outstanding frame time pauses play.
The GPU retains a failed depth check across submissions so even a valid
frame stays blank while the failure is in flight. Once the game pauses,
it resets that check and tests fresh frames behind a blank layer until
the stability window passes.

[Rust meshes](src/mesh.rs) use rounded panels, vaulted lid bands, rivets,
engraving in the shader, faceted stones and coins. GGX specular shading,
Schlick Fresnel and a filmic curve follow [real-time PBR practice](https://google.github.io/filament/Filament.html).
Rays intersect analytic boxes for the body and hinged lid. A fixed disk
pattern samples direct-light occlusion on the translucent catcher. Reflected
and refracted directions test virtual geometry and sample a stylized environment
with channel-dependent dispersion. The boxes approximate the silhouettes.
No room reflection or real relighting is inferred. Optional [light estimation](https://immersive-web.github.io/lighting-estimation/)
smooths probe direction, RGB intensity and ambient irradiance over 330 ms.
Otherwise the key is warm and fixed. To limit [mobile contention](https://developers.google.com/ar/develop/performance),
five intervals over 26 ms halve the shadow budget down to two rays. Ninety
under 19 ms double it up to twelve. Depth, visibility and picking stay intact.

All new geometry, materials, effects and UI are original and covered by the
[gallery MIT license](../../LICENSE). The thumbnail and evidence are direct
WebGPU captures. No external asset, runtime package or service is required.
