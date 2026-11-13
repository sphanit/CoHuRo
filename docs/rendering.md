# Rendering speed

The page draws with the GPU (WebGL 2). View → Render quality shows the frame rate and the GPU in use, and lets you trade looks for speed (see [View menu](interface.md#view-menu)).

## How the renderer keeps it fast

What usually limits the frame rate is not the GPU's speed but the number of separate objects it is asked to draw. Each one costs the browser time on the CPU, and each is drawn up to three times a frame: for the view, the sun's shadow map and ambient occlusion. So the renderer keeps that number low:

- **The static world is merged** into one mesh per floor and material once it is built: walls, floors, ceilings, furniture, stairs and door frames. The two-floor INRIA building, about 2,200 pieces, is drawn with about 250. What moves is merged within the part that moves: a door's leaf with its handles, an elevator car. Glass (see-through) stays separate. Walls cut down in the orbit view are merged by cut height, so the cutaway lowers each group as one.
- **Lidars and depth images see the world as one mesh per floor.** They draw everything with a single material, so for them the static world, glass included, is one position-only mesh per floor (and per door leaf), made once with the world. A 90° lidar sector in the INRIA building draws a handful of meshes of the world instead of about 100.
- **People outside the view are skipped**, and so are people outside the shadow map's and each sensor camera's view. Sensors also leave out people beyond their range before looking for what to draw.
- **Each person has one skeleton.** A person is several meshes bound to the same bones: body, clothes, shoes, hair, eyes. They all share one skeleton, so the person's bone matrices are computed and uploaded to the GPU once a frame. The bones themselves are left out of the search for things to draw, which visited about 65 of them per person in every render.
- **Thin see-through parts are drawn in one pass.** Eyelashes, brows and the soft edges of hair are transparent and two-sided, which three.js would otherwise draw twice and set up again each time, for every person in every render.
- **Ambient occlusion is computed from the depth of the view just drawn**, so the scene is not drawn a second time for it.
- **A sensor measuring at the same moment as another reuses its scene setup**: the scene's positions are worked out once per simulation step, not once per lidar.
- **Bones work out where they are only when asked.** The poses laid over the animation clips (a head turning to look, hands on a keyboard, a desk or a stair rail, feet on steps) ask for bones' positions several hundred times a person, turning bones in between. While people are posed, a bone's position is computed once per change instead of at every question, and bones nobody asks about (fingers, mostly) wait for the pass the renderer makes anyway.
- **A lidar's rays are resolved on the GPU.** A sweep is drawn as a depth image, and a second small pass finds each ray's range in it, so what comes back to the page is one number per ray: 80 kB for a Mid-360 sweep of 20,000 rays. The page only applies the range limits and the noise and builds the points.
- **Everything the sensors measured in one frame comes back in one copy.** Fetching a result from the GPU is a round trip to the browser's GPU process that costs about the same for a 3 kB scan as for a megabyte of image, so the scans, point clouds and colour and depth images of a frame share one buffer and one round trip.

## Frame times

Frame times at 1600 × 900, medium quality, measured with [`tools/bench_render.mjs`](tools.md#toolsbench_rendermjs) (CPU and GPU work, the GPU waited for) on two computers: a desktop with a GTX 1070 and an i7-7700K, and a laptop with an RTX 2000 Ada and a Core Ultra 7 165H.

| Scenario | Desktop, GTX 1070 | Laptop, RTX 2000 Ada | Draw calls |
|---|---|---|---|
| INRIA, two floors, 54 people | 19 ms (53 fps possible) | 10.5 ms (95 fps possible) | 1,360 |
| Plaza, 22 people | 8.3 ms | 5.2 ms | 549 |
| Office, 21 people | 8.4 ms | 5.0 ms | 351 |
| Station, 26 people | 10.6 ms | 5.6 ms | 525 |

Most of a frame's time is spent by the CPU, handing each draw call to the browser, not by the GPU: on both computers the GPU is busy about half the time or less. So a faster CPU helps more than a faster GPU.

Lidars and cameras render the same scene, so the same measures apply to them. On the laptop, in the INRIA building: a 270° 2D lidar sweep takes about 2 ms, a Livox Mid-360 sweep about 4 ms and a 640 × 400 RGB-D image about 4 ms to render and 3 to read back (see [Cost](sensors.md#seeing-what-they-measure) for the others).

## With ROS 2 and many sensors

Sensors are rendered for every simulation step they are due in, so what they cost per simulated second is set by their rates, not by the view's frame rate. Shelfy in the INRIA building (two SICK TiM 2D lidars, a Mid-360 and an RGB-D camera, all at 20 Hz) with ROS connected, on the two computers above (real-time factor, and the view's frame rate):

| | Desktop, GTX 1070 | Laptop, RTX 2000 Ada |
|---|---|---|
| Lidars | 1.0, 25 fps | 1.0, 60 fps |
| Lidars and the RGB-D camera, raw colour and depth subscribed to | 1.0, 15 fps | 1.0, 60 fps |
| The same with every sensor at its fastest, 30 Hz | | 1.0, 45–60 fps |
| The laptop with the page's CPU slowed three times: lidars | | 1.0, 15 fps |
| ... and the RGB-D camera | | 0.8–0.97, 9 fps |

[`tools/bench_sensors.mjs`](tools.md#toolsbench_sensorsmjs) measures this on your computer.

When a computer cannot render all the sensors in real time, the simulation runs slower than real time rather than the view stalling: each frame spends at most what keeps the view at about 10 frames a second on the simulation, and the clock then shows the real-time factor, e.g. `42.0 s · 0.8×`. Sensors keep their rates in simulation time and ROS follows `/clock`, so Nav2 (with `use_sim_time`) sees the same data, only later. To get back to real time, lower `rate`, `samples` or the image size in the Sensors card, or switch off the sensors you don't need.

## When the browser loses the GPU

A driver reset, or sometimes the computer waking from sleep, takes the page's WebGL context away for a moment. While it is gone the view stands still and lidars measure against a simpler model on the CPU (see [Seeing what they measure](sensors.md#seeing-what-they-measure)). When it comes back the page carries on by itself: the scene's lighting is made again, sensor measurements under way at that moment are given up, and the next ones are published as usual.

## Which GPU the browser uses

View → Render quality shows the frame rate and the GPU. If it says *no GPU (software)*, the browser has hardware acceleration off or blocked: turn on *Use graphics acceleration when available* in its settings, then check `chrome://gpu`. Laptops with two GPUs (Intel or AMD, plus NVIDIA):

- **Linux, NVIDIA in on-demand mode**: the browser draws on the integrated GPU. Start it on the NVIDIA GPU with `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia google-chrome http://localhost:8080` (or `prime-run google-chrome …` where that exists). Close every other Chrome window first, or add `--user-data-dir=/tmp/cohuro-chrome`, because a new window otherwise joins the running browser on the old GPU.
- **Linux, NVIDIA in performance mode** (`prime-select query` says `nvidia`): everything already draws on the NVIDIA GPU.
- **Windows**: Settings → System → Display → Graphics, set the browser to *High performance*.

## Still slow

View → Render quality → Low (no ambient occlusion or bloom), fewer people, a smaller window, and keep the tab visible. Sensors add their own renders: see [their cost](sensors.md#seeing-what-they-measure) and switch off the ones you don't need.
