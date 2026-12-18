# The Horizon Circuit

Race a 3.25 km coastal loop at sunset. Start from rest after a three-second
countdown, cross all 24 gates and beat your ghost on the next attempt.
[See the handling comparison](../../docs/horizon-circuit/handling.md),
[compare the rendering and HUD](../../docs/horizon-circuit/polish.md)
or [build the gallery](../../README.md#build-and-run).

## Driving

| Action | Keyboard | Touch |
| --- | --- | --- |
| Start and accelerate | W or ↑ | Hold Gas |
| Steer | A/D or ←/→ | Slide left, centre or right across the arrows |
| Brake, then reverse | S or ↓ | Hold Brake |
| Drift | Hold Space while steering | Slide up from Gas to Drift while steering |
| Pause or resume | P | Pause or Resume |
| Restart from the grid | R | Retry |
| Return to the centre of the road | X | Settings → Recover, then Resume |
| Toggle camera | C | Settings → Camera |

Keep Gas held through the countdown. Use one thumb for each side. Move the
steering thumb to the gap to centre the wheels. At about 50 km/h, steer
and slide the Gas thumb up to kick the tail out. Slide back down for grip
and steer into the exit. Both positions keep the power on. If the browser
cancels the whole gesture, lift and press again. Resume after leaving the tab.

The four controls at top left return to the gallery, pause or resume, retry
and open settings. Open settings for driving tips. Escape closes the panel.
The bar under the clock tracks distance. An amber, struck-through time
marks an invalid lap. The first completed valid run adds a best time.
During a run, driving cues are in the scene and a screen-reader status
region. Ease off before the amber chevrons. The orange and cream kerbs separate
asphalt from loose gravel. Brake takes priority when both pedals are held.
The turquoise posts mark timing planes across the whole road. Barrier
contacts scrub speed. Driving back through a gate, crossing in the wrong
orientation, skipping a gate, recovering or reaching ten minutes voids the
attempt. Retry to clear the penalty. The ghost has no collision shape.
Settings lets you hide it, choose quality or inspect frame interval,
resolution and submitted world triangles. The game is silent.

A local personal best is stored under `horizon.inputs.v2`. This handling
revision starts a fresh personal best history. The old `horizon.inputs.v1` data stays
untouched because its inputs would produce different times and paths. An asterisk
means the browser couldn't save it. The record still works in this tab.
An invalid or incompatible recording is ignored. No network account or
service is involved. A secure context with WebGPU and WebAssembly is
required. A lost device needs a page reload.

## How it works

1. [main.js](site/main.js) merges independent keyboard and captured pointer
   states into five bits. A finger owns its initial zone. Crossing the
   steering pad's 20 px neutral band switches direction. The Gas zone
   adds drift above the seam with 4 px of hysteresis. A release, capture
   loss or cancellation removes only that pointer. Held colours reflect
   the union of live sources, including other fingers on the same pedal.
   Blur and tab hiding release them and pause the clock. The next active
   frame establishes a fresh timestamp. Settings pauses an active race.
2. [race.rs](src/race.rs) consumes an accumulator in 1/120 s steps.
   One frame contributes at most 250 ms, or 30 steps. A longer stall
   suspends both movement and timing for the excess. Elapsed simulation
   ticks determine the result, rounded to milliseconds for display.
   Rendering interpolates the previous and current poses. Switching quality
   leaves this state intact.
3. [track.rs](src/track.rs) samples a periodic radial curve and elevation
   harmonics and resamples horizontal arc length into 1,536 intervals.
   The signed, unwrapped distance selects an interval in constant time.
   Tangent, grade, bank and right vector also place the tyres, beacons,
   recovery point and chase camera. The camera samples behind and ahead,
   limits lateral displacement inside the barriers and partly follows yaw.
   Its elevation follows the road even at a crest.
4. The arcade model integrates signed ground speed, travel direction and
   body slip separately. Steering lock falls as `0.44 / (1 + 0.058 |v|)`
   radians. Demand ramps at 10/s and unwinds at 21/s. A 12 m minimum
   radius, a falling yaw limit and a 24 m/s² lateral budget (12 on gravel)
   bound the turn rate, filtered at 16/s. Drift ramps from 7 to 14 m/s,
   raises the turn limit by up to 24% and targets up to 0.34 rad of slip
   at a maximum change of 1.35 rad/s. Cornering and slip cost thrust.
   The front wheels countersteer and the camera mostly follows travel.
   The model does not steer towards the road. Pitch and roll follow
   acceleration and wheel spin follows distance.
5. Rotate the velocity into track coordinates using heading minus slip
   and divide tangential displacement by `1 − curvature × offset`.
   This lets a driver cut a tighter line. The rails bound the entire road
   coordinate strip. Each step constrains the projected chassis extent,
   reflects outward speed and charges a tangential penalty proportional
   to impact speed. A short separation prevents repeated loss on contact. The car
   cannot jump to a nearby part of the circuit. The signed interval swept
   each step must cross only the expected next gate in the forward direction.
   A normal tick travels under one metre. Gate spacing exceeds 135 m.
6. A best run retains one input byte per tick and a pose every six ticks,
   plus the exact finish. Reloading re-simulates up to 72,000 bytes and
   accepts only an exact valid finish. Ghost interpolation uses the live
   clock, including the shorter last segment. There is no trusted saved score.
7. [mesh.rs](src/mesh.rs) batches immutable indexed geometry by sector.
   [The body panels](src/mesh/coupe.rs) follow shaped cross sections with
   separate trim, glazing and articulated wheels. [The landscape](src/mesh/land.rs)
   shares shoulder vertices with the road and adds two offshore ranges.
   [lib.rs](src/lib.rs) supplies camera and car bases, telemetry and buffer
   offsets. [gpu.js](site/gpu.js) uploads geometry once and updates 256
   uniform bytes per draw. It frustum-tests conservative bounding spheres.
   The shader lowers small verge details into the terrain at 125–178 m.
   These batches drop out beyond 180 m. Large silhouettes remain resident.
8. [coast.wgsl](site/coast.wgsl) shades opaque surfaces, then fills exposed
   background pixels with directional sky and waves. A translucent cyan draw
   fades out at the player's position. The directional depth map is built
   once for the stationary sunset. Hardware comparison filtering softens
   edges. Analytic contact shadows move with the car. A GGX specular lobe,
   grazing Fresnel, a paint coat and a filmic curve compress the bright sun
   and dark asphalt into display range. Reflected rays intersect approximate
   road and rail planes and sample the sky and a profile built from the
   terrain and treetops. Individual trees and vehicles are absent from
   reflections. The road sheen has no effect on grip.
9. [effects.rs](src/effects.rs) samples rear-wheel contacts at 40 Hz
   in two bounded queues. One optional instanced draw expands the live
   segments and billboards. The ghost emits nothing. See the
   [measurements and rendering notes](../../docs/horizon-circuit/handling.md).

Auto targets up to 1.25 million pixels and adjusts linear resolution every
60 active samples between 55% and 100% of that budget. It switches from
4× MSAA to single sampling below 85%. Eco caps at 440,000 pixels, Fine at
2,304,000 with 4× MSAA. All tiers use derivative-filtered stripes and
sample a [generated mip chain](site/detail.js) for aggregate, wear and
natural surfaces. Four-sample modes also widen the near shadow filter.
Retry and recovery clear the world-space trails. Camera cuts and resize
keep them. Fine reduces silhouette stair-steps.
See [measured tradeoffs and limitations](../../docs/horizon-circuit/README.md).

## Research and credits

- [Marco Monster's force model](https://rsms.me/etc/car-physics/) informed
  the axle forces and yaw torque. [Box2D's continuous collision discussion](https://box2d.org/documentation/md_collision.html)
  informed the bounded sweep. The continuous rail strip removes the need
  for a general mesh collision solver.
- [Curve sampling](https://catlikecoding.com/unity/tutorials/curves-and-splines/)
  and [GPU geometry clipmaps](https://hhoppe.com/proj/gpugcm/) informed
  the road frames and terrain density. For a compact loop a fixed ring
  mesh with shared seams avoids maintaining a moving elevation cache.
- [GPU Gems on vegetation](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-7-rendering-countless-blades-waving-grass)
  motivated inexpensive grouped foliage. [Arm's geometry analysis](https://developer.arm.com/community/arm-community-blogs/b/mobile-graphics-and-gaming-blog/posts/accelerating-mali-gpu-analysis-using-arm-mobile-studio)
  and [WebGPU optimization examples](https://webgpufundamentals.org/webgpu/lessons/webgpu-optimization.html)
  motivated measuring submitted geometry and batching by shared material.
- [Filament's material model](https://google.github.io/filament/main/filament.html),
  [local probe projection](https://taosengine.com/docs/api/classes/core.ReflectionProbe.html)
  and [shadow filtering](https://developer.nvidia.com/gpugems/gpugems/part-ii-lighting-and-shadows/chapter-11-shadow-map-antialiasing)
  informed the roughness floor, ray approximation and filtered depth map.
- [Atmospheric scattering](https://ebruneton.github.io/precomputed_atmospheric_scattering/)
  and [water surface frequencies](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-1-effective-water-simulation-physical-models)
  informed the separation of sky glow, aerial perspective and fine wave
  normals. The fixed time of day permits a fitted sky gradient.
- [The temporal AA survey](https://research.nvidia.com/labs/rtr/publication/yang2020survey/)
  and the [Cathedral history filter](../cathedral/site/hall.wgsl) illustrate
  the history validation needed around disocclusions and reflections.
  Spatial sampling avoids reprojecting two moving cars and transparent edges.
  The [WGSL](https://www.w3.org/TR/WGSL/) and [WebGPU](https://www.w3.org/TR/webgpu/)
  specifications guided derivative placement and optional timestamp queries.

All code, geometry, materials, HUD and images for this experiment are
original under the [repository MIT license](../../LICENSE). The links above
are technical references. No third-party runtime assets, game engine,
music, models or textures are shipped.
