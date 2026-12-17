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

## Simulation

A scene unit represents one metre. Gravity is 9.81 m/s². The sphere
intersects the floor of the 4 m diameter vessel. The lip is 0.49 m high
to accommodate the recovered pool depth. The seeded particle volume is
spacing cubed. With seed 13 the budgets are as follows.

| Preset | Particles | Spacing | Padded grid | Density sweeps | Long edge |
| --- | ---: | ---: | ---: | ---: | ---: |
| Eco | 4,859 | 0.1 m | 36³ | 2 | 840 px |
| Fine | 20,849 | 0.0625 m | 56³ | 3 | 1,440 px |

[The solver](site/solve.wgsl) predicts motion with gravity, an angled
submerged pump and pointer forces. The pump recirculates existing water.
The 6.5 m/s speed limit keeps an advective step below one grid cell in
both presets. After prediction and each correction, project particles out
of solids and damp inward normal velocity. Handle the floor and sphere
jointly at their intersection circle.

Each sweep clears the grid, scatters predicted mass to 27 nodes with
quadratic B-spline weights and gathers a position correction. Separate
dispatches synchronize across workgroups. For node mass M, grid pitch h,
particle spacing s and precomputed solid fraction B, the compression
constraint is

    C = max(0, M (s/h)³ + B − 1)
    Δx = −1.65 h Σ w C (node − particle)     (offsets in grid coordinates)

The weighted first moment approximates the gradient. Bound each sweep to
0.2 h and add the displacement divided by the step time to velocity.
Recompute density after displacement for the next sweep. B estimates
kernel support occupied by floor, wall and sphere using smoothed signed
distances. Without it, particles can pile up on the bed without triggering
pressure. Underfilled air cells exert no attraction. The last sweep uses
a half-cell offset relative to the preceding sweeps to reduce grid locking.

Only the last sweep transfers momentum. Signed integer atomics at 1/4096
resolution keep grid sums independent of scheduling. Even 21,000 particles
at the speed cap fit in a single i32 accumulator. Blend 14% of interpolated
velocity into particle velocity to damp unresolved modes. There is no
added cohesion, reseeding or artificial surface tension.

## From particles to pixels

1. [Fit kernels](site/surface.wgsl) once per rendered frame. Bin particle
   indices in GPU linked lists with cell width 2.5 s. Accumulate mean
   offset and covariance in the surrounding 27 bins using compact weights
   (1 − squared normalized distance)² within support. Shift toward the mean
   by at most 0.55 s, tapering to zero at solids. The positive shape
   matrix aI + bC shares the eigenvectors of covariance C. A diagonal floor
   keeps thin sheets invertible, the trace bounds every radius to √3 s,
   isolated drops have radius 0.6 s, and crowded coincident samples get a
   larger isotropic core. The rendering grid is independent of the solver.
2. Rotate the matrix into camera space. Its projected 2×2 block gives an
   ellipse. The conditional mean and Schur complement give the tilted
   midpoint and half chord along each orthographic ray. Draw six vertices
   per particle in a single triangle list. Max blend front depth. Add
   chords normalized by projected area so each integral equals s³.
3. [Filter](site/screen.wgsl) at full resolution. Walk outward on each
   side in two separable passes with 10 or 12 taps per side. Follow local
   slope, reject nearer occluders and clamp a farther layer to a small
   setback at the edge. Two shorter contiguous passes suppress stride
   patterns. All four passes retain the original coverage mask and reuse
   two half-float depth and thickness attachments.
4. [Trace transmission](site/optics.wgsl) through a fresh trilinear
   occupancy texture packed from the corrected particle grid. Follow the
   first liquid interval for up to 9 or 16 samples, interpolate the exit
   and estimate its inward normal from the density gradient. The nearest
   opaque intersection bounds travel. Sub-grid spray falls back to the
   normalized chord and a locally parallel interface.
5. [Shade](site/light.wgsl) with depth-derived normals, water IOR 1.333,
   Schlick Fresnel and Snell refraction. The effective absorption rates
   (0.48, 0.155, 0.086) per metre include suspended matter and are artistic
   estimates. A 1 cm film transmits about 99.5% of red light, a metre about
   62%. Secondary rays intersect the analytic brass, rim, bed and studio
   even off screen. A softer, higher window keeps the bed visible.
6. Trace an overhead light through the top of the density field. Project
   refracted samples onto a 128² bed map with normalized additive disks.
   Sample the bounded gain at the actual bed hit. Tone map, encode and
   apply current-frame contrast-sensitive antialiasing. No history crosses
   moving reflections or camera cuts.

## Limits

This is a finite-iteration density relaxation. It reduces compression
without solving a global divergence equation. Fixed-point rounding,
particle layering near solids, residual density error, dissipative
transfers and imperfect momentum conservation remain. An invisible
extension of the wall and a ceiling retain extreme splashes. Below 18
callbacks per second the catch-up cap slows simulated time.

The screen records one visible front. Its filtered envelope and the
coarser exit volume can disagree at silhouettes and thin sheets. Closely
spaced layers can merge. Separate droplets can contribute to the same
chord. The ray budget bounds attenuation in deep water. Total internal
reflection gets one reflected ray. There is no recursive water image in
the brass or subsequent re-entry after an exit. Steep spray can sparkle.
The overhead map approximates focusing on the bed alone, with a simple
sphere mask. No spectral transport, foam or entrained air is simulated.

See the [matched frames, alternatives and measurements](../../docs/fluid-laboratory/README.md).
Source, shaders, geometry and captures are original and covered by the
[repository MIT license](../../LICENSE).
