# The Fluid Laboratory

A black enamel instrument holds a shallow pool, a brass sphere and an
angled jet. A bank of water breaks across the sphere on each release.
The graduations on the rim and the rings below the surface give the eye
fixed references for the refracted image.

[Build and open the gallery](../../README.md#build-and-run) first.
The experiment needs WebAssembly, WebGPU and HTTPS or localhost.
Everything runs in the tab. There are no third-party crates, engines,
textures or runtime services.

## Operating the basin

- Drag with one finger or the primary mouse button. The brush pushes up
  through the water under the pointer and follows lateral movement.
  A single view cannot disambiguate depth, so this affects a column along
  the view ray. Space stirs the middle when the canvas has keyboard focus.
- Orbit with Shift-drag, secondary drag, two fingers or arrow keys.
  Zoom by scrolling, pinching or pressing + or −. Elevation and zoom have
  stops so the camera stays above the apparatus.
- Pause stops stepping and leaves the last frame on screen. You can still
  move the camera. Reset restores the seed, jet and view. Quality changes
  also restart the release and retain the jet setting. A zero jet lets
  the water settle. Hidden tabs discard elapsed time.
- Stats shows particles, grid edge, internal resolution, cumulative steps
  and smoothed animation callback interval. For controlled GPU timings see
  the [measurements and research](../../docs/fluid-laboratory/README.md).

## Rust and browser interface

[The Rust crate](src/lib.rs) compiles to a standalone cdylib for
`wasm32-unknown-unknown`. Each instantiation owns one laboratory and
exports linear memory. Offsets are bytes in that memory.

| Export | Contract |
| --- | --- |
| `reset(detail, seed)` | Two u32 inputs. Zero selects Eco. Returns the particle count. Carves the pool, bank and sphere clearance out of a jittered lattice and assigns launch velocities. |
| `particles()` | Offset of the initial particle array. Each 32-byte particle has two aligned float4 records for position with unit mass and velocity with local density ratio. |
| `frame(w,h,dx,dy,zoom,jet,x,y,push,side)` | Ten f32 inputs for internal dimensions, orbit deltas, multiplicative zoom, pump and normalized gesture. Returns the offset of the 128-byte uniform block. |
| `steps(seconds)` | Accumulate f64 elapsed time and return an integer number of 1/90 s steps. Zero clears the clock. Retain the fractional remainder and cap catch-up at five steps per callback. |

The eight float4 slots mirror [common.wgsl](site/common.wgsl). Rust sets
spacing and domain dimensions, obstacle, projection scale, orthonormal basis,
pump, viscosity and brush. The browser reacquires views after reset because
the particle allocation may grow WASM memory. Only reset uploads particles.
During live motion [the bridge](site/gpu.js) writes the uniform, encodes
the passes and submits without waiting for completion or mapping buffers.

## From particles to pixels

1. Clear the padded 3D grid. [Scatter](site/solve.wgsl) particle mass
   and momentum onto 3×3×3 nodes with quadratic B-spline weights. Each
   cell has four signed atomics in units of 1/4096. Even if all 21,000
   particles occupied one node at the 6.5 speed cap, momentum would fit
   in i32. No per-cell lists can overflow. Work is linear in the number
   of particles plus grid size.
2. A separate dispatch gathers from the completed grid. Eight particles
   per cell is the reference density. Positive excess density drives an
   outward acceleration using the weighted first moment of the stencil.
   The inverse second moment of the quadratic kernel gives the factor
   4 divided by cell spacing in grid coordinates. Blend 24% of the local
   grid velocity into the retained velocity for numerical viscosity.
   Apply gravity, pump and gesture, limit speed, advance, then project out
   of the floor, perimeter, ceiling and sphere with damped normal rebound.
   The sphere meets the floor along a circle, handled as a joint constraint.
   Only each particle's owner writes its record. No other particle is
   read during gather.
3. [Rasterize](site/surface.wgsl) four vertices per particle into two
   half-float targets. Max blending finds the front hemisphere. Additive
   blending integrates chord length scaled by represented volume.
   Low-density spray uses smaller radii. [Two separable passes](site/screen.wgsl)
   smooth depth and thickness together, attenuating across depth jumps.
   Empty pixels stay empty. Recenter depth before the intermediate
   half-float store to preserve precision near the focus.
4. [Shade](site/light.wgsl) with depth-derived normals and analytic
   intersections. The same sphere, cylindrical rim, bed and studio floor
   occlude primary rays and appear in secondary rays outside the frame.
   Use water IOR 1.333, Schlick reflectance, Snell refraction and
   per-channel exponential attenuation bounded by the next opaque hit.
   Fine adds an approximate exit ray and a bounded curvature-based light
   concentration on the bed. A procedural HDR window and strip light,
   contact falloff and analytic soft shadow masks light the installation.
   Tone map, encode for display, then blend high-contrast pixels toward
   their immediate neighbours. No frame history survives a moving crest.

## Limits

This is a weakly compressible visual model. Mass is carried by a fixed
population. Grid mass is quantized, pressure is capped, and the velocity
blend dissipates small eddies. The pump adds energy to existing particles.
An invisible extension above the rim and a ceiling retain extreme splashes.
Below 18 callbacks per second the catch-up limit slows simulated time.

The depth field holds one visible layer. Overlapping sheets can merge,
hidden water can contribute to thickness, and grazing spray can show
scalloped edges or sparkle. The exit direction assumes locally parallel
interfaces. The brass reflects an approximate studio, without a recursive
image of the water. The light concentration is a local proxy and cannot
project a true caustic onto a distant wall. No spectral transport, foam
model or entrained air is simulated.

Source, shaders, geometry and captures are original and covered by the
[repository MIT license](../../LICENSE).
