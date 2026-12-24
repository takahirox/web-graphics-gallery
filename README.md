# Web Graphics Gallery

Independent computer graphics experiments that run in a browser. The gallery
has no runtime dependencies. Each experiment chooses its own language, graphics
API, assets and controls.

[![The Light Cathedral, a suspended prism above a pool](experiments/cathedral/site/preview.jpg)](https://takahirox.github.io/web-graphics-gallery/)

[![The Fluid Laboratory, water cresting over brass](experiments/fluid-laboratory/site/preview.jpg)](https://takahirox.github.io/web-graphics-gallery/fluid-laboratory/)

[![The Horizon Circuit, a dusk time trial on a mountain coast](experiments/horizon-circuit/site/preview.jpg)](https://takahirox.github.io/web-graphics-gallery/horizon-circuit/)

[![The Spatial Atelier, a furnished studio in window light](experiments/spatial-atelier/site/preview.jpg)](https://takahirox.github.io/web-graphics-gallery/spatial-atelier/)

[![The Hidden Treasure, an open jeweled coffer in the simulated parlor](experiments/hidden-treasure/site/preview.jpg)](https://takahirox.github.io/web-graphics-gallery/hidden-treasure/)

## Build and run

Use Bash, Git, Python 3, Node.js 26.12.1 with npm, [rustup](https://rustup.rs/)
for Rust 1.100.0, and Emscripten 6.0.13.
From the checkout root on macOS or Linux, set up the SDK once in a new directory.

```bash
rustup toolchain install 1.100.0 --profile minimal --target wasm32-unknown-unknown
sdk=$(mktemp -d)/emsdk
git clone --depth 1 --branch 6.0.13 https://github.com/emscripten-core/emsdk.git "$sdk"
test "$(git -C "$sdk" rev-parse HEAD)" = 35659964bc2762fffec0d257997fb61475f765b7
"$sdk/emsdk" install 6.0.13
"$sdk/emsdk" activate 6.0.13
source "$sdk/emsdk_env.sh"
```

Source that environment script again in new shells. With the toolchain active,
run the following commands.

```bash
npm ci
npm run build
npx playwright install --only-shell chromium
npm test
npm run preview
```

On a fresh Linux runner add `--with-deps` to the browser install. Open
[the local gallery](http://127.0.0.1:8080/web-graphics-gallery/). Rebuild
after source changes. The build replaces `dist/` and compiles the WASM from
source. Only the contents of `dist/` are needed on a static HTTP host.
Opening HTML via `file:` can block module, shader and WASM requests.

## The Light Cathedral

Colored windows and sunlit stone illuminate the hall through a cached,
multi-bounce radiosity solution. A build-time ray pass records which surfaces
can see one another. WebGPU updates their light as the sun or prism changes.
The initial load includes a roughly 5 MB visibility graph.

Tab to the scene to highlight its keyboard instructions.
Walk with **WASD** and drag or hold the arrow keys to look around.
On touchscreens move the left stick and drag anywhere on the scene to look.
Walk sideways before reaching the pool to enter either aisle. Press **R** or
use the reset arrow to return to the entrance.
Tab to the sliders to move the sun or vary the glass dispersion.
Low and mobile Auto use two diffuse gathers. Other presets use four.
The pulse icon shows bounce progress and timings. For a comparison, append
`?gi=off`, `?bounces=1` or `?gi=indirect` to the cathedral URL.
The camera button accumulates 16 samples at higher resolution. Use **Save PNG**
when ready and **Done** to resume. **Gallery** returns to the collection.

The live scene needs WebGPU, WebAssembly and a secure context (HTTPS or
localhost). Availability depends on the browser, device and driver. An
unavailable device or failed scene load shows an alert and a gallery link.
See the [sample captures](docs/cathedral/README.md) and [rendering notes](experiments/cathedral/README.md) for the optical
approximations, data format and performance limits.

## The Fluid Laboratory

Open [the local basin](http://127.0.0.1:8080/web-graphics-gallery/fluid-laboratory/).
Rust prepares a seeded release of water. WebGPU simulates its motion in 3D
and reconstructs a transparent surface around a brass sphere.
Drag to stir. Shift-drag or use two fingers to orbit. Scroll or pinch to zoom.
With the canvas focused, use arrows to orbit, + and − to zoom, and Space
to stir. Pause freezes the water while you compose a view. Reset repeats
the release. Set Jet to zero to let the water settle.

Changing quality restarts the basin. Eco reduces particle count and shading
cost. Fine adds detail. Auto chooses a budget and can lower render resolution.
Use Stats for actual dimensions, step count and frame interval.
See the [implementation notes](experiments/fluid-laboratory/README.md)
and [captures and measurements](docs/fluid-laboratory/README.md).

## The Horizon Circuit

Open [the local circuit](http://127.0.0.1:8080/web-graphics-gallery/horizon-circuit/).
Hold W, ↑ or Gas through the countdown. Steer with A/D, ←/→ or the touch
arrows. Slide across the steering pad to change direction without lifting.
Hold Space while turning or slide from Gas up to Drift, then back down
to straighten out. Brake with S, ↓ or Brake. Pass the turquoise gates and finish under
the chequered gantry. Retry with R to race your best lap's ghost.

Rust runs the car and race clock at 120 Hz. WebGPU renders the island,
car and sea. See the [driving guide and research](experiments/horizon-circuit/README.md)
and [complete lap, captures and measurements](docs/horizon-circuit/README.md).
Run `npm run test:horizon` and `npm run benchmark:horizon` after building.
Both write to `evidence/horizon/`.

## The Spatial Atelier

[Open the local studio](http://127.0.0.1:8080/web-graphics-gallery/spatial-atelier/).
Drag to orbit, pinch or scroll to zoom, and choose a thumbnail to place
furniture. Select a piece to move, rotate, recolor or delete it. Switch the
sun to dusk to see the lamp light nearby pieces. The preview uses WebGPU.
**Enter AR** requires an experimental immersive WebXR WebGPU binding, hit
testing, a DOM overlay for editing and alpha passthrough. Availability varies
by browser and hardware.

See the [controls, compatibility and renderer](experiments/spatial-atelier/README.md)
and [captures, XR fixtures and measurements](docs/spatial-atelier/README.md).
After building, run `npm run test:atelier` or `npm run benchmark:atelier`.
Both write to `evidence/atelier/`.

## The Hidden Treasure

[Open the local hunt](http://127.0.0.1:8080/web-graphics-gallery/hidden-treasure/).
Start AR and tap a clear floor or tabletop to hide a chest. Hide one to five
coffers and pass the phone. Immersive play requires WebGPU XR,
hit testing, a touch overlay and alpha passthrough. Depth is automatic where
available. Without it, furniture cannot conceal a chest or block selection. For a simulated
room on any compatible WebGPU browser, choose **Play preview**. Drag to move,
orbit to see around the sofa and tap any visible part of a nearby coffer to collect it.

Read the [safe play and tracking guide](experiments/hidden-treasure/README.md)
and [runtime evidence](docs/hidden-treasure/README.md). After building, run
`npm run test:treasure` for Rust tests, touch play, XR fixtures and timings.
The gallery CI runs this as part of `npm test` and retains `evidence/treasure/`.

## Add an experiment

1. Give the experiment a unique directory under `experiments/`. Keep source
   and assets there. Produce an `index.html` and a preview from the real demo.
2. Extend [the build](scripts/build.sh) to put its public files under
   `dist/<slug>/`. Use relative asset URLs and a link to `../` for the gallery.
   Pin any new build dependencies and document their installation.
3. Append an object to `experiments` in [gallery/gallery.js](gallery/gallery.js).
   Set `path` to `'<slug>/'`, `preview` relative to that path, `title` and
   `description` to plain text, and `techniques` to a short list of labels.
   The gallery creates and numbers the cards in array order.
4. Add tests for the new route, keyboard and touch navigation, interactive
   changes and failure states. Include asset credits and licensing.

## Validation and publication

`npm test` runs Rust and Node tests on the experiment code, then
Playwright Chromium with the SwiftShader WebGPU adapter against a temporary loopback server.
Run `node tests/fluid.js` for the fluid tests alone and `npm run benchmark:fluid`
for active measurements. Both save evidence in `evidence/fluid/`.
The partition and cathedral tests read back HDR lighting and save fixed-exposure
comparisons in `evidence/transport/`.
The suite exercises both desktop and emulated touch viewports. It checks
Tab and Shift+Tab order, control outlines and the canvas focus cue while
switching between keyboard and pointer navigation. Compare the `*-keyboard.jpg`
and `*-drag.jpg` captures to inspect the instructions and viewport edges. See
`evidence/browser/` for screenshots and `results.json` for device context,
camera states, pixel differences and buffer sizes. Tests fail on browser
errors, HTTP errors or missing visible changes. These timings include browser
scheduling and software rendering. They do not predict phone performance.
Run `npm run benchmark` for fixed-size per-frame measurements and clean
captures. See the [benchmark method and research](docs/cathedral/README.md).
Only automated tests pass software-adapter flags to Chromium.

[Gallery CI](.github/workflows/gallery.yml) validates pull requests targeting
`main` and retains browser evidence. Pushes to `main` rebuild and validate
the merged tree, upload `dist/` as the Pages artifact and deploy through the
`github-pages` environment. Pages must use GitHub Actions as its source.

After merge, Issue closure and successful deployment, check the deployment
URL and run the same browser suite against it, keeping the trailing slash.

```bash
GALLERY_URL=https://takahirox.github.io/web-graphics-gallery/ node tests/browser.js
GALLERY_URL=https://takahirox.github.io/web-graphics-gallery/ node tests/fluid.js
GALLERY_URL=https://takahirox.github.io/web-graphics-gallery/ node tests/horizon.js
GALLERY_URL=https://takahirox.github.io/web-graphics-gallery/ node tests/atelier.js
GALLERY_URL=https://takahirox.github.io/web-graphics-gallery/ node tests/treasure.js
```

Record the run URL, merged SHA, actual deployed URL, screenshots and results
per the [development flow](docs/development-flow.md) and
[review guidelines](docs/review-guidelines.md).

## License

[MIT](LICENSE). The gallery mark, shaders, geometry and materials are original.
The preview and validation images were captured from this implementation.
Playwright and Emscripten are development tools and are not shipped with the site.
