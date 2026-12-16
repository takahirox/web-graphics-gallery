# Moving through The Light Cathedral

[Issue #9](https://github.com/takahirox/web-graphics-gallery/issues/9) ·
[Rendering design](../../experiments/cathedral/README.md#moving-camera-reconstruction) ·
[Lighting study](README.md)

During a slow turn the near brass showed **39% less frame-to-frame
error** and the farther flutes **50% less**. The corresponding bright
outlier counts fell from 62 to 24 and 159 to 41. Settled horizontal
edge contrast changed by about 1% in each crop.

Each strip shows moving frames 3, 6, 9 and 12 from left to right, followed
by the last pose after convergence. Open the PNGs at native size to inspect
the edges. All captures come from the WebGPU renderer.

| Main at 86916be | With filtering and reprojection |
| --- | --- |
| ![Original close brass](motion/base-brass.png) | ![Filtered close brass](motion/brass.png) |
| ![Original distant flutes](motion/base-flutes.png) | ![Filtered distant flutes](motion/flutes.png) |
| ![Original aisle walk](motion/base-aisle.png) | ![Filtered aisle walk](motion/aisle.png) |

## Diagnosis

The assigned tree matched main at
`86916be6bae7b168e01d5de9c997b889cb9e003e`. Drag, keyboard and stick input
all invalidated the image. While moving, the old renderer used sample one
at the pixel center and kept overwriting the same history slot. At rest,
jitter and linear averaging converged over 16 frames. The scene lighting
and probe were already stable across camera changes. The mineral texture
already averaged height slopes and roughness in its mips. The narrow
curved brass could still send neighboring reflection rays to very different
parts of the bright windows at the same roughness.

In separate diagnostic runs on main I varied only the shader, rebuilding
the corresponding still references each time. Mean absolute errors in
the near and far crops were 6.25 and 10.61 display levels. Substituting
scene color for haze gave 6.45 and 11.46. Removing the shadow factor
from sunlight gave 4.65 and 8.69 and raised distant bright outliers to
380. Omitting the environment term gave 1.51 and 3.36. Omitting direct
specular as well barely changed those results. These are interventions
on the lighting, so the numbers do not decompose additively. Reflected
detail dominated this view. The problem also appeared at fixed size
before any CSS scaling. Retain the four-comparison shadow filter, full
lighting solution and twelve shaft samples.

## Measurement

The [motion test](../../tests/motion.js) draws at 480 × 270 with four
gathers, dispersion 1 and 15° sun (0° for the caustic floor). Both versions
use the same 16-sample warm-up pose, four moving warm-ups, twelve recorded
poses and final stop. The two column crops share a 0.002 radian/frame
turn. The aisle path moves across and along the piers, revealing the
window behind them. The floor and optics paths move forward and sideways
respectively. Probe build counts must stay fixed throughout each path.

For each pose, subtract an independently accumulated 16-sample image from
that version's moving frame. This removes the change in the underlying
view without estimating optical flow. Use (R + 2G + B) / 4 on the 0–255
canvas before encoding. Error is mean absolute residual. Fluctuation is
the mean absolute difference of successive residual maps at the same
screen pixels. It includes shifting residual edges. Bright outliers count
pixels above 200 with positive residual above 40 across all twelve frames.
The column target set from the baseline was at least 30% fewer outliers
and 30% lower fluctuation in each crop. Also require 90% of baseline
settled horizontal contrast (mean absolute adjacent-pixel difference).

| Crop | Error, before → after | Fluctuation | Bright outliers | Settled contrast |
| --- | ---: | ---: | ---: | ---: |
| Brass | 6.25 → 5.00 | 10.72 → 6.52 | 62 → 24 | 19.77 → 19.70 |
| Flutes | 10.61 → 6.27 | 16.69 → 8.30 | 159 → 41 | 19.25 → 19.03 |
| Aisle | 7.68 → 5.36 | 11.25 → 7.80 | 128 → 112 | 13.18 → 12.77 |
| [Floor before](motion/base-floor.png) → [after](motion/floor.png) | 1.61 → 1.50 | 2.33 → 2.17 | 0 → 13 | 3.92 → 3.66 |
| [Prism and pool before](motion/base-optics.png) → [after](motion/optics.png) | 7.53 → 5.66 | 7.74 → 8.18 | 588 → 220 | 8.60 → 8.43 |

The long reflected lines are more continuous. Fine moving edges remain
softer than the final exposure. Moving horizontal contrast was 16.55 and
16.79 on the brass and flutes. A first attempt using a wider cube footprint
and more persistent history softened near brass to 11.42 and increased
its error to 6.85. Centering samples along the curved normal and reducing
glossy history helped retain the lines. The walking sequence shows no
obvious duplicate pier or lingering window on the exposed wall. Some
subpixel trim still breaks up. The floor gained 13 bright excursions in
706,800 pixels. The optics crop has higher residual fluctuation despite
lower average error. Water ripples, facet changes and jittered silhouettes
still sparkle. The pool and prism deliberately reject transported color.
This trades some flicker for protection against stale secondary images.

### Intermittent drag

At the same average turn speed, a one-pixel drag can advance yaw by
0.004 radians on one draw and leave it unchanged on the next. Switching
to an unfiltered first sample on every pause made highlights jump.
The renderer now keeps the moving filter for two unchanged draws and
eases jitter toward the pixel center. A full stop costs two extra draws
before the independent 16-sample exposure begins. Gaps of three or more
draws still enter stationary sampling.

The SwiftShader rerun against `7818f32` used four warm-up pairs and
twelve recorded pairs per crop at 480 × 270. Fluctuation covers all 23
transitions. Same-pose change measures the mean absolute brightness
difference within each pair. Both frames share a 16-sample reference.
Outliers count all 24 frames. The regression requires a 30% reduction
in each of these three metrics and at least 90% of settled contrast.

| Crop | Fluctuation | Same-pose change | Bright outliers | Settled contrast |
| --- | ---: | ---: | ---: | ---: |
| Brass | 6.38 → 4.01 | 3.89 → 1.86 | 58 → 17 | 19.74 → 19.67 |
| Flutes | 10.12 → 5.24 | 6.46 → 2.28 | 169 → 63 | 19.08 → 18.87 |

These strips show both draws at poses 6 and 12, followed by the settled
last pose. Each final crop matched its fresh reference pixel for pixel.

| Main at 7818f32 | With pause handling |
| --- | --- |
| ![Original intermittent brass](motion/base-brass-intermittent.png) | ![Filtered intermittent brass](motion/brass-intermittent.png) |
| ![Original intermittent flutes](motion/base-flutes-intermittent.png) | ![Filtered intermittent flutes](motion/flutes-intermittent.png) |

### Slow drag and stop

Keeping the same 0.004 radian step but drawing six times per pose
exposed a flash on draw four. At `aa99d79`, the first stationary
sample replaced the filtered image in one draw. Across twelve poses
the bright pixel count jumped from 4 to 39 on brass and from 15 to
111 on flutes. The renderer now fades in the independent exposure
over the last centered view. On draws three and four the counts held
at 4 and 15 respectively. Main had zero on both fourth draws.

The SwiftShader comparison below uses 72 frames per crop at 480 × 270.
Same-pose change covers the 60 transitions within poses. After draw
six at the last pose, the test also checks every draw until sample 16.
The last column gives the largest mean brightness change between
consecutive frames during that final stretch.

| Crop on main → filtered | Fluctuation | Same-pose change | Bright outliers | Settled contrast | Peak change after draw six |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Brass](motion/base-brass-slow.png) | 3.19 → 1.29 | 2.44 → 0.47 | 58 → 23 | 19.74 → 19.67 | 1.86 → 0.78 |
| [Flutes](motion/base-flutes-slow.png) | 5.10 → 1.76 | 3.89 → 0.55 | 169 → 88 | 19.08 → 18.87 | 2.08 → 1.05 |

The strips show draws three through six of the last pose and the
settled result. The last crop in each strip matched a fresh exposure
pixel for pixel. Some bright flecks from the moving image persist
for several draws as the stationary detail comes in.

| Before the fade at aa99d79 | With the fade |
| --- | --- |
| ![Brass flash](motion/review-brass-slow.png) | ![Brass settling](motion/brass-slow.png) |
| ![Flute flash](motion/review-flutes-slow.png) | ![Flutes settling](motion/flutes-slow.png) |

## Design references

- [Yang, Liu and Salvi](https://research.nvidia.com/labs/rtr/publication/yang2020survey/)
  distinguish accumulation from history validation. Compare the
  [Babylon.js WebGPU shader](https://github.com/BabylonJS/Babylon.js/blob/master/packages/dev/core/src/ShadersWGSL/taa.fragment.fx)
  with optional velocity reprojection and clamping and the
  [three.js WebGPU TRAA node](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/tsl/display/TRAANode.js)
  with variance clipping. The static hall can reconstruct motion from
  depth. Four individually validated taps and a five-point color bound
  fit in the film pass. No velocity target or extra full-screen pass.
- [Filament's GGX model](https://google.github.io/filament/main/filament.html)
  maps perceptual roughness to alpha. Its
  [specular AA controls](https://google.github.io/filament/main/materials.html)
  motivate the variance cap. Filtering reflected directions also matters
  here because much of the brass light comes from the probe. Coverage
  MSAA alone would leave that shading variation inside triangles.
- [SVGF](https://research.nvidia.com/labs/rtr/publication/schied2017spatiotemporal/)
  combines temporal information and spatial filtering for noisy transport.
  Our static surface cache already integrates the diffuse paths. Keep it
  independent of film validity. A full variance pyramid would also filter
  sharp deterministic architecture.
- [FidelityFX temporal reconstruction](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/super-resolution-temporal/)
  illustrates reactive masks and separate render and presentation grids.
  At Auto scale 0.65, display-grid history would cover 2.37 times as many
  pixels before accounting for DPR. At 0.28 the ratio exceeds 12. A
  display-sized resolve would also need current depth reconstruction
  across resolution changes and better correspondence for secondary rays.
  The internal-grid resolve already costs measurable time. Keep the
  existing adaptive budget and invalidate on changes. No upsampler speed
  or quality gain was demonstrated. This is a design and cost comparison.

## Performance and limits

Chromium 160.0.8195.19 on macOS reported Google SwiftShader WebGPU and
25,231 triangles. These are software measurements. No physical GPU or
phone was tested. [Baseline samples](motion/base.json) and
[filtered samples](motion/filtered.json) include timing arrays, crop
measurements and Auto logs. Each fixed-size row uses the same camera
function, six warm-ups, 30 moving draws serialized at queue completion,
and a separate run with requestAnimationFrame. Pass medians use optional
WebGPU timestamps. Times are in milliseconds.

| View | Median / p90 / p95 on main | Median / p90 / p95 filtered | Mirror / main / film on main | Mirror / main / film filtered | RAF Hz before → after |
| --- | --- | --- | --- | --- | ---: |
| Detail 480 × 270 | 13.25 / 14.40 / 14.80 | 15.90 / 17.50 / 19.20 | 1.07 / 9.69 / 1.93 | 1.09 / 10.97 / 3.40 | 60 → 60 |
| Aisle 480 × 270 | 15.55 / 16.40 / 16.90 | 18.25 / 19.20 / 19.80 | 1.53 / 11.35 / 1.95 | 1.60 / 12.83 / 3.33 | 60 → 60 |
| Center 480 × 270 | 14.15 / 15.00 / 15.20 | 16.45 / 16.80 / 17.50 | 2.09 / 9.23 / 2.03 | 2.21 / 10.51 / 3.26 | 60 → 60 |
| Detail 960 × 540 | 39.85 / 41.50 / 41.70 | 58.05 / 62.90 / 64.10 | 1.25 / 30.12 / 7.56 | 1.41 / 41.86 / 14.10 | 24.7 → 17.3 |

The cost at higher resolution is substantial on this adapter. In an
earlier 960-wide comparison, blending adjacent cube mips took 54.15 ms
median versus 49.70 with bilinear sampling of the selected mip. The
two column fluctuation scores with adjacent mip blending were 6.63 and
8.35. Keep the cheaper single mip and the two directional taps. An
abrupt mip transition remains possible. Treat timing differences as
estimates. Under heavier load even the old center at 480 wide measured
55.65 ms median. Callback cadence can also hide queued GPU work.

Screen textures grow from about 31 to 35 bytes per internal pixel with
a second depth24plus target, assuming four bytes per depth sample.
That adds about 0.49 MiB at 480 × 270, 1.98 MiB at 960 × 540 and
8.01 MiB at the 2.1 MP desktop base cap. A 1.5× photo can add about
18 MiB. The eight extended camera uniforms plus one previous camera
add 256 bytes before alignment. Resize destroys the old targets.
History validation runs inside the existing film pass without new
readbacks. Only the tests copy HDR pixels to the CPU.

The stop transition adds a four-byte display texture on the second
unchanged draw after motion. It costs another 0.49 MiB at 480 × 270
or 8.01 MiB at the desktop cap. Each stop copies the centered canvas
once on the GPU. The film pass reads it for stationary samples 1–15.
Resize releases it and a fresh photo exposure needs no copy. The timing
tables above predate this display change.

The warm center reached 16 samples in 234.7 ms before and 249.5 ms
afterward. Cold detail at 480 wide took 1192 and 1685 ms including the
first draw. A switch from 15° to −36° took four gathers with GPU compute
times of 2.83, 1.86, 1.91 and 1.78 ms in the filtered center run.
Camera changes alone dispatched no gathers and preserved the radiance
field. Forced lighting rebuilds on every frame gave 83.1 ms median, 97.2 ms
p90 and 107 ms p95 at the same size in a separate run.

The [browser suite](../../tests/browser.js) samples Auto separately.
A held right arrow drives 37 draws after a drag or two-finger walk.
After six warm-up intervals, timing uses the next 30 diagnostic updates.
The desktop viewport was 1060 × 720 at DPR 1 and the emulated touch
viewport 390 × 844 at DPR 3 with timestamp queries disabled. Auto uses
actual callback intervals, so these runs can cover different angles
and sizes.

| Auto | Internal pixels on main | Median / p90 / p95 ms | Internal pixels filtered | Median / p90 / p95 ms |
| --- | --- | --- | --- | --- |
| Desktop | 689 × 468 | 27.30 / 30.80 / 31.00 | 689 × 468 | 33.55 / 35.40 / 36.80 |
| Touch | 427 × 924 | 33.00 / 36.10 / 36.70 | 297 × 642 → 231 × 501 | 37.95 / 48.80 / 49.80 |

The resize draw discarded history. The next small turn could reuse it.
Both viewports converged and slept. The desktop test walked to the pool
and down the aisle, turned around, reset, edited both sliders, exported
a 1590 × 1080 PNG, resumed, hid the document and resized. Touch look and
stick input changed the image together. All presets and failure screens
passed without unexpected console, asset or WebGPU errors.

The browser suite also reads the High canvas before and during the first
two animation callbacks after pressing W or engaging the touch stick from
idle. At `0445e84` both inputs restarted stationary sampling at one before
the camera moved. With the fix, the zero-time callback kept all 16 samples
and every canvas byte matched the settled image. The next callback moved
forward and reported reprojection frame 1. This passed on Chromium
SwiftShader at 1060 × 720 and 585 × 1266 internal pixels, and in separate
keyboard and touch checks at 480 × 270 and 390 × 844 respectively.

The [linear HDR test](../../tests/history.js) changes the previous exposure
from one to sixteen samples before the same translation. At 320 × 180,
42,916 opaque pixels changed with the prior frame. All 13,505 tag-zero
pixels were independent of it. Readbacks were finite and nonnegative.
A rapid turn, teleport, size change and settled image each matched a
fresh rendering. Moving during GI updates, then changing sun, dispersion,
bounce budget and GI mode exercised lighting invalidation. The existing
[transport tests](../../tests/transport.js) still passed the partition,
energy and camera-independent field checks.

## Reproduction

Use the [pinned setup](../../README.md#build-and-run). Run these commands
from the checkout root. The archived build gets its own WASM and graph.
The measurements above used `86916be`. For a fresh comparison use
`7818f32`, which adds the focus behavior expected by the current browser
tests. Both revisions have identical shaders, renderer, scene generation
and quality settings. The new focus tests exercise navigation before the
Auto run, so repeat both sides when comparing Auto timings.
Both versions use the current Playwright drivers. The browser and motion
tests serve the working directory's dist folder. The fixed-size benchmark
can intercept the archived assets using BASELINE.

```bash
npm ci
npx playwright install --only-shell chromium
npm run build
npm test
npm run motion
root=$PWD
base=$(mktemp -d)
git archive 7818f32f748f54aa54f69ccf9f7815f4950034c1 | tar -x -C "$base"
(
  cd "$base"
  npm run build
  BASELINE=1 node "$root/tests/browser.js"
  BASELINE=1 node "$root/tests/motion.js"
)
BASELINE="$base/dist" PREFIX=base npm run benchmark -- detail aisle center
PREFIX=final npm run benchmark -- detail aisle center
WIDTH=960 BASELINE="$base/dist" PREFIX=base npm run benchmark -- detail
WIDTH=960 PREFIX=final npm run benchmark -- detail
npm run benchmark -- center pool aisle
STAGE=rebuild npm run benchmark -- center
```

See `evidence/motion/` in each build for lossless strips, per-pose
metrics, history counts and full settled JPEGs. The driver measures
canvas pixels before compression and outside the timed benchmark.
`evidence/browser/` holds the Auto logs and control captures.
`evidence/*measure*/` holds the fixed-size frame and pass samples.
