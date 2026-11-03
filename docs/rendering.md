# Rendering speed

The page draws with the GPU (WebGL 2). View → Render quality shows the frame rate and the GPU in use, and lets you trade looks for speed (see [View menu](interface.md#view-menu)).

## How the renderer keeps it fast

What usually limits the frame rate is not the GPU's speed but the number of separate objects it is asked to draw. Each one costs the browser time on the CPU, and each is drawn up to three times a frame: for the view, the sun's shadow map and ambient occlusion. So the renderer keeps that number low:

- **The static world is merged** into one mesh per floor and material once it is built: walls, floors, ceilings, furniture and stairs. The two-floor INRIA building, about 2,200 pieces, is drawn with about 250. Doors and elevator cars (they move) and glass (see-through) stay separate. Walls cut down in the orbit view are merged by cut height, so the cutaway lowers each group as one.
- **People outside the view are skipped**, and so are people outside the shadow map's and each sensor camera's view.
- **Each person has one skeleton.** A person is several meshes bound to the same bones: body, clothes, shoes, hair, eyes. They all share one skeleton, so the person's bone matrices are computed and uploaded to the GPU once a frame.
- **Ambient occlusion is computed from the depth of the view just drawn**, so the scene is not drawn a second time for it.

## Frame times

Frame times on a laptop RTX 2000 Ada, 1600 × 900, medium quality, measured with [`tools/bench_render.mjs`](tools.md#toolsbench_rendermjs) (CPU and GPU work, the GPU waited for):

| Scenario | Frame time | Draw calls |
|---|---|---|
| INRIA, two floors, 54 people | 13–15 ms (60 fps on a 60 Hz display; 65–75 fps possible) | about 1,500 |
| Plaza, 22 people | 6.5 ms | 606 |
| Office, 21 people | 6–7 ms | 402 |
| Station, 26 people | 7–8 ms | 594 |

Without the measures above, the INRIA building took 36–42 ms (23–28 fps) and 9,000 draw calls. Lidars and cameras render the same scene and gain the same way: a 2D lidar sweep in the INRIA building takes 3.6 ms (see [Cost](sensors.md#seeing-what-they-measure) for the others).

## Which GPU the browser uses

View → Render quality shows the frame rate and the GPU. If it says *no GPU (software)*, the browser has hardware acceleration off or blocked: turn on *Use graphics acceleration when available* in its settings, then check `chrome://gpu`. Laptops with two GPUs (Intel or AMD, plus NVIDIA):

- **Linux, NVIDIA in on-demand mode**: the browser draws on the integrated GPU. Start it on the NVIDIA GPU with `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia google-chrome http://localhost:8080` (or `prime-run google-chrome …` where that exists). Close every other Chrome window first, or add `--user-data-dir=/tmp/socnav-chrome`, because a new window otherwise joins the running browser on the old GPU.
- **Linux, NVIDIA in performance mode** (`prime-select query` says `nvidia`): everything already draws on the NVIDIA GPU.
- **Windows**: Settings → System → Display → Graphics, set the browser to *High performance*.

## Still slow

View → Render quality → Low (no ambient occlusion or bloom), fewer people, a smaller window, and keep the tab visible. Sensors add their own renders: see [their cost](sensors.md#seeing-what-they-measure) and switch off the ones you don't need.
