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
   The seeker looks away. Aim the phone at a clear floor or stable tabletop
   with room for a 23 cm chest. Tap **Place** when the mint ring appears.
   If it stays unavailable, move a little closer or try a better lit patch.
3. Keep chests at least 32 cm apart and within 6 m horizontally of where
   tracking started. Check the fit from the side. Cycle the numbered button
   to select a chest, then **Move** and **Place again**, or **Remove**.
   **Undo** reverses the last edit.
4. Tap **Finish hiding** before moving to a neutral spot. The screen hides
   all placements. Keep the camera uncovered and hand over the same phone.
   The seeker taps **Start hunt** when ready. No return to an exact position
   is needed. The session, local space and live anchors stay in use.
5. Look around the furniture. Center a visible coffer from within 1.85 m
   and tap **Collect** when the dot lights up. The lid opens, a gem rises and
   the phone may vibrate. Each chest scores once. The clock counts active
   search time and stops for reveals and interruptions. **Swap & replay**
   clears the old round and lets the seeker hide next.

**Play preview** is a separate WebGPU simulation. It opens directly in Hide and
returns to a neutral view at handoff. Drag the room or use the arrow keys to pan the aim point.
Use the curved arrows to orbit and +/− to change distance. Tab to controls
and press Enter or Space to activate them. The sofa participates in virtual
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

* [The XR driver](site/xr.js) requests plane and point
  [hit tests](https://immersive-web.github.io/hit-test/) with a default
  plane-only retry for runtimes rejecting the combination. It ranks valid
  rigid, tracked poses by distance, upward normal and continuity after
  checking spacing and room limits. Results over 10 cm behind the nearest
  reliable intersection are excluded, including retained hits behind
  a surface too steep for placement.
  There is no guessed distance, synthesized plane or plane detection
  requirement. Depth alone cannot establish a stable world pose.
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
* An AR tap freezes the displayed pose (maximum age 220 ms on the browser
  clock). A subsequent XR submission validates that location and requests
  an [anchor](https://immersive-web.github.io/anchors/) there during the
  live callback. Allow up to roughly one chest width (22 cm) of aim motion,
  8.5 cm of vertical change, 18 cm and 15° of camera motion. Expire after
  300 ms from observation in XR time or 250 ms from tap in browser time.
  Pitching down can shorten the hit distance by more than 10 cm. In that
  case, both the nearest and highest-ranked hits must support placement
  within 10 cm of where the new ray crosses the tapped surface height.
  This allows noisy floor estimates while keeping a nearer wall's veto.
  Missing or empty depth cannot override an outstanding obstruction
  check. During startup, a stalled probe ages out after the same 200 ms
  grace period as a lost hit. In preview the room is static, so slow
  rendering does not expire a tap. The next draw still checks motion,
  clearance and ring visibility. Hiding skips the collection aperture
  copy. An unobstructed no-depth view with no chests needs no continuous
  readback.
* Optional depth negotiation runs during hiding. A usable frame needs
  coverage in at least six of 25 distributed probes and across the full
  5×5 picking aperture in every view. A hole at the aperture edge can
  prevent collection, so it delays negotiation without blocking a valid
  placement hit. Latch the result by three seconds of tracked time or
  **Finish hiding**, whichever comes first. If no usable frame arrives,
  continue without depth. The decision persists through replay. Once
  enabled, a missing sensor frame hides chests and allows up to 200 ms
  on a recently supported spot. Losing whole-view coverage during the
  hunt pauses play. Local gaps affect only the relevant fragments.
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
  ready time, consecutive aim displacement, Place transitions, tap latency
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

A concurrent integer attachment stores the ID of the nearest surviving
collectible fragment. Read a 5×5 aperture at the viewport center. All
pixels and views must agree over two checks and again after the tap.
When the first post-tap read and its predecessors have returned, close
the validation window at the latest submitted frame. Wait for every read
in that window to agree before counting that time or collecting. A blocker
in the window cancels the tap. Later submissions cannot prolong the wait.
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
