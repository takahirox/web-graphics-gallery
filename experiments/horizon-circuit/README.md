# The Horizon Circuit

Race a 3.25 km coastal loop at sunset. Start from rest after a three-second
countdown, cross all 24 gates and beat your ghost on the next attempt. [Watch a run](../../docs/horizon-circuit/lap.mp4)
or [build the gallery](../../README.md#build-and-run).

## Driving

| Action | Keyboard | Touch |
| --- | --- | --- |
| Start and accelerate | W or ↑ | Hold Gas |
| Steer | A/D or ←/→ | Hold either arrow while using the pedals |
| Brake, then reverse | S or ↓ | Hold Brake |
| Slide | Space while steering | Use the regular brake for tight turns |
| Pause or resume | P | Pause or Resume |
| Restart from the grid | R | Retry |
| Return to the centre of the road | X | Settings → Recover, then Resume |
| Toggle camera | C | Settings → Camera |

Ease off before the amber chevrons. The orange and cream kerbs separate
asphalt from loose gravel. A light steering tap usually suffices at speed.
The turquoise posts mark timing planes across the whole road. Barrier
contacts scrub speed. Driving back through a gate, crossing in the wrong
orientation, skipping a gate, recovering or reaching ten minutes voids the
attempt. Retry to clear the penalty. The ghost has no collision shape.
Settings lets you hide it, choose quality or inspect frame interval,
resolution and submitted world triangles. The game is silent.

A local personal best is stored under `horizon.inputs.v1`. An asterisk
means the browser couldn't save it. The record still works in this tab.
An invalid or incompatible recording is ignored. No network account or
service is involved. A secure context with WebGPU and WebAssembly is
required. A lost device needs a page reload.

## How it works

1. [main.js](site/main.js) merges pointer IDs and key codes into five bits.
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
4. The bicycle model uses metres, seconds and radians. Front and rear slip
   angles depend on lateral speed, wheelbase and yaw rate. The tyres share
   their acceleration budget between longitudinal demand and cornering.
   Steering authority falls with speed. The handbrake reduces rear grip.
   Power falls with speed against quadratic drag and rolling resistance.
   Gravity acts along grade and bank. Body pitch and roll follow filtered
   acceleration. Wheels follow the surface, with steering and spin in WGSL.
   This models continuous contact and has no jumps or independent spring travel.
5. Integrate velocity in the car frame, rotate into track coordinates
   and divide tangential displacement by `1 − curvature × offset`.
   This lets a driver cut a tighter line. The rails bound the entire road
   coordinate strip. Each step constrains the projected chassis extent,
   damps tangential velocity and reflects the outward component. The car
   cannot jump to a nearby part of the circuit. The signed interval swept
   each step must cross only the expected next gate in the forward direction.
   A normal tick travels under one metre. Gate spacing exceeds 135 m.
6. A best run retains one input byte per tick and a pose every six ticks,
   plus the exact finish. Reloading re-simulates up to 72,000 bytes and
   accepts only an exact valid finish. Ghost interpolation uses the live
   clock, including the shorter last segment. There is no trusted saved score.
7. [mesh.rs](src/mesh.rs) sweeps the coupé, builds the island in rings
   around the road and batches immutable indexed geometry by sector.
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
   local rail planes and sample a moving mountain envelope and sky. Individual
   reflected trees and reflected vehicles are absent. The road has a sheen
   but there is no hidden wet-grip state.

Auto targets up to 1.25 million pixels and adjusts linear resolution every
60 active samples between 55% and 100% of that budget. It switches from
4× MSAA to single sampling below 85%. Eco caps at 440,000 pixels, Fine at
2,304,000 with 4× MSAA. All tiers use derivative-filtered stripes and
attenuate grain at distance. There is no temporal history to invalidate on
a reset, collision, camera cut or resize. Fine reduces silhouette stair-steps.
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
- [Filament's material model](https://google.github.io/filament/Filament.html),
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
