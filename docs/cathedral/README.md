# Local validation for #3

These are captures from `npm test` under `/web-graphics-gallery/` on macOS
arm64, with Playwright 1.66.0, Chromium 160.0.8195.19 and ANGLE SwiftShader.
The test ran locally using the Emscripten 6.0.13 SDK. The Actions workflow
generates a separate evidence artifact for each revision.

| Step | Observed result |
| --- | --- |
| Open the [default view](desktop-initial.jpg) on High | Sunlit gables cast diagonal shadows. A beam crosses the left aisle. The pool reflects the halo and refracts the tile grid. The prism splits the view of the warm ring and shaded stone into colored facets. |
| Press [Left and +](desktop-camera.jpg) | The plinth grows and the halo shifts behind the prism. Reset restores the original composition. |
| Set [sun direction to −60°](desktop-sun.jpg) | The bright areas on the gables, diagonal shafts and spectrum on the right move. The unlit surfaces retain cool ambient light. |
| Increase [dispersion to 200%](desktop-dispersion.jpg) | The facets separate colors more strongly and the projected light widens across the plinth. |
| [Drag by touch](mobile-touch.jpg) | The camera moves sideways and up. Tapping reset, the sun slider and the gallery link also worked. |

The tests checked a reset to one history sample on viewpoint and lighting
changes, then waited for new samples. Mean absolute channel differences in
the central image were 19.4 for camera movement, 37.9 for the sun, 4.3 for
dispersion and 39.4 for touch movement on a 0–255 scale.

| Viewport | Low | Standard | High |
| --- | --- | --- | --- |
| Desktop 1060 × 720, DPR 1 | 424 × 288, 61.1 ms | 742 × 504, 61.1 ms | 1060 × 720, 162.5 ms |
| Emulated touch 390 × 844, DPR 3 | 234 × 506, 30.6 ms | 409 × 886, 61.1 ms | 585 × 1266, 162.5 ms |

These short diagnostic windows include browser and software rendering overhead.
High measured 6.2 FPS in both captures. No physical phone was benchmarked.
Auto started at 689 × 468 and 380 × 823 respectively. Unit tests drove Auto
down to 28% and back to 100% with 80 ms and 16 ms intervals.

The WASM tree contained 251 nodes. Node tests checked the root bounds, leaf
count, escape indices, containment, center disc height and repeatability.
The browser suite downloaded a 1590 × 1080 PNG after 16 photo samples.
Forced WebGL 2 initialization failure and invalid WASM each produced an
alert with a static preview link. No HTTP, shader, console or uncaught
JavaScript errors were observed.
