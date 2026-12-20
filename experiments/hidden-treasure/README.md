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
   Both players should remember three public points in order, such as
   distinctive joints in fixed flooring. Aim at A, B, then C and use **Mark**
   for each. Use a wide triangle with visibly unequal sides. For example,
   from A choose B 1.8 m to the right and C 0.65 m right and 1 m forward.
   Stand at the neutral start when marking C.
3. The seeker looks away. Aim at a level floor or stable shelf with enough
   space for a 23 cm chest. Wait for the mint ring and confirm **Place**.
   Cycle the numbered button to choose a chest in placement order, then
   **Move** and **Place again**, or **Remove**. **Undo** reverses the last edit.
   Keep chests at least 32 cm apart and within 4 m horizontally of the start.
   Position checks reduce obvious collisions. Inspect the fit from the side.
4. Tap **Finish hiding** before walking back to the start. The screen hides
   all placements. Keep the camera uncovered and hand over the same phone.
   The seeker taps **Start hunt** within 80 cm horizontally of the start.
   Neither the session, the local space nor the live anchors change roles.
5. Look around the furniture. Center a visible coffer from within 1.85 m
   and tap **Collect** when the dot lights up. The lid opens, a gem rises and
   the phone may vibrate. Each chest scores once. The clock counts active
   search time and stops for reveals and interruptions. **Swap & replay**
   clears the old round and lets the seeker hide next.

**Play preview** is a separate WebGPU simulation. The parlor has known
coordinates, so it supplies the public marks and returns to a neutral view
at handoff. Drag the room or use the arrow keys to pan the aim point.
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

**AR without depth.** Real furniture cannot conceal a treasure or block
its collection in this mode. The first landmark prompt warns both players.
Pick safe spots that reward changing direction and distance. Check surfaces
visually. Virtual geometry still occludes other virtual geometry. Live
tracking, hit tests, anchors where available, the center aperture and
collection distance still apply. No simulated room is drawn in AR.

When the browser omits depth or exposes no usable format/API, this mode
starts immediately. Otherwise, the projection layer stays blank during a
bounded startup check. To lock in occlusion, one frame must pass the
distributed depth checks in every view and cover the projected placement
ray, the nine chest support samples and all 25 pixels of the central picking
aperture. These can differ with an asymmetric projection. Map each through
the depth camera's own projection. Without a surface hit, probe the viewer's
forward direction. Test the chest footprint at the 2.5 m placement limit,
where it occupies the least screen space. This checks coverage without
requiring a real surface at that distance.
The startup check samples up to three seconds of tracked frame time and
allows up to 250 ms more for pending GPU results. If no frame qualifies
by then, play continues without depth and late results are ignored.
The decision holds until session end, including replay.
Once depth is established, local gaps block affected
pixels and interactions. Loss of overall depth coverage pauses play,
regardless of duration. Quality changes cannot disable depth.

During a pause, stop walking and face a familiar, textured, well-lit area.
The app can observe poses, visibility, depth and reset events. It cannot
read [native tracking failure codes](https://developers.google.com/ar/reference/java/com/google/ar/core/TrackingFailureReason).
Wait for stable tracking. If content appears displaced or tracking cannot
recover, choose **Align again**. An unknown origin change already starts this
workflow. Reacquire A, B and C in order. **Retry marks** discards an incomplete
set. A poor fit clears all three observations and prompts another attempt.
Choose **New round** if the points no longer match or cannot be reached safely.

**Exit** ends XR, cancels hit testing, deletes anchors and releases transient
textures and listeners. If the browser ends a live round, **Recover AR** can
try a new session from this tab. It requires all three marks before gameplay.
Starting preview discards the saved hunt. Device loss requires reload and a
new game. There is no persistence across reloads.

## Coordinates and trust

[Round state and registration](src/lib.rs) use meters, column vectors, +Y up
and positive yaw from +Z toward +X. Rust stores the original marks, home,
chest poses, found bits, edit snapshot and time separately from the current
world-to-local mapping M. [The session driver](site/xr.js) owns XR objects.

* A hit must be 0.23–2.5 m away with normal Y above 0.995. Two supported hits
  within 35 mm of each other enable confirmation. A fresh frame validates
  the tap. With depth enabled, all nine floor samples must meet the same
  −23 to +65 mm depth limits as the reticle. A WebGPU occlusion query also
  requires visible reticle pixels in each view. If a shallow angle clips
  the reticle, move closer or look down more steeply.
* When [anchors](https://immersive-web.github.io/anchors/) are available,
  keep the hit-relative offset A₀⁻¹ C₀. Use the current A times this offset.
  Compare against M C, without applying M again. More than 55 mm or about
  8° of disagreement pauses the round. This bounds translation at about
  one quarter of the chest width. During recovery each anchor must stay
  within 20 mm and about 2.6° of its first pose in the stability window.
  These tighter limits keep motion below roughly a tenth of the chest
  width and catch oscillation even inside the absolute drift limit.
  After recovery, compare consecutive poses using the same limits.
  Loss of any relevant anchor pauses all active play to avoid leaking which
  object was lost. Keep at most one pending request per chest. If creation
  fails, retry from the current mapping after delays of 100, 200 and
  400 ms. After three failed retries or three seconds without creation,
  that chest uses M C and stable local tracking, as it does when anchors
  are unavailable. Discard late results. Retain all established anchors
  and require their poses and the viewer to stabilize before resuming.
  Re-registration validates the landmarks before rebuilding the mappings.
  Collected objects stop participating after their animation. Unreported
  drift remains possible.
* A [reset transform](https://www.w3.org/TR/webxr/#xrreferencespaceevent-interface)
  D gives the new origin in old coordinates, so M becomes D⁻¹ M. Only finite,
  right-handed rigid transforms preserving gravity (up cosine above 0.9999)
  qualify. A missing or incompatible D requires manual alignment.
* Registration uses the [least-squares rigid fit](https://mathworld.wolfram.com/KabschAlgorithm.html)
  constrained by measured gravity. Subtract each centroid. Sum horizontal
  dot products and signed cross products of the pairs. Their atan2 gives yaw.
  Translate the rotated world centroid onto the observed centroid, including
  height. Scale stays one and reflections are impossible. Horizontal sides
  must be 0.55–4 m, differing by over 12 cm, with every altitude over 40 cm.
  This rejects narrow triangles and ambiguous permutations. The maximum
  3D residual is 35 mm, below the anchor drift limit. Three matching marks
  cannot distinguish a different congruent pattern, so use unique fixed ones.
  Discard obsolete anchors and request new ones at reconstructed poses where
  supported. Retain progress and the original landmark frame.
* Null/emulated poses, hidden sessions, gaps over 250 ms, jumps over 28 cm
  or about 35° between frames, and loss of established depth interrupt play.
  These jump bounds exceed ordinary walking motion per frame. Invalidate
  pending input and GPU results, clear the pose streak and suppress objects.
  Require five good observations spanning at least 120 ms of frame time
  before continuing. Throughout that window the viewer must stay within
  5 cm and 6° of the first pose. This allows small hand movements while
  holding still, but rejects shifts of a quarter chest width or turns that
  move the aim by about half a chest width at 1 m. Restart the window on
  excess motion. Once playing, allow normal motion again.
  A missing hit alone disarms placement. Manual mode
  allows only the public reticle while alignment is unresolved.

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
Shadows and reticles require surface agreement within −23 to +65 mm.

Blockers and invalid samples hide affected fragments immediately. To reveal
a treasure, particle or shadow, the same world point must also pass the
preceding frame's tests for that eye. The GPU keeps one frame of filtered
sensor and viewer depth limits with their projection transforms. These can
only veto a reveal. Tracking interruptions and reference changes invalidate
the history. The placement reticle uses current depth.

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
