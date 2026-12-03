# Rendering speed

The page draws with the GPU through WebGL 2. View → Render quality shows the frame rate and the GPU in use, and it lets you trade looks for speed (see [View menu](interface.md#view-menu)).

## How the renderer keeps it fast

The frame rate is usually not limited by the speed of the GPU. Instead, it is limited by the number of separate objects that the GPU is asked to draw. Each object costs the browser time on the CPU, and each one is drawn up to three times a frame, namely for the view, for the sun's shadow map and for ambient occlusion. Therefore, the renderer keeps that number low in the following ways.

- **The static world is merged** into one mesh per floor and material once it is built. This covers the walls, floors, ceilings, furniture, stairs and door frames. As a result, the two-floor INRIA building with about 2,200 pieces is drawn with about 250. Parts that move are merged only within themselves, such as a door leaf with its handles, or an elevator car. Glass stays separate because it is see-through. The walls that are cut down in the orbit view are merged by their cut height, so that the cutaway lowers each group as one.
- **Lidars and depth images see the world as one mesh per floor.** They draw everything with a single material. Hence, for them the static world, glass included, is one mesh per floor (and per door leaf) that holds only positions, and it is made once with the world. A 90° lidar sector in the INRIA building therefore draws a handful of world meshes instead of about 100.
- **People outside the view are skipped**, and so are the people outside the view of the shadow map and of each sensor camera. Sensors also leave out the people beyond their range before they look for what to draw.
- **Each person has one skeleton.** A person is made of several meshes bound to the same bones, namely the body, clothes, shoes, hair and eyes. They all share one skeleton, so that the bone matrices of the person are computed and uploaded to the GPU once a frame. The bones themselves are left out of the search for things to draw. Otherwise, this search would visit about 65 bones per person in every render.
- **Thin see-through parts are drawn in one pass.** Eyelashes, brows and the soft edges of hair are transparent and two-sided. Without this measure, three.js would draw them twice and set them up again each time, for every person in every render.
- **Ambient occlusion is computed from the depth of the view that was just drawn**, so the scene is not drawn a second time for it.
- **A sensor that measures at the same moment as another sensor reuses its scene setup.** The positions in the scene are worked out once per simulation step, and not once per lidar.
- **Bones work out where they are only when asked.** The poses laid over the animation clips ask for the positions of bones several hundred times per person, and they turn bones in between. Examples are a head turning to look, hands on a keyboard, a desk or a stair rail, and feet on steps. While people are posed, the position of a bone is computed once per change instead of at every question. The bones that nobody asks about (mostly the fingers) wait for the pass that the renderer makes anyway.
- **The rays of a lidar are resolved on the GPU.** A sweep is drawn as a depth image, and a second small pass finds the range of each ray in it. Hence, only one number per ray comes back to the page, which is 80 kB for a Mid-360 sweep of 20,000 rays. The page then only applies the range limits and the noise and builds the points.
- **Everything the sensors measured in one frame comes back in one copy.** Fetching a result from the GPU is a round trip to the browser's GPU process. This round trip costs about the same for a 3 kB scan as for a megabyte of image. Therefore, the scans, point clouds and colour and depth images of a frame share one buffer and one round trip.

## Frame times

The frame times below were measured at 1600 × 900 and medium quality with [`tools/bench_render.mjs`](tools.md#toolsbench_rendermjs). They include the work of the CPU and the GPU, and the benchmark waits for the GPU to finish. Two computers were used, namely a desktop with a GTX 1070 and an i7-7700K, and a laptop with an RTX 2000 Ada and a Core Ultra 7 165H.

| Scenario | Desktop, GTX 1070 | Laptop, RTX 2000 Ada | Draw calls |
|---|---|---|---|
| INRIA, two floors, 54 people | 19 ms (53 fps possible) | 10.5 ms (95 fps possible) | 1,360 |
| Plaza, 22 people | 8.3 ms | 5.2 ms | 549 |
| Office, 21 people | 8.4 ms | 5.0 ms | 351 |
| Station, 26 people | 10.6 ms | 5.6 ms | 525 |

Most of the time of a frame is spent by the CPU, which hands each draw call to the browser, and not by the GPU. On both computers, the GPU is busy about half of the time or less. Therefore, a faster CPU helps more than a faster GPU.

Lidars and cameras render the same scene, so the same measures apply to them. On the laptop in the INRIA building, a 270° 2D lidar sweep takes about 2 ms and a Livox Mid-360 sweep about 4 ms. A 640 × 400 RGB-D image takes about 4 ms to render and 3 ms to read back. [Cost](sensors.md#seeing-what-they-measure) gives the numbers for the other sensors.

## With ROS 2 and many sensors

Sensors are rendered at every simulation step in which they are due. Hence, their cost per simulated second is set by their rates, and not by the frame rate of the view. The table below shows Shelfy in the INRIA building with ROS connected, on the two computers above. Shelfy has two SICK TiM 2D lidars, a Mid-360 and an RGB-D camera, all at 20 Hz. Each cell gives the real-time factor and the frame rate of the view.

| | Desktop, GTX 1070 | Laptop, RTX 2000 Ada |
|---|---|---|
| Lidars | 1.0, 25 fps | 1.0, 60 fps |
| Lidars and the RGB-D camera, with raw colour and depth subscribed to | 1.0, 15 fps | 1.0, 60 fps |
| The same with every sensor at its fastest rate of 30 Hz | | 1.0, 45–60 fps |
| The laptop with the page's CPU slowed three times, with lidars | | 1.0, 15 fps |
| ... and with the RGB-D camera | | 0.8–0.97, 9 fps |

[`tools/bench_sensors.mjs`](tools.md#toolsbench_sensorsmjs) measures this on your computer.

When a computer cannot render all the sensors in real time, the simulation runs slower than real time, while the view keeps moving. Each frame spends on the simulation at most the time that keeps the view at about 10 frames a second. The clock then shows the real-time factor, for example `42.0 s · 0.8×`. Sensors keep their rates in simulation time and ROS follows `/clock`, so that Nav2 (with `use_sim_time`) sees the same data, only later. To get back to real time, lower `rate`, `samples` or the image size in the Sensors card, or switch off the sensors that you don't need.

## When the browser loses the GPU

A driver reset, or sometimes the computer waking from sleep, takes the WebGL context of the page away for a moment. While it is gone, the view stands still, and lidars measure against a simpler model on the CPU (see [Seeing what they measure](sensors.md#seeing-what-they-measure)). When the context comes back, the page carries on by itself. The lighting of the scene is made again, the sensor measurements under way at that moment are given up, and the next ones are published as usual.

## Which GPU the browser uses

View → Render quality shows the frame rate and the GPU. If it says *no GPU (software)*, the browser has hardware acceleration turned off or blocked. In this case, turn on *Use graphics acceleration when available* in its settings, and then check `chrome://gpu`. Laptops with two GPUs (Intel or AMD, plus NVIDIA) behave as follows.

- **Linux, NVIDIA in on-demand mode.** In this mode, `prime-select query` says `on-demand`, and the desktop and its browser draw on the integrated GPU.
  - `python3 serve.py` and `ros2 launch cohuro_bridge sim.launch.py` handle this by themselves with `--browser auto` and `browser:=auto` (see [Tools reference](tools.md#servepy)). They open the page in a separate Chrome on the NVIDIA GPU, which has its own profile in `~/.config/cohuro/chrome-nvidia`, and they close that window when they stop.
  - The tools that render in headless Chrome also use the NVIDIA GPU (see [The GPU of the tools' Chrome](tools.md#the-gpu-of-the-tools-chrome)).
  - For a page served elsewhere, you can start such a Chrome by hand with the command below.

  ```bash
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/10_nvidia.json google-chrome \
    --user-data-dir=$HOME/.config/cohuro/chrome-nvidia --use-gl=angle --use-angle=gl-egl --ignore-gpu-blocklist \
    http://localhost:8080
  ```

  This command runs WebGL through ANGLE on EGL, with EGL pointed at the NVIDIA driver. The PRIME offload variables alone (`__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia`, or `prime-run`) are not enough for a Chrome window on X11. With them, the GPU process of Chrome fails ("Invalid visual ID requested"), and the page gets no WebGL 2. The separate profile also matters, because a new window would otherwise join a Chrome that already runs on the integrated GPU. On a laptop with an RTX 2000 Ada and an Intel Arc, the INRIA scenario runs at about 24 frames a second in this way, and at about 12 on the integrated GPU.
- **Linux, NVIDIA in performance mode.** In this mode, `prime-select query` says `nvidia`. Everything already draws on the NVIDIA GPU, and `serve.py` and the launch file open the page in the default browser. Running `sudo prime-select nvidia` and then logging out and in switches to this mode. Note that installing or changing the NVIDIA driver can set the mode back to `on-demand`.
- **Windows.** Open Settings → System → Display → Graphics, and set the browser to *High performance*.

## Still slow

Choose View → Render quality → Low, which turns off ambient occlusion and bloom. Further, use fewer people and a smaller window, and keep the tab visible. Sensors add their own renders, so check [their cost](sensors.md#seeing-what-they-measure) and switch off the ones that you don't need.
